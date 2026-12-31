from dataclasses import replace
import json
from pathlib import Path
from typing import Any, Callable, Iterable, Mapping
from ..domain.models import Candidate, Shot, VideoMetadata
from .inspection import inspection
from .pitch import PITCH_WIDE_LABEL

# 득점 방송 단서 결합 후보의 최대 허용 구간 길이 정의
_MAX_GOAL_WINDOW_MS = 29_500
# 득점 직전 실제 공격 전개 샷 우선 최소 길이 정의
_PREFERRED_LIVE_SHOT_MS = 5_000
# 득점 직전 실제 경기장 전개 샷 대체 최소 길이 정의
_MIN_LIVE_SHOT_MS = 3_000
# 지연된 득점 자막에서 직전 경기장 샷 역추적 최대 허용 간격 정의
_MAX_BANNER_DELAY_MS = 24_000

# 득점 방송 표시 직전의 실제 경기장 연속 샷을 역추적해 클립 범위와 라이브 기준 시각 계산
def goalPlaySpan(
    cue: Mapping[str, Any],
    shots: tuple[Shot, ...],
    duration_ms: int,
) -> tuple[int, int, int]:
    cue_start = int(cue["startMs"])
    cue_end = int(cue["endMs"])
    end = min(duration_ms, cue_end + 2_000)
    # 자막 시작 이전의 넓은 경기장 샷 중 지속 전개 샷을 우선 탐색하고 짧으면 최소 기준 폴백
    ordered_shots = sorted(shots, key=lambda shot: shot.start_ms, reverse=True)
    live_shot = None
    for min_dur in (_PREFERRED_LIVE_SHOT_MS, _MIN_LIVE_SHOT_MS):
        live_shot = next(
            (
                item
                for item in ordered_shots
                if item.camera_angle == PITCH_WIDE_LABEL
                and item.start_ms < cue_start
                and item.end_ms <= end
                and (item.end_ms - item.start_ms) >= min_dur
                and (cue_start - item.end_ms) <= _MAX_BANNER_DELAY_MS
            ),
            None,
        )
        if live_shot is not None:
            break
    if live_shot is None:
        return (max(0, cue_start - 14_000), end, cue_start)
    # 샷 경계를 유지하되 최대 창 상한과 자막 포함 계약을 동시에 충족
    start = max(0, max(live_shot.start_ms, end - _MAX_GOAL_WINDOW_MS))
    start = min(start, cue_start)
    live_start = max(start, live_shot.start_ms)
    live_end = min(live_shot.end_ms, cue_start)
    if live_end - live_start >= 7_000:
        anchor = max(live_start, live_end - 3_500)
    elif live_end > live_start:
        anchor = (live_start + live_end) // 2
    else:
        anchor = cue_start
    anchor = max(start, min(end, anchor))
    return (start, end, anchor)

