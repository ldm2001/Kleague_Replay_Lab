import hashlib
import importlib.util
import json
import os
import subprocess
import sys
from pathlib import Path
import pytest
from replay_video.validation import (
    FACTS,
    JOIN,
    correspondence,
    evaluation,
    iou,
)

FACT = "observations.pulling"

# 검증 모듈의 구현 존재 확인
def test_module():
    assert importlib.util.find_spec("replay_video.validation") is not None

# 합성 계약 시험용 정답 사례 생성
def sample():
    return {
        "id": "case-1", "sourceSha256": "a" * 64,
        "matchId": "match-1", "eventId": "event-1", "split": "EVALUATION",
        "actorId": "player-1", "targetId": "player-2", "startMs": 0, "endMs": 1000,
        "referenceTimeMs": 500, "actorBox": [10, 20, 60, 120],
        "targetBox": [70, 20, 120, 120], "factKey": FACT, "expected": "CONFIRMED",
        "provenance": {
            "origin": "DEVELOPMENT_REVIEW", "reviewer": "test-only",
            "evidenceSha256": "b" * 64,
        },
    }

# 정답 사례에 결합되는 예측 항목 생성
def predictionItem(case, state):
    return {**{key: case[key] for key in JOIN}, "predicted": state}

# 방법과 무관한 정답 전용 입력 생성
def labels(cases=None):
    return {
        "schemaVersion": "holding-labels-v2",
        "cases": [] if cases is None else cases,
    }


# 단일 방법의 예측 전용 입력 생성
def predictionDoc(entries=None, version="1"):
    return {
        "schemaVersion": "holding-predictions-v1",
        "producer": {"id": "synthetic-test-only", "version": version},
        "predictions": [] if entries is None else entries,
    }


# 검증 실행 함수 연결
def evalResult(label, prediction=None):
    return evaluation(label, predictionDoc() if prediction is None else prediction)


# 빈 평가와 개발 전용 라벨의 사용 불가 확인
@pytest.mark.parametrize("cases", [[], [{**sample(), "split": "DEVELOPMENT"}]])
def test_unavailable(cases):
    result = evalResult(labels(cases))
    assert result["status"] == "UNAVAILABLE"
    assert result["reasons"] == ["NO_SCORABLE_EVALUATION_LABELS"]
    assert result["semanticValidation"] == "NOT_APPROVED"
    assert "approved" not in result


# 미확인 정답과 예측의 독립 집계 확인
def test_metrics():
    # 정답과 예측의 여덟 가지 조합
    pairs = [
        ("CONFIRMED", "CONFIRMED"), ("REFUTED", "CONFIRMED"),
        ("CONFIRMED", "REFUTED"), ("REFUTED", "REFUTED"),
        ("CONFIRMED", "UNKNOWN"), ("REFUTED", "UNKNOWN"),
        ("UNKNOWN", "CONFIRMED"), ("UNKNOWN", "UNKNOWN"),
    ]
    # 조합마다 시각이 다른 사례와 예측 항목 구성
    cases = [
        {
            **sample(),
            "id": str(i),
            "startMs": i * 1000,
            "endMs": (i + 1) * 1000,
            "referenceTimeMs": i * 1000 + 500,
            "expected": truth,
        }
        for i, (truth, _) in enumerate(pairs)
    ]
    entries = [predictionItem(case, pair[1]) for case, pair in zip(cases, pairs)]
    # 평가 실행 후 혼동 행렬과 미확인 집계 확인
    result = evalResult(labels(cases), predictionDoc(entries))
    stat = result["facts"][FACT]
    assert result["status"] == "MEASURED"
    assert [stat[k] for k in ("tp", "fp", "fn", "tn")] == [1, 1, 2, 1]
    assert stat["unknownPredictionCount"] == 3
    assert stat["unknownTruthCount"] == 2
    # 정밀도와 재현율과 응답 범위와 보류 비율 확인
    assert stat["precision"] == 0.5
    assert stat["recall"] == 1 / 3
    assert stat["coverage"] == 4 / 6
    assert stat["abstention"] == 2 / 6
    # 사례 집계와 표본이 없는 사실의 정밀도 없음 확인
    assert result["counts"] == {"total": 8, "development": 0, "evaluation": 8,
                               "scorable": 6, "missingPrediction": 0}
    assert result["facts"]["observations.directionObserved"]["precision"] is None


