// 잡기 관측 키 목록과 사실 이름 자료형 가져오기
import { INCIDENT_OBSERVATION_KEYS, type AgentFact } from "@replay/shared-types";

// 사실 칸 판단 내용의 자료 구조 정의
export type AgentSlot = Readonly<{
    // 판단 상태
    state: "CONFIRMED" | "REFUTED" | "UNKNOWN";
    // 판단 사유 목록
    reasons: readonly string[];
    // 결정 구간 시작 시각
    startMs: number | null;
    // 결정 구간 종료 시각
    endMs: number | null;
    // 결정 구간 표본 프레임 시각 목록
    frames: readonly number[];
    // 판단에 쓴 측정값
    measure: number | null;
    // 방향 기술만 기록하는 행위자에서 대상 방향 표지
    direction: "ACTOR_TO_TARGET" | null;
}>;

// 잡기 관측 사실별 칸 기억의 자료 구조 정의
export type AgentMemory = Readonly<Record<AgentFact, AgentSlot | null>>;

// 잡기 관측 키 순서의 빈 칸 기억 생성
export function agentMemory(): AgentMemory {
    // 관측 키별 빈 칸 생성
    const slots = Object.fromEntries(
        INCIDENT_OBSERVATION_KEYS.HOLDING_MOTION.map((fact) => [fact, null])
    ) as Record<AgentFact, null>;
    // 고정한 빈 칸 기억 반환
    return Object.freeze(slots);
}

// 빈 칸에만 한 번 기록한 새 기억 반환
export function memoryWrite(memory: AgentMemory, fact: AgentFact, slot: AgentSlot): AgentMemory {
    // 이미 채운 칸의 두 번째 기록 거절
    if (memory[fact] !== null) throw new Error("AGENT_MEMORY_CONFLICT");
    // 기록한 칸을 담은 고정 기억 반환
    return Object.freeze({ ...memory, [fact]: slot });
}
