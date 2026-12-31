"""공 꺾임 시각의 부위 가설 분류 경계 시험"""
from __future__ import annotations
import pytest
from replay_perception.touch import PoseCandidate, touchPart

# 기본 직립 선수 관절 자료 생성
def player(track_id: int = 1, dx: float = 0.0) -> PoseCandidate:
    keypoints = {
        "nose": (150.0 + dx, 115.0, 0.9),
        "left_eye": (146.0 + dx, 112.0, 0.9),
        "right_eye": (154.0 + dx, 112.0, 0.9),
        "left_ear": (143.0 + dx, 115.0, 0.9),
        "right_ear": (157.0 + dx, 115.0, 0.9),
        "left_shoulder": (135.0 + dx, 130.0, 0.9),
        "right_shoulder": (165.0 + dx, 130.0, 0.9),
        "left_elbow": (122.0 + dx, 152.0, 0.9),
        "right_elbow": (178.0 + dx, 152.0, 0.9),
        "left_wrist": (118.0 + dx, 174.0, 0.9),
        "right_wrist": (182.0 + dx, 174.0, 0.9),
        "left_hip": (140.0 + dx, 165.0, 0.9),
        "right_hip": (160.0 + dx, 165.0, 0.9),
        "left_knee": (140.0 + dx, 185.0, 0.9),
        "right_knee": (160.0 + dx, 185.0, 0.9),
        "left_ankle": (140.0 + dx, 200.0, 0.9),
        "right_ankle": (160.0 + dx, 200.0, 0.9),
    }
    return PoseCandidate(track_id, (100.0 + dx, 100.0, 200.0 + dx, 200.0), 0.9, keypoints)

# 발목 옆 공은 발·다리 가설과 접촉 미확인으로 반환 확인
def test_foot_leg_near_ankle():
    result = touchPart(140.0, 201.0, 10.0, (player(),), sleeve_ratio=0.35, tip_ratio=0.25)
    assert result.part == "FOOT_LEG"
    assert result.track_id == 1
    assert result.contact == "UNKNOWN"

# 몸 밖 거리 경계 0.12와 0.121 판별 확인
def test_off_body_boundary():
    # 발목 (140, 200), 상자 하단 210, 크기 100 -> 공이 상자 여백 20 안에 든 채 정규화 거리 0.12 경계 확인
    base = player()
    shifted = PoseCandidate(1, (100.0, 110.0, 200.0, 210.0), 0.9, base.keypoints)
    at_limit = touchPart(140.0, 225.0, 10.0, (shifted,), sleeve_ratio=0.35, tip_ratio=0.25)
    assert at_limit.part != "OFF_BODY"
    beyond = touchPart(140.0, 225.2, 10.0, (shifted,), sleeve_ratio=0.35, tip_ratio=0.25)
    assert beyond.part == "OFF_BODY"
    assert beyond.contact == "UNKNOWN"

# 두 선수 거리가 비슷하면 선수 모호로 판별 확인
def test_player_ambiguous_boundary():
    p1 = player(1, dx=0.0)
    p2 = player(2, dx=40.0)
    result = touchPart(170.0, 200.0, 10.0, (p1, p2), sleeve_ratio=0.35, tip_ratio=0.25)
    assert result.part == "PLAYER_AMBIGUOUS"
    assert result.contact == "UNKNOWN"

# 팔이 가장 가까우면 다른 부위가 비슷해도 ARM_NEAR 우선 반환 확인
def test_arm_near_precedence():
    custom = player()
    kp = dict(custom.keypoints)
    # 왼쪽 손목과 발목을 가까이 두되 팔이 가장 가깝게 배치
    kp["left_elbow"] = (120.0, 150.0, 0.9)
    kp["left_wrist"] = (118.0, 165.0, 0.9)
    candidate = PoseCandidate(1, custom.box, 0.9, kp)
    result = touchPart(118.0, 166.0, 10.0, (candidate,), sleeve_ratio=0.35, tip_ratio=0.25)
    assert result.part == "ARM_NEAR"
    assert result.contact == "UNKNOWN"

# 저신뢰 관절이 가장 가까워지는 경우 UNKNOWN JOINT_LOW 반환 확인
def test_joint_low_returns_unknown():
    custom = player()
    kp = dict(custom.keypoints)
    kp["left_ankle"] = (140.0, 200.0, 0.1)
    candidate = PoseCandidate(1, custom.box, 0.9, kp)
    result = touchPart(140.0, 200.0, 10.0, (candidate,), sleeve_ratio=0.35, tip_ratio=0.25)
    assert result.part == "UNKNOWN"
    assert result.reason == "JOINT_LOW"
    assert result.contact == "UNKNOWN"

# 같은 선수의 두 부위 격차 0.05 경계 판별 확인
def test_part_ambiguous_boundary():
    kp = {
        "nose": (150.0, 130.0, 0.9),
        "left_shoulder": (140.0, 150.0, 0.9),
        "right_shoulder": (160.0, 150.0, 0.9),
        "left_hip": (140.0, 170.0, 0.9),
        "right_hip": (160.0, 170.0, 0.9),
    }
    candidate = PoseCandidate(1, (100.0, 100.0, 200.0, 200.0), 0.9, kp)
    # 몸통 상단 (y=150)과 머리 (y=130) 사이에서 두 부위 거리 격차가 0.05 이내
    result = touchPart(150.0, 141.0, 10.0, (candidate,), sleeve_ratio=0.35, tip_ratio=0.25)
    assert result.part == "PART_AMBIGUOUS"
    assert result.contact == "UNKNOWN"
