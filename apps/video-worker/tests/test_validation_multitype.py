import json
import os
import subprocess
import sys
from pathlib import Path
import pytest
from replay_video.validation import (
    ACTION_FACTS,
    ACTION_SCHEMAS,
    FACTS,
    JOIN,
    correspondence,
    evaluation,
)

# 유형별 기본 정답 사례 생성
def caseDoc(action, factKey=None, split="EVALUATION", ballBox=None, includeBall=False):
    facts = ACTION_FACTS[action]
    # 행동별 첫 사실을 기본으로 한 정답 사례 구성
    base = {
        "id": "case-1",
        "sourceSha256": "a" * 64,
        "matchId": "match-1",
        "eventId": "event-1",
        "split": split,
        "actorId": "player-1",
        "targetId": None if action == "HAND_ARM_BALL_CONTACT" else "player-2",
        "startMs": 0,
        "endMs": 1000,
        "referenceTimeMs": 500,
        "actorBox": [10, 20, 60, 120],
        "factKey": facts[0] if factKey is None else factKey,
        "expected": "CONFIRMED",
        "provenance": {
            "origin": "DEVELOPMENT_REVIEW",
            "reviewer": "test-only",
            "evidenceSha256": "b" * 64,
        },
    }
    # 핸드볼이 아니면 대상 상자 추가
    if action != "HAND_ARM_BALL_CONTACT":
        base["targetBox"] = [70, 20, 120, 120]
    # 공 상자는 요청 시에만 값 그대로 포함
    if includeBall:
        base["ballBox"] = ballBox
    return base

# 정답 사례 결합 예측 항목 생성
def predItem(case, state="CONFIRMED"):
    return {**{key: case[key] for key in JOIN}, "predicted": state}

# 유형별 정답 문서 생성
def labelDoc(action, cases):
    return {"schemaVersion": ACTION_SCHEMAS[action][0], "cases": cases}

# 유형별 예측 문서 생성
def predDoc(action, entries):
    return {
        "schemaVersion": ACTION_SCHEMAS[action][1],
        "producer": {"id": "synthetic-test-only", "version": "1"},
        "predictions": entries,
    }

# 기본 상수 호환성과 네 유형 사실 및 스키마 정의 확인
def test_action_tables():
    assert FACTS == ACTION_FACTS["HOLDING_MOTION"]
    assert set(ACTION_FACTS) == {
        "HOLDING_MOTION",
        "PUSHING_MOTION",
        "TACKLE_MOTION",
        "HAND_ARM_BALL_CONTACT",
    }
    assert set(ACTION_SCHEMAS) == set(ACTION_FACTS)
    assert len(ACTION_FACTS["PUSHING_MOTION"]) == 4
    assert len(ACTION_FACTS["TACKLE_MOTION"]) == 7
    assert len(ACTION_FACTS["HAND_ARM_BALL_CONTACT"]) == 7

# 밀기 유형 검증과 ballBox 거부 확인
def test_pushing_validation():
    fact = "observations.extensionTowardOpponent"
    case = caseDoc("PUSHING_MOTION", factKey=fact)
    result = evaluation(
        labelDoc("PUSHING_MOTION", [case]),
        predDoc("PUSHING_MOTION", [predItem(case, "CONFIRMED")]),
        action="PUSHING_MOTION",
    )
    assert result["schemaVersion"] == "pushing-validation-report-v2"
    assert result["status"] == "MEASURED"
    assert result["semanticValidation"] == "NOT_APPROVED"
    assert list(result["facts"]) == list(ACTION_FACTS["PUSHING_MOTION"])
    assert result["facts"][fact]["tp"] == 1
    with pytest.raises(ValueError, match="invalid object fields"):
        evaluation(
            labelDoc("PUSHING_MOTION", [{**case, "ballBox": [1, 1, 5, 5]}]),
            predDoc("PUSHING_MOTION", []),
            action="PUSHING_MOTION",
        )

