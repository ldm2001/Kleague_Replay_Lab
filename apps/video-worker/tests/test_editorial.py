"""중계 편집 리플레이 역추적과 VAR 자막 및 중단 패턴 단위 시험"""
from __future__ import annotations
import cv2
import numpy as np
from replay_video.domain.models import Shot
from replay_video.infrastructure.editorial import (
    EditorialObserver,
    VarBannerDetector,
    annotateShots,
    editorialEvents,
)
from replay_video.infrastructure.pitch import NON_PITCH_LABEL, PITCH_WIDE_LABEL

# 지정 위치에 밝은 VAR 텍스트를 그린 시험 프레임 생성
def varFrame(x: int = 80, y: int = 56, width: int = 960, height: int = 540) -> np.ndarray:
    frame = np.full((height, width, 3), (35, 110, 35), dtype=np.uint8)
    cv2.putText(frame, "VAR", (x, y), cv2.FONT_HERSHEY_DUPLEX, 1.1, (250, 250, 250), 3, cv2.LINE_AA)
    return frame

# 정지 픽셀 잠금 VAR 자막 포착과 이동 광고판 오탐 차단 확인
def test_var_banner_pixel_lock() -> None:
    locked = VarBannerDetector()
    for ts in (0, 500, 1_000, 1_500):
        locked.frame(varFrame(80, 56), ts)
    spans = locked.spans()
    assert len(spans) == 1
    assert spans[0]["startMs"] == 0
    assert spans[0]["endMs"] >= 1_000

    # 카메라 패닝처럼 매 표본 위치가 이동하는 광고판 VAR 문구는 거부
    moving = VarBannerDetector()
    for idx, ts in enumerate((0, 500, 1_000, 1_500)):
        moving.frame(varFrame(80 + idx * 24, 56), ts)
    assert moving.spans() == []

# 반복 전환 그래픽과 슬로모션 기반 리플레이 판별 및 비득점 원장면 역추적 확인
def test_annotate_shots_and_replay_origin() -> None:
    desc_wipe = [1.0 if idx % 2 == 0 else -1.0 for idx in range(24 * 14 * 3)]
    desc_live = [0.2 if idx < 50 else -0.2 for idx in range(24 * 14 * 3)]
    editorial = {
        "method": "broadcast-editorial-v1",
        "segments": [
            {"continuityId": 0, "startMs": 0, "endMs": 6_000, "samples": 90, "medianGrass": 0.65, "dupRatio": 0.02, "descriptor": desc_live},
            {"continuityId": 1, "startMs": 6_100, "endMs": 7_100, "samples": 15, "medianGrass": 0.02, "dupRatio": 0.0, "descriptor": desc_wipe},
            {"continuityId": 2, "startMs": 7_200, "endMs": 12_000, "samples": 72, "medianGrass": 0.62, "dupRatio": 0.42, "descriptor": desc_live},
            {"continuityId": 3, "startMs": 12_100, "endMs": 13_100, "samples": 15, "medianGrass": 0.02, "dupRatio": 0.0, "descriptor": desc_wipe},
            {"continuityId": 4, "startMs": 20_000, "endMs": 26_000, "samples": 90, "medianGrass": 0.65, "dupRatio": 0.02, "descriptor": desc_live},
            {"continuityId": 5, "startMs": 26_100, "endMs": 27_100, "samples": 15, "medianGrass": 0.02, "dupRatio": 0.0, "descriptor": desc_wipe},
        ],
        "varSpans": [{"startMs": 30_000, "endMs": 34_000}],
    }
    shots = (
        Shot(0, 0, 6_000, camera_angle=PITCH_WIDE_LABEL),
        Shot(1, 6_100, 7_100, camera_angle=NON_PITCH_LABEL),
        Shot(2, 7_200, 12_000, camera_angle=PITCH_WIDE_LABEL),
        Shot(3, 12_100, 13_100, camera_angle=NON_PITCH_LABEL),
        Shot(4, 20_000, 26_000, camera_angle=PITCH_WIDE_LABEL),
        Shot(5, 26_100, 27_100, camera_angle=NON_PITCH_LABEL),
    )
    annotated = annotateShots(shots, editorial, scoreboard=None)
    assert annotated[0].is_replay is False
    assert annotated[0].playback_speed == "NORMAL"
    assert annotated[2].is_replay is True
    assert annotated[2].playback_speed == "SLOW"

    events, replay_spans = editorialEvents(annotated, editorial, None, (), 40_000)
    assert replay_spans == [(7_200, 12_000)]
    reasons = {item["reason"]: item for item in events}
    assert "BROADCAST_REPLAY_ORIGIN" in reasons
    assert reasons["BROADCAST_REPLAY_ORIGIN"]["shotIndex"] == 0
    assert "BROADCAST_VAR_OVERLAY" in reasons
    assert reasons["BROADCAST_VAR_OVERLAY"]["shotIndex"] == 4

    # 정상 득점 직후 리플레이는 원장면 역추적에서 제외
    normal_goal_events, _ = editorialEvents(
        annotated,
        {"method": "broadcast-editorial-v1", "segments": editorial["segments"], "varSpans": []},
        None,
        [{"startMs": 6_000, "endMs": 8_000}],
        40_000,
    )
    assert all(item["reason"] != "BROADCAST_REPLAY_ORIGIN" for item in normal_goal_events)

