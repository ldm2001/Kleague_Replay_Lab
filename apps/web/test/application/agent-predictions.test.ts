// 규정 에이전트 진단 묶음의 잡기 예측 자료 변환 시험
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
    INCIDENT_OBSERVATION_KEYS,
    type AgentCaseInput,
    type AgentReviewV1,
    type AgentStep,
    type InteractionObservationV1
} from "@replay/shared-types";
import { agentPredictions } from "../../src/application/use-cases/agent/predictions";
import { agentMatch } from "../../src/application/use-cases/agent/record";
import { agentDraft, agentReview } from "../../src/application/use-cases/agent/review";
import type { IncidentArchive } from "../../src/application/use-cases/incidents/archive";
import { agentCase, agentClip, agentHolding, agentPreset } from "../fixtures/agent";

// 예측과 정답의 결합 필드 일곱 종 정의
const JOIN = ["sourceSha256", "eventId", "actorId", "targetId", "startMs", "endMs", "factKey"];

// 잡기 관측 사실 여섯 종의 예측 사실 키 목록 정의
const FACTS = INCIDENT_OBSERVATION_KEYS.HOLDING_MOTION.map((k) => `observations.${k}`);

// 다른 판 번호의 에이전트 방법 정의
const OTHER = { id: "brain-agent", version: "2" };

// 문자열 내용 해시 계산
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

// 판례 직렬화 내용 해시 계산
const digest = (input: AgentCaseInput) => sha(JSON.stringify(input));

// 미확인 상태와 확인 상태를 맞바꾼 판단 상태 반환
const flip = (state: AgentStep["state"]) => (state === "UNKNOWN" ? "CONFIRMED" : "UNKNOWN");

// 첫 표본에 판례 구간 클립을 더한 뚜렷한 장면 표본 목록 생성
function clip(): InteractionObservationV1[] {
    // 장면 표본 목록 생성
    const [head, ...rest] = agentHolding();
    // 첫 표본 없음 거절
    if (head === undefined) throw new Error("SAMPLE_MISSING");
    // 첫 표본에 판례 구간 클립을 더한 목록 반환
    return [agentClip(head, 1000, 2000), ...rest];
}

// 판례와 같은 원본과 산출물 해시의 비공개 관측 보관 생성
function archive(input: AgentCaseInput): IncidentArchive {
    // 뚜렷한 장면 표본 전체 기록의 보관 반환
    return {
        schemaVersion: "private-incidents-v1",
        sourceSha256: input.sourceSha256,
        artifactSha256: input.artifactSha256,
        observations: clip(),
        truncated: false
    };
}

// 판례의 판본 없는 진단 묶음 직렬화 왕복 자료 생성
function bundle(input: AgentCaseInput = agentCase()): AgentReviewV1 {
    // 판례와 시험 보정의 진단 초안 생성
    const draft = agentDraft({
        archive: archive(input),
        input,
        match: agentMatch(input),
        calibration: agentPreset
    });
    // 빈 근거 해시와 빈 방법과 빈 가정의 진단 묶음 생성
    const review = agentReview(draft, {
        evidenceHashes: new Map<string, string>(),
        methods: [],
        assumptions: [],
        inputSha256: digest(input),
        calibration: agentPreset
    });
    // 직렬화 왕복 자료 반환
    return JSON.parse(JSON.stringify(review)) as AgentReviewV1;
}

// 실행 이력 단계를 바꾼 묶음 사본 생성
function retrace(r: AgentReviewV1, change: (s: AgentStep, i: number) => unknown): unknown {
    // 단계별 변경 이력의 사본 반환
    return { ...r, trace: r.trace.map(change) };
}

// 판례와 진단 묶음 목록의 변환 항목 생성
const item = (input: AgentCaseInput, reviews: unknown) => ({
    input,
    inputSha256: digest(input),
    reviews
});

// 항목 목록 변환의 지정 오류 거절 확인
const rejects = (items: Parameters<typeof agentPredictions>[0], code: string) =>
    expect(() => agentPredictions(items)).toThrow(new Error(code));

