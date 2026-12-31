from dataclasses import replace
import gzip
import hashlib
import json
from pathlib import Path
import sys
from types import ModuleType
import pytest
from replay_video.application.pipeline import pipeline
from replay_video.application.ports import PipelinePorts
from replay_video.domain.models import Candidate, Evidence, Shot, VideoMetadata
from replay_video.infrastructure import sounds
from replay_video.infrastructure.audio import AudioScan, AudioScanStatus
from replay_video.infrastructure.camera import CameraAdapter
from replay_video.infrastructure.evidence import evidence
from replay_video.infrastructure.interactions import enrichment
from replay_video.infrastructure.hotspots import PitchHotspot
from replay_video.infrastructure.perception import (
    EVIDENCE_REASON,
    RESTART_KICK_REASON,
    VAR_ORIGIN_REASON,
    VAR_WAIT_REASON,
    WHISTLE_REASON,
    PerceptionAdapter,
    adaptation,
    cacheReset,
    cameraEnabled,
    candidateWindows,
    hotspotCandidates,
    localScan,
    penaltyPrecedingCandidates,
    roleCoremlEnabled,
    sampleIntervalMs,
    varPrecedingCandidates,
    whistleCandidates,
    windowBudgetMs,
)
from replay_video.infrastructure.pitch import NON_PITCH_LABEL, PITCH_WIDE_LABEL
from replay_video.worker import job

# 시험용 관측 반환
def observation(identifier="official-one", start=3000, end=3500):
    # 시각과 역할 가설 및 미채택 상태를 가진 모델 관측 대역 반환
    return {
        "id": identifier,
        "startMs": start,
        "endMs": end,
        "continuityId": 0,
        "officialRole": "UNKNOWN",
        "signalKind": "RAISED_ARM",
        "supportFrameCount": 4,
        "contact": "UNVERIFIED",
        "originalDecision": "UNKNOWN",
        "restart": "UNVERIFIED",
        "reasons": ["SIGNAL_MEANING_UNVALIDATED"],
    }

# 시험용 로컬 보고서 반환
def localPayload(source, root, *, observations=None):
    # 파일 경로를 시험용 기준 경로에서 구성
    path = root / "perception" / "perception.jsonl.gz"
    # 파일 경로의 상위 디렉터리를 시험용으로 생성
    path.parent.mkdir(parents=True, exist_ok=True)
    # 파일 경로에 시험 내용을 기록
    path.write_bytes(
        gzip.compress(
            (
                json.dumps(
                    {
                        "kind": "HEADER",
                        "sourceSha256": hashlib.sha256(source.read_bytes()).hexdigest(),
                    }
                )
                + "\n"
            ).encode()
        )
    )
    # 관측 범위와 원본 지문 및 비공개 산출물 정보가 있는 보고서 반환
    return {
        "schemaVersion": "perception-run-v1",
        "pipelineVersion": "video-local-observers-v1",
        "sourceSha256": hashlib.sha256(source.read_bytes()).hexdigest(),
        "processingStatus": "COMPLETE",
        "coverage": {
            "startMs": 0,
            "endMs": 10000,
            "sampleIntervalMs": 100,
            "expectedSamples": 100,
            "processedSamples": 100,
            "failedSamples": 0,
        },
        "models": [],
        "artifact": {
            "path": str(path),
            "contentType": "application/gzip",
            "contentSha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            "sizeBytes": path.stat().st_size,
        },
        "summary": {
            "roleObservationCount": 100,
            "poseObservationCount": 100,
            "officialCueCount": 1,
            "interactionCount": 0,
            "linkCount": 0,
            "truncated": False,
            "reasons": ["CONTACT_METHOD_UNVALIDATED"],
        },
        "observations": [observation()] if observations is None else observations,
        "interactions": [],
        "links": [],
    }

# 시험 환경 구성
def setup(tmp_path):
    # 입력 영상을 시험용 기준 경로에서 구성
    source = tmp_path / "source.mp4"
    # 입력 영상에 시험 내용을 기록
    source.write_bytes(b"source")
    # 영상 길이와 크기 및 시간축의 시험 메타데이터 생성
    metadata = VideoMetadata(source, 10000, 320, 180, 10., 100, "test")
    # 샷 구간 목록을 비교에 사용할 고정 시험 자료로 구성
    shots = (Shot(0, 0, 5000), Shot(1, 5001, 10000))
    # 입력 영상 · 영상 메타데이터 · 샷 구간 목록을 호출자에게 반환
    return source, metadata, shots

# 사실 생성 없는 제한된 기타 관측 후보 확인
def test_observer_candidate(tmp_path):
    # 새 사건 후보 생성 시험용 원본과 시간축 및 샷 준비
    source, metadata, shots = setup(tmp_path)
    # 출력 기준 경로를 시험용 기준 경로에서 구성
    root = tmp_path / "out"
    # 로컬 비공개 산출물과 연결된 인식 보고서 생성
    raw = localPayload(source, root)
    # 모델 관측을 미검증 상태의 규정 입력 계약으로 변환
    result = adaptation(raw, root, metadata, (), shots)
    # 변화 후보 목록의 선택 항목을 후속 비교에 사용할 값으로 보관
    candidate = result.candidates[0]
    # 후보 범주가 예상 계약과 일치하는지 확인
    assert candidate.category == "OTHER"
    # 시작 시각 · 종료 시각이 예상 계약과 일치하는지 확인
    assert (candidate.start_ms, candidate.end_ms) == (1500, 6500)
    # 연결된 샷 번호 목록이 예상 계약과 일치하는지 확인
    assert candidate.shot_indices == (0, 1)
    # 화면 관측 충분성이 예상 계약과 일치하는지 확인
    assert candidate.camera_sufficiency == "LOW"
    # 후보 신뢰도가 0과 일치하는지 확인
    assert candidate.confidence == 0
    # 모델 관측만으로 사실 채택하지 않도록 추가 근거 요구 사유 확인
    assert "LOCAL_OBSERVER_EVIDENCE_REQUIRED" in candidate.reasons
    # 새 후보에 연결된 사건 요약 선택
    incident = result.perception["incidents"][0]
    # 변화 후보 번호가 항목 순번과 일치하는지 확인
    assert incident["candidateIndex"] == candidate.index
    # 접촉 관측이 예상 계약과 일치하는지 확인
    assert incident["contact"] == "UNVERIFIED"
    # 원심 관측이 예상 계약과 일치하는지 확인
    assert incident["originalDecision"] == "UNKNOWN"
    # 재개 관측이 예상 계약과 일치하는지 확인
    assert incident["restart"] == "UNVERIFIED"
    # 파일 경로가 예상 계약과 일치하는지 확인
    assert result.perception["artifact"]["path"] == "perception/perception.jsonl.gz"
    # 모델 관측 정보에 관측 결과 목록이 포함되지 않는지 확인
    assert "observations" not in result.perception

