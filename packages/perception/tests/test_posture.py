"""근접 쌍 선별과 몸통 기울기 변화 경계 시험"""
from __future__ import annotations
import math
import pytest
from replay_perception.posture import (
    PairFrame,
    PlayerBox,
    TiltSample,
    closestPair,
    pairTilt,
    playerTilt,
)

# 수직에서 지정 각도만큼 기울어진 몸통 관절 생성
def tiltedKeypoints(deg: float) -> dict[str, tuple[float, float, float]]:
    rad = math.radians(deg)
    hx = 150.0 + math.sin(rad) * 40.0
    hy = 130.0 + math.cos(rad) * 40.0
    return {
        "left_shoulder": (145.0, 130.0, 0.9),
        "right_shoulder": (155.0, 130.0, 0.9),
        "left_hip": (hx - 5.0, hy, 0.9),
        "right_hip": (hx + 5.0, hy, 0.9),
    }

# 두 쌍이 겹치면 발밑이 더 가까운 쌍을 선택하고 범위 끝 여부 기록 확인
def test_closest_pair_selection_and_edge():
    near_frame = PairFrame(
        1000,
        720.0,
        (
            PlayerBox(1, (100.0, 100.0, 140.0, 200.0)),
            PlayerBox(2, (135.0, 100.0, 175.0, 200.0)),
            PlayerBox(3, (400.0, 100.0, 440.0, 200.0)),
            PlayerBox(4, (445.0, 100.0, 485.0, 200.0)),
        ),
    )
    edge = closestPair([near_frame], 2000)
    assert edge.status == "SELECTED"
    assert (edge.track_a, edge.track_b) == (1, 2)
    assert edge.range_edge is True

# 쌍 부재와 작은 쌍만 존재할 때의 사유 구분 확인
def test_pair_missing_and_small_reasons():
    empty = closestPair([], 1000)
    assert empty.status == "UNKNOWN"
    assert empty.reason == "PAIR_NOT_FOUND"
    small_frame = PairFrame(
        1000,
        720.0,
        (
            PlayerBox(1, (100.0, 100.0, 120.0, 150.0)),
            PlayerBox(2, (118.0, 100.0, 138.0, 150.0)),
        ),
    )
    small = closestPair([small_frame], 1000)
    assert small.status == "UNKNOWN"
    assert small.reason == "PAIR_SMALL"

# 넘어지는 가상 관절의 큰 기울기 변화와 단일 튀는 표본 무시 확인
def test_tilt_delta_fall_and_spike_ignore():
    before = [TiltSample(700 + i * 100, 0, True, tiltedKeypoints(5.0)) for i in range(4)]
    # 뒤 표본 7개 중 한 장만 80도로 튀고 나머지는 10도면 셋째 큰 값 사용
    spike_after = [TiltSample(1100 + i * 100, 0, True, tiltedKeypoints(80.0 if i == 0 else 10.0)) for i in range(7)]
    calm = playerTilt(1, [*before, *spike_after], 1000, 0)
    assert calm.status == "MEASURED"
    assert calm.used_second_peak is False
    assert calm.delta_deg is not None and calm.delta_deg < 10.0
    # 실제로 넘어진 경우 큰 기울기 변화 확인
    fall_after = [TiltSample(1100 + i * 100, 0, True, tiltedKeypoints(40.0)) for i in range(5)]
    fell = playerTilt(1, [*before, *fall_after], 1000, 0)
    assert fell.status == "MEASURED"
    assert fell.used_second_peak is True
    assert fell.delta_deg == pytest.approx(35.0, abs=0.5)

# 앞 표본 3개는 모름 사유를 남기고 4개면 측정되는 경계 확인
def test_tilt_sample_count_boundary():
    three_before = [TiltSample(800 + i * 100, 0, True, tiltedKeypoints(5.0)) for i in range(3)]
    four_after = [TiltSample(1100 + i * 100, 0, True, tiltedKeypoints(35.0)) for i in range(4)]
    short = playerTilt(1, [*three_before, *four_after], 1000, 0)
    assert short.status == "UNKNOWN"
    assert short.before_count == 3
    # 컷 전환이 끼어 앞 구간 표본이 줄면 SHOT_CUT 사유 기록
    cut_before = [
        TiltSample(700, 9, True, tiltedKeypoints(5.0)),
        *three_before,
    ]
    cut = playerTilt(1, [*cut_before, *four_after], 1000, 0)
    assert cut.status == "UNKNOWN"
    assert cut.reason == "SHOT_CUT"

# 쌍 기울기 변화는 두 선수 가운데 큰 값을 반환하고 가해자를 지정하지 않음 확인
def test_pair_tilt_takes_max():
    before = [TiltSample(700 + i * 100, 0, True, tiltedKeypoints(5.0)) for i in range(4)]
    after_a = [TiltSample(1100 + i * 100, 0, True, tiltedKeypoints(10.0)) for i in range(4)]
    after_b = [TiltSample(1100 + i * 100, 0, True, tiltedKeypoints(35.0)) for i in range(4)]
    result = pairTilt(1, [*before, *after_a], 2, [*before, *after_b], 1000, 0)
    assert result.status == "MEASURED"
    assert result.delta_deg == pytest.approx(30.0, abs=0.5)
    assert result.player_a.track_id == 1
    assert result.player_b.track_id == 2
