// 규정 에이전트 판본별 진단 묶음 생성 시험
import { describe, expect, it } from "vitest";
import { KNOWN_RULE_VERSION_IDS } from "@replay/rule-data";
import { incidentDigest } from "@replay/rule-engine";
import {
    INCIDENT_CONTEXT_KEYS,
    INCIDENT_OBSERVATION_KEYS,
    incidentRecordData,
    type AgentCaseFact,
    type AgentCaseInput,
    type AgentReviewV1,
    type IncidentEvaluationV1,
    type IncidentRecordV1,
    type InteractionObservationV1
} from "@replay/shared-types";
import { calibrationSha256 } from "../../src/application/use-cases/agent/calibration";
import { CAMERA } from "../../src/application/use-cases/agent/controller";
import {
    agentEvaluation,
    type AgentMethods
} from "../../src/application/use-cases/agent/evaluation";
import { agentExplanation } from "../../src/application/use-cases/agent/explain";
import { agentMatch } from "../../src/application/use-cases/agent/record";
import {
    agentDraft,
    agentReview,
    type AgentDraft
} from "../../src/application/use-cases/agent/review";
import { incidentEvaluation } from "../../src/application/use-cases/incidents/admission";
import type { IncidentArchive } from "../../src/application/use-cases/incidents/archive";
import {
    agentCase,
    agentClip,
    agentFrame,
    agentHolding,
    agentPreset
} from "../fixtures/agent";

// 알려진 규정 판본 목록의 첫 판본 참조
const edition = KNOWN_RULE_VERSION_IDS[0];

// 규정 판본 목록 비어 있음 거절
if (edition === undefined) throw new Error("EDITION_MISSING");

// 판례 사실 출처 정의
const SOURCE = { kind: "MATCH_RECORD", reference: "sheet-1" } as const;

// 출처 있는 확인 판례 사실 정의
const KNOWN: AgentCaseFact = { state: "CONFIRMED", source: SOURCE };

// 출처 있는 부정 판례 사실 정의
const DENIED: AgentCaseFact = { state: "REFUTED", source: SOURCE };

// 인플레이 상대 선수 잡기 평가 범위의 네 맥락 사실 정의
const SCOPE = {
    actorIsPlayer: KNOWN,
    targetIsPlayer: KNOWN,
    opponents: KNOWN,
    ballInPlay: KNOWN
};

// 어드밴티지와 다른 행위 없는 경기장 안 중단의 다섯 재개 맥락 사실 정의
const RESTART = {
    onField: KNOWN,
    insideOwnPenaltyArea: DENIED,
    stoppedForThisAction: KNOWN,
    advantageApplied: DENIED,
    otherActionInRestartSequence: DENIED
};

// 서로 다른 두 팀의 확인 팀 소속 정의
const TEAMS: AgentCaseInput["teams"] = {
    actor: { teamId: "team-a", state: "CONFIRMED", source: SOURCE },
    target: { teamId: "team-b", state: "CONFIRMED", source: SOURCE }
};

// 시험 보정 관측 여섯 키와 판례 맥락 아홉 키와 팀 소속의 검증 방법 목록 정의
const METHODS: AgentMethods = [
    {
        id: "brain-agent",
        version: agentPreset.method.version,
        validationReportSha256: "c".repeat(64),
        factKeys: INCIDENT_OBSERVATION_KEYS.HOLDING_MOTION.map((k) => `observations.${k}`)
    },
    {
        id: "archive-case",
        version: "1",
        validationReportSha256: "c".repeat(64),
        factKeys: [...INCIDENT_CONTEXT_KEYS.map((k) => `context.${k}`), "teamAssignment"]
    }
];

// 세 가정 이름 목록 정의
const ASSUMED = [
    "RULE_EDITION_ASSUMED",
    "METHOD_NOT_APPROVED",
    "THRESHOLD_UNCALIBRATED"
] as const;

// 판례 입력 내용 해시 정의
const INPUT = "e".repeat(64);

// 진단 전용 요약 머리말 정의
const LEAD = "진단 전용 · ";