# 같은 정답에 두 방법을 결합한 보고서의 정답 해시 동일 확인
def test_label_hash():
    label = labels([sample()])
    first = evalResult(label, predictionDoc([predictionItem(sample(), "CONFIRMED")], version="1"))
    second = evalResult(label, predictionDoc([predictionItem(sample(), "REFUTED")], version="2"))
    assert first["labelSha256"] == second["labelSha256"]
    assert first["predictionSha256"] != second["predictionSha256"]
    assert first["method"] != second["method"]
    assert first["facts"][FACT]["tp"] == 1
    assert second["facts"][FACT]["fn"] == 1


# 정답 해시와 예측 해시의 분리 계산 및 결합 해시 폐지 확인
def test_hash_scope():
    label = labels([sample()])
    prediction = predictionDoc([predictionItem(sample(), "CONFIRMED")])
    result = evalResult(label, prediction)
    for key, data in (("labelSha256", label), ("predictionSha256", prediction)):
        canonical = json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
        assert result[key] == hashlib.sha256(canonical.encode()).hexdigest()
    assert result["schemaVersion"] == "holding-validation-report-v2"
    assert result["method"] == prediction["producer"]
    assert "datasetSha256" not in result


# 개발 분할 예측의 허용과 사실 지표 제외 확인
def test_scope():
    development = {**sample(), "id": "dev", "split": "DEVELOPMENT",
                   "sourceSha256": "c" * 64, "matchId": "other", "eventId": "other"}
    entries = [predictionItem(sample(), "CONFIRMED"), predictionItem(development, "REFUTED")]
    result = evalResult(labels([sample(), development]), predictionDoc(entries))
    assert result["counts"]["development"] == 1
    assert result["counts"]["missingPrediction"] == 0
    assert result["facts"][FACT]["count"] == 1
    assert result["facts"][FACT]["tp"] == 1


# 예측 없는 정답의 기권 집계와 보존 확인
def test_absent_prediction():
    later = {
        **sample(),
        "id": "later",
        "startMs": 1000,
        "endMs": 2000,
        "referenceTimeMs": 1500,
    }
    result = evalResult(labels([sample(), later]), predictionDoc([predictionItem(sample(), "CONFIRMED")]))
    stat = result["facts"][FACT]
    assert result["counts"]["missingPrediction"] == 1
    assert result["counts"]["scorable"] == 2
    assert stat["scorableCount"] == 2
    assert [stat["tp"], stat["fn"]] == [1, 1]
    assert stat["unknownPredictionCount"] == 1
    assert stat["coverage"] == 0.5


# 정답에 없는 예측의 거부 확인
def test_extra_prediction():
    outside = predictionItem({**sample(), "startMs": 5000, "endMs": 6000}, "CONFIRMED")
    mismatched = [
        (labels([sample()]), [outside]),
        (labels(), [predictionItem(sample(), "UNKNOWN")]),
    ]
    for label, entries in mismatched:
        with pytest.raises(ValueError, match="unmatched prediction"):
            evalResult(label, predictionDoc(entries))


# 동일 명제의 반복 예측 거부 확인
def test_duplicate_prediction():
    entry = predictionItem(sample(), "CONFIRMED")
    with pytest.raises(ValueError, match="duplicate prediction"):
        evalResult(labels([sample()]), predictionDoc([entry, {**entry, "predicted": "REFUTED"}]))


