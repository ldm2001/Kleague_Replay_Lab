"""단일 선수·공 화면 측정이며 핸드볼 접촉·고의·규정 위반 사실 아님"""
from collections.abc import Mapping
from fractions import Fraction
from hashlib import sha256
import json
from math import acos, degrees, hypot, isfinite
import re
from .camera import point as cameraPoint

# 관측 자료의 판본 식별자 정의
SCHEMA_V1 = "ball-arm-observation-v1"
# 화면 좌표 측정 방법의 판본 식별자 정의
METHOD = "ball-arm-image-measurements-v1"
# 보정 없는 원본 화면 좌표계 식별자 정의
SPACE_V1 = "SOURCE_IMAGE_PIXELS_UNCOMPENSATED"
# 카메라 보정이 포함된 원본 화면 좌표계 식별자 정의
SPACE_V2 = "SOURCE_IMAGE_PIXELS_WITH_CAMERA_COMPENSATION"
# 이전 표본을 연결할 수 있는 최대 시간 간격 정의
MAX_GAP_MS = 250
# 좌표 측정에 사용할 관절 점수의 최소값 정의
KEYPOINT_SCORE = 0.3
# 어깨에서 팔꿈치 방향 소매 경계 비율 정의
SLEEVE_RATIO = 0.35
# 팔꿈치에서 손목 너머 손끝 연장 비율 정의
HAND_EXTEND_RATIO = 0.25
# 복수 공 후보의 유일성 판단에 사용할 최소 점수 격차 정의
BALL_AMBIGUITY_MARGIN = 0.15
# 공 방향 변화 각도 계산에 필요한 최소 카메라 보정 속력 정의
BALL_MIN_SPEED = 10.0
# 선수 상자 높이 대비 공 근접 허용 배수 정의
PROXIMITY_FACTOR = 2.0
# 프레임당 기록할 최대 단일 선수 후보 수 상한 정의
MAX_FRAME_CANDIDATES = 32
# 접촉 시각 이후 득점 단서를 연계할 최대 시간 간격 정의
GOAL_CUE_WINDOW_MS = 10_000
# 관측 한 건의 최대 직렬화 바이트 상한 정의
MAX_RECORD_BYTES = 1_000_000
# 핸드볼 관측 측정 항목별 허용 단위 정의
UNITS = {
    "actorBoxHeight": "px",
    "ballToLeftPlayableArmDistance": "px",
    "ballToRightPlayableArmDistance": "px",
    "ballToLeftShoulderSafeDistance": "px",
    "ballToRightShoulderSafeDistance": "px",
    "ballSpeed": "px_per_s",
    "ballSpeedDelta": "px_per_s",
    "ballDirectionChange": "deg",
    "leftArmTowardBallSpeed": "px_per_s",
    "rightArmTowardBallSpeed": "px_per_s",
    "leftArmAbductionAngle": "deg",
    "rightArmAbductionAngle": "deg",
    "leftWristAboveShoulder": "px",
    "rightWristAboveShoulder": "px",
    "torsoTiltAngle": "deg",
    "actorCompensatedSpeed": "px_per_s",
}
# 음수 값을 허용하는 부호 있는 측정 항목 집합 정의
SIGNED_MEASUREMENTS = frozenset(
    {
        "ballSpeedDelta",
        "leftArmTowardBallSpeed",
        "rightArmTowardBallSpeed",
        "leftWristAboveShoulder",
        "rightWristAboveShoulder",
    }
)
# 최상위 필수 필드 집합 정의
BASE_KEYS = frozenset(
    {
        "kind",
        "schemaVersion",
        "candidateId",
        "observationId",
        "sourceSha256",
        "startMs",
        "endMs",
        "participant",
        "ball",
        "coordinateSpace",
        "frame",
        "measurements",
        "actionType",
        "contact",
        "goalCue",
        "method",
        "evidence",
        "evidenceReasons",
        "recordLinks",
    }
)
# 원본 프레임 필수 필드 집합 정의
FRAME_KEYS = frozenset(
    {
        "decodedIndex",
        "streamIndex",
        "pts",
        "timeBase",
        "originPts",
        "originTimeBase",
        "timestampMs",
        "width",
        "height",
        "timestampSource",
    }
)
# 근거 항목 필수 필드 집합 정의
EVIDENCE_KEYS = frozenset(
    {
        "evidenceIndex",
        "kind",
        "path",
        "timestampMs",
        "startMs",
        "endMs",
        "contentSha256",
        "coversMeasurementWindow",
    }
)

# 정규화된 자료에서 관측 식별용 해시 생성
def digest(value):
    # 키 순서와 표현을 고정한 관측 자료에서 안정적인 내용 해시 반환
    return sha256(
        json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()
    ).hexdigest()

# 측정할 수 없는 이유를 미확인 상태와 함께 반환
def unknown(reason):
    # 사실 부정 대신 값 미확인과 측정 불가 사유를 함께 반환
    return {"state": "UNKNOWN", "value": None, "reasons": [reason]}

# 입력이 불리언이 아닌 유한 수치인지 확인
def number(value):
    # 불리언을 제외한 유한 정수 또는 실수 여부 반환
    return type(value) in (int, float) and isfinite(value)

# 불리언이 아닌 영 이상 정수인지 확인
def integer(value):
    # 불리언을 제외한 영 이상 정수 여부 반환
    return type(value) is int and value >= 0

# 길이가 허용 범위인 비어 있지 않은 문자열인지 확인
def text(value):
    # 허용 길이 범위의 문자열 여부 반환
    return isinstance(value, str) and 0 < len(value) <= 256

# 육십사 자리 소문자 십육진 해시 문자열인지 확인
def sha(value):
    # 정규 해시 문자열 형식 일치 여부 반환
    return isinstance(value, str) and bool(re.fullmatch("[a-f0-9]{64}", value))

