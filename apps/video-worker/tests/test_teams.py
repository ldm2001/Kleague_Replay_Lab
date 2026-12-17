from __future__ import annotations
from dataclasses import dataclass
import cv2
import numpy as np
from replay_video.domain.interactions import InteractionObservations
from replay_video.infrastructure import streams
from replay_video.infrastructure.hotspots import frameEnergy
from replay_video.infrastructure.pitch import turfMask
from replay_video.infrastructure.streams import decoderArgs
from replay_video.infrastructure.teams import (
    TeamTracker,
    isolatedIndices,
    labTag,
    sameTeam,
    teamPalette,
    teamTag,
    torsoLab,
)
from fixtures.interaction import frame as interactionFrame


@dataclass(frozen=True, slots=True)
class FakeDet:
    label: str
    box: tuple[float, float, float, float]


# 잔디색 바탕의 합성 경기장 화면 생성
def pitchFrame(width: int = 320, height: int = 180) -> np.ndarray:
    frame = np.zeros((height, width, 3), dtype=np.uint8)
    frame[:36, :] = (40, 30, 30)
    frame[36:, :] = (55, 150, 65)
    return frame

# 지정 상자 중앙에 단색 유니폼 상의를 그린 경기장 화면 생성
def paintedJersey(
    bgr: tuple[int, int, int],
    box: tuple[int, int, int, int] = (120, 60, 160, 150),
) -> np.ndarray:
    frame = pitchFrame()
    x1, y1, x2, y2 = box
    frame[y1:y2, x1 + 6 : x2 - 6] = bgr
    return frame

# 상의 색상 추출의 잔디 제거와 형광 노랑 심판 보호 및 녹색 유니폼 폴백 확인
def test_torso_grass_mask_and_neon_referee() -> None:
    box = (120.0, 60.0, 160.0, 150.0)
    navy_frame = paintedJersey((55, 25, 18))
    navy_lab = torsoLab(navy_frame, box)
    assert navy_lab is not None
    assert navy_lab[0] < 35.0 and navy_lab[2] < 0.0

    # 형광 노랑 심판 유니폼은 명도 상한으로 잔디 제거 대상에서 보호
    ref_frame = paintedJersey((25, 250, 245))
    ref_lab = torsoLab(ref_frame, box)
    assert ref_lab is not None
    assert ref_lab[0] > 85.0 and ref_lab[2] > 50.0

    # 녹색 유니폼처럼 잔디와 색상이 겹치면 전체 중앙값으로 안전 폴백
    green_lab = torsoLab(pitchFrame(), box)
    assert green_lab is not None and green_lab[1] < -15.0

# 겹침 상자 제외와 고립 상자 선별 확인
def test_isolated_indices() -> None:
    boxes = [
        (10.0, 10.0, 40.0, 70.0),
        (18.0, 12.0, 48.0, 72.0),
        (120.0, 20.0, 150.0, 80.0),
    ]
    assert isolatedIndices(boxes) == (2,)

# 전역 팀 팔레트 보정과 심판 예외 분리 및 저대비 안전 해제 확인
def test_palette_clustering_and_low_contrast_guard() -> None:
    navy = [(16.0 + (i % 3), 3.0, -20.0 + (i % 2)) for i in range(12)]
    white = [(88.0 - (i % 3), -1.0, 2.0 - (i % 2)) for i in range(12)]
    neon_ref = (94.0, -20.0, 82.0)
    orange_gk = (65.0, 52.0, 68.0)

    palette = teamPalette([*navy, *white, neon_ref, orange_gk])
    assert palette is not None
    assert palette.delta_e >= 20.0

    tag_navy = labTag(navy[0], palette)
    tag_white = labTag(white[0], palette)
    assert {tag_navy, tag_white} == {"A", "B"}
    assert labTag(neon_ref, palette) == "OUTLIER"
    assert labTag(orange_gk, palette) == "OUTLIER"

    # 동일 팀 판정은 A·B 확정 태그에만 적용하고 예외와 미분류는 보존
    assert sameTeam(tag_navy, tag_navy) is True
    assert sameTeam(tag_navy, tag_white) is False
    assert sameTeam("OUTLIER", "OUTLIER") is False
    assert sameTeam(None, None) is False

    # 상의 화면에서 직접 태그 조회 확인
    assert teamTag(paintedJersey((55, 25, 18)), (120.0, 60.0, 160.0, 150.0), palette) == tag_navy

    # 저대비 단색 표본과 표본 수 부족은 안전 해제 반환
    similar = [(50.0 + (i % 4), 0.0, 0.0) for i in range(20)]
    assert teamPalette(similar) is None
    assert teamPalette(navy[:4]) is None