# 겹친 기존 후보와 구형 메타데이터 보존 확인
def test_candidate_overlap(tmp_path):
    # 기존 후보 보강 시험용 원본과 샷 구간 준비
    source, metadata, shots = setup(tmp_path)
    # 출력 기준 경로를 시험용 기준 경로에서 구성
    root = tmp_path / "out"
    # 변화 구간과 대표 시각을 가진 시험 후보 생성
    existing = Candidate(
        4, "OTHER", 2000, 4000, 2500, 0.8, "MEDIUM", ("motion",), (0,), tracking={"sampleCount": 5}
    )
    # 모델 관측을 미검증 상태의 규정 입력 계약으로 변환
    result = adaptation(localPayload(source, root), root, metadata, (existing,), shots)
    # 변화 후보 목록의 개수가 1과 일치하는지 확인
    assert len(result.candidates) == 1
    # 변화 후보 목록의 선택 항목을 후속 비교에 사용할 값으로 보관
    candidate = result.candidates[0]
    # 기존 후보 번호와 추적 정보가 보강 뒤에도 유지되는지 확인
    assert candidate.index == 4 and candidate.tracking == existing.tracking
    # 기존 대표 시각과 원시 변화 사유가 보존되는지 확인
    assert candidate.anchor_ms == existing.anchor_ms and "motion" in candidate.reasons
    # 보강된 구간이 사건 관측의 앞뒤 시각을 모두 포함하는지 확인
    assert candidate.start_ms <= 1500 and candidate.end_ms >= 6500

# 후보 한도 초과 요약의 명시적 절단 확인
def test_candidate_budget(tmp_path, monkeypatch):
    # 새 후보 개수 상한을 시험할 원본과 시간축 준비
    source, metadata, shots = setup(tmp_path)
    # 출력 기준 경로를 시험용 기준 경로에서 구성
    root = tmp_path / "out"
    # 새 사건이 여러 개 있는 로컬 인식 보고서 생성
    raw = localPayload(
        source, root, observations=[observation("a", 100, 200), observation("b", 8000, 8500)]
    )
    # 소수 관측으로 상한 초과를 재현하도록 신규 후보 한도 축소
    monkeypatch.setattr("replay_video.infrastructure.perception.MAX_NEW_CANDIDATES", 1)
    # 모델 관측을 미검증 상태의 규정 입력 계약으로 변환
    result = adaptation(raw, root, metadata, (), shots)
    # 변화 후보 목록의 개수가 1과 일치하는지 확인
    assert len(result.candidates) == 1
    # 수집 상한 초과 여부가 참인지 확인
    assert result.perception["summary"]["truncated"] is True
    # 추가 후보 제한 사유가 인식 요약에 남는지 확인
    assert "INCIDENT_SUMMARY_LIMIT" in result.perception["summary"]["reasons"]

# 진단 산출물의 작업 경로 외 참조 차단 확인
def test_artifact_boundary(tmp_path):
    # 잘못된 보고서 검증용 정상 원본과 샷 준비
    source, metadata, shots = setup(tmp_path)
    # 출력 기준 경로를 시험용 기준 경로에서 구성
    root = tmp_path / "out"
    # 변조할 필드 이외는 정상인 로컬 인식 보고서 생성
    raw = localPayload(source, root)
    # 입력 영상을 후속 비교에 사용할 값으로 보관
    raw["artifact"]["path"] = str(source)
    # 진단 산출물의 작업 경로 외 참조 차단을 위한 예상 예외 확인
    with pytest.raises(ValueError, match="PERCEPTION_ARTIFACT_PATH_INVALID"):
        # 모델 관측을 미검증 상태의 규정 입력 계약으로 변환
        adaptation(raw, root, metadata, (), shots)

# 기존 용량 초과에도 관측 후보의 시간 클립 확보 확인
def test_observer_clip_budget(
    tmp_path, monkeypatch
):
    # 샷 메타데이터 누락 시험에 사용할 원본과 시간축 준비
    source, metadata, _ = setup(tmp_path)
    # 변화 구간과 대표 시각을 가진 시험 후보 생성
    candidate = Candidate(
        0, "OTHER", 1000, 2000, 1500, 0.0, "LOW", ("LOCAL_OBSERVER_EVIDENCE_REQUIRED",), (0,)
    )
    # 증거 생성 경로를 통제하도록 프레임·클립 처리 대역 연결
    monkeypatch.setattr(
        "replay_video.infrastructure.evidence.frame",
        lambda source, path, ms: (path.write_bytes(b"frame"), ms)[1],
    )

    # 저장된 클립 반환
    def clipStub(source, path, start, end):
        # 파일 경로에 시험 내용을 기록
        path.write_bytes(b"clip")
    # 증거 생성 경로를 통제하도록 프레임·클립 처리 대역 연결
    monkeypatch.setattr("replay_video.infrastructure.evidence.clip", clipStub)
    # 변화 후보의 프레임과 클립 증거 생성
    result = evidence(source, tmp_path / "out", metadata, (candidate,), max_clips=0)
    # 종류 목록이 예상 계약과 일치하는지 확인
    assert [item.kind for item in result] == ["FRAME", "CLIP"]

# 증거 생성 전 관측과 실제 시간 클립만 연결 확인
def test_pipeline_order(tmp_path):
    # 운영 파이프라인 연결 시험용 원본과 메타데이터 준비
    source, metadata, shots = setup(tmp_path)
    # 출력 기준 경로를 시험용 기준 경로에서 구성
    root = tmp_path / "out"
    # 호출 이력을 누적할 빈 자료 구조 준비
    calls = []

    # 관측 모형
    def perceptionPort(source, target, meta, candidates, actual_shots):
        # 호출 이력에 이번 항목 추가
        calls.append("perception")
        # 모델 관측을 미검증 상태의 규정 입력 계약으로 변환 결과 반환
        return adaptation(
            localPayload(source, target), target, meta, candidates, actual_shots
        )

    # 증거 포트 모형
    def evidencePort(source, target, meta, candidates):
        # 호출 이력에 이번 항목 추가
        calls.append("evidence")
        # 변화 후보 목록의 선택 항목을 후속 비교에 사용할 값으로 보관
        candidate = candidates[0]
        # 증거 이미지 파일에 시험 내용을 기록
        (target / "frame.jpg").write_bytes(b"frame")
        # 시험 영상 파일에 시험 내용을 기록
        (target / "clip.mp4").write_bytes(b"clip")
        # 후보 번호와 파일 경로가 연결된 시험 증거 결과 · 후보 번호와 파일 경로가 연결된 시험 증거 결과을 호출자에게 반환
        return (
            Evidence(
                candidate.index,
                "FRAME",
                target / "frame.jpg",
                3000,
                3000,
                3000,
            ),
            Evidence(
                candidate.index,
                "CLIP",
                target / "clip.mp4",
                3000,
                candidate.start_ms,
                candidate.end_ms,
            ),
        )
    # 시험에 필요한 파이프라인 단계별 대역 묶음 생성
    ports = PipelinePorts(
        probe=lambda value: metadata,
        shots=lambda source, meta: shots,
        candidates=lambda source, meta, shots: (),
        evidence=evidencePort,
        perception=perceptionPort,
        private_observations=enrichment,
    )
    # 시험 입력으로 전체 영상 처리 단계 실행
    result = pipeline(source, root, ports=ports, pipeline_version="video-local-observers-v1")
    # 저장된 문자열을 구조화된 자료로 읽음
    payload = json.loads(result.report_path.read_text())
    # 호출 이력이 예상 계약과 일치하는지 확인
    assert calls == ["perception", "evidence"]
    # 증거 연결 번호 목록이 예상 계약과 일치하는지 확인
    assert payload["perception"]["incidents"][0]["evidenceIndices"] == [1]
    # 자세 관측이 연결되면 기존 미지원 문구가 제거되는지 확인
    assert "pose_tracking_pending" not in payload["limitations"]
    # 자세 관측과 별개로 접촉 사실 추출은 미검증으로 남는지 확인
    assert "contact_fact_extraction_unverified" in payload["limitations"]
    # 보고서가 가리키는 비공개 관측 산출물의 실제 경로 계산
    artifact_path = root / payload["perception"]["artifact"]["path"]
    # 압축 산출물을 풀고 각 줄의 기록 읽음
    rows = [json.loads(line) for line in gzip.decompress(artifact_path.read_bytes()).splitlines()]
    # 종류가 예상 계약과 일치하는지 확인
    assert rows[-1]["kind"] == "INTERACTION_OBSERVATION_SUMMARY"
    # 비공개 인식 산출물이 실제 파일로 생성되는지 확인
    assert (root / "perception/perception.jsonl.gz").is_file()

