// 설명과 설명 줄과 사건 행위와 주장과 질문과 사건 기록과 규정 인용 자료형 가져오기
import type {
    AgentExplanation,
    AgentLine,
    IncidentAction,
    IncidentAssertion,
    IncidentQuestion,
    IncidentRecordV1,
    RuleCitation
} from "@replay/shared-types";
// 실행 결과와 실행 이력 단계 자료형 가져오기
import type { AgentRun, AgentStep } from "./controller";
// 진단 평가 결과 자료형 가져오기
import type { AgentEvaluation } from "./evaluation";

// 진단 전용 요약 머리말 정의
const LEAD = "진단 전용 · ";

// 표시 가능한 규정 요약 보존 내용 접두 정의
const DIGEST = "규정 요약:";

// 시점 결합 실패 요약 문장 정의
const UNBOUND = "판례 시점을 결합하지 못해 사건 기록과 평가를 만들지 않았습니다";

// 주장 상태별 표시 이름 정의
const LABELS: Readonly<Partial<Record<IncidentAssertion["state"], string>>> = {
    CONFIRMED: "확인",
    REFUTED: "부정",
    UNKNOWN: "미확인"
};

// 완료 성립 결론 값별 요약 문장 정의
const VERDICTS = {
    HOLDING_OFFENCE: "잡기 반칙이 성립한다고 평가했습니다",
    NO_HOLDING_OFFENCE: "잡기 반칙이 성립하지 않는다고 평가했습니다",
    PUSHING_OFFENCE: "밀기 반칙이 성립한다고 평가했습니다",
    NO_PUSHING_OFFENCE: "밀기 반칙이 성립하지 않는다고 평가했습니다",
    TACKLE_OFFENCE: "태클 반칙이 성립한다고 평가했습니다",
    NO_TACKLE_OFFENCE: "태클 반칙이 성립하지 않는다고 평가했습니다",
    HANDBALL_OFFENCE: "핸드볼 반칙이 성립한다고 평가했습니다",
    NO_HANDBALL_OFFENCE: "핸드볼 반칙이 성립하지 않는다고 평가했습니다"
} as const;

// 규정 인용 수집 순서의 질문 목록 정의
const QUESTIONS: readonly IncidentQuestion[] = [
    "offence",
    "risk",
    "restart",
    "disciplinary",
    "originalDecisionComparison",
    "varIntervention"
];

// 잡기 동작 행위의 자료 구조 정의
type Holding = Extract<IncidentAction, { type: "HOLDING_MOTION" }>;

// 주장 상태의 표시 이름과 이름 없는 상태 그대로 반환
const label = (state: IncidentAssertion["state"]) => LABELS[state] ?? state;

// 사건 기록의 잡기 행위 참조
function holding(record: IncidentRecordV1): Holding {
    // 첫 행위 참조
    const [first] = record.actions;
    // 잡기 행위 없음 거절
    if (first?.type !== "HOLDING_MOTION") throw new Error("AGENT_EXPLANATION_INVALID");
    // 잡기 행위 반환
    return first;
}

// 평가 승인 여부의 승인 표시 문장 반환
function mark(evaluation: AgentEvaluation | null, id: string): string {
    // 평가 없음의 빈 표시 반환
    if (evaluation === null) return "";
    // 승인 사실 포함 여부의 승인 또는 미승인 표시 반환
    return evaluation.admission.factIds.has(id) ? " · 승인" : " · 미승인";
}

// 실행 이력 단계와 기록 관측 주장과 승인 표시의 사실 줄 생성
function fact(
    step: AgentStep,
    observations: Holding["observations"] | null,
    evaluation: AgentEvaluation | null
): AgentLine {
    // 결정 구간 문장 생성
    const span = step.startMs !== null ? `${step.startMs}~${step.endMs}ms` : "없음";
    // 상태와 구간과 프레임 수와 사유의 이력 문장 생성
    const text = [
        `${step.factKey} ${label(step.state)}`,
        `구간 ${span}`,
        `프레임 ${step.frames.length}개`,
        `사유 ${step.reasons.join(" ") || "없음"}`
    ].join(" · ");
    // 사건 기록 없음의 빈 연결 줄 반환
    if (observations === null) return { text, factIds: [], evidenceIds: [], ruleIds: [] };
    // 같은 사실의 기록 관측 주장 참조
    const a = observations[step.factKey];
    // 이력과 기록 상태 차이의 기록 낮춤 문장 생성
    const shift =
        a.state === step.state ? "" : ` · 기록 ${label(a.state)} ${a.reasons.join(" ")}`;
    // 기록 주장 연결과 승인 표시의 사실 줄 반환
    return {
        text: text + shift + mark(evaluation, a.id),
        factIds: [a.id],
        evidenceIds: [...a.evidenceIds],
        ruleIds: []
    };
}

