// 규정 에이전트 진단 설명 생성 시험
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { KNOWN_RULE_VERSION_IDS } from "@replay/rule-data";
import {
    INCIDENT_OBSERVATION_KEYS,
    type AgentFact,
    type IncidentConclusion,
    type IncidentEvaluationV1,
    type IncidentRecordV1,
    type InteractionObservationV1,
    type RuleCitation
} from "@replay/shared-types";
import {
    agentRun,
    CAMERA,
    type AgentRun,
    type AgentStep
} from "../../src/application/use-cases/agent/controller";
import {
    agentEvaluation,
    type AgentEvaluation,
    type AgentMethods
} from "../../src/application/use-cases/agent/evaluation";
import { agentExplanation } from "../../src/application/use-cases/agent/explain";
import {
    agentMemory,
    memoryWrite,
    type AgentSlot
} from "../../src/application/use-cases/agent/memory";
import { agentMatch, agentRecord } from "../../src/application/use-cases/agent/record";
import { agentView, type AgentView } from "../../src/application/use-cases/agent/view";
import { agentCase, agentPreset, agentSample } from "../fixtures/agent";

// 잡기 관측 키 목록 정의
const HOLDING = INCIDENT_OBSERVATION_KEYS.HOLDING_MOTION;

// 알려진 규정 판본 목록의 첫 판본 참조
const edition = KNOWN_RULE_VERSION_IDS[0];

// 규정 판본 목록 비어 있음 거절
if (edition === undefined) throw new Error("EDITION_MISSING");

// 진단 전용 요약 머리말 정의
const LEAD = "진단 전용 · ";

// 결정 근거 없음과 카메라 움직임 미보정의 기록 낮춤 사유 문장 정의
const MISSING = `DECISIVE_EVIDENCE_MISSING ${CAMERA}`;

// 접두 없는 합성 보존 내용 정의
const RAW = "합성 보존 문장";

// 결합 실패 사유 목록 정의
const UNBOUND = ["BOUND_VIEW_MISSING"];

// 선행 미확인 칸 정의
const PENDING: AgentSlot = {
    state: "UNKNOWN",
    reasons: ["PREREQUISITE_UNKNOWN", CAMERA],
    startMs: null,
    endMs: null,
    frames: [],
    measure: null,
    direction: null
};

// 시험 보정 방법과 여섯 관측 키의 서버 고정 검증 방법 목록 정의
const METHODS: AgentMethods = [{
    id: "brain-agent",
    version: agentPreset.method.version,
    validationReportSha256: "a".repeat(64),
    factKeys: HOLDING.map((k) => `observations.${k}`)
}];

// 시험 보정 우선순위 순서 사실 목록 정의
const ORDER = [...HOLDING].sort(
    (x, y) => agentPreset.facts[x].priority - agentPreset.facts[y].priority
);

// 관측 근거 항목의 자료 구조 정의
type Evidence = InteractionObservationV1["evidence"][number];

// 사실별 지정 칸의 자료 구조 정의
type Slots = Partial<Record<AgentFact, AgentSlot>>;

// 질문별 결론 묶음의 자료 구조 정의
type Conclusions = IncidentEvaluationV1["conclusions"];

// 문자열 내용 해시 계산
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

// 선행 미확인 사실 줄 문장 생성
const waiting = (fact: string) =>
    `${fact} 미확인 · 구간 없음 · 프레임 0개 · 사유 ${PENDING.reasons.join(" ")}`;

// 지정 순번과 시각의 프레임 근거 생성
function frame(evidenceIndex: number, timestampMs: number): Evidence {
    // 시각 이름의 프레임 경로 정의
    const path = `frames/${timestampMs}.jpg`;
    // 직전 100 구간과 프레임 시각과 경로 해시의 프레임 근거 반환
    return {
        evidenceIndex,
        kind: "FRAME",
        path,
        timestampMs,
        startMs: Math.max(0, timestampMs - 100),
        endMs: timestampMs,
        contentSha256: sha(path),
        coversMeasurementWindow: false
    };
}