# 관측 포트 없는 새 파이프라인 실행 차단 확인
def test_required_port(tmp_path):
    # 불완전 인식 범위를 보존할 시험 원본과 샷 준비
    source, metadata, shots = setup(tmp_path)
    # 시험에 필요한 파이프라인 단계별 대역 묶음 생성
    ports = PipelinePorts(
        probe=lambda source: metadata,
        shots=lambda source, meta: shots,
        candidates=lambda source, meta, shots: (),
        evidence=lambda *args: (),
    )
    # 관측 포트 없는 새 파이프라인 실행 차단을 위한 예상 예외 확인
    with pytest.raises(ValueError, match="PERCEPTION_PORT_REQUIRED"):
        # 시험 입력으로 전체 영상 처리 단계 실행
        pipeline(source, tmp_path / "out", ports=ports, pipeline_version="video-local-observers-v1")

# 기본 분석의 운영 포트 선택과 검증 단계 모델 미사용 확인
def test_operating_selection(
    tmp_path, monkeypatch
):
    # 작업자 기본 운영 포트 연결 시험용 원본과 시간축 준비
    source, metadata, shots = setup(tmp_path)
    # 해시 계산 호출 여부를 누적할 빈 자료 구조 준비
    called = []

    # 관측 결과 반환
    def observerPort(source, target, meta, candidates, shots):
        # 관측 배열이 비어 있는 정상 인식 보고서 생성
        raw = localPayload(source, target, observations=[])
        # 음향 부재를 정상 탐색 완료와 구별하는 탐색 대역 생성
        absent = AudioScan(
            AudioScanStatus.ABSENT, "AUDIO_STREAM_ABSENT", (), None, None, None, None, None, None, 0
        )
        # 원시 관측 자료에 입력을 반영하여 상태 갱신
        raw.update(
            schemaVersion="perception-run-v2",
            pipelineVersion="video-local-observers-av-v1",
            audio=sounds.observations(
                source, duration_ms=meta.duration_ms, scan=lambda *a, **kw: absent
            )["observations"],
        )
        # 모델 관측을 미검증 상태의 규정 입력 계약으로 변환 결과 반환
        return adaptation(raw, target, meta, candidates, shots)

    # 운영 포트 모형
    def operatingPorts(**kwargs):
        # 해시 계산 호출 여부에 이번 항목 추가
        called.append(kwargs)
        # 시험에 필요한 파이프라인 단계별 대역 묶음 결과 반환
        return PipelinePorts(
            probe=lambda value: metadata,
            shots=lambda source, meta: shots,
            candidates=lambda source, meta, shots: (),
            evidence=lambda *args: (),
            perception=observerPort,
        )
    # 실제 모델 로드 대신 시험용 운영 포트 구성 함수 연결
    monkeypatch.setattr("replay_video.worker.operating", operatingPorts)
    # 실제 영상 조회 대신 준비한 메타데이터 공급
    monkeypatch.setattr("replay_video.worker.videoMeta", lambda source: metadata)
    # 시험 값을 비교에 사용할 고정 시험 자료로 구성
    value = {"job_id": "one", "job_type": "VALIDATE_VIDEO", "source_path": str(source)}
    # 종류가 예상 계약과 일치하는지 확인
    assert job(value).payload["kind"] == "VALIDATED"
    # 해시 계산 호출 여부가 빈 값으로 유지되는지 확인
    assert called == []
    # 시험 영상 작업 실행
    result = job({**value, "job_type": "ANALYZE_VIDEO", "output_path": str(tmp_path / "out")})
    # 해시 계산 호출 여부의 개수가 1과 일치하는지 확인
    assert len(called) == 1
    # 파이프라인 판본이 예상 계약과 일치하는지 확인
    assert (
        json.loads(Path(result.payload["report_path"]).read_text())["pipeline_version"]
        == "video-local-observers-av-v1"
    )

# 운영 포트 상실 후 기본 경로 대체 금지 확인
def test_operating_requirement(
    tmp_path, monkeypatch
):
    # 모델 호출 전 계약 검증용 원본과 샷 준비
    source, metadata, shots = setup(tmp_path)
    # 운영 관측 호출에 시험용 결과를 제공하는 대역 연결
    monkeypatch.setattr(
        "replay_video.worker.operating",
        lambda **kwargs: PipelinePorts(
            probe=lambda value: metadata,
            shots=lambda source, meta: shots,
            candidates=lambda *args: (),
            evidence=lambda *args: (),
        ),
    )
    # 운영 포트 상실 후 기본 경로 대체 금지을 위한 예상 예외 확인
    with pytest.raises(ValueError, match="PERCEPTION_PORT_REQUIRED"):
        # 시험 영상 작업 실행
        job(
            {
                "job_id": "one",
                "job_type": "ANALYZE_VIDEO",
                "source_path": str(source),
                "output_path": str(tmp_path / "out"),
            }
        )

# 확장 후보의 원본 전체 탐색 기반 추적 재집계 확인
def test_tracking_recount(tmp_path):
    # 상호작용 관측 보강용 원본과 시간축 및 샷 준비
    source, metadata, shots = setup(tmp_path)
    # 출력 기준 경로를 시험용 기준 경로에서 구성
    root = tmp_path / "out"
    # 상호작용 기록을 넣을 로컬 인식 보고서 생성
    raw = localPayload(source, root)
    # 변화 구간과 대표 시각을 가진 시험 후보 생성
    previous = Candidate(
        4,
        "OTHER",
        2000,
        4000,
        2500,
        0.8,
        "MEDIUM",
        ("motion",),
        (0,),
        tracking={
            "version": "ball-path-v1",
            "coverage": "COMPLETE",
            "sampleCount": 1,
            "selectedCount": 1,
            "cameraCount": 1,
            "motionOnsetsMs": [],
        },
    )
    # 추적 정보를 시험용 기준 경로에서 구성
    tracking = root / "tracking"
    # 추적 정보를 시험용으로 생성
    tracking.mkdir()
    # 시험 보고서 파일에 시험 내용을 기록
    (tracking / "context-summary.json").write_text(
        json.dumps({"source_sha256": raw["sourceSha256"], "coverage_status": "MATCHES_METADATA"})
    )
    # 참여자 이동이 이어지는 프레임별 관측 자료 구성
    samples = [
        {
            "timestamp_ms": ms,
            "ball_track": {
                "candidate": {},
                "compensated_displacement_px": 1,
                "motion_onset_ms": None,
            },
        }
        for ms in (2500, 4500)
    ]
    # 관측 기록 파일에 시험 내용을 기록
    (tracking / "context.jsonl").write_text("\n".join(json.dumps(item) for item in samples) + "\n")
    # 모델 관측을 규정 입력 계약으로 옮기는 어댑터 생성
    adapter = PerceptionAdapter(observe=lambda *args, **kwargs: raw)
    # 기존 후보를 보존하며 상호작용 모델 관측 연결 실행
    observed = adapter(source, root, metadata, (previous,), shots)
    # 표본 수가 2과 일치하는지 확인
    assert observed.candidates[0].tracking["sampleCount"] == 2
    # 선택한 후보 수가 2과 일치하는지 확인
    assert observed.candidates[0].tracking["selectedCount"] == 2
    # 표본 수가 1과 일치하는지 확인
    assert previous.tracking["sampleCount"] == 1

