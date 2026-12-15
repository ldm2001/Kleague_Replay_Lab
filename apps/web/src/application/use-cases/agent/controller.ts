// 잡기 관측 키 목록과 보정과 사실과 기술과 실행 이력 단계 자료형 가져오기
import {
    INCIDENT_OBSERVATION_KEYS,
    type AgentCalibration,
    type AgentFact,
    type AgentFactRule,
    type AgentSkill,
    type AgentStep
} from "@replay/shared-types";
// 빈 기억과 칸 기록과 기억과 칸 자료형 가져오기
import { agentMemory, memoryFile, type AgentMemory, type AgentSlot } from "./memory";
// 기술 이름별 판단 함수 가져오기
import { SKILLS } from "./skills";
// 표본 측정 확인과 행위자 쪽 측정 키 대응 가져오기
import { measured, side } from "./skills/series";
// 결합 시점 자료형 가져오기
import type { AgentView } from "./view";

// 카메라 움직임 미보정 사유 공개
export const CAMERA = "CAMERA_MOTION_UNCOMPENSATED";

// 시점 결합 결과의 자료 구조 정의
export type AgentBound = Readonly<{
    // 결합 시점 또는 결합 실패의 빈 값
    view: AgentView | null;
    // 결합 실패 사유 목록
    reasons: readonly string[];
}>;

// 실행 이력 한 단계 자료형 공개
export type { AgentStep };

// 실행 결과의 자료 구조 정의
export type AgentRun = Readonly<{
    // 사실별 칸 기억
    memory: AgentMemory;
    // 우선순위 순서 실행 이력
    trace: readonly AgentStep[];
}>;

// 사유 목록의 미확인 칸 생성
function pending(reasons: readonly string[]): AgentSlot {
    // 구간과 표본 시각 없는 미확인 칸 반환
    return {
        state: "UNKNOWN",
        reasons: [...reasons],
        startMs: null,
        endMs: null,
        frames: [],
        measure: null,
        direction: null
    };
}

// 사실 규칙의 기술과 문턱 호출 결과 반환
function skillSlot<S extends AgentSkill>(
    entry: AgentFactRule<S>,
    view: AgentView,
    memory: AgentMemory
): AgentSlot {
    // 기술 이름별 판단 함수 호출 결과 반환
    return SKILLS[entry.skill](view, entry.rule, memory);
}

// 결합 결과와 선행 사실 칸과 기술의 사실 칸 판단 반환
function factSlot(
    fact: AgentFact,
    bound: AgentBound,
    calibration: AgentCalibration,
    memory: AgentMemory
): AgentSlot {
    // 사실 규칙 참조
    const entry = calibration.facts[fact];
    // 결합 실패의 결합 사유 미확인 반환
    if (bound.view === null) return pending(bound.reasons);
    // 선행 사실 칸 목록 생성
    const needs = entry.requires.map((name) => memory[name]);
    // 선행 반박의 선행 반박 미확인 반환
    if (needs.some((slot) => slot?.state === "REFUTED")) return pending(["PREREQUISITE_REFUTED"]);
    // 선행 미확인의 선행 미확인 반환
    if (needs.some((slot) => slot?.state !== "CONFIRMED")) {
        // 선행 미확인 칸 반환
        return pending(["PREREQUISITE_UNKNOWN"]);
    }
    // 기술 판단 반환
    return skillSlot(entry, bound.view, memory);
}

// 결합 시점 전체 표본의 대상 카메라 보정 속도 측정 확인
function compensated(view: AgentView | null): boolean {
    // 결합 시점 없음과 빈 표본 목록의 미보정 반환
    if (view === null || view.samples.length === 0) return false;
    // 대상 카메라 보정 속도 키 참조
    const key = side(view.actorSide).targetCompensatedSpeed;
    // 모든 표본의 대상 카메라 보정 속도 측정 여부 반환
    return view.samples.every((sample) => measured(sample, [key]));
}

// 보정 우선순위 순서의 사실 칸 판단과 기억 기록과 실행 이력 반환
export function agentSession(bound: AgentBound, calibration: AgentCalibration): AgentRun {
    // 보정 우선순위 오름차순 사실 목록 생성
    const order = [...INCIDENT_OBSERVATION_KEYS.HOLDING_MOTION].sort(
        (x, y) => calibration.facts[x].priority - calibration.facts[y].priority
    );
    // 결합 시점 보정 속도 측정 여부의 미보정 사유 목록 생성
    const camera = compensated(bound.view) ? [] : [CAMERA];
    // 사실별 판단과 기억 기록과 이력 추가 결과 반환
    return order.reduce<AgentRun>(
        (done, fact, index) => {
            // 사실 칸 판단 생성
            const slot = factSlot(fact, bound, calibration, done.memory);
            // 미보정 사유를 더한 사유 목록 생성
            const reasons = [...slot.reasons, ...camera];
            // 미확인 칸 사유 보강과 결정 칸 그대로의 저장 칸 생성
            const stored = slot.state === "UNKNOWN" ? { ...slot, reasons } : slot;
            // 기록한 기억과 추가한 이력 반환
            return {
                memory: memoryFile(done.memory, fact, stored),
                trace: [
                    ...done.trace,
                    {
                        step: index + 1,
                        factKey: fact,
                        skill: calibration.facts[fact].skill,
                        state: stored.state,
                        reasons: stored.state === "UNKNOWN" ? reasons : [...camera],
                        startMs: stored.startMs,
                        endMs: stored.endMs,
                        frames: stored.frames,
                        measure: stored.measure,
                        direction: stored.direction
                    }
                ]
            };
        },
        { memory: agentMemory(), trace: [] }
    );
}
