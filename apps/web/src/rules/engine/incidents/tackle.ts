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
// 사실 승인과 영상 근거 및 위험성 근거 기능 가져오기
import {
    admissionMatch,
    incidentClaim,
    incidentDigest,
    riskClaim,
    type IncidentAdmission,
    type IncidentAssertionRead,
    type IncidentRiskInput
} from "./evidence";

// 완료하지 못한 평가 상태의 자료 구조 정의
type PendingState = "UNDETERMINED" | "UNSUPPORTED" | "NOT_APPLICABLE";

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

// 태클 성립과 위험성 및 재개 평가
export const tackleVerdict = (
    record: IncidentRecordV1,
    actionId: string,
    input: Readonly<{
        rules: RuleSet;
        admission: IncidentAdmission;
        risk?: IncidentRiskInput | undefined;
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
        evaluatorVersion: "tackle-criteria-v1",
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
        scope: "TACKLE_ONLY",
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
    // 지원하는 태클 유형인지 확인
    if (action.type !== "TACKLE_MOTION") return result;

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
    // 태클 성립에 필요한 규정 인용 확인
    const offenceCitations = references(["LAW_12_DIRECT_FREE_KICK", "LAW_12_IN_PLAY"]);
    // 필요한 규정 조항 또는 판본 누락 시 성립과 재개 보류
    if (!offenceCitations) return pendingPair("RULE_CLAUSE_OR_EDITION_UNAVAILABLE");

    // 사실별 근거 상태 확인
    const assertionState = (fact: IncidentAssertion, temporal = false) => {
        // 개별 사실에 대한 근거 검사 결과 확인
        const outcome = incidentClaim(record, action, fact, input.admission, { temporal });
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
    // 태클 관측 묶음 참조
    const obs = action.observations;
    // 행위 관측의 근거 상태 확인
    const actionRead = assertionState(obs.actionObserved);
    // 행위자 선수 여부의 근거 상태 확인
    const playerRead = assertionState(context.actorIsPlayer);
    // 대상 선수 여부의 근거 상태 확인
    const targetRead = assertionState(context.targetIsPlayer);
    // 상대 팀 관계의 근거 상태 확인
    const opponentRead = assertionState(context.opponents);
    // 인플레이 여부의 근거 상태 확인
    const inPlayRead = assertionState(context.ballInPlay, true);
    // 평가 범위를 결정하는 확인 상태 목록 구성
    const applicable = [actionRead, playerRead, targetRead, opponentRead, inPlayRead];
    // 평가 범위에 필요한 원시 사실 구성
    const applicableFacts = [
        obs.actionObserved,
        context.actorIsPlayer,
        context.targetIsPlayer,
        context.opponents,
        context.ballInPlay
    ];
    // 평가 범위를 결정하지 못한 사실 식별자 구성
    const unresolved = applicable.flatMap((read, index) =>
        read.state === "UNKNOWN" || read.state === "NOT_APPLICABLE"
            ? [applicableFacts[index]!.id]
            : []
    );
    // 태클 평가 범위의 문맥 미확인 시 성립과 재개 보류
    if (unresolved.length) return pendingPair("TACKLE_CONTEXT_UNDETERMINED", unresolved);
    // 평가 범위 밖의 확인된 부정 사실 분기
    if (applicable.some((read) => read.state !== "CONFIRMED")) {
        // 인플레이 상대 선수 태클 평가 범위 밖 사유 기록
        result.conclusions.offence = pending(
            "UNSUPPORTED",
            "OUTSIDE_IN_PLAY_OPPONENT_TACKLE_SCOPE",
            [],
            offenceCitations
        );
        // 인플레이 상대 선수 태클 평가 범위 밖 사유 기록
        result.conclusions.restart = pending(
            "UNSUPPORTED",
            "OUTSIDE_IN_PLAY_OPPONENT_TACKLE_SCOPE"
        );
        // 현재까지 계산한 결과 반환
        return result;
    }
    // 해당 행위의 주체 조회
    const actor = record.actors.find((item) => item.id === action.actorId)!;
    // 해당 행위의 대상 조회
    const target = record.actors.find((item) => item.id === action.targetActorId)!;
    // 행위자 팀 배정의 근거 상태 확인
    const actorTeam = assertionState(actor.teamAssignment);
    // 대상 팀 배정의 근거 상태 확인
    const targetTeam = assertionState(target.teamAssignment);
    // 상대 관계와 팀 배정의 상충 시 성립과 재개 보류
    if (
        actorTeam.state === "CONFIRMED" &&
        targetTeam.state === "CONFIRMED" &&
        actor.teamId === target.teamId
    ) {
        // 상대 관계와 팀 배정의 상충 사유와 함께 결과 반환
        return pendingPair("TEAM_RELATION_CONFLICT", [
            context.opponents.id,
            actor.teamAssignment.id,
            target.teamAssignment.id
        ]);
    }
    // 상대 접촉 관측의 근거 상태 확인
    const oppContact = assertionState(obs.opponentContact, true);
    // 공 접촉 관측의 근거 상태 확인
    const ballContact = assertionState(obs.ballContact, true);
    // 상대보다 앞선 공 접촉 순서 관측의 근거 상태 확인
    const ballFirst = assertionState(obs.ballContactBeforeOpponent, true);
    // 다리 뻗음 관측의 근거 상태 확인
    const legExt = assertionState(obs.legExtended, false);
    // 발 들림 관측의 근거 상태 확인
    const footUp = assertionState(obs.footRaised, false);
    // 공 경합 의도 관측의 근거 상태 확인
    const ballChallenge = assertionState(obs.challengingForBall, false);
    // 접촉 부재와 선행 공 접촉 순서의 논리 상충 분기
    if (
        (ballContact.state === "REFUTED" || oppContact.state === "REFUTED") &&
        ballFirst.state === "CONFIRMED"
    ) {
        // 상충 관측 식별자 집합 생성
        const ids = new Set([
            obs.ballContactBeforeOpponent.id,
            ...(ballContact.state === "REFUTED" ? [obs.ballContact.id] : []),
            ...(oppContact.state === "REFUTED" ? [obs.opponentContact.id] : [])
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
    // 상대 비접촉 확인 시 위험 플레이 분기와 불성립 분기
    if (oppContact.state === "REFUTED") {
        // 발 들림 또는 다리 뻗음 확인 시 비접촉 위험 플레이 별도 평가기 미지원 분기
        if (footUp.state === "CONFIRMED" || legExt.state === "CONFIRMED") {
            // 비접촉 위험 플레이 규정 인용 확인
            const dangerCitations = references([
                "LAW_12_DANGEROUS_PLAY",
                "LAW_12_DIRECT_FREE_KICK"
            ]);
            // 필요한 규정 조항 또는 판본 누락 시 성립과 재개 보류
            if (!dangerCitations) return pendingPair("RULE_CLAUSE_OR_EDITION_UNAVAILABLE");
            // 비접촉 위험 플레이 미지원 사유 기록
            result.conclusions.offence = pending(
                "UNSUPPORTED",
                "NON_CONTACT_DANGEROUS_PLAY_UNSUPPORTED",
                [],
                dangerCitations
            );
            // 비접촉 위험 플레이 재개 미지원 사유 기록
            result.conclusions.restart = pending(
                "UNSUPPORTED",
                "NON_CONTACT_DANGEROUS_PLAY_UNSUPPORTED",
                [],
                dangerCitations
            );
            // 현재까지 계산한 결과 반환
            return result;
        }
        // 발 들림 또는 다리 뻗음 미확인 시 비접촉 위험성 보류
        if (footUp.state !== "REFUTED" || legExt.state !== "REFUTED") {
            // 비접촉 위험성 판별에 누락된 사실 식별자 목록 구성
            const riskMissing = [
                ...(footUp.state !== "REFUTED" ? [obs.footRaised.id] : []),
                ...(legExt.state !== "REFUTED" ? [obs.legExtended.id] : [])
            ];
            // 비접촉 위험성 미확인 사유와 함께 결과 반환
            return pendingPair("NON_CONTACT_RISK_UNDETERMINED", riskMissing);
        }
        // 비접촉 및 위험 자세 부정 확인 시 태클 불성립 완료
        result.conclusions.offence = completed(
            "NO_TACKLE_OFFENCE",
            [...applicable, oppContact, footUp, legExt],
            offenceCitations
        );
        // 태클 불성립으로 위험성 평가 제외 사유 기록
        result.conclusions.risk = pending(
            "NOT_APPLICABLE",
            "NO_TACKLE_OFFENCE_TO_ASSESS_RISK",
            [],
            offenceCitations
        );
        // 태클 불성립으로 재개 평가 제외 사유 기록
        result.conclusions.restart = pending(
            "NOT_APPLICABLE",
            "NO_TACKLE_OFFENCE_TO_RESTART",
            [],
            offenceCitations
        );
        // 현재까지 계산한 결과 반환
        return result;
    }
    // 상대 접촉 미확인 시 성립과 재개 보류
    if (oppContact.state !== "CONFIRMED") {
        // 상대 접촉 미확인 사유와 함께 결과 반환
        return pendingPair("TACKLE_FACTS_UNDETERMINED", [obs.opponentContact.id]);
    }
    // 태클 위험성 평가에 필요한 규정 인용 확인
    const riskCitations = references([
        "LAW_12_DIRECT_FREE_KICK",
        "LAW_12_DISCIPLINE",
        "VAR_REVIEW_PROCESS"
    ]);
    // 정상 속도 위험성 입력 부재 시 선행 공 접촉과 무관하게 보류
    if (!input.risk) {
        // 위험성 평가기 미지원 사유 기록
        result.conclusions.risk = pending(
            "UNSUPPORTED",
            "RISK_EVALUATOR_UNSUPPORTED",
            [],
            riskCitations ?? []
        );
        // 태클 위험성 미검증으로 반칙 성립 보류
        result.conclusions.offence = pending(
            "UNDETERMINED",
            "TACKLE_RISK_UNVERIFIED",
            [],
            offenceCitations
        );
        // 태클 위험성 미검증으로 경기 재개 보류
        result.conclusions.restart = pending(
            "UNDETERMINED",
            "TACKLE_RISK_UNVERIFIED",
            [],
            offenceCitations
        );
        // 현재까지 계산한 결과 반환
        return result;
    }
    // 정상 속도 위험성 근거 상태 확인
    const riskRead = riskClaim(record, action, input.risk, input.admission);
    // 같은 위험성 사실 진단 중복 방지 확인
    if (!diagnostics.some((item) => item.factId === input.risk!.assertion.id && item.temporal)) {
        // 비공개 사실별 검사 기록에 위험성 진단 추가
        diagnostics.push({
            // 개별 사실 식별자 기록
            factId: input.risk.assertion.id,
            // 현재 확인 상태 기록
            state: riskRead.state,
            // 정상 속도 전체 구간 클립 검사 여부 기록
            temporal: true,
            // 연결된 증거 식별자 목록 기록
            evidenceIds: riskRead.evidenceIds,
            // 확인 불가 또는 차단 사유 목록 기록
            reasons: riskRead.reasons
        });
    }
    // 위험성 미확인 또는 규정 인용 누락 시 성립과 위험성 및 재개 보류
    if (riskRead.state !== "CONFIRMED" || !riskCitations) {
        // 위험성 결론 보류 갱신
        result.conclusions.risk = pending(
            "UNDETERMINED",
            riskRead.reasons[0] ?? "TACKLE_RISK_UNVERIFIED",
            [input.risk.assertion.id],
            riskCitations ?? []
        );
        // 태클 위험성 미검증으로 반칙 성립 보류
        result.conclusions.offence = pending(
            "UNDETERMINED",
            "TACKLE_RISK_UNVERIFIED",
            [input.risk.assertion.id],
            offenceCitations
        );
        // 태클 위험성 미검증으로 경기 재개 보류
        result.conclusions.restart = pending(
            "UNDETERMINED",
            "TACKLE_RISK_UNVERIFIED",
            [input.risk.assertion.id],
            offenceCitations
        );
        // 현재까지 계산한 결과 반환
        return result;
    }
    // 검증된 정상 속도 위험성 결론 갱신
    result.conclusions.risk = completed(input.risk.severity, [riskRead], riskCitations);
    // 태클 성립 판단에 사용한 사실 목록 구성
    const offenceReads = [
        ...applicable,
        oppContact,
        ...(ballContact.state === "CONFIRMED" ? [ballContact] : []),
        ...(ballFirst.state === "CONFIRMED" || ballFirst.state === "REFUTED" ? [ballFirst] : []),
        ...(ballChallenge.state === "CONFIRMED" || ballChallenge.state === "REFUTED"
            ? [ballChallenge]
            : []),
        riskRead
    ];
    // 태클 성립과 위험성에 사용한 규정 인용 결합
    const baseCitations = ruleCitations([...offenceCitations, ...riskCitations]);
    // 태클 반칙 성립 결론 갱신
    result.conclusions.offence = completed("TACKLE_OFFENCE", offenceReads, baseCitations);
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
    // 재개 판단에 필요한 사실 항목 구성
    const restartFacts = [
        context.onField,
        context.insideOwnPenaltyArea,
        context.stoppedForThisAction,
        context.advantageApplied,
        context.otherActionInRestartSequence,
        target.teamAssignment
    ];
    // 재개 사실의 근거 검사 결과 구성
    const restartReads = restartFacts.map((fact) =>
        assertionState(fact, fact !== target.teamAssignment)
    );
    // 충족되지 않은 재개 사실 식별자 목록 구성
    const missing = restartReads.flatMap((read, index) =>
        read.state === "UNKNOWN" || read.state === "NOT_APPLICABLE" ? [restartFacts[index]!.id] : []
    );
    // 재개 필수 사실 또는 수혜 팀 미확인 시 재개 보류
    if (missing.length || targetTeam.state !== "CONFIRMED" || !target.teamId) {
        // 재개에 필요한 사실 미확인 사유 기록
        result.conclusions.restart = pending(
            "UNDETERMINED",
            "RESTART_FACTS_UNDETERMINED",
            unique([
                ...missing,
                ...(targetTeam.state !== "CONFIRMED" || !target.teamId
                    ? [target.teamAssignment.id]
                    : [])
            ]),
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
    // 경기 재개에 관한 결과 갱신
    result.conclusions.restart = completed(
        {
            // 자료 또는 행위 종류 기록
            type: inside!.state === "CONFIRMED" ? "PENALTY_KICK" : "DIRECT_FREE_KICK",
            // 재개를 부여받는 팀 식별자 기록
            beneficiaryTeamId: target.teamId
        },
        [...offenceReads, ...restartReads],
        ruleCitations([...baseCitations, ...restartCitations])
    );
    // 현재까지 계산한 결과 반환
    return result;
};
