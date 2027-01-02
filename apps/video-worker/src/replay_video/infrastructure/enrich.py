from __future__ import annotations
from dataclasses import replace
import json
import os
from pathlib import Path
import time
from typing import Any, Callable, Mapping
from ..application.pipeline import candidate, entry, shot, video
from ..domain.audio import association
from ..domain.models import (
    AV_OBSERVER_PIPELINE_VERSION,
    Candidate,
    Evidence,
    PipelineResult,
    Shot,
    VideoMetadata,
)
from .evidence import clipTarget, evidence
from .crosscheck import (
    SWEEP_REASON,
    crosscheckCandidates,
    crosscheckEnabled,
    mergeSweepCandidates,
    sweepEnabled,
    sweepShots,
)
from .interactions import enrichment as interactionEnrichment
from .perception import PerceptionAdapter, editorialRank
from .probe import videoMeta
from .streams import clipStreams, streamCache

# 서버 전송 계약의 증거 항목 최대 개수 정의
MAX_EVIDENCE_ITEMS = 128

# 우선순위별 증거 항목 배정 키 계산
def evidencePriority(item: Candidate) -> tuple[int, float, int]:
    if SWEEP_REASON in item.reasons:
        return (0, -item.confidence, item.index)
    rank = editorialRank(item.reasons)
    if rank is not None:
        return (0, float(rank), item.index)
    if (
        "WHISTLE_CUE" in item.reasons
        or "PITCH_HOTSPOT_FALL" in item.reasons
        or "PITCH_HOTSPOT_BALL_DUEL" in item.reasons
    ):
        return (1, -item.confidence, item.index)
    if (
        "LOCAL_OBSERVER_EVIDENCE_REQUIRED" in item.reasons
        or item.scene_event is not None
        or item.broadcast_cue is not None
    ):
        return (2, -item.confidence, item.index)
    return (3, -item.confidence, item.index)

# 재사용 증거 포함 전체 증거 상한 내 신규 후보 선별
def cappedCandidates(
    missing: tuple[Candidate, ...],
    reused: tuple[Evidence, ...],
    limit: int = MAX_EVIDENCE_ITEMS,
) -> tuple[Candidate, ...]:
    projected = len(reused)
    selected: list[Candidate] = []
    for item in sorted(missing, key=evidencePriority):
        existing = sum(
            1
            for entry_item in reused
            if entry_item.candidate_index == item.index
            and entry_item.kind in ("FRAME", "CLIP")
        )
        delta = 2 - existing
        if projected + delta <= limit:
            selected.append(item)
            projected += delta
    return tuple(sorted(selected, key=lambda item: item.index))

# 1단계 샷 목록을 도메인 모델로 복원
def savedShots(raw: object) -> tuple[Shot, ...]:
    if not isinstance(raw, list):
        raise ValueError("ENRICHMENT_SHOTS_INVALID")
    items: list[Shot] = []
    for value in raw:
        if not isinstance(value, Mapping):
            raise ValueError("ENRICHMENT_SHOTS_INVALID")
        items.append(
            Shot(
                index=int(value["index"]),
                start_ms=int(value["startMs"]),
                end_ms=int(value["endMs"]),
                playback_speed=str(value.get("playbackSpeed") or "UNKNOWN"),
                is_replay=value.get("isReplay"),
                camera_angle=value.get("cameraAngle"),
            )
        )
    return tuple(items)

# 1단계 후보 목록을 도메인 모델로 복원
def savedCandidates(raw: object) -> tuple[Candidate, ...]:
    # 저장된 후보 목록 형식 확인
    if not isinstance(raw, list):
        raise ValueError("ENRICHMENT_CANDIDATES_INVALID")
    items: list[Candidate] = []
    # 항목별 필드를 후보 객체로 복원
    for value in raw:
        if not isinstance(value, Mapping):
            raise ValueError("ENRICHMENT_CANDIDATES_INVALID")
        # 누락된 사유와 장면 번호는 빈 목록으로 대체
        reasons = value.get("reasons") or ()
        shot_indices = value.get("shotIndices") or ()
        items.append(
            Candidate(
                index=int(value["index"]),
                category=str(value.get("category") or "OTHER"),
                start_ms=int(value["startMs"]),
                end_ms=int(value["endMs"]),
                anchor_ms=int(value["anchorMs"]),
                confidence=float(value.get("confidence", 0.0)),
                camera_sufficiency=str(value.get("cameraSufficiency") or "LOW"),
                reasons=tuple(str(item) for item in reasons),
                shot_indices=tuple(int(item) for item in shot_indices),
                tracking=value.get("tracking"),
                scene_event=value.get("sceneEvent"),
                broadcast_cue=value.get("broadcastCue"),
                observation=(
                    dict(value["observation"])
                    if isinstance(value.get("observation"), Mapping)
                    else None
                ),
            )
        )
    return tuple(items)