# 문자열 목록의 길이와 원소 형식 확인
def texts(value):
    # 최대 서른두 개 이하의 유효 문자열 목록 여부 반환
    return isinstance(value, list) and len(value) <= 32 and all(text(item) for item in value)

# 미확인 주장 객체의 구조와 사유 확인
def unknownClaim(value):
    # 필수 키·미확인 상태·빈 값·사유 목록 일치 여부 반환
    return (
        isinstance(value, dict)
        and set(value) == {"state", "value", "reasons"}
        and value["state"] == "UNKNOWN"
        and value["value"] is None
        and texts(value["reasons"])
        and bool(value["reasons"])
    )

# 원본 프레임 메타데이터와 유리수 시각 일치 확인
def frameCheck(value, end_ms):
    # 프레임 필수 필드와 해상도 및 시각 표기 확인
    if (
        not isinstance(value, dict)
        or set(value) != FRAME_KEYS
        or not integer(value["decodedIndex"])
        or not integer(value["streamIndex"])
        or not integer(value["width"])
        or not value["width"]
        or not integer(value["height"])
        or not value["height"]
        or value["width"] * value["height"] > 4096 * 2160
        or value["timestampMs"] != end_ms
        or value["timestampSource"] != "DECODER_PTS"
        or type(value["pts"]) is not int
        or type(value["originPts"]) is not int
    ):
        # 필수 프레임 계약 불충족 반환
        return False
    # 현재 프레임과 영상 시작점의 시간 단위 읽음
    base, origin = value["timeBase"], value["originTimeBase"]
    if (
        not isinstance(base, dict)
        or not isinstance(origin, dict)
        or set(base) != {"numerator", "denominator"}
        or set(origin) != {"numerator", "denominator"}
    ):
        # 잘못된 시간 단위 구조 거부
        return False
    # 분자와 분모 양의 정수 여부 확인
    parts = (base["numerator"], base["denominator"], origin["numerator"], origin["denominator"])
    if not all(integer(part) and part > 0 for part in parts):
        # 양의 정수가 아닌 시간 단위 거부
        return False
    # 유리수 표시 시각과 밀리초 기록 시각 일치 여부 반환
    diff = (
        value["pts"] * Fraction(base["numerator"], base["denominator"])
        - value["originPts"] * Fraction(origin["numerator"], origin["denominator"])
    ) * 1000
    return diff >= 0 and round(diff) == end_ms

# 공 검출 정보의 형식·점수·화면 경계 확인
def ballCheck(value, width, height):
    # 공 검출 필수 필드와 점수 및 사각형 좌표 검사
    if (
        not isinstance(value, dict)
        or set(value) != {"detectionId", "trackId", "box", "score"}
        or not integer(value["detectionId"])
        or not (value["trackId"] is None or text(value["trackId"]))
        or not number(value["score"])
        or not 0 <= value["score"] <= 1
        or not isinstance(value["box"], list)
        or len(value["box"]) != 4
        or not all(number(coord) for coord in value["box"])
    ):
        # 공 검출 계약 불충족 반환
        return False
    # 사각형 좌표의 화면 경계 및 양수 크기 확인
    x1, y1, x2, y2 = value["box"]
    return 0 <= x1 < x2 <= width and 0 <= y1 < y2 <= height

# 득점 단서 연계 구조의 일치 여부 확인
def goalCueCheck(value):
    # 연계 후보 식별자와 시각 차이 쌍의 일관성 반환
    if not isinstance(value, dict) or set(value) != {"linkedGoalCandidateId", "deltaMs"}:
        return False
    cue_id, delta_ms = value["linkedGoalCandidateId"], value["deltaMs"]
    return (cue_id is None and delta_ms is None) or (text(cue_id) and type(delta_ms) is int)

# 근거 목록의 경로·해시·시각·측정 구간 포함 여부 확인
def evidenceCheck(items, earliest, end_ms):
    # 근거 목록 형식과 길이 상한 확인
    if not isinstance(items, list) or len(items) > 128:
        return False
    # 증거 순번 중복 확인 집합 생성
    indices = set()
    for item in items:
        if (
            not isinstance(item, dict)
            or set(item) != EVIDENCE_KEYS
            or not integer(item["evidenceIndex"])
            or item["evidenceIndex"] in indices
            or not text(item["path"])
            or item["path"].startswith("/")
            or ".." in item["path"].split("/")
            or "\\" in item["path"]
            or not sha(item["contentSha256"])
            or not integer(item["startMs"])
            or not integer(item["endMs"])
            or item["startMs"] > item["endMs"]
            or not integer(item["timestampMs"])
            or type(item["coversMeasurementWindow"]) is not bool
        ):
            return False
        # 프레임과 클립별 시각 일치 조건 확인
        if item["kind"] == "FRAME":
            if (
                item["timestampMs"] != end_ms
                or not item["startMs"] <= item["timestampMs"] <= item["endMs"]
            ):
                return False
        elif item["kind"] != "CLIP" or item["startMs"] > end_ms or item["endMs"] < end_ms:
            return False
        # 측정 구간 전체 포함 여부 일치 확인
        covered = item["kind"] == "CLIP" and item["startMs"] <= earliest and item["endMs"] >= end_ms
        if item["coversMeasurementWindow"] is not covered:
            return False
        indices.add(item["evidenceIndex"])
    # 모든 근거 항목 검증 통과 반환
    return True

# 점과 선분 사이의 최단 유클리드 거리 계산
def segmentDistance(px, py, ax, ay, bx, by):
    # 선분 방향 벡터와 제곱 길이 계산
    dx, dy = bx - ax, by - ay
    sq = dx * dx + dy * dy
    # 양 끝점이 같은 퇴화 선분은 점 거리 반환
    if sq <= 0.0:
        return hypot(px - ax, py - ay)
    # 선분 위 최근접점 매개변수를 영과 일 사이로 제한
    ratio = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / sq))
    # 점과 선분 위 최근접점 사이의 유클리드 거리 반환
    return hypot(px - (ax + ratio * dx), py - (ay + ratio * dy))

