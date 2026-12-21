from __future__ import annotations
import gzip
import hashlib
import json
import pytest
from replay_video.domain.interactions import (
    InteractionObservations,
    METHOD_V4,
    SCHEMA_V4,
    penaltyMargin,
)
from replay_video.domain.models import Shot
from replay_video.infrastructure.interactions import enrichment
from replay_video.infrastructure.perception import pitchCalibEnabled

# 시험용 원본 해시 정의
SOURCE_SHA = "a" * 64

# 시험용 프레임 관측 행 생성
def frameRow(
    ms: int,
    box_a: list[float],
    box_b: list[float],
    *,
    pitch: dict | None = None,
) -> dict:
    # 두 선수 검출과 측정된 카메라 상태를 담은 프레임 행 구성
    row = {
        "kind": "FRAME",
        "sourceSha256": SOURCE_SHA,
        "continuityId": 1,
        "frame": {
            "timestampMs": ms,
            "width": 1050,
            "height": 680,
            "streamIndex": 0,
            "pts": ms,
            "timeBase": {"numerator": 1, "denominator": 1000},
            "originPts": 0,
            "originTimeBase": {"numerator": 1, "denominator": 1000},
        },
        "camera": {
            "state": "MEASURED",
            "reason": None,
            "fromTimestampMs": ms - 100 if ms > 0 else None,
            "affine": [1.0, 0.0, 0.0, 0.0, 1.0, 0.0],
        },
        # 같은 상호작용에 묶인 두 추적의 사람 상자
        "detections": [
            {"detectionId": 1, "trackId": "track-a", "label": "person", "box": box_a, "score": 0.9},
            {"detectionId": 2, "trackId": "track-b", "label": "person", "box": box_b, "score": 0.9},
        ],
        "poses": [],
        "interactions": [
            {"id": f"int-{ms}", "actorTrackIds": ["track-a", "track-b"], "endMs": ms}
        ],
    }
    # 피치 보정 관측은 주어졌을 때만 포함
    if pitch is not None:
        row["pitch"] = pitch
    return row

# 환경 변수 기반 피치 보정 활성화 설정과 오류 거부 확인
def test_pitch_calib_setting(monkeypatch) -> None:
    monkeypatch.delenv("WORKER_PITCH_CALIB", raising=False)
    assert pitchCalibEnabled() is True
    for text in ("0", "false", "NO", "off"):
        monkeypatch.setenv("WORKER_PITCH_CALIB", text)
        assert pitchCalibEnabled() is False
    monkeypatch.setenv("WORKER_PITCH_CALIB", "invalid")
    with pytest.raises(ValueError, match="WORKER_PITCH_CALIB_INVALID"):
        pitchCalibEnabled()

