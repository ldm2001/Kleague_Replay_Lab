"""화면 측정이며 접촉·행동 분류·인과 사실 아님"""
from fractions import Fraction
from hashlib import sha256
import json
from math import acos, degrees, hypot, isfinite
import re
from .camera import point as cameraPoint

# 관측 자료의 판본 식별자 정의
SCHEMA_V1 = "interaction-observation-v1"
# 카메라 보정 관측 자료의 판본 식별자 정의
SCHEMA_V2 = "interaction-observation-v2"
# 확장 기하·공 관측 자료의 판본 식별자 정의
SCHEMA_V3 = "interaction-observation-v3"
# 피치 미터 좌표 관측 자료의 판본 식별자 정의
SCHEMA_V4 = "interaction-observation-v4"
# 화면 좌표 측정 방법의 판본 식별자 정의
METHOD = "interaction-image-measurements-v1"
# 카메라 보정 화면 좌표 측정 방법의 판본 식별자 정의
METHOD_V2 = "interaction-image-measurements-v2"
# 확장 기하·공 화면 좌표 측정 방법의 판본 식별자 정의
METHOD_V3 = "interaction-image-measurements-v3"
# 피치 미터 좌표 측정 방법의 판본 식별자 정의
METHOD_V4 = "interaction-image-measurements-v4"
# 보정 없는 원본 화면 좌표계 식별자 정의
SPACE_V1 = "SOURCE_IMAGE_PIXELS_UNCOMPENSATED"
# 카메라 보정이 포함된 원본 화면 좌표계 식별자 정의
SPACE_V2 = "SOURCE_IMAGE_PIXELS_WITH_CAMERA_COMPENSATION"
# 이전 표본을 연결할 수 있는 최대 시간 간격 정의
MAX_GAP_MS = 250
KEYPOINT_SCORE = 0.3  # 측정 자격 기준이며 사실 승인 점수 아님
# 복수 공 후보의 유일성 판단에 사용할 최소 점수 격차 정의
BALL_AMBIGUITY_MARGIN = 0.15
# 공 방향 변화 각도 계산에 필요한 최소 카메라 보정 속력 정의
BALL_DIRECTION_MIN_SPEED = 10.0
# 판본 1 측정 항목별 허용 단위 정의
UNITS_V1 = {
    "centerDistance": "px",
    "boxGap": "px",
    "centerDistanceChange": "px",
    "participantADisplacement": "px",
    "participantASpeed": "px_per_s",
    "participantBDisplacement": "px",
    "participantBSpeed": "px_per_s",
    "aLeftWristToBTorso": "px",
    "aRightWristToBTorso": "px",
    "bLeftWristToATorso": "px",
    "bRightWristToATorso": "px",
    "aLeftElbowAngle": "deg",
    "aRightElbowAngle": "deg",
    "bLeftElbowAngle": "deg",
    "bRightElbowAngle": "deg",
}
# 판본 2 측정 항목별 허용 단위 정의
UNITS_V2 = {
    **UNITS_V1,
    "participantACompensatedDisplacement": "px",
    "participantACompensatedSpeed": "px_per_s",
    "participantBCompensatedDisplacement": "px",
    "participantBCompensatedSpeed": "px_per_s",
}
# 판본 3 측정 항목별 허용 단위 정의
UNITS_V3 = {
    **UNITS_V2,
    "aBoxHeight": "px",
    "bBoxHeight": "px",
    "aLeftArmReach": "px",
    "aRightArmReach": "px",
    "bLeftArmReach": "px",
    "bRightArmReach": "px",
    "aTorsoTiltAngle": "deg",
    "bTorsoTiltAngle": "deg",
    "aCompensatedRadialSpeedTowardB": "px_per_s",
    "bCompensatedRadialSpeedTowardA": "px_per_s",
    "aLeftWristRadialSpeedTowardB": "px_per_s",
    "aRightWristRadialSpeedTowardB": "px_per_s",
    "bLeftWristRadialSpeedTowardA": "px_per_s",
    "bRightWristRadialSpeedTowardA": "px_per_s",
    "aLowerLimbToBGap": "px",
    "bLowerLimbToAGap": "px",
    "aLeftKneeAngle": "deg",
    "aRightKneeAngle": "deg",
    "bLeftKneeAngle": "deg",
    "bRightKneeAngle": "deg",
    "aMaxAnkleHeight": "px",
    "bMaxAnkleHeight": "px",
    "aFootToBallDistance": "px",
    "bFootToBallDistance": "px",
    "ballSpeed": "px_per_s",
    "ballDirectionChange": "deg",
    "aFootApproachSpeedToBall": "px_per_s",
    "bFootApproachSpeedToBall": "px_per_s",
}
# 판본 4 피치 미터 측정 항목별 허용 단위 정의
UNITS_V4 = {
    **UNITS_V3,
    "pitchFootDistanceM": "m",
    "pitchMidX": "m",
    "pitchMidY": "m",
    "penaltyBoxMarginM": "m",
    "pitchReprojErrorPx": "px",
}
# 음수 값을 허용하는 부호 있는 측정 항목 이름 집합 정의
SIGNED_MEASUREMENTS = frozenset(
    {
        "centerDistanceChange",
        "aCompensatedRadialSpeedTowardB",
        "bCompensatedRadialSpeedTowardA",
        "aLeftWristRadialSpeedTowardB",
        "aRightWristRadialSpeedTowardB",
        "bLeftWristRadialSpeedTowardA",
        "bRightWristRadialSpeedTowardA",
        "aFootApproachSpeedToBall",
        "bFootApproachSpeedToBall",
        "pitchMidX",
        "pitchMidY",
        "penaltyBoxMarginM",
    }
)
# 판본별 좌표계·방법·허용 측정 항목 계약 정의
SCHEMAS = {
    SCHEMA_V1: (SPACE_V1, METHOD, UNITS_V1),
    SCHEMA_V2: (SPACE_V2, METHOD_V2, UNITS_V2),
    SCHEMA_V3: (SPACE_V2, METHOD_V3, UNITS_V3),
    SCHEMA_V4: (SPACE_V2, METHOD_V4, UNITS_V4),
}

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