# 태클 유형 검증과 선택 공 상자 허용 및 잘못된 공 상자 거부 확인
def test_tackle_validation():
    fact = "observations.ballContactBeforeOpponent"
    # 공 상자 없음과 빈 값과 좌표 있음의 세 사례 구성
    withoutBall = caseDoc("TACKLE_MOTION", factKey=fact)
    nullBall = {
        **caseDoc("TACKLE_MOTION", factKey="observations.legExtended", ballBox=None, includeBall=True),
        "id": "case-2",
    }
    withBall = {
        **caseDoc(
            "TACKLE_MOTION",
            factKey="observations.ballContact",
            ballBox=[30, 80, 45, 95],
            includeBall=True,
        ),
        "id": "case-3",
    }
    # 모든 사례를 확인으로 예측해 평가 실행
    cases = [withoutBall, nullBall, withBall]
    preds = [predItem(c, "CONFIRMED") for c in cases]
    result = evaluation(
        labelDoc("TACKLE_MOTION", cases),
        predDoc("TACKLE_MOTION", preds),
        action="TACKLE_MOTION",
    )
    # 태클 보고서 스키마와 사실별 집계 확인
    assert result["schemaVersion"] == "tackle-validation-report-v2"
    assert result["status"] == "MEASURED"
    assert list(result["facts"]) == list(ACTION_FACTS["TACKLE_MOTION"])
    assert result["facts"][fact]["tp"] == 1
    assert result["facts"]["observations.legExtended"]["tp"] == 1
    assert result["facts"]["observations.ballContact"]["tp"] == 1
    # 뒤집힌 좌표와 음수와 잘못된 형식의 공 상자 거부
    for badBall in ([10, 10, 5, 20], [-1, 0, 10, 10], "bad", True):
        badCase = caseDoc("TACKLE_MOTION", ballBox=badBall, includeBall=True)
        with pytest.raises(ValueError, match="invalid box"):
            evaluation(
                labelDoc("TACKLE_MOTION", [badCase]),
                predDoc("TACKLE_MOTION", []),
                action="TACKLE_MOTION",
            )

# 핸드볼 단일 행위자 검증과 targetId null 및 targetBox 금지 확인
def test_handball_validation():
    # 공 상자 없음과 공 상자 있음과 공 상자 빈 값의 세 사례 구성
    first = caseDoc("HAND_ARM_BALL_CONTACT", factKey="observations.ballHandArmContact")
    second = {
        **caseDoc(
            "HAND_ARM_BALL_CONTACT",
            factKey="observations.armMovesTowardBall",
            ballBox=[25, 40, 40, 55],
            includeBall=True,
        ),
        "id": "case-2",
    }
    third = {
        **caseDoc(
            "HAND_ARM_BALL_CONTACT",
            factKey="observations.directGoalByActor",
            ballBox=None,
            includeBall=True,
        ),
        "id": "case-3",
        "expected": "REFUTED",
    }
    # 세 사실의 정답과 일치하는 예측으로 평가 실행
    cases = [first, second, third]
    preds = [predItem(first, "CONFIRMED"), predItem(second, "CONFIRMED"), predItem(third, "REFUTED")]
    result = evaluation(
        labelDoc("HAND_ARM_BALL_CONTACT", cases),
        predDoc("HAND_ARM_BALL_CONTACT", preds),
        action="HAND_ARM_BALL_CONTACT",
    )
    # 핸드볼 보고서 스키마와 사실별 집계 확인
    assert result["schemaVersion"] == "handball-validation-report-v2"
    assert result["status"] == "MEASURED"
    assert list(result["facts"]) == list(ACTION_FACTS["HAND_ARM_BALL_CONTACT"])
    assert result["facts"]["observations.ballHandArmContact"]["tp"] == 1
    assert result["facts"]["observations.armMovesTowardBall"]["tp"] == 1
    assert result["facts"]["observations.directGoalByActor"]["tn"] == 1
    # 대상 선수 지정과 대상 상자 포함 사례 거부
    with pytest.raises(ValueError, match="handball target must be null"):
        evaluation(
            labelDoc("HAND_ARM_BALL_CONTACT", [{**first, "targetId": "player-2"}]),
            predDoc("HAND_ARM_BALL_CONTACT", []),
            action="HAND_ARM_BALL_CONTACT",
        )
    with pytest.raises(ValueError, match="invalid object fields"):
        evaluation(
            labelDoc("HAND_ARM_BALL_CONTACT", [{**first, "targetBox": [70, 20, 120, 120]}]),
            predDoc("HAND_ARM_BALL_CONTACT", []),
            action="HAND_ARM_BALL_CONTACT",
        )
    # 같은 시각 같은 행위자의 다른 상자 거부
    conflict = {
        **second,
        "actorBox": [20, 20, 70, 120],
    }
    with pytest.raises(ValueError, match="conflicting person box"):
        evaluation(
            labelDoc("HAND_ARM_BALL_CONTACT", [first, conflict]),
            predDoc("HAND_ARM_BALL_CONTACT", []),
            action="HAND_ARM_BALL_CONTACT",
        )

