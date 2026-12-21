import argparse
import hashlib
import json
import math
import re
from collections.abc import Mapping
from pathlib import Path

ACTION_FACTS = {
    "HOLDING_MOTION": (
        "observations.actionObserved", "observations.directionObserved",
        "observations.bodyOrEquipmentContact", "observations.gripMaintained",
        "observations.pulling", "observations.movementImpeded",
    ),
    "PUSHING_MOTION": (
        "observations.actionObserved", "observations.bodyContact",
        "observations.extensionTowardOpponent", "observations.opponentMotionChanged",
    ),
    "TACKLE_MOTION": (
        "observations.actionObserved", "observations.opponentContact",
        "observations.ballContact", "observations.ballContactBeforeOpponent",
        "observations.legExtended", "observations.footRaised",
        "observations.challengingForBall",
    ),
    "HAND_ARM_BALL_CONTACT": (
        "observations.actionObserved", "observations.ballHandArmContact",
        "observations.armMovesTowardBall", "observations.armPositionObserved",
        "observations.bodyMotionObserved", "observations.directGoalByActor",
        "observations.immediateGoalByActor",
    ),
}
ACTION_SCHEMAS = {
    "HOLDING_MOTION": (
        "holding-labels-v2",
        "holding-predictions-v1",
        "holding-validation-report-v2",
    ),
    "PUSHING_MOTION": (
        "pushing-labels-v2",
        "pushing-predictions-v1",
        "pushing-validation-report-v2",
    ),
    "TACKLE_MOTION": (
        "tackle-labels-v2",
        "tackle-predictions-v1",
        "tackle-validation-report-v2",
    ),
    "HAND_ARM_BALL_CONTACT": (
        "handball-labels-v2",
        "handball-predictions-v1",
        "handball-validation-report-v2",
    ),
}
FACTS = ACTION_FACTS["HOLDING_MOTION"]
STATES = ("CONFIRMED", "REFUTED", "UNKNOWN")
JOIN = ("sourceSha256", "eventId", "actorId", "targetId", "startMs", "endMs", "factKey")
BOX_EPSILON = 1e-6
TIE_EPSILON = 1e-12

# 행위 유형별 사실 목록과 스키마 판본 반환
def actionSpec(action):
    if action not in ACTION_FACTS:
        raise ValueError("unsupported action")
    return ACTION_FACTS[action], ACTION_SCHEMAS[action]

# 정확한 객체 필드 계약 확인
def fields(value, keys):
    if not isinstance(value, dict) or set(value) != set(keys):
        raise ValueError("invalid object fields")

# 필수 및 선택 객체 필드 계약 확인
def caseFields(value, required, optional=()):
    if not isinstance(value, dict):
        raise ValueError("invalid object fields")
    present = set(value)
    if not set(required).issubset(present) or not present.issubset(set(required) | set(optional)):
        raise ValueError("invalid object fields")

# 비어 있지 않은 식별 문자열 확인
def identifier(value):
    if not isinstance(value, str) or not value.strip() or value != value.strip():
        raise ValueError("invalid identifier")

# 소문자 원본 및 근거 해시 확인
def digest(value):
    if not isinstance(value, str) or re.fullmatch(r"[a-f0-9]{64}", value) is None:
        raise ValueError("invalid SHA256")

# 비음수 안전 정수 원본 시각 확인
def timestamp(value):
    if type(value) is not int or not 0 <= value <= 2 ** 53 - 1:
        raise ValueError("invalid source timestamp")

# 네 좌표 상자의 수치 형식과 양의 크기 확인 및 실수 튜플 반환
def box(value, strict=False):
    kinds = list if strict else (list, tuple)
    if not isinstance(value, kinds) or len(value) != 4:
        raise ValueError("invalid box")
    coords = []
    for item in value:
        if type(item) not in (int, float) or not math.isfinite(item):
            raise ValueError("invalid box")
        coords.append(float(item))
    x1, y1, x2, y2 = coords
    if x1 < 0 or y1 < 0 or x2 <= x1 or y2 <= y1:
        raise ValueError("invalid box")
    return (x1, y1, x2, y2)