# 후보별 표본 범위와 추적 성공 및 움직임 시작 근거를 집계
def summaries(
    samples: Iterable[dict], candidates: tuple[Candidate, ...], complete: bool
) -> tuple[Candidate, ...]:
    # 원본 후보 구간 내 관측만 요약
    summaries = [
        {
            "version": "ball-path-v1",
            "coverage": "COMPLETE" if complete else "PARTIAL",
            "sampleCount": 0,
            "selectedCount": 0,
            "cameraCount": 0,
            "motionOnsetsMs": [],
        }
        for _ in candidates
    ]
    # 원본 전체에서 수집한 추적 표본을 순서대로 읽음
    for sample in samples:
        # 현재 표본의 원본 상대 시각 읽음
        timestamp = sample["timestamp_ms"]
        # 현재 표본의 공 미확정 경로와 움직임 요약 읽음
        motion = sample["ball_track"]
        # 각 후보와 같은 위치의 추적 집계를 함께 갱신
        for candidate, summary in zip(candidates, summaries):
            # 표본 시각이 해당 후보 구간에 포함되는지 확인
            if not candidate.start_ms <= timestamp <= candidate.end_ms:
                # 후보 시간 범위 밖 추적 표본은 해당 집계에서 제외
                continue
            # 후보 구간에서 실제 읽은 추적 표본 수 증가
            summary["sampleCount"] += 1
            # 이 표본에서 연결할 화면 공 후보가 선택되었는지 확인
            if motion["candidate"] is not None:
                # 공 미확정 후보가 선택된 표본 수 증가
                summary["selectedCount"] += 1
            # 카메라 보정 변위를 계산할 근거가 있는지 확인
            if motion["compensated_displacement_px"] is not None:
                # 카메라 보정이 가능했던 표본 수 증가
                summary["cameraCount"] += 1
            # 경로에서 관측한 움직임 시작 시각 읽음
            onset = motion["motion_onset_ms"]
            # 움직임 시작이 현재 후보 안에 있고 아직 수집하지 않은 시각인지 확인
            if (
                onset is not None
                and candidate.start_ms <= onset <= candidate.end_ms
                and onset not in summary["motionOnsetsMs"]
            ):
                # 후보 안의 중복되지 않은 움직임 시작 시각 보존
                summary["motionOnsetsMs"].append(onset)
    # 원래 후보 내용에 구간별 추적 집계만 덧붙여 반환
    return tuple(
        replace(candidate, tracking=summary) for candidate, summary in zip(candidates, summaries)
    )

# 메모리 추적 표본 튜플에서 후보별 추적 요약을 빠르게 집계
def pointSummaries(
    points: Iterable[tuple[int, bool, bool, int | None]],
    candidates: tuple[Candidate, ...],
    complete: bool,
) -> tuple[Candidate, ...]:
    # 원본 후보 구간 내 관측만 요약
    result = [
        {
            "version": "ball-path-v1",
            "coverage": "COMPLETE" if complete else "PARTIAL",
            "sampleCount": 0,
            "selectedCount": 0,
            "cameraCount": 0,
            "motionOnsetsMs": [],
        }
        for _ in candidates
    ]
    # 메모리 튜플 표본을 한 번 순회하며 모든 후보 구간 집계
    for timestamp, selected, has_camera, onset in points:
        for candidate, summary in zip(candidates, result):
            if not candidate.start_ms <= timestamp <= candidate.end_ms:
                continue
            summary["sampleCount"] += 1
            if selected:
                summary["selectedCount"] += 1
            if has_camera:
                summary["cameraCount"] += 1
            if (
                onset is not None
                and candidate.start_ms <= onset <= candidate.end_ms
                and onset not in summary["motionOnsetsMs"]
            ):
                summary["motionOnsetsMs"].append(onset)
    return tuple(
        replace(candidate, tracking=summary) for candidate, summary in zip(candidates, result)
    )