# 넓은 라이브 샷 뒤 클로즈업 2개 이상 장기 중단 패턴 역추적과 단순 관측기 출력 확인
def test_stop_pattern_and_observer_summary() -> None:
    shots = (
        Shot(0, 0, 8_000, camera_angle=PITCH_WIDE_LABEL, is_replay=False),
        Shot(1, 8_100, 10_200, camera_angle=NON_PITCH_LABEL),
        Shot(2, 10_300, 12_500, camera_angle=NON_PITCH_LABEL),
        Shot(3, 12_600, 18_000, camera_angle=PITCH_WIDE_LABEL, is_replay=False),
    )
    events, _ = editorialEvents(shots, {"segments": [], "varSpans": []}, None, (), 20_000)
    assert [item["reason"] for item in events] == ["BROADCAST_STOP_PATTERN"]
    assert events[0]["shotIndex"] == 0
    assert events[0]["startMs"] == 0
    assert events[0]["endMs"] == 8_000

    obs = EditorialObserver()
    small = np.full((180, 320, 3), (35, 110, 35), dtype=np.uint8)
    gray = np.full((180, 320), 90, dtype=np.uint8)
    obs.frame(varFrame(80, 56), small, gray, 0, 0, 0.7, False)
    obs.frame(varFrame(80, 56), small, gray, 67, 0, 0.7, False)
    summary = obs.summary()
    assert summary["method"] == "broadcast-editorial-v1"
    assert len(summary["segments"]) == 1
    assert summary["segments"][0]["dupRatio"] == 1.0

# 긴 영상 말미의 종료 휘슬 중단 패턴은 인접 VAR·득점이 없으면 제외하고 인접 시 유지 확인
def test_end_of_video_stop_pattern_guard() -> None:
    shots = (
        Shot(0, 100_000, 106_000, camera_angle=PITCH_WIDE_LABEL, is_replay=False),
        Shot(1, 106_100, 109_000, camera_angle=NON_PITCH_LABEL),
        Shot(2, 109_100, 112_000, camera_angle=NON_PITCH_LABEL),
        Shot(3, 180_000, 188_000, camera_angle=PITCH_WIDE_LABEL, is_replay=False),
        Shot(4, 188_100, 191_000, camera_angle=NON_PITCH_LABEL),
        Shot(5, 191_100, 194_000, camera_angle=NON_PITCH_LABEL),
    )
    events, _ = editorialEvents(shots, {"segments": [], "varSpans": []}, None, (), 200_000)
    assert [item["shotIndex"] for item in events if item["reason"] == "BROADCAST_STOP_PATTERN"] == [0]

    # 인접 VAR 자막이 있으면 영상 말미라도 중단 패턴을 보존
    with_var, _ = editorialEvents(
        shots,
        {"segments": [], "varSpans": [{"startMs": 195_000, "endMs": 198_000}]},
        None,
        (),
        200_000,
    )
    assert 3 in [item["shotIndex"] for item in with_var if item["reason"] == "BROADCAST_STOP_PATTERN"]

# 첫 점수판 등장 전 인트로 중단 패턴은 제외하고 등장 이후 중단 패턴은 유지 확인
def test_pre_scoreboard_intro_stop_pattern_excluded() -> None:
    shots = (
        Shot(0, 0, 5_000, camera_angle=PITCH_WIDE_LABEL, is_replay=False),
        Shot(1, 5_100, 8_000, camera_angle=NON_PITCH_LABEL),
        Shot(2, 8_100, 11_000, camera_angle=NON_PITCH_LABEL),
        Shot(3, 80_000, 86_000, camera_angle=PITCH_WIDE_LABEL, is_replay=False),
        Shot(4, 86_100, 89_000, camera_angle=NON_PITCH_LABEL),
        Shot(5, 89_100, 92_000, camera_angle=NON_PITCH_LABEL),
    )
    board = {"status": "OBSERVED", "spans": [{"startMs": 70_000, "endMs": 120_000}]}
    events, _ = editorialEvents(shots, {"segments": [], "varSpans": []}, board, (), 150_000)
    assert [item["shotIndex"] for item in events if item["reason"] == "BROADCAST_STOP_PATTERN"] == [3]

# 되돌아간 점수 변화는 인접 리플레이를 억제하지 않고 득점 표시가 없을 때만 되돌림 사건을 생성하는지 확인
def test_reverted_score_keeps_replay_and_emits_event_without_goal_cue() -> None:
    shots = (
        Shot(0, 100_000, 112_000, camera_angle=PITCH_WIDE_LABEL, is_replay=False),
        Shot(1, 112_100, 120_000, camera_angle=NON_PITCH_LABEL, is_replay=True),
    )
    board = {
        "status": "OBSERVED",
        "spans": [{"startMs": 50_000, "endMs": 180_000}],
        "changes": [
            {"atMs": 110_000, "cell": "LEFT", "restores": False},
            {"atMs": 150_000, "cell": "LEFT", "restores": True},
        ],
    }
    events, _ = editorialEvents(shots, {"segments": [], "varSpans": []}, board, (), 200_000)
    reasons = [item["reason"] for item in events]
    assert "BROADCAST_SCORE_REVERT" in reasons
    assert "BROADCAST_REPLAY_ORIGIN" in reasons

    with_cue, _ = editorialEvents(
        shots,
        {"segments": [], "varSpans": []},
        board,
        [{"kind": "GOAL_GRAPHIC", "startMs": 108_000, "endMs": 108_400}],
        200_000,
    )
    cue_reasons = [item["reason"] for item in with_cue]
    assert "BROADCAST_SCORE_REVERT" not in cue_reasons
    assert "BROADCAST_REPLAY_ORIGIN" in cue_reasons