# 추적 갱신의 다른 원본 탐색 거부 확인
def test_tracking_source_mismatch(tmp_path):
    # 관측 취소 경로를 시험할 원본과 샷 준비
    source, metadata, shots = setup(tmp_path)
    # 출력 기준 경로를 시험용 기준 경로에서 구성
    root = tmp_path / "out"
    # 취소 직전 사용할 정상 인식 보고서 생성
    raw = localPayload(source, root)
    # 추적 정보를 시험용 기준 경로에서 구성
    tracking = root / "tracking"
    # 추적 정보를 시험용으로 생성
    tracking.mkdir()
    # 시험 보고서 파일에 시험 내용을 기록
    (tracking / "context-summary.json").write_text(
        json.dumps({"source_sha256": "0" * 64, "coverage_status": "MATCHES_METADATA"})
    )
    # 관측 기록 파일에 시험 내용을 기록
    (tracking / "context.jsonl").write_text("")
    # 모델 관측을 규정 입력 계약으로 옮기는 어댑터 생성
    adapter = PerceptionAdapter(observe=lambda *args, **kwargs: raw)
    # 추적 갱신의 다른 원본 탐색 거부를 위한 예상 예외 확인
    with pytest.raises(ValueError, match="TRACKING_SOURCE_MISMATCH"):
        # 취소 콜백이 연결된 인식 어댑터 실행
        adapter(source, root, metadata, (), shots)

# 후보 구간의 여유 확장과 인접 병합 및 범위 제한 확인
def test_window_spans():
    # 인접한 두 후보와 떨어진 후보 및 끝 경계 후보 구성
    items = (
        Candidate(1, "OTHER", 1000, 2000, 1500, 0.5, "MEDIUM", ("motion",), (0,)),
        Candidate(2, "OTHER", 4200, 5000, 4600, 0.5, "MEDIUM", ("motion",), (0,)),
        Candidate(3, "OTHER", 9200, 9900, 9500, 0.5, "MEDIUM", ("motion",), (1,)),
    )
    # 전후 1500ms 여유와 1000ms 병합 기준 적용 결과 계산
    windows = candidateWindows(items, 10000)
    # 첫 두 후보가 하나로 병합되고 마지막 후보가 영상 길이에 맞춰 잘리는지 확인
    assert windows == ((0, 6500), (7700, 10000))
    # 빈 후보 목록은 전체 관측 위임을 위해 빈 값 반환 확인
    assert candidateWindows((), 10000) is None

# 득점·코너 후보 핵심 구간 축소와 누적 시간 예산 우선 선별 확인
def test_window_priority():
    # 세트피스·득점 단서·다수 일반 변화 후보 구성
    corner = Candidate(
        1,
        "OTHER",
        50000,
        62000,
        52000,
        0.3,
        "MEDIUM",
        ("corner_geometry_motion",),
        (1,),
        scene_event={"kind": "CORNER_KICK", "status": "OBSERVED"},
    )
    goal = Candidate(
        2,
        "OTHER",
        100000,
        132000,
        120000,
        0.2,
        "MEDIUM",
        ("broadcast_goal_graphic",),
        (2,),
        broadcast_cue={"kind": "GOAL_GRAPHIC"},
    )
    high_motion = Candidate(3, "OTHER", 200000, 202000, 201000, 0.9, "MEDIUM", ("motion",), (3,))
    low_motion = Candidate(4, "OTHER", 300000, 302000, 301000, 0.1, "MEDIUM", ("motion",), (4,))
    # 누적 20초 예산 안에서 코너 7초·득점 직전 7초·최고 변화 후보 5초만 선별되는지 확인
    windows = candidateWindows(
        (low_motion, high_motion, goal, corner), 400000, max_total_ms=20000
    )
    assert windows == ((50500, 57500), (114000, 121000), (198500, 203500))
    assert sum(end - start for start, end in windows) <= 20000

# 후보 구간 한정 전달과 진행 보고 묶기 및 전체 범위 전환 확인
def test_window_progress(tmp_path, monkeypatch):
    # 시험용 원본과 메타데이터 및 샷 준비
    source, metadata, shots = setup(tmp_path)
    # 출력 기준 경로 구성
    root = tmp_path / "out"
    # 단일 변화 후보 생성
    candidate = Candidate(1, "OTHER", 2000, 3000, 2500, 0.7, "MEDIUM", ("motion",), (0,))
    # 전달 인자와 진행 보고 기록 공간 준비
    captured = {}
    reported = []

    # 관측 호출 인자 기록과 대량 표본 진행률 모사
    def scanStub(src, output, **kwargs):
        captured.update(kwargs)
        for index in range(1, 201):
            kwargs["progress"](
                {"processedSamples": index, "expectedSamples": 200, "timestampMs": index * 10}
            )
        return localPayload(src, root)

    # 단조 시계가 빠르게 진행되지 않는 환경 고정
    monkeypatch.setattr("replay_video.infrastructure.perception.time.monotonic", lambda: 100.0)
    # 기본 후보 한정 범위의 어댑터 실행
    adapter = PerceptionAdapter(
        progress=lambda stage, percent, msg: reported.append((stage, percent, msg)),
        observe=scanStub,
    )
    adapter(source, root, metadata, (candidate,), shots)
    # 후보 구간에 전후 여유를 더한 구간이 관측기로 전달되는지 확인
    assert captured["windows"] == ((500, 4500),)
    # 200회 표본 보고가 진행률 변화 단위로 묶여 크게 줄어드는지 확인
    assert 10 <= len(reported) <= 60
    # 관측 진행률이 30에서 88까지 올라가는지 확인
    assert reported[0][1] == 30 and reported[-1][1] == 88
    # 전체 스캔 범위 지정 시 후보 한정 구간을 전달하지 않는지 확인
    captured.clear()
    monkeypatch.setenv("WORKER_PERCEPTION_SCOPE", "full")
    PerceptionAdapter(observe=scanStub)(source, root, metadata, (candidate,), shots)
    assert "windows" not in captured

