"""공 꺾임 시각의 가장 가까운 신체 부위 가설 분류 순수 규칙"""
from __future__ import annotations
from dataclasses import dataclass
import math
from typing import Mapping, Sequence

# 부위 가설 분류 방법 판본
METHOD = "ball-touch-part-v1"
# 대상 선수 선정 상자 여백 배수
NEAR_BOX_RATIO = 0.15
# 대상 선수 상자 최소 점수
MIN_BOX_SCORE = 0.4
# 관절 좌표 최소 신뢰 점수
MIN_JOINT_SCORE = 0.3
# 몸 밖 판정 정규화 거리 문턱
OFF_BODY_LIMIT = 0.12
# 선수·부위 모호 판정 격차 문턱
AMBIGUITY_MARGIN = 0.05
# 부위별 정규화 두께
PART_THICKNESS = {
    "FOOT": 0.08,
    "HEAD": 0.07,
    "THIGH": 0.05,
    "SHIN": 0.03,
    "BODY": 0.03,
    "ARM": 0.03,
}
# COCO 17 관절 이름 색인
HEAD_JOINTS = ("nose", "left_eye", "right_eye", "left_ear", "right_ear")
FOOT_JOINTS = ("left_ankle", "right_ankle")
LEG_PAIRS = (
    ("left_hip", "left_knee", "THIGH", 1.0),
    ("right_hip", "right_knee", "THIGH", 1.0),
    ("left_knee", "left_ankle", "SHIN", 0.7),
    ("right_knee", "right_ankle", "SHIN", 0.7),
)
BODY_JOINTS = ("left_shoulder", "right_shoulder", "right_hip", "left_hip")
ARM_SIDES = (
    ("left_shoulder", "left_elbow", "left_wrist"),
    ("right_shoulder", "right_elbow", "right_wrist"),
)

# 꺾임 시각의 선수 상자와 관절 입력 자료
@dataclass(frozen=True, slots=True)
class PoseCandidate:
    track_id: int
    box: tuple[float, float, float, float]
    score: float
    keypoints: Mapping[str, tuple[float, float, float]]

# 부위 가설 분류 결과 자료
@dataclass(frozen=True, slots=True)
class TouchHypothesis:
    part: str
    reason: str | None
    track_id: int | None
    distance: float | None
    runner_up_part: str | None
    runner_up_distance: float | None
    contact: str = "UNKNOWN"

# 점과 선분 사이 최단 거리 계산
def segmentDistance(
    px: float,
    py: float,
    ax: float,
    ay: float,
    bx: float,
    by: float,
) -> float:
    dx = bx - ax
    dy = by - ay
    denom = dx * dx + dy * dy
    if denom <= 1e-12:
        return math.hypot(px - ax, py - ay)
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / denom))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))

# 점과 사각형 테두리 또는 내부 사이 거리 계산
def boxDistance(px: float, py: float, box: tuple[float, float, float, float]) -> float:
    x1, y1, x2, y2 = box
    dx = max(x1 - px, 0.0, px - x2)
    dy = max(y1 - py, 0.0, py - y2)
    return math.hypot(dx, dy)

# 볼록 사각형 내부 포함 여부 판정
def insidePolygon(px: float, py: float, poly: Sequence[tuple[float, float]]) -> bool:
    signs: set[int] = set()
    for idx in range(len(poly)):
        ax, ay = poly[idx]
        bx, by = poly[(idx + 1) % len(poly)]
        cross = (bx - ax) * (py - ay) - (by - ay) * (px - ax)
        if abs(cross) > 1e-9:
            signs.add(1 if cross > 0 else -1)
    return len(signs) <= 1

# 점과 몸통 사각형 사이 최소 거리 계산
def polygonDistance(px: float, py: float, poly: Sequence[tuple[float, float]]) -> float:
    if len(poly) < 3:
        return math.inf
    if insidePolygon(px, py, poly):
        return 0.0
    return min(
        segmentDistance(px, py, poly[idx][0], poly[idx][1], poly[(idx + 1) % len(poly)][0], poly[(idx + 1) % len(poly)][1])
        for idx in range(len(poly))
    )

