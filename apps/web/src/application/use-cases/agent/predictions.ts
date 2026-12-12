// 판례 입력 형식 검사와 사건 관측 키 목록과 판례와 실행 이력 단계 자료형 가져오기
import {
    agentCaseData,
    INCIDENT_OBSERVATION_KEYS,
    type AgentCaseInput,
    type AgentStep
} from "@replay/shared-types";

// 잡기 관측 사실 하나의 예측 자료 구조 정의
export type AgentPrediction = Readonly<{
    // 원본 영상 내용 해시
    sourceSha256: string;
    // 사건 식별자
    eventId: string;
    // 행위자 식별자
    actorId: string;
    // 대상 식별자
    targetId: string;
    // 판례 구간 시작 시각
    startMs: number;
    // 판례 구간 종료 시각
    endMs: number;
    // 관측 사실 키
    factKey: string;
    // 예측 판단 상태
    predicted: "CONFIRMED" | "REFUTED" | "UNKNOWN";
}>;

// 생산자와 예측 목록의 잡기 예측 자료 구조 정의
export type AgentPredictions = Readonly<{
    // 확인할 버전
    schemaVersion: "holding-predictions-v1";
    // 예측 생산 에이전트 방법과 판 번호
    producer: Readonly<{ id: string; version: string }>;
    // 항목 순서와 이력 단계 순서의 예측 목록
    predictions: readonly AgentPrediction[];
}>;

// 형식 검사 전 판례 입력과 입력 해시와 진단 묶음 목록의 변환 항목 자료 구조 정의
type Item = Readonly<{
    // 형식 검사 전 판례 입력
    input: unknown;
    // 판례 파일 내용 해시
    inputSha256: string;
    // 형식 검사 전 진단 묶음 목록
    reviews: unknown;
}>;

// 검사 전 임의 객체의 자료 구조 정의
type Data = Record<string, unknown>;

// 원소 하나 이상 목록의 자료 구조 정의
type Some<T> = readonly [T, ...T[]];

// 이력 단계 사실 키와 판단 상태의 자료 구조 정의
type Step = Pick<AgentStep, "factKey" | "state">;

// 최소 형식 검사를 통과한 진단 묶음의 자료 구조 정의
type Shape = Readonly<{
    // 판례 식별자
    caseId: string;
    // 판례 입력 내용 해시
    inputSha256: string;
    // 에이전트 방법과 판 번호
    agent: Readonly<{ id: string; version: string }>;
    // 실행 이력 단계 목록
    trace: readonly Step[];
}>;

// 판례 입력 검사를 통과한 변환 항목의 자료 구조 정의
type Entry<T> = Readonly<{
    // 형식 검사를 통과한 판례 입력
    input: AgentCaseInput;
    // 판례 파일 내용 해시
    inputSha256: string;
    // 진단 묶음 목록
    reviews: Some<T>;
}>;

// 판단 상태 목록 정의
const STATES: readonly string[] = ["CONFIRMED", "REFUTED", "UNKNOWN"];

// 잡기 관측 사실 키 목록 정의
const FACTS: readonly string[] = INCIDENT_OBSERVATION_KEYS.HOLDING_MOTION;

// 객체 형식 확인
const object = (v: unknown): v is Data =>
    v !== null && typeof v === "object" && !Array.isArray(v);

// 원소 하나 이상 목록 확인
const some = <T>(v: readonly T[]): v is Some<T> => v.length > 0;

// 이력 단계의 사실 키와 판단 상태 형식 확인
const step = (v: unknown): v is Step =>
    object(v) &&
    typeof v.factKey === "string" &&
    FACTS.includes(v.factKey) &&
    typeof v.state === "string" &&
    STATES.includes(v.state);

// 잡기 관측 사실 여섯 종이 한 번씩 나오는 이력 형식 확인
const trace = (v: unknown): v is readonly Step[] =>
    Array.isArray(v) &&
    v.length === FACTS.length &&
    v.every(step) &&
    new Set(v.map((s) => s.factKey)).size === FACTS.length;

// 에이전트 방법 식별자와 판 번호 형식 확인
const agent = (v: unknown) =>
    object(v) && typeof v.id === "string" && typeof v.version === "string";

// 진단 묶음 최소 형식 확인
const form = (v: unknown): v is Shape =>
    object(v) &&
    v.schemaVersion === "agent-review-v1" &&
    typeof v.caseId === "string" &&
    typeof v.inputSha256 === "string" &&
    agent(v.agent) &&
    trace(v.trace);