// 지정 순번과 구간의 클립 근거 생성
function clip(evidenceIndex: number, startMs: number, endMs: number): Evidence {
    // 구간 이름의 클립 경로 정의
    const path = `clips/${startMs}-${endMs}.mp4`;
    // 지정 구간과 경로 해시의 클립 근거 반환
    return {
        evidenceIndex,
        kind: "CLIP",
        path,
        timestampMs: endMs,
        startMs,
        endMs,
        contentSha256: sha(path),
        coversMeasurementWindow: false
    };
}

// 지정 근거 표본 하나의 결합 시점 생성
function bound(evidence: Evidence[]): AgentView {
    // 1000 시각 측정값 없는 표본의 시점 결합 결과 참조
    const { view } = agentView(
        [{ ...agentSample({ timestampMs: 1000 }), evidence }],
        agentCase()
    );
    // 결합 실패 거절
    if (view === null) throw new Error("VIEW_MISSING");
    // 결합 시점 반환
    return view;
}

// 결정 구간과 표본 시각의 결정 칸 생성
function decided(
    state: "CONFIRMED" | "REFUTED",
    startMs: number,
    endMs: number,
    frames: readonly number[]
): AgentSlot {
    // 사유와 측정값 없는 결정 칸 반환
    return { state, reasons: [], startMs, endMs, frames, measure: null, direction: null };
}

// 지정 칸과 나머지 선행 미확인 칸의 우선순위 순서 기억과 이력 생성
function run(slots: Slots): AgentRun {
    // 우선순위 순서 사실별 칸 목록 생성
    const cells = ORDER.map((fact) => [fact, slots[fact] ?? PENDING] as const);
    // 우선순위 순서로 칸을 기록한 기억 생성
    const memory = cells.reduce(
        (done, [fact, slot]) => memoryWrite(done, fact, slot),
        agentMemory()
    );
    // 결정 칸에 카메라 사유만 둔 실행 이력 생성
    const trace = cells.map(([fact, slot], i): AgentStep => ({
        ...slot,
        step: i + 1,
        factKey: fact,
        skill: agentPreset.facts[fact].skill,
        reasons: slot.state === "UNKNOWN" ? slot.reasons : [CAMERA]
    }));
    // 기억과 이력의 실행 결과 반환
    return { memory, trace };
}

// 실행 결과와 근거와 경기 정보의 사건 기록 생성
function build(
    result: AgentRun,
    evidence: Evidence[],
    match: IncidentRecordV1["match"] = agentMatch(agentCase())
): IncidentRecordV1 {
    // 기본 판례와 시험 보정 방법의 사건 기록 반환
    return agentRecord({
        input: agentCase(),
        view: bound(evidence),
        run: result,
        match,
        method: agentPreset.method
    }).record;
}

// 사건 기록 근거의 식별자별 내용 해시 대응 생성
const hashes = (record: IncidentRecordV1) =>
    new Map(record.evidence.map((e) => [e.id, e.contentSha256]));

// 사건 기록의 잡기 행위 참조
function motion(record: IncidentRecordV1) {
    // 첫 행위 참조
    const [first] = record.actions;
    // 잡기 행위 없음 거절
    if (first?.type !== "HOLDING_MOTION") throw new Error("HOLDING_ACTION_MISSING");
    // 잡기 행위 반환
    return first;
}

// 동작 확인과 근거 없는 접촉 반박 칸의 실행 결과와 사건 기록 생성
function mixed() {
    // 동작 확인과 근거 없는 접촉 반박과 나머지 선행 미확인 칸의 실행 결과 생성
    const result = run({
        actionObserved: decided("CONFIRMED", 1000, 1100, [1000, 1100]),
        bodyOrEquipmentContact: decided("REFUTED", 1500, 1700, [1500, 1600, 1700])
    });
    // 결정 구간 클립과 프레임 근거 표본의 사건 기록과 실행 결과 반환
    return { result, record: build(result, [clip(0, 1000, 1400), frame(1, 1000)]) };
}

