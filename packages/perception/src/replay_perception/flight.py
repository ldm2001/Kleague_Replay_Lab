"""공 경로 연결과 움직이는 경기 공 선별 및 꺾임 검출 순수 규칙"""
from __future__ import annotations
from dataclasses import dataclass
import math
from statistics import median
from typing import Mapping, Sequence

# 공 경로 연결과 꺾임 검출 방법 판본
METHOD = "ball-flight-v1"
# 본 점 사이 허용 최대 연결 간격 밀리초
MAX_GAP_MS = 170
# 경로 유지에 필요한 최소 본 점 수
MIN_SEEN = 6
# 속도 계산과 꺾임 앞뒤 구간 길이 밀리초
WINDOW_MS = 140
# 꺾임 한쪽 구간 최소 본 점 수
MIN_SIDE_SEEN = 3
# 같은 경로 안 꺾임 억제 간격 밀리초
TURN_GAP_MS = 200
# 공 크기 화면 높이 대비 하한 비율
MIN_SIZE_RATIO = 0.011
# 연결 허용 거리 화면 높이 대비 상한 비율
MAX_LINK_RATIO = 0.19
# 연결 허용 거리 공 크기 배수
LINK_SIZE_FACTOR = 5.5
# 움직이는 공 판별 속도 공 크기 배수
MOVE_SPEED_FACTOR = 10.5
# 꺾임 판별 속도 차 화면 높이 대비 비율
TURN_FRAME_RATIO = 0.1
# 꺾임 판별 속도 차 공 크기 배수
TURN_SIZE_FACTOR = 7.5
# 꺾임 판별 속도 차 최대 속도 대비 비율
TURN_SPEED_RATIO = 0.45

# 공 상자 관측 한 건의 입력 자료
@dataclass(frozen=True, slots=True)
class BallBox:
    x: float
    y: float
    size: float
    score: float = 1.0

# 프레임 한 장의 공 검출과 카메라 변환 입력 자료
@dataclass(frozen=True, slots=True)
class BallFrame:
    timestamp_ms: int
    height: float
    boxes: tuple[BallBox, ...]
    continuity: int = 0
    shot_index: int = 0
    camera_state: str = "MEASURED"
    affine: tuple[float, float, float, float, float, float] | None = None

# 경로 위의 점 한 개 기록
@dataclass(frozen=True, slots=True)
class BallPoint:
    timestamp_ms: int
    x: float
    y: float
    size: float
    kind: str
    moving: bool

# 공 경로 한 개의 요약 기록
@dataclass(frozen=True, slots=True)
class BallTrack:
    track_id: int
    shot_index: int
    continuity: int
    points: tuple[BallPoint, ...]
    median_size: float
    moving_from_ms: int | None

# 공 속도 꺾임 가설 한 건의 기록
@dataclass(frozen=True, slots=True)
class BallTurn:
    track_id: int
    timestamp_ms: int
    x: float
    y: float
    size: float
    delta_speed: float
    speed_before: float
    speed_after: float

# 프레임별 경기 공 선택 상태 기록
@dataclass(frozen=True, slots=True)
class MatchBallState:
    timestamp_ms: int
    status: str
    track_id: int | None
    x: float | None
    y: float | None
    size: float | None
    kind: str | None

# 직전 좌표에서 현재 좌표로 어파인 변환 적용
def warped(
    point: tuple[float, float],
    matrix: tuple[float, float, float, float, float, float] | None,
) -> tuple[float, float]:
    if matrix is None:
        return point
    a, b, tx, c, d, ty = matrix
    return (a * point[0] + b * point[1] + tx, c * point[0] + d * point[1] + ty)

# 직선 맞춤으로 본 점 시퀀스의 초당 속도 벡터 계산
def velocity(points: Sequence[tuple[int, float, float]]) -> tuple[float, float] | None:
    if len(points) < 2:
        return None
    times = [item[0] / 1000.0 for item in points]
    mean_t = sum(times) / len(times)
    denom = sum((t - mean_t) ** 2 for t in times)
    if denom <= 1e-12:
        return None
    mean_x = sum(item[1] for item in points) / len(points)
    mean_y = sum(item[2] for item in points) / len(points)
    vx = sum((t - mean_t) * (item[1] - mean_x) for t, item in zip(times, points)) / denom
    vy = sum((t - mean_t) * (item[2] - mean_y) for t, item in zip(times, points)) / denom
    return (vx, vy)

# 두 시각 사이의 어파인 변환을 누적해 목표 시각 좌표로 이동
def transformChain(
    point: tuple[float, float],
    source_ms: int,
    target_ms: int,
    affines: Mapping[int, tuple[float, float, float, float, float, float] | None],
    ordered_times: Sequence[int],
) -> tuple[float, float]:
    if source_ms == target_ms:
        return point
    cur = point
    if source_ms < target_ms:
        for ts in ordered_times:
            if source_ms < ts <= target_ms:
                cur = warped(cur, affines.get(ts))
        return cur
    for ts in reversed(ordered_times):
        if target_ms < ts <= source_ms:
            matrix = affines.get(ts)
            if matrix is None:
                return cur
            a, b, tx, c, d, ty = matrix
            det = a * d - b * c
            if abs(det) <= 1e-12:
                return cur
            dx = cur[0] - tx
            dy = cur[1] - ty
            cur = ((d * dx - b * dy) / det, (-c * dx + a * dy) / det)
    return cur