# 점과 연속 꺾은선 사이의 최단 유클리드 거리 계산
def polylineDistance(px, py, points):
    # 선분을 구성할 최소 두 점 존재 여부 확인
    if len(points) < 2:
        # 꺾은선 점 부족 거부
        raise ValueError("POLYLINE_POINTS_INSUFFICIENT")
    # 인접 점 쌍 선분 거리 중 최솟값 반환
    return min(
        segmentDistance(px, py, first[0], first[1], second[0], second[1])
        for first, second in zip(points, points[1:])
    )

# 두 이차원 벡터 사이의 영에서 백팔십 도 각도 계산
def vectorAngle(first, second):
    # 정규화에 필요한 두 벡터 길이의 곱 계산
    norm = hypot(*first) * hypot(*second)
    # 겹친 좌표로 벡터 길이가 영인 경우 제외
    if not norm:
        return None
    # 반올림 오차를 제한한 내적으로 각도 계산
    cosine = max(-1.0, min(1.0, (first[0] * second[0] + first[1] * second[1]) / norm))
    angle = degrees(acos(cosine))
    # 유한 각도일 때만 수치 반환
    return angle if isfinite(angle) else None

# 카메라 정합 변환의 적용 가능 여부와 변환 계수 또는 불가 사유 반환
def compensation(camera, old):
    # 직전 표본이 없는 첫 관측인지 확인
    if old is None:
        # 직전 표본 부재 사유 반환
        return None, "PREVIOUS_SAMPLE_UNAVAILABLE"
    # 카메라 정합 블록이 실측 상태인지 확인
    if not isinstance(camera, dict) or camera.get("state") != "MEASURED":
        # 카메라 블록에 기록된 측정 불가 사유 읽음
        reason = camera.get("reason") if isinstance(camera, dict) else None
        # 유효한 문자열 사유가 없으면 기본 카메라 불가 사유 반환
        return None, reason if text(reason) else "CAMERA_MOTION_UNAVAILABLE"
    # 여섯 값 아핀 변환 목록 읽음
    values = camera.get("affine")
    # 직전 표본 시각과 여섯 값 아핀 변환 형식 일치 확인
    if (
        not integer(camera.get("fromTimestampMs"))
        or camera.get("fromTimestampMs") != old["ms"]
        or not isinstance(values, list)
        or len(values) != 6
        or not all(number(item) for item in values)
    ):
        # 직전 시각 또는 아핀 변환 형식 불일치 사유 반환
        return None, "CAMERA_TRANSFORM_MISMATCH"
    # 검증을 마친 여섯 값 아핀 변환 반환
    return values, None

# 점수가 유효한 관절을 원본 화면의 픽셀 좌표로 변환
def point(pose, name, width, height):
    # 자세 관측 자체가 없는 경우 확인
    if pose is None:
        # 자세 누락을 거리 영이 아닌 측정 불가로 반환
        return None, "POSE_NOT_AVAILABLE"
    # 요청한 신체 관절 이름에 해당하는 관측만 추출
    points = [item for item in pose["keypoints"] if item["name"] == name]
    # 요청한 관절 관측이 없는지 확인
    if not points:
        # 해당 관절 누락 사유 반환
        return None, "KEYPOINT_NOT_AVAILABLE"
    # 동일 관절의 중복 관측으로 값이 모호한지 확인
    if len(points) != 1:
        # 중복된 관절 이름 거부
        raise ValueError("KEYPOINT_ID_DUPLICATE")
    # 유일하게 대응된 관절 관측 읽음
    item = points[0]
    # 관절 좌표와 점수가 유한한 수치인지 확인
    if not all(number(item.get(key)) for key in ("x", "y", "score")):
        # 잘못된 관절 좌표 또는 점수 거부
        raise ValueError("KEYPOINT_INVALID")
    # 좌표 측정에 사용할 최소 관절 점수 충족 여부 확인
    if item["score"] < KEYPOINT_SCORE:
        # 낮은 점수의 관절을 사실 부정 없이 측정 불가로 반환
        return None, "KEYPOINT_SCORE_INSUFFICIENT"
    # 관절 좌표가 원본 화면 경계를 벗어나는지 확인
    if not 0 <= item["x"] <= width or not 0 <= item["y"] <= height:
        # 화면 밖 관절의 측정 불가 사유 반환
        return None, "KEYPOINT_OUTSIDE_IMAGE"
    # 유효한 원본 픽셀 좌표와 오류 없음 반환
    return (item["x"], item["y"]), None

# 카메라 보정 속도의 목표 방향 투영 성분 계산
def radialVelocity(
    previous_point,
    current_point,
    target_point,
    affine,
    dt_ms,
    zero_reason="DEGENERATE_JOINT_GEOMETRY",
):
    # 현재 위치에서 목표 위치로의 화면 방향 벡터 계산
    dx = target_point[0] - current_point[0]
    dy = target_point[1] - current_point[1]
    norm = hypot(dx, dy)
    # 현재 위치와 목표 위치가 같아 방향을 정의할 수 없는 경우 확인
    if not norm:
        return None, zero_reason
    # 직전 좌표를 현재 화면 좌표계로 투영
    proj_x, proj_y = cameraPoint(affine, previous_point[0], previous_point[1])
    # 카메라 보정 속도 벡터와 목표 단위 방향의 내적 계산
    vx = (current_point[0] - proj_x) * 1000 / dt_ms
    vy = (current_point[1] - proj_y) * 1000 / dt_ms
    radial = (vx * dx + vy * dy) / norm
    # 수치 발산 시 변환 불일치 사유 반환
    if not isfinite(radial):
        return None, "CAMERA_TRANSFORM_MISMATCH"
    # 부호 있는 목표 방향 투영 속도 반환
    return radial, None