// 원심 비교 미지원 결론 정의
const UNCOMPARED = {
    status: "UNSUPPORTED",
    value: null,
    reasonCodes: ["ORIGINAL_DECISION_COMPARISON_UNSUPPORTED"],
    missingFacts: [],
    citations: []
};

// 시각 11개의 같은 값 목록 생성
const series = (value: number) => Array.from({ length: 11 }, () => value);

// 관측 사실 여섯 종의 같은 값 목록 생성
const steps = <T>(value: T) => INCIDENT_OBSERVATION_KEYS.HOLDING_MOTION.map(() => value);

// 관측 목록과 판례 해시의 비공개 관측 보관 생성
function archive(
    observations: readonly InteractionObservationV1[],
    input: AgentCaseInput,
    truncated = false
): IncidentArchive {
    // 판례와 같은 원본과 산출물 해시의 보관 반환
    return {
        schemaVersion: "private-incidents-v1",
        sourceSha256: input.sourceSha256,
        artifactSha256: input.artifactSha256,
        observations,
        truncated
    };
}

// 지정 맥락 사실과 팀 소속과 나머지 미확인 맥락의 판례 생성
function scenario(
    facts: Partial<AgentCaseInput["facts"]>,
    teams: AgentCaseInput["teams"] = agentCase().teams
): AgentCaseInput {
    // 미확인 맥락 위에 지정 사실을 덮은 판례 반환
    return agentCase({ facts: { ...agentCase().facts, ...facts }, teams });
}

// 판례 경기의 첫 판본과 검증 상태 경기 정보 생성
const game = (input: AgentCaseInput): IncidentRecordV1["match"] => ({
    ...agentMatch(input),
    ifabVersionId: edition,
    verification: "VERIFIED"
});

// 표본 목록과 판례와 경기 정보의 진단 초안 생성
function draft(
    samples: readonly InteractionObservationV1[],
    input: AgentCaseInput = scenario(SCOPE),
    match: IncidentRecordV1["match"] = game(input)
): AgentDraft {
    // 판례와 같은 해시 보관과 시험 보정의 초안 반환
    return agentDraft({
        archive: archive(samples, input),
        input,
        match,
        calibration: agentPreset
    });
}

// 일부만 기록한 보관의 평가 범위 판례 진단 초안 생성
function fragment(): AgentDraft {
    // 평가 범위 판례 생성
    const input = scenario(SCOPE);
    // 일부만 기록한 보관과 검증 경기 정보와 시험 보정의 초안 반환
    return agentDraft({
        archive: archive(clip(), input, true),
        input,
        match: game(input),
        calibration: agentPreset
    });
}

// 초안 사건 기록 근거의 식별자별 내용 해시 대응 생성
const hashes = (d: AgentDraft) =>
    new Map((d.record?.evidence ?? []).map((e) => [e.id, e.contentSha256]));

// 기록 근거 해시와 시험 방법과 세 가정과 지정 덮어쓰기의 진단 묶음 생성
function review(
    d: AgentDraft,
    overrides: Partial<Parameters<typeof agentReview>[1]> = {}
): AgentReviewV1 {
    // 기본 인자와 덮어쓰기 결합의 진단 묶음 반환
    return agentReview(d, {
        evidenceHashes: hashes(d),
        methods: METHODS,
        assumptions: ASSUMED,
        inputSha256: INPUT,
        calibration: agentPreset,
        ...overrides
    });
}

// 사건 기록 있음 확인과 반환
function incident(record: IncidentRecordV1 | null): IncidentRecordV1 {
    // 사건 기록 없음 거절
    if (record === null) throw new Error("RECORD_MISSING");
    // 사건 기록 반환
    return record;
}

// 사건 기록의 잡기 행위 참조
function motion(record: IncidentRecordV1 | null) {
    // 첫 행위 참조
    const [action] = incident(record).actions;
    // 잡기 행위 없음 거절
    if (action?.type !== "HOLDING_MOTION") throw new Error("HOLDING_ACTION_MISSING");
    // 잡기 행위 반환
    return action;
}