# 빈 시각을 선형 보간해 이어 채운 점 목록 생성
def bridgedPoints(
    seen: Sequence[tuple[int, float, float, float]],
    timestamps: Sequence[int],
) -> tuple[tuple[int, float, float, float, str], ...]:
    result: list[tuple[int, float, float, float, str]] = []
    for idx, (ts, x, y, size) in enumerate(seen):
        result.append((ts, x, y, size, "SEEN"))
        if idx + 1 >= len(seen):
            continue
        next_ts, next_x, next_y, next_size = seen[idx + 1]
        gap = next_ts - ts
        if gap <= 0 or gap > MAX_GAP_MS:
            continue
        for mid_ts in timestamps:
            if ts < mid_ts < next_ts:
                ratio = (mid_ts - ts) / gap
                result.append(
                    (
                        mid_ts,
                        x + (next_x - x) * ratio,
                        y + (next_y - y) * ratio,
                        size + (next_size - size) * ratio,
                        "BRIDGED",
                    )
                )
    return tuple(result)

# 카메라 이동 보정 좌표로 경로와 움직임 표지 및 경기 공 상태 생성
def ballPaths(frames: Sequence[BallFrame]) -> tuple[tuple[BallTrack, ...], tuple[MatchBallState, ...]]:
    ordered = sorted(frames, key=lambda item: item.timestamp_ms)
    finished: list[dict] = []
    active: list[dict] = []
    next_id = 1
    prev_shot: int | None = None
    prev_cont: int | None = None
    segment_times: list[int] = []
    affines: dict[int, tuple[float, float, float, float, float, float] | None] = {}
    all_times: dict[int, list[int]] = {}
    seg_id = 0

    for item in ordered:
        height = float(item.height)
        if height <= 0:
            continue
        reset = (
            prev_shot is not None
            and (item.shot_index != prev_shot or item.continuity != prev_cont)
        ) or item.camera_state == "UNAVAILABLE"
        if reset:
            finished.extend(active)
            active = []
            segment_times = []
            affines = {}
            seg_id += 1
        prev_shot = item.shot_index
        prev_cont = item.continuity
        segment_times.append(item.timestamp_ms)
        all_times.setdefault(seg_id, []).append(item.timestamp_ms)
        affines[item.timestamp_ms] = item.affine

        # 허용 시간 초과 경로 종료와 활성 경로 좌표의 현재 시각 이동
        kept: list[dict] = []
        for track in active:
            last_ts = track["seen"][-1][0]
            if item.timestamp_ms - last_ts > MAX_GAP_MS:
                finished.append(track)
                continue
            track["proj"] = warped(track["proj"], item.affine)
            kept.append(track)
        active = kept

        # 가까운 검출 상자 순서로 1대1 연결
        size_floor = MIN_SIZE_RATIO * height
        link_cap = MAX_LINK_RATIO * height
        pairs: list[tuple[float, int, int]] = []
        for t_idx, track in enumerate(active):
            dt_ms = max(0, item.timestamp_ms - track["seen"][-1][0])
            ref_size = max(track["last_size"], size_floor)
            limit = min(link_cap, LINK_SIZE_FACTOR * ref_size * (0.6 + 0.4 * dt_ms / 33.0))
            px, py = track["proj"]
            for b_idx, box in enumerate(item.boxes):
                dist = math.hypot(box.x - px, box.y - py)
                if dist <= limit:
                    pairs.append((dist, t_idx, b_idx))
        pairs.sort(key=lambda entry: entry[0])
        used_tracks: set[int] = set()
        used_boxes: set[int] = set()
        for _, t_idx, b_idx in pairs:
            if t_idx in used_tracks or b_idx in used_boxes:
                continue
            used_tracks.add(t_idx)
            used_boxes.add(b_idx)
            box = item.boxes[b_idx]
            track = active[t_idx]
            track["seen"].append((item.timestamp_ms, box.x, box.y, box.size))
            track["proj"] = (box.x, box.y)
            track["last_size"] = box.size
        for b_idx, box in enumerate(item.boxes):
            if b_idx in used_boxes:
                continue
            active.append(
                {
                    "id": next_id,
                    "seg": seg_id,
                    "shot": item.shot_index,
                    "cont": item.continuity,
                    "height": height,
                    "seen": [(item.timestamp_ms, box.x, box.y, box.size)],
                    "proj": (box.x, box.y),
                    "last_size": box.size,
                    "affines": affines,
                }
            )
            next_id += 1

    finished.extend(active)
    tracks: list[BallTrack] = []
    for raw in finished:
        seen = raw["seen"]
        if len(seen) < MIN_SEEN:
            continue
        med_size = max(float(median(item[3] for item in seen)), MIN_SIZE_RATIO * raw["height"])
        threshold = MOVE_SPEED_FACTOR * med_size
        seg_ts = all_times.get(raw["seg"], [])
        moving_from: int | None = None
        for idx, (ts, _x, _y, _sz) in enumerate(seen):
            window = [
                (
                    s_ts,
                    *transformChain((sx, sy), s_ts, ts, raw["affines"], seg_ts),
                )
                for s_ts, sx, sy, _ in seen[: idx + 1]
                if ts - s_ts <= WINDOW_MS
            ]
            if len(window) < 2:
                continue
            vec = velocity(window)
            if vec is not None and math.hypot(vec[0], vec[1]) > threshold:
                moving_from = ts
                break
        bridged = bridgedPoints(seen, seg_ts)
        points = tuple(
            BallPoint(
                timestamp_ms=ts,
                x=x,
                y=y,
                size=sz,
                kind=kind,
                moving=moving_from is not None and ts >= moving_from,
            )
            for ts, x, y, sz, kind in bridged
        )
        tracks.append(
            BallTrack(
                track_id=raw["id"],
                shot_index=raw["shot"],
                continuity=raw["cont"],
                points=points,
                median_size=med_size,
                moving_from_ms=moving_from,
            )
        )

    # 프레임별 움직이는 경기 공 유일성 판별
    by_time: dict[int, list[tuple[int, BallPoint]]] = {}
    for track in tracks:
        for point in track.points:
            if point.moving:
                by_time.setdefault(point.timestamp_ms, []).append((track.track_id, point))
    states: list[MatchBallState] = []
    for item in ordered:
        hits = by_time.get(item.timestamp_ms, [])
        if len(hits) == 1:
            tid, pt = hits[0]
            states.append(MatchBallState(item.timestamp_ms, "MATCH_BALL", tid, pt.x, pt.y, pt.size, pt.kind))
        elif len(hits) >= 2:
            states.append(MatchBallState(item.timestamp_ms, "BALL_AMBIGUOUS", None, None, None, None, None))
        else:
            states.append(MatchBallState(item.timestamp_ms, "BALL_NOT_TRACKED", None, None, None, None, None))
    return (tuple(tracks), tuple(states))