# 단일 공 검출 정보와 화면 중심 또는 불가 사유 반환
def ballSelection(detections, width, height):
    # 화면 안의 유효한 공 후보 점수와 검출 항목 수집
    candidates = []
    for item in detections:
        if item.get("label") != "sports ball":
            continue
        det_id = item.get("detectionId")
        track_id = item.get("trackId")
        box = item.get("box")
        raw_score = item.get("score", 0.0)
        if (
            not integer(det_id)
            or not (track_id is None or text(track_id))
            or not isinstance(box, (list, tuple))
            or len(box) != 4
            or not all(number(coord) for coord in box)
            or not 0 <= box[0] < box[2] <= width
            or not 0 <= box[1] < box[3] <= height
            or not number(raw_score)
            or not 0 <= raw_score <= 1
        ):
            continue
        candidates.append((float(raw_score), det_id, track_id, list(box)))
    # 유효한 공 검출이 없는 경우 사유 반환
    if not candidates:
        return None, "BALL_NOT_DETECTED"
    # 점수 내림차순 정렬로 상위 후보 격차 비교
    candidates.sort(key=lambda entry: entry[0], reverse=True)
    # 복수 공 후보의 점수 격차가 기준 미만이면 모호 사유 반환
    if len(candidates) >= 2 and candidates[0][0] - candidates[1][0] < BALL_AMBIGUITY_MARGIN:
        return None, "BALL_AMBIGUOUS"
    # 최고 점수 공 검출 구조와 화면 중심 반환
    score, det_id, track_id, box = candidates[0]
    ball = {
        "detectionId": det_id,
        "trackId": track_id,
        "box": box,
        "score": score,
    }
    center = ((box[0] + box[2]) / 2, (box[1] + box[3]) / 2)
    return (ball, center), None

# 현재 시각 이후 제한 구간 안의 가장 가까운 득점 단서 연계 생성
def goalCueLink(goal_cues, ms):
    # 득점 단서 목록이 없으면 미연계 상태 반환
    if not goal_cues:
        return {"linkedGoalCandidateId": None, "deltaMs": None}
    # 허용 시간 차이 안의 최근접 득점 후보 탐색
    best = None
    for cue in goal_cues:
        if not isinstance(cue, Mapping):
            continue
        cue_id = cue.get("candidateId")
        if cue_id is None:
            cue_id = cue.get("id")
        cue_start = cue.get("startMs")
        cue_end = cue.get("endMs")
        if (
            not text(cue_id)
            or not integer(cue_start)
            or (cue_end is not None and (not integer(cue_end) or cue_start > cue_end))
        ):
            continue
        delta_ms = cue_start - ms
        if not 0 <= delta_ms <= GOAL_CUE_WINDOW_MS:
            continue
        candidate = (delta_ms, cue_id)
        if best is None or candidate < best:
            best = candidate
    # 일치하는 득점 단서가 없으면 빈 연계 반환
    if best is None:
        return {"linkedGoalCandidateId": None, "deltaMs": None}
    # 가장 가까운 득점 후보 식별자와 시각 차이 반환
    return {"linkedGoalCandidateId": best[1], "deltaMs": best[0]}

# 선수의 상자 중심·어깨·손목과 공 중심 사이의 최소 거리 계산
def actorProximity(box, pose, width, height, ball_center):
    # 선수 검출 상자 중심을 기본 기준점으로 포함
    refs = [((box[0] + box[2]) / 2, (box[1] + box[3]) / 2)]
    # 유효한 양쪽 어깨와 손목 좌표를 근접 기준점에 추가
    for name in ("L_Shoulder", "R_Shoulder", "L_Wrist", "R_Wrist"):
        coord, _ = point(pose, name, width, height)
        if coord is not None:
            refs.append(coord)
    # 공 중심과 기준점들 사이의 최소 유클리드 거리 반환
    return min(hypot(pt[0] - ball_center[0], pt[1] - ball_center[1]) for pt in refs)

