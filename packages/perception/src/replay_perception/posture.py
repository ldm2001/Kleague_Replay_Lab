"""근접 쌍 선별과 몸통 기울기 변화 측정 순수 규칙"""
from __future__ import annotations
from dataclasses import dataclass
import math
from statistics import median
from typing import Mapping, Sequence

# 기울기 변화 측정 방법 판본
METHOD = "torso-tilt-delta-v1"
# 근접 시각 탐색 앞쪽 여유 밀리초
LOOKBACK_MS = 1000
# 근접 시각 탐색 뒤쪽 여유 밀리초
LOOKAHEAD_MS = 500
# 기울기 변화 뒤 구간 길이 밀리초
AFTER_MS = 1500
# 앞뒤 각각 필요한 최소 표본 수
MIN_SAMPLES = 4
# 상자 간격 허용 높이 비율
GAP_RATIO = 0.08
# 최소 선수 평균 높이 화면 대비 비율
MIN_HEIGHT_RATIO = 0.1
# 공 근접 우선 배수
BALL_NEAR_FACTOR = 1.5
# 관절 최소 신뢰 점수
MIN_JOINT_SCORE = 0.3

# 단일 프레임의 선수 상자 관측 자료
@dataclass(frozen=True, slots=True)
class PlayerBox:
    track_id: int
    box: tuple[float, float, float, float]

# 근접 쌍 탐색용 프레임 입력 자료
@dataclass(frozen=True, slots=True)
class PairFrame:
    timestamp_ms: int
    height: float
    players: tuple[PlayerBox, ...]
    ball: tuple[float, float] | None = None

# 근접 쌍 선별 결과 자료
@dataclass(frozen=True, slots=True)
class PairChoice:
    status: str
    reason: str | None
    timestamp_ms: int | None
    track_a: int | None
    track_b: int | None
    ball_near: bool
    range_edge: bool

# 단일 선수의 기울기 시계열 표본 자료
@dataclass(frozen=True, slots=True)
class TiltSample:
    timestamp_ms: int
    shot_index: int
    tracked: bool
    keypoints: Mapping[str, tuple[float, float, float]] | None

# 단일 선수의 기울기 변화 결과 자료
@dataclass(frozen=True, slots=True)
class PlayerTilt:
    track_id: int
    status: str
    reason: str | None
    delta_deg: float | None
    before_count: int
    after_count: int
    used_second_peak: bool

# 쌍 단위 기울기 변화 결과 자료
@dataclass(frozen=True, slots=True)
class PairTilt:
    status: str
    reason: str | None
    delta_deg: float | None
    player_a: PlayerTilt
    player_b: PlayerTilt

# 두 상자 사이의 최단 2차원 거리 계산
def boxGap(a: tuple[float, float, float, float], b: tuple[float, float, float, float]) -> float:
    dx = max(a[0] - b[2], b[0] - a[2], 0.0)
    dy = max(a[1] - b[3], b[1] - a[3], 0.0)
    return math.hypot(dx, dy)

# 두 상자 발밑 중점 사이의 정규화 거리 계산
def footDistance(a: tuple[float, float, float, float], b: tuple[float, float, float, float], scale: float) -> float:
    ax, ay = (a[0] + a[2]) / 2.0, a[3]
    bx, by = (b[0] + b[2]) / 2.0, b[3]
    return math.hypot(ax - bx, ay - by) / max(scale, 1.0)

# 후보 시각 앞뒤 범위에서 가장 가까운 선수 쌍 선택
def closestPair(frames: Sequence[PairFrame], anchor_ms: int) -> PairChoice:
    low = anchor_ms - LOOKBACK_MS
    high = anchor_ms + LOOKAHEAD_MS
    window = [frame for frame in frames if low <= frame.timestamp_ms <= high and frame.height > 0]
    with_ball: list[tuple[float, int, int, int]] = []
    without_ball: list[tuple[float, int, int, int]] = []
    small_found = False

    for frame in window:
        players = frame.players
        for idx in range(len(players)):
            for jdx in range(idx + 1, len(players)):
                first, second = players[idx], players[jdx]
                h1 = max(first.box[3] - first.box[1], 0.0)
                h2 = max(second.box[3] - second.box[1], 0.0)
                avg_h = (h1 + h2) / 2.0
                if avg_h <= 0:
                    continue
                if boxGap(first.box, second.box) > GAP_RATIO * avg_h:
                    continue
                if avg_h < MIN_HEIGHT_RATIO * frame.height:
                    small_found = True
                    continue
                size_a = max(first.box[2] - first.box[0], h1)
                size_b = max(second.box[2] - second.box[0], h2)
                scale = (size_a + size_b) / 2.0
                dist = footDistance(first.box, second.box, scale)
                entry = (dist, frame.timestamp_ms, first.track_id, second.track_id)
                if frame.ball is not None:
                    bx, by = frame.ball
                    cx = (first.box[0] + first.box[2] + second.box[0] + second.box[2]) / 4.0
                    cy = (first.box[1] + first.box[3] + second.box[1] + second.box[3]) / 4.0
                    if math.hypot(bx - cx, by - cy) <= BALL_NEAR_FACTOR * avg_h:
                        with_ball.append(entry)
                        continue
                without_ball.append(entry)

    pool = with_ball if with_ball else without_ball
    if not pool:
        reason = "PAIR_SMALL" if small_found else "PAIR_NOT_FOUND"
        return PairChoice("UNKNOWN", reason, None, None, None, False, False)
    pool.sort(key=lambda entry: (entry[0], entry[1]))
    _, ts, ta, tb = pool[0]
    edge = ts == low or ts == high
    return PairChoice("SELECTED", None, ts, ta, tb, bool(with_ball), edge)