// 평가별 질문 순서 규정 인용 중 규정 식별자별 첫 인용 목록 생성
function cited(evaluation: AgentEvaluation | null): RuleCitation[] {
    // 평가별 질문 순서 인용 목록 생성
    const all = (evaluation?.evaluations ?? []).flatMap((e) =>
        QUESTIONS.flatMap((q) => e.conclusions[q].citations)
    );
    // 규정 식별자별 첫 인용 반환
    return all.filter((c, i) => all.findIndex((d) => d.ruleId === c.ruleId) === i);
}

// 규정 요약 접두 보존 내용 또는 조항 번호의 규정 줄 생성
function rule(c: RuleCitation): AgentLine {
    // 요약 접두 보존 내용과 그 밖 조항 번호의 문장 생성
    const text = c.quoteSnapshot.startsWith(DIGEST)
        ? c.quoteSnapshot
        : `규정 ${c.law} ${c.section}`;
    // 규정 식별자 연결 줄 반환
    return { text, factIds: [], evidenceIds: [], ruleIds: [c.ruleId] };
}

// 사건 기록과 평가와 단계 사유의 진단 전용 요약 문장 생성
function summary(
    record: IncidentRecordV1 | null,
    evaluation: AgentEvaluation | null,
    reasons: readonly string[]
): string {
    // 사건 기록 없음의 단계 사유를 붙인 결합 실패 요약 반환
    if (record === null) return `${LEAD}${UNBOUND} · 사유 ${reasons.join(" ")}`;
    // 평가 없음의 평가 미실행 요약 반환
    if (evaluation === null) return `${LEAD}평가를 실행하지 않았습니다`;
    // 규정 문맥 없음의 판본 미연결 요약 반환
    if (evaluation.reasons.includes("RULE_CONTEXT_UNAVAILABLE")) {
        // 판본 미연결 요약 반환
        return `${LEAD}규정 판본이 연결되지 않아 평가하지 않았습니다`;
    }
    // 첫 행위 성립 결론 참조
    const offence = evaluation.evaluations[0]?.conclusions.offence;
    // 평가 목록 없음의 결과 없음 요약 반환
    if (offence === undefined) return `${LEAD}평가 결과가 없습니다`;
    // 완료 결론의 성립 또는 불성립 요약 반환
    if (offence.status === "COMPLETED") return LEAD + VERDICTS[offence.value];
    // 그 밖 상태의 보류와 사유 요약 반환
    return `${LEAD}판단을 보류했습니다 · 사유 ${offence.reasonCodes.join(" ")}`;
}

// 실행 이력과 사건 기록과 평가와 단계 사유의 진단 전용 요약과 설명 줄 생성
export function agentExplanation(args: Readonly<{
    run: AgentRun;
    record: IncidentRecordV1 | null;
    evaluation: AgentEvaluation | null;
    reasons: readonly string[];
}>): AgentExplanation {
    // 실행 결과와 사건 기록과 평가와 단계 사유 참조
    const { run, record, evaluation, reasons } = args;
    // 사건 기록의 잡기 관측 주장 묶음 참조
    const observations = record === null ? null : holding(record).observations;
    // 실행 이력 순서의 사실 줄 목록 생성
    const facts = run.trace.map((step) => fact(step, observations, evaluation));
    // 규정 식별자별 첫 인용의 규정 줄 목록 생성
    const rules = cited(evaluation).map(rule);
    // 요약과 사실 줄과 규정 줄 순서의 설명 반환
    return { summary: summary(record, evaluation, reasons), lines: [...facts, ...rules] };
}
