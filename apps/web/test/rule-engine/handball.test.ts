// 핸드볼 규정 평가와 정상 속도 고의성 및 득점 분기와 골키퍼 예외 검증 시험
import { describe, expect, it } from "vitest";
import { ruleSet } from "@replay/rule-data";
import { incidentPublic } from "../../src/rules/engine/incidents/holding";
import { handballVerdict, type HandballActorRole } from "../../src/rules/engine/incidents/handball";
import { incidentDigest } from "../../src/rules/engine/incidents/evidence";
import type { IncidentAssertion, IncidentRecordV1 } from "../../src/shared/incident";
import { incidentAssertion, incidentFixture } from "../fixtures/incident";

// 검증용 핸드볼 사건 입력 구성
const fixture = (): IncidentRecordV1 => {
    // 기본 사건 입력 준비
    const record = incidentFixture();
    // 적용 규정 판본 설정
    record.match.ifabVersionId = "ifab-2025-26";
    // 기본 행위 참조
    const first = record.actions[0]!;
    // 대상 없는 핸드볼 행위 관측 묶음으로 교체
    record.actions = [
        {
            ...first,
            type: "HAND_ARM_BALL_CONTACT",
            targetActorId: null,
            context: {
                ...first.context,
                targetIsPlayer: incidentAssertion("action-1.context.targetIsPlayer", "NOT_APPLICABLE"),
                opponents: incidentAssertion("action-1.context.opponents", "NOT_APPLICABLE")
            },
            observations: {
                actionObserved: incidentAssertion("action-1.observations.actionObserved"),
                ballHandArmContact: incidentAssertion("action-1.observations.ballHandArmContact"),
                armMovesTowardBall: incidentAssertion(
                    "action-1.observations.armMovesTowardBall",
                    "REFUTED"
                ),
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
        }
    ];
    // 핸드볼 사건 입력 반환
    return record;
};

// 검증용 핸드볼 행위 조회
const handball = (record: IncidentRecordV1) => {
    // 첫 번째 행위 참조
    const action = record.actions[0]!;
    // 핸드볼 행위 유형 확인
    if (action.type !== "HAND_ARM_BALL_CONTACT") throw new Error("fixture-type");
    // 핸드볼 행위 반환
    return action;
};

// 검증용 승인 구성
const admitted = (record: IncidentRecordV1) => ({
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
        ...record.links.map((link) => link.assessment.id)
    ]),
    evidenceHashes: new Map(
        record.evidence.map((evidence) => [evidence.id, evidence.contentSha256])
    )
});

// 검증용 핸드볼 평가 실행
const verdict = (
    record = fixture(),
    options: Readonly<{
        actorRole?: HandballActorRole | null | undefined;
        opponentTeamId?: string | null | undefined;
    }> = {}
) =>
    handballVerdict(record, "action-1", {
        rules: ruleSet("ifab-2025-26")!,
        admission: admitted(record),
        ...options
    });

// 검증용 사실 상태 변경
const variant = (fact: IncidentAssertion, state: IncidentAssertion["state"]) => {
    // 사실 상태 갱신
    fact.state = state;
    // 미확인 또는 비적용 상태 사유 설정
    fact.reasons = state === "UNKNOWN" || state === "NOT_APPLICABLE" ? ["MISSING_VIEW"] : [];
};

