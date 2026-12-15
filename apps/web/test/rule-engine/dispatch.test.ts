// 행위 유형별 규정 평가 분기와 승인 파이프라인 연결 시험
import { describe, expect, it } from "vitest";
import { ruleSet } from "@replay/rule-data";
import { incidentEvaluation } from "../../src/application/use-cases/incidents/admission";
import {
    handballVerdict,
    holdingVerdict,
    incidentVerdict,
    pushingVerdict,
    tackleVerdict
} from "@replay/rule-engine";
import { incidentDigest, type IncidentRiskInput } from "../../src/rules/engine/incidents/evidence";
import type { IncidentAction, IncidentRecordV1 } from "../../src/shared/incident";
import { incidentAssertion, incidentFixture } from "../fixtures/incident";

// 검증용 승인 구성
const admitted = (record: IncidentRecordV1, extraFactIds: readonly string[] = []) => ({
    incidentId: record.incidentId,
    sourceSha256: record.sourceSha256,
    recordSha256: incidentDigest(record),
    factIds: new Set([
        ...record.actors.map((actor) => actor.teamAssignment.id),
        ...record.actions.flatMap((action) =>
            [...Object.values(action.context), ...Object.values(action.observations)].map(
                (fact) => fact.id
            )
        ),
        ...record.links.map((link) => link.assessment.id),
        ...extraFactIds
    ]),
    evidenceHashes: new Map(
        record.evidence.map((evidence) => [evidence.id, evidence.contentSha256])
    )
});

// 검증용 유형별 사건 입력 구성
const typedRecord = (action: IncidentAction): IncidentRecordV1 => {
    // 기본 사건 입력 준비
    const record = incidentFixture();
    // 규정 판본 설정
    record.match.ifabVersionId = "ifab-2025-26";
    // 단일 행위 교체
    record.actions = [action];
    // 유형별 사건 입력 반환
    return record;
};

// 검증용 밀기 행위 구성
const pushingAction = (): IncidentAction => {
    // 기본 행위 문맥 재사용
    const base = incidentFixture().actions[0]!;
    // 밀기 행위 반환
    return {
        ...base,
        type: "PUSHING_MOTION",
        observations: {
            actionObserved: incidentAssertion("action-1.observations.actionObserved"),
            bodyContact: incidentAssertion("action-1.observations.bodyContact"),
            extensionTowardOpponent: incidentAssertion(
                "action-1.observations.extensionTowardOpponent"
            ),
            opponentMotionChanged: incidentAssertion("action-1.observations.opponentMotionChanged")
        }
    };
};

// 검증용 태클 행위 구성
const tackleAction = (): IncidentAction => {
    // 기본 행위 문맥 재사용
    const base = incidentFixture().actions[0]!;
    // 태클 행위 반환
    return {
        ...base,
        type: "TACKLE_MOTION",
        observations: {
            actionObserved: incidentAssertion("action-1.observations.actionObserved"),
            opponentContact: incidentAssertion("action-1.observations.opponentContact"),
            ballContact: incidentAssertion("action-1.observations.ballContact", "REFUTED"),
            ballContactBeforeOpponent: incidentAssertion(
                "action-1.observations.ballContactBeforeOpponent",
                "REFUTED"
            ),
            legExtended: incidentAssertion("action-1.observations.legExtended", "CONFIRMED"),
            footRaised: incidentAssertion("action-1.observations.footRaised", "REFUTED"),
            challengingForBall: incidentAssertion("action-1.observations.challengingForBall")
        }
    };
};