# 동일 장치와 경로에서 승인 모델 캐시 재사용과 초기화 확인
def test_model_cache(tmp_path, monkeypatch):
    # 각 모델 적재 횟수 기록 공간 준비
    loads = {"detector": 0, "role": 0, "pose": 0, "runs": 0}

    # 검출기 모형 선언
    class StubDetector:
        # 검출기 적재 횟수 기록과 경로·장치 보관
        def __init__(self, path, device="cpu"):
            loads["detector"] += 1
            self.path, self.device = path, device

    # 역할 모델 모형 선언
    class StubRole:
        # 역할 모델 적재 횟수 기록과 경로·장치 보관
        def __init__(self, path, device="cpu"):
            loads["role"] += 1
            self.path, self.device = path, device

    # 자세 모델 모형 선언
    class StubPose:
        # 자세 모델 적재 횟수 기록과 경로·장치 보관
        def __init__(self, path, device="cpu"):
            loads["pose"] += 1
            self.path, self.device = path, device

    # 모델 묶음 모형 선언
    class StubBundle:
        # 검출기와 역할 모델과 자세 모델 모형 보관
        def __init__(self, detector, role, pose):
            self.detector, self.role, self.pose = detector, role, pose

    # 관측 실행 모형 정의
    def stubObservations(source, output, models, **kwargs):
        loads["runs"] += 1
        return {"models": models, "windows": kwargs.get("windows")}

    # 모듈 계층 대역 생성
    pkg = ModuleType("replay_perception")
    mod_detector = ModuleType("replay_perception.detector")
    mod_detector.RtdetrDetector = StubDetector
    mod_assets = ModuleType("replay_perception.assets")
    mod_assets.directory = lambda: tmp_path / "detector"
    mod_weights = ModuleType("replay_perception.weights")
    mod_weights.directory = lambda kind: tmp_path / kind
    mod_operational = ModuleType("replay_perception.operational")
    mod_operational.ObserverModels = StubBundle
    mod_operational.observations = stubObservations
    mod_pose = ModuleType("replay_perception.pose")
    mod_pose.VitPoseEstimator = StubPose
    mod_roles = ModuleType("replay_perception.roles")
    mod_roles.YoloRoleDetector = StubRole

    for name, module in (
        ("replay_perception", pkg),
        ("replay_perception.detector", mod_detector),
        ("replay_perception.assets", mod_assets),
        ("replay_perception.weights", mod_weights),
        ("replay_perception.operational", mod_operational),
        ("replay_perception.pose", mod_pose),
        ("replay_perception.roles", mod_roles),
    ):
        monkeypatch.setitem(sys.modules, name, module)

    cacheReset()
    try:
        first = localScan(tmp_path / "a.mp4", tmp_path / "o1", duration_ms=1000, windows=((0, 500),))
        second = localScan(tmp_path / "b.mp4", tmp_path / "o2", duration_ms=1000)
        assert first["models"] is second["models"]
        assert first["windows"] == ((0, 500),)
        assert loads == {"detector": 1, "role": 1, "pose": 1, "runs": 2}
        cacheReset()
        third = localScan(tmp_path / "c.mp4", tmp_path / "o3", duration_ms=1000)
        assert third["models"] is not first["models"]
        assert loads == {"detector": 2, "role": 2, "pose": 2, "runs": 3}
    finally:
        cacheReset()

# 환경 변수 기반 표본 간격과 카메라 보정 활성화 설정 검증 확인
def test_sample_interval(monkeypatch):
    # 설정이 없거나 비어 있으면 기본 간격 100 사용
    monkeypatch.delenv("WORKER_PERCEPTION_INTERVAL_MS", raising=False)
    assert sampleIntervalMs() == 100
    monkeypatch.setenv("WORKER_PERCEPTION_INTERVAL_MS", "")
    assert sampleIntervalMs() == 100
    # 50에서 500 사이 정수만 허용하고 범위 밖이나 비정수 값 거부
    for text, expected in (("50", 50), ("100", 100), ("250", 250), ("500", 500)):
        monkeypatch.setenv("WORKER_PERCEPTION_INTERVAL_MS", text)
        assert sampleIntervalMs() == expected
    for invalid in ("49", "501", "0", "-50", "abc", "50.5"):
        monkeypatch.setenv("WORKER_PERCEPTION_INTERVAL_MS", invalid)
        with pytest.raises(ValueError, match="WORKER_PERCEPTION_INTERVAL_MS_INVALID"):
            sampleIntervalMs()
    # 카메라 보정은 기본 켬이며 켬과 끔 표기 인식과 알 수 없는 값 거부
    monkeypatch.delenv("WORKER_CAMERA_COMPENSATION", raising=False)
    assert cameraEnabled() is True
    for text in ("", "1", "true", "YES", "on"):
        monkeypatch.setenv("WORKER_CAMERA_COMPENSATION", text)
        assert cameraEnabled() is True
    for text in ("0", "false", "NO", "off"):
        monkeypatch.setenv("WORKER_CAMERA_COMPENSATION", text)
        assert cameraEnabled() is False
    monkeypatch.setenv("WORKER_CAMERA_COMPENSATION", "maybe")
    with pytest.raises(ValueError, match="WORKER_CAMERA_COMPENSATION_INVALID"):
        cameraEnabled()

# 휘슬 음향 단서의 우선 구간 포함과 어댑터 음향 연동 확인
def test_whistle_windows(tmp_path):
    # 세트피스·득점·일반 변화 후보 구성
    corner = Candidate(
        1,
        "OTHER",
        50000,
        62000,
        52000,
        0.3,
        "MEDIUM",
        ("corner_geometry_motion",),
        (1,),
        scene_event={"kind": "CORNER_KICK", "status": "OBSERVED"},
    )
    goal = Candidate(
        2,
        "OTHER",
        100000,
        132000,
        120000,
        0.2,
        "MEDIUM",
        ("broadcast_goal_graphic",),
        (2,),
        broadcast_cue={"kind": "GOAL_GRAPHIC"},
    )
    motion = Candidate(3, "OTHER", 200000, 202000, 201000, 0.9, "MEDIUM", ("motion",), (3,))
    # 휘슬 단서와 비휘슬 단서 혼합 입력 구성
    cues = [
        {"id": "whistle-1", "kind": "WHISTLE", "startMs": 20000, "endMs": 20500},
        {"id": "crowd-1", "kind": "CROWD_NOISE", "startMs": 80000, "endMs": 81000},
    ]
    # 12초 예산에서 휘슬 5초와 코너 7초가 득점 후보보다 우선 선별되는지 확인
    windows = candidateWindows(
        (motion, goal, corner), 400000, max_total_ms=12000, audio_cues=cues
    )
    assert windows == ((17000, 22000), (50500, 57500))
    # 종류 키 없는 원시 음향 단서와 빈 시각 후보 조합의 휘슬 구간 생성 확인
    raw_cues = [
        {"id": "audio-1", "startMs": 1000, "endMs": 1400, "peakFrequenciesHz": [3800], "frameCount": 4},
        {"id": "audio-2", "kind": "WHISTLE_LIKE_AUDIO", "startMs": 9000, "endMs": 9500},
    ]
    assert candidateWindows((), 10000, audio_cues=raw_cues) == ((0, 2900), (6000, 10000))
    # 음향 활성화 어댑터가 음향 입력의 휘슬 구간을 관측기에 전달하는지 확인
    source, metadata, shots = setup(tmp_path)
    root = tmp_path / "out"
    source_sha = hashlib.sha256(source.read_bytes()).hexdigest()
    captured = {}

    # 휘슬 단서를 포함한 시험 음향 관측 반환
    def stubAudio(_src, *, duration_ms, check_cancelled=None):
        return {
            "observations": {
                "sourceSha256": source_sha,
                "durationMs": duration_ms,
                "cues": [{"id": "w-1", "kind": "WHISTLE", "startMs": 5000, "endMs": 5400}],
            }
        }

    # 관측 호출 인자를 기록하고 버전 2 음향 보고서 반환
    def stubObserve(src, _output, **kwargs):
        captured.update(kwargs)
        raw = localPayload(src, root, observations=[])
        raw.update(
            schemaVersion="perception-run-v2",
            pipelineVersion="video-local-observers-av-v1",
            audio={"sourceSha256": source_sha, "cues": []},
        )
        return raw

    adapter = PerceptionAdapter(observe=stubObserve, audio_enabled=True, observe_audio=stubAudio)
    adapter(source, root, metadata, (), shots)
    assert captured["windows"] == ((2000, 6900),)