// 이력 단계 순서의 사실 키와 판단 상태 비교 문자열 생성
const sequence = (r: Shape) => JSON.stringify(r.trace.map((s) => [s.factKey, s.state]));

// 예측 결합 필드 일곱 종의 비교 문자열 생성
const rowKey = (p: AgentPrediction) =>
    JSON.stringify([
        p.sourceSha256,
        p.eventId,
        p.actorId,
        p.targetId,
        p.startMs,
        p.endMs,
        p.factKey
    ]);

// 원소 하나 이상 목록의 원소 순서별 변환 목록 생성
function each<T, U>(list: Some<T>, f: (v: T) => U): Some<U> {
    // 첫 원소와 나머지 원소 참조
    const [head, ...rest] = list;
    // 첫 원소부터 차례로 변환한 목록 반환
    return [f(head), ...rest.map((v) => f(v))];
}

// 판례 입력과 진단 묶음 목록 형식 검사를 통과한 변환 항목 생성
function entry(item: Item): Entry<unknown> {
    // 판례 입력과 입력 해시와 묶음 목록 참조
    const { input, inputSha256, reviews } = item;
    // 판례 입력 형식 오류 거절
    if (!agentCaseData(input)) throw new Error("AGENT_CASE_INVALID");
    // 목록 아닌 묶음과 빈 묶음 목록 거절
    if (!Array.isArray(reviews) || !some(reviews)) throw new Error("AGENT_REVIEW_INVALID");
    // 검사한 판례와 묶음 목록의 항목 반환
    return { input, inputSha256, reviews };
}

// 최소 형식 검사를 통과한 진단 묶음 반환
function review(v: unknown): Shape {
    // 형식 위반 묶음 거절
    if (!form(v)) throw new Error("AGENT_REVIEW_INVALID");
    // 검사한 묶음 반환
    return v;
}

// 판례 결합 필드 여섯 종과 이력 단계의 예측 하나 생성
function prediction(input: AgentCaseInput, s: Step): AgentPrediction {
    // 판례 결합 필드 복사와 관측 사실 키와 판단 상태의 예측 반환
    return {
        sourceSha256: input.sourceSha256,
        eventId: input.eventId,
        actorId: input.actorId,
        targetId: input.targetId,
        startMs: input.startMs,
        endMs: input.endMs,
        factKey: `observations.${s.factKey}`,
        predicted: s.state
    };
}

// 판례 입력과 판본별 진단 묶음 목록의 잡기 예측 자료 생성
export function agentPredictions(items: readonly Item[]): AgentPredictions {
    // 빈 항목 목록 거절
    if (!some(items)) throw new Error("AGENT_PREDICTIONS_EMPTY");
    // 항목별 판례 입력과 묶음 목록 형식 검사
    const listed = each(items, entry);
    // 항목별 묶음 최소 형식 검사
    const entries = each(listed, (e) => ({ ...e, reviews: each(e.reviews, review) }));
    // 판례 식별자 또는 입력 해시가 항목과 다른 묶음 확인
    const stray = entries.some((e) =>
        e.reviews.some((r) => r.caseId !== e.input.caseId || r.inputSha256 !== e.inputSha256)
    );
    // 항목과 다른 묶음 거절
    if (stray) throw new Error("AGENT_REVIEW_MISMATCH");
    // 항목 첫 묶음과 이력 순서가 다른 묶음 확인
    const drift = entries.some((e) =>
        e.reviews.some((r) => sequence(r) !== sequence(e.reviews[0]))
    );
    // 이력 불일치 거절
    if (drift) throw new Error("AGENT_TRACE_MISMATCH");
    // 첫 항목 첫 묶음의 에이전트 식별자와 판 번호 참조
    const { id, version } = entries[0].reviews[0].agent;
    // 첫 묶음과 다른 에이전트의 묶음 확인
    const rival = entries.some((e) =>
        e.reviews.some((r) => r.agent.id !== id || r.agent.version !== version)
    );
    // 생산자 불일치 거절
    if (rival) throw new Error("AGENT_PRODUCER_MISMATCH");
    // 항목별 첫 묶음 이력 단계 순서의 예측 목록 생성
    const predictions = entries.flatMap((e) =>
        e.reviews[0].trace.map((s) => prediction(e.input, s))
    );
    // 결합 필드 일곱 종이 같은 예측 확인
    if (new Set(predictions.map(rowKey)).size !== predictions.length) {
        // 중복 예측 거절
        throw new Error("AGENT_PREDICTION_DUPLICATE");
    }
    // 자료 버전과 생산자와 예측 목록 반환
    return { schemaVersion: "holding-predictions-v1", producer: { id, version }, predictions };
}
