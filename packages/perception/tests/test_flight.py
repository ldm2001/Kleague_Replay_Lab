"""공 경로 연결과 움직이는 공 선택 및 꺾임 검출 경계 시험"""
from __future__ import annotations
import pytest
from replay_perception.flight import (
    BallBox,
    BallFrame,
    ballPaths,
    ballTurns,
)

# 일정 간격으로 이동하는 공 프레임 목록 생성
def lineFrames(
    start_ms: int,
    count: int,
    step_ms: int,
    x0: float,
    y0: float,
    vx: float,
    vy: float,
    *,
    height: float = 720.0,
    size: float = 12.0,
    shot_index: int = 0,
) -> list[BallFrame]:
    items: list[BallFrame] = []
    for idx in range(count):
        ts = start_ms + idx * step_ms
        t = (ts - start_ms) / 1000.0
        items.append(
            BallFrame(
                ts,
                height,
                (BallBox(x0 + vx * t, y0 + vy * t, size),),
                shot_index=shot_index,
            )
        )
    return items

# 멈춘 높은 점수의 여분 공보다 움직이는 공을 경기 공으로 선택 확인
def test_moving_over_stationary_ball():
    frames = [
        BallFrame(
            idx * 33,
            720.0,
            (
                BallBox(100.0, 100.0, 12.0, score=0.99),
                BallBox(200.0 + idx * 12.0, 300.0, 12.0, score=0.6),
            ),
        )
        for idx in range(12)
    ]
    tracks, states = ballPaths(frames)
    assert len(tracks) == 2
    moving_states = [item for item in states if item.status == "MATCH_BALL"]
    assert moving_states
    assert all(item.x is not None and item.x >= 200.0 for item in moving_states)

# 움직이는 공이 둘 이상이면 모호 상태로 기록 확인
def test_two_moving_balls_ambiguous():
    frames = [
        BallFrame(
            idx * 33,
            720.0,
            (
                BallBox(100.0 + idx * 12.0, 200.0, 12.0),
                BallBox(400.0 + idx * 12.0, 500.0, 12.0),
            ),
        )
        for idx in range(12)
    ]
    _, states = ballPaths(frames)
    assert any(item.status == "BALL_AMBIGUOUS" for item in states)

# 카메라만 이동하면 화면에 움직인 공을 멈춘 공으로 분류 확인
def test_camera_pan_stationary():
    frames = [
        BallFrame(
            idx * 33,
            720.0,
            (BallBox(300.0 + idx * 10.0, 300.0, 12.0),),
            affine=(1.0, 0.0, 10.0, 0.0, 1.0, 0.0) if idx > 0 else None,
        )
        for idx in range(12)
    ]
    tracks, states = ballPaths(frames)
    assert len(tracks) == 1
    assert tracks[0].moving_from_ms is None
    assert all(item.status == "BALL_NOT_TRACKED" for item in states)

# 본 점 사이 170ms 연결과 171ms 분리 경계 확인
def test_bridge_gap_boundary():
    def build(gap_ms: int) -> list[BallFrame]:
        times = [0, 33, 66, 66 + gap_ms, 99 + gap_ms, 132 + gap_ms]
        frames = [BallFrame(ts, 720.0, (BallBox(100.0 + ts * 0.2, 200.0, 12.0),)) for ts in times]
        frames.append(BallFrame(100, 720.0, ()))
        return frames

    ok_tracks, _ = ballPaths(build(170))
    assert len(ok_tracks) == 1
    assert any(pt.kind == "BRIDGED" for pt in ok_tracks[0].points)
    split_tracks, _ = ballPaths(build(171))
    assert split_tracks == ()

# 샷 전환 시 모든 경로 초기화 확인
def test_shot_cut_resets_tracks():
    frames = lineFrames(0, 6, 33, 100.0, 200.0, 300.0, 0.0, shot_index=0)
    frames += lineFrames(198, 6, 33, 160.0, 200.0, 300.0, 0.0, shot_index=1)
    tracks, _ = ballPaths(frames)
    assert len(tracks) == 2
    assert {track.shot_index for track in tracks} == {0, 1}

# 직선 경로는 꺾임 없음과 직각 경로는 꺾임 하나와 200ms 억제 확인
def test_turns_straight_and_right_angle():
    straight, _ = ballPaths(lineFrames(0, 15, 33, 100.0, 200.0, 300.0, 0.0))
    assert ballTurns(straight[0], 720.0) == ()

    corner_frames: list[BallFrame] = []
    for idx in range(15):
        ts = idx * 33
        if idx <= 7:
            x, y = 100.0 + idx * 12.0, 300.0
        else:
            x, y = 100.0 + 7 * 12.0, 300.0 + (idx - 7) * 12.0
        corner_frames.append(BallFrame(ts, 720.0, (BallBox(x, y, 12.0),)))
    corner, _ = ballPaths(corner_frames)
    turns = ballTurns(corner[0], 720.0)
    assert len(turns) == 1
    assert abs(turns[0].timestamp_ms - 7 * 33) <= 66

# 한쪽 본 점이 2개뿐이면 꺾임 미계산 확인
def test_turn_min_side_seen_boundary():
    frames = [
        BallFrame(0, 720.0, (BallBox(100.0, 300.0, 12.0),)),
        BallFrame(33, 720.0, (BallBox(112.0, 300.0, 12.0),)),
        BallFrame(66, 720.0, (BallBox(124.0, 300.0, 12.0),)),
        BallFrame(100, 720.0, (BallBox(124.0, 312.0, 12.0),)),
        BallFrame(133, 720.0, (BallBox(124.0, 324.0, 12.0),)),
        BallFrame(166, 720.0, (BallBox(124.0, 336.0, 12.0),)),
    ]
    tracks, _ = ballPaths(frames)
    assert len(tracks) == 1
    # 인덱스 1은 앞쪽 본 점이 2개뿐이므로 꺾임을 만들지 않음
    turns = ballTurns(tracks[0], 720.0)
    assert all(turn.timestamp_ms != 33 for turn in turns)

# 720p와 1080p에서 같은 비율의 꺾임 판정 확인
@pytest.mark.parametrize("height", [720.0, 1080.0])
def test_resolution_invariance(height: float):
    scale = height / 720.0
    frames: list[BallFrame] = []
    for idx in range(15):
        if idx <= 7:
            x, y = (100.0 + idx * 12.0) * scale, 300.0 * scale
        else:
            x, y = (100.0 + 7 * 12.0) * scale, (300.0 + (idx - 7) * 12.0) * scale
        frames.append(BallFrame(idx * 33, height, (BallBox(x, y, 12.0 * scale),)))
    tracks, _ = ballPaths(frames)
    assert len(tracks) == 1
    assert len(ballTurns(tracks[0], height)) == 1