# 로컬 스캔의 카메라 어댑터 연결과 표본 간격 및 비활성화 설정 전달 확인
def test_camera_wiring(tmp_path, monkeypatch):
    recorded = []

    # 모델 생성 대역 선언
    class StubModel:

        # 경로와 장치 보관
        def __init__(self, path, device="cpu"):
            self.path, self.device = path, device

    # 모델 묶음 대역 선언
    class StubBundle:

        # 세 모델 보관
        def __init__(self, detector, role, pose):
            self.detector, self.role, self.pose = detector, role, pose

    # 관측 호출 인자 수집
    def stubObservations(source, output, models, **kwargs):
        recorded.append(kwargs)
        return {"ok": True}

    # 인식 패키지 모듈을 대역 모듈로 교체
    modules = {
        "replay_perception": ModuleType("replay_perception"),
        "replay_perception.detector": ModuleType("replay_perception.detector"),
        "replay_perception.assets": ModuleType("replay_perception.assets"),
        "replay_perception.weights": ModuleType("replay_perception.weights"),
        "replay_perception.operational": ModuleType("replay_perception.operational"),
        "replay_perception.pose": ModuleType("replay_perception.pose"),
        "replay_perception.roles": ModuleType("replay_perception.roles"),
    }
    modules["replay_perception.detector"].RtdetrDetector = StubModel
    modules["replay_perception.assets"].directory = lambda: tmp_path / "detector"
    modules["replay_perception.weights"].directory = lambda kind: tmp_path / kind
    modules["replay_perception.operational"].ObserverModels = StubBundle
    modules["replay_perception.operational"].observations = stubObservations
    modules["replay_perception.pose"].VitPoseEstimator = StubModel
    modules["replay_perception.roles"].YoloRoleDetector = StubModel
    for name, module in modules.items():
        monkeypatch.setitem(sys.modules, name, module)
    # 기본 설정과 간격 50과 카메라 보정 해제 순으로 세 번 실행
    monkeypatch.delenv("WORKER_PERCEPTION_INTERVAL_MS", raising=False)
    monkeypatch.delenv("WORKER_CAMERA_COMPENSATION", raising=False)
    cacheReset()
    try:
        localScan(tmp_path / "a.mp4", tmp_path / "o1", duration_ms=1000)
        monkeypatch.setenv("WORKER_PERCEPTION_INTERVAL_MS", "50")
        localScan(tmp_path / "b.mp4", tmp_path / "o2", duration_ms=1000)
        monkeypatch.setenv("WORKER_CAMERA_COMPENSATION", "0")
        localScan(tmp_path / "c.mp4", tmp_path / "o3", duration_ms=1000)
    finally:
        cacheReset()
    # 기본 간격 100과 실행별 카메라 보정기 연결 확인
    assert len(recorded) == 3
    first_observer = recorded[0]["frame_observer"]
    second_observer = recorded[1]["frame_observer"]
    assert recorded[0]["sample_interval_ms"] == 100
    assert isinstance(getattr(first_observer, "__self__", None), CameraAdapter)
    assert first_observer.__name__ == "update"
    # 간격 설정 반영과 실행 간 보정기 비공유 확인
    assert recorded[1]["sample_interval_ms"] == 50
    assert isinstance(getattr(second_observer, "__self__", None), CameraAdapter)
    assert first_observer.__self__ is not second_observer.__self__
    # 보정 해제 시 프레임 관측기 미연결 확인
    assert recorded[2]["frame_observer"] is None

# 로컬 스캔이 역할 이월과 쌍 잔류 관측을 켜서 전달하는지 확인
def test_carry_wiring(tmp_path, monkeypatch):
    recorded = []

    # 관측 호출 인자 수집
    def observations(source, output, models, **kwargs):
        recorded.append(kwargs)
        return {"ok": True}

    # 가중치를 읽지 않는 모델 생성 대역
    def model(path, **options):
        return path

    # 인식 패키지의 여섯 모듈을 대역 모듈로 교체
    exports = {
        "detector": {"RtdetrDetector": model},
        "assets": {"directory": lambda: tmp_path / "detector"},
        "weights": {"directory": lambda kind: tmp_path / kind},
        "operational": {"ObserverModels": lambda *items: items, "observations": observations},
        "pose": {"VitPoseEstimator": model},
        "roles": {"YoloRoleDetector": model},
    }
    monkeypatch.setitem(sys.modules, "replay_perception", ModuleType("replay_perception"))
    for name, items in exports.items():
        module = ModuleType(f"replay_perception.{name}")
        module.__dict__.update(items)
        monkeypatch.setitem(sys.modules, module.__name__, module)
    monkeypatch.setenv("WORKER_PERCEPTION_DEVICE", "cpu")
    cacheReset()
    try:
        localScan(tmp_path / "a.mp4", tmp_path / "o1", duration_ms=1000)
    finally:
        cacheReset()
    # 환경 변수 없이 항상 켜진 값 전달 확인
    assert [item["carry"] for item in recorded] == [True]

# 기본 후보 한정 관측 예산이 120초로 확장되었는지 확인
def test_default_window_budget(monkeypatch):
    monkeypatch.delenv("WORKER_PERCEPTION_MAX_SECONDS", raising=False)
    assert windowBudgetMs() == 120_000