# 잘못된 사실과 출처 및 시간의 정답 거부 확인
@pytest.mark.parametrize("key,value", [
    ("id", ""), ("sourceSha256", "bad"), ("factKey", "force"),
    ("factKey", "pulling"), ("factKey", "direction"), ("factKey", "actionType"),
    ("factKey", "context.ballInPlay"), ("factKey", "observations.actionType"),
    ("startMs", -1), ("startMs", True), ("endMs", float("nan")),
    ("endMs", 0), ("expected", False), ("expected", "HYPOTHESIS"),
    ("actorId", "player-2"), ("targetId", ""), ("split", "TEST"),
    ("provenance", {}), ("matchId", []), ("eventId", ""),
])
def test_invalid_case(key, value):
    case = sample()
    case[key] = value
    with pytest.raises(ValueError):
        evalResult(labels([case]))


# 잘못된 상태와 결합 키의 예측 거부 확인
@pytest.mark.parametrize("key,value", [
    ("predicted", "HYPOTHESIS"), ("predicted", False), ("predicted", None),
    ("sourceSha256", "bad"), ("factKey", "pulling"), ("eventId", ""),
    ("actorId", "player-2"), ("startMs", True), ("startMs", 0.0), ("endMs", 0),
])
def test_invalid_prediction(key, value):
    entry = predictionItem(sample(), "CONFIRMED")
    entry[key] = value
    with pytest.raises(ValueError):
        evalResult(labels([sample()]), predictionDoc([entry]))


# 누락 필드와 중복 사례 및 두 판본 교차의 거부 확인
def test_invalid_document():
    # 형식과 스키마 판과 중복이 잘못된 정답 문서 거부
    for label in [None, {}, {**labels(), "cases": {}},
                  {**labels(), "schemaVersion": "holding-labels-v1"},
                  {**labels(), "schemaVersion": "holding-validation-v1"},
                  {**labels(), "producer": {"id": "x", "version": "1"}},
                  predictionDoc(), labels([sample(), sample()])]:
        with pytest.raises(ValueError):
            evalResult(label)
    # 형식과 스키마 판과 생산자가 잘못된 예측 문서 거부
    for prediction in [None, {}, {**predictionDoc(), "predictions": {}},
                       {**predictionDoc(), "schemaVersion": "holding-labels-v1"},
                       {**predictionDoc(), "schemaVersion": "holding-labels-v2"},
                       {**predictionDoc(), "producer": {"id": "x", "version": ""}},
                       {"schemaVersion": "holding-predictions-v1", "predictions": []},
                       labels([sample()])]:
        with pytest.raises(ValueError):
            evaluation(labels([sample()]), prediction)
    # 정답 사례의 필수 필드가 하나라도 빠지면 거부
    for key in sample():
        case = sample()
        del case[key]
        with pytest.raises(ValueError):
            evalResult(labels([case]))
    # 예측 항목의 필수 필드가 하나라도 빠지면 거부
    for key in predictionItem(sample(), "CONFIRMED"):
        entry = predictionItem(sample(), "CONFIRMED")
        del entry[key]
        with pytest.raises(ValueError):
            evalResult(labels([sample()]), predictionDoc([entry]))


# 원본과 경기와 사건별 독립 분할 누수 거부 확인
@pytest.mark.parametrize("key", ["sourceSha256", "matchId", "eventId"])
def test_leakage(key):
    other = {**sample(), "id": "other", "sourceSha256": "c" * 64,
             "matchId": "different", "eventId": "different", "split": "DEVELOPMENT"}
    other[key] = sample()[key]
    with pytest.raises(ValueError, match="split leakage"):
        evalResult(labels([sample(), other]))


# 미확인 정답만 있는 평가의 사용 불가 확인
def test_unknown_truth():
    case = {**sample(), "expected": "UNKNOWN"}
    result = evalResult(labels([case]), predictionDoc([predictionItem(case, "CONFIRMED")]))
    assert result["status"] == "UNAVAILABLE"
    assert result["facts"][FACT]["fp"] == 0
    assert result["facts"][FACT]["coverage"] is None


# 다른 사례 ID로 반복된 동일 명제의 거부 확인
def test_duplicate_observation():
    with pytest.raises(ValueError, match="duplicate observation"):
        evalResult(labels([sample(), {**sample(), "id": "renamed"}]))


