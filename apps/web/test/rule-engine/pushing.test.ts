// 밀기 규정 평가와 정상 속도 위험성 근거 검증 시험
import { describe, expect, it } from "vitest";
import { ruleSet } from "@replay/rule-data";
import { incidentPublic } from "../../src/rules/engine/incidents/holding";
import { pushingVerdict } from "../../src/rules/engine/incidents/pushing";
import {
    incidentDigest,
    riskClaim,
    type IncidentRiskInput
} from "../../src/rules/engine/incidents/evidence";
import type { IncidentAssertion, IncidentRecordV1 } from "../../src/shared/incident";
import type { Severity } from "../../src/shared/vocabulary";
import { incidentAssertion, incidentFixture } from "../fixtures/incident";

// 검증용 밀기 사건 입력 구성
const fixture = (): IncidentRecordV1 => {
    // 기본 사건 입력 준비
    const record = incidentFixture();
    // 적용 규정 판본 설정
    record.match.ifabVersionId = "ifab-2025-26";
    // 기본 행위 참조
    const first = record.actions[0]!;
    // 밀기 행위 관측 묶음으로 교체
    record.actions = [
        {
            ...first,
            type: "PUSHING_MOTION",
            observations: {
                actionObserved: incidentAssertion("action-1.observations.actionObserved"),
                bodyContact: incidentAssertion("action-1.observations.bodyContact"),
                extensionTowardOpponent: incidentAssertion(
                    "action-1.observations.extensionTowardOpponent"
                ),
                opponentMotionChanged: incidentAssertion(
                    "action-1.observations.opponentMotionChanged"
                )
            }
        }
    ];
    // 밀기 사건 입력 반환
    return record;
};

// 검증용 밀기 행위 조회
const pushing = (record: IncidentRecordV1) => {
    // 첫 번째 행위 참조
    const action = record.actions[0]!;
    // 밀기 행위 유형 확인
    if (action.type !== "PUSHING_MOTION") throw new Error("fixture-type");
    // 밀기 행위 반환
    return action;
};

// 검증용 위험성 입력 구성
const riskInput = (
    severity: Severity = "RECKLESS",
    state: IncidentAssertion["state"] = "CONFIRMED"
): IncidentRiskInput => ({
    severity,
    assertion: incidentAssertion("action-1.risk", state)
});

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

// 검증용 밀기 평가 실행
const verdict = (
    record = fixture(),
    risk?: IncidentRiskInput,
    extraFactIds: readonly string[] = risk ? [risk.assertion.id] : []
) =>
    pushingVerdict(record, "action-1", {
        rules: ruleSet("ifab-2025-26")!,
        admission: admitted(record, extraFactIds),
        risk
    });

// 검증용 사실 상태 변경
const variant = (fact: IncidentAssertion, state: IncidentAssertion["state"]) => {
    // 사실 상태 갱신
    fact.state = state;
    // 미확인 또는 비적용 상태 사유 설정
    fact.reasons = state === "UNKNOWN" || state === "NOT_APPLICABLE" ? ["MISSING_VIEW"] : [];
};