// 검증용 핸드볼 행위 구성
const handballAction = (): IncidentAction => {
    // 기본 행위 문맥 재사용
    const base = incidentFixture().actions[0]!;
    // 핸드볼 행위 반환
    return {
        ...base,
        type: "HAND_ARM_BALL_CONTACT",
        targetActorId: null,
        context: {
            ...base.context,
            targetIsPlayer: incidentAssertion("action-1.context.targetIsPlayer", "NOT_APPLICABLE"),
            opponents: incidentAssertion("action-1.context.opponents", "NOT_APPLICABLE")
        },
        observations: {
            actionObserved: incidentAssertion("action-1.observations.actionObserved"),
            ballHandArmContact: incidentAssertion("action-1.observations.ballHandArmContact"),
            armMovesTowardBall: incidentAssertion("action-1.observations.armMovesTowardBall"),
            armPositionObserved: incidentAssertion(
                "action-1.observations.armPositionObserved",
                "UNKNOWN"
            ),
            bodyMotionObserved: incidentAssertion(
                "action-1.observations.bodyMotionObserved",
                "UNKNOWN"
            ),
            directGoalByActor: incidentAssertion(
                "action-1.observations.directGoalByActor",
                "REFUTED"
            ),
            immediateGoalByActor: incidentAssertion(
                "action-1.observations.immediateGoalByActor",
                "REFUTED"
            )
        }
    };
};

// 검증용 차징 행위 구성
const chargingAction = (): IncidentAction => {
    // 기본 행위 문맥 재사용
    const base = incidentFixture().actions[0]!;
    // 차징 행위 반환
    return {
        ...base,
        type: "CHARGING_MOTION",
        observations: {
            actionObserved: incidentAssertion("action-1.observations.actionObserved"),
            bodyContact: incidentAssertion("action-1.observations.bodyContact"),
            shoulderContact: incidentAssertion("action-1.observations.shoulderContact"),
            approachFromSide: incidentAssertion("action-1.observations.approachFromSide"),
            challengingForBall: incidentAssertion("action-1.observations.challengingForBall")
        }
    };
};

