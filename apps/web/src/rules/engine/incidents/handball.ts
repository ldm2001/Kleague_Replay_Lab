// 규정과 사건 관측 및 질문별 평가 자료형과 사건 구조 검증 기능 가져오기
import {
    incidentRecordData,
    type ConceptKey,
    type IncidentAssertion,
    type IncidentConclusion,
    type IncidentEvaluationV1,
    type IncidentFactDiagnostic,
    type IncidentRecordV1,
    type RuleCitation,
    type RuleSet
} from "@replay/shared-types";
// 사실 승인과 영상 근거 기능 가져오기
import {
    admissionMatch,
    incidentClaim,
    incidentDigest,
    type IncidentAdmission,
    type IncidentAssertionRead
} from "./evidence";

// 완료하지 못한 평가 상태의 자료 구조 정의
type PendingState = "UNDETERMINED" | "UNSUPPORTED" | "NOT_APPLICABLE";

// 핸드볼 행위자 역할 구분 자료 구조 정의
export type HandballActorRole = "player" | "goalkeeper" | "referee" | "UNKNOWN";

// 미완료 결론 구성
const pending = (
    status: PendingState,
    reason: string,
    missingFacts: readonly string[] = [],
    citations: readonly RuleCitation[] = []
): IncidentConclusion<never> => ({
    // 현재 처리 상태 기록
    status,
    // 값 기록
    value: null,
    // 처리 상태를 설명하는 사유 코드 기록
    reasonCodes: [reason],
    // 결론에 필요한 미확인 사실 목록 기록
    missingFacts,
    // 결론에 연결된 규정 인용 기록
    citations
});

// 중복 값 제거
const unique = <T>(values: readonly T[]): T[] => [...new Set(values)];

// 규정 식별자 기준 중복 인용 제거
const ruleCitations = (citations: readonly RuleCitation[]): RuleCitation[] => {
    // 이미 포함한 규정 식별자 집합 생성
    const seen = new Set<string>();
    // 처음 등장한 규정 인용만 유지
    return citations.filter((citation) => {
        // 중복 규정 인용 제외
        if (seen.has(citation.ruleId)) return false;
        // 규정 식별자 기록
        seen.add(citation.ruleId);
        // 신규 규정 인용 유지
        return true;
    });
};

// 완료 결론 구성
const completed = <T,>(
    value: T,
    reads: readonly IncidentAssertionRead[],
    citations: readonly RuleCitation[]
): IncidentConclusion<T> => ({
    // 현재 처리 상태 기록
    status: "COMPLETED",
    // 값 기록
    value,
    // 검증에 사용한 사실 식별자 목록 기록
    factIds: unique(reads.flatMap((read) => read.factIds)),
    // 연결된 증거 식별자 목록 기록
    evidenceIds: unique(reads.flatMap((read) => read.evidenceIds)),
    // 결론에 연결된 규정 인용 기록
    citations
});