# 관절 묶음에서 유효 좌표와 점수 충족 여부 확인
def joint(
    keypoints: Mapping[str, tuple[float, float, float]],
    name: str,
    allow_low: bool,
) -> tuple[float, float, bool] | None:
    raw = keypoints.get(name)
    if raw is None:
        return None
    x, y, score = raw
    if not allow_low and score < MIN_JOINT_SCORE:
        return None
    return (x, y, score < MIN_JOINT_SCORE)

# 단일 선수의 부위별 정규화 거리 계산
def partDistances(
    ball_x: float,
    ball_y: float,
    ball_radius: float,
    player: PoseCandidate,
    *,
    sleeve_ratio: float,
    tip_ratio: float,
    allow_low: bool,
) -> dict[str, tuple[float, bool]]:
    x1, y1, x2, y2 = player.box
    size = max(x2 - x1, y2 - y1, 1.0)
    found: dict[str, tuple[float, bool]] = {}

    # 부위 후보의 정규화 최소 거리와 저신뢰 관절 포함 여부 갱신
    def keep(label: str, raw_dist: float, thickness: float, low_used: bool) -> None:
        norm = (raw_dist - ball_radius - thickness * size) / size
        prev = found.get(label)
        if prev is None or norm < prev[0]:
            found[label] = (norm, low_used)

    # 발과 다리를 FOOT_LEG로 묶어 발목·허벅지·정강이 거리 계산
    for name in FOOT_JOINTS:
        pt = joint(player.keypoints, name, allow_low)
        if pt is not None:
            keep("FOOT_LEG", math.hypot(ball_x - pt[0], ball_y - pt[1]), PART_THICKNESS["FOOT"], pt[2])
    for start_name, end_name, thick_key, ratio in LEG_PAIRS:
        start = joint(player.keypoints, start_name, allow_low)
        end = joint(player.keypoints, end_name, allow_low)
        if start is not None and end is not None:
            ex = start[0] + (end[0] - start[0]) * ratio
            ey = start[1] + (end[1] - start[1]) * ratio
            keep(
                "FOOT_LEG",
                segmentDistance(ball_x, ball_y, start[0], start[1], ex, ey),
                PART_THICKNESS[thick_key],
                start[2] or end[2],
            )
    # 얼굴 관절 평균 점으로 머리 거리 계산
    face = [joint(player.keypoints, name, allow_low) for name in HEAD_JOINTS]
    face_pts = [pt for pt in face if pt is not None]
    if face_pts:
        mx = sum(pt[0] for pt in face_pts) / len(face_pts)
        my = sum(pt[1] for pt in face_pts) / len(face_pts)
        keep("HEAD", math.hypot(ball_x - mx, ball_y - my), PART_THICKNESS["HEAD"], any(pt[2] for pt in face_pts))
    # 어깨·엉덩이 네 관절 사각형으로 몸통 거리 계산
    torso = [joint(player.keypoints, name, allow_low) for name in BODY_JOINTS]
    if all(pt is not None for pt in torso):
        poly = [(pt[0], pt[1]) for pt in torso if pt is not None]
        keep("BODY", polygonDistance(ball_x, ball_y, poly), PART_THICKNESS["BODY"], any(pt[2] for pt in torso if pt is not None))
    # 소매 비율과 손끝 연장 비율로 팔 선분 거리 계산
    for sh_name, el_name, wr_name in ARM_SIDES:
        sh = joint(player.keypoints, sh_name, allow_low)
        el = joint(player.keypoints, el_name, allow_low)
        wr = joint(player.keypoints, wr_name, allow_low)
        if sh is not None and el is not None:
            sx = sh[0] + (el[0] - sh[0]) * sleeve_ratio
            sy = sh[1] + (el[1] - sh[1]) * sleeve_ratio
            keep("ARM_NEAR", segmentDistance(ball_x, ball_y, sx, sy, el[0], el[1]), PART_THICKNESS["ARM"], sh[2] or el[2])
        if el is not None and wr is not None:
            tx = wr[0] + (wr[0] - el[0]) * tip_ratio
            ty = wr[1] + (wr[1] - el[1]) * tip_ratio
            keep("ARM_NEAR", segmentDistance(ball_x, ball_y, el[0], el[1], tx, ty), PART_THICKNESS["ARM"], el[2] or wr[2])
    return found