// 사건 기록 잡기 행위의 대상 선수 참조
function target(record: IncidentRecordV1 | null) {
    // 잡기 행위 대상 선수 식별자 참조
    const { targetActorId } = motion(record);
    // 같은 식별자의 선수 참조
    const actor = incident(record).actors.find((a) => a.id === targetActorId);
    // 대상 선수 없음 거절
    if (actor === undefined) throw new Error("TARGET_MISSING");
    // 대상 선수 반환
    return actor;
}

// 동작과 세 선수 맥락과 인플레이 순서의 평가 범위 사실 식별자 목록 생성
function scope(record: IncidentRecordV1 | null): string[] {
    // 잡기 행위 관측과 맥락 참조
    const { observations, context } = motion(record);
    // 평가 범위 다섯 사실 식별자 반환
    return [
        observations.actionObserved,
        context.actorIsPlayer,
        context.targetIsPlayer,
        context.opponents,
        context.ballInPlay
    ].map((a) => a.id);
}

// 진단 묶음의 첫 행위 평가 참조
function first(r: AgentReviewV1): IncidentEvaluationV1 {
    // 첫 평가 참조
    const [e] = r.evaluation?.evaluations ?? [];
    // 평가 없음 거절
    if (e === undefined) throw new Error("EVALUATION_MISSING");
    // 첫 평가 반환
    return e;
}

// 평가의 지정 사실 진단 참조
function diagnostic(e: IncidentEvaluationV1, id: string) {
    // 같은 사실 식별자의 진단 참조
    const found = e.factDiagnostics.find((f) => f.factId === id);
    // 진단 없음 거절
    if (found === undefined) throw new Error("DIAGNOSTIC_MISSING");
    // 진단 반환
    return found;
}

// 미완료 상태와 사유와 미확인 사실의 기대 결론 일부 생성
const outcome = (status: string, reason: string, missingFacts: readonly string[] = []) => ({
    status,
    value: null,
    reasonCodes: [reason],
    missingFacts
});

// 첫 표본에 판례 구간 전체 클립을 더한 장면 표본 목록 생성
function clip(scene: Parameters<typeof agentHolding>[0] = {}): InteractionObservationV1[] {
    // 장면 표본 목록 생성
    const [head, ...rest] = agentHolding(scene);
    // 첫 표본 없음 거절
    if (head === undefined) throw new Error("SAMPLE_MISSING");
    // 첫 표본에 판례 구간 클립을 더한 목록 반환
    return [agentClip(head, 1000, 2000), ...rest];
}

// 모든 표본에 종료 시각 프레임만 더한 뚜렷한 장면 표본 목록 생성
const frames = () => agentHolding().map(agentFrame);