# 두 상자 좌표의 미세 오차 이내 일치 여부 확인
def sameBox(first, second, epsilon=BOX_EPSILON):
    return all(abs(left - right) <= epsilon for left, right in zip(first, second))

# 두 검증 상자의 교집합 대비 합집합 비율 반환
def iou(first, second):
    ax1, ay1, ax2, ay2 = box(first)
    bx1, by1, bx2, by2 = box(second)
    width = max(0.0, min(ax2, bx2) - max(ax1, bx1))
    height = max(0.0, min(ay2, by2) - max(ay1, by1))
    overlap = width * height
    area = (ax2 - ax1) * (ay2 - ay1) + (bx2 - bx1) * (by2 - by1) - overlap
    return overlap / area if area > 0 else 0.0

# 기준 시각의 단일 라벨 상자에 대응하는 유일 최상 추적과 IoU 반환
def bestTrack(target, trackMap, threshold):
    if not trackMap:
        return None, None
    scores = {trackId: iou(target, candidate) for trackId, candidate in trackMap.items()}
    top = max(scores.values())
    if top < threshold:
        return None, top
    winners = [trackId for trackId, score in scores.items() if abs(score - top) <= TIE_EPSILON]
    if len(winners) != 1:
        return None, top
    return winners[0], top

# 라벨 행위자 및 대상 상자와 기준 시각 인식 추적의 대응 판별
def correspondence(case, tracks, threshold=0.4, bound=None, action="HOLDING_MOTION"):
    # 행동 종류와 추적 목록과 겹침 문턱 형식 확인
    actionSpec(action)
    if not isinstance(tracks, Mapping):
        raise ValueError("invalid tracks")
    if (
        type(threshold) not in (int, float)
        or not math.isfinite(threshold)
        or not 0 < threshold <= 1
    ):
        raise ValueError("invalid threshold")
    # 핸드볼은 행위자 한 명만 대응하고 고정 추적 값은 문자열 하나 허용
    singleActor = action == "HAND_ARM_BALL_CONTACT"
    if singleActor:
        if not isinstance(case, dict) or "actorBox" not in case or "targetBox" in case:
            raise ValueError("invalid case")
        actorBox = box(case["actorBox"])
        if bound is not None:
            if not isinstance(bound, str):
                raise ValueError("invalid bound tracks")
            identifier(bound)
    else:
        # 두 사람 행동은 두 상자와 서로 다른 고정 추적 쌍 확인
        if not isinstance(case, dict) or "actorBox" not in case or "targetBox" not in case:
            raise ValueError("invalid case")
        actorBox = box(case["actorBox"])
        targetBox = box(case["targetBox"])
        if bound is not None:
            if not isinstance(bound, (list, tuple)) or len(bound) != 2:
                raise ValueError("invalid bound tracks")
            identifier(bound[0])
            identifier(bound[1])
            if bound[0] == bound[1]:
                raise ValueError("invalid bound tracks")
    # 추적 번호와 상자 형식 확인 후 대응 후보 구성
    trackMap = {}
    for trackId, candidate in tracks.items():
        identifier(trackId)
        trackMap[trackId] = box(candidate)
    # 정답 상자와 가장 많이 겹치는 추적 선택
    actorTrack, actorIou = bestTrack(actorBox, trackMap, threshold)
    # 행위자 추적이 없으면 보류하고 고정 추적과 다르면 거부
    if singleActor:
        if actorTrack is None:
            return {
                "status": "ABSTAIN",
                "actorTrack": None,
                "targetTrack": None,
                "actorIou": actorIou,
                "targetIou": None,
            }
        if bound is not None and bound != actorTrack:
            raise ValueError("person correspondence mismatch")
        return {
            "status": "MATCHED",
            "actorTrack": actorTrack,
            "targetTrack": None,
            "actorIou": actorIou,
            "targetIou": None,
        }
    # 대상 추적 선택과 미대응이나 동일 추적일 때 보류
    targetTrack, targetIou = bestTrack(targetBox, trackMap, threshold)
    if actorTrack is None or targetTrack is None or actorTrack == targetTrack:
        return {
            "status": "ABSTAIN",
            "actorTrack": actorTrack,
            "targetTrack": targetTrack,
            "actorIou": actorIou,
            "targetIou": targetIou,
        }
    # 고정 추적 쌍과 다르면 거부하고 일치하면 대응 결과 반환
    if bound is not None and (bound[0], bound[1]) != (actorTrack, targetTrack):
        raise ValueError("person correspondence mismatch")
    return {
        "status": "MATCHED",
        "actorTrack": actorTrack,
        "targetTrack": targetTrack,
        "actorIou": actorIou,
        "targetIou": targetIou,
    }