# 관측된 코너·득점 화면 단서를 후보 목록에 병합
def observations(
    candidates: tuple[Candidate, ...],
    metadata: VideoMetadata,
    summary: dict,
    shots: tuple[Shot, ...] = (),
) -> tuple[Candidate, ...]:
    # 상위 정점 개수와 무관한 관측 사건 전후 구간 확보
    combined = list(candidates)
    # 관측된 코너 재개 화면 패턴에 증거 후보 연결
    for event in summary.get("scene_events", []):
        # 원본 시작을 넘지 않는 재개 관측 이전 맥락 계산
        start = max(0, event["startMs"] - 800)
        # 원본 끝을 넘지 않는 재개 관측 이후 맥락 계산
        end = min(metadata.duration_ms, event["restartMs"] + 8000)
        # 같은 종류 단서가 아직 없고 시간상 겹치는 기존 후보 탐색
        overlap = next(
            (
                index
                for index, item in enumerate(combined)
                if item.scene_event is None
                and item.start_ms <= event["endMs"]
                and item.end_ms >= event["startMs"]
            ),
            None,
        )
        # 현재 화면 단서를 연결할 기존 후보 존재 여부 확인
        if overlap is not None:
            # 증거 시간 구간을 확장할 기존 후보 읽음
            item = combined[overlap]
            # 기존 후보를 유지하며 단서 전후 맥락과 대표 시각 보강
            combined[overlap] = replace(
                item,
                start_ms=min(item.start_ms, start),
                end_ms=max(item.end_ms, end),
                anchor_ms=event["restartMs"],
                scene_event=event,
                reasons=item.reasons + ("corner_geometry_motion",),
            )
        else:
            # 겹치는 후보가 없으면 화면 단서를 위한 중립 후보 추가
            combined.append(
                Candidate(
                    max((item.index for item in combined), default=0) + 1,
                    "OTHER",
                    start,
                    end,
                    event["restartMs"],
                    0.0,
                    "MEDIUM",
                    ("corner_geometry_motion",),
                    (),
                    scene_event=event,
                )
            )
    # 득점 방송 표시 단서에 증거 후보 연결
    for cue in summary.get("broadcast_cues", []):
        # 샷 경계 기반으로 실제 경기장 공격 전개 구간과 라이브 대표 시각 계산
        start, end, anchor = goalPlaySpan(cue, shots, metadata.duration_ms)
        # 같은 종류 단서가 아직 없고 병합 길이가 상한 이내인 겹치는 기존 후보 탐색
        overlap = next(
            (
                index
                for index, item in enumerate(combined)
                if item.broadcast_cue is None
                and item.start_ms <= cue["endMs"]
                and item.end_ms >= cue["startMs"]
                and max(item.end_ms, end) - min(item.start_ms, start) <= _MAX_GOAL_WINDOW_MS
            ),
            None,
        )
        # 현재 화면 단서를 연결할 기존 후보 존재 여부 확인
        if overlap is not None:
            # 증거 시간 구간을 확장할 기존 후보 읽음
            item = combined[overlap]
            # 기존 후보를 유지하며 단서 전후 맥락과 대표 시각 보강
            merged_start = min(item.start_ms, start)
            merged_end = max(item.end_ms, end)
            combined[overlap] = replace(
                item,
                start_ms=merged_start,
                end_ms=merged_end,
                anchor_ms=max(merged_start, min(merged_end, anchor)),
                broadcast_cue=cue,
                reasons=item.reasons + ("broadcast_goal_graphic",),
            )
        else:
            # 겹치는 후보가 없으면 화면 단서를 위한 중립 후보 추가
            combined.append(
                Candidate(
                    max((item.index for item in combined), default=0) + 1,
                    "OTHER",
                    start,
                    end,
                    anchor,
                    0.0,
                    "MEDIUM",
                    ("broadcast_goal_graphic",),
                    (),
                    broadcast_cue=cue,
                )
            )
    # 중계 편집 역추적 사건을 후보 목록에 병합하고 리플레이 내부 후보에 제외 표지 부여
    editorial_items = summary.get("editorial_events", ())
    replay_spans = [
        (int(span[0]), int(span[1]))
        for span in summary.get("replay_spans", ())
    ]
    for item in shots:
        if item.is_replay is True:
            replay_spans.append((item.start_ms, item.end_ms))
    if replay_spans:
        tagged_combined: list[Candidate] = []
        for item in combined:
            span_len = max(1, item.end_ms - item.start_ms)
            rep_overlap = sum(
                max(0, min(item.end_ms, r_end) - max(item.start_ms, r_start))
                for r_start, r_end in replay_spans
            )
            if (
                item.broadcast_cue is None
                and "BROADCAST_VAR_OVERLAY" not in item.reasons
                and rep_overlap / span_len >= 0.70
                and "BROADCAST_REPLAY_SKIP" not in item.reasons
            ):
                tagged_combined.append(
                    replace(item, reasons=tuple(dict.fromkeys((*item.reasons, "BROADCAST_REPLAY_SKIP"))))
                )
            else:
                tagged_combined.append(item)
        combined = tagged_combined
    for event in editorial_items:
        start = max(0, int(event["startMs"]))
        end = min(metadata.duration_ms, int(event["endMs"])) if metadata.duration_ms > 0 else int(event["endMs"])
        if end <= start:
            continue
        anchor = max(start, min(end, int(event["anchorMs"])))
        reason = str(event["reason"])
        shot_idx = int(event.get("shotIndex", 0))
        overlap = next(
            (
                index
                for index, item in enumerate(combined)
                if item.broadcast_cue is None
                and item.scene_event is None
                and "BROADCAST_REPLAY_SKIP" not in item.reasons
                and item.end_ms >= start
                and item.start_ms <= end
                and max(item.end_ms, end) - min(item.start_ms, start) <= 20_000
            ),
            None,
        )
        if overlap is not None:
            existing = combined[overlap]
            merged_start = min(existing.start_ms, start)
            merged_end = max(existing.end_ms, end)
            combined[overlap] = replace(
                existing,
                start_ms=merged_start,
                end_ms=merged_end,
                anchor_ms=max(merged_start, min(merged_end, anchor)),
                confidence=max(existing.confidence, 0.75),
                reasons=tuple(
                    dict.fromkeys(
                        (*existing.reasons, reason, "LOCAL_OBSERVER_EVIDENCE_REQUIRED")
                    )
                ),
                shot_indices=tuple(dict.fromkeys((*existing.shot_indices, shot_idx))),
            )
        else:
            combined.append(
                Candidate(
                    max((item.index for item in combined), default=0) + 1,
                    "OTHER",
                    start,
                    end,
                    anchor,
                    0.75,
                    "HIGH",
                    (reason, "LOCAL_OBSERVER_EVIDENCE_REQUIRED"),
                    (shot_idx,),
                )
            )
    # 화면 관측 단서가 연결된 최종 후보 묶음 반환
    return tuple(combined)