// 핸드볼 성립과 재개 평가
export const handballVerdict = (
    record: IncidentRecordV1,
    actionId: string,
    input: Readonly<{
        rules: RuleSet;
        admission: IncidentAdmission;
        actorRole?: HandballActorRole | null | undefined;
        opponentTeamId?: string | null | undefined;
    }>
): IncidentEvaluationV1 => {
    // 사건 자료 구조 오류 시 오류로 처리 중단
    if (!incidentRecordData(record)) throw new Error("INCIDENT_RECORD_INVALID");
    // 현재 평가할 행위 조회
    const action = record.actions.find((item) => item.id === actionId);
    // 요청한 행위 누락 시 오류로 처리 중단
    if (!action) throw new Error("INCIDENT_ACTION_NOT_FOUND");
    // 공개하지 않을 사실별 검사 기록 초기화
    const diagnostics: IncidentFactDiagnostic[] = [];
    // 현재까지 계산한 결과 구성
    const result: IncidentEvaluationV1 = {
        // 전송 자료의 구조 버전 기록
        schemaVersion: "incident-evaluation-v1",
        // 판정 계산기의 버전 기록
        evaluatorVersion: "handball-criteria-v1",
        // 경합 사건 식별자 기록
        incidentId: record.incidentId,
        // 사건 안의 행위 식별자 기록
        actionId,
        // 원본 영상의 내용 해시 기록
        sourceSha256: record.sourceSha256,
        // 전체 사건 내용에 결합된 해시 기록
        recordSha256: incidentDigest(record),
        // 실제로 적용한 규정 판본 식별자 기록
        ruleVersionId: record.match.ifabVersionId,
        // 현재 평가 범위 기록
        scope: "HANDBALL_ONLY",
        // 사실별 비공개 검사 결과 기록
        factDiagnostics: diagnostics,
        // 질문별로 분리된 규정 결론의 미지원 상태 초기화
        conclusions: {
            // 해당 유형의 반칙 성립 결론의 미지원 상태 초기화
            offence: pending("UNSUPPORTED", "ACTION_EVALUATOR_UNSUPPORTED"),
            // 행위 위험성의 규정상 평가의 미지원 상태 초기화
            risk: pending("UNSUPPORTED", "RISK_EVALUATOR_UNSUPPORTED"),
            // 경기 재개에 관한 결과의 미지원 상태 초기화
            restart: pending("UNSUPPORTED", "ACTION_EVALUATOR_UNSUPPORTED"),
            // 징계에 관한 독립 결과의 미지원 상태 초기화
            disciplinary: pending("UNSUPPORTED", "DISCIPLINARY_EVALUATOR_UNSUPPORTED"),
            // 계산 결과와 원심의 비교 기록
            originalDecisionComparison: pending(
                "UNSUPPORTED",
                "ORIGINAL_DECISION_COMPARISON_UNSUPPORTED"
            ),
            // 비디오 판독 개입에 대한 별도 평가의 미지원 상태 초기화
            varIntervention: pending("UNSUPPORTED", "VAR_EVALUATOR_UNSUPPORTED")
        }
    };
    // 지원하는 핸드볼 유형인지 확인
    if (action.type !== "HAND_ARM_BALL_CONTACT") return result;

    // 성립과 재개 보류
    const pendingPair = (reason: string, missing: readonly string[] = []): IncidentEvaluationV1 => {
        // 해당 유형의 반칙 성립 결론 갱신
        result.conclusions.offence = pending("UNDETERMINED", reason, missing);
        // 경기 재개에 관한 결과 갱신
        result.conclusions.restart = pending("UNDETERMINED", reason, missing);
        // 현재까지 계산한 결과 반환
        return result;
    };
    // 서버 승인과 사건 내용 불일치 시 성립과 재개 보류
    if (!admissionMatch(record, input.admission)) return pendingPair("ADMISSION_RECORD_MISMATCH");
    // 경기와 규정 문맥 미검증 시 성립과 재개 보류
    if (record.match.verification !== "VERIFIED") return pendingPair("RULE_CONTEXT_UNVERIFIED");

    // 규정 출처 확인
    const references = (keys: readonly ConceptKey[]): RuleCitation[] | null => {
        // 요청한 규정별 인용 묶음 구성
        const groups = keys.map((key) => input.rules.citations(key));
        // 필요한 조항 중 인용이 없는 항목이 있는지 확인
        if (groups.some((group) => !group.length)) return null;
        // 결론에 연결된 규정 인용 구성
        const citations = groups.flat();
        // 모든 인용 판본이 맞으면 인용 목록 반환 아니면 빈 값 반환
        return citations.every(
            (citation) =>
                citation.authority === "IFAB" &&
                `ifab-${citation.edition}` === record.match.ifabVersionId
        )
            ? citations
            : null;
    };
    // 핸드볼 성립에 필요한 기본 규정 인용 확인
    const handballCitations = references(["LAW_12_HANDBALL", "LAW_12_IN_PLAY"]);
    // 필요한 규정 조항 또는 판본 누락 시 성립과 재개 보류
    if (!handballCitations) return pendingPair("RULE_CLAUSE_OR_EDITION_UNAVAILABLE");
    // 핸드볼 성립에 행위 강도 등급이 필수 조건이 아님을 기록
    result.conclusions.risk = pending(
        "NOT_APPLICABLE",
        "SEVERITY_NOT_A_HANDBALL_ESTABLISHMENT_CONDITION",
        [],
        handballCitations
    );

    // 사실별 근거 상태 확인
    const assertionState = (fact: IncidentAssertion, temporal = false, normalSpeed = false) => {
        // 개별 사실에 대한 근거 검사 결과 확인
        const outcome = incidentClaim(record, action, fact, input.admission, {
            temporal,
            normalSpeed
        });
        // 같은 사실과 시간 검사 조건이 이미 기록됐는지 확인
        if (!diagnostics.some((item) => item.factId === fact.id && item.temporal === temporal)) {
            // 공개하지 않을 사실별 검사 기록 목록에 현재 항목 추가
            diagnostics.push({
                // 개별 사실 식별자 기록
                factId: fact.id,
                // 현재 확인 상태 기록
                state: outcome.state,
                // 시간 변화 근거가 필요한 질문인지 여부 기록
                temporal,
                // 연결된 증거 식별자 목록 기록
                evidenceIds: outcome.evidenceIds,
                // 확인 불가 또는 차단 사유 목록 기록
                reasons: outcome.reasons
            });
        }
        // 개별 사실에 대한 근거 검사 결과 반환
        return outcome;
    };
    // 해당 행위에 연결된 경기 문맥 참조
    const context = action.context;
    // 핸드볼 관측 묶음 참조
    const obs = action.observations;

    // 핸드볼 성립 후 경기 재개 평가
    const handballRestart = (
        offenceReads: readonly IncidentAssertionRead[],
        offenceRuleCitations: readonly RuleCitation[]
    ): IncidentEvaluationV1 => {
        // 동일 사건의 다른 승인 행위 존재 시 재개 우선순위 보류
        if (
            record.actions.some(
                (other) =>
                    other.id !== action.id &&
                    other.observations.actionObserved.state === "CONFIRMED" &&
                    input.admission.factIds.has(other.observations.actionObserved.id)
            )
        ) {
            // 여러 행위의 재개 우선순위 미지원 사유 기록
            result.conclusions.restart = pending(
                "UNSUPPORTED",
                "MULTI_ACTION_RESTART_SELECTION_UNSUPPORTED"
            );
            // 현재까지 계산한 결과 반환
            return result;
        }
        // 재개 방식에 필요한 규정 인용 확인
        const restartCitations = references([
            "LAW_12_IN_PLAY",
            "LAW_13_BENEFICIARY",
            "LAW_14_PENALTY",
            "LAW_5_ADVANTAGE",
            "LAW_5_MULTIPLE_OFFENCES"
        ]);
        // 재개 규정 조항 또는 판본 누락 시 재개 보류
        if (!restartCitations) {
            // 필요한 규정 조항 또는 판본 누락 사유 기록
            result.conclusions.restart = pending(
                "UNDETERMINED",
                "RESTART_RULE_CLAUSE_OR_EDITION_UNAVAILABLE"
            );
            // 현재까지 계산한 결과 반환
            return result;
        }
        // 재개 판단에 필요한 문맥 사실 목록 구성
        const restartFacts = [
            context.onField,
            context.insideOwnPenaltyArea,
            context.stoppedForThisAction,
            context.advantageApplied,
            context.otherActionInRestartSequence
        ];
        // 재개 문맥 사실의 근거 검사 결과 구성
        const restartReads = restartFacts.map((fact) => assertionState(fact, true));
        // 충족되지 않은 재개 문맥 사실 식별자 목록 구성
        const restartMissing = restartReads.flatMap((read, index) =>
            read.state === "UNKNOWN" || read.state === "NOT_APPLICABLE"
                ? [restartFacts[index]!.id]
                : []
        );
        // 재개 필수 문맥 사실 미확인 시 재개 보류
        if (restartMissing.length) {
            // 재개에 필요한 사실 미확인 사유 기록
            result.conclusions.restart = pending(
                "UNDETERMINED",
                "RESTART_FACTS_UNDETERMINED",
                unique(restartMissing),
                restartCitations
            );
            // 현재까지 계산한 결과 반환
            return result;
        }
        // 재개에 필요한 위치와 중단 및 어드밴티지와 경쟁 행위 상태 분리
        const [onField, inside, stopped, advantage, competing] = restartReads;
        // 별도 평가기가 필요한 재개 조건 분기
        if (
            onField!.state !== "CONFIRMED" ||
            stopped!.state !== "CONFIRMED" ||
            advantage!.state !== "REFUTED" ||
            competing!.state !== "REFUTED"
        ) {
            // 별도 평가가 필요한 재개 상황 사유 기록
            result.conclusions.restart = pending(
                "UNSUPPORTED",
                "RESTART_CONTEXT_REQUIRES_SEPARATE_EVALUATOR",
                [],
                restartCitations
            );
            // 현재까지 계산한 결과 반환
            return result;
        }
        // 행위 주체 조회
        const actor = record.actors.find((item) => item.id === action.actorId)!;
        // 행위자 팀 배정의 근거 상태 확인
        const actorTeam = assertionState(actor.teamAssignment, false);
        // 수혜 팀 판별에 사용한 팀 근거 목록 초기화
        const teamReads: IncidentAssertionRead[] = [actorTeam];
        // 명시된 상대 팀 식별자 정규화
        const opponentTeam = input.opponentTeamId?.trim() || null;
        // 수혜 팀 식별자 초기화
        let beneficiary: string | null = null;
        // 행위자 소속 팀이 확인된 경우에만 위반 팀과 다른 수혜 팀 선택
        if (actorTeam.state === "CONFIRMED" && actor.teamId) {
            // 외부 제공 상대 팀 식별자 우선 확인
            if (opponentTeam) {
                // 위반 팀과 다른 경우에만 수혜 팀 확정
                if (actor.teamId !== opponentTeam) beneficiary = opponentTeam;
            } else {
                // 사건 인물 목록에서 확인된 다른 소속 팀 후보 수집
                const otherTeams = record.actors.flatMap((other) => {
                    // 행위 주체 본인 제외
                    if (other.id === actor.id) return [];
                    // 다른 인물의 팀 배정 근거 상태 확인
                    const read = assertionState(other.teamAssignment, false);
                    // 위반 팀과 다른 확인 팀 후보 반환
                    return read.state === "CONFIRMED" &&
                        other.teamId &&
                        other.teamId !== actor.teamId
                        ? [{ teamId: other.teamId, read }]
                        : [];
                });
                // 고유한 상대 팀 식별자 목록 구성
                const teamIds = unique(otherTeams.map((entry) => entry.teamId));
                // 상대 팀이 단일 팀으로 확정된 경우에만 수혜 팀 선택
                if (teamIds.length === 1) {
                    // 단일 상대 팀 식별자 기록
                    beneficiary = teamIds[0]!;
                    // 상대 팀 근거 목록 추가
                    teamReads.push(...otherTeams.map((entry) => entry.read));
                }
            }
        }
        // 수혜 팀 미확정 시 재개 보류
        if (!beneficiary) {
            // 수혜 팀 미확인 사유 기록
            result.conclusions.restart = pending(
                "UNDETERMINED",
                "BENEFICIARY_TEAM_UNDETERMINED",
                [actor.teamAssignment.id],
                restartCitations
            );
            // 현재까지 계산한 결과 반환
            return result;
        }
        // 경기 재개에 관한 결과 갱신
        result.conclusions.restart = completed(
            {
                // 자료 또는 행위 종류 기록
                type: inside!.state === "CONFIRMED" ? "PENALTY_KICK" : "DIRECT_FREE_KICK",
                // 재개를 부여받는 팀 식별자 기록
                beneficiaryTeamId: beneficiary
            },
            [...offenceReads, ...restartReads, ...teamReads],
            ruleCitations([...offenceRuleCitations, ...restartCitations])
        );
        // 현재까지 계산한 결과 반환
        return result;
    };

    // 행위 관측의 근거 상태 확인
    const actionRead = assertionState(obs.actionObserved);
    // 행위자 선수 여부의 근거 상태 확인
    const playerRead = assertionState(context.actorIsPlayer);
    // 인플레이 여부의 근거 상태 확인
    const inPlayRead = assertionState(context.ballInPlay, true);
    // 평가 범위를 결정하는 확인 상태 목록 구성
    const applicable = [actionRead, playerRead, inPlayRead];
    // 평가 범위에 필요한 원시 사실 구성
    const applicableFacts = [obs.actionObserved, context.actorIsPlayer, context.ballInPlay];
    // 평가 범위를 결정하지 못한 사실 식별자 구성
    const unresolved = applicable.flatMap((read, index) =>
        read.state === "UNKNOWN" || read.state === "NOT_APPLICABLE"
            ? [applicableFacts[index]!.id]
            : []
    );
    // 핸드볼 평가 범위의 문맥 미확인 시 성립과 재개 보류
    if (unresolved.length) return pendingPair("HANDBALL_CONTEXT_UNDETERMINED", unresolved);
    // 평가 범위 밖의 확인된 부정 사실 분기
    if (applicable.some((read) => read.state !== "CONFIRMED")) {
        // 인플레이 핸드볼 평가 범위 밖 사유 기록
        result.conclusions.offence = pending(
            "UNSUPPORTED",
            "OUTSIDE_IN_PLAY_HANDBALL_SCOPE",
            [],
            handballCitations
        );
        // 인플레이 핸드볼 평가 범위 밖 사유 기록
        result.conclusions.restart = pending("UNSUPPORTED", "OUTSIDE_IN_PLAY_HANDBALL_SCOPE");
        // 현재까지 계산한 결과 반환
        return result;
    }
    // 손과 팔의 공 접촉 관측의 근거 상태 확인
    const contact = assertionState(obs.ballHandArmContact, true);
    // 손과 팔 접촉에 의한 직접 득점 관측의 근거 상태 확인
    const directGoal = assertionState(obs.directGoalByActor, true);
    // 손과 팔 접촉 직후 본인 득점 관측의 근거 상태 확인
    const immediateGoal = assertionState(obs.immediateGoalByActor, true);
    // 비접촉 확인과 접촉 득점 확인의 논리 상충 분기
    if (
        contact.state === "REFUTED" &&
        (directGoal.state === "CONFIRMED" || immediateGoal.state === "CONFIRMED")
    ) {
        // 상충 관측 식별자 집합 생성
        const ids = new Set([
            obs.ballHandArmContact.id,
            ...(directGoal.state === "CONFIRMED" ? [obs.directGoalByActor.id] : []),
            ...(immediateGoal.state === "CONFIRMED" ? [obs.immediateGoalByActor.id] : [])
        ]);
        // 공개하지 않을 사실별 검사 기록의 각 항목을 순서대로 검사
        for (const item of diagnostics) {
            // 동일 행위의 관측 근거 상충에 해당하는 경우 사유 기록
            if (ids.has(item.factId)) {
                item.reasons = unique([...item.reasons, "OBSERVATION_CONFLICT"]);
            }
        }
        // 동일 행위의 관측 근거 상충 사유와 함께 결과 반환
        return pendingPair("OBSERVATION_CONFLICT");
    }
    // 손과 팔 접촉 부정 확인 시 핸드볼 불성립 완료
    if (contact.state === "REFUTED") {
        // 핸드볼 불성립 결론 갱신
        result.conclusions.offence = completed(
            "NO_HANDBALL_OFFENCE",
            [...applicable, contact],
            handballCitations
        );
        // 핸드볼 불성립으로 재개 평가 제외 사유 기록
        result.conclusions.restart = pending(
            "NOT_APPLICABLE",
            "NO_HANDBALL_OFFENCE_TO_RESTART",
            [],
            handballCitations
        );
        // 현재까지 계산한 결과 반환
        return result;
    }
    // 손과 팔 접촉 미확인 시 성립과 재개 보류
    if (contact.state !== "CONFIRMED") {
        // 손과 팔 접촉 미확인 사유와 함께 결과 반환
        return pendingPair("HANDBALL_CONTACT_UNDETERMINED", [obs.ballHandArmContact.id]);
    }
    // 공격자 직접 또는 직후 득점은 우발 여부 및 골키퍼 여부와 무관하게 핸드볼 성립
    if (directGoal.state === "CONFIRMED" || immediateGoal.state === "CONFIRMED") {
        // 핸드볼 득점 조항 인용 확인
        const goalCitations = references([
            "LAW_12_HANDBALL",
            "LAW_12_HANDBALL_GOAL",
            "LAW_12_IN_PLAY"
        ]);
        // 필요한 규정 조항 또는 판본 누락 시 성립과 재개 보류
        if (!goalCitations) return pendingPair("RULE_CLAUSE_OR_EDITION_UNAVAILABLE");
        // 득점 분기 성립 판단에 사용한 사실 목록 구성
        const goalReads = [
            ...applicable,
            contact,
            ...(directGoal.state === "CONFIRMED" ? [directGoal] : []),
            ...(immediateGoal.state === "CONFIRMED" ? [immediateGoal] : [])
        ];
        // 핸드볼 반칙 성립 결론 갱신
        result.conclusions.offence = completed("HANDBALL_OFFENCE", goalReads, goalCitations);
        // 핸드볼 재개 평가 결과 반환
        return handballRestart(goalReads, goalCitations);
    }
    // 골키퍼 자기 페널티 지역 외부 확인 근거 보관
    let keeperArea: IncidentAssertionRead | null = null;
    // 골키퍼 행위자의 자기 페널티 지역 예외 관문 확인
    if (input.actorRole === "goalkeeper") {
        // 자기 페널티 지역 내부 여부의 근거 상태 확인
        const insideArea = assertionState(context.insideOwnPenaltyArea, true);
        // 자기 페널티 지역 내부 골키퍼 핸들링은 별도 규정 대상
        if (insideArea.state === "CONFIRMED") {
            // 골키퍼 자기 구역 별도 규정 미지원 사유 기록
            result.conclusions.offence = pending(
                "UNSUPPORTED",
                "GOALKEEPER_OWN_AREA_HANDLING_SEPARATE_RULE",
                [],
                handballCitations
            );
            // 골키퍼 자기 구역 재개 미지원 사유 기록
            result.conclusions.restart = pending(
                "UNSUPPORTED",
                "GOALKEEPER_OWN_AREA_HANDLING_SEPARATE_RULE",
                [],
                handballCitations
            );
            // 현재까지 계산한 결과 반환
            return result;
        }
        // 자기 페널티 지역 위치 미확인 시 성립과 재개 보류
        if (insideArea.state !== "REFUTED") {
            // 골키퍼 페널티 지역 미확인 사유와 함께 결과 반환
            return pendingPair("GOALKEEPER_AREA_UNDETERMINED", [context.insideOwnPenaltyArea.id]);
        }
        // 자기 페널티 지역 외부 확인 근거 저장
        keeperArea = insideArea;
    } else if (input.actorRole !== "player") {
        // 역할 미확인 상태에서 자기 페널티 지역 내부 여부의 근거 상태 확인
        const insideArea = assertionState(context.insideOwnPenaltyArea, true);
        // 자기 페널티 지역 내부에서 골키퍼 예외 배제 불가 시 성립과 재개 보류
        if (insideArea.state === "CONFIRMED") {
            // 행위자 역할 미확인 사유와 함께 성립과 재개 보류 반환
            return pendingPair("HANDBALL_ACTOR_ROLE_UNDETERMINED");
        }
    }
    // 고의적 공 향함 팔 움직임은 정상 속도와 전체 시간 구간 클립으로 검증
    const armMove = assertionState(obs.armMovesTowardBall, true, true);
    // 정상 속도 고의적 팔 움직임 확인 시 핸드볼 반칙 성립
    if (armMove.state === "CONFIRMED") {
        // 고의적 핸드볼 판단에 필요한 규정 인용 확인
        const deliberateCitations = references([
            "LAW_12_HANDBALL",
            "LAW_12_IN_PLAY",
            "VAR_REVIEW_PROCESS"
        ]);
        // 필요한 규정 조항 또는 판본 누락 시 성립과 재개 보류
        if (!deliberateCitations) return pendingPair("RULE_CLAUSE_OR_EDITION_UNAVAILABLE");
        // 고의적 핸드볼 성립 판단에 사용한 사실 목록 구성
        const deliberateReads = [
            ...applicable,
            ...(keeperArea ? [keeperArea] : []),
            contact,
            armMove
        ];
        // 핸드볼 반칙 성립 결론 갱신
        result.conclusions.offence = completed(
            "HANDBALL_OFFENCE",
            deliberateReads,
            deliberateCitations
        );
        // 핸드볼 재개 평가 결과 반환
        return handballRestart(deliberateReads, deliberateCitations);
    }
    // 팔 위치 관측 가능 여부의 근거 상태 확인
    const armPos = assertionState(obs.armPositionObserved, false);
    // 신체 동작 관측 가능 여부의 근거 상태 확인
    const bodyMot = assertionState(obs.bodyMotionObserved, false);
    // 부자연스러운 신체 확대 평가 전 미확인 관측 상태 수집
    const branchReads = [armMove, armPos, bodyMot, directGoal, immediateGoal];
    // 부자연스러운 신체 확대 평가 전 원시 사실 목록 구성
    const branchFacts = [
        obs.armMovesTowardBall,
        obs.armPositionObserved,
        obs.bodyMotionObserved,
        obs.directGoalByActor,
        obs.immediateGoalByActor
    ];
    // 미확인 관측 사실 식별자 목록 구성
    const branchMissing = branchReads.flatMap((read, index) =>
        read.state === "UNKNOWN" || read.state === "NOT_APPLICABLE" ? [branchFacts[index]!.id] : []
    );
    // 팔 위치 및 신체 동작 관측만으로 자동 확정 또는 자동 면책 없이 보류 반환
    return pendingPair("HANDBALL_UNNATURAL_BODY_UNVERIFIED", branchMissing);
};