describe("agentDraft", () => {
    it("rejects an invalid case input with AGENT_CASE_INVALID", () => {
        // 종료 시각이 시작 시각과 같은 판례 생성
        const input = { ...agentCase(), endMs: 1000 };
        // 판례 형식 검사 실패 거절 확인
        expect(() =>
            agentDraft({
                archive: archive(clip(), agentCase()),
                input,
                match: agentMatch(agentCase()),
                calibration: agentPreset
            })
        ).toThrow("AGENT_CASE_INVALID");
    });

    it("rejects a source or artifact hash mismatch with OBSERVATION_ARTIFACT_MISMATCH", () => {
        // 판례 생성
        const input = scenario(SCOPE);
        // 원본 해시가 다른 보관 생성
        const source = { ...archive(clip(), input), sourceSha256: "f".repeat(64) };
        // 산출물 해시가 다른 보관 생성
        const artifact = { ...archive(clip(), input), artifactSha256: "f".repeat(64) };
        // 두 보관의 순서별 검사
        for (const a of [source, artifact]) {
            // 보관 해시 불일치 거절 확인
            expect(() =>
                agentDraft({ archive: a, input, match: game(input), calibration: agentPreset })
            ).toThrow("OBSERVATION_ARTIFACT_MISMATCH");
        }
    });

    it("binds the case view and builds the record and media for a full archive", () => {
        // 판례 생성
        const input = scenario(SCOPE);
        // 검증 경기 정보 생성
        const match = game(input);
        // 뚜렷한 장면 초안 생성
        const d = draft(clip(), input, match);
        // 판례와 경기 정보 유지 확인
        expect([d.input, d.match]).toEqual([input, match]);
        // 판례 구간 표본 11개 결합 확인
        expect(d.view?.samples).toHaveLength(11);
        // 결합 사유 없음 확인
        expect(d.reasons).toEqual([]);
        // 형식 검사 통과 사건 기록 확인
        expect(incidentRecordData(d.record)).toBe(true);
        // 판례 구간 클립 근거 하나의 경로 대응 확인
        expect([...d.media.values()]).toEqual(["clip/1000-2000"]);
    });

    it("keeps the bind reason and builds no record when no sample matches", () => {
        // 표본 없는 보관의 초안 생성
        const d = draft([]);
        // 결합 시점과 사건 기록 없음 확인
        expect([d.view, d.record]).toEqual([null, null]);
        // 결합 실패 사유 확인
        expect(d.reasons).toEqual(["BOUND_VIEW_MISSING"]);
        // 빈 근거 경로 대응 확인
        expect(d.media.size).toBe(0);
    });

    it("binds no view for a truncated archive and records six unknown steps", () => {
        // 일부만 기록한 보관의 초안 생성
        const d = fragment();
        // 결합 시점과 사건 기록 없음 확인
        expect([d.view, d.record]).toEqual([null, null]);
        // 보관 불완전 사유 확인
        expect(d.reasons).toEqual(["BOUND_VIEW_INCOMPLETE"]);
        // 빈 근거 경로 대응 확인
        expect(d.media.size).toBe(0);
        // 여섯 단계 모두 보관 불완전과 카메라 사유의 미확인 확인
        expect(d.run.trace.map((s) => [s.state, s.reasons])).toEqual(
            steps(["UNKNOWN", ["BOUND_VIEW_INCOMPLETE", CAMERA]])
        );
    });
});