# 환경 변수와 실행 장치별 역할 모델 CoreML 가속 설정과 전달 확인
def test_role_coreml_setting(tmp_path, monkeypatch):
    # 설정이 없을 때는 맥의 mps 장치에서만 사용
    monkeypatch.delenv("WORKER_ROLE_COREML", raising=False)
    assert roleCoremlEnabled("cpu") is False
    assert roleCoremlEnabled("mps") is (sys.platform == "darwin")
    # 끔 표기 네 가지 인식과 알 수 없는 값 거부
    for text in ("0", "false", "NO", "off"):
        monkeypatch.setenv("WORKER_ROLE_COREML", text)
        assert roleCoremlEnabled("mps") is False
    monkeypatch.setenv("WORKER_ROLE_COREML", "maybe")
    with pytest.raises(ValueError, match="WORKER_ROLE_COREML_INVALID"):
        roleCoremlEnabled("mps")

    role_calls = []

    # 검출과 자세 모델 생성 대역 선언
    class StubModel:

        # 경로와 장치 보관
        def __init__(self, path, device="cpu"):
            self.path, self.device = path, device

    # 역할 모델 CoreML 인자 기록 대역 선언
    class StubRole:

        # 전달된 장치와 CoreML 인자 기록
        def __init__(self, path, device="cpu", *, coreml=False):
            role_calls.append((device, coreml))

    # 모델 묶음 대역 선언
    class StubBundle:

        # 세 모델 보관
        def __init__(self, detector, role, pose):
            self.detector, self.role, self.pose = detector, role, pose

    # 인식 패키지 모듈을 대역 모듈로 교체
    modules = {
        "replay_perception": ModuleType("replay_perception"),
        "replay_perception.detector": ModuleType("replay_perception.detector"),
        "replay_perception.assets": ModuleType("replay_perception.assets"),
        "replay_perception.weights": ModuleType("replay_perception.weights"),
        "replay_perception.operational": ModuleType("replay_perception.operational"),
        "replay_perception.pose": ModuleType("replay_perception.pose"),
        "replay_perception.roles": ModuleType("replay_perception.roles"),
    }
    modules["replay_perception.detector"].RtdetrDetector = StubModel
    modules["replay_perception.assets"].directory = lambda: tmp_path / "detector"
    modules["replay_perception.weights"].directory = lambda kind: tmp_path / kind
    modules["replay_perception.operational"].ObserverModels = StubBundle
    modules["replay_perception.operational"].observations = lambda *args, **kwargs: {"ok": True}
    modules["replay_perception.pose"].VitPoseEstimator = StubModel
    modules["replay_perception.roles"].YoloRoleDetector = StubRole
    for name, module in modules.items():
        monkeypatch.setitem(sys.modules, name, module)
    # mps 장치에서 켬과 끔 설정으로 두 번 실행
    monkeypatch.setenv("WORKER_PERCEPTION_DEVICE", "mps")
    monkeypatch.setenv("WORKER_ROLE_COREML", "1")
    cacheReset()
    try:
        localScan(tmp_path / "a.mp4", tmp_path / "o1", duration_ms=1000)
        monkeypatch.setenv("WORKER_ROLE_COREML", "0")
        localScan(tmp_path / "b.mp4", tmp_path / "o2", duration_ms=1000)
    finally:
        cacheReset()
    # 역할 모델에 전달된 장치와 CoreML 사용 여부 확인
    expected_first = ("mps", sys.platform == "darwin")
    assert role_calls == [expected_first, ("mps", False)]

# 시각 후보나 시각 관측과 중첩되는 휘슬만 클립 필수 후보로 보장하고 음향 단독 생성 금지 확인
def test_whistle_visual_support() -> None:
    shots = (Shot(1, 0, 700_000),)
    cues = [
        {"id": "w1", "startMs": 348_700, "endMs": 349_500},
        {"id": "w2", "startMs": 349_600, "endMs": 349_800},
        {"id": "w3", "startMs": 627_000, "endMs": 627_400},
    ]
    # 시각 후보와 시각 관측이 모두 없으면 음향 단독 후보 미생성 확인
    assert whistleCandidates((), cues, 700_000, shots, raw_interactions=[]) == ()
    # 기존 열점 후보 중첩과 별도 시각 관측 중첩 휘슬의 클립 필수 보장 확인
    existing = (
        Candidate(50, "OTHER", 620_622, 628_611, 625_000, 0.7, "MEDIUM", ("PITCH_HOTSPOT",), (1,)),
    )
    visual_obs = [{"startMs": 345_812, "endMs": 350_700}]
    merged = whistleCandidates(existing, cues, 700_000, shots, raw_interactions=visual_obs)
    assert len(merged) == 2
    by_anchor = sorted(merged, key=lambda item: item.start_ms)
    assert WHISTLE_REASON in by_anchor[0].reasons and EVIDENCE_REASON in by_anchor[0].reasons
    assert by_anchor[0].start_ms <= 345_000 and by_anchor[0].end_ms >= 352_000
    assert by_anchor[1].index == 50
    assert WHISTLE_REASON in by_anchor[1].reasons and EVIDENCE_REASON in by_anchor[1].reasons

# 오탐 휘슬이 대량 발생해도 티어 0 상한으로 낙상·득점·코너 후보가 아사되지 않음 확인
def test_whistle_tier0_cap() -> None:
    # 5초짜리 휘슬 30건(총 150초)과 낙상·득점·코너 후보를 120초 예산에 투입
    whistles = [
        {"id": f"w-{idx}", "kind": "WHISTLE", "startMs": 10_000 + idx * 15_000, "endMs": 10_500 + idx * 15_000}
        for idx in range(30)
    ]
    fall = Candidate(
        1,
        "OTHER",
        500_000,
        506_000,
        503_000,
        0.8,
        "MEDIUM",
        ("PITCH_HOTSPOT", "PITCH_HOTSPOT_FALL"),
        (1,),
    )
    goal = Candidate(
        2,
        "OTHER",
        520_000,
        545_000,
        535_000,
        0.5,
        "MEDIUM",
        ("broadcast_goal_graphic",),
        (2,),
        broadcast_cue={"kind": "GOAL_GRAPHIC", "startMs": 540_000},
    )
    corner = Candidate(
        3,
        "OTHER",
        560_000,
        572_000,
        562_000,
        0.4,
        "MEDIUM",
        ("corner_geometry_motion",),
        (3,),
        scene_event={"kind": "CORNER_KICK", "status": "OBSERVED"},
    )
    windows = candidateWindows(
        (fall, goal, corner),
        600_000,
        max_total_ms=120_000,
        audio_cues=whistles,
    )
    assert windows is not None
    assert sum(end - start for start, end in windows) <= 120_000
    # 낙상·득점·코너 세 후보 구간이 모두 예산 안에 포함됐는지 확인
    assert any(start <= 503_000 <= end for start, end in windows)
    assert any(start <= 535_000 <= end for start, end in windows)
    assert any(start <= 562_000 <= end for start, end in windows)

# 넓은 경기장이나 경합 후보와 겹치는 휘슬이 비경기장 단독 휘슬보다 우선 선별되는지 확인
def test_whistle_pitch_overlap_priority() -> None:
    shots = (
        Shot(0, 0, 100_000, camera_angle=NON_PITCH_LABEL),
        Shot(1, 100_033, 300_000, camera_angle=PITCH_WIDE_LABEL),
    )
    # 앞쪽 비경기장 오탐 휘슬 10건과 뒤쪽 경기장 경합 중첩 휘슬 1건
    cues = [
        {"id": f"studio-{idx}", "kind": "WHISTLE", "startMs": 5_000 + idx * 8_000, "endMs": 5_500 + idx * 8_000}
        for idx in range(10)
    ] + [
        {"id": "pitch-whistle", "kind": "WHISTLE", "startMs": 150_000, "endMs": 150_500},
    ]
    fall = Candidate(
        1,
        "OTHER",
        200_000,
        206_000,
        203_000,
        0.8,
        "MEDIUM",
        ("PITCH_HOTSPOT", "PITCH_HOTSPOT_FALL"),
        (1,),
    )
    goal = Candidate(
        2,
        "OTHER",
        250_000,
        275_000,
        265_000,
        0.5,
        "MEDIUM",
        ("broadcast_goal_graphic",),
        (1,),
        broadcast_cue={"kind": "GOAL_GRAPHIC", "startMs": 270_000},
    )
    windows = candidateWindows(
        (fall, goal),
        300_000,
        max_total_ms=20_000,
        audio_cues=cues,
        shots=shots,
    )
    assert windows is not None
    # 경기장 휘슬과 낙상과 득점이 모두 20초 예산에 들고 비경기장 휘슬은 밀려나는지 확인
    assert any(start <= 150_000 <= end for start, end in windows)
    assert any(start <= 203_000 <= end for start, end in windows)
    assert any(start <= 265_000 <= end for start, end in windows)
    assert not any(end <= 100_000 for _start, end in windows)