# 다른 원본 구간의 독립 명제 집계 확인
def test_distinct_observation():
    later = {
        **sample(),
        "id": "later",
        "startMs": 1000,
        "endMs": 2000,
        "referenceTimeMs": 1500,
    }
    entries = [predictionItem(sample(), "CONFIRMED"), predictionItem(later, "CONFIRMED")]
    assert evalResult(labels([sample(), later]), predictionDoc(entries))["facts"][FACT]["tp"] == 2


# 두 입력 스키마의 공통 경계와 사실 어휘 계약 확인
@pytest.mark.parametrize("name", ["holding-labels", "holding-predictions"])
def test_schema_boundaries(name):
    path = Path(__file__).resolve().parents[3] / f"datasets/labeled-cases/{name}.schema.json"
    schema = json.loads(path.read_text())
    assert schema["$defs"]["hash"]["minLength"] == 64
    assert schema["$defs"]["hash"]["maxLength"] == 64
    assert schema["$defs"]["identifier"]["not"] == {"pattern": r"\s$"}
    assert schema["$defs"]["fact"]["enum"] == list(FACTS)


# JSON 스키마가 막지 못하는 개행과 실수 토큰의 실행 거부 확인
@pytest.mark.parametrize("key,value", [
    ("sourceSha256", "a" * 64 + "\n"), ("id", "name\n"), ("startMs", 0.0),
])
def test_boundary_runtime(key, value):
    with pytest.raises(ValueError):
        evalResult(labels([{**sample(), key: value}]))


# 보고서 사실 키가 승인 어휘 전체 키와 같음을 확인
def test_fact_keys():
    result = evalResult(labels([sample()]))
    assert list(result["facts"]) == list(FACTS)
    assert all(key.startswith("observations.") for key in FACTS)
    assert FACT in FACTS
    assert len(set(FACTS)) == len(FACTS)
    assert set(JOIN) < set(sample())


# 명령행 JSON 출력과 두 입력 보존 확인
def test_cli(tmp_path):
    raw = {
        "labels.json": json.dumps(labels([sample()])),
        "guesses.json": json.dumps(predictionDoc([predictionItem(sample(), "CONFIRMED")])),
    }
    for name, text in raw.items():
        (tmp_path / name).write_text(text)
    environment = dict(os.environ)
    environment["PYTHONPATH"] = str(Path(__file__).resolve().parents[1] / "src")
    result = subprocess.run(
        [sys.executable, "-m", "replay_video.validation",
         str(tmp_path / "labels.json"), str(tmp_path / "guesses.json")],
        capture_output=True, text=True, check=False, env=environment,
    )
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["semanticValidation"] == "NOT_APPROVED"
    for name, text in raw.items():
        assert (tmp_path / name).read_text() == text

# 정답 v2 스키마의 인물 대응 필드와 예측 스키마 유지 확인
def test_label_schema_v2():
    root = Path(__file__).resolve().parents[3] / "datasets/labeled-cases"
    labelSchema = json.loads((root / "holding-labels.schema.json").read_text())
    predictionSchema = json.loads((root / "holding-predictions.schema.json").read_text())
    assert labelSchema["properties"]["schemaVersion"] == {"const": "holding-labels-v2"}
    assert labelSchema["$defs"]["box"] == {
        "type": "array",
        "minItems": 4,
        "maxItems": 4,
        "items": {"type": "number", "minimum": 0},
    }
    caseDef = labelSchema["$defs"]["case"]
    for key in ("referenceTimeMs", "actorBox", "targetBox"):
        assert key in caseDef["required"]
        assert key in caseDef["properties"]
    assert predictionSchema["properties"]["schemaVersion"] == {"const": "holding-predictions-v1"}
    predictionDef = predictionSchema["$defs"]["prediction"]
    for key in ("referenceTimeMs", "actorBox", "targetBox"):
        assert key not in predictionDef["required"]
        assert key not in predictionDef["properties"]