describe("agentReview", () => {
    it("returns no record or evaluation for a truncated archive and keeps the edition", () => {
        // 일부만 기록한 보관의 진단 묶음 생성
        const r = review(fragment());
        // 시점과 기록과 기록 해시와 승인과 평가 없음 확인
        expect([r.view, r.record, r.recordSha256, r.admission, r.evaluation]).toEqual(
            [null, null, null, null, null]
        );
        // 결합 실패 요약 확인
        expect(r.explanation.summary).toBe(
            `${LEAD}판례 시점을 결합하지 못해 사건 기록과 평가를 만들지 않았습니다 · ` +
                "사유 BOUND_VIEW_INCOMPLETE"
        );
        // 경기 정보 판본 유지 확인
        expect(r.ruleVersionId).toBe(edition);
        // 보관 불완전 사유 확인
        expect(r.reasons).toEqual(["BOUND_VIEW_INCOMPLETE"]);
    });

    it("completes HOLDING_OFFENCE for a clear scene with a whole span clip", () => {
        // 뚜렷한 장면 진단 묶음 생성
        const r = review(draft(clip()));
        // 여섯 사실 확인 실행 이력 선행 조건 확인
        expect(r.trace.map((s) => s.state)).toEqual(steps("CONFIRMED"));
        // 잡기 행위 맥락 참조
        const { context } = motion(r.record);
        // 첫 평가 결론 참조
        const { offence, restart } = first(r).conclusions;
        // 잡기 반칙 성립 완료 확인
        expect(offence).toMatchObject({ status: "COMPLETED", value: "HOLDING_OFFENCE" });
        // 다섯 재개 맥락과 대상 팀 소속 미확인의 재개 보류 확인
        expect(restart).toMatchObject(
            outcome("UNDETERMINED", "RESTART_FACTS_UNDETERMINED", [
                context.onField.id,
                context.insideOwnPenaltyArea.id,
                context.stoppedForThisAction.id,
                context.advantageApplied.id,
                context.otherActionInRestartSequence.id,
                target(r.record).teamAssignment.id
            ])
        );
        // 잡기 반칙 성립 요약 확인
        expect(r.explanation.summary).toBe(`${LEAD}잡기 반칙이 성립한다고 평가했습니다`);
        // 여섯 사실 줄의 승인 표시 확인
        expect(r.explanation.lines.slice(0, 6).map((l) => l.text.endsWith(" · 승인"))).toEqual(
            steps(true)
        );
    });

    it("completes a direct free kick for team-b with confirmed restart facts and teams", () => {
        // 재개 사실과 두 팀 소속을 확인한 판례 생성
        const input = scenario({ ...SCOPE, ...RESTART }, TEAMS);
        // 첫 평가 재개 결론 참조
        const { restart } = first(review(draft(clip(), input))).conclusions;
        // 대상 팀 직접 프리킥 재개 완료 확인
        expect(restart).toMatchObject({
            status: "COMPLETED",
            value: { type: "DIRECT_FREE_KICK", beneficiaryTeamId: "team-b" }
        });
    });

    it("leaves the restart to a separate evaluator when advantage was applied", () => {
        // 어드밴티지 적용 판례 생성
        const input = scenario({ ...SCOPE, ...RESTART, advantageApplied: KNOWN }, TEAMS);
        // 첫 평가 결론 참조
        const { offence, restart } = first(review(draft(clip(), input))).conclusions;
        // 잡기 반칙 성립 완료 유지 확인
        expect(offence).toMatchObject({ status: "COMPLETED", value: "HOLDING_OFFENCE" });
        // 별도 평가 필요 재개 확인
        expect(restart).toMatchObject(
            outcome("UNSUPPORTED", "RESTART_CONTEXT_REQUIRES_SEPARATE_EVALUATOR")
        );
    });

    it("puts a refuted action outside the in-play opponent holding scope", () => {
        // 두 참여자 손이 멀리 떨어진 장면 진단 묶음 생성
        const r = review(draft(clip({ actor: series(500), target: series(600) })));
        // 동작 반박 선행 조건 확인
        expect(r.trace[0]?.state).toBe("REFUTED");
        // 첫 평가 결론 참조
        const { offence, restart } = first(r).conclusions;
        // 성립과 재개의 평가 범위 밖 확인
        expect([offence, restart]).toMatchObject([
            outcome("UNSUPPORTED", "OUTSIDE_IN_PLAY_OPPONENT_HOLDING_SCOPE"),
            outcome("UNSUPPORTED", "OUTSIDE_IN_PLAY_OPPONENT_HOLDING_SCOPE")
        ]);
        // 평가 범위 밖 보류 요약 확인
        expect(r.explanation.summary).toBe(
            `${LEAD}판단을 보류했습니다 · 사유 OUTSIDE_IN_PLAY_OPPONENT_HOLDING_SCOPE`
        );
    });

    it("holds the holding context when the action stays between thresholds", () => {
        // 동작 문턱 사이 거리 장면 진단 묶음 생성
        const r = review(draft(clip({ actor: series(300) })));
        // 동작 문턱 사이 미확인 선행 조건 확인
        expect(r.trace[0]?.reasons).toEqual(["BETWEEN_THRESHOLDS", CAMERA]);
        // 동작 관측 주장 식별자 참조
        const id = motion(r.record).observations.actionObserved.id;
        // 첫 평가 결론 참조
        const { offence, restart } = first(r).conclusions;
        // 동작 미확인의 성립과 재개 보류 확인
        expect([offence, restart]).toMatchObject([
            outcome("UNDETERMINED", "HOLDING_CONTEXT_UNDETERMINED", [id]),
            outcome("UNDETERMINED", "HOLDING_CONTEXT_UNDETERMINED", [id])
        ]);
    });

    it("holds the context when frames alone cannot cover ballInPlay over time", () => {
        // 프레임 근거만 있는 장면 진단 묶음 생성
        const r = review(draft(frames()));
        // 잡기 행위 맥락 참조
        const { context } = motion(r.record);
        // 첫 평가 참조
        const e = first(r);
        // 인플레이 미확인의 성립 보류 확인
        expect(e.conclusions.offence).toMatchObject(
            outcome("UNDETERMINED", "HOLDING_CONTEXT_UNDETERMINED", [context.ballInPlay.id])
        );
        // 인플레이 시간 근거 부족 진단 확인
        expect(diagnostic(e, context.ballInPlay.id)).toEqual({
            factId: context.ballInPlay.id,
            state: "UNKNOWN",
            temporal: true,
            evidenceIds: [],
            reasons: ["TEMPORAL_COVERAGE_INSUFFICIENT"]
        });
        // 시간 검사 없는 행위자 선수 맥락 진단 참조
        const actor = diagnostic(e, context.actorIsPlayer.id);
        // 프레임 근거 11개의 확인 진단 확인
        expect([actor.state, actor.temporal, actor.evidenceIds.length]).toEqual([
            "CONFIRMED",
            false,
            11
        ]);
    });

    it("reports RULE_CONTEXT_UNAVAILABLE and a null edition without a rule edition", () => {
        // 판례 생성
        const input = scenario(SCOPE);
        // 판본 없는 미검증 경기의 진단 묶음 생성
        const r = review(draft(clip(), input, agentMatch(input)));
        // 판본 없음 확인
        expect(r.ruleVersionId).toBeNull();
        // 빈 평가 목록과 규정 문맥 없음 사유 확인
        expect(r.evaluation).toEqual({
            evaluations: [],
            reasons: ["RULE_CONTEXT_UNAVAILABLE"]
        });
        // 판본 미연결 요약 확인
        expect(r.explanation.summary).toBe(`${LEAD}규정 판본이 연결되지 않아 평가하지 않았습니다`);
    });

    it("holds both questions with RULE_CONTEXT_UNVERIFIED for an unverified match", () => {
        // 판례 생성
        const input = scenario(SCOPE);
        // 판본만 연결한 미검증 경기 정보 생성
        const match: IncidentRecordV1["match"] = { ...game(input), verification: "UNVERIFIED" };
        // 미검증 경기의 진단 묶음 생성
        const r = review(draft(clip(), input, match));
        // 첫 평가 결론 참조
        const { offence, restart } = first(r).conclusions;
        // 규정 문맥 미검증의 성립과 재개 보류 확인
        expect([offence, restart]).toMatchObject([
            outcome("UNDETERMINED", "RULE_CONTEXT_UNVERIFIED"),
            outcome("UNDETERMINED", "RULE_CONTEXT_UNVERIFIED")
        ]);
        // 규정 문맥 보류 사유 없음 확인
        expect(r.evaluation?.reasons).toEqual([]);
        // 경기 정보 판본 유지 확인
        expect(r.ruleVersionId).toBe(edition);
    });

    it("admits no fact and holds the context under an empty method list", () => {
        // 빈 방법 목록의 뚜렷한 장면 진단 묶음 생성
        const r = review(draft(clip()), { methods: [] });
        // 승인 사실 없음 확인
        expect(r.admission).toEqual({ factIds: [] });
        // 평가 범위 다섯 사실 미확인의 성립 보류 확인
        expect(first(r).conclusions.offence).toMatchObject(
            outcome("UNDETERMINED", "HOLDING_CONTEXT_UNDETERMINED", scope(r.record))
        );
    });

    it("admits no fact under the default operating method list", () => {
        // 뚜렷한 장면 초안 생성
        const d = draft(clip());
        // 운영 기본 방법 목록의 사건 평가 생성
        const result = incidentEvaluation(incident(d.record), hashes(d));
        // 승인 사실 없음 확인
        expect(result.admission.factIds.size).toBe(0);
        // 평가 범위 다섯 사실 미확인의 성립 보류 확인
        expect(result.evaluations[0]?.conclusions.offence).toMatchObject(
            outcome("UNDETERMINED", "HOLDING_CONTEXT_UNDETERMINED", scope(d.record))
        );
    });

    it("admits no fact and holds the context without verified evidence hashes", () => {
        // 빈 근거 해시 대응의 뚜렷한 장면 진단 묶음 생성
        const r = review(draft(clip()), { evidenceHashes: new Map() });
        // 승인 사실 없음 확인
        expect(r.admission).toEqual({ factIds: [] });
        // 평가 범위 다섯 사실 미확인의 성립 보류 확인
        expect(first(r).conclusions.offence).toMatchObject(
            outcome("UNDETERMINED", "HOLDING_CONTEXT_UNDETERMINED", scope(r.record))
        );
    });

    it("holds with HOLDING_DIRECTION_UNDETERMINED when only direction is unknown", () => {
        // 대상 손이 늦게 행위자 몸통에 붙는 장면 진단 묶음 생성
        const r = review(draft(clip({ target: [...series(400).slice(0, 8), 10, 10, 400] })));
        // 방향만 미확인인 실행 이력 선행 조건 확인
        expect(r.trace.map((s) => s.state)).toEqual([
            "CONFIRMED",
            "CONFIRMED",
            "UNKNOWN",
            "CONFIRMED",
            "CONFIRMED",
            "CONFIRMED"
        ]);
        // 방향 관측 주장 식별자 참조
        const id = motion(r.record).observations.directionObserved.id;
        // 첫 평가 결론 참조
        const { offence, restart } = first(r).conclusions;
        // 방향 미확인의 성립과 재개 보류 확인
        expect([offence, restart]).toMatchObject([
            outcome("UNDETERMINED", "HOLDING_DIRECTION_UNDETERMINED", [id]),
            outcome("UNDETERMINED", "HOLDING_DIRECTION_UNDETERMINED", [id])
        ]);
    });

    it("keeps the original decision comparison unsupported for clear and restart cases", () => {
        // 평가 범위 판례와 재개 사실 판례 목록 생성
        const inputs = [scenario(SCOPE), scenario({ ...SCOPE, ...RESTART }, TEAMS)];
        // 판례 순서별 검사
        for (const input of inputs) {
            // 첫 평가 결론 참조
            const { conclusions } = first(review(draft(clip(), input)));
            // 원심 비교 미지원 확인
            expect(conclusions.originalDecisionComparison).toEqual(UNCOMPARED);
        }
    });

    it("keeps the review field order and identifiers without public results", () => {
        // 뚜렷한 장면 초안 생성
        const d = draft(clip());
        // 진단 묶음 생성
        const r = review(d);
        // 같은 인자의 진단 평가 생성
        const evaluation = agentEvaluation(incident(d.record), hashes(d), METHODS);
        // 필드 순서 확인
        expect(Object.keys(r)).toEqual([
            "schemaVersion",
            "lane",
            "agent",
            "calibration",
            "assumptions",
            "caseId",
            "inputSha256",
            "artifactSha256",
            "ruleVersionId",
            "view",
            "record",
            "recordSha256",
            "admission",
            "evaluation",
            "trace",
            "explanation",
            "reasons"
        ]);
        // 최상위 공개 결과 키 없음 확인
        expect("publicResults" in r).toBe(false);
        // 평가 안 두 키와 공개 결과 키 없음 확인
        expect(Object.keys(r.evaluation ?? {})).toEqual(["evaluations", "reasons"]);
        // 묶음 버전과 진단 경로 구분 확인
        expect([r.schemaVersion, r.lane]).toEqual(["agent-review-v1", "DIAGNOSTIC"]);
        // 보정 방법과 보정 해시와 판 번호와 상태 확인
        expect([r.agent, r.calibration]).toEqual([
            agentPreset.method,
            { sha256: calibrationSha256(agentPreset), version: "1", status: "UNCALIBRATED" }
        ]);
        // 지정 순서 가정 확인
        expect(r.assumptions).toEqual(ASSUMED);
        // 판례 식별자와 입력 해시와 산출물 해시 확인
        expect([r.caseId, r.inputSha256, r.artifactSha256]).toEqual([
            "case-1",
            INPUT,
            d.input.artifactSha256
        ]);
        // 경기 정보 판본 확인
        expect(r.ruleVersionId).toBe(edition);
        // 표본 수로 줄인 결합 시점 요약 확인
        expect(r.view).toEqual({
            candidateId: d.view?.candidateId,
            continuityId: 0,
            segmentId: "s1",
            actorSide: "A",
            samples: 11,
            startMs: 1000,
            endMs: 2000
        });
        // 초안 사건 기록 참조 확인
        expect(r.record).toBe(d.record);
        // 형식 검사 통과 사건 기록 확인
        expect(incidentRecordData(r.record)).toBe(true);
        // 사건 기록 내용 해시 확인
        expect(r.recordSha256).toBe(incidentDigest(incident(r.record)));
        // 같은 인자 진단 평가의 승인 사실 정렬 목록 확인
        expect(r.admission?.factIds).toEqual([...evaluation.admission.factIds].sort());
        // 승인 사실 열 개 확인
        expect(r.admission?.factIds).toHaveLength(10);
        // 같은 인자 진단 평가의 평가 목록과 사유 확인
        expect(r.evaluation).toEqual({
            evaluations: evaluation.evaluations,
            reasons: evaluation.reasons
        });
        // 초안 실행 이력 참조 확인
        expect(r.trace).toBe(d.run.trace);
        // 같은 인자 진단 설명 확인
        expect(r.explanation).toEqual(
            agentExplanation({ run: d.run, record: d.record, evaluation, reasons: d.reasons })
        );
        // 결합 사유 없음 확인
        expect(r.reasons).toEqual([]);
    });

    it("copies the assumptions in the given order", () => {
        // 이름순이 아닌 두 가정 목록 정의
        const assumptions = ["THRESHOLD_UNCALIBRATED", "RULE_EDITION_ASSUMED"] as const;
        // 지정 가정의 진단 묶음 생성
        const r = review(draft(clip()), { assumptions });
        // 지정 순서 그대로의 가정 확인
        expect(r.assumptions).toEqual(["THRESHOLD_UNCALIBRATED", "RULE_EDITION_ASSUMED"]);
        // 원본 목록과 다른 사본 확인
        expect(r.assumptions).not.toBe(assumptions);
    });

    it("does not admit a fact whose evidence hash differs from the record", () => {
        // 프레임 근거만 있는 장면 초안 생성
        const d = draft(frames());
        // 판례 시작 시각 프레임 근거 참조
        const head = incident(d.record).evidence.find((e) => e.startMs === 1000);
        // 판례 시작 시각 프레임 근거 없음 거절
        if (head === undefined) throw new Error("FRAME_MISSING");
        // 시작 시각 프레임 해시만 다른 근거 해시 대응 생성
        const evidenceHashes = new Map([...hashes(d), [head.id, "0".repeat(64)]]);
        // 다른 해시 대응의 진단 묶음 생성
        const r = review(d, { evidenceHashes });
        // 잡기 행위 관측과 맥락 참조
        const { observations, context } = motion(d.record);
        // 시작 시각 프레임을 쓰지 않는 관측 여섯 종만 승인 확인
        expect(r.admission?.factIds).toEqual(
            Object.values(observations).map((a) => a.id).sort()
        );
        // 시작 시각 프레임을 쓰는 평가 범위 네 맥락 미확인의 성립 보류 확인
        expect(first(r).conclusions.offence).toMatchObject(
            outcome("UNDETERMINED", "HOLDING_CONTEXT_UNDETERMINED", scope(d.record).slice(1))
        );
        // 시작 시각 프레임을 쓰는 맥락 사실의 미승인 진단 확인
        expect(diagnostic(first(r), context.actorIsPlayer.id).reasons).toEqual([
            "FACT_NOT_ADMITTED"
        ]);
    });
});