describe("incidentVerdict multi-action dispatch", () => {
    it("exports all four evaluators from rule-engine entrypoint", () => {
        // 공통 진입점에 네 유형 평가기가 모두 공개됨 확인
        expect(typeof holdingVerdict).toBe("function");
        expect(typeof pushingVerdict).toBe("function");
        expect(typeof tackleVerdict).toBe("function");
        expect(typeof handballVerdict).toBe("function");
    });

    it("routes HOLDING_MOTION to holding evaluator", () => {
        // 잡기 사건 입력 준비
        const record = incidentFixture();
        record.match.ifabVersionId = "ifab-2025-26";
        // 분기 평가 실행
        const result = incidentVerdict(record, "action-1", {
            rules: ruleSet("ifab-2025-26")!,
            admission: admitted(record)
        });
        // 잡기 평가기 결과 확인
        expect(result.evaluatorVersion).toBe("holding-criteria-v2");
        expect(result.scope).toBe("HOLDING_ONLY");
        expect(result.conclusions.offence).toMatchObject({
            status: "COMPLETED",
            value: "HOLDING_OFFENCE"
        });
        expect(result.conclusions.restart).toMatchObject({
            status: "COMPLETED",
            value: { type: "DIRECT_FREE_KICK", beneficiaryTeamId: "team-2" }
        });
    });

    it("routes PUSHING_MOTION to pushing evaluator with and without risk", () => {
        // 밀기 사건 입력 준비
        const record = typedRecord(pushingAction());
        // 위험성 입력 부재 시 강도 미검증 보류 확인
        const withoutRisk = incidentVerdict(record, "action-1", {
            rules: ruleSet("ifab-2025-26")!,
            admission: admitted(record)
        });
        expect(withoutRisk.evaluatorVersion).toBe("pushing-criteria-v1");
        expect(withoutRisk.scope).toBe("PUSHING_ONLY");
        expect(withoutRisk.conclusions.offence).toMatchObject({
            status: "UNDETERMINED",
            reasonCodes: ["PUSH_SEVERITY_UNVERIFIED"]
        });
        // 정상 속도 승인 위험성 입력 시 밀기 반칙 성립 확인
        const risk: IncidentRiskInput = {
            severity: "RECKLESS",
            assertion: incidentAssertion("action-1.risk")
        };
        const withRisk = incidentVerdict(record, "action-1", {
            rules: ruleSet("ifab-2025-26")!,
            admission: admitted(record, [risk.assertion.id]),
            risk
        });
        expect(withRisk.conclusions.risk).toMatchObject({
            status: "COMPLETED",
            value: "RECKLESS"
        });
        expect(withRisk.conclusions.offence).toMatchObject({
            status: "COMPLETED",
            value: "PUSHING_OFFENCE"
        });
        expect(withRisk.conclusions.restart).toMatchObject({
            status: "COMPLETED",
            value: { type: "DIRECT_FREE_KICK", beneficiaryTeamId: "team-2" }
        });
    });

    it("routes TACKLE_MOTION to tackle evaluator with and without risk", () => {
        // 태클 사건 입력 준비
        const record = typedRecord(tackleAction());
        // 위험성 입력 부재 시 위험성 미검증 보류 확인
        const withoutRisk = incidentVerdict(record, "action-1", {
            rules: ruleSet("ifab-2025-26")!,
            admission: admitted(record)
        });
        expect(withoutRisk.evaluatorVersion).toBe("tackle-criteria-v1");
        expect(withoutRisk.scope).toBe("TACKLE_ONLY");
        expect(withoutRisk.conclusions.offence).toMatchObject({
            status: "UNDETERMINED",
            reasonCodes: ["TACKLE_RISK_UNVERIFIED"]
        });
        // 정상 속도 승인 위험성 입력 시 태클 반칙 성립 확인
        const risk: IncidentRiskInput = {
            severity: "EXCESSIVE_FORCE",
            assertion: incidentAssertion("action-1.risk")
        };
        const withRisk = incidentVerdict(record, "action-1", {
            rules: ruleSet("ifab-2025-26")!,
            admission: admitted(record, [risk.assertion.id]),
            risk
        });
        expect(withRisk.conclusions.risk).toMatchObject({
            status: "COMPLETED",
            value: "EXCESSIVE_FORCE"
        });
        expect(withRisk.conclusions.offence).toMatchObject({
            status: "COMPLETED",
            value: "TACKLE_OFFENCE"
        });
        expect(withRisk.conclusions.restart).toMatchObject({
            status: "COMPLETED",
            value: { type: "DIRECT_FREE_KICK", beneficiaryTeamId: "team-2" }
        });
    });

    it("routes HAND_ARM_BALL_CONTACT to handball evaluator and forwards actorRole and opponentTeamId", () => {
        // 단일 인물 핸드볼 사건 입력 준비
        const record = typedRecord(handballAction());
        record.actors = [record.actors[0]!];
        // 명시적 상대 팀 식별자 전달 시 핸드볼 반칙과 재개 완료 확인
        const completed = incidentVerdict(record, "action-1", {
            rules: ruleSet("ifab-2025-26")!,
            admission: admitted(record),
            actorRole: "player",
            opponentTeamId: "team-2"
        });
        expect(completed.evaluatorVersion).toBe("handball-criteria-v1");
        expect(completed.scope).toBe("HANDBALL_ONLY");
        expect(completed.conclusions.offence).toMatchObject({
            status: "COMPLETED",
            value: "HANDBALL_OFFENCE"
        });
        expect(completed.conclusions.restart).toMatchObject({
            status: "COMPLETED",
            value: { type: "DIRECT_FREE_KICK", beneficiaryTeamId: "team-2" }
        });
        // 골키퍼 역할 전달 시 자기 페널티 지역 내부 예외 분기 동작 확인
        const keeperRecord = typedRecord(handballAction());
        keeperRecord.actions[0]!.context.insideOwnPenaltyArea.state = "CONFIRMED";
        const keeper = incidentVerdict(keeperRecord, "action-1", {
            rules: ruleSet("ifab-2025-26")!,
            admission: admitted(keeperRecord),
            actorRole: "goalkeeper"
        });
        expect(keeper.conclusions.offence).toMatchObject({
            status: "UNSUPPORTED",
            reasonCodes: ["GOALKEEPER_OWN_AREA_HANDLING_SEPARATE_RULE"]
        });
    });

    it("returns UNSUPPORTED for CHARGING_MOTION", () => {
        // 미지원 차징 사건 입력 준비
        const record = typedRecord(chargingAction());
        const result = incidentVerdict(record, "action-1", {
            rules: ruleSet("ifab-2025-26")!,
            admission: admitted(record)
        });
        // 모든 질문 미지원 상태 확인
        expect(result.conclusions.offence).toMatchObject({
            status: "UNSUPPORTED",
            reasonCodes: ["ACTION_EVALUATOR_UNSUPPORTED"]
        });
        expect(result.conclusions.risk.status).toBe("UNSUPPORTED");
        expect(result.conclusions.restart).toMatchObject({
            status: "UNSUPPORTED",
            reasonCodes: ["ACTION_EVALUATOR_UNSUPPORTED"]
        });
        expect(result.conclusions.disciplinary.status).toBe("UNSUPPORTED");
        expect(result.conclusions.originalDecisionComparison.status).toBe("UNSUPPORTED");
        expect(result.conclusions.varIntervention.status).toBe("UNSUPPORTED");
    });

    it("rejects invalid record and missing actionId", () => {
        // 기본 사건 입력 준비
        const record = incidentFixture();
        record.match.ifabVersionId = "ifab-2025-26";
        const rules = ruleSet("ifab-2025-26")!;
        const admission = admitted(record);
        // 잘못된 기록과 없는 행위 식별자 오류 확인
        expect(() =>
            incidentVerdict({} as IncidentRecordV1, "action-1", { rules, admission })
        ).toThrow("INCIDENT_RECORD_INVALID");
        expect(() => incidentVerdict(record, "unknown-action", { rules, admission })).toThrow(
            "INCIDENT_ACTION_NOT_FOUND"
        );
    });

    it("incidentEvaluation dispatches pushing tackle and handball with closed operating registry", () => {
        // 밀기 사건 입력과 해시 준비
        const record = typedRecord(pushingAction());
        const evidence = new Map([["e1", "b".repeat(64)]]);
        // 운영 승인 목록 봉쇄로 보류와 빈 공개 투영 확인
        const closed = incidentEvaluation(record, evidence);
        expect(closed.admission.factIds.size).toBe(0);
        expect(closed.evaluations[0]!.evaluatorVersion).toBe("pushing-criteria-v1");
        expect(closed.evaluations[0]!.conclusions.offence.status).toBe("UNDETERMINED");
        expect(closed.publicResults).toEqual([]);
        // 태클과 핸드볼도 운영 승인 목록 봉쇄로 보류와 빈 공개 투영 유지 확인
        const closedTackle = incidentEvaluation(typedRecord(tackleAction()), evidence);
        expect(closedTackle.evaluations[0]!.evaluatorVersion).toBe("tackle-criteria-v1");
        expect(closedTackle.evaluations[0]!.conclusions.offence.status).toBe("UNDETERMINED");
        expect(closedTackle.publicResults).toEqual([]);
        const closedHandball = incidentEvaluation(typedRecord(handballAction()), evidence);
        expect(closedHandball.evaluations[0]!.evaluatorVersion).toBe("handball-criteria-v1");
        expect(closedHandball.evaluations[0]!.conclusions.offence.status).toBe("UNDETERMINED");
        expect(closedHandball.publicResults).toEqual([]);
        // 시험용 승인 방법으로 비접촉 밀기 불성립 완료 확인
        const negative = typedRecord(pushingAction());
        const action = negative.actions[0]!;
        if (action.type !== "PUSHING_MOTION") throw new Error("fixture-type");
        action.observations.bodyContact.state = "REFUTED";
        action.observations.opponentMotionChanged.state = "UNKNOWN";
        action.observations.opponentMotionChanged.reasons = ["MISSING_VIEW"];
        const method = {
            id: "fixture-observer",
            version: "1",
            validationReportSha256: "c".repeat(64),
            factKeys: [
                "context.actorIsPlayer",
                "context.targetIsPlayer",
                "context.opponents",
                "context.ballInPlay",
                "observations.actionObserved",
                "observations.bodyContact"
            ]
        };
        const evaluated = incidentEvaluation(negative, evidence, [method]);
        expect(evaluated.evaluations[0]!.conclusions.offence).toMatchObject({
            status: "COMPLETED",
            value: "NO_PUSHING_OFFENCE"
        });
        expect(evaluated.publicResults).toHaveLength(1);
    });
});