# 단일 선수·공 관측 기록의 계약 검증
def validation(row):
    """규정 사실 승인 없는 핸드볼 화면 측정 생성기 출력 검증"""
    # 최상위 사전 구조와 필수 키 집합 확인
    if not isinstance(row, dict):
        raise ValueError("OBSERVATION_RECORD_INVALID")
    row_keys = set(row)
    if row_keys != BASE_KEYS and row_keys != (BASE_KEYS | {"upstream"}):
        raise ValueError("OBSERVATION_RECORD_INVALID")
    # 직렬화 바이트 상한과 비유한 수치 부재 확인
    try:
        encoded = json.dumps(row, allow_nan=False, separators=(",", ":")).encode()
    except (TypeError, ValueError) as error:
        raise ValueError("OBSERVATION_MEASUREMENT_INVALID") from error
    if len(encoded) > MAX_RECORD_BYTES:
        raise ValueError("OBSERVATION_RECORD_INVALID")
    # 판본·식별자·시각·좌표계·참여자·프레임·공·득점 연계·방법 계약 확인
    participant = row["participant"]
    method = row["method"]
    if (
        row["kind"] != "BALL_ARM_OBSERVATION"
        or row["schemaVersion"] != SCHEMA_V1
        or not text(row["candidateId"])
        or not re.fullmatch("ballarm-[a-f0-9]{64}", row["candidateId"])
        or not text(row["observationId"])
        or not re.fullmatch("observation-[a-f0-9]{64}", row["observationId"])
        or not sha(row["sourceSha256"])
        or not integer(row["startMs"])
        or not integer(row["endMs"])
        or row["startMs"] > row["endMs"]
        or row["coordinateSpace"] not in (SPACE_V1, SPACE_V2)
        or not isinstance(participant, dict)
        or set(participant) != {"trackId", "continuityId", "segmentId", "identityState"}
        or not text(participant["trackId"])
        or not integer(participant["continuityId"])
        or not text(participant["segmentId"])
        or participant["identityState"] != "TRACK_FRAGMENT_ONLY"
        or not frameCheck(row["frame"], row["endMs"])
        or not ballCheck(row["ball"], row["frame"]["width"], row["frame"]["height"])
        or not goalCueCheck(row["goalCue"])
        or not isinstance(method, dict)
        or set(method) != {"id", "keypointScoreMinimum", "maxGapMs"}
        or method["id"] != METHOD
        or type(method["keypointScoreMinimum"]) is bool
        or method["keypointScoreMinimum"] != KEYPOINT_SCORE
        or type(method["maxGapMs"]) is not int
        or method["maxGapMs"] != MAX_GAP_MS
        or not texts(row["evidenceReasons"])
        or not isinstance(row["recordLinks"], list)
        or len(row["recordLinks"]) > 128
    ):
        # 기본 관측 계약 불일치 거부
        raise ValueError("OBSERVATION_RECORD_INVALID")
    # 원시 출처가 포함된 경우 해시와 행 번호 계약 확인
    if "upstream" in row:
        upstream = row["upstream"]
        if (
            not isinstance(upstream, dict)
            or set(upstream) != {"artifactSha256", "lineNumber", "rowSha256"}
            or not sha(upstream["artifactSha256"])
            or not sha(upstream["rowSha256"])
            or not integer(upstream["lineNumber"])
            or upstream["lineNumber"] == 0
        ):
            raise ValueError("OBSERVATION_RECORD_INVALID")
    # 확정할 수 없는 행위 유형과 접촉 주장의 미확인 상태 확인
    for key in ("actionType", "contact"):
        if not unknownClaim(row[key]):
            raise ValueError("OBSERVATION_CLAIM_INVALID")
    # 측정 항목 열여섯 개의 정확한 집합 일치 여부 확인
    measurements = row["measurements"]
    if not isinstance(measurements, dict) or set(measurements) != set(UNITS):
        raise ValueError("OBSERVATION_MEASUREMENT_INVALID")
    # 각 측정값의 시간 범위·단위·상태·부호·각도 상한 확인
    for name, value in measurements.items():
        if (
            not isinstance(value, dict)
            or set(value) != {"state", "value", "unit", "startMs", "endMs", "reasons"}
            or value["unit"] != UNITS[name]
            or not texts(value["reasons"])
            or not integer(value["startMs"])
            or not integer(value["endMs"])
            or not row["startMs"] <= value["startMs"] <= value["endMs"] == row["endMs"]
        ):
            raise ValueError("OBSERVATION_MEASUREMENT_INVALID")
        if value["state"] == "UNKNOWN":
            valid = value["value"] is None and bool(value["reasons"])
        else:
            valid = (
                value["state"] == "MEASURED"
                and number(value["value"])
                and not value["reasons"]
                and (name in SIGNED_MEASUREMENTS or value["value"] >= 0)
                and (value["unit"] != "deg" or value["value"] <= 180)
            )
        if not valid:
            raise ValueError("OBSERVATION_MEASUREMENT_INVALID")
    # 가장 이른 측정 시각 기준 근거 목록 계약 확인
    earliest = min(item["startMs"] for item in measurements.values())
    if not evidenceCheck(row["evidence"], earliest, row["endMs"]):
        raise ValueError("OBSERVATION_RECORD_INVALID")
    # 출처 연결 항목의 식별자 일치 확인
    for link in row["recordLinks"]:
        if (
            not isinstance(link, dict)
            or set(link) != {"candidateId", "observationId", "incidentId", "actionId"}
            or link["candidateId"] != row["candidateId"]
            or link["observationId"] != row["observationId"]
            or not text(link["incidentId"])
            or not text(link["actionId"])
        ):
            raise ValueError("OBSERVATION_RECORD_INVALID")