# 원본 프레임을 추적하고 후보별 추적 요약을 생성
def tracking(
    source: Path | str,
    output: Path | str,
    metadata: VideoMetadata,
    candidates: tuple[Candidate, ...],
    *,
    check_cancelled: Callable[[], None] | None = None,
    progress: Callable[[str, int, str], None] | None = None,
    fast: bool = False,
) -> tuple[Candidate, ...]:
    # 추적 단계 진행률을 20에서 27 구간으로 사상할 보고기 구성
    last_percent: int | None = None

    # 추적 진행 비율을 20에서 27 구간 진행률로 바꿔 변화 시에만 보고
    def status(done: int, total: int) -> None:
        nonlocal last_percent
        if progress is None:
            return
        percent = 20 + min(7, int(7 * done / max(1, total)))
        if percent != last_percent:
            last_percent = percent
            progress("EXTRACTING_FACTS", percent, "candidate-metadata")

    # 표본 경계마다 작업 취소를 확인하는 원본 전체의 비모델 추적 진단과 화면 단서 추출 실행
    if progress is not None or fast:
        summary_path = inspection(
            source,
            Path(output) / "tracking",
            check_cancelled=check_cancelled,
            progress=status if progress is not None else None,
            fast=fast,
        )
    else:
        summary_path = inspection(
            source, Path(output) / "tracking", check_cancelled=check_cancelled
        )
    # 추적 진단 요약과 관측된 화면 패턴 읽음
    summary = json.loads(summary_path.read_text(encoding="utf-8"))
    # 화면 관측 단서가 연결된 최종 후보 묶음 생성
    candidates = observations(candidates, metadata, summary)
    # 원시 추적 표본을 한 줄씩 읽어 확장된 후보 범위로 재집계
    with (summary_path.parent / "context.jsonl").open(encoding="utf-8") as stream:
        # 전체 원본 표본 범위의 완결 여부를 포함한 후보 추적 요약 반환
        return summaries(
            (json.loads(line) for line in stream),
            candidates,
            summary["coverage_status"] == "MATCHES_METADATA",
        )