# 본 점 구간 속도 차로 꺾임 가설 검출과 200ms 억제 적용
def ballTurns(
    track: BallTrack,
    frame_height: float,
    affines: Mapping[int, tuple[float, float, float, float, float, float] | None] | None = None,
) -> tuple[BallTurn, ...]:
    seen = [point for point in track.points if point.kind == "SEEN"]
    if len(seen) < MIN_SIDE_SEEN * 2 - 1 or frame_height <= 0:
        return ()
    ordered_times = [point.timestamp_ms for point in seen]
    matrix_map = affines or {}
    min_delta = max(TURN_FRAME_RATIO * frame_height, TURN_SIZE_FACTOR * track.median_size)
    raw_turns: list[BallTurn] = []
    for center in seen:
        ts = center.timestamp_ms
        before = [
            (pt.timestamp_ms, *transformChain((pt.x, pt.y), pt.timestamp_ms, ts, matrix_map, ordered_times))
            for pt in seen
            if ts - WINDOW_MS <= pt.timestamp_ms <= ts
        ]
        after = [
            (pt.timestamp_ms, *transformChain((pt.x, pt.y), pt.timestamp_ms, ts, matrix_map, ordered_times))
            for pt in seen
            if ts <= pt.timestamp_ms <= ts + WINDOW_MS
        ]
        if len(before) < MIN_SIDE_SEEN or len(after) < MIN_SIDE_SEEN:
            continue
        v_before = velocity(before)
        v_after = velocity(after)
        if v_before is None or v_after is None:
            continue
        delta = math.hypot(v_after[0] - v_before[0], v_after[1] - v_before[1])
        sp_before = math.hypot(v_before[0], v_before[1])
        sp_after = math.hypot(v_after[0], v_after[1])
        fastest = max(sp_before, sp_after)
        if delta >= min_delta and fastest > 0 and delta >= TURN_SPEED_RATIO * fastest:
            raw_turns.append(
                BallTurn(
                    track_id=track.track_id,
                    timestamp_ms=ts,
                    x=center.x,
                    y=center.y,
                    size=center.size,
                    delta_speed=delta,
                    speed_before=sp_before,
                    speed_after=sp_after,
                )
            )
    if not raw_turns:
        return ()
    # 같은 경로 200ms 안에서는 속도 차가 가장 큰 꺾임 하나만 유지
    kept: list[BallTurn] = []
    for turn in sorted(raw_turns, key=lambda item: (-item.delta_speed, item.timestamp_ms)):
        if all(abs(turn.timestamp_ms - prev.timestamp_ms) > TURN_GAP_MS for prev in kept):
            kept.append(turn)
    kept.sort(key=lambda item: item.timestamp_ms)
    return tuple(kept)