// 혼합 사건 기록과 그 기록의 평가 생성 함수의 진단 설명 생성
function explain(evaluate: (record: IncidentRecordV1) => AgentEvaluation | null) {
    // 혼합 실행 결과와 사건 기록 생성
    const { result, record } = mixed();
    // 빈 단계 사유의 진단 설명 반환
    return agentExplanation({ run: result, record, evaluation: evaluate(record), reasons: [] });
}

// 결합 실패 실행 결과의 사건 기록 없는 진단 설명 생성
function unbound(result: AgentRun = agentRun({ view: null, reasons: UNBOUND }, agentPreset)) {
    // 결합 실패 사유의 진단 설명 반환
    return agentExplanation({ run: result, record: null, evaluation: null, reasons: UNBOUND });
}

// 지정 사유와 인용의 미지원 결론 생성
function idle(reason: string, citations: readonly RuleCitation[] = []): IncidentConclusion<never> {
    // 빈 값과 빈 미확인 사실의 미지원 결론 반환
    return {
        status: "UNSUPPORTED",
        value: null,
        missingFacts: [],
        reasonCodes: [reason],
        citations
    };
}

// 지정 값의 완료 성립 결론 생성
function verdict(value: "HOLDING_OFFENCE" | "NO_HOLDING_OFFENCE"): Conclusions["offence"] {
    // 빈 사실과 근거와 인용의 완료 결론 반환
    return { status: "COMPLETED", value, factIds: [], evidenceIds: [], citations: [] };
}

// 지정 결론만 바꾼 여섯 질문 결론 묶음 생성
function conclusions(changes: Partial<Conclusions> = {}): Conclusions {
    // 여섯 질문의 미지원 결론에 바꿀 결론을 결합한 묶음 반환
    return {
        offence: idle("OFFENCE_IDLE"),
        risk: idle("RISK_IDLE"),
        restart: idle("RESTART_IDLE"),
        disciplinary: idle("DISCIPLINARY_IDLE"),
        originalDecisionComparison: idle("COMPARISON_IDLE"),
        varIntervention: idle("VAR_IDLE"),
        ...changes
    };
}

// 지정 결론 묶음 목록의 빈 승인 합성 진단 평가 생성
function synthetic(...sets: Conclusions[]): AgentEvaluation {
    // 빈 승인과 결론만 둔 평가 목록과 빈 보류 사유 반환
    return {
        admission: {
            incidentId: "incident-1",
            sourceSha256: "a".repeat(64),
            recordSha256: "b".repeat(64),
            factIds: new Set<string>(),
            evidenceHashes: new Map<string, string>()
        },
        evaluations: sets.map((set) => ({ conclusions: set }) as IncidentEvaluationV1),
        reasons: []
    };
}

// 지정 식별자와 항목과 보존 내용의 합성 규정 인용 생성
function cite(ruleId: string, section: string, quoteSnapshot: string): RuleCitation {
    // 합성 판본과 해시의 주 관련 인용 반환
    return {
        ruleId,
        ruleRevision: 1,
        ruleContentSha256: "c".repeat(64),
        authority: "IFAB",
        edition: "edition-1",
        law: "12",
        section,
        relevance: "PRIMARY",
        quoteSnapshot,
        sourcePage: null
    };
}

// 설명의 규정 줄 목록 참조
const rules = (explanation: ReturnType<typeof agentExplanation>) =>
    explanation.lines.filter((l) => l.ruleIds.length > 0);