describe("handball question-specific conclusions", () => {
    it.each(["ifab-2025-26", "ifab-2026-27"])(
        "explicit %s reference selection for deliberate handball",
        (version) => {
            // 정상 속도 고의적 핸드볼 입력 준비
            const record = fixture();
            record.match.ifabVersionId = version;
            variant(handball(record).observations.armMovesTowardBall, "CONFIRMED");
            // 판본별 핸드볼 평가 실행
            const result = handballVerdict(record, "action-1", {
                rules: ruleSet(version)!,
                admission: admitted(record)
            });
            // 평가기 판본과 범위 확인
            expect(result.evaluatorVersion).toBe("handball-criteria-v1");
            expect(result.scope).toBe("HANDBALL_ONLY");
            // 위험성 비적용과 성립 및 재개 완료 확인
            expect(result.conclusions.risk).toMatchObject({
                status: "NOT_APPLICABLE",
                value: null,
                reasonCodes: ["SEVERITY_NOT_A_HANDBALL_ESTABLISHMENT_CONDITION"]
            });
            expect(result.conclusions.offence).toMatchObject({
                status: "COMPLETED",
                value: "HANDBALL_OFFENCE"
            });
            expect(result.conclusions.restart).toMatchObject({
                status: "COMPLETED",
                value: { type: "DIRECT_FREE_KICK", beneficiaryTeamId: "team-2" }
            });
            // 인용 판본 일치 및 중복 없음 확인
            expect(
                result.conclusions.offence.citations.every(
                    (citation) => `ifab-${citation.edition}` === version
                )
            ).toBe(true);
            const offenceIds = result.conclusions.offence.citations.map((item) => item.ruleId);
            expect(new Set(offenceIds).size).toBe(offenceIds.length);
            const restartIds = result.conclusions.restart.citations.map((item) => item.ruleId);
            expect(new Set(restartIds).size).toBe(restartIds.length);
            expect(restartIds.some((ruleId) => ruleId.includes("continuing-holding"))).toBe(false);
        }
    );

    it("non-handball action out-of-scope", () => {
        // 잡기 기본 입력 준비
        const record = incidentFixture();
        record.match.ifabVersionId = "ifab-2025-26";
        // 핸드볼 평가기 호출
        const result = handballVerdict(record, "action-1", {
            rules: ruleSet("ifab-2025-26")!,
            admission: admitted(record)
        });
        // 평가기 범위와 미지원 결론 확인
        expect(result.evaluatorVersion).toBe("handball-criteria-v1");
        expect(result.scope).toBe("HANDBALL_ONLY");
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
            handballVerdict({} as IncidentRecordV1, "action-1", { rules, admission })
        ).toThrow("INCIDENT_RECORD_INVALID");
        // 없는 행위 식별자 거절 확인
        expect(() => handballVerdict(record, "missing-action", { rules, admission })).toThrow(
            "INCIDENT_ACTION_NOT_FOUND"
        );
    });

    it("precondition mismatch and unverified context holds", () => {
        // 사건 입력과 승인 불일치 확인
        const record = fixture();
        const staleAdmission = admitted(record);
        variant(handball(record).observations.ballHandArmContact, "REFUTED");
        expect(
            handballVerdict(record, "action-1", {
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
            handballVerdict(mixed, "action-1", {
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

    it.each(["actorIsPlayer", "ballInPlay"] as const)(
        "missing scope context %s hold",
        (key) => {
            // 범위 문맥 미확인 입력 준비
            const record = fixture();
            variant(handball(record).context[key], "UNKNOWN");
            // 보류 결론과 누락 사실 확인
            const result = verdict(record);
            expect(result.conclusions.offence).toMatchObject({
                status: "UNDETERMINED",
                reasonCodes: ["HANDBALL_CONTEXT_UNDETERMINED"],
                missingFacts: [handball(record).context[key].id]
            });
            expect(result.conclusions.restart.status).toBe("UNDETERMINED");
        }
    );

    it("missing actionObserved scope hold", () => {
        // 행위 관측 미확인 입력 준비
        const record = fixture();
        variant(handball(record).observations.actionObserved, "UNKNOWN");
        // 보류 결론과 누락 사실 확인
        const result = verdict(record);
        expect(result.conclusions.offence).toMatchObject({
            status: "UNDETERMINED",
            reasonCodes: ["HANDBALL_CONTEXT_UNDETERMINED"],
            missingFacts: [handball(record).observations.actionObserved.id]
        });
    });

    it.each(["actorIsPlayer", "ballInPlay"] as const)(
        "refuted scope %s unsupported",
        (key) => {
            // 범위 밖 부정 사실 입력 준비
            const record = fixture();
            variant(handball(record).context[key], "REFUTED");
            // 범위 밖 미지원 결론 확인
            const result = verdict(record);
            expect(result.conclusions.offence).toMatchObject({
                status: "UNSUPPORTED",
                value: null,
                reasonCodes: ["OUTSIDE_IN_PLAY_HANDBALL_SCOPE"]
            });
            expect(result.conclusions.restart).toMatchObject({
                status: "UNSUPPORTED",
                value: null,
                reasonCodes: ["OUTSIDE_IN_PLAY_HANDBALL_SCOPE"]
            });
        }
    );

    it.each(["directGoalByActor", "immediateGoalByActor"] as const)(
        "refuted ballHandArmContact with confirmed %s observation conflict",
        (key) => {
            // 비접촉과 접촉 득점 동시 확인 입력 준비
            const record = fixture();
            const action = handball(record);
            variant(action.observations.ballHandArmContact, "REFUTED");
            variant(action.observations[key], "CONFIRMED");
            // 핸드볼 평가 실행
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
                        factId: action.observations.ballHandArmContact.id,
                        reasons: ["OBSERVATION_CONFLICT"]
                    }),
                    expect.objectContaining({
                        factId: action.observations[key].id,
                        reasons: ["OBSERVATION_CONFLICT"]
                    })
                ])
            );
            // 공개 투영 비어 있음 확인
            expect(incidentPublic(result).conclusions).toEqual([]);
        }
    );

    it.each(["UNADMITTED", "BAD_HASH", "SHORT_CLIP"])(
        "non-conflicting %s directGoalByActor with refuted ballHandArmContact",
        (mode) => {
            // 비접촉과 미검증 득점 주장 입력 준비
            const record = fixture();
            const action = handball(record);
            variant(action.observations.ballHandArmContact, "REFUTED");
            variant(action.observations.directGoalByActor, "CONFIRMED");
            record.evidence = [
                ...record.evidence,
                {
                    ...record.evidence[0]!,
                    id: "goal-proof",
                    endMs: mode === "SHORT_CLIP" ? 100 : 1000
                }
            ];
            action.observations.directGoalByActor.evidenceIds = ["goal-proof"];
            const admission = admitted(record);
            if (mode === "UNADMITTED") {
                admission.factIds.delete(action.observations.directGoalByActor.id);
            }
            if (mode === "BAD_HASH") admission.evidenceHashes.delete("goal-proof");
            // 미검증 득점 주장은 상충으로 보지 않고 핸드볼 불성립 완료 확인
            const result = handballVerdict(record, action.id, {
                rules: ruleSet("ifab-2025-26")!,
                admission
            });
            expect(result.conclusions.offence).toMatchObject({
                status: "COMPLETED",
                value: "NO_HANDBALL_OFFENCE"
            });
        }
    );

    it("refuted ballHandArmContact completes no handball offence", () => {
        // 비접촉 확인 입력 준비
        const record = fixture();
        variant(handball(record).observations.ballHandArmContact, "REFUTED");
        // 핸드볼 불성립 완료와 재개 비적용 확인
        const result = verdict(record);
        expect(result.conclusions.offence).toMatchObject({
            status: "COMPLETED",
            value: "NO_HANDBALL_OFFENCE"
        });
        expect(result.conclusions.risk).toMatchObject({
            status: "NOT_APPLICABLE",
            reasonCodes: ["SEVERITY_NOT_A_HANDBALL_ESTABLISHMENT_CONDITION"]
        });
        expect(result.conclusions.restart).toMatchObject({
            status: "NOT_APPLICABLE",
            value: null,
            reasonCodes: ["NO_HANDBALL_OFFENCE_TO_RESTART"]
        });
        expect(result.conclusions.disciplinary.status).toBe("UNSUPPORTED");
    });

    it.each(["UNKNOWN", "NOT_APPLICABLE"] as const)(
        "unknown ballHandArmContact %s holds as contact undetermined",
        (state) => {
            // 접촉 미확인 입력 준비
            const record = fixture();
            variant(handball(record).observations.ballHandArmContact, state);
            // 접촉 미확인 보류 확인
            const result = verdict(record);
            expect(result.conclusions.offence).toMatchObject({
                status: "UNDETERMINED",
                reasonCodes: ["HANDBALL_CONTACT_UNDETERMINED"],
                missingFacts: [handball(record).observations.ballHandArmContact.id]
            });
            expect(result.conclusions.restart.status).toBe("UNDETERMINED");
        }
    );

    it("contact-only holds as unnatural body unverified", () => {
        // 접촉만 확인되고 나머지 관측이 미확인인 입력 준비
        const record = fixture();
        const action = handball(record);
        variant(action.observations.armMovesTowardBall, "UNKNOWN");
        variant(action.observations.directGoalByActor, "UNKNOWN");
        variant(action.observations.immediateGoalByActor, "UNKNOWN");
        // 부자연스러운 신체 확대 미검증 보류 확인
        const result = verdict(record);
        expect(result.conclusions.offence).toMatchObject({
            status: "UNDETERMINED",
            value: null,
            reasonCodes: ["HANDBALL_UNNATURAL_BODY_UNVERIFIED"],
            missingFacts: [
                action.observations.armMovesTowardBall.id,
                action.observations.armPositionObserved.id,
                action.observations.bodyMotionObserved.id,
                action.observations.directGoalByActor.id,
                action.observations.immediateGoalByActor.id
            ]
        });
        expect(result.conclusions.restart.status).toBe("UNDETERMINED");
        expect(incidentPublic(result).conclusions).toEqual([]);
    });

    it("confirmed armPositionObserved and bodyMotionObserved with refuted armMovesTowardBall still holds", () => {
        // 팔 위치와 신체 동작 관측 확인 및 고의 움직임 부정 입력 준비
        const record = fixture();
        const action = handball(record);
        variant(action.observations.armMovesTowardBall, "REFUTED");
        variant(action.observations.armPositionObserved, "CONFIRMED");
        variant(action.observations.bodyMotionObserved, "CONFIRMED");
        // 자동 성립과 자동 면책 모두 금지되고 보류 유지 확인
        const result = verdict(record);
        expect(result.conclusions.offence).toMatchObject({
            status: "UNDETERMINED",
            value: null,
            reasonCodes: ["HANDBALL_UNNATURAL_BODY_UNVERIFIED"],
            missingFacts: []
        });
        expect(result.conclusions.restart).toMatchObject({
            status: "UNDETERMINED",
            reasonCodes: ["HANDBALL_UNNATURAL_BODY_UNVERIFIED"]
        });
        expect(incidentPublic(result).conclusions).toEqual([]);
    });

    it("deliberate armMovesTowardBall rejected on SLOW playbackSpeed and confirmed on NORMAL", () => {
        // 슬로모션 구간에서 고의적 팔 움직임 확인 입력 준비
        const slowRecord = fixture();
        slowRecord.segments[0]!.playbackSpeed = "SLOW";
        variant(handball(slowRecord).observations.armMovesTowardBall, "CONFIRMED");
        // 슬로모션 고의성 거절 및 비공개 진단 기록 확인
        const slowResult = verdict(slowRecord);
        expect(slowResult.conclusions.offence).toMatchObject({
            status: "UNDETERMINED",
            value: null,
            reasonCodes: ["HANDBALL_UNNATURAL_BODY_UNVERIFIED"]
        });
        expect(slowResult.conclusions.offence.status).toBe("UNDETERMINED");
        expect(slowResult.factDiagnostics).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    factId: handball(slowRecord).observations.armMovesTowardBall.id,
                    state: "UNKNOWN",
                    temporal: true,
                    reasons: ["NORMAL_SPEED_REQUIRED"]
                })
            ])
        );
        expect(incidentPublic(slowResult).conclusions).toEqual([]);
        expect(JSON.stringify(incidentPublic(slowResult))).not.toContain("NORMAL_SPEED_REQUIRED");
        // 정상 속도 구간에서 동일 입력 평가 시 핸드볼 성립 확인
        const normalRecord = fixture();
        variant(handball(normalRecord).observations.armMovesTowardBall, "CONFIRMED");
        const normalResult = verdict(normalRecord);
        expect(normalResult.conclusions.offence).toMatchObject({
            status: "COMPLETED",
            value: "HANDBALL_OFFENCE"
        });
        expect(
            normalResult.conclusions.offence.citations.some((citation) =>
                citation.ruleId.includes("var-3-replay-speed")
            )
        ).toBe(true);
        expect(normalResult.conclusions.restart).toMatchObject({
            status: "COMPLETED",
            value: { type: "DIRECT_FREE_KICK", beneficiaryTeamId: "team-2" }
        });
        // 단일 프레임 근거는 시간 구간 부족으로 고의적 핸드볼 거절 확인
        const frameRecord = fixture();
        frameRecord.evidence[0]!.kind = "FRAME";
        frameRecord.evidence[0]!.startMs = 500;
        frameRecord.evidence[0]!.endMs = 500;
        variant(handball(frameRecord).observations.armMovesTowardBall, "CONFIRMED");
        const frameResult = verdict(frameRecord);
        expect(frameResult.conclusions.offence.status).toBe("UNDETERMINED");
        // 구간 일부만 덮는 짧은 클립은 고의적 팔 움직임에서 시간 구간 부족 거절 확인
        const shortClipRecord = fixture();
        shortClipRecord.evidence = [
            ...shortClipRecord.evidence,
            { ...shortClipRecord.evidence[0]!, id: "short-arm", endMs: 400 }
        ];
        variant(handball(shortClipRecord).observations.armMovesTowardBall, "CONFIRMED");
        handball(shortClipRecord).observations.armMovesTowardBall.evidenceIds = ["short-arm"];
        const shortResult = verdict(shortClipRecord);
        expect(shortResult.conclusions.offence).toMatchObject({
            status: "UNDETERMINED",
            reasonCodes: ["HANDBALL_UNNATURAL_BODY_UNVERIFIED"]
        });
        expect(shortResult.factDiagnostics).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    factId: handball(shortClipRecord).observations.armMovesTowardBall.id,
                    state: "UNKNOWN",
                    temporal: true,
                    reasons: ["TEMPORAL_COVERAGE_INSUFFICIENT"]
                })
            ])
        );
    });

    it("linked normal-speed replay clip satisfies deliberate armMovesTowardBall", () => {
        // 슬로모션 원본과 연결된 정상 속도 리플레이 클립 구성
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
        variant(handball(record).observations.armMovesTowardBall, "CONFIRMED");
        handball(record).observations.armMovesTowardBall.evidenceIds = ["e2"];
        // 연결된 정상 속도 근거로 고의적 핸드볼 성립 확인
        const result = verdict(record);
        expect(result.conclusions.offence).toMatchObject({
            status: "COMPLETED",
            value: "HANDBALL_OFFENCE"
        });
    });

    it.each(["directGoalByActor", "immediateGoalByActor"] as const)(
        "attacker %s strict liability establishes handball even when accidental and even for goalkeeper",
        (key) => {
            // 우발적 접촉 및 골키퍼 역할과 자기 페널티 지역 내부 상태에서의 직접 또는 직후 득점 입력 준비
            const record = fixture();
            const action = handball(record);
            variant(action.observations.armMovesTowardBall, "REFUTED");
            variant(action.observations[key], "CONFIRMED");
            // 일반 공격자 우발적 득점 핸드볼 성립과 득점 조항 인용 확인
            const outfield = verdict(record, { actorRole: "player" });
            expect(outfield.conclusions.offence).toMatchObject({
                status: "COMPLETED",
                value: "HANDBALL_OFFENCE"
            });
            expect(
                outfield.conclusions.offence.citations.some((citation) =>
                    citation.ruleId.includes("handball-goal")
                )
            ).toBe(true);
            expect(outfield.conclusions.restart).toMatchObject({
                status: "COMPLETED",
                value: { type: "DIRECT_FREE_KICK", beneficiaryTeamId: "team-2" }
            });
            // 골키퍼라도 득점 분기가 골키퍼 구역 예외보다 우선 적용됨 확인
            const keeperRecord = structuredClone(record);
            variant(handball(keeperRecord).context.insideOwnPenaltyArea, "CONFIRMED");
            const keeper = verdict(keeperRecord, { actorRole: "goalkeeper" });
            expect(keeper.conclusions.offence).toMatchObject({
                status: "COMPLETED",
                value: "HANDBALL_OFFENCE"
            });
            expect(
                keeper.conclusions.offence.citations.some((citation) =>
                    citation.ruleId.includes("handball-goal")
                )
            ).toBe(true);
        }
    );

    it("goalkeeper inside own penalty area returns unsupported", () => {
        // 골키퍼 자기 페널티 지역 내부 핸들링 입력 준비
        const record = fixture();
        variant(handball(record).context.insideOwnPenaltyArea, "CONFIRMED");
        variant(handball(record).observations.armMovesTowardBall, "CONFIRMED");
        // 별도 골키퍼 규정 미지원 반환 확인
        const result = verdict(record, { actorRole: "goalkeeper" });
        expect(result.conclusions.offence).toMatchObject({
            status: "UNSUPPORTED",
            value: null,
            reasonCodes: ["GOALKEEPER_OWN_AREA_HANDLING_SEPARATE_RULE"]
        });
        expect(result.conclusions.restart).toMatchObject({
            status: "UNSUPPORTED",
            value: null,
            reasonCodes: ["GOALKEEPER_OWN_AREA_HANDLING_SEPARATE_RULE"]
        });
        expect(incidentPublic(result).conclusions).toEqual([]);
    });

    it("goalkeeper with unknown penalty area holds as area undetermined", () => {
        // 골키퍼 페널티 지역 위치 미확인 입력 준비
        const record = fixture();
        variant(handball(record).context.insideOwnPenaltyArea, "UNKNOWN");
        variant(handball(record).observations.armMovesTowardBall, "CONFIRMED");
        // 골키퍼 지역 미확인 보류 확인
        const result = verdict(record, { actorRole: "goalkeeper" });
        expect(result.conclusions.offence).toMatchObject({
            status: "UNDETERMINED",
            reasonCodes: ["GOALKEEPER_AREA_UNDETERMINED"],
            missingFacts: [handball(record).context.insideOwnPenaltyArea.id]
        });
        expect(result.conclusions.restart.status).toBe("UNDETERMINED");
    });

    it("goalkeeper outside own penalty area evaluated as outfield player", () => {
        // 자기 페널티 지역 외부 골키퍼 고의적 핸드볼 입력 준비
        const record = fixture();
        variant(handball(record).context.insideOwnPenaltyArea, "REFUTED");
        variant(handball(record).observations.armMovesTowardBall, "CONFIRMED");
        // 일반 선수와 동일하게 핸드볼 반칙과 직접 프리킥 성립 확인
        const result = verdict(record, { actorRole: "goalkeeper" });
        expect(result.conclusions.offence).toMatchObject({
            status: "COMPLETED",
            value: "HANDBALL_OFFENCE"
        });
        expect(result.conclusions.restart).toMatchObject({
            status: "COMPLETED",
            value: { type: "DIRECT_FREE_KICK", beneficiaryTeamId: "team-2" }
        });
    });

    it("defender deliberate handball inside own penalty area completes penalty kick", () => {
        // 수비자 자기 페널티 지역 내부 고의적 핸드볼 입력 준비
        const record = fixture();
        variant(handball(record).context.insideOwnPenaltyArea, "CONFIRMED");
        variant(handball(record).observations.armMovesTowardBall, "CONFIRMED");
        // 페널티킥 재개 완료 확인
        const result = verdict(record, { actorRole: "player" });
        expect(result.conclusions.offence).toMatchObject({
            status: "COMPLETED",
            value: "HANDBALL_OFFENCE"
        });
        expect(result.conclusions.restart).toMatchObject({
            status: "COMPLETED",
            value: { type: "PENALTY_KICK", beneficiaryTeamId: "team-2" }
        });
    });

    it.each([undefined, null, "UNKNOWN" as const])(
        "inside own penalty area with %s actorRole holds instead of concluding PK foul",
        (actorRole) => {
            // 자기 페널티 지역 내부에서 역할 미확인 고의 핸들링 입력 준비
            const record = fixture();
            variant(handball(record).context.insideOwnPenaltyArea, "CONFIRMED");
            variant(handball(record).observations.armMovesTowardBall, "CONFIRMED");
            // 골키퍼 예외 배제 불가로 성립과 재개 모두 보류 확인
            const result = verdict(record, { actorRole });
            expect(result.conclusions.offence).toMatchObject({
                status: "UNDETERMINED",
                value: null,
                reasonCodes: ["HANDBALL_ACTOR_ROLE_UNDETERMINED"]
            });
            expect(result.conclusions.restart).toMatchObject({
                status: "UNDETERMINED",
                value: null,
                reasonCodes: ["HANDBALL_ACTOR_ROLE_UNDETERMINED"]
            });
            expect(incidentPublic(result).conclusions).toEqual([]);
        }
    );

    it("beneficiary team resolution with explicit opponentTeamId and failure guards", () => {
        // 단일 인물 사건에 명시적 상대 팀 식별자 제공 시 수혜 팀 확정 확인
        const singleActor = fixture();
        singleActor.actors = [singleActor.actors[0]!];
        variant(handball(singleActor).observations.armMovesTowardBall, "CONFIRMED");
        const resolved = verdict(singleActor, { opponentTeamId: "team-2" });
        expect(resolved.conclusions.restart).toMatchObject({
            status: "COMPLETED",
            value: { type: "DIRECT_FREE_KICK", beneficiaryTeamId: "team-2" }
        });
        // 단일 인물 사건에 상대 팀 식별자 부재 시 수혜 팀 보류 확인
        const missing = verdict(singleActor);
        expect(missing.conclusions.offence.status).toBe("COMPLETED");
        expect(missing.conclusions.restart).toMatchObject({
            status: "UNDETERMINED",
            reasonCodes: ["BENEFICIARY_TEAM_UNDETERMINED"],
            missingFacts: [singleActor.actors[0]!.teamAssignment.id]
        });
        // 위반 팀과 동일한 상대 팀 식별자 전달 시 수혜 팀 보류 확인
        const deliberateSameTeam = fixture();
        variant(handball(deliberateSameTeam).observations.armMovesTowardBall, "CONFIRMED");
        const blockedSame = verdict(deliberateSameTeam, { opponentTeamId: "team-1" });
        expect(blockedSame.conclusions.offence.status).toBe("COMPLETED");
        expect(blockedSame.conclusions.restart).toMatchObject({
            status: "UNDETERMINED",
            reasonCodes: ["BENEFICIARY_TEAM_UNDETERMINED"]
        });
        // 다른 인물 팀 배정이 미승인일 때 수혜 팀 보류 확인
        const unadmittedOther = fixture();
        variant(handball(unadmittedOther).observations.armMovesTowardBall, "CONFIRMED");
        const otherAdmission = admitted(unadmittedOther);
        otherAdmission.factIds.delete(unadmittedOther.actors[1]!.teamAssignment.id);
        const blockedUnadmitted = handballVerdict(unadmittedOther, "action-1", {
            rules: ruleSet("ifab-2025-26")!,
            admission: otherAdmission
        });
        expect(blockedUnadmitted.conclusions.offence.status).toBe("COMPLETED");
        expect(blockedUnadmitted.conclusions.restart).toMatchObject({
            status: "UNDETERMINED",
            reasonCodes: ["BENEFICIARY_TEAM_UNDETERMINED"]
        });
        // 행위자 소속 팀 미확인 시 외부 상대 팀 식별자 있어도 수혜 팀 보류 확인
        const unknownActorTeam = fixture();
        unknownActorTeam.actors[0]!.teamId = null;
        variant(unknownActorTeam.actors[0]!.teamAssignment, "UNKNOWN");
        variant(handball(unknownActorTeam).observations.armMovesTowardBall, "CONFIRMED");
        const blockedUnknown = verdict(unknownActorTeam, { opponentTeamId: "team-2" });
        expect(blockedUnknown.conclusions.offence.status).toBe("COMPLETED");
        expect(blockedUnknown.conclusions.restart).toMatchObject({
            status: "UNDETERMINED",
            reasonCodes: ["BENEFICIARY_TEAM_UNDETERMINED"]
        });
        // 복수 상대 팀 후보가 모호한 경우 수혜 팀 보류 확인
        const ambiguous = fixture();
        ambiguous.actors = [
            ...ambiguous.actors,
            {
                id: "actor-3",
                tracklets: [{ segmentId: "s1", continuityId: "continuity-3", trackId: "track-3" }],
                teamId: "team-3",
                teamAssignment: incidentAssertion("actor-3.team")
            }
        ];
        variant(handball(ambiguous).observations.armMovesTowardBall, "CONFIRMED");
        const blockedAmbiguous = verdict(ambiguous);
        expect(blockedAmbiguous.conclusions.offence.status).toBe("COMPLETED");
        expect(blockedAmbiguous.conclusions.restart).toMatchObject({
            status: "UNDETERMINED",
            reasonCodes: ["BENEFICIARY_TEAM_UNDETERMINED"]
        });
    });

    it("unknown restart fact and advantage and multi-action block restart only", () => {
        // 재개 문맥 사실 미확인 시 성립 완료 및 재개 보류 확인
        const unknownRestart = fixture();
        variant(handball(unknownRestart).observations.armMovesTowardBall, "CONFIRMED");
        variant(handball(unknownRestart).context.insideOwnPenaltyArea, "UNKNOWN");
        const unknownResult = verdict(unknownRestart);
        expect(unknownResult.conclusions.offence.status).toBe("COMPLETED");
        expect(unknownResult.conclusions.restart).toMatchObject({
            status: "UNDETERMINED",
            reasonCodes: ["RESTART_FACTS_UNDETERMINED"]
        });
        // 어드밴티지 적용 시 성립 완료 및 재개 미지원 확인
        const advantage = fixture();
        variant(handball(advantage).observations.armMovesTowardBall, "CONFIRMED");
        variant(handball(advantage).context.advantageApplied, "CONFIRMED");
        const advantageResult = verdict(advantage);
        expect(advantageResult.conclusions.offence.status).toBe("COMPLETED");
        expect(advantageResult.conclusions.restart).toMatchObject({
            status: "UNSUPPORTED",
            reasonCodes: ["RESTART_CONTEXT_REQUIRES_SEPARATE_EVALUATOR"]
        });
        // 다중 승인 행위 사건 시 성립 완료 및 재개 미지원 확인
        const multi = fixture();
        variant(handball(multi).observations.armMovesTowardBall, "CONFIRMED");
        const second = structuredClone(handball(multi));
        second.id = "action-2";
        for (const fact of [
            ...Object.values(second.context),
            ...Object.values(second.observations)
        ]) {
            fact.id = fact.id.replace("action-1", "action-2");
        }
        multi.actions = [...multi.actions, second];
        const multiResult = verdict(multi);
        expect(multiResult.conclusions.offence.status).toBe("COMPLETED");
        expect(multiResult.conclusions.restart).toMatchObject({
            status: "UNSUPPORTED",
            reasonCodes: ["MULTI_ACTION_RESTART_SELECTION_UNSUPPORTED"]
        });
    });

    it("incidentPublic exposes offence and restart only while hiding diagnostics", () => {
        // 완료된 핸드볼 평가의 공개 투영 확인
        const record = fixture();
        variant(handball(record).observations.armMovesTowardBall, "CONFIRMED");
        const projection = incidentPublic(verdict(record));
        expect(projection.conclusions.map((item) => item.question)).toEqual(["offence", "restart"]);
        expect(projection.notAssessed).toEqual([
            "risk",
            "disciplinary",
            "originalDecisionComparison",
            "varIntervention"
        ]);
        expect(projection).not.toHaveProperty("factDiagnostics");
        expect(JSON.stringify(projection)).not.toContain("MODEL_ESTIMATE");
    });
});