# 몸통 네 관절로 수직 기준 기울기 각도 계산
def torsoTilt(keypoints: Mapping[str, tuple[float, float, float]] | None) -> float | None:
    if keypoints is None:
        return None
    names = ("left_shoulder", "right_shoulder", "left_hip", "right_hip")
    pts: list[tuple[float, float]] = []
    for name in names:
        raw = keypoints.get(name)
        if raw is None or raw[2] < MIN_JOINT_SCORE:
            return None
        pts.append((raw[0], raw[1]))
    sx = (pts[0][0] + pts[1][0]) / 2.0
    sy = (pts[0][1] + pts[1][1]) / 2.0
    hx = (pts[2][0] + pts[3][0]) / 2.0
    hy = (pts[2][1] + pts[3][1]) / 2.0
    vx, vy = hx - sx, hy - sy
    length = math.hypot(vx, vy)
    if length <= 1e-9:
        return None
    cos_val = max(-1.0, min(1.0, vy / length))
    return math.degrees(math.acos(cos_val))

# 단일 선수의 근접 시각 전후 몸통 기울기 변화 계산
def playerTilt(
    track_id: int,
    samples: Sequence[TiltSample],
    contact_ms: int,
    contact_shot: int,
) -> PlayerTilt:
    ordered = sorted(samples, key=lambda item: item.timestamp_ms)
    before_range = [item for item in ordered if contact_ms - LOOKBACK_MS <= item.timestamp_ms <= contact_ms]
    after_range = [item for item in ordered if contact_ms < item.timestamp_ms <= contact_ms + AFTER_MS]
    same_before = [item for item in before_range if item.shot_index == contact_shot]
    same_after = [item for item in after_range if item.shot_index == contact_shot]

    # 모름 사유를 컷 전환·추적 유실·자세 저신뢰 순으로 분류
    def lackReason(group: Sequence[TiltSample], same: Sequence[TiltSample]) -> str:
        if len(same) < len(group) or len(same) < MIN_SAMPLES:
            tracked = [item for item in same if item.tracked]
            if len(same) < len(group):
                return "SHOT_CUT"
            return "PLAYER_LOST" if len(tracked) < MIN_SAMPLES else "POSE_LOW"
        tracked = [item for item in same if item.tracked]
        return "PLAYER_LOST" if len(tracked) < MIN_SAMPLES else "POSE_LOW"

    before_vals = [val for item in same_before if item.tracked and (val := torsoTilt(item.keypoints)) is not None]
    after_vals = [val for item in same_after if item.tracked and (val := torsoTilt(item.keypoints)) is not None]
    if len(before_vals) < MIN_SAMPLES:
        return PlayerTilt(track_id, "UNKNOWN", lackReason(before_range, same_before), None, len(before_vals), len(after_vals), False)
    if len(after_vals) < MIN_SAMPLES:
        return PlayerTilt(track_id, "UNKNOWN", lackReason(after_range, same_after), None, len(before_vals), len(after_vals), False)

    after_sorted = sorted(after_vals, reverse=True)
    used_second = len(after_sorted) <= 6
    peak = after_sorted[1] if used_second else after_sorted[2]
    delta = peak - float(median(before_vals))
    return PlayerTilt(track_id, "MEASURED", None, delta, len(before_vals), len(after_vals), used_second)

# 두 선수 기울기 변화 가운데 큰 값을 쌍의 값으로 반환
def pairTilt(
    track_a: int,
    samples_a: Sequence[TiltSample],
    track_b: int,
    samples_b: Sequence[TiltSample],
    contact_ms: int,
    contact_shot: int,
) -> PairTilt:
    first = playerTilt(track_a, samples_a, contact_ms, contact_shot)
    second = playerTilt(track_b, samples_b, contact_ms, contact_shot)
    measured = [item.delta_deg for item in (first, second) if item.status == "MEASURED" and item.delta_deg is not None]
    if not measured:
        return PairTilt("UNKNOWN", first.reason or second.reason, None, first, second)
    return PairTilt("MEASURED", None, max(measured), first, second)