# 판본 4 피치 미터 거리·페널티박스 경계 거리 및 미보정 프레임 폴백 확인
def test_v4_pitch_distances() -> None:
    # 10px = 1m 단순 축척 호모그래피로 발끝 미터 투영 정밀 검증
    scale_i2w = [[0.1, 0.0, 0.0], [0.0, 0.1, 0.0], [0.0, 0.0, 1.0]]
    calibrated = {"status": "CALIBRATED", "reprojErrorPx": 2.4, "i2w": scale_i2w}
    engine = InteractionObservations(SOURCE_SHA, compensated=True, rich=True, pitch=True)

    # 왼쪽 페널티박스 안쪽 두 선수 발끝 거리 8m와 박스 안쪽 음수 거리 확인
    inside = engine.update(
        frameRow(100, [80.0, 200.0, 120.0, 300.0], [80.0, 280.0, 120.0, 380.0], pitch=calibrated),
        "shot-1",
    )
    assert len(inside) == 1
    obs = inside[0]
    assert obs["schemaVersion"] == SCHEMA_V4
    assert obs["method"]["id"] == METHOD_V4
    m = obs["measurements"]
    assert m["pitchFootDistanceM"]["state"] == "MEASURED"
    assert m["pitchFootDistanceM"]["value"] == pytest.approx(8.0)
    assert m["pitchFootDistanceM"]["unit"] == "m"
    assert m["pitchMidX"]["value"] == pytest.approx(10.0)
    assert m["pitchMidY"]["value"] == pytest.approx(34.0)
    assert m["penaltyBoxMarginM"]["value"] == pytest.approx(-6.5)
    assert m["pitchReprojErrorPx"]["value"] == pytest.approx(2.4)

    # 박스 밖 중앙선 근처 두 선수 발끝 -> 양수 경계 거리 확인
    outside = engine.update(
        frameRow(200, [500.0, 240.0, 540.0, 340.0], [510.0, 240.0, 550.0, 340.0], pitch=calibrated),
        "shot-1",
    )[0]["measurements"]
    assert outside["pitchFootDistanceM"]["value"] == pytest.approx(1.0)
    assert outside["penaltyBoxMarginM"]["value"] == pytest.approx(36.0)

    # 피치 보정 없는 클로즈업 프레임은 미확인 사유 기록
    missing = engine.update(
        frameRow(300, [500.0, 240.0, 540.0, 340.0], [510.0, 240.0, 550.0, 340.0], pitch=None),
        "shot-1",
    )[0]["measurements"]
    assert missing["pitchFootDistanceM"]["state"] == "UNKNOWN"
    assert missing["pitchFootDistanceM"]["reasons"] == ["PITCH_CALIBRATION_UNAVAILABLE"]
    assert penaltyMargin(16.5, 34.0) == pytest.approx(0.0)

# 보강 파이프라인의 피치 블록 자동 감지 및 판본 4 산출물 생성 확인
def test_enrichment_auto_v4(tmp_path) -> None:
    raw_path = tmp_path / "perception.jsonl.gz"
    # 화소 10개를 1미터로 바꾸는 보정 행렬과 보정된 프레임 한 행 구성
    scale_i2w = [[0.1, 0.0, 0.0], [0.0, 0.1, 0.0], [0.0, 0.0, 1.0]]
    rows = [
        {"kind": "HEADER", "sourceSha256": SOURCE_SHA},
        frameRow(
            100,
            [80.0, 200.0, 120.0, 300.0],
            [90.0, 200.0, 130.0, 300.0],
            pitch={"status": "CALIBRATED", "reprojErrorPx": 1.8, "i2w": scale_i2w},
        ),
    ]
    # 관측 파일 기록과 산출물 정보 구성
    with gzip.open(raw_path, "wb") as stream:
        for item in rows:
            stream.write((json.dumps(item) + "\n").encode())
    artifact = {
        "path": raw_path.name,
        "contentType": "application/gzip",
        "sizeBytes": raw_path.stat().st_size,
        "contentSha256": hashlib.sha256(raw_path.read_bytes()).hexdigest(),
    }
    # 보강 실행 후 상호작용 관측 머리 행과 본문 행 읽음
    shots = (Shot(index=0, start_ms=0, end_ms=1000),)
    out = enrichment(tmp_path, artifact, SOURCE_SHA, shots, (), rich=True)
    enriched_rows = [
        json.loads(line)
        for line in gzip.open(tmp_path / out["path"], "rt", encoding="utf-8")
    ]
    header = next(r for r in enriched_rows if r.get("kind") == "INTERACTION_OBSERVATION_HEADER")
    obs = next(r for r in enriched_rows if r.get("kind") == "INTERACTION_OBSERVATION")
    # 피치 보정이 있으면 v4 스키마와 미터 단위 측정값 기록 확인
    assert header["schemaVersion"] == SCHEMA_V4
    assert header["method"] == METHOD_V4
    assert obs["measurements"]["pitchFootDistanceM"]["value"] == pytest.approx(1.0)
    assert obs["measurements"]["penaltyBoxMarginM"]["value"] == pytest.approx(-6.0)