# 구 판본 정답과 대응 근거 누락 사례의 거부 확인
def test_legacy_schema():
    legacyCase = sample()
    for key in ("referenceTimeMs", "actorBox", "targetBox"):
        del legacyCase[key]
    for doc in (
        {"schemaVersion": "holding-labels-v1", "cases": []},
        {"schemaVersion": "holding-labels-v1", "cases": [legacyCase]},
        {"schemaVersion": "holding-labels-v1", "cases": [sample()]},
    ):
        with pytest.raises(ValueError, match="unsupported schema"):
            evalResult(doc)
    for key in ("referenceTimeMs", "actorBox", "targetBox"):
        incomplete = sample()
        del incomplete[key]
        with pytest.raises(ValueError, match="invalid object fields"):
            evalResult(labels([incomplete]))

# 기준 시각 구간 경계 허용과 구간 밖 및 비정수 값 거부 확인
def test_reference_time():
    for point in (0, 500, 1000):
        case = {**sample(), "referenceTimeMs": point}
        result = evalResult(labels([case]), predictionDoc([predictionItem(case, "CONFIRMED")]))
        assert result["facts"][FACT]["tp"] == 1
        assert result["semanticValidation"] == "NOT_APPROVED"
    for bad in (-1, 1001, True, False, 500.0, float("nan"), "500", None, 2 ** 53):
        with pytest.raises(ValueError):
            evalResult(labels([{**sample(), "referenceTimeMs": bad}]))
    shifted = {**sample(), "startMs": 100, "endMs": 200, "referenceTimeMs": 99}
    with pytest.raises(ValueError, match="invalid reference timestamp"):
        evalResult(labels([shifted]))

# 행위자와 대상 상자의 실수 좌표 허용과 잘못된 형식 거부 확인
@pytest.mark.parametrize("field", ["actorBox", "targetBox"])
@pytest.mark.parametrize("bad", [
    [], [0, 0, 10], [0, 0, 10, 10, 10], (10, 20, 60, 120),
    [-1, 0, 10, 10], [0, -0.5, 10, 10],
    [10, 0, 10, 10], [10, 0, 5, 10],
    [0, 10, 10, 10], [0, 10, 10, 5],
    [True, 0, 10, 10], [0, False, 10, 10],
    [float("nan"), 0, 10, 10], [0, 0, float("inf"), 10],
    ["0", 0, 10, 10], [None, 0, 10, 10],
    {"x1": 0, "y1": 0, "x2": 10, "y2": 10},
])
def test_box_values(field, bad):
    valid = {**sample(), "actorBox": [0.0, 0.5, 10.25, 20.5], "targetBox": [5.5, 1.0, 15.0, 22.0]}
    assert evalResult(labels([valid]))["counts"]["evaluation"] == 1
    with pytest.raises(ValueError, match="invalid box"):
        evalResult(labels([{**sample(), field: bad}]))

# 같은 인물의 동일 상자와 교차 역할 일치 및 서로 다른 시각 허용 확인
def test_person_box_consistency():
    first = sample()
    # 허용 오차 안의 미세한 상자 차이
    second = {
        **sample(),
        "id": "case-2",
        "factKey": "observations.gripMaintained",
        "actorBox": [10 + 5e-7, 20.0, 60.0, 120.0],
    }
    # 역할만 바뀌고 사람별 상자는 같은 사례
    swapped = {
        **sample(),
        "id": "case-3",
        "actorId": "player-2",
        "targetId": "player-1",
        "actorBox": [70, 20, 120, 120],
        "targetBox": [10, 20, 60, 120],
    }
    # 다른 시각의 다른 상자
    later = {
        **sample(),
        "id": "case-4",
        "startMs": 1000,
        "endMs": 2000,
        "referenceTimeMs": 1500,
        "actorBox": [100, 20, 150, 120],
    }
    # 다른 영상의 다른 상자
    otherSource = {
        **sample(),
        "id": "case-5",
        "sourceSha256": "c" * 64,
        "matchId": "match-2",
        "eventId": "event-2",
        "actorBox": [200, 20, 250, 120],
    }
    # 다른 사람이 같은 상자를 쓰는 사례
    overlap = {
        **sample(),
        "id": "case-6",
        "factKey": "observations.bodyOrEquipmentContact",
        "targetId": "player-3",
        "targetBox": [10, 20, 60, 120],
    }
    # 여섯 사례 모두 충돌 없이 평가 대상으로 수용 확인
    result = evalResult(labels([first, second, swapped, later, otherSource, overlap]))
    assert result["counts"]["evaluation"] == 6
    assert result["semanticValidation"] == "NOT_APPROVED"