# 1단계 저장 증거 목록을 재사용 모델로 복원
def savedEvidence(raw: object, *, source_has_audio: bool) -> tuple[Evidence, ...]:
    # 저장된 근거 목록 형식 확인
    if not isinstance(raw, list):
        raise ValueError("ENRICHMENT_EVIDENCE_INVALID")
    items: list[Evidence] = []
    # 항목별 필드를 근거 객체로 복원
    for value in raw:
        if not isinstance(value, Mapping):
            raise ValueError("ENRICHMENT_EVIDENCE_INVALID")
        # 필수 필드 읽음과 형 변환
        kind = str(value["kind"])
        object_key = str(value["objectKey"])
        content_sha256 = str(value["contentSha256"])
        start_ms = int(value["startMs"])
        end_ms = int(value["endMs"])
        # 클립 근거에만 실제 1단계 보존 상태 또는 원본 무음 상태를 기록
        raw_audio_status = value.get("audioStatus") if isinstance(value.get("audioStatus"), str) else None
        raw_audio_reason = value.get("audioReason") if isinstance(value.get("audioReason"), str) else None
        if kind == "CLIP":
            if not source_has_audio:
                audio_status = raw_audio_status if raw_audio_status and raw_audio_status.startswith("OMITTED_") else "ABSENT"
                audio_reason = raw_audio_reason
            else:
                audio_status = raw_audio_status or "PRESERVED"
                audio_reason = raw_audio_reason
        else:
            audio_status = None
            audio_reason = None
        items.append(
            Evidence(
                candidate_index=int(value["candidateIndex"]),
                kind=kind,
                path=Path("evidence") / Path(object_key).name,
                timestamp_ms=start_ms,
                start_ms=start_ms,
                end_ms=end_ms,
                audio_status=audio_status,
                audio_reason=audio_reason,
                object_key=object_key,
                content_sha256=content_sha256,
            )
        )
    return tuple(items)

# 재사용 증거와 신규 로컬 증거를 보고서 형식으로 직렬화
def evidenceEntry(item: Evidence, root: Path) -> dict[str, Any]:
    if item.object_key is not None and item.content_sha256 is not None:
        return {
            "candidate_index": item.candidate_index,
            "kind": item.kind,
            "reused": True,
            "object_key": item.object_key,
            "content_sha256": item.content_sha256,
            "timestamp_ms": item.timestamp_ms,
            "start_ms": item.start_ms,
            "end_ms": item.end_ms,
            "audio_status": item.audio_status,
            "audio_reason": item.audio_reason,
        }
    return entry(item, root)