# 정답과 예측이 공유하는 명제 결합 키 확인 및 반환
def proposition(entry, action="HOLDING_MOTION"):
    facts, _ = actionSpec(action)
    digest(entry["sourceSha256"])
    identifier(entry["eventId"])
    identifier(entry["actorId"])
    if action == "HAND_ARM_BALL_CONTACT":
        if entry["targetId"] is not None:
            raise ValueError("handball target must be null")
    else:
        identifier(entry["targetId"])
        if entry["actorId"] == entry["targetId"]:
            raise ValueError("actor and target must differ")
    if entry["factKey"] not in facts:
        raise ValueError("unsupported fact")
    for key in ("startMs", "endMs"):
        timestamp(entry[key])
    if entry["endMs"] <= entry["startMs"]:
        raise ValueError("invalid source interval")
    return tuple(entry[key] for key in JOIN)

# 사실 단위 정답의 분할과 출처와 인물 대응 근거 확인 및 결합 키 반환
def caseKey(case, action="HOLDING_MOTION"):
    actionSpec(action)
    singleActor = action == "HAND_ARM_BALL_CONTACT"
    # 핸드볼은 대상 상자가 없는 필수 필드 목록 사용
    required = (
        (
            "id", "sourceSha256", "matchId", "eventId", "split", "actorId",
            "targetId", "startMs", "endMs", "referenceTimeMs", "actorBox",
            "factKey", "expected", "provenance",
        )
        if singleActor
        else (
            "id", "sourceSha256", "matchId", "eventId", "split", "actorId",
            "targetId", "startMs", "endMs", "referenceTimeMs", "actorBox",
            "targetBox", "factKey", "expected", "provenance",
        )
    )
    # 태클과 핸드볼만 공 상자를 선택 필드로 허용
    optional = ("ballBox",) if action in ("TACKLE_MOTION", "HAND_ARM_BALL_CONTACT") else ()
    caseFields(case, required, optional)
    # 식별자와 분할과 기대 상태 값 확인
    for key in ("id", "matchId"):
        identifier(case[key])
    if case["split"] not in ("DEVELOPMENT", "EVALUATION"):
        raise ValueError("invalid split")
    if case["expected"] not in STATES:
        raise ValueError("invalid state")
    # 개발 검토 출처와 검토자와 근거 해시 확인
    provenance = case["provenance"]
    fields(provenance, ("origin", "reviewer", "evidenceSha256"))
    if provenance["origin"] != "DEVELOPMENT_REVIEW":
        raise ValueError("invalid label origin")
    identifier(provenance["reviewer"])
    digest(provenance["evidenceSha256"])
    # 관측 명제 키 생성과 기준 시각의 구간 포함 확인
    key = proposition(case, action)
    timestamp(case["referenceTimeMs"])
    if not case["startMs"] <= case["referenceTimeMs"] <= case["endMs"]:
        raise ValueError("invalid reference timestamp")
    # 행위자와 대상과 공 상자 좌표 확인
    box(case["actorBox"], strict=True)
    if not singleActor:
        box(case["targetBox"], strict=True)
    if "ballBox" in case and case["ballBox"] is not None:
        box(case["ballBox"], strict=True)
    return key