# 핸드볼 단일 행위자 상자 추적 대응과 기권 및 결합 불일치 확인
def test_handball_correspondence():
    case = caseDoc("HAND_ARM_BALL_CONTACT")
    tracks = {
        "track-1": [10, 20, 60, 120],
        "track-2": [200, 200, 250, 300],
    }
    # 행위자 한 명만 대응하고 대상 값은 비움 확인
    matched = correspondence(case, tracks, action="HAND_ARM_BALL_CONTACT")
    assert matched == {
        "status": "MATCHED",
        "actorTrack": "track-1",
        "targetTrack": None,
        "actorIou": pytest.approx(1.0),
        "targetIou": None,
    }
    # 고정 추적 문자열이 일치할 때 대응 확인
    checked = correspondence(case, tracks, bound="track-1", action="HAND_ARM_BALL_CONTACT")
    assert checked["status"] == "MATCHED"
    # 추적이 없으면 보류
    abstained = correspondence(case, {}, action="HAND_ARM_BALL_CONTACT")
    assert abstained == {
        "status": "ABSTAIN",
        "actorTrack": None,
        "targetTrack": None,
        "actorIou": None,
        "targetIou": None,
    }
    # 고정 추적 불일치와 쌍 형식과 대상 상자 포함 사례 거부
    with pytest.raises(ValueError, match="person correspondence mismatch"):
        correspondence(case, tracks, bound="track-2", action="HAND_ARM_BALL_CONTACT")
    with pytest.raises(ValueError, match="invalid bound tracks"):
        correspondence(case, tracks, bound=("track-1", "track-2"), action="HAND_ARM_BALL_CONTACT")
    with pytest.raises(ValueError, match="invalid case"):
        correspondence(
            {**case, "targetBox": [70, 20, 120, 120]},
            tracks,
            action="HAND_ARM_BALL_CONTACT",
        )

# 미지원 행위 유형과 스키마 교차 오류 거부 확인
def test_schema_rejection():
    case = caseDoc("TACKLE_MOTION")
    with pytest.raises(ValueError, match="unsupported action"):
        evaluation(labelDoc("TACKLE_MOTION", [case]), predDoc("TACKLE_MOTION", []), action="UNKNOWN")
    with pytest.raises(ValueError, match="unsupported schema"):
        evaluation(
            labelDoc("TACKLE_MOTION", [case]),
            predDoc("PUSHING_MOTION", []),
            action="TACKLE_MOTION",
        )

# 다유형 JSON 스키마의 버전과 사실 어휘 및 특수 필드 계약 확인
@pytest.mark.parametrize(
    "action,slug",
    [
        ("PUSHING_MOTION", "pushing"),
        ("TACKLE_MOTION", "tackle"),
        ("HAND_ARM_BALL_CONTACT", "handball"),
    ],
)
def test_multitype_schema_files(action, slug):
    root = Path(__file__).resolve().parents[3] / "datasets/labeled-cases"
    labelSchema = json.loads((root / f"{slug}-labels.schema.json").read_text())
    predSchema = json.loads((root / f"{slug}-predictions.schema.json").read_text())
    assert labelSchema["properties"]["schemaVersion"] == {"const": ACTION_SCHEMAS[action][0]}
    assert predSchema["properties"]["schemaVersion"] == {"const": ACTION_SCHEMAS[action][1]}
    assert labelSchema["$defs"]["fact"]["enum"] == list(ACTION_FACTS[action])
    assert predSchema["$defs"]["fact"]["enum"] == list(ACTION_FACTS[action])
    caseProps = labelSchema["$defs"]["case"]["properties"]
    if action == "TACKLE_MOTION":
        assert "ballBox" in caseProps
        assert "ballBox" not in labelSchema["$defs"]["case"]["required"]
        assert "targetBox" in caseProps
    if action == "HAND_ARM_BALL_CONTACT":
        assert caseProps["targetId"] == {"type": "null"}
        assert predSchema["$defs"]["prediction"]["properties"]["targetId"] == {"type": "null"}
        assert "targetBox" not in caseProps
        assert "targetBox" not in labelSchema["$defs"]["case"]["required"]
        assert "ballBox" in caseProps
        assert "ballBox" not in labelSchema["$defs"]["case"]["required"]

# CLI --action 인자의 다유형 검증 실행 확인
@pytest.mark.parametrize("action", ["PUSHING_MOTION", "TACKLE_MOTION", "HAND_ARM_BALL_CONTACT"])
def test_cli_multitype(tmp_path, action):
    # 정답과 예측 문서를 파일로 기록
    case = caseDoc(action)
    labelsPath = tmp_path / "labels.json"
    predsPath = tmp_path / "preds.json"
    labelsPath.write_text(json.dumps(labelDoc(action, [case])))
    predsPath.write_text(json.dumps(predDoc(action, [predItem(case, "CONFIRMED")])))
    # 소스 경로를 지정해 검증 모듈을 명령줄로 실행
    environment = dict(os.environ)
    environment["PYTHONPATH"] = str(Path(__file__).resolve().parents[1] / "src")
    run = subprocess.run(
        [
            sys.executable,
            "-m",
            "replay_video.validation",
            "--action",
            action,
            str(labelsPath),
            str(predsPath),
        ],
        capture_output=True,
        text=True,
        check=False,
        env=environment,
    )
    # 정상 종료와 행동별 보고서 스키마와 집계 확인
    assert run.returncode == 0, run.stderr
    output = json.loads(run.stdout)
    assert output["schemaVersion"] == ACTION_SCHEMAS[action][2]
    assert output["semanticValidation"] == "NOT_APPROVED"
    assert output["facts"][ACTION_FACTS[action][0]]["tp"] == 1