class BallArmObservations:

    # 초기 상태·원본 해시·카메라 보정 계약 구성
    def __init__(self, source_sha256, *, compensated=False):
        # 서로 다른 원본을 섞지 않도록 원본 해시 형식 확인
        if not sha(source_sha256):
            # 유효하지 않은 원본 식별 해시 거부
            raise ValueError("SOURCE_HASH_INVALID")
        # 후속 관측의 원본 일치 검사 기준 보존
        self.source = source_sha256
        # 카메라 보정 측정 활성화 여부 보존
        self.compensated = bool(compensated)
        # 직전 표본의 선수별 측정 이력 초기화
        self.previous = {}
        # 직전 표본의 공 위치와 보정 속도 이력 초기화
        self.previous_ball = None
        # 아직 읽은 표본 시각이 없음을 기록
        self.last_ms = None
        # 연속 구간과 화면 좌표계의 연결 기준 초기화
        self.scope = None

    # 이전 연속 구간의 추적 이력 초기화
    def reset(self):
        # 직전 표본의 선수별 측정 이력 초기화
        self.previous = {}
        # 직전 표본의 공 위치와 보정 속도 이력 초기화
        self.previous_ball = None
        # 연속 구간과 화면 좌표계의 연결 기준 초기화
        self.scope = None

    # 근접 선수와 단일 공의 중립 화면 좌표 측정 생성
    def update(self, row, shot_id, goal_cues=None):
        # 새 표본이 현재 분석 원본에서 나왔는지 확인
        if row.get("sourceSha256") != self.source:
            # 다른 영상의 관측 혼입 거부
            raise ValueError("OBSERVATION_SOURCE_MISMATCH")
        # 원본 시각과 크기가 담긴 프레임 정보 읽음
        frame = row["frame"]
        ms, continuity = frame["timestampMs"], row["continuityId"]
        width, height = frame["width"], frame["height"]
        # 시각·구간·해상도가 유효한 정수이며 화면 크기 상한 안인지 확인
        if (
            not all(integer(item) for item in (ms, continuity, width, height))
            or not width
            or not height
            or width * height > 4096 * 2160
        ):
            # 잘못된 시각·화면 크기 또는 과도한 해상도 거부
            raise ValueError("OBSERVATION_FRAME_INVALID")
        # 현재 프레임과 영상 시작점의 시간 단위 읽음
        base, origin = frame["timeBase"], frame["originTimeBase"]
        # 원본 타임스탬프를 유리수 시간축으로 검증
        try:
            if (
                not integer(base["numerator"])
                or not integer(base["denominator"])
                or not integer(origin["numerator"])
                or not integer(origin["denominator"])
                or not base["numerator"]
                or not base["denominator"]
                or not origin["numerator"]
                or not origin["denominator"]
                or type(frame["pts"]) is not int
                or type(frame["originPts"]) is not int
            ):
                raise ValueError("OBSERVATION_TIMEBASE_INVALID")
            time_base = Fraction(base["numerator"], base["denominator"])
            origin_base = Fraction(origin["numerator"], origin["denominator"])
            diff = (frame["pts"] * time_base - frame["originPts"] * origin_base) * 1000
            if diff < 0:
                raise ValueError("OBSERVATION_TIMELINE_INVALID")
            timestamp = round(diff)
        except (ZeroDivisionError, TypeError, KeyError) as error:
            raise ValueError("OBSERVATION_TIMEBASE_INVALID") from error
        # 변환 시각 불일치와 시간 역행·중복 여부 확인
        if timestamp != ms or (self.last_ms is not None and ms <= self.last_ms):
            # 서로 비교할 수 없는 시간 순서의 표본 거부
            raise ValueError("OBSERVATION_TIMELINE_INVALID")
        # 연속 구간·샷·해상도·스트림·시간 원점을 묶은 비교 범위 생성
        scope = (
            continuity,
            shot_id,
            width,
            height,
            frame["streamIndex"],
            frame["originPts"],
            origin_base,
        )
        # 좌표계가 같고 간격이 짧은 연속 표본 여부 확인
        contiguous = (
            scope == self.scope and self.last_ms is not None and ms - self.last_ms <= MAX_GAP_MS
        )
        # 연속 표본일 때만 이전 선수·공 이력 재사용
        previous = self.previous if contiguous else {}
        old_ball = self.previous_ball if contiguous else None
        # 사람 추적 조회표와 검출 중복 검사 집합 생성
        tracks, detection_ids = {}, set()
        for item in row["detections"]:
            if item["detectionId"] in detection_ids:
                raise ValueError("DETECTION_ID_DUPLICATE")
            detection_ids.add(item["detectionId"])
            track = item.get("trackId")
            if track is None or item.get("label") != "person":
                continue
            box = item["box"]
            if (
                not isinstance(track, str)
                or not track
                or len(track) > 128
                or track in tracks
                or len(box) != 4
                or not all(number(coord) for coord in box)
                or not 0 <= box[0] < box[2] <= width
                or not 0 <= box[1] < box[3] <= height
            ):
                raise ValueError("TRACK_BOX_INVALID")
            tracks[track] = item
        # 검출 식별자별 자세 관측 조회표 생성
        poses = {}
        for pose in row.get("poses", []):
            if pose["detectionId"] in poses or pose["detectionId"] not in detection_ids:
                raise ValueError("POSE_ASSOCIATION_INVALID")
            poses[pose["detectionId"]] = pose
        # 사람 검출과 연결된 자세 사각형 일치 확인
        for item in tracks.values():
            pose = poses.get(item["detectionId"])
            if pose is not None and pose["sourceBox"] != item["box"]:
                raise ValueError("POSE_BOX_MISMATCH")
        # 단일 공 검출과 화면 중심 선택
        selected_ball, _ = ballSelection(row["detections"], width, height)
        # 유효한 단일 공이 없으면 빈 관측 목록 반환 및 연속 이력 비움
        if selected_ball is None:
            self.previous, self.previous_ball, self.scope, self.last_ms = {}, None, scope, ms
            return []
        ball, ball_center = selected_ball
        # 현재 프레임의 카메라 정합 블록 읽음
        camera = row.get("camera")
        # 프레임 공의 카메라 보정 속력·속력 변화량·방향 굴절 각도 계산
        ball_speed, ball_speed_reason = None, None
        ball_delta, ball_delta_reason = None, None
        ball_dir, ball_dir_reason = None, None
        ball_velocity = None
        if not self.compensated:
            ball_speed_reason = (
                "PREVIOUS_SAMPLE_UNAVAILABLE" if old_ball is None else "CAMERA_MOTION_UNAVAILABLE"
            )
            ball_delta_reason = (
                "PREVIOUS_BALL_VELOCITY_UNAVAILABLE"
                if old_ball is None or old_ball["velocity"] is None
                else "CAMERA_MOTION_UNAVAILABLE"
            )
            ball_dir_reason = ball_delta_reason
        else:
            ball_affine, ball_cam_reason = compensation(camera, old_ball)
            if ball_affine is None or old_ball is None:
                ball_speed_reason = ball_cam_reason
                fallback_reason = (
                    "PREVIOUS_BALL_VELOCITY_UNAVAILABLE" if old_ball is None else ball_cam_reason
                )
                ball_delta_reason = fallback_reason
                ball_dir_reason = fallback_reason
            else:
                ball_dt = ms - old_ball["ms"]
                proj_bx, proj_by = cameraPoint(
                    ball_affine,
                    old_ball["center"][0],
                    old_ball["center"][1],
                )
                raw_bvx = (ball_center[0] - proj_bx) * 1000 / ball_dt
                raw_bvy = (ball_center[1] - proj_by) * 1000 / ball_dt
                raw_bspeed = hypot(raw_bvx, raw_bvy)
                if isfinite(raw_bvx) and isfinite(raw_bvy) and isfinite(raw_bspeed):
                    ball_velocity = (raw_bvx, raw_bvy)
                    ball_speed = raw_bspeed
                    prev_velocity = old_ball["velocity"]
                    if prev_velocity is None:
                        ball_delta_reason = "PREVIOUS_BALL_VELOCITY_UNAVAILABLE"
                        ball_dir_reason = "PREVIOUS_BALL_VELOCITY_UNAVAILABLE"
                    else:
                        prev_speed = hypot(*prev_velocity)
                        raw_delta = raw_bspeed - prev_speed
                        if isfinite(raw_delta):
                            ball_delta = raw_delta
                        else:
                            ball_delta_reason = "CAMERA_TRANSFORM_MISMATCH"
                        if prev_speed >= BALL_MIN_SPEED and raw_bspeed >= BALL_MIN_SPEED:
                            ball_dir = vectorAngle(prev_velocity, ball_velocity)
                            if ball_dir is None:
                                ball_dir_reason = "BALL_VELOCITY_TOO_LOW"
                        else:
                            ball_dir_reason = "BALL_VELOCITY_TOO_LOW"
                else:
                    ball_speed_reason = "CAMERA_TRANSFORM_MISMATCH"
                    ball_delta_reason = "CAMERA_TRANSFORM_MISMATCH"
                    ball_dir_reason = "CAMERA_TRANSFORM_MISMATCH"
        next_ball = {"ms": ms, "center": ball_center, "velocity": ball_velocity}
        # 공 근접 반경 안의 선수만 추리고 상한 이내 가까운 후보 선택
        eligible = []
        for track, item in tracks.items():
            box = item["box"]
            box_height = box[3] - box[1]
            pose = poses.get(item["detectionId"])
            prox_dist = actorProximity(box, pose, width, height, ball_center)
            if prox_dist <= PROXIMITY_FACTOR * box_height:
                eligible.append((prox_dist, track, item, pose, box_height))
        eligible.sort(key=lambda entry: (entry[0], entry[1]))
        capped = sorted(eligible[:MAX_FRAME_CANDIDATES], key=lambda entry: entry[1])
        # 현재 시각의 득점 단서 연계 정보 계산
        cue_link = goalCueLink(goal_cues, ms)
        # 새 관측 목록과 다음 표본에 전달할 선수 측정 이력 생성
        result, current = [], {}
        for _, track, item, pose, box_height in capped:
            old = previous.get(track)
            camera_affine, camera_reason = (
                compensation(camera, old)
                if self.compensated
                else (
                    None,
                    "PREVIOUS_SAMPLE_UNAVAILABLE" if old is None else "CAMERA_MOTION_UNAVAILABLE",
                )
            )
            start = old["start"] if old else ms
            candidate_id = "ballarm-" + digest(
                [self.source, scope[:-1], str(origin_base), track, start]
            )
            box = item["box"]
            center = ((box[0] + box[2]) / 2, (box[1] + box[3]) / 2)
            actor_wrists = {}
            measurements = {}

            # 값과 단위를 원본 시각의 측정 근거로 기록
            def measurement(name, value, unit="px", reason=None, temporal=False):
                # 측정 가능 여부와 단위 및 적용 시간 범위를 함께 기록
                measurements[name] = {
                    **(
                        unknown(reason)
                        if value is None
                        else {"state": "MEASURED", "value": value, "reasons": []}
                    ),
                    "unit": unit,
                    "startMs": old["ms"] if temporal and old else ms,
                    "endMs": ms,
                }

            # 선수 검출 상자 높이 기록
            measurement("actorBoxHeight", box_height)
            # 선수 몸통 네 관절로 수직 기울기와 몸통 축 벡터 계산
            torso_pts = [
                point(pose, name, width, height)
                for name in ("L_Shoulder", "R_Shoulder", "L_Hip", "R_Hip")
            ]
            torso_reason = next((reason for _, reason in torso_pts if reason), None)
            torso_down = None
            tilt_angle = None
            tilt_reason = torso_reason
            if not torso_reason:
                ls, rs, lh, rh = [coord for coord, _ in torso_pts]
                shoulder_mid = ((ls[0] + rs[0]) / 2, (ls[1] + rs[1]) / 2)
                hip_mid = ((lh[0] + rh[0]) / 2, (lh[1] + rh[1]) / 2)
                torso_down = (hip_mid[0] - shoulder_mid[0], hip_mid[1] - shoulder_mid[1])
                tilt_angle = vectorAngle(torso_down, (0.0, 1.0))
                if tilt_angle is None:
                    tilt_reason = "DEGENERATE_JOINT_GEOMETRY"
            # 좌우 팔 구역 거리·접근 속도·벌림 각도·손목 높이 계산
            for side, cap_side, low_side in (("L", "Left", "left"), ("R", "Right", "right")):
                joints = [
                    point(pose, f"{side}_{joint}", width, height)
                    for joint in ("Shoulder", "Elbow", "Wrist")
                ]
                shoulder, shoulder_reason = joints[0]
                elbow, _ = joints[1]
                wrist, wrist_reason = joints[2]
                actor_wrists[side] = wrist
                arm_reason = next((reason for _, reason in joints if reason), None)
                playable_dist, safe_dist = None, None
                if not arm_reason:
                    sleeve_pt = (
                        shoulder[0] + SLEEVE_RATIO * (elbow[0] - shoulder[0]),
                        shoulder[1] + SLEEVE_RATIO * (elbow[1] - shoulder[1]),
                    )
                    hand_pt = (
                        wrist[0] + HAND_EXTEND_RATIO * (wrist[0] - elbow[0]),
                        wrist[1] + HAND_EXTEND_RATIO * (wrist[1] - elbow[1]),
                    )
                    playable_dist = polylineDistance(
                        ball_center[0],
                        ball_center[1],
                        [sleeve_pt, elbow, wrist, hand_pt],
                    )
                    safe_dist = segmentDistance(
                        ball_center[0],
                        ball_center[1],
                        shoulder[0],
                        shoulder[1],
                        sleeve_pt[0],
                        sleeve_pt[1],
                    )
                measurement(
                    f"ballTo{cap_side}PlayableArmDistance",
                    playable_dist,
                    reason=arm_reason,
                )
                measurement(
                    f"ballTo{cap_side}ShoulderSafeDistance",
                    safe_dist,
                    reason=arm_reason,
                )
                # 카메라 보정 손목의 공 방향 접근 속도 계산
                wrist_speed, wrist_speed_reason = None, None
                if camera_affine is None or old is None:
                    wrist_speed_reason = camera_reason
                elif wrist_reason:
                    wrist_speed_reason = wrist_reason
                else:
                    old_wrist = old.get("wrists", {}).get(side)
                    if old_wrist is None:
                        wrist_speed_reason = "PREVIOUS_KEYPOINT_UNAVAILABLE"
                    else:
                        wrist_speed, wrist_speed_reason = radialVelocity(
                            old_wrist,
                            wrist,
                            ball_center,
                            camera_affine,
                            ms - old["ms"],
                        )
                measurement(
                    f"{low_side}ArmTowardBallSpeed",
                    wrist_speed,
                    "px_per_s",
                    wrist_speed_reason,
                    temporal=True,
                )
                # 몸통 하방 벡터와 어깨·손목 벡터 사이 팔 벌림 각도 계산
                abduct_reason = torso_reason or wrist_reason
                abduct_angle = None
                if not abduct_reason:
                    abduct_angle = vectorAngle(
                        torso_down,
                        (wrist[0] - shoulder[0], wrist[1] - shoulder[1]),
                    )
                    if abduct_angle is None:
                        abduct_reason = "DEGENERATE_JOINT_GEOMETRY"
                measurement(
                    f"{low_side}ArmAbductionAngle",
                    abduct_angle,
                    "deg",
                    abduct_reason,
                )
                # 어깨선 대비 손목 상방 높이 계산
                above_reason = shoulder_reason or wrist_reason
                above_value = shoulder[1] - wrist[1] if not above_reason else None
                measurement(
                    f"{low_side}WristAboveShoulder",
                    above_value,
                    reason=above_reason,
                )
            # 공의 카메라 보정 속력·속력 변화량·방향 굴절 각도 기록
            measurement("ballSpeed", ball_speed, "px_per_s", ball_speed_reason, temporal=True)
            measurement(
                "ballSpeedDelta",
                ball_delta,
                "px_per_s",
                ball_delta_reason,
                temporal=True,
            )
            measurement(
                "ballDirectionChange",
                ball_dir,
                "deg",
                ball_dir_reason,
                temporal=True,
            )
            # 선수 몸통 수직 기울기 각도 기록
            measurement("torsoTiltAngle", tilt_angle, "deg", tilt_reason)
            # 선수의 카메라 보정 화면 속력 계산 및 기록
            actor_speed, actor_speed_reason = None, camera_reason
            if camera_affine is not None and old is not None:
                proj_x, proj_y = cameraPoint(camera_affine, old["center"][0], old["center"][1])
                raw_disp = hypot(center[0] - proj_x, center[1] - proj_y)
                raw_speed = raw_disp * 1000 / (ms - old["ms"])
                if isfinite(raw_disp) and isfinite(raw_speed):
                    actor_speed, actor_speed_reason = raw_speed, None
                else:
                    actor_speed_reason = "CAMERA_TRANSFORM_MISMATCH"
            measurement(
                "actorCompensatedSpeed",
                actor_speed,
                "px_per_s",
                actor_speed_reason,
                temporal=True,
            )
            # 중립 측정과 미확인 사실 상태를 분리한 관측 기록 추가
            result.append(
                {
                    "kind": "BALL_ARM_OBSERVATION",
                    "schemaVersion": SCHEMA_V1,
                    "candidateId": candidate_id,
                    "observationId": "observation-" + digest([candidate_id, ms]),
                    "sourceSha256": self.source,
                    "startMs": start,
                    "endMs": ms,
                    "participant": {
                        "trackId": track,
                        "continuityId": continuity,
                        "segmentId": shot_id,
                        "identityState": "TRACK_FRAGMENT_ONLY",
                    },
                    "ball": {
                        "detectionId": ball["detectionId"],
                        "trackId": ball["trackId"],
                        "box": list(ball["box"]),
                        "score": ball["score"],
                    },
                    "coordinateSpace": SPACE_V2 if self.compensated else SPACE_V1,
                    "frame": frame,
                    "measurements": measurements,
                    "actionType": unknown("ACTION_TYPE_METHOD_UNAVAILABLE"),
                    "contact": unknown("CONTACT_METHOD_UNVALIDATED"),
                    "goalCue": dict(cue_link),
                    "method": {
                        "id": METHOD,
                        "keypointScoreMinimum": KEYPOINT_SCORE,
                        "maxGapMs": MAX_GAP_MS,
                    },
                    "evidence": [],
                    "evidenceReasons": ["MEDIA_EVIDENCE_NOT_LINKED"],
                    "recordLinks": [],
                }
            )
            # 다음 표본과 비교할 선수 현재 측정 이력 보존
            current[track] = {
                "start": start,
                "ms": ms,
                "center": center,
                "wrists": actor_wrists,
            }
        # 다음 프레임의 시간 연속성 검사와 속도 계산 기준 갱신
        self.previous, self.previous_ball, self.scope, self.last_ms = current, next_ball, scope, ms
        # 외부로 반환하기 전 각 관측의 중립 계약 검사
        for observation in result:
            validation(observation)
        # 검증된 중립 관측 목록 반환
        return result