# VAR 자막 중단 후보를 앞선 라이브 낙상 열점 또는 휘슬 샷으로 역추적하는지 확인
def test_var_preceding_candidates_trace_origin() -> None:
    shots = (
        Shot(0, 690_000, 710_000, camera_angle=PITCH_WIDE_LABEL, is_replay=False),
        Shot(1, 710_100, 720_000, camera_angle=NON_PITCH_LABEL),
        Shot(2, 720_100, 732_000, camera_angle=PITCH_WIDE_LABEL, is_replay=False),
    )
    hotspot = Candidate(
        1,
        "OTHER",
        703_000,
        708_000,
        705_000,
        0.75,
        "MEDIUM",
        ("PITCH_HOTSPOT", "PITCH_HOTSPOT_FALL", "PITCH_HOTSPOT_CLASH"),
        (0,),
    )
    var_wait = Candidate(
        2,
        "OTHER",
        721_000,
        731_000,
        725_000,
        0.9,
        "HIGH",
        ("BROADCAST_VAR_OVERLAY", EVIDENCE_REASON),
        (2,),
    )
    cues = [{"id": "w1", "kind": "WHISTLE", "startMs": 709_500, "endMs": 709_800}]
    traced = varPrecedingCandidates((hotspot, var_wait), cues, shots, 800_000)
    by_idx = {item.index: item for item in traced}
    assert "BROADCAST_VAR_OVERLAY" in by_idx[1].reasons
    assert VAR_ORIGIN_REASON in by_idx[1].reasons
    assert by_idx[1].end_ms >= 710_500
    assert VAR_WAIT_REASON in by_idx[2].reasons

    # 열점 없이 휘슬만 있는 경우도 새 원장면 후보 생성과 대기 화면 표지 부여 확인
    traced_whistle = varPrecedingCandidates((var_wait,), cues, shots, 800_000)
    origins = [item for item in traced_whistle if VAR_ORIGIN_REASON in item.reasons]
    assert len(origins) == 1
    assert origins[0].start_ms <= 709_500 <= origins[0].end_ms
    assert VAR_WAIT_REASON in next(item for item in traced_whistle if item.index == 2).reasons

# 근거 없는 리플레이 후보가 낙상 열점을 밀어내지 않고 0순위 예산이 60퍼센트 상한을 지키는지 확인
def test_bare_replay_does_not_starve_fall_hotspots() -> None:
    bare_replays = tuple(
        Candidate(
            idx,
            "OTHER",
            10_000 + idx * 25_000,
            24_000 + idx * 25_000,
            16_000 + idx * 25_000,
            0.8,
            "HIGH",
            ("BROADCAST_REPLAY_ORIGIN", EVIDENCE_REASON),
            (idx,),
        )
        for idx in range(3)
    )
    fall = Candidate(
        10,
        "OTHER",
        150_000,
        156_000,
        153_000,
        0.75,
        "MEDIUM",
        ("PITCH_HOTSPOT", "PITCH_HOTSPOT_FALL", "PITCH_HOTSPOT_CLASH"),
        (10,),
    )
    windows = candidateWindows(
        (*bare_replays, fall),
        300_000,
        padding_ms=0,
        max_total_ms=30_000,
    )
    assert windows is not None
    assert any(start <= 153_000 <= end for start, end in windows)

# 14초 리플레이 원장면과 인접 낙상 열점이 18초 상한 안에서 병합되는지 확인
def test_editorial_replay_merges_adjacent_fall_hotspot() -> None:
    replay_origin = Candidate(
        46,
        "OTHER",
        665_000,
        679_000,
        675_000,
        0.8,
        "HIGH",
        ("BROADCAST_REPLAY_ORIGIN", EVIDENCE_REASON),
        (10,),
    )
    hotspot = PitchHotspot(
        shot_index=10,
        start_ms=665_000,
        end_ms=669_000,
        peak_ms=667_000,
        score=9.0,
        max_energy=4.0,
        falls=1,
        ball_duels=0,
        clashes=1,
        reasons=("PITCH_HOTSPOT", "PITCH_HOTSPOT_FALL", "PITCH_HOTSPOT_CLASH"),
    )
    merged = hotspotCandidates((replay_origin,), (hotspot,), 800_000)
    assert len(merged) == 1
    assert "BROADCAST_REPLAY_ORIGIN" in merged[0].reasons
    assert "PITCH_HOTSPOT_FALL" in merged[0].reasons

# 긴 샷 중반 휘슬은 제외하고 직전 클로즈업 말미 재개 휘슬과 득점 차단·상한 3건 확인
def test_penalty_preceding_filters_midplay_and_goal_cuts() -> None:
    shots = (
        Shot(0, 100_000, 110_000, camera_angle=PITCH_WIDE_LABEL, is_replay=False),
        Shot(1, 110_100, 118_000, camera_angle=NON_PITCH_LABEL),
        Shot(2, 118_100, 140_000, camera_angle=PITCH_WIDE_LABEL, is_replay=False),
        Shot(3, 200_000, 210_000, camera_angle=PITCH_WIDE_LABEL, is_replay=False),
        Shot(4, 210_100, 218_000, camera_angle=NON_PITCH_LABEL),
        Shot(5, 218_100, 230_000, camera_angle=PITCH_WIDE_LABEL, is_replay=False),
    )
    # 128s는 샷 2 시작(118.1s) 뒤 9.9s이므로 재개 킥에서 제외
    midplay_whistle = [{"id": "m1", "kind": "WHISTLE", "startMs": 128_000, "endMs": 128_400}]
    assert penaltyPrecedingCandidates((), midplay_whistle, shots, 300_000) == ()

    # 직전 클로즈업 말미 휘슬(217s)은 재개 킥 후보에 표지 부여하고 원장면 생성
    restart_cand = Candidate(
        9,
        "OTHER",
        218_000,
        224_000,
        220_000,
        0.7,
        "MEDIUM",
        ("PITCH_HOTSPOT", "PITCH_HOTSPOT_FALL"),
        (5,),
    )
    closeup_whistle = [{"id": "c1", "kind": "WHISTLE", "startMs": 217_000, "endMs": 217_300}]
    traced = penaltyPrecedingCandidates((restart_cand,), closeup_whistle, shots, 300_000)
    by_idx = {item.index: item for item in traced}
    assert RESTART_KICK_REASON in by_idx[9].reasons
    assert any("PENALTY_PRECEDING_PLAY" in item.reasons for item in traced)

    # 득점 그래픽 인접 샷은 가짜 PK 원장면으로 역추적하지 않음
    goal_cand = Candidate(
        5,
        "OTHER",
        195_000,
        212_000,
        208_000,
        0.8,
        "HIGH",
        ("broadcast_goal_graphic",),
        (3,),
        broadcast_cue={"kind": "GOAL_GRAPHIC", "startMs": 208_000},
    )
    blocked = penaltyPrecedingCandidates((goal_cand,), closeup_whistle, shots, 300_000)
    assert all("PENALTY_PRECEDING_PLAY" not in item.reasons for item in blocked)