# 예측 항목의 상태 확인 및 결합 키 반환
def predictionKey(entry, action="HOLDING_MOTION"):
    fields(entry, JOIN + ("predicted",))
    if entry["predicted"] not in STATES:
        raise ValueError("invalid state")
    return proposition(entry, action)

# 정답 자료 계약과 인물 상자 일치 및 분할 누수 확인 후 명제 색인 반환
def answers(data, action="HOLDING_MOTION"):
    # 행동별 정답 스키마 판과 사례 목록 형식 확인
    _, (labelSchema, _, _) = actionSpec(action)
    fields(data, ("schemaVersion", "cases"))
    if data["schemaVersion"] != labelSchema:
        raise ValueError("unsupported schema")
    if not isinstance(data["cases"], list):
        raise ValueError("invalid cases")
    # 중복과 상자 충돌과 분할 누수 확인용 기록 초기화
    ids = set()
    found = {}
    boxes = {}
    partitions = {key: {} for key in ("sourceSha256", "matchId", "eventId")}
    # 핸드볼은 행위자만 나머지는 행위자와 대상의 상자 확인
    roles = (
        (("actorId", "actorBox"),)
        if action == "HAND_ARM_BALL_CONTACT"
        else (("actorId", "actorBox"), ("targetId", "targetBox"))
    )
    for case in data["cases"]:
        # 사례 식별자와 관측 명제의 중복 거부
        key = caseKey(case, action)
        if case["id"] in ids:
            raise ValueError("duplicate case id")
        ids.add(case["id"])
        if key in found:
            raise ValueError("duplicate observation")
        # 같은 영상과 시각의 같은 사람에 서로 다른 상자 거부
        for roleId, roleBox in roles:
            person = (case["sourceSha256"], case["referenceTimeMs"], case[roleId])
            coords = box(case[roleBox], strict=True)
            prior = boxes.setdefault(person, coords)
            if not sameBox(prior, coords):
                raise ValueError("conflicting person box")
        found[key] = case
        # 같은 영상이나 경기나 사건이 두 분할에 걸치면 거부
        for name, seen in partitions.items():
            prior = seen.setdefault(case[name], case["split"])
            if prior != case["split"]:
                raise ValueError(f"split leakage: {name}")
    return found

# 예측 자료 계약과 중복 및 정답 밖 명제 확인 및 상태 색인 반환
def guesses(data, found, action="HOLDING_MOTION"):
    _, (_, predictionSchema, _) = actionSpec(action)
    fields(data, ("schemaVersion", "producer", "predictions"))
    if data["schemaVersion"] != predictionSchema:
        raise ValueError("unsupported schema")
    fields(data["producer"], ("id", "version"))
    for value in data["producer"].values():
        identifier(value)
    if not isinstance(data["predictions"], list):
        raise ValueError("invalid predictions")
    result = {}
    for entry in data["predictions"]:
        key = predictionKey(entry, action)
        if key in result:
            raise ValueError("duplicate prediction")
        if key not in found:
            raise ValueError("unmatched prediction")
        result[key] = entry["predicted"]
    return result

# 키 정렬과 공백 없는 정규 JSON의 해시 반환
def canonical(data):
    text = json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()

# 분모가 없는 비율의 미확인 보존
def ratio(numerator, denominator):
    return numerator / denominator if denominator else None