describe("agentExplanation fact lines", () => {
    it("links each trace step to its assertion with downgrade and approval suffixes", () => {
        // 동작 확인과 근거 없는 접촉 반박의 실행 결과와 사건 기록 생성
        const { result, record } = mixed();
        // 잡기 관측 주장 참조
        const { observations } = motion(record);
        // 시험 방법의 진단 평가 생성
        const evaluation = agentEvaluation(record, hashes(record), METHODS);
        // 진단 설명의 줄 목록 참조
        const { lines } = agentExplanation({ run: result, record, evaluation, reasons: [] });
        // 우선순위 순서 사실 줄의 기록 낮춤과 승인 표시 문장 확인
        expect(lines.map((l) => l.text)).toEqual([
            `actionObserved 확인 · 구간 1000~1100ms · 프레임 2개 · 사유 ${CAMERA} · 승인`,
            `bodyOrEquipmentContact 부정 · 구간 1500~1700ms · 프레임 3개 · 사유 ${CAMERA}` +
                ` · 기록 미확인 ${MISSING} · 미승인`,
            ...ORDER.slice(2).map((k) => `${waiting(k)} · 미승인`)
        ]);
        // 사실 줄별 주장 식별자와 근거 식별자와 빈 규정 식별자 확인
        expect(lines.map((l) => [l.factIds, l.evidenceIds, l.ruleIds])).toEqual(
            ORDER.map((k) => [[observations[k].id], observations[k].evidenceIds, []])
        );
        // 동작 확인 주장의 클립과 프레임 근거 둘 확인
        expect(observations.actionObserved.evidenceIds).toHaveLength(2);
    });

    it("drops the approval suffix but keeps the downgrade suffix without an evaluation", () => {
        // 평가 없는 진단 설명의 문장 목록 생성
        const texts = explain(() => null).lines.map((l) => l.text);
        // 승인 표시 없는 기록 낮춤 문장 확인
        expect(texts).toEqual([
            `actionObserved 확인 · 구간 1000~1100ms · 프레임 2개 · 사유 ${CAMERA}`,
            `bodyOrEquipmentContact 부정 · 구간 1500~1700ms · 프레임 3개 · 사유 ${CAMERA}` +
                ` · 기록 미확인 ${MISSING}`,
            ...ORDER.slice(2).map(waiting)
        ]);
    });

    it("lists unbound steps with empty ids and a none marker for empty reasons", () => {
        // 결합 실패 사유의 실제 실행 결과 생성
        const failed = agentRun({ view: null, reasons: UNBOUND }, agentPreset);
        // 첫 단계 사유만 비운 실행 결과 생성
        const bare = {
            ...failed,
            trace: failed.trace.map((s) => (s.step === 1 ? { ...s, reasons: [] } : s))
        };
        // 사건 기록 없는 진단 설명의 줄 목록 참조
        const { lines } = unbound(bare);
        // 빈 사유 문장과 결합 실패 사유 문장 확인
        expect(lines.map((l) => l.text)).toEqual(
            ORDER.map((k, i) => {
                // 첫 단계의 없음과 나머지 단계의 결합 실패 사유 문장 정의
                const reasons = i === 0 ? "없음" : `BOUND_VIEW_MISSING ${CAMERA}`;
                // 구간과 프레임 없는 미확인 문장 반환
                return `${k} 미확인 · 구간 없음 · 프레임 0개 · 사유 ${reasons}`;
            })
        );
        // 모든 줄의 빈 식별자 확인
        expect(lines.map((l) => [l.factIds, l.evidenceIds, l.ruleIds])).toEqual(
            ORDER.map(() => [[], [], []])
        );
    });
});