describe("pushing question-specific conclusions", () => {
    it.each(["ifab-2025-26", "ifab-2026-27"])(
        "explicit %s reference selection without continuing holding citation",
        (version) => {
            // 밀기 사건 입력과 위험성 입력 준비
            const record = fixture();
            const risk = riskInput("RECKLESS");
            // 판본 설정
            record.match.ifabVersionId = version;
            // 판본별 밀기 평가 실행
            const result = pushingVerdict(record, "action-1", {
                rules: ruleSet(version)!,
                admission: admitted(record, [risk.assertion.id]),
                risk
            });
            // 평가기 판본과 범위 확인
            expect(result.evaluatorVersion).toBe("pushing-criteria-v1");
            expect(result.scope).toBe("PUSHING_ONLY");
            // 성립과 위험성 및 재개 완료 확인
            expect(result.conclusions.offence.status).toBe("COMPLETED");
            expect(result.conclusions.risk.status).toBe("COMPLETED");
            expect(result.conclusions.restart.status).toBe("COMPLETED");
            // 인용 판본 일치 확인
            expect(
                result.conclusions.offence.citations.every(
                    (citation) => `ifab-${citation.edition}` === version
                )
            ).toBe(true);
            // 밀기 재개에 지속 잡기 조항 미포함 확인
            expect(
                result.conclusions.restart.citations.some((citation) =>
                    citation.ruleId.includes("continuing-holding")
                )
            ).toBe(false);
            // 규정 인용 중복 없음 확인
            const offenceIds = result.conclusions.offence.citations.map((item) => item.ruleId);
            expect(new Set(offenceIds).size).toBe(offenceIds.length);
            const restartIds = result.conclusions.restart.citations.map((item) => item.ruleId);
            expect(new Set(restartIds).size).toBe(restartIds.length);
        }
    );

    it("non-pushing action out-of-scope", () => {
        // 잡기 기본 입력 준비
        const record = incidentFixture();
        record.match.ifabVersionId = "ifab-2025-26";
        // 밀기 평가기 호출
        const result = pushingVerdict(record, "action-1", {
            rules: ruleSet("ifab-2025-26")!,
            admission: admitted(record)
        });
        // 평가기 범위와 미지원 결론 확인
        expect(result.evaluatorVersion).toBe("pushing-criteria-v1");
        expect(result.scope).toBe("PUSHING_ONLY");
        expect(result.conclusions.offence).toMatchObject({
            status: "UNSUPPORTED",
            reasonCodes: ["ACTION_EVALUATOR_UNSUPPORTED"]
        });
        expect(result.conclusions.restart).toMatchObject({
            status: "UNSUPPORTED",
            reasonCodes: ["ACTION_EVALUATOR_UNSUPPORTED"]
        });
    });

    it("invalid record and missing action errors", () => {
        // 정상 입력 준비
        const record = fixture();
        const admission = admitted(record);
        const rules = ruleSet("ifab-2025-26")!;
        // 잘못된 기록 구조 거절 확인
        expect(() =>
            pushingVerdict({} as IncidentRecordV1, "action-1", { rules, admission })
        ).toThrow("INCIDENT_RECORD_INVALID");
        // 없는 행위 식별자 거절 확인
        expect(() => pushingVerdict(record, "missing-action", { rules, admission })).toThrow(
            "INCIDENT_ACTION_NOT_FOUND"
        );
    });

    it("precondition mismatch and unverified context holds", () => {
        // 사건 입력과 승인 불일치 확인
        const record = fixture();
        const staleAdmission = admitted(record);
        variant(pushing(record).observations.bodyContact, "REFUTED");
        expect(
            pushingVerdict(record, "action-1", {
                rules: ruleSet("ifab-2025-26")!,
                admission: staleAdmission
            }).conclusions.offence
        ).toMatchObject({
            status: "UNDETERMINED",
            reasonCodes: ["ADMISSION_RECORD_MISMATCH"]
        });
        // 혼합 판본 거부 확인
        const mixed = fixture();
        expect(
            pushingVerdict(mixed, "action-1", {
                rules: ruleSet("ifab-2026-27")!,
                admission: admitted(mixed)
            }).conclusions.offence
        ).toMatchObject({
            status: "UNDETERMINED",
            reasonCodes: ["RULE_CLAUSE_OR_EDITION_UNAVAILABLE"]
        });
        // 미검증 경기 문맥 보류 확인
        mixed.match.verification = "UNVERIFIED";
        expect(verdict(mixed).conclusions.offence).toMatchObject({
            status: "UNDETERMINED",
            reasonCodes: ["RULE_CONTEXT_UNVERIFIED"]
        });
    });

    it.each([
        "actorIsPlayer",
        "targetIsPlayer",
        "opponents",
        "ballInPlay"
    ] as const)("missing scope context %s hold", (key) => {
        // 범위 문맥 미확인 입력 준비
        const record = fixture();
        variant(pushing(record).context[key], "UNKNOWN");
        // 보류 결론과 누락 사실 확인
        const result = verdict(record, riskInput());
        expect(result.conclusions.offence).toMatchObject({
            status: "UNDETERMINED",
            reasonCodes: ["PUSHING_CONTEXT_UNDETERMINED"],
            missingFacts: [pushing(record).context[key].id]
        });
        expect(result.conclusions.restart.status).toBe("UNDETERMINED");
    });

    it("missing actionObserved scope hold", () => {
        // 행위 관측 미확인 입력 준비
        const record = fixture();
        variant(pushing(record).observations.actionObserved, "NOT_APPLICABLE");
        // 보류 결론과 누락 사실 확인
        const result = verdict(record, riskInput());
        expect(result.conclusions.offence).toMatchObject({
            status: "UNDETERMINED",
            reasonCodes: ["PUSHING_CONTEXT_UNDETERMINED"],
            missingFacts: [pushing(record).observations.actionObserved.id]
        });
    });

    it.each(["actorIsPlayer", "targetIsPlayer", "opponents", "ballInPlay"] as const)(
        "refuted scope %s unsupported",
        (key) => {
            // 범위 밖 부정 사실 입력 준비
            const record = fixture();
            variant(pushing(record).context[key], "REFUTED");
            // 범위 밖 미지원 결론 확인
            const result = verdict(record, riskInput());
            expect(result.conclusions.offence).toMatchObject({
                status: "UNSUPPORTED",
                value: null,
                reasonCodes: ["OUTSIDE_IN_PLAY_OPPONENT_PUSHING_SCOPE"]
            });
            expect(result.conclusions.restart).toMatchObject({
                status: "UNSUPPORTED",
                value: null,
                reasonCodes: ["OUTSIDE_IN_PLAY_OPPONENT_PUSHING_SCOPE"]
            });
        }
    );

    it("conflicting team roles hold", () => {
        // 동일 팀 상충 입력 준비
        const record = fixture();
        record.actors[1]!.teamId = "team-1";
        // 상충 보류 결론 확인
        const result = verdict(record, riskInput());
        expect(result.conclusions.offence).toMatchObject({
            status: "UNDETERMINED",
            reasonCodes: ["TEAM_RELATION_CONFLICT"]
        });
        expect(result.conclusions.restart.status).toBe("UNDETERMINED");
    });

    it("refuted bodyContact and confirmed opponentMotionChanged observation conflict", () => {
        // 비접촉과 상대 움직임 변화 동시 확인 입력 준비
        const record = fixture();
        const action = pushing(record);
        variant(action.observations.bodyContact, "REFUTED");
        variant(action.observations.opponentMotionChanged, "CONFIRMED");
        // 평가 실행
        const result = verdict(record);
        // 상충 보류 결론 확인
        expect(result.conclusions.offence).toMatchObject({
            status: "UNDETERMINED",
            reasonCodes: ["OBSERVATION_CONFLICT"]
        });
        expect(result.conclusions.restart).toMatchObject({
            status: "UNDETERMINED",
            reasonCodes: ["OBSERVATION_CONFLICT"]
        });
        // 두 상충 사실의 비공개 진단 사유 기록 확인
        expect(result.factDiagnostics).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    factId: action.observations.bodyContact.id,
                    reasons: ["OBSERVATION_CONFLICT"]
                }),
                expect.objectContaining({
                    factId: action.observations.opponentMotionChanged.id,
                    reasons: ["OBSERVATION_CONFLICT"]
                })
            ])
        );
        // 공개 투영 비어 있음 확인
        expect(incidentPublic(result).conclusions).toEqual([]);
    });

    it.each(["UNADMITTED", "BAD_HASH", "SHORT_CLIP"])(
        "non-conflicting %s opponentMotionChanged with refuted contact",
        (mode) => {
            // 비접촉과 미검증 움직임 변화 입력 준비
            const record = fixture();
            const action = pushing(record);
            variant(action.observations.bodyContact, "REFUTED");
            variant(action.observations.opponentMotionChanged, "CONFIRMED");
            record.evidence = [
                ...record.evidence,
                {
                    ...record.evidence[0]!,
                    id: "motion-proof",
                    endMs: mode === "SHORT_CLIP" ? 100 : 1000
                }
            ];
            action.observations.opponentMotionChanged.evidenceIds = ["motion-proof"];
            const admission = admitted(record);
            if (mode === "UNADMITTED") {
                admission.factIds.delete(action.observations.opponentMotionChanged.id);
            }
            if (mode === "BAD_HASH") admission.evidenceHashes.delete("motion-proof");
            // 미검증 보조 관측은 상충으로 보지 않고 불성립 완료 확인
            const result = pushingVerdict(record, action.id, {
                rules: ruleSet("ifab-2025-26")!,
                admission
            });
            expect(result.conclusions.offence).toMatchObject({
                status: "COMPLETED",
                value: "NO_PUSHING_OFFENCE"
            });
        }
    );

    it("refuted bodyContact with confirmed extension completes no pushing offence", () => {
        // 비접촉과 허공 뻗음 확인 입력 준비
        const record = fixture();
        const action = pushing(record);
        variant(action.observations.bodyContact, "REFUTED");
        variant(action.observations.extensionTowardOpponent, "CONFIRMED");
        variant(action.observations.opponentMotionChanged, "UNKNOWN");
        // 상충 없이 밀기 불성립 완료 확인
        const result = verdict(record);
        expect(result.conclusions.offence).toMatchObject({
            status: "COMPLETED",
            value: "NO_PUSHING_OFFENCE"
        });
        expect(result.conclusions.risk).toMatchObject({
            status: "NOT_APPLICABLE",
            reasonCodes: ["NO_PUSHING_OFFENCE_TO_ASSESS_RISK"]
        });
        expect(result.conclusions.restart).toMatchObject({
            status: "NOT_APPLICABLE",
            reasonCodes: ["NO_PUSHING_OFFENCE_TO_RESTART"]
        });
    });

    it.each(["bodyContact", "extensionTowardOpponent"] as const)(
        "refuted %s negative completion",
        (key) => {
            // 필수 관측 부정 입력 준비
            const record = fixture();
            const action = pushing(record);
            variant(action.observations[key], "REFUTED");
            if (key === "bodyContact") variant(action.observations.opponentMotionChanged, "UNKNOWN");
            // 불성립 완료와 위험성 및 재개 비적용 확인
            const result = verdict(record);
            expect(result.conclusions.offence).toMatchObject({
                status: "COMPLETED",
                value: "NO_PUSHING_OFFENCE"
            });
            expect(result.conclusions.risk).toMatchObject({
                status: "NOT_APPLICABLE",
                value: null,
                reasonCodes: ["NO_PUSHING_OFFENCE_TO_ASSESS_RISK"]
            });
            expect(result.conclusions.restart).toMatchObject({
                status: "NOT_APPLICABLE",
                value: null,
                reasonCodes: ["NO_PUSHING_OFFENCE_TO_RESTART"]
            });
            expect(result.conclusions.disciplinary.status).toBe("UNSUPPORTED");
        }
    );

    it.each(["bodyContact", "extensionTowardOpponent", "opponentMotionChanged"] as const)(
        "unknown pushing observation %s hold",
        (key) => {
            // 밀기 관측 미확인 입력 준비
            const record = fixture();
            variant(pushing(record).observations[key], "UNKNOWN");
            // 밀기 관측 미확인 보류 확인
            const result = verdict(record, riskInput());
            expect(result.conclusions.offence).toMatchObject({
                status: "UNDETERMINED",
                reasonCodes: ["PUSHING_FACTS_UNDETERMINED"],
                missingFacts: [pushing(record).observations[key].id]
            });
            expect(result.conclusions.restart.status).toBe("UNDETERMINED");
        }
    );

    it("refuted opponentMotionChanged holds without automatic acquittal", () => {
        // 접촉과 뻗음 확인에 움직임 변화 부정 입력 준비
        const record = fixture();
        variant(pushing(record).observations.opponentMotionChanged, "REFUTED");
        // 자동 불성립이 아닌 보류 확인
        const result = verdict(record, riskInput());
        expect(result.conclusions.offence).toMatchObject({
            status: "UNDETERMINED",
            reasonCodes: ["PUSHING_FACTS_UNDETERMINED"],
            missingFacts: [pushing(record).observations.opponentMotionChanged.id]
        });
    });

    it("all three motion facts confirmed without risk holds offence as unverified", () => {
        // 위험성 입력 없이 세 관측 모두 확인된 입력 평가
        const result = verdict();
        // 위험성 미지원과 성립 및 재개 보류 확인
        expect(result.conclusions.risk).toMatchObject({
            status: "UNSUPPORTED",
            value: null,
            reasonCodes: ["RISK_EVALUATOR_UNSUPPORTED"]
        });
        expect(result.conclusions.risk.citations.length).toBeGreaterThan(0);
        expect(result.conclusions.offence).toMatchObject({
            status: "UNDETERMINED",
            value: null,
            reasonCodes: ["PUSH_SEVERITY_UNVERIFIED"]
        });
        expect(result.conclusions.restart).toMatchObject({
            status: "UNDETERMINED",
            value: null,
            reasonCodes: ["PUSH_SEVERITY_UNVERIFIED"]
        });
        // 공개 투영 비어 있음 확인
        expect(incidentPublic(result).conclusions).toEqual([]);
    });

    it("slow-motion-only risk blocked with normal speed required", () => {
        // 슬로모션 구간 설정
        const record = fixture();
        record.segments[0]!.playbackSpeed = "SLOW";
        const risk = riskInput("RECKLESS");
        // 밀기 평가 실행
        const result = verdict(record, risk);
        // 정상 속도 요구 사유와 성립 및 재개 보류 확인
        expect(result.conclusions.risk).toMatchObject({
            status: "UNDETERMINED",
            value: null,
            reasonCodes: ["NORMAL_SPEED_REQUIRED"],
            missingFacts: [risk.assertion.id]
        });
        expect(result.conclusions.offence).toMatchObject({
            status: "UNDETERMINED",
            value: null,
            reasonCodes: ["PUSH_SEVERITY_UNVERIFIED"],
            missingFacts: [risk.assertion.id]
        });
        expect(result.conclusions.restart).toMatchObject({
            status: "UNDETERMINED",
            value: null,
            reasonCodes: ["PUSH_SEVERITY_UNVERIFIED"]
        });
        // 비공개 사실 진단에 위험성 차단 사유 기록 확인
        expect(result.factDiagnostics).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    factId: risk.assertion.id,
                    state: "UNKNOWN",
                    temporal: true,
                    reasons: ["NORMAL_SPEED_REQUIRED"]
                })
            ])
        );
        // 공개 투영에서 비공개 진단과 사유 제외 확인
        const projection = incidentPublic(result);
        expect(projection.conclusions).toEqual([]);
        expect(projection).not.toHaveProperty("factDiagnostics");
        expect(JSON.stringify(projection)).not.toContain("NORMAL_SPEED_REQUIRED");
    });

    it.each(["UNADMITTED", "BAD_HASH", "FRAME", "SHORT_CLIP", "UNLINKED"])(
        "risk claim %s rejection",
        (mode) => {
            // 위험성 근거 실패 모드별 입력 준비
            const record = fixture();
            const risk = riskInput("CARELESS");
            record.evidence = [
                ...record.evidence,
                {
                    ...record.evidence[0]!,
                    id: "risk-proof",
                    kind: mode === "FRAME" ? "FRAME" : "CLIP",
                    startMs: mode === "FRAME" ? 500 : 0,
                    endMs: mode === "FRAME" ? 500 : mode === "SHORT_CLIP" ? 400 : 1000
                }
            ];
            if (mode === "UNLINKED") {
                record.segments = [...record.segments, { ...record.segments[0]!, id: "s2" }];
                record.evidence[1]!.segmentId = "s2";
            }
            risk.assertion.evidenceIds = ["risk-proof"];
            const admission = admitted(record, mode === "UNADMITTED" ? [] : [risk.assertion.id]);
            if (mode === "BAD_HASH") admission.evidenceHashes.delete("risk-proof");
            // 기대 사유 코드 선택
            const expectedReason = {
                UNADMITTED: "FACT_NOT_ADMITTED",
                BAD_HASH: "EVIDENCE_HASH_UNVERIFIED",
                FRAME: "TEMPORAL_COVERAGE_INSUFFICIENT",
                SHORT_CLIP: "TEMPORAL_COVERAGE_INSUFFICIENT",
                UNLINKED: "VIEW_LINK_UNVERIFIED"
            }[mode]!;
            // 밀기 평가 실행
            const result = pushingVerdict(record, "action-1", {
                rules: ruleSet("ifab-2025-26")!,
                admission,
                risk
            });
            // 위험성과 성립 및 재개 보류 확인
            expect(result.conclusions.risk).toMatchObject({
                status: "UNDETERMINED",
                reasonCodes: [expectedReason],
                missingFacts: [risk.assertion.id]
            });
            expect(result.conclusions.offence).toMatchObject({
                status: "UNDETERMINED",
                reasonCodes: ["PUSH_SEVERITY_UNVERIFIED"]
            });
            expect(result.conclusions.restart.status).toBe("UNDETERMINED");
        }
    );

    it.each(["UNKNOWN", "NOT_APPLICABLE", "REFUTED"] as const)(
        "non-confirmed risk assertion state %s hold",
        (state) => {
            // 미확정 또는 부정 위험성 입력 준비
            const record = fixture();
            const risk = riskInput("EXCESSIVE_FORCE", state);
            const result = verdict(record, risk);
            // 위험성과 성립 보류 확인
            expect(result.conclusions.risk.status).toBe("UNDETERMINED");
            expect(result.conclusions.offence).toMatchObject({
                status: "UNDETERMINED",
                reasonCodes: ["PUSH_SEVERITY_UNVERIFIED"]
            });
            expect(result.conclusions.restart.status).toBe("UNDETERMINED");
        }
    );

    it.each(["CARELESS", "RECKLESS", "EXCESSIVE_FORCE"] as const)(
        "normal-speed admitted %s pushing offence and DFK completion",
        (severity) => {
            // 정상 속도 승인 위험성 입력 준비
            const risk = riskInput(severity);
            const result = verdict(fixture(), risk);
            // 위험성과 반칙 성립 및 직접 프리킥 재개 완료 확인
            expect(result.conclusions.risk).toMatchObject({
                status: "COMPLETED",
                value: severity,
                factIds: [risk.assertion.id],
                evidenceIds: ["e1"]
            });
            expect(result.conclusions.offence).toMatchObject({
                status: "COMPLETED",
                value: "PUSHING_OFFENCE"
            });
            expect(result.conclusions.restart).toMatchObject({
                status: "COMPLETED",
                value: { type: "DIRECT_FREE_KICK", beneficiaryTeamId: "team-2" }
            });
            // 징계와 원심 비교 및 비디오 판독 미지원 유지 확인
            expect(result.conclusions.disciplinary.status).toBe("UNSUPPORTED");
            expect(result.conclusions.originalDecisionComparison.status).toBe("UNSUPPORTED");
            expect(result.conclusions.varIntervention.status).toBe("UNSUPPORTED");
        }
    );

    it("offender penalty area pushing completes penalty kick restart", () => {
        // 수비자 페널티 지역 내부 설정
        const record = fixture();
        variant(pushing(record).context.insideOwnPenaltyArea, "CONFIRMED");
        const result = verdict(record, riskInput("RECKLESS"));
        // 페널티킥 재개 완료 확인
        expect(result.conclusions.restart).toMatchObject({
            status: "COMPLETED",
            value: { type: "PENALTY_KICK", beneficiaryTeamId: "team-2" }
        });
    });

    it("unknown restart fact blocks restart only", () => {
        // 페널티 지역 여부 미확인 설정
        const record = fixture();
        variant(pushing(record).context.insideOwnPenaltyArea, "UNKNOWN");
        const result = verdict(record, riskInput("CARELESS"));
        // 성립과 위험성 완료에 재개만 보류 확인
        expect(result.conclusions.offence.status).toBe("COMPLETED");
        expect(result.conclusions.risk.status).toBe("COMPLETED");
        expect(result.conclusions.restart).toMatchObject({
            status: "UNDETERMINED",
            value: null,
            reasonCodes: ["RESTART_FACTS_UNDETERMINED"]
        });
    });

    it("advantage or off-field context requires separate restart evaluator", () => {
        // 어드밴티지 적용 입력 준비
        const record = fixture();
        variant(pushing(record).context.advantageApplied, "CONFIRMED");
        const result = verdict(record, riskInput("CARELESS"));
        // 성립과 위험성 완료에 재개 미지원 확인
        expect(result.conclusions.offence.status).toBe("COMPLETED");
        expect(result.conclusions.risk.status).toBe("COMPLETED");
        expect(result.conclusions.restart).toMatchObject({
            status: "UNSUPPORTED",
            reasonCodes: ["RESTART_CONTEXT_REQUIRES_SEPARATE_EVALUATOR"]
        });
    });

    it("multi-action incident restart unsupported", () => {
        // 동일 사건 내 두 번째 승인 행위 추가
        const record = fixture();
        const second = structuredClone(pushing(record));
        second.id = "action-2";
        for (const fact of [
            ...Object.values(second.context),
            ...Object.values(second.observations)
        ]) {
            fact.id = fact.id.replace("action-1", "action-2");
        }
        record.actions = [...record.actions, second];
        const result = verdict(record, riskInput("RECKLESS"));
        // 성립과 위험성 완료에 다중 행위 재개 미지원 확인
        expect(result.conclusions.offence.status).toBe("COMPLETED");
        expect(result.conclusions.risk.status).toBe("COMPLETED");
        expect(result.conclusions.restart).toMatchObject({
            status: "UNSUPPORTED",
            reasonCodes: ["MULTI_ACTION_RESTART_SELECTION_UNSUPPORTED"]
        });
    });

    it("linked normal-speed replay clip satisfies riskClaim", () => {
        // 다른 시점 정상 속도 구간과 동일 사건 연결 구성
        const record = fixture();
        record.segments[0]!.playbackSpeed = "SLOW";
        record.segments = [
            ...record.segments,
            {
                ...record.segments[0]!,
                id: "s2",
                shotId: "shot-2",
                startMs: 2000,
                endMs: 3000,
                playbackSpeed: "NORMAL",
                replayState: "REPLAY"
            }
        ];
        record.evidence = [
            ...record.evidence,
            { ...record.evidence[0]!, id: "e2", segmentId: "s2", startMs: 2000, endMs: 3000 }
        ];
        const assessment = incidentAssertion("same-incident-link");
        assessment.evidenceIds = ["e1", "e2"];
        record.links = [
            {
                id: "link-1",
                firstSegmentId: "s1",
                secondSegmentId: "s2",
                relation: "SAME_INCIDENT",
                assessment
            }
        ];
        const risk = riskInput("RECKLESS");
        risk.assertion.evidenceIds = ["e2"];
        // 연결된 정상 속도 클립으로 위험성과 성립 완료 확인
        const result = verdict(record, risk);
        expect(result.conclusions.risk).toMatchObject({
            status: "COMPLETED",
            value: "RECKLESS"
        });
        expect(result.conclusions.offence).toMatchObject({
            status: "COMPLETED",
            value: "PUSHING_OFFENCE"
        });
    });

    it("incidentPublic hides diagnostics and exposes completed questions only", () => {
        // 완료된 밀기 평가의 공개 투영 확인
        const completedProjection = incidentPublic(verdict(fixture(), riskInput("RECKLESS")));
        expect(completedProjection.conclusions.map((item) => item.question)).toEqual([
            "offence",
            "risk",
            "restart"
        ]);
        expect(completedProjection.notAssessed).toEqual([
            "disciplinary",
            "originalDecisionComparison",
            "varIntervention"
        ]);
        expect(completedProjection).not.toHaveProperty("factDiagnostics");
        expect(JSON.stringify(completedProjection)).not.toContain("MODEL_ESTIMATE");
    });

    it("direct riskClaim checks admission action span and empty evidence", () => {
        // 기본 입력과 위험성 입력 준비
        const record = fixture();
        const action = pushing(record);
        const risk = riskInput("CARELESS");
        // 승인 불일치 확인
        const badAdmission = { ...admitted(record, [risk.assertion.id]), recordSha256: "f".repeat(64) };
        expect(riskClaim(record, action, risk, badAdmission)).toMatchObject({
            state: "UNKNOWN",
            reasons: ["ADMISSION_RECORD_MISMATCH"]
        });
        // 소속 행위 불일치 확인
        const forgedAction = { ...action, startMs: 100 };
        expect(riskClaim(record, forgedAction, risk, admitted(record, [risk.assertion.id]))).toMatchObject({
            state: "UNKNOWN",
            reasons: ["ASSERTION_ACTION_MISMATCH"]
        });
        // 근거 누락 확인
        const emptyEvidenceRisk = riskInput("CARELESS");
        emptyEvidenceRisk.assertion.evidenceIds = [];
        expect(
            riskClaim(record, action, emptyEvidenceRisk, admitted(record, [emptyEvidenceRisk.assertion.id]))
        ).toMatchObject({
            state: "UNKNOWN",
            reasons: ["EVIDENCE_MISSING"]
        });
        // 행위 구간 밖 근거 확인
        record.segments[0]!.endMs = 2000;
        record.evidence = [
            ...record.evidence,
            { ...record.evidence[0]!, id: "e-outside", startMs: 1200, endMs: 1800 }
        ];
        const outsideRisk = riskInput("CARELESS");
        outsideRisk.assertion.evidenceIds = ["e-outside"];
        expect(
            riskClaim(record, action, outsideRisk, admitted(record, [outsideRisk.assertion.id]))
        ).toMatchObject({
            state: "UNKNOWN",
            reasons: ["EVIDENCE_OUTSIDE_ACTION"]
        });
    });
});