# 평가 분할의 사실별 미확인과 혼동 행렬 집계
def metrics(pairs):
    # 혼동 행렬과 미확인 집계 초기화
    result = {
        "count": len(pairs), "scorableCount": 0,
        "tp": 0, "fp": 0, "fn": 0, "tn": 0,
        "unknownPredictionCount": 0, "unknownTruthCount": 0,
        "scorableAbstentionCount": 0,
    }
    # 쌍별 미확인 집계와 정답이 미확인인 쌍의 채점 제외
    for truth, prediction in pairs:
        result["unknownPredictionCount"] += int(prediction == "UNKNOWN")
        result["unknownTruthCount"] += int(truth == "UNKNOWN")
        if truth == "UNKNOWN":
            continue
        result["scorableCount"] += 1
        result["scorableAbstentionCount"] += int(prediction == "UNKNOWN")
        # 정답과 예측 조합별 혼동 행렬 누적
        if truth == "CONFIRMED":
            result["tp" if prediction == "CONFIRMED" else "fn"] += 1
        elif prediction == "CONFIRMED":
            result["fp"] += 1
        elif prediction == "REFUTED":
            result["tn"] += 1
    # 정밀도와 재현율과 응답 범위와 보류 비율 계산
    count = result["scorableCount"]
    abstained = result["scorableAbstentionCount"]
    result["precision"] = ratio(result["tp"], result["tp"] + result["fp"])
    result["recall"] = ratio(result["tp"], result["tp"] + result["fn"])
    result["coverage"] = ratio(count - abstained, count)
    result["abstention"] = ratio(abstained, count)
    return result

# 정답과 예측의 분리 결합 수치 반환 및 의미 승인 제외
def evaluation(label, prediction, action="HOLDING_MOTION"):
    facts, (_, _, reportSchema) = actionSpec(action)
    # 정답과 예측 문서 검증 후 평가 분할 사례만 선택
    found = answers(label, action)
    state = guesses(prediction, found, action)
    cases = [case for case in label["cases"] if case["split"] == "EVALUATION"]
    # 사실별 정답과 예측 쌍 수집과 누락 예측 집계
    pairs = {fact: [] for fact in facts}
    missing = 0
    for case in cases:
        key = tuple(case[name] for name in JOIN)
        missing += int(key not in state)
        pairs[case["factKey"]].append((case["expected"], state.get(key, "UNKNOWN")))
    # 채점 가능한 사례가 없으면 측정 불가로 보고
    scorable = sum(case["expected"] != "UNKNOWN" for case in cases)
    return {
        "schemaVersion": reportSchema,
        "method": dict(prediction["producer"]),
        "labelSha256": canonical(label),
        "predictionSha256": canonical(prediction),
        "status": "MEASURED" if scorable else "UNAVAILABLE",
        "semanticValidation": "NOT_APPROVED",
        "reasons": [] if scorable else ["NO_SCORABLE_EVALUATION_LABELS"],
        "counts": {
            "total": len(label["cases"]), "development": len(label["cases"]) - len(cases),
            "evaluation": len(cases), "scorable": scorable, "missingPrediction": missing,
        },
        "facts": {fact: metrics(pairs[fact]) for fact in facts},
    }

# 정답과 예측 파일 읽음 및 승인 없는 보고서 출력
def main():
    parser = argparse.ArgumentParser(description="개발 라벨 기준 사실별 방법 평가")
    parser.add_argument("labels", type=Path)
    parser.add_argument("predictions", type=Path)
    parser.add_argument(
        "--action",
        default="HOLDING_MOTION",
        choices=tuple(ACTION_FACTS),
    )
    args = parser.parse_args()
    try:
        label = json.loads(args.labels.read_text(encoding="utf-8"))
        prediction = json.loads(args.predictions.read_text(encoding="utf-8"))
        result = evaluation(label, prediction, action=args.action)
    except (OSError, ValueError) as error:
        parser.error(str(error))
    print(json.dumps(result, ensure_ascii=False, allow_nan=False))

if __name__ == "__main__":
    main()