describe("agentExplanation summary", () => {
    it("explains a binding failure with the stage reasons when there is no record", () => {
        // 결합 실패 요약 확인
        expect(unbound().summary).toBe(
            `${LEAD}판례 시점을 결합하지 못해 사건 기록과 평가를 만들지 않았습니다` +
                " · 사유 BOUND_VIEW_MISSING"
        );
    });

    it("says the evaluation did not run when a record has no evaluation", () => {
        // 평가 미실행 요약 확인
        expect(explain(() => null).summary).toBe(`${LEAD}평가를 실행하지 않았습니다`);
    });

    it("says no edition is linked for RULE_CONTEXT_UNAVAILABLE", () => {
        // 판본 없는 실제 평가의 진단 설명 생성
        const explanation = explain((r) => agentEvaluation(r, hashes(r), METHODS));
        // 판본 미연결 요약 확인
        expect(explanation.summary).toBe(`${LEAD}규정 판본이 연결되지 않아 평가하지 않았습니다`);
    });

    it("says there is no result for an empty evaluation list", () => {
        // 빈 평가 목록 요약 확인
        expect(explain(() => synthetic()).summary).toBe(`${LEAD}평가 결과가 없습니다`);
    });

    it("states an established offence for a completed HOLDING_OFFENCE", () => {
        // 성립 완료 결론의 합성 평가 생성
        const evaluation = synthetic(conclusions({ offence: verdict("HOLDING_OFFENCE") }));
        // 반칙 성립 요약 확인
        expect(explain(() => evaluation).summary).toBe(
            `${LEAD}잡기 반칙이 성립한다고 평가했습니다`
        );
    });

    it("states no offence for a completed NO_HOLDING_OFFENCE", () => {
        // 불성립 완료 결론의 합성 평가 생성
        const evaluation = synthetic(conclusions({ offence: verdict("NO_HOLDING_OFFENCE") }));
        // 반칙 불성립 요약 확인
        expect(explain(() => evaluation).summary).toBe(
            `${LEAD}잡기 반칙이 성립하지 않는다고 평가했습니다`
        );
    });

    it("defers with the offence reason codes for any other status", () => {
        // 사유 둘의 보류 결론 정의
        const offence: Conclusions["offence"] = {
            status: "UNDETERMINED",
            value: null,
            missingFacts: [],
            reasonCodes: ["HOLDING_FACTS_UNDETERMINED", "OBSERVATION_CONFLICT"],
            citations: []
        };
        // 보류 결론의 진단 설명 생성
        const explanation = explain(() => synthetic(conclusions({ offence })));
        // 보류와 두 사유 요약 확인
        expect(explanation.summary).toBe(
            `${LEAD}판단을 보류했습니다 · 사유 HOLDING_FACTS_UNDETERMINED OBSERVATION_CONFLICT`
        );
    });
});

describe("agentExplanation rule lines", () => {
    it("shows only a prefixed snapshot and the law and section otherwise", () => {
        // 요약 접두 인용과 접두 없는 인용의 합성 평가 생성
        const evaluation = synthetic(conclusions({
            offence: idle("OFFENCE_IDLE", [
                cite("rule-a", "1", "규정 요약: 합성 요약"),
                cite("rule-b", "3", RAW)
            ])
        }));
        // 합성 평가의 진단 설명 생성
        const explanation = explain(() => evaluation);
        // 요약 접두 문장과 조항 번호 문장의 규정 줄 확인
        expect(rules(explanation)).toEqual([
            { text: "규정 요약: 합성 요약", factIds: [], evidenceIds: [], ruleIds: ["rule-a"] },
            { text: "규정 12 3", factIds: [], evidenceIds: [], ruleIds: ["rule-b"] }
        ]);
        // 접두 없는 보존 내용 미출력 확인
        expect(explanation.lines.some((l) => l.text.includes(RAW))).toBe(false);
    });

    it("keeps the first citation per ruleId in question key order across evaluations", () => {
        // 세 질문에 겹치는 인용을 둔 첫 평가 결론 정의
        const first = conclusions({
            offence: idle("OFFENCE_IDLE", [cite("rule-a", "1", "규정 요약: 첫째")]),
            risk: idle("RISK_IDLE", [
                cite("rule-a", "1", "규정 요약: 둘째"),
                cite("rule-c", "5", "규정 요약: 셋째")
            ]),
            restart: idle("RESTART_IDLE", [cite("rule-b", "2", "규정 요약: 넷째")])
        });
        // 겹치는 인용과 새 인용을 둔 둘째 평가 결론 정의
        const second = conclusions({
            varIntervention: idle("VAR_IDLE", [
                cite("rule-c", "5", "규정 요약: 다섯째"),
                cite("rule-d", "7", "규정 요약: 여섯째")
            ])
        });
        // 두 평가의 진단 설명 생성
        const explanation = explain(() => synthetic(first, second));
        // 규정 식별자별 첫 인용 순서 확인
        expect(rules(explanation).map((l) => [l.text, l.ruleIds])).toEqual([
            ["규정 요약: 첫째", ["rule-a"]],
            ["규정 요약: 셋째", ["rule-c"]],
            ["규정 요약: 넷째", ["rule-b"]],
            ["규정 요약: 여섯째", ["rule-d"]]
        ]);
    });
});