describe("agent predictions", () => {
    it("rejects an empty item list", () => {
        // 빈 항목 목록 거절 확인
        rejects([], "AGENT_PREDICTIONS_EMPTY");
    });

    it("rejects an invalid case input", () => {
        // 시작과 종료 시각이 같은 판례 생성
        const input = agentCase({ endMs: 1000 });
        // 판례 형식 오류 거절 확인
        rejects([item(input, [bundle()])], "AGENT_CASE_INVALID");
    });

    it.each<[string, unknown]>([
        ["an object instead of a list", bundle()],
        ["an empty list", []]
    ])("rejects reviews given as %s", (_, reviews) => {
        // 목록 아닌 묶음과 빈 묶음 목록 거절 확인
        rejects([item(agentCase(), reviews)], "AGENT_REVIEW_INVALID");
    });

    it.each<[string, (r: AgentReviewV1) => unknown]>([
        ["another schema version", (r) => ({ ...r, schemaVersion: "agent-review-v0" })],
        ["a numeric case id", (r) => ({ ...r, caseId: 1 })],
        ["a missing input hash", (r) => ({ ...r, inputSha256: null })],
        ["an agent without a version", (r) => ({ ...r, agent: { id: r.agent.id } })],
        ["a trace object", (r) => ({ ...r, trace: {} })],
        ["five trace steps", (r) => ({ ...r, trace: r.trace.slice(0, 5) })],
        ["a repeated fact key", (r) => retrace(r, (s) => ({ ...s, factKey: "pulling" }))],
        ["an unknown fact key", (r) => retrace(r, (s, i) => (i ? s : { ...s, factKey: "kick" }))],
        ["an unknown state", (r) => retrace(r, (s) => ({ ...s, state: "MAYBE" }))]
    ])("rejects a review with %s", (_, change) => {
        // 변경 묶음 하나의 형식 오류 거절 확인
        rejects([item(agentCase(), [change(bundle())])], "AGENT_REVIEW_INVALID");
    });

    it.each<[string, Partial<AgentReviewV1>]>([
        ["another case id", { caseId: "case-2" }],
        ["another input hash", { inputSha256: "0".repeat(64) }]
    ])("rejects a review with %s than its item", (_, change) => {
        // 판례와 다른 식별자 또는 입력 해시의 묶음 거절 확인
        rejects([item(agentCase(), [{ ...bundle(), ...change }])], "AGENT_REVIEW_MISMATCH");
    });

    it.each<[string, (r: AgentReviewV1) => unknown]>([
        ["a changed state", (r) => retrace(r, (s, i) => (i ? s : { ...s, state: flip(s.state) }))],
        ["reversed steps", (r) => ({ ...r, trace: [...r.trace].reverse() })]
    ])("rejects a later review with %s", (_, change) => {
        // 첫 묶음 생성
        const first = bundle();
        // 첫 묶음과 다른 이력의 둘째 묶음 거절 확인
        rejects([item(agentCase(), [first, change(first)])], "AGENT_TRACE_MISMATCH");
    });

    it("rejects another agent in a later review of the same item", () => {
        // 첫 묶음 생성
        const first = bundle();
        // 다른 판 번호 에이전트의 둘째 묶음 생성
        const second = { ...first, agent: OTHER };
        // 생산자 불일치 거절 확인
        rejects([item(agentCase(), [first, second])], "AGENT_PRODUCER_MISMATCH");
    });

    it("rejects another agent in a later item", () => {
        // 사건 식별자가 다른 둘째 판례 생성
        const input = agentCase({ caseId: "case-2", eventId: "event-2" });
        // 다른 판 번호 에이전트의 둘째 판례 묶음 생성
        const second = { ...bundle(input), agent: OTHER };
        // 생산자 불일치 거절 확인
        rejects(
            [item(agentCase(), [bundle()]), item(input, [second])],
            "AGENT_PRODUCER_MISMATCH"
        );
    });

    it("rejects two cases with the same proposition keys", () => {
        // 판례 식별자만 다른 둘째 판례 생성
        const input = agentCase({ caseId: "case-2" });
        // 같은 결합 필드 예측 중복 거절 확인
        rejects(
            [item(agentCase(), [bundle()]), item(input, [bundle(input)])],
            "AGENT_PREDICTION_DUPLICATE"
        );
    });

    it("turns one case into six predictions from the first review trace", () => {
        // 판례 생성
        const input = agentCase();
        // 판례 묶음 생성
        const review = bundle(input);
        // 같은 이력 두 묶음의 판례 하나 예측 자료 생성
        const result = agentPredictions([item(input, [review, review])]);
        // 최상위 필드 세 종 확인
        expect(Object.keys(result).sort()).toEqual(["predictions", "producer", "schemaVersion"]);
        // 자료 버전 확인
        expect(result.schemaVersion).toBe("holding-predictions-v1");
        // 생산자의 묶음 에이전트 일치 확인
        expect(result.producer).toEqual(review.agent);
        // 예측 여섯 개 확인
        expect(result.predictions).toHaveLength(6);
        // 예측별 결합 필드 일곱 종과 예측 상태 필드 확인
        expect(result.predictions.map((p) => Object.keys(p).sort())).toEqual(
            FACTS.map(() => [...JOIN, "predicted"].sort())
        );
        // 사실 키 집합의 관측 여섯 키 일치 확인
        expect(new Set(result.predictions.map((p) => p.factKey))).toEqual(new Set(FACTS));
        // 이력 단계 순서의 사실 키 확인
        expect(result.predictions.map((p) => p.factKey)).toEqual(
            review.trace.map((s) => `observations.${s.factKey}`)
        );
        // 이력 상태의 예측 상태 일치 확인
        expect(result.predictions.map((p) => p.predicted)).toEqual(
            review.trace.map((s) => s.state)
        );
        // 판례 결합 필드 복사 확인
        expect(result.predictions[0]).toMatchObject({
            sourceSha256: input.sourceSha256,
            eventId: input.eventId,
            actorId: input.actorId,
            targetId: input.targetId,
            startMs: input.startMs,
            endMs: input.endMs
        });
    });

    it("turns two cases into twelve predictions in item order", () => {
        // 사건 식별자가 다른 둘째 판례 생성
        const input = agentCase({ caseId: "case-2", eventId: "event-2" });
        // 두 판례의 예측 자료 생성
        const result = agentPredictions([
            item(agentCase(), [bundle()]),
            item(input, [bundle(input)])
        ]);
        // 예측 열두 개 확인
        expect(result.predictions).toHaveLength(12);
        // 항목 순서의 사건 식별자 확인
        expect(result.predictions.map((p) => p.eventId)).toEqual([
            ...FACTS.map(() => "event-1"),
            ...FACTS.map(() => "event-2")
        ]);
        // 생산자의 시험 보정 방법 일치 확인
        expect(result.producer).toEqual(agentPreset.method);
    });
});