# 1단계 스캔을 재사용하고 승인 모델·음향 관측과 부족 증거만 보강 실행
def enrichment(
    source: Path | str,
    output: Path | str,
    context: Mapping[str, object],
    *,
    progress: Callable[[str, int, str], None] | None = None,
    check_cancelled: Callable[[], None] | None = None,
    probe_fn: Callable[[Path | str], VideoMetadata] | None = None,
    perception_adapter: Any | None = None,
    evidence_builder: Any | None = None,
    private_observations: Callable[..., dict[str, Any]] | None = None,
    source_has_audio: bool | None = None,
    max_runtime_seconds: float | None = None,
    sweeper: Callable[..., dict[str, Any]] | None = None,
    crosschecker: Callable[..., tuple[tuple[Candidate, ...], dict[str, object]]] | None = None,
) -> PipelineResult:
    if not isinstance(context, Mapping):
        raise ValueError("ENRICHMENT_CONTEXT_REQUIRED")
    runtime_started = time.monotonic()
    # 원본 메타데이터 확인과 출력 디렉터리 준비
    metadata = (probe_fn or videoMeta)(source)
    root = Path(output).resolve()
    root.mkdir(parents=True, exist_ok=True)
    # 1단계 재사용 클립의 음향 보존 여부를 원본 스트림 기준으로 확인
    with streamCache(metadata.source):
        if source_has_audio is None:
            has_audio = clipStreams(metadata.source).audio_index is not None
        else:
            has_audio = source_has_audio
        shot_list = savedShots(context.get("shots"))
        candidate_list = savedCandidates(context.get("candidates"))
        reused_evidence = savedEvidence(context.get("evidence"), source_has_audio=has_audio)
        # 2단계 보강 시작 진행률 보고
        if progress:
            progress("EXTRACTING_FACTS", 20, "enrichment-perception")
        # 1단계 추적 요약을 유지한 채 승인 모델과 음향 DSP 관측 실행
        adapter = perception_adapter or PerceptionAdapter(
            progress=progress,
            check_cancelled=check_cancelled,
            audio_enabled=True,
            preserve_existing_tracking=True,
            max_runtime_seconds=max_runtime_seconds,
            runtime_started=runtime_started,
        )
        observed = adapter(metadata.source, root, metadata, candidate_list, shot_list)
        candidate_list, perception = observed.candidates, observed.perception
        # 음향 결합 실행 판본의 필수 음향 자료 확인
        if perception.get("schemaVersion") != "perception-run-v2" or not isinstance(
            perception.get("audio"), dict
        ):
            raise ValueError("PERCEPTION_AUDIO_REQUIRED")
        # 샷 기반 전수 스윕으로 사각지대 논란 구간 확장 또는 신규 주입
        sweep_status: dict[str, object] | None = None
        if sweeper is not None or sweepEnabled():
            if progress:
                progress("EXTRACTING_FACTS", 86, "gemini-shot-sweep")
            try:
                sweep_fn = sweeper or sweepShots
                sweep_status = sweep_fn(
                    metadata.source,
                    shot_list,
                    check_cancelled=check_cancelled,
                )
                found_moments = sweep_status.get("moments") if isinstance(sweep_status, Mapping) else None
                if isinstance(found_moments, list) and found_moments:
                    candidate_list = mergeSweepCandidates(
                        candidate_list, shot_list, found_moments, metadata.duration_ms
                    )
            except Exception:
                sweep_status = {"status": "UNAVAILABLE", "calls": 0, "moments": []}
        # 관측·스윕으로 확장·추가된 후보의 샷 중첩 관계 재계산
        candidate_list = tuple(
            replace(
                item,
                shot_indices=tuple(
                    item_shot.index
                    for item_shot in shot_list
                    if item_shot.end_ms >= item.start_ms and item_shot.start_ms <= item.end_ms
                ),
            )
            for item in candidate_list
        )
        # 1단계 재사용 클립으로 덮이지 않는 확장·신규 후보만 선별해 증거 생성
        missing_candidates = tuple(
            item
            for item in candidate_list
            if clipTarget(item)
            and not any(
                existing.kind == "CLIP"
                and existing.candidate_index == item.index
                and existing.start_ms <= item.start_ms
                and existing.end_ms >= item.end_ms
                for existing in reused_evidence
            )
        )
        # 1단계 재사용 클립으로 덮이지 않는 확장·신규 후보를 증거 상한 내 선별
        missing_candidates = cappedCandidates(missing_candidates, reused_evidence)
        if missing_candidates:
            if progress:
                progress("BUILDING_EVIDENCE", 90, "candidate-evidence")
            evidence_workers = min(3, max(1, (os.cpu_count() or 2) // 4))
            builder = evidence_builder or evidence
            new_evidence = builder(
                metadata.source,
                root,
                metadata,
                missing_candidates,
                check_cancelled=check_cancelled,
                progress=progress,
                clip_frames_only=True,
                workers=evidence_workers,
            )
        else:
            new_evidence = ()
        # 2단계가 새로 생성한 동일 후보·종류 근거로 구형 재사용 항목 교체
        replaced_keys = {(item.candidate_index, item.kind) for item in new_evidence}
        kept_reused = tuple(
            item
            for item in reused_evidence
            if (item.candidate_index, item.kind) not in replaced_keys
        )
        evidence_list = (*kept_reused, *new_evidence)
    # 각 관측 사건에 대응하는 증거 클립 순번 연결
    for incident in perception["incidents"]:
        incident["evidenceIndices"] = [
            index
            for index, item in enumerate(evidence_list)
            if item.kind == "CLIP"
            and item.candidate_index == incident["candidateIndex"]
            and item.start_ms <= incident["startMs"]
            and item.end_ms >= incident["endMs"]
        ][:16]
        if not incident["evidenceIndices"]:
            incident["reasons"].append("EVIDENCE_CLIP_MISSING")
    # 음향 단서와 후보·클립의 시간 중첩 연결
    perception["audio"] = association(perception["audio"], candidate_list, evidence_list)
    # 사후 Gemini 교차 대조 실행 및 실패 시 로컬 폴백 유지
    crosscheck_status: dict[str, object] | None = None
    if crosschecker is not None or crosscheckEnabled():
        if progress:
            progress("EXTRACTING_FACTS", 94, "gemini-crosscheck")
        try:
            runner = crosschecker or crosscheckCandidates
            audio_cues = perception["audio"].get("cues") or ()
            evidence_indices = {item.candidate_index for item in evidence_list if item.kind == "CLIP"}
            candidate_list, crosscheck_status = runner(
                metadata.source,
                candidate_list,
                audio_cues=audio_cues if isinstance(audio_cues, list) else (),
                evidence_indices=evidence_indices,
                check_cancelled=check_cancelled,
            )
        except Exception:
            crosscheck_status = {"status": "UNAVAILABLE", "checked": 0, "calls": 0, "model": None}
    # 비공개 상호작용 측정 확장 파일 생성
    if private_observations is not None:
        perception["artifact"] = private_observations(
            root,
            perception["artifact"],
            perception["sourceSha256"],
            shot_list,
            evidence_list,
            check_cancelled=check_cancelled,
        )
    else:
        perception["artifact"] = interactionEnrichment(
            root,
            perception["artifact"],
            perception["sourceSha256"],
            shot_list,
            evidence_list,
            check_cancelled=check_cancelled,
            rich=True,
            track_teams=observed.track_teams,
            artifact_sha256=observed.verified_artifact_sha256,
        )
    # 보강 파이프라인 결과와 보고서 구성
    result = PipelineResult(
        2,
        AV_OBSERVER_PIPELINE_VERSION,
        metadata,
        shot_list,
        candidate_list,
        evidence_list,
        root / "report.json",
    )
    limitations = [
        "replay_detection_pending",
        "incident_category_classification_pending",
        "pose_and_role_methods_unvalidated",
        "contact_fact_extraction_unverified",
        "referee_decision_interpretation_unverified",
        "restart_fact_linking_unverified",
    ]
    if perception["processingStatus"] != "COMPLETE":
        limitations.append("perception_processing_partial")
    limitations.extend(
        [
            "speech_not_analyzed",
            "audio_cue_method_unverified",
            "audiovisual_association_temporal_only",
        ]
    )
    if any(
        item.audio_status and item.audio_status.startswith("OMITTED_")
        for item in evidence_list
    ):
        limitations.append("audio_evidence_incomplete")
    if crosscheck_status is not None:
        cc_state = str(crosscheck_status.get("status") or "")
        if cc_state == "PARTIAL":
            limitations.append("gemini_crosscheck_partial")
        elif cc_state == "UNAVAILABLE":
            limitations.append("gemini_crosscheck_unavailable")
    if sweep_status is not None:
        sw_state = str(sweep_status.get("status") or "")
        if sw_state == "PARTIAL":
            limitations.append("gemini_sweep_partial")
        elif sw_state == "UNAVAILABLE":
            limitations.append("gemini_sweep_unavailable")
    payload = {
        "schema_version": result.schema_version,
        "pipeline_version": result.pipeline_version,
        "limitations": limitations,
        "video": video(metadata),
        "shots": [shot(item) for item in shot_list],
        "candidates": [candidate(item) for item in candidate_list],
        "evidence": [evidenceEntry(item, root) for item in evidence_list],
        "perception": perception,
    }
    result.report_path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return result