# 불리언이 아닌 정수 입력인지 확인
def integer(value):
    # 불리언을 제외한 영 이상 정수 여부 반환
    return type(value) is int and value >= 0

# 관측 입력 검사
def validation(row):
    """규정 사실 승인 없는 측정 생성기 출력 검증"""
    # 지원하는 관측 판본의 좌표계와 방법 및 측정 항목표 조회
    spec = SCHEMAS.get(row.get("schemaVersion"))
    # 지원하지 않는 판본 식별자 거부
    if spec is None:
        # 순서·시간 범위가 잘못된 관측 기록 거부
        raise ValueError("OBSERVATION_RECORD_INVALID")
    # 판본별 기대 좌표계와 방법 식별자 및 측정 단위표 분리
    expected_space, expected_method, expected_units = spec
    # 관측 방법 객체 읽음
    method = row.get("method")
    # 자료 판본과 좌표계·방법·참여자 정렬 및 관측 구간의 원본 시각 일치 확인
    if (
        row.get("coordinateSpace") != expected_space
        or not isinstance(method, dict)
        or method.get("id") != expected_method
        or row["participantA"]["trackId"] >= row["participantB"]["trackId"]
        or not integer(row["startMs"])
        or not integer(row["endMs"])
        or row["startMs"] > row["endMs"]
        or row["endMs"] != row["frame"]["timestampMs"]
    ):
        # 순서·시간 범위가 잘못된 관측 기록 거부
        raise ValueError("OBSERVATION_RECORD_INVALID")
    # 현재 방법으로 확정할 수 없는 행동·접촉·팀 관계 항목 순회
    for key in ("actionType", "direction", "contact", "movementImpeded", "teamRelation"):
        # 확정할 수 없는 사실이 미확인 상태와 누락 사유를 유지하는지 확인
        if (
            row[key]["state"] != "UNKNOWN"
            or row[key]["value"] is not None
            or not row[key]["reasons"]
        ):
            # 미검증 관측이 확정 사실로 변환된 기록 거부
            raise ValueError("OBSERVATION_CLAIM_INVALID")
    # 측정값 사전과 판본별 정확한 항목 집합 일치 여부 확인
    measurements = row.get("measurements")
    if not isinstance(measurements, dict) or set(measurements) != set(expected_units):
        # 유효하지 않은 측정 기록 거부
        raise ValueError("OBSERVATION_MEASUREMENT_INVALID")
    # 각 측정값의 시간 범위와 단위 및 값 검사
    for name, value in measurements.items():
        # 측정 구간이 관측 범위에 포함되며 판본의 허용 단위를 사용하는지 확인
        if (
            not integer(value["startMs"])
            or not integer(value["endMs"])
            or not row["startMs"] <= value["startMs"] <= value["endMs"] == row["endMs"]
            or value["unit"] != expected_units[name]
        ):
            # 유효하지 않은 측정 기록 거부
            raise ValueError("OBSERVATION_MEASUREMENT_INVALID")
        # 측정 불가 상태를 측정값 영과 구분
        if value["state"] == "UNKNOWN":
            # 미확인 값에는 수치 대신 누락 사유가 있는지 확인
            valid = value["value"] is None and bool(value["reasons"])
        else:
            # 실측 상태의 유한 수치와 거리·각도의 허용 범위 확인
            valid = (
                value["state"] == "MEASURED"
                and number(value["value"])
                and not value["reasons"]
                and (name in SIGNED_MEASUREMENTS or value["value"] >= 0)
                and (value["unit"] != "deg" or value["value"] <= 180)
            )
        # 상태와 수치가 일관되지 않은 측정인지 확인
        if not valid:
            # 유효하지 않은 측정 기록 거부
            raise ValueError("OBSERVATION_MEASUREMENT_INVALID")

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
        return None, (
            reason
            if isinstance(reason, str) and 0 < len(reason) <= 256
            else "CAMERA_MOTION_UNAVAILABLE"
        )
    # 여섯 값 아핀 변환 목록 읽음
    values = camera.get("affine")
    # 직전 표본 시각과 여섯 값 아핀 변환 형식 일치 확인
    if (
        not integer(camera.get("fromTimestampMs"))
        or camera.get("fromTimestampMs") != old["ms"]
        or not isinstance(values, list)
        or len(values) != 6
        or not all(number(v) for v in values)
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
    points = [p for p in pose["keypoints"] if p["name"] == name]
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

# 단일 공 검출의 화면 중심과 불가 사유 반환
def ballCenter(detections, width, height):
    # 화면 안의 유효한 공 후보 점수와 상자 수집
    candidates = []
    for item in detections:
        if item.get("label") != "sports ball":
            continue
        box = item.get("box")
        if (
            not isinstance(box, (list, tuple))
            or len(box) != 4
            or not all(number(v) for v in box)
            or not 0 <= box[0] < box[2] <= width
            or not 0 <= box[1] < box[3] <= height
        ):
            continue
        raw_score = item.get("score", 0.0)
        if not number(raw_score):
            continue
        candidates.append((float(raw_score), box))
    # 유효한 공 검출이 없는 경우 사유 반환
    if not candidates:
        return None, "BALL_NOT_DETECTED"
    # 점수 내림차순 정렬로 상위 후보 격차 비교
    candidates.sort(key=lambda entry: entry[0], reverse=True)
    # 복수 공 후보의 점수 격차가 기준 미만이면 모호 사유 반환
    if len(candidates) >= 2 and candidates[0][0] - candidates[1][0] < BALL_AMBIGUITY_MARGIN:
        return None, "BALL_AMBIGUOUS"
    # 최고 점수 공 상자의 화면 중심 반환
    top_box = candidates[0][1]
    return ((top_box[0] + top_box[2]) / 2, (top_box[1] + top_box[3]) / 2), None

# 프레임 피치 보정 블록에서 3x3 지면 사영 행렬과 재투영 오차 추출
def pitchTransform(pitch_row):
    if not isinstance(pitch_row, dict) or pitch_row.get("status") != "CALIBRATED":
        return None, None, "PITCH_CALIBRATION_UNAVAILABLE"
    matrix = pitch_row.get("i2w")
    reproj = pitch_row.get("reprojErrorPx")
    if (
        not isinstance(matrix, list)
        or len(matrix) != 3
        or any(
            not isinstance(row, list) or len(row) != 3 or not all(number(v) for v in row)
            for row in matrix
        )
        or not number(reproj)
        or reproj < 0
    ):
        return None, None, "PITCH_CALIBRATION_INVALID"
    return matrix, float(reproj), None

# 검출 상자 하단 발끝 중심을 FIFA 105x68m 지면 좌표로 사영
def footMeters(matrix, box):
    u = (box[0] + box[2]) / 2.0
    v = box[3]
    r0, r1, r2 = matrix
    w = r2[0] * u + r2[1] * v + r2[2]
    if not isfinite(w) or abs(w) < 1e-12:
        return None
    x_m = (r0[0] * u + r0[1] * v + r0[2]) / w
    y_m = (r1[0] * u + r1[1] * v + r1[2]) / w
    if not (isfinite(x_m) and isfinite(y_m)):
        return None
    if not (-10.0 <= x_m <= 115.0 and -10.0 <= y_m <= 78.0):
        return None
    return x_m, y_m

# FIFA 105x68m 지면 좌표에서 가장 가까운 페널티박스 경계까지의 부호 있는 미터 거리 계산
def penaltyMargin(x_m, y_m):
    # 단일 페널티박스 사각형까지의 음수 내부 및 양수 외부 거리 계산
    def rectDistance(x0, x1, y0, y1):
        dx = max(x0 - x_m, 0.0, x_m - x1)
        dy = max(y0 - y_m, 0.0, y_m - y1)
        if dx == 0.0 and dy == 0.0:
            return -min(x_m - x0, x1 - x_m, y_m - y0, y1 - y_m)
        return hypot(dx, dy)

    left = rectDistance(0.0, 16.5, 13.84, 54.16)
    right = rectDistance(88.5, 105.0, 13.84, 54.16)
    return left if abs(left) <= abs(right) else right


class InteractionObservations:

    # 초기 상태·입력 계약 구성
    def __init__(
        self,
        source_sha256,
        *,
        compensated=False,
        rich=False,
        pitch=False,
        track_teams=None,
    ):
        # 서로 다른 원본을 섞지 않도록 원본 해시 형식 확인
        if not isinstance(source_sha256, str) or not re.fullmatch("[a-f0-9]{64}", source_sha256):
            # 유효하지 않은 원본 식별 해시 거부
            raise ValueError("SOURCE_HASH_INVALID")
        # 후속 관측의 원본 일치 검사 기준 보존
        self.source = source_sha256
        # 피치 미터 좌표 측정 활성화 여부 보존
        self.pitch = bool(pitch)
        # 확장 기하·공 측정 활성화 여부 보존
        self.rich = bool(rich) or self.pitch
        # 카메라 보정 측정 활성화 여부 보존
        self.compensated = bool(compensated) or self.rich
        # 추적 조각별 유니폼 팀 표지 사전 보존
        self.track_teams = dict(track_teams) if track_teams else {}
        # 직전 표본의 참여자 쌍별 측정 이력 초기화
        self.previous = {}
        # 직전 표본의 공 위치와 보정 속도 이력 초기화
        self.previous_ball = None
        # 아직 읽은 표본 시각이 없음을 기록
        self.last_ms = None
        # 연속 구간과 화면 좌표계의 연결 기준 초기화
        self.scope = None

    # 이전 연속 구간의 추적 이력을 초기화
    def reset(self):
        # 직전 표본의 참여자 쌍별 측정 이력 초기화
        self.previous = {}
        # 직전 표본의 공 위치와 보정 속도 이력 초기화
        self.previous_ball = None
        # 연속 구간과 화면 좌표계의 연결 기준 초기화
        self.scope = None

    # 같은 추적 쌍의 근접 관측을 연결하고 중립적인 화면 좌표 측정을 생성
    def update(self, row, shot_id):
        # 새 표본이 현재 분석 원본에서 나왔는지 확인
        if row.get("sourceSha256") != self.source:
            # 다른 영상의 관측 혼입 거부
            raise ValueError("OBSERVATION_SOURCE_MISMATCH")
        # 원본 시각과 크기가 담긴 프레임 정보 읽음
        frame = row["frame"]
        # 표본 시각과 화면 연속 구간 식별자 읽음
        ms, continuity = frame["timestampMs"], row["continuityId"]
        # 픽셀 좌표 검사용 원본 화면 크기 읽음
        width, height = frame["width"], frame["height"]
        # 시각·구간·해상도가 유효한 정수이며 화면 크기 상한 안인지 확인
        if (
            not all(integer(v) for v in (ms, continuity, width, height))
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
            # 프레임 타임스탬프 한 단위의 초 길이 계산
            time_base = Fraction(base["numerator"], base["denominator"])
            # 영상 시작 타임스탬프 한 단위의 초 길이 계산
            origin_base = Fraction(origin["numerator"], origin["denominator"])
            # 시간 단위가 양수인지 확인
            if time_base <= 0 or origin_base <= 0:
                # 해석할 수 없는 시간 단위 거부
                raise ValueError("OBSERVATION_TIMEBASE_INVALID")
            # 원본 시작점 기준 상대 시간을 밀리초로 계산
            timestamp = round((frame["pts"] * time_base - frame["originPts"] * origin_base) * 1000)
        # 분모 영 또는 누락·형식 오류를 시간축 계약 오류로 통합
        except (ZeroDivisionError, TypeError, KeyError) as error:
            # 원래 오류를 보존하며 잘못된 시간축 입력 거부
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
        # 연속 표본일 때만 이전 참여자 쌍 이력 재사용
        previous = self.previous if contiguous else {}
        # 연속 표본일 때만 이전 공 이력 재사용
        old_ball = self.previous_ball if contiguous else None
        # 사람 추적 조회표와 검출 중복 검사 집합 생성
        tracks, detection_ids = {}, set()
        # 현재 프레임의 검출 결과를 추적별로 검사
        for item in row["detections"]:
            # 같은 검출 식별자가 두 번 등장하는지 확인
            if item["detectionId"] in detection_ids:
                # 중복 검출 식별자 거부
                raise ValueError("DETECTION_ID_DUPLICATE")
            # 자세 연결 검사용 검출 식별자 보존
            detection_ids.add(item["detectionId"])
            # 검출에 연결된 추적 조각 식별자 읽음
            track = item["trackId"]
            # 추적 없는 검출과 사람이 아닌 검출 제외 조건 확인
            if track is None or item["label"] != "person":
                # 현재 측정 대상이 아닌 검출 건너뜀
                continue
            # 사람 검출 사각형의 원본 화면 좌표 읽음
            box = item["box"]
            # 추적 식별자의 유일성과 사각형 좌표의 화면 범위 확인
            if (
                not isinstance(track, str)
                or not track
                or len(track) > 128
                or track in tracks
                or len(box) != 4
                or not all(number(v) for v in box)
                or not 0 <= box[0] < box[2] <= width
                or not 0 <= box[1] < box[3] <= height
            ):
                # 중복 추적 또는 화면 범위를 벗어난 사각형 거부
                raise ValueError("TRACK_BOX_INVALID")
            # 추적 식별자로 사람 검출을 찾는 조회표 갱신
            tracks[track] = item
        # 검출 식별자별 자세 관측 조회표 생성
        poses = {}
        # 현재 프레임의 자세 관측 순회
        for pose in row.get("poses", []):
            # 자세 중복과 대응 검출 누락 여부 확인
            if pose["detectionId"] in poses or pose["detectionId"] not in detection_ids:
                # 검출과 연결할 수 없는 자세 관측 거부
                raise ValueError("POSE_ASSOCIATION_INVALID")
            # 검출 식별자에 대응하는 자세 관측 보존
            poses[pose["detectionId"]] = pose
        # 동일 참여자 쌍의 상류 근접 관측을 모으는 조회표 생성
        pairs = {}
        # 화면 근접 관측에서 측정 대상 참여자 쌍 읽음
        for item in row.get("interactions", []):
            # 근접 관측의 두 참여자 추적 식별자 읽음
            pair = item["actorTrackIds"]
            # 서로 다른 두 사람이 모두 현재 프레임에 존재하는지 확인
            if len(pair) != 2 or len(set(pair)) != 2 or any(t not in tracks for t in pair):
                # 유효한 두 사람으로 구성되지 않은 측정 대상 거부
                raise ValueError("INTERACTION_PAIR_INVALID")
            # 근접 관측의 마지막 시각과 현재 프레임 시각 일치 확인
            if item["endMs"] != ms:
                # 다른 시각의 근접 관측 혼입 거부
                raise ValueError("INTERACTION_TIME_INVALID")
            # 행동 방향과 무관한 식별자 정렬 순서로 같은 쌍 묶음
            pairs.setdefault(tuple(sorted(pair)), []).append(item["id"])
        # 한 프레임에서 허용한 참여자 쌍 상한 확인
        if len(pairs) > 128:
            # 과도한 쌍 비교로 처리량이 늘어나지 않도록 중단
            raise ValueError("INTERACTION_PAIR_LIMIT")
        # 새 관측 목록과 다음 표본에 전달할 측정 이력 생성
        result, current = [], {}
        # 현재 프레임의 카메라 정합 블록 읽음
        camera = row.get("camera")
        # 확장 판본에서 프레임 공 중심·속력·방향 변화 계산
        ball_center, ball_reason = (None, None)
        ball_speed, ball_speed_reason = (None, None)
        ball_dir, ball_dir_reason = (None, None)
        next_ball = None
        if self.rich:
            ball_center, ball_reason = ballCenter(row["detections"], width, height)
            if ball_center is None:
                ball_speed_reason = ball_reason
                ball_dir_reason = ball_reason
            else:
                ball_affine, ball_cam_reason = compensation(camera, old_ball)
                ball_velocity = None
                if ball_affine is None or old_ball is None:
                    ball_speed_reason = ball_cam_reason
                    ball_dir_reason = (
                        "PREVIOUS_BALL_VELOCITY_UNAVAILABLE"
                        if old_ball is None
                        else ball_cam_reason
                    )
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
                            ball_dir_reason = "PREVIOUS_BALL_VELOCITY_UNAVAILABLE"
                        else:
                            prev_speed = hypot(*prev_velocity)
                            if (
                                prev_speed >= BALL_DIRECTION_MIN_SPEED
                                and raw_bspeed >= BALL_DIRECTION_MIN_SPEED
                            ):
                                ball_dir = vectorAngle(prev_velocity, ball_velocity)
                                if ball_dir is None:
                                    ball_dir_reason = "BALL_VELOCITY_TOO_LOW"
                            else:
                                ball_dir_reason = "BALL_VELOCITY_TOO_LOW"
                    else:
                        ball_speed_reason = "CAMERA_TRANSFORM_MISMATCH"
                        ball_dir_reason = "CAMERA_TRANSFORM_MISMATCH"
                next_ball = {"ms": ms, "center": ball_center, "velocity": ball_velocity}
        # 판본별 계약 식별자 선택
        schema_version = (
            SCHEMA_V4
            if self.pitch
            else (SCHEMA_V3 if self.rich else (SCHEMA_V2 if self.compensated else SCHEMA_V1))
        )
        method_id = (
            METHOD_V4
            if self.pitch
            else (METHOD_V3 if self.rich else (METHOD_V2 if self.compensated else METHOD))
        )
        # 피치 보정 판본일 때 현재 프레임 지면 사영 행렬 준비
        pitch_matrix, pitch_reproj, pitch_reason = (
            pitchTransform(row.get("pitch")) if self.pitch else (None, None, None)
        )
        # 일관된 쌍 순서로 각 화면 측정 생성
        for pair, upstream_ids in sorted(pairs.items()):
            # 같은 아군 팀으로 확정된 선수 쌍은 경합 관측에서 제외하고 이상치·미확정은 보존
            if self.track_teams:
                tag_a = self.track_teams.get(pair[0])
                tag_b = self.track_teams.get(pair[1])
                if tag_a in ("A", "B") and tag_a == tag_b:
                    continue
            # 같은 연속 범위에 있는 직전 참여자 쌍 측정 읽음
            old = previous.get(pair)
            # 카메라 보정 판본에서 사용할 아핀 변환과 불가 사유 준비
            camera_affine, camera_reason = (
                compensation(camera, old) if self.compensated else (None, None)
            )
            # 연결 이력이 있으면 첫 관측 시각 유지
            start = old["start"] if old else ms
            # 원본·좌표계·참여자 쌍·시작 시각으로 중립 후보 식별자 생성
            candidate_id = "candidate-" + digest(
                [self.source, scope[:-1], str(origin_base), pair, start]
            )
            # 두 참여자의 검출 사각형 읽음
            boxes = [tracks[t]["box"] for t in pair]
            # 실제 신체 중심이 아닌 화면 검출 사각형 중심 계산
            centers = [((b[0] + b[2]) / 2, (b[1] + b[3]) / 2) for b in boxes]
            # 두 검출 중심 사이의 픽셀 거리 계산
            distance = hypot(centers[0][0] - centers[1][0], centers[0][1] - centers[1][1])
            # 확장 판본의 다음 프레임 비교용 손목과 발목 좌표 저장소 생성
            pair_wrists, pair_ankles = {}, {}
            # 확장 판본의 발목 높이 기준 바닥 세로 좌표 계산
            ground_y = max(boxes[0][3], boxes[1][3])
            # 거리·변위·속도·각도 측정값 저장소 생성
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

            # 화면 중심 거리를 기록하며 실제 접촉 거리로 해석하지 않음
            measurement("centerDistance", distance)
            # 두 검출 사각형 사이 화면 간격을 기록하며 겹침을 접촉 확정으로 사용하지 않음
            measurement(
                # 두 검출 사각형의 최소 화면 간격 측정
                "boxGap",
                hypot(
                    max(boxes[0][0] - boxes[1][2], boxes[1][0] - boxes[0][2], 0),
                    max(boxes[0][1] - boxes[1][3], boxes[1][1] - boxes[0][3], 0),
                ),
            )
            # 같은 연속 구간의 직전 표본이 있을 때 중심 거리 변화 기록
            measurement(
                # 직전 표본 대비 화면 중심 거리 변화 측정
                "centerDistanceChange",
                distance - old["distance"] if old else None,
                reason="PREVIOUS_SAMPLE_UNAVAILABLE",
                temporal=True,
            )
            # 식별자 정렬로 나뉜 두 참여자를 차례로 측정
            for index, label in enumerate(("A", "B")):
                # 소문자 참여자 접두사와 상대 참여자 문자 준비
                prefix = label.lower()
                other_label = "B" if index == 0 else "A"
                # 직전 표본이 있을 때만 화면 중심 이동 거리 계산
                displacement = (
                    hypot(
                        centers[index][0] - old["centers"][index][0],
                        centers[index][1] - old["centers"][index][1],
                    )
                    if old
                    else None
                )
                # 참여자별 이전 표본 대비 화면 변위 또는 근거 누락 기록
                measurement(
                    # 현재 참여자의 화면 변위 기록
                    f"participant{label}Displacement",
                    displacement,
                    reason="PREVIOUS_SAMPLE_UNAVAILABLE",
                    temporal=True,
                )
                # 실제 경기장 속도가 아닌 시간당 픽셀 이동 속도 기록
                measurement(
                    # 현재 참여자의 픽셀 이동 속도 기록
                    f"participant{label}Speed",
                    displacement * 1000 / (ms - old["ms"]) if old else None,
                    "px_per_s",
                    "PREVIOUS_SAMPLE_UNAVAILABLE",
                    temporal=True,
                )
                # 카메라 보정 판본일 때 참여자별 보정 변위와 보정 속도 기록
                if self.compensated:
                    # 보정 변위와 보정 속도 및 불가 사유 초기화
                    comp_disp, comp_speed, comp_reason = None, None, camera_reason
                    # 직전 표본과 유효한 아핀 변환이 모두 있을 때만 투영 변위 계산
                    if camera_affine is not None and old is not None:
                        # 직전 화면 중심을 현재 화면 좌표계로 투영
                        proj_x, proj_y = cameraPoint(
                            camera_affine,
                            old["centers"][index][0],
                            old["centers"][index][1],
                        )
                        # 투영 좌표와 현재 중심 사이의 잔여 변위와 속도 계산
                        raw_disp = hypot(
                            centers[index][0] - proj_x,
                            centers[index][1] - proj_y,
                        )
                        raw_speed = raw_disp * 1000 / (ms - old["ms"])
                        # 유한한 보정 수치일 때만 실측값으로 채택
                        if isfinite(raw_disp) and isfinite(raw_speed):
                            comp_disp, comp_speed = raw_disp, raw_speed
                        else:
                            # 수치 발산 시 변환 불일치 사유로 미확인 유지
                            comp_reason = "CAMERA_TRANSFORM_MISMATCH"
                    # 참여자별 카메라 보정 화면 변위 기록
                    measurement(
                        f"participant{label}CompensatedDisplacement",
                        comp_disp,
                        reason=comp_reason,
                        temporal=True,
                    )
                    # 참여자별 카메라 보정 화면 속도 기록
                    measurement(
                        f"participant{label}CompensatedSpeed",
                        comp_speed,
                        "px_per_s",
                        comp_reason,
                        temporal=True,
                    )
                # 현재 참여자의 검출에 연결된 자세 읽음
                own_pose = poses.get(tracks[pair[index]]["detectionId"])
                # 상대 참여자의 검출에 연결된 자세 읽음
                other_pose = poses.get(tracks[pair[1 - index]]["detectionId"])
                # 두 참여자의 자세와 검출 사각형 대응 검사
                for pose, box in ((own_pose, boxes[index]), (other_pose, boxes[1 - index])):
                    # 자세 입력 영역이 현재 사람 검출 영역과 다른지 확인
                    if pose is not None and pose["sourceBox"] != box:
                        # 다른 영역에서 추정한 관절의 잘못된 연결 거부
                        raise ValueError("POSE_BOX_MISMATCH")
                # 상대 몸통 중심 근사에 사용할 양어깨와 양엉덩이 좌표 읽음
                torso = [
                    point(other_pose, name, width, height)
                    for name in ("L_Shoulder", "R_Shoulder", "L_Hip", "R_Hip")
                ]
                # 상대 몸통 관절 중 첫 누락 사유와 중심 좌표 계산
                torso_reason = next((r for _, r in torso if r), None)
                other_torso = (
                    tuple(sum(p[axis] for p, _ in torso) / 4 for axis in (0, 1))
                    if not torso_reason
                    else None
                )
                # 양쪽 손목 거리와 팔꿈치 각도를 각각 측정
                for side, side_name in (("L", "Left"), ("R", "Right")):
                    # 현재 참여자의 손목 좌표와 측정 불가 사유 읽음
                    wrist, wrist_reason = point(own_pose, side + "_Wrist", width, height)
                    # 확장 판본의 다음 프레임 비교용 손목 좌표 보존
                    pair_wrists[(index, side)] = wrist
                    # 손목 또는 상대 몸통 관절 중 첫 측정 불가 사유 보존
                    reason = wrist_reason or torso_reason
                    # 자기 손목과 상대 몸통 근사 중심의 화면상 거리 기록
                    measurement(
                        f"{prefix}{side_name}WristTo{other_label}Torso",
                        hypot(wrist[0] - other_torso[0], wrist[1] - other_torso[1])
                        if not reason
                        else None,
                        reason=reason,
                    )
                    # 팔꿈치 각도 계산에 필요한 어깨·팔꿈치·손목 좌표 읽음
                    joints = [
                        point(own_pose, side + "_" + name, width, height)
                        for name in ("Shoulder", "Elbow", "Wrist")
                    ]
                    # 각도 계산에 필요한 관절 중 누락된 첫 사유 읽음
                    reason = next((r for _, r in joints if r), None)
                    # 관절 부족 또는 퇴화 형태에서는 각도를 미확인으로 유지
                    angle = None
                    # 세 관절 좌표가 모두 사용 가능한 경우에만 각도 계산
                    if not reason:
                        # 어깨와 팔꿈치 및 손목의 화면 좌표 분리
                        s, e, w = [p for p, _ in joints]
                        # 팔꿈치를 원점으로 위팔과 아래팔 화면 벡터 각도 계산
                        angle = vectorAngle(
                            (s[0] - e[0], s[1] - e[1]),
                            (w[0] - e[0], w[1] - e[1]),
                        )
                        if angle is None:
                            # 겹친 관절로 각도를 정의할 수 없는 사유 기록
                            reason = "DEGENERATE_JOINT_GEOMETRY"
                    # 팔꿈치 화면 각도 또는 측정 불가 사유 기록
                    measurement(f"{prefix}{side_name}ElbowAngle", angle, "deg", reason)
                    # 확장 판본일 때 팔 신전 거리와 손목 방향 보정 속도 기록
                    if self.rich:
                        shoulder, shoulder_reason = joints[0]
                        reach_reason = shoulder_reason or wrist_reason
                        measurement(
                            f"{prefix}{side_name}ArmReach",
                            hypot(shoulder[0] - wrist[0], shoulder[1] - wrist[1])
                            if not reach_reason
                            else None,
                            reason=reach_reason,
                        )
                        wrist_radial, wrist_radial_reason = None, None
                        if camera_affine is None or old is None:
                            wrist_radial_reason = camera_reason
                        elif wrist_reason:
                            wrist_radial_reason = wrist_reason
                        elif torso_reason:
                            wrist_radial_reason = torso_reason
                        else:
                            old_wrist = old.get("wrists", {}).get((index, side))
                            if old_wrist is None:
                                wrist_radial_reason = "PREVIOUS_KEYPOINT_UNAVAILABLE"
                            else:
                                wrist_radial, wrist_radial_reason = radialVelocity(
                                    old_wrist,
                                    wrist,
                                    other_torso,
                                    camera_affine,
                                    ms - old["ms"],
                                )
                        measurement(
                            f"{prefix}{side_name}WristRadialSpeedToward{other_label}",
                            wrist_radial,
                            "px_per_s",
                            wrist_radial_reason,
                            temporal=True,
                        )
                # 확장 판본일 때 상자 높이·몸통 기울기·방향 속도·하체·발목·공 거리 측정 기록
                if self.rich:
                    # 참여자 검출 상자 높이 기록
                    measurement(f"{prefix}BoxHeight", boxes[index][3] - boxes[index][1])
                    # 참여자 자신의 몸통 네 관절로 수직 기울기 각도 계산
                    own_torso = [
                        point(own_pose, name, width, height)
                        for name in ("L_Shoulder", "R_Shoulder", "L_Hip", "R_Hip")
                    ]
                    tilt_reason = next((r for _, r in own_torso if r), None)
                    tilt_angle = None
                    if not tilt_reason:
                        ls, rs, lh, rh = [p for p, _ in own_torso]
                        shoulder_mid = ((ls[0] + rs[0]) / 2, (ls[1] + rs[1]) / 2)
                        hip_mid = ((lh[0] + rh[0]) / 2, (lh[1] + rh[1]) / 2)
                        tilt_angle = vectorAngle(
                            (hip_mid[0] - shoulder_mid[0], hip_mid[1] - shoulder_mid[1]),
                            (0.0, 1.0),
                        )
                        if tilt_angle is None:
                            tilt_reason = "DEGENERATE_JOINT_GEOMETRY"
                    measurement(f"{prefix}TorsoTiltAngle", tilt_angle, "deg", tilt_reason)
                    # 참여자 중심의 상대 방향 카메라 보정 속도 투영 계산
                    radial_speed, radial_reason = None, camera_reason
                    if camera_affine is not None and old is not None:
                        radial_speed, radial_reason = radialVelocity(
                            old["centers"][index],
                            centers[index],
                            centers[1 - index],
                            camera_affine,
                            ms - old["ms"],
                            zero_reason="DEGENERATE_PAIR_GEOMETRY",
                        )
                    measurement(
                        f"{prefix}CompensatedRadialSpeedToward{other_label}",
                        radial_speed,
                        "px_per_s",
                        radial_reason,
                        temporal=True,
                    )
                    # 참여자 하체 네 관절과 상대 하체·엉덩이 여섯 관절의 최소 거리 계산
                    own_lower_raw = [
                        point(own_pose, name, width, height)
                        for name in ("L_Knee", "R_Knee", "L_Ankle", "R_Ankle")
                    ]
                    other_lower_raw = [
                        point(other_pose, name, width, height)
                        for name in ("L_Knee", "R_Knee", "L_Ankle", "R_Ankle", "L_Hip", "R_Hip")
                    ]
                    own_lower = [p for p, _ in own_lower_raw if p is not None]
                    other_lower = [p for p, _ in other_lower_raw if p is not None]
                    if not own_lower:
                        lower_gap, lower_reason = None, next(r for _, r in own_lower_raw if r)
                    elif not other_lower:
                        lower_gap, lower_reason = None, next(r for _, r in other_lower_raw if r)
                    else:
                        lower_gap = min(
                            hypot(p[0] - q[0], p[1] - q[1])
                            for p in own_lower
                            for q in other_lower
                        )
                        lower_reason = None
                    measurement(
                        f"{prefix}LowerLimbTo{other_label}Gap",
                        lower_gap,
                        reason=lower_reason,
                    )
                    # 좌우 무릎 각도 계산과 발목 좌표 수집
                    ankle_entries = []
                    ankle_reasons = []
                    for side, side_name in (("L", "Left"), ("R", "Right")):
                        knee_joints = [
                            point(own_pose, side + "_" + name, width, height)
                            for name in ("Hip", "Knee", "Ankle")
                        ]
                        ankle_pt, ankle_reason = knee_joints[2]
                        pair_ankles[(index, side)] = ankle_pt
                        if ankle_pt is not None:
                            ankle_entries.append((side, ankle_pt))
                        elif ankle_reason:
                            ankle_reasons.append(ankle_reason)
                        knee_reason = next((r for _, r in knee_joints if r), None)
                        knee_angle = None
                        if not knee_reason:
                            hip_pt, knee_pt, foot_pt = [p for p, _ in knee_joints]
                            knee_angle = vectorAngle(
                                (hip_pt[0] - knee_pt[0], hip_pt[1] - knee_pt[1]),
                                (foot_pt[0] - knee_pt[0], foot_pt[1] - knee_pt[1]),
                            )
                            if knee_angle is None:
                                knee_reason = "DEGENERATE_JOINT_GEOMETRY"
                        measurement(
                            f"{prefix}{side_name}KneeAngle",
                            knee_angle,
                            "deg",
                            knee_reason,
                        )
                    # 두 참여자 하단 기준선 대비 높은 발목 상승 높이 기록
                    if ankle_entries:
                        ankle_height = max(0.0, ground_y - min(p[1] for _, p in ankle_entries))
                        ankle_height_reason = None
                    else:
                        ankle_height = None
                        ankle_height_reason = ankle_reasons[0]
                    measurement(
                        f"{prefix}MaxAnkleHeight",
                        ankle_height,
                        reason=ankle_height_reason,
                    )
                    # 참여자 발목과 공 중심 최소 거리 및 가까운 발목의 공 방향 접근 속도 기록
                    if ball_center is None:
                        foot_ball_dist, foot_ball_reason = None, ball_reason
                        foot_approach, foot_approach_reason = None, ball_reason
                    elif not ankle_entries:
                        foot_ball_dist, foot_ball_reason = None, ankle_reasons[0]
                        foot_approach = None
                        foot_approach_reason = (
                            camera_reason
                            if camera_affine is None or old is None
                            else ankle_reasons[0]
                        )
                    else:
                        closest_side, closest_ankle = min(
                            ankle_entries,
                            key=lambda item: hypot(
                                item[1][0] - ball_center[0],
                                item[1][1] - ball_center[1],
                            ),
                        )
                        foot_ball_dist = hypot(
                            closest_ankle[0] - ball_center[0],
                            closest_ankle[1] - ball_center[1],
                        )
                        foot_ball_reason = None
                        if camera_affine is None or old is None:
                            foot_approach, foot_approach_reason = None, camera_reason
                        else:
                            old_ankle = old.get("ankles", {}).get((index, closest_side))
                            if old_ankle is None:
                                foot_approach = None
                                foot_approach_reason = "PREVIOUS_KEYPOINT_UNAVAILABLE"
                            else:
                                foot_approach, foot_approach_reason = radialVelocity(
                                    old_ankle,
                                    closest_ankle,
                                    ball_center,
                                    camera_affine,
                                    ms - old["ms"],
                                )
                    measurement(
                        f"{prefix}FootToBallDistance",
                        foot_ball_dist,
                        reason=foot_ball_reason,
                    )
                    measurement(
                        f"{prefix}FootApproachSpeedToBall",
                        foot_approach,
                        "px_per_s",
                        foot_approach_reason,
                        temporal=True,
                    )
            # 확장 판본의 프레임 공 속력과 방향 꺾임 각도 기록
            if self.rich:
                measurement(
                    "ballSpeed",
                    ball_speed,
                    "px_per_s",
                    ball_speed_reason,
                    temporal=True,
                )
                measurement(
                    "ballDirectionChange",
                    ball_dir,
                    "deg",
                    ball_dir_reason,
                    temporal=True,
                )
            # 피치 보정 판본의 지면 발끝 거리·중점·페널티박스 경계 거리 기록
            if self.pitch:
                if pitch_matrix is None:
                    p_dist = p_mx = p_my = p_margin = p_err = None
                    p_reason = pitch_reason
                else:
                    foot_a = footMeters(pitch_matrix, boxes[0])
                    foot_b = footMeters(pitch_matrix, boxes[1])
                    if foot_a is None or foot_b is None:
                        p_dist = p_mx = p_my = p_margin = p_err = None
                        p_reason = "PITCH_PROJECTION_OUT_OF_BOUNDS"
                    else:
                        p_dist = round(hypot(foot_a[0] - foot_b[0], foot_a[1] - foot_b[1]), 3)
                        p_mx = round((foot_a[0] + foot_b[0]) / 2.0, 3)
                        p_my = round((foot_a[1] + foot_b[1]) / 2.0, 3)
                        p_margin = round(penaltyMargin(p_mx, p_my), 3)
                        p_err = round(pitch_reproj, 3)
                        p_reason = None
                measurement("pitchFootDistanceM", p_dist, "m", p_reason)
                measurement("pitchMidX", p_mx, "m", p_reason)
                measurement("pitchMidY", p_my, "m", p_reason)
                measurement("penaltyBoxMarginM", p_margin, "m", p_reason)
                measurement("pitchReprojErrorPx", p_err, "px", p_reason)
            # 실제 선수 신원 대신 구간 내 추적 조각으로 참여자 표시
            participant = lambda track: {
                "trackId": track,
                "continuityId": continuity,
                "segmentId": shot_id,
                "identityState": "TRACK_FRAGMENT_ONLY",
            }
            # 중립 측정과 미확인 사실 상태를 분리한 관측 기록 추가
            result.append(
                {
                    "kind": "INTERACTION_OBSERVATION",
                    "schemaVersion": schema_version,
                    "candidateId": candidate_id,
                    "observationId": "observation-" + digest([candidate_id, ms]),
                    "sourceSha256": self.source,
                    "startMs": start,
                    "endMs": ms,
                    "participantA": participant(pair[0]),
                    "participantB": participant(pair[1]),
                    "pairOrder": "LEXICAL_NOT_DIRECTIONAL",
                    # 카메라 보정 여부에 맞는 원본 픽셀 좌표계 명시
                    "coordinateSpace": SPACE_V2 if self.compensated else SPACE_V1,
                    "frame": frame,
                    "measurements": measurements,
                    "actionType": unknown("ACTION_TYPE_METHOD_UNAVAILABLE"),
                    "direction": unknown("ACTION_DIRECTION_METHOD_UNAVAILABLE"),
                    "teamRelation": unknown("TEAM_RELATION_UNVERIFIED"),
                    # 화면 근접만으로 실제 접촉을 확정하지 않고 미확인 보존
                    "contact": unknown("CONTACT_METHOD_UNVALIDATED"),
                    # 움직임 변화의 원인을 상대 행동으로 확정하지 않음
                    "movementImpeded": unknown("CAUSAL_METHOD_UNAVAILABLE"),
                    "method": {
                        "id": method_id,
                        "keypointScoreMinimum": KEYPOINT_SCORE,
                        "maxGapMs": MAX_GAP_MS,
                    },
                    "upstreamInteractionIds": sorted(set(upstream_ids)),
                    "evidence": [],
                    "evidenceReasons": ["MEDIA_EVIDENCE_NOT_LINKED"],
                    "recordLinks": [],
                }
            )
            # 다음 표본과 비교할 참여자 쌍의 현재 측정 이력 보존
            snapshot = {"start": start, "ms": ms, "centers": centers, "distance": distance}
            if self.rich:
                snapshot["wrists"] = pair_wrists
                snapshot["ankles"] = pair_ankles
            current[pair] = snapshot
        # 다음 프레임의 시간 연속성 검사와 변위 계산 기준 갱신
        self.previous, self.scope, self.last_ms = current, scope, ms
        if self.rich:
            self.previous_ball = next_ball
        # 외부로 반환하기 전 각 관측의 중립 계약 검사
        for observation in result:
            # 측정값과 미확인 사실 상태의 출력 계약 확인
            validation(observation)
        # 검증된 중립 관측 목록 반환
        return result