# 같은 원본 기준 시각 인물 ID의 서로 다른 상자 거부 확인
def test_person_box_conflict():
    base = sample()
    # 같은 시각 같은 사람의 상자가 달라지는 네 가지 사례
    conflicts = [
        # 같은 행위자의 다른 상자
        {
            **base,
            "id": "same-actor",
            "factKey": "observations.gripMaintained",
            "actorBox": [15, 20, 65, 120],
        },
        # 같은 대상의 다른 상자
        {
            **base,
            "id": "same-target",
            "factKey": "observations.gripMaintained",
            "targetBox": [75, 20, 125, 120],
        },
        # 역할이 바뀐 같은 사람의 다른 상자
        {
            **base,
            "id": "cross-role",
            "actorId": "player-2",
            "targetId": "player-1",
            "actorBox": [70, 20, 120, 120],
            "targetBox": [12, 20, 62, 120],
        },
        # 허용 오차를 넘는 미세한 차이
        {
            **base,
            "id": "over-epsilon",
            "factKey": "observations.gripMaintained",
            "actorBox": [10 + 1e-5, 20, 60, 120],
        },
    ]
    # 기준 사례와 함께 넣으면 상자 충돌로 거부
    for conflict in conflicts:
        with pytest.raises(ValueError, match="conflicting person box"):
            evalResult(labels([base, conflict]))

# 검증 상자 쌍의 교집합 대비 합집합 비율 계산 확인
def test_iou():
    assert iou([10, 20, 60, 120], [10, 20, 60, 120]) == pytest.approx(1.0)
    assert iou([0, 0, 10, 10], [20, 20, 30, 30]) == pytest.approx(0.0)
    assert iou([0, 0, 10, 10], [10, 0, 20, 10]) == pytest.approx(0.0)
    assert iou([0, 0, 10, 10], [5, 0, 15, 10]) == pytest.approx(1 / 3)
    assert iou((0, 0, 10, 10), (0, 0, 10, 4)) == pytest.approx(0.4)

# 잘못된 상자의 IoU 계산 거부 확인
@pytest.mark.parametrize("bad", [
    [0, 0, 0, 10], [-1, 0, 10, 10], [True, 0, 10, 10], [0, 0, float("nan"), 10], [0, 0, 10],
])
def test_iou_invalid(bad):
    with pytest.raises(ValueError, match="invalid box"):
        iou(bad, [0, 0, 10, 10])

# 기준 시각 인식 추적의 유일 대응과 일치 결합 확인
def test_correspondence_pair():
    case = sample()
    # 행위자와 대상에 정확히 겹치는 추적과 무관한 추적 구성
    tracks = {
        "track-1": [10, 20, 60, 120],
        "track-2": [70, 20, 120, 120],
        "track-3": [200, 200, 250, 300],
    }
    # 고정 추적 없이 두 사람 모두 대응 확인
    plain = correspondence(case, tracks)
    assert plain == {
        "status": "MATCHED",
        "actorTrack": "track-1",
        "targetTrack": "track-2",
        "actorIou": pytest.approx(1.0),
        "targetIou": pytest.approx(1.0),
    }
    # 고정 추적 쌍이 일치할 때 대응 확인
    checked = correspondence(case, tracks, bound=("track-1", "track-2"))
    assert checked["status"] == "MATCHED"
    # 겹침이 문턱과 같은 경계값에서 대응 확인
    edgeCase = {**case, "actorBox": [0, 0, 10, 10], "targetBox": [50, 0, 60, 10]}
    edgeTracks = {"t1": (0, 0, 10, 4), "t2": (50, 0, 60, 4)}
    edge = correspondence(edgeCase, edgeTracks, threshold=0.4, bound=("t1", "t2"))
    assert edge["status"] == "MATCHED"
    assert edge["actorIou"] == pytest.approx(0.4)
    assert edge["targetIou"] == pytest.approx(0.4)