# 동일 팀 경합 제외와 상대 팀 및 골키퍼 충돌 보존 확인
def test_frame_energy_team_filtering() -> None:
    mask, _, pbbox = turfMask(pitchFrame(320, 180))
    w, h = 640, 360

    # 급접근 쌍의 동일 팀 제외와 상대 팀 보존
    prev_pair = [(200.0, 190.0, 224.0, 248.0), (290.0, 190.0, 314.0, 248.0)]
    cur_pair = [
        FakeDet("person", (240, 190, 264, 248)),
        FakeDet("person", (262, 190, 286, 248)),
    ]
    e_same, _, _, c_same, _ = frameEnergy(cur_pair, mask, pbbox, w, h, prev_pair, teams=("A", "A"))
    assert e_same == 0.0 and c_same == 0
    e_opp, _, _, c_opp, _ = frameEnergy(cur_pair, mask, pbbox, w, h, prev_pair, teams=("A", "B"))
    assert e_opp >= 1.9 and c_opp >= 1

    # 낙상 옆 서 있는 선수의 동일 팀 제외와 골키퍼 예외 보존
    fall_duel = [
        FakeDet("person", (260, 205, 310, 245)),
        FakeDet("person", (305, 190, 330, 248)),
    ]
    e_fall_same, f_same, _, _, _ = frameEnergy(
        fall_duel, mask, pbbox, w, h, None, teams=("A", "A")
    )
    assert e_fall_same == 0.0 and f_same == 0
    e_fall_gk, f_gk, _, _, _ = frameEnergy(
        fall_duel, mask, pbbox, w, h, None, teams=("A", "OUTLIER")
    )
    assert e_fall_gk >= 3.5 and f_gk >= 1

    # 공 근접 두 선수의 동일 팀 제외와 상대 팀 보존
    ball_duel = [
        FakeDet("person", (240, 190, 264, 248)),
        FakeDet("person", (270, 190, 294, 248)),
        FakeDet("sports ball", (263, 225, 271, 233)),
    ]
    _, _, b_same, _, _ = frameEnergy(ball_duel, mask, pbbox, w, h, None, teams=("B", "B"))
    assert b_same == 0
    _, _, b_opp, _, _ = frameEnergy(ball_duel, mask, pbbox, w, h, None, teams=("A", "B"))
    assert b_opp >= 1

# AV1 중앙처리장치 고속 복호화 선택과 H264 하드웨어 가속 유지 확인
def test_av1_cpu_decoder_args(monkeypatch) -> None:
    monkeypatch.setattr(streams, "hwaccel", lambda encoder=False: True)
    assert decoderArgs("av1") == []
    assert decoderArgs("h264") == ["-hwaccel", "videotoolbox"]
    assert decoderArgs("hevc") == ["-hwaccel", "videotoolbox"]

# 2단계 추적 조각 다수결 팀 분류와 상호작용 동일 팀 필터링 확인
def test_stage2_team_tracker_and_interaction_filter() -> None:
    @dataclass
    class TrackDet:
        label: str
        track_id: str
        box: tuple[float, float, float, float]

    # 어두운 팀과 밝은 팀 및 빨간 골키퍼를 포함한 RGB 잔디 화면 구성
    bgr = pitchFrame(320, 180)
    dark_boxes = [(30 + i * 32, 40, 52 + i * 32, 110) for i in range(7)]
    light_boxes = [(30 + i * 32, 120, 52 + i * 32, 175) for i in range(7)]
    gk_box = (275, 40, 300, 110)
    for x1, y1, x2, y2 in dark_boxes:
        bgr[y1:y2, x1 + 4 : x2 - 4] = (80, 32, 20)
    for x1, y1, x2, y2 in light_boxes:
        bgr[y1:y2, x1 + 4 : x2 - 4] = (238, 240, 242)
    gx1, gy1, gx2, gy2 = gk_box
    bgr[gy1:gy2, gx1 + 4 : gx2 - 4] = (35, 35, 225)
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
    dets = [
        *[TrackDet("person", f"0:0:person:d{i}", tuple(float(v) for v in b)) for i, b in enumerate(dark_boxes)],
        *[TrackDet("person", f"0:0:person:l{i}", tuple(float(v) for v in b)) for i, b in enumerate(light_boxes)],
        TrackDet("person", "0:0:person:gk", tuple(float(v) for v in gk_box)),
    ]
    tracker = TeamTracker()
    tracker.observe(rgb, dets, 0, 1000)
    tags = tracker.tags()
    assert tags["0:0:person:d0"] == "A"
    assert tags["0:0:person:d1"] == "A"
    assert tags["0:0:person:l0"] == "B"
    assert tags["0:0:person:gk"] == "OUTLIER"

    # 동일 팀 쌍은 상호작용 관측에서 제외되고 상대 팀과 이상치 쌍은 보존 확인
    engine = InteractionObservations("a" * 64, track_teams=tags)
    row = interactionFrame(1000)
    row["detections"] = [
        {"detectionId": "d0", "label": "person", "trackId": "0:0:person:d0", "box": [30, 40, 52, 110], "score": 0.9},
        {"detectionId": "d1", "label": "person", "trackId": "0:0:person:d1", "box": [45, 40, 67, 110], "score": 0.9},
        {"detectionId": "l0", "label": "person", "trackId": "0:0:person:l0", "box": [50, 40, 72, 110], "score": 0.9},
        {"detectionId": "gk", "label": "person", "trackId": "0:0:person:gk", "box": [52, 40, 74, 110], "score": 0.9},
    ]
    row["poses"] = []
    row["interactions"] = [
        {"id": "same-pair", "actorTrackIds": ["0:0:person:d0", "0:0:person:d1"], "endMs": 1000},
        {"id": "opp-pair", "actorTrackIds": ["0:0:person:d0", "0:0:person:l0"], "endMs": 1000},
        {"id": "gk-pair", "actorTrackIds": ["0:0:person:d0", "0:0:person:gk"], "endMs": 1000},
    ]
    emitted = engine.update(row, "shot-1")
    pairs = {(item["participantA"]["trackId"], item["participantB"]["trackId"]) for item in emitted}
    assert ("0:0:person:d0", "0:0:person:d1") not in pairs
    assert ("0:0:person:d0", "0:0:person:l0") in pairs
    assert ("0:0:person:d0", "0:0:person:gk") in pairs