# 공 꺾임 시각의 가장 가까운 신체 부위 가설을 정해진 우선순위로 판정
def touchPart(
    ball_x: float,
    ball_y: float,
    ball_size: float,
    players: Sequence[PoseCandidate],
    *,
    sleeve_ratio: float,
    tip_ratio: float,
) -> TouchHypothesis:
    radius = ball_size / 2.0
    nearby: list[tuple[float, PoseCandidate]] = []
    for player in players:
        if player.score < MIN_BOX_SCORE:
            continue
        x1, y1, x2, y2 = player.box
        size = max(x2 - x1, y2 - y1, 1.0)
        dist = boxDistance(ball_x, ball_y, player.box)
        if dist <= NEAR_BOX_RATIO * size + radius:
            nearby.append((dist, player))
    nearby.sort(key=lambda entry: entry[0])
    chosen = [player for _, player in nearby[:3]]
    if not chosen:
        return TouchHypothesis("UNKNOWN", "NO_NEAR_PLAYER", None, None, None, None)

    best_per_player: list[tuple[float, int, str, list[tuple[float, str]]]] = []
    low_switched = False
    for player in chosen:
        strict = partDistances(
            ball_x,
            ball_y,
            radius,
            player,
            sleeve_ratio=sleeve_ratio,
            tip_ratio=tip_ratio,
            allow_low=False,
        )
        relaxed = partDistances(
            ball_x,
            ball_y,
            radius,
            player,
            sleeve_ratio=sleeve_ratio,
            tip_ratio=tip_ratio,
            allow_low=True,
        )
        if not strict:
            if relaxed:
                low_switched = True
            continue
        ranked_strict = sorted((dist, part) for part, (dist, _) in strict.items())
        ranked_relaxed = sorted((dist, part, low) for part, (dist, low) in relaxed.items())
        if ranked_relaxed and ranked_relaxed[0][2] and ranked_relaxed[0][1] != ranked_strict[0][1]:
            low_switched = True
        elif ranked_relaxed and ranked_relaxed[0][2] and ranked_relaxed[0][0] < ranked_strict[0][0] - 1e-9:
            low_switched = True
        best_per_player.append((ranked_strict[0][0], player.track_id, ranked_strict[0][1], ranked_strict))

    if low_switched:
        return TouchHypothesis("UNKNOWN", "JOINT_LOW", None, None, None, None)
    if not best_per_player:
        return TouchHypothesis("UNKNOWN", "POSE_MISSING", None, None, None, None)

    best_per_player.sort(key=lambda entry: entry[0])
    best_dist, best_track, best_part, parts = best_per_player[0]
    second_part = parts[1][1] if len(parts) > 1 else None
    second_dist = parts[1][0] if len(parts) > 1 else None

    if best_dist > OFF_BODY_LIMIT:
        return TouchHypothesis("OFF_BODY", None, best_track, best_dist, second_part, second_dist)
    if len(best_per_player) > 1 and best_per_player[1][0] - best_dist <= AMBIGUITY_MARGIN:
        return TouchHypothesis("PLAYER_AMBIGUOUS", None, best_track, best_dist, best_per_player[1][2], best_per_player[1][0])
    if best_part == "ARM_NEAR":
        return TouchHypothesis("ARM_NEAR", None, best_track, best_dist, second_part, second_dist)
    if second_dist is not None and second_dist - best_dist <= AMBIGUITY_MARGIN:
        return TouchHypothesis("PART_AMBIGUOUS", None, best_track, best_dist, second_part, second_dist)
    return TouchHypothesis(best_part, None, best_track, best_dist, second_part, second_dist)