describe("agentExplanation wording", () => {
    it("starts every summary with the diagnostic marker and avoids the misjudgment word", () => {
        // 일곱 요약 분기의 진단 설명 목록 생성
        const outputs = [
            unbound(),
            explain(() => null),
            explain((r) => agentEvaluation(r, hashes(r), METHODS)),
            explain(() => synthetic()),
            explain(() => synthetic(conclusions({ offence: verdict("HOLDING_OFFENCE") }))),
            explain(() => synthetic(conclusions({ offence: verdict("NO_HOLDING_OFFENCE") }))),
            explain(() => synthetic(conclusions()))
        ];
        // 요약과 줄 문장 목록 생성
        const texts = outputs.flatMap((o) => [o.summary, ...o.lines.map((l) => l.text)]);
        // 오심 단어 없음 확인
        expect(texts.some((t) => t.includes("오심"))).toBe(false);
        // 모든 요약의 진단 전용 머리말 확인
        expect(outputs.every((o) => o.summary.startsWith("진단 전용"))).toBe(true);
    });
});

describe("agentExplanation with the real engine", () => {
    it("defers with HOLDING_CONTEXT_UNDETERMINED for an all unknown run and an edition", () => {
        // 판례 구간 전체 클립 근거 목록 정의
        const evidence = [clip(0, 1000, 2000)];
        // 측정값 없는 결합 시점의 실제 실행 결과 생성
        const result = agentRun({ view: bound(evidence), reasons: [] }, agentPreset);
        // 전체 단계 미확인 전제 확인
        expect(result.trace.every((s) => s.state === "UNKNOWN")).toBe(true);
        // 첫 판본의 검증 경기 정보 생성
        const match: IncidentRecordV1["match"] = {
            ...agentMatch(agentCase()),
            ifabVersionId: edition,
            verification: "VERIFIED"
        };
        // 실제 실행 결과와 검증 경기의 사건 기록 생성
        const record = build(result, evidence, match);
        // 실제 엔진의 진단 평가 생성
        const evaluation = agentEvaluation(record, hashes(record), METHODS);
        // 진단 설명 생성
        const explanation = agentExplanation({ run: result, record, evaluation, reasons: [] });
        // 맥락 미확인 보류 요약 확인
        expect(explanation.summary).toBe(
            `${LEAD}판단을 보류했습니다 · 사유 HOLDING_CONTEXT_UNDETERMINED`
        );
        // 우선순위 순서 여섯 사실 줄의 미확인 머리 확인
        expect(explanation.lines.slice(0, 6).map((l) => l.text.split(" · ")[0])).toEqual(
            ORDER.map((k) => `${k} 미확인`)
        );
        // 규정 줄 존재 확인
        expect(explanation.lines.length).toBeGreaterThan(6);
        // 규정 줄의 규정 머리말과 규정 식별자 하나 확인
        expect(
            explanation.lines
                .slice(6)
                .every((l) => l.text.startsWith("규정 ") && l.ruleIds.length === 1)
        ).toBe(true);
    });
});