# 추적 부재와 임계값 미달과 동률 및 동일 추적 충돌의 기권 보존 확인
def test_correspondence_abstention():
    case = sample()
    # 추적이 하나도 없으면 보류
    empty = correspondence(case, {})
    assert empty == {
        "status": "ABSTAIN",
        "actorTrack": None,
        "targetTrack": None,
        "actorIou": None,
        "targetIou": None,
    }
    # 대상 상자와 겹치는 추적이 없으면 보류
    missingTarget = correspondence(
        case,
        {"track-1": [10, 20, 60, 120], "track-2": [300, 300, 350, 400]},
        bound=("track-1", "track-2"),
    )
    assert missingTarget["status"] == "ABSTAIN"
    assert missingTarget["actorTrack"] == "track-1"
    assert missingTarget["targetTrack"] is None
    assert missingTarget["targetIou"] == pytest.approx(0.0)
    # 겹침이 문턱보다 낮으면 보류
    belowThreshold = correspondence(
        {**case, "actorBox": [0, 0, 10, 10], "targetBox": [50, 0, 60, 10]},
        {"t1": [6, 0, 16, 10], "t2": [50, 0, 60, 10]},
    )
    assert belowThreshold["status"] == "ABSTAIN"
    assert belowThreshold["actorTrack"] is None
    assert belowThreshold["actorIou"] == pytest.approx(0.25)
    # 두 사람이 같은 추적에 대응되면 보류
    collision = correspondence(
        {**case, "actorBox": [0, 0, 10, 10], "targetBox": [1, 0, 11, 10]},
        {"t1": [0, 0, 10, 10]},
    )
    assert collision["status"] == "ABSTAIN"
    assert collision["actorTrack"] == "t1"
    assert collision["targetTrack"] == "t1"
    # 같은 겹침의 추적이 둘이면 행위자 대응 보류
    tie = correspondence(
        case,
        {
            "t1": [10, 20, 60, 120],
            "t2": [10, 20, 60, 120],
            "t3": [70, 20, 120, 120],
        },
    )
    assert tie["status"] == "ABSTAIN"
    assert tie["actorTrack"] is None
    assert tie["targetTrack"] == "t3"

# 대응 결정 뒤 잘못 묶인 추적 쌍의 입력 거부 확인
def test_correspondence_mismatch():
    case = sample()
    tracks = {"track-1": [10, 20, 60, 120], "track-2": [70, 20, 120, 120]}
    for wrong in (("track-2", "track-1"), ("track-1", "track-9"), ("track-9", "track-2")):
        with pytest.raises(ValueError, match="person correspondence mismatch"):
            correspondence(case, tracks, bound=wrong)

# 상자 대응 함수의 잘못된 입력과 임계값 및 결합 인자 거부 확인
def test_correspondence_errors():
    case = sample()
    tracks = {"track-1": [10, 20, 60, 120], "track-2": [70, 20, 120, 120]}
    with pytest.raises(ValueError, match="invalid case"):
        correspondence({}, tracks)
    with pytest.raises(ValueError, match="invalid tracks"):
        correspondence(case, [])
    with pytest.raises(ValueError, match="invalid box"):
        correspondence(case, {"track-1": [0, 0, 0, 10]})
    with pytest.raises(ValueError, match="invalid identifier"):
        correspondence(case, {"": [10, 20, 60, 120]})
    for badThreshold in (0, -0.1, 1.1, True, float("nan"), "0.4"):
        with pytest.raises(ValueError, match="invalid threshold"):
            correspondence(case, tracks, threshold=badThreshold)
    for badBound in (("track-1",), ("track-1", "track-1"), ("", "track-2"), "track-1"):
        with pytest.raises(ValueError):
            correspondence(case, tracks, bound=badBound)
