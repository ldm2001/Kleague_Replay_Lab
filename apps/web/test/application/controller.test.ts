// 규정 에이전트 사실 칸 기억과 시험 고정 보정 시험
import { describe, expect, it } from "vitest";
import {
    INCIDENT_OBSERVATION_KEYS,
    calibrationData,
    type AgentCalibration,
    type AgentFact,
    type InteractionObservationV1
} from "@replay/shared-types";
import {
    agentSession,
    type AgentRun,
    type AgentStep
} from "../../src/application/use-cases/agent/controller";
import {
    agentMemory,
    memoryFile,
    type AgentSlot
} from "../../src/application/use-cases/agent/memory";
import { side } from "../../src/application/use-cases/agent/skills/series";
import { agentView } from "../../src/application/use-cases/agent/view";
import { agentCase, agentPreset, agentSample } from "../fixtures/agent";

// 잡기 관측 키 순서 정의
const HOLDING = [...INCIDENT_OBSERVATION_KEYS.HOLDING_MOTION];

// 확인 상태 칸 정의
const SLOT: AgentSlot = {
    state: "CONFIRMED",
    reasons: [],
    startMs: 1000,
    endMs: 1200,
    frames: [1000, 1100, 1200],
    measure: 0.02,
    direction: null
};

describe("agent memory", () => {
    it("six empty holding slots", () => {
        // 빈 기억 생성
        const memory = agentMemory();
        // 잡기 관측 키 순서 일치 확인
        expect(Object.keys(memory)).toEqual(HOLDING);
        // 모든 칸의 빈 값 확인
        expect(Object.values(memory)).toEqual(HOLDING.map(() => null));
        // 고정된 기억 확인
        expect(Object.isFrozen(memory)).toBe(true);
    });

    it("immutable frozen memory slot", () => {
        // 빈 기억 생성
        const memory = agentMemory();
        // 동작 칸을 기록한 새 기억 생성
        const next = memoryFile(memory, "actionObserved", SLOT);
        // 입력 기억의 빈 칸 유지 확인
        expect(memory.actionObserved).toBeNull();
        // 새 기억의 기록 칸 확인
        expect(next.actionObserved).toBe(SLOT);
        // 새 기억의 키 순서 유지 확인
        expect(Object.keys(next)).toEqual(HOLDING);
        // 기록하지 않은 칸의 빈 값 확인
        expect(HOLDING.filter((fact) => next[fact] === null)).toHaveLength(5);
        // 고정된 새 기억 확인
        expect(Object.isFrozen(next)).toBe(true);
        // 다른 칸의 추가 기록 허용 확인
        expect(memoryFile(next, "pulling", SLOT).pulling).toBe(SLOT);
    });

    it("duplicate slot conflict error", () => {
        // 당기기 칸을 한 번 기록한 기억 생성
        const once = memoryFile(agentMemory(), "pulling", SLOT);
        // 같은 칸 두 번째 기록 거절 확인
        expect(() => memoryFile(once, "pulling", SLOT)).toThrow("AGENT_MEMORY_CONFLICT");
    });
});

describe("agent test calibration", () => {
    it("valid preset calibration", () => {
        // 시험 고정 보정의 형식 검사 결과 참 확인
        expect(calibrationData(agentPreset)).toBe(true);
    });
});

// 카메라 움직임 미보정 사유 정의
const CAMERA = "CAMERA_MOTION_UNCOMPENSATED";

// 실행 시험 프레임 시각 목록 정의
const TIMES = [1000, 1100, 1200, 1300, 1400, 1500, 1600, 1700, 1800, 1900, 2000];

// 시험 고정 보정 우선순위 순서의 사실과 기술 쌍 정의
const ORDER = [
    ["actionObserved", "action"],
    ["bodyOrEquipmentContact", "contact"],
    ["directionObserved", "direction"],
    ["gripMaintained", "grip"],
    ["pulling", "pulling"],
    ["movementImpeded", "impeded"]
] as const;

// 접촉 구간 40도 감소의 행위자 왼팔꿈치 각도 목록 정의
const ELBOW = [170, 170, 170, 170, 160, 150, 140, 130, 130, 130, 130];

// 접촉 구간 4분의 3 감소의 대상 속도 목록 정의
const SPEED = [800, 800, 800, 200, 200, 200, 200, 200, 300, 300, 300];

// 모든 시각의 같은 값 목록 생성
const filled = (value: number) => TIMES.map(() => value);

// 시각 목록 중 경계 포함 범위 안 시각 반환
const range = (startMs: number, endMs: number) =>
    TIMES.filter((t) => t >= startMs && t <= endMs);

// 시각별 행위자와 대상 왼손목 거리와 행위자 왼팔꿈치 각도와 대상 속도의 자료 구조 정의
type Scene = Readonly<{
    // 행위자 왼손목과 대상 몸통 거리
    actor: readonly number[];
    // 대상 왼손목과 행위자 몸통 거리
    target: readonly number[];
    // 행위자 왼팔꿈치 각도
    elbow?: readonly number[];
    // 대상 화면 속도
    speed?: readonly number[];
}>;

// 행위자 쪽 참여자와 좌우 교체의 표본 배치 자료 구조 정의
type Shape = Readonly<{
    // 행위자 쪽 참여자
    actorSide?: "A" | "B";
    // 왼쪽과 오른쪽 값 교체 여부
    swap?: boolean;
}>;

// 사실별 기대 칸의 자료 구조 정의
type Expected = Readonly<Record<AgentFact, AgentSlot>>;

// 접촉과 잡기 유지와 당기기와 이동 방해가 뚜렷한 장면 정의
const CLEAR: Scene = {
    actor: [300, 150, 100, 30, 20, 20, 30, 40, 150, 300, 300],
    target: filled(400),
    elbow: ELBOW,
    speed: SPEED
};

// 손은 가깝지만 접촉 문턱에 닿지 않는 장면 정의
const NO_CONTACT: Scene = {
    actor: [300, 300, 150, 150, 150, 150, 150, 300, 300, 300, 300],
    target: filled(400)
};

// 두 참여자 손이 멀리 떨어진 장면 정의
const NO_ACTION: Scene = { actor: filled(500), target: filled(600) };

// 대상 손이 행위자 몸통에 더 가까운 접촉 장면 정의
const REVERSE: Scene = {
    actor: [300, 150, 100, 60, 60, 60, 60, 60, 150, 300, 300],
    target: [400, 400, 400, 30, 20, 20, 30, 40, 400, 400, 400],
    elbow: ELBOW,
    speed: SPEED
};

// 두 참여자 손이 번갈아 더 가까운 접촉 장면 정의
const TIE: Scene = {
    actor: [300, 150, 150, 20, 40, 20, 40, 20, 40, 150, 300],
    target: [400, 400, 400, 40, 20, 40, 20, 40, 20, 400, 400]
};

// 왼쪽과 오른쪽 키에 교체 여부별 두 값 배정 목록 생성
function pairs(
    keys: readonly string[],
    left: number,
    right: number,
    swap: boolean
): [string, number][] {
    // 키 위치와 교체 여부별 값 배정 반환
    return keys.map((key, k): [string, number] => [key, (k === 0) !== swap ? left : right]);
}

// 장면과 표본 배치의 높이 1000 표본 목록 생성
function footage(scene: Scene, shape: Shape = {}): InteractionObservationV1[] {
    // 행위자 쪽 참여자 참조
    const actorSide = shape.actorSide ?? "A";
    // 좌우 교체 여부 참조
    const swap = shape.swap ?? false;
    // 행위자 쪽 측정 키 대응 참조
    const keys = side(actorSide);
    // 판례 행위자와 대상 트랙 참조
    const { actor, target } = agentCase().tracks;
    // 행위자 쪽에 맞춘 첫째와 둘째 참여자 트랙 쌍 생성
    const tracks: [string, string] =
        actorSide === "A" ? [actor.trackId, target.trackId] : [target.trackId, actor.trackId];
    // 시각별 표본 반환
    return TIMES.map((timestampMs, i) => {
        // 행위자 왼손목 거리와 빈 위치의 유한하지 않은 값 참조
        const a = scene.actor[i] ?? Number.NaN;
        // 대상 왼손목 거리와 빈 위치의 유한하지 않은 값 참조
        const b = scene.target[i] ?? Number.NaN;
        // 오른쪽 50 차이 손목 넷과 오른쪽 165도 팔꿈치 둘과 대상 속도 측정값 생성
        const entries: [string, number][] = [
            ...pairs(keys.actorWrists, a, a + 50, swap),
            ...pairs(keys.targetWrists, b, b + 50, swap),
            ...pairs(keys.actorElbows, scene.elbow?.[i] ?? 170, 165, swap),
            [keys.targetSpeed, scene.speed?.[i] ?? 800]
        ];
        // 높이 1000 표본 반환
        return agentSample({
            timestampMs,
            height: 1000,
            tracks,
            values: Object.fromEntries(entries)
        });
    });
}

// 표본 목록에 대상 카메라 보정 속도 측정값을 더한 사본 목록 생성
function compensatedFootage(
    samples: readonly InteractionObservationV1[],
    actorSide: "A" | "B",
    values: readonly (number | null)[]
): InteractionObservationV1[] {
    // 대상 카메라 보정 속도 키 참조
    const key = side(actorSide).targetCompensatedSpeed;
    // 시각별 보정 속도 측정 추가 표본 반환
    return samples.map((sample, i) => {
        // 지정 보정 속도 참조
        const value = values[i] ?? null;
        // 보정 속도 측정을 포함한 사본 반환
        return {
            ...sample,
            measurements: {
                ...sample.measurements,
                [key]: {
                    state: value === null ? "UNKNOWN" : "MEASURED",
                    value,
                    unit: "px_per_s",
                    startMs: sample.startMs,
                    endMs: sample.endMs,
                    reasons: value === null ? [CAMERA] : []
                }
            }
        };
    });
}

// 표본 목록의 기본 판례 결합 시점 실행 결과 반환
function session(
    samples: readonly InteractionObservationV1[],
    calibration: AgentCalibration = agentPreset
): AgentRun {
    // 기본 판례 결합 시점의 보정 실행 결과 반환
    return agentSession(agentView(samples, agentCase()), calibration);
}

// 결정 상태와 구간과 측정값의 기대 칸 생성
function decided(
    state: "CONFIRMED" | "REFUTED",
    startMs: number,
    endMs: number,
    measure: number,
    direction: AgentSlot["direction"] = null
): AgentSlot {
    // 구간 안 시각과 빈 사유의 결정 칸 반환
    return {
        state,
        reasons: [],
        startMs,
        endMs,
        frames: range(startMs, endMs),
        measure,
        direction
    };
}

// 사유와 카메라 움직임 미보정 사유의 미확인 기대 칸 생성
function held(reason: string, measure: number | null = null): AgentSlot {
    // 구간과 표본 시각 없는 미확인 칸 반환
    return {
        state: "UNKNOWN",
        reasons: [reason, CAMERA],
        startMs: null,
        endMs: null,
        frames: [],
        measure,
        direction: null
    };
}

// 모든 사실의 같은 기대 칸 생성
function uniform(slot: AgentSlot): Expected {
    // 잡기 관측 키별 같은 칸 반환
    return Object.fromEntries(HOLDING.map((fact) => [fact, slot])) as Expected;
}

// 사실별 기대 칸의 우선순위 순서 기대 이력 생성
function trail(slots: Expected): AgentStep[] {
    // 단계와 사실과 기술과 칸 내용과 이력 사유의 항목 반환
    return ORDER.map(([factKey, skill], index) => {
        // 사실의 기대 칸 참조
        const slot = slots[factKey];
        // 미확인 칸 사유와 결정 칸의 카메라 움직임 미보정 사유 이력 항목 반환
        return {
            step: index + 1,
            factKey,
            skill,
            ...slot,
            reasons: slot.state === "UNKNOWN" ? slot.reasons : [CAMERA]
        };
    });
}

// 실행 결과 기억과 이력의 사실별 기대 칸 일치 확인
function audit(result: AgentRun, slots: Expected): void {
    // 사실별 기억 칸 일치 확인
    expect(result.memory).toEqual(slots);
    // 우선순위 순서 이력 일치 확인
    expect(result.trace).toEqual(trail(slots));
}

// 뚜렷한 장면의 사실별 기대 칸 정의
const CLEARED: Expected = {
    actionObserved: decided("CONFIRMED", 1100, 1800, 0.02),
    directionObserved: decided("CONFIRMED", 1300, 1700, 1, "ACTOR_TO_TARGET"),
    bodyOrEquipmentContact: decided("CONFIRMED", 1300, 1700, 0.02),
    gripMaintained: decided("CONFIRMED", 1300, 1700, 400),
    pulling: decided("CONFIRMED", 1300, 1700, 40),
    movementImpeded: decided("CONFIRMED", 1300, 1700, 0.75)
};

describe("agentSession", () => {
    it("six confirmed holding facts", () => {
        // 뚜렷한 장면 실행 결과 생성
        const result = session(footage(CLEAR));
        // 사실별 확인 칸과 이력 확인
        audit(result, CLEARED);
    });

    it("refuted contact prerequisite cascade", () => {
        // 접촉 없는 장면 실행 결과 생성
        const result = session(footage(NO_CONTACT));
        // 동작 확인과 접촉 반박과 의존 사실 선행 반박 확인
        audit(result, {
            actionObserved: decided("CONFIRMED", 1200, 1600, 0.15),
            directionObserved: held("PREREQUISITE_REFUTED"),
            bodyOrEquipmentContact: decided("REFUTED", 1000, 2000, 0.15),
            gripMaintained: held("PREREQUISITE_REFUTED"),
            pulling: held("PREREQUISITE_REFUTED"),
            movementImpeded: held("PREREQUISITE_REFUTED")
        });
    });

    it("refuted action prerequisite cascade", () => {
        // 동작 없는 장면 실행 결과 생성
        const result = session(footage(NO_ACTION));
        // 동작 반박과 접촉 선행 반박과 나머지 선행 미확인 확인
        audit(result, {
            actionObserved: decided("REFUTED", 1000, 2000, 0.5),
            directionObserved: held("PREREQUISITE_UNKNOWN"),
            bodyOrEquipmentContact: held("PREREQUISITE_REFUTED"),
            gripMaintained: held("PREREQUISITE_UNKNOWN"),
            pulling: held("PREREQUISITE_UNKNOWN"),
            movementImpeded: held("PREREQUISITE_UNKNOWN")
        });
    });

    it("measurement gap low coverage", () => {
        // 행위자 왼손목만 측정한 표본 목록 생성
        const samples = TIMES.map((timestampMs) =>
            agentSample({ timestampMs, height: 1000, values: { aLeftWristToBTorso: 20 } })
        );
        // 측정 공백 장면 실행 결과 생성
        const result = session(samples);
        // 동작 측정 부족과 나머지 선행 미확인 확인
        audit(result, {
            actionObserved: held("MEASUREMENT_COVERAGE_LOW"),
            directionObserved: held("PREREQUISITE_UNKNOWN"),
            bodyOrEquipmentContact: held("PREREQUISITE_UNKNOWN"),
            gripMaintained: held("PREREQUISITE_UNKNOWN"),
            pulling: held("PREREQUISITE_UNKNOWN"),
            movementImpeded: held("PREREQUISITE_UNKNOWN")
        });
    });

    it("ambiguous view binding reason", () => {
        // 연속 구간 둘로 나뉜 표본 목록 생성
        const samples = TIMES.map((timestampMs) =>
            agentSample({ timestampMs, height: 1000, continuityId: timestampMs < 1500 ? 1 : 2 })
        );
        // 결합 모호 사유 확인
        expect(agentView(samples, agentCase()).reasons).toEqual(["BOUND_VIEW_AMBIGUOUS"]);
        // 모호 결합 실행 결과 생성
        const result = session(samples);
        // 사실별 결합 모호 사유 칸과 이력 확인
        audit(result, uniform(held("BOUND_VIEW_AMBIGUOUS")));
    });

    it("target-closer contact grip refutation", () => {
        // 대상 손이 더 가까운 장면 실행 결과 생성
        const result = session(footage(REVERSE));
        // 방향 불일치와 잡기 유지 반박과 나머지 확인 확인
        audit(result, {
            actionObserved: decided("CONFIRMED", 1100, 1800, 0.02),
            directionObserved: held("DIRECTION_NOT_ACTOR_TO_TARGET", 0),
            bodyOrEquipmentContact: decided("CONFIRMED", 1300, 1700, 0.02),
            gripMaintained: decided("REFUTED", 1000, 2000, 0),
            pulling: decided("CONFIRMED", 1300, 1700, 40),
            movementImpeded: decided("CONFIRMED", 1300, 1700, 0.75)
        });
    });

    it("even direction split unknown", () => {
        // 손이 번갈아 더 가까운 장면 실행 결과 생성
        const result = session(footage(TIE));
        // 방향 문턱 사이와 짧은 잡기 유지와 변화 없는 당기기와 속도의 반박 확인
        audit(result, {
            actionObserved: decided("CONFIRMED", 1100, 1900, 0.02),
            directionObserved: held("BETWEEN_THRESHOLDS", 0.5),
            bodyOrEquipmentContact: decided("CONFIRMED", 1300, 1800, 0.02),
            gripMaintained: decided("REFUTED", 1000, 2000, 0),
            pulling: decided("REFUTED", 1000, 2000, 0),
            movementImpeded: decided("REFUTED", 1000, 2000, 0)
        });
    });

    it("deterministic session output", () => {
        // 같은 표본 목록 생성
        const samples = footage(CLEAR);
        // 같은 입력 두 번 실행 결과 일치 확인
        expect(session(samples)).toEqual(session(samples));
    });

    it("calibration threshold sensitivity", () => {
        // 잡기 유지 확인 길이를 올린 보정 생성
        const strict: AgentCalibration = {
            ...agentPreset,
            facts: {
                ...agentPreset.facts,
                gripMaintained: {
                    ...agentPreset.facts.gripMaintained,
                    rule: { ...agentPreset.facts.gripMaintained.rule, confirmMinMs: 500 }
                }
            }
        };
        // 바꾼 보정의 형식 검사 통과 확인
        expect(calibrationData(strict)).toBe(true);
        // 바꾼 보정 실행 결과 생성
        const result = session(footage(CLEAR), strict);
        // 잡기 유지 문턱 사이와 나머지 확인 유지 확인
        audit(result, { ...CLEARED, gripMaintained: held("BETWEEN_THRESHOLDS", 400) });
    });

    it("left-right side symmetry", () => {
        // 뚜렷한 장면 좌우 교체 전후 결과 일치 확인
        expect(session(footage(CLEAR, { swap: true }))).toEqual(session(footage(CLEAR)));
        // 대상 근접 장면 좌우 교체 전후 결과 일치 확인
        expect(session(footage(REVERSE, { swap: true }))).toEqual(session(footage(REVERSE)));
    });

    it("participant B actor symmetry", () => {
        // 둘째 참여자 행위자 표본 목록 생성
        const mirrored = footage(CLEAR, { actorSide: "B" });
        // 결합 시점의 둘째 참여자 행위자 쪽 확인
        expect(agentView(mirrored, agentCase()).view?.actorSide).toBe("B");
        // 뚜렷한 장면 참여자 교체 전후 결과 일치 확인
        expect(session(mirrored)).toEqual(session(footage(CLEAR)));
        // 접촉 없는 장면 참여자 교체 전후 결과 일치 확인
        expect(session(footage(NO_CONTACT, { actorSide: "B" }))).toEqual(session(footage(NO_CONTACT)));
        // 대상 근접 장면 참여자 교체 전후 결과 일치 확인
        expect(session(footage(REVERSE, { actorSide: "B" }))).toEqual(session(footage(REVERSE)));
        // 번갈아 근접 장면 참여자 교체 전후 결과 일치 확인
        expect(session(footage(TIE, { actorSide: "B" }))).toEqual(session(footage(TIE)));
    });

    it("priority-ordered trace shape", () => {
        // 접촉 없는 장면 실행 결과 생성
        const result = session(footage(NO_CONTACT));
        // 모든 이력 사유 마지막의 카메라 움직임 미보정 확인
        expect(result.trace.map((s) => s.reasons.at(-1))).toEqual(ORDER.map(() => CAMERA));
        // 결정 이력의 카메라 움직임 미보정 사유 하나 확인
        expect(result.trace.filter((s) => s.state !== "UNKNOWN").map((s) => s.reasons)).toEqual([
            [CAMERA],
            [CAMERA]
        ]);
        // 결정 기억 칸의 빈 사유 확인
        expect([
            result.memory.actionObserved?.reasons,
            result.memory.bodyOrEquipmentContact?.reasons
        ]).toEqual([[], []]);
        // 미확인 기억 칸의 선행 반박과 카메라 움직임 미보정 사유 확인
        expect(result.memory.pulling?.reasons).toEqual(["PREREQUISITE_REFUTED", CAMERA]);
        // 기억 키의 잡기 관측 순서 확인
        expect(Object.keys(result.memory)).toEqual(HOLDING);
        // 이력 단계와 사실과 기술의 우선순위 순서 확인
        expect(result.trace.map((s) => [s.step, s.factKey, s.skill])).toEqual(
            ORDER.map(([fact, skill], index) => [index + 1, fact, skill])
        );
        // 방향과 잡기 유지 우선순위를 바꾼 보정 생성
        const swapped: AgentCalibration = {
            ...agentPreset,
            facts: {
                ...agentPreset.facts,
                directionObserved: { ...agentPreset.facts.directionObserved, priority: 4 },
                gripMaintained: { ...agentPreset.facts.gripMaintained, priority: 3 }
            }
        };
        // 바꾼 보정의 형식 검사 통과 확인
        expect(calibrationData(swapped)).toBe(true);
        // 바꾼 우선순위 순서의 이력 단계와 사실 확인
        expect(session(footage(NO_CONTACT), swapped).trace.map((s) => [s.step, s.factKey])).toEqual([
            [1, "actionObserved"],
            [2, "bodyOrEquipmentContact"],
            [3, "gripMaintained"],
            [4, "directionObserved"],
            [5, "pulling"],
            [6, "movementImpeded"]
        ]);
    });

    it("compensated bound window omits CAMERA reason", () => {
        // 전체 표본에 보정 속도가 측정된 첫째와 둘째 참여자 행위자 표본 생성
        const samplesA = compensatedFootage(footage(CLEAR), "A", SPEED);
        const samplesB = compensatedFootage(footage(CLEAR, { actorSide: "B" }), "B", SPEED);
        // 첫째 참여자 행위자 실행 결과 생성
        const resultA = session(samplesA);
        // 둘째 참여자 행위자 실행 결과 생성
        const resultB = session(samplesB);
        // 사실별 확인 칸 유지와 양쪽 참여자 대칭 확인
        expect(resultA.memory).toEqual(CLEARED);
        expect(resultB).toEqual(resultA);
        // 모든 이력 단계의 미보정 사유 생략 확인
        expect(resultA.trace.map((s) => s.reasons)).toEqual(ORDER.map(() => []));
        // 보정된 접촉 없음 장면의 미확인 칸 미보정 사유 생략 확인
        const noContact = session(compensatedFootage(footage(NO_CONTACT), "A", filled(800)));
        expect(noContact.memory.pulling?.reasons).toEqual(["PREREQUISITE_REFUTED"]);
        expect(noContact.trace.some((s) => s.reasons.includes(CAMERA))).toBe(false);
    });

    it("partial compensated coverage retains CAMERA reason", () => {
        // 한 표본의 보정 속도가 빠진 표본 목록 생성
        const partial = compensatedFootage(
            footage(CLEAR),
            "A",
            SPEED.map((v, i) => (i === 0 ? null : v))
        );
        // 실행 결과 생성
        const result = session(partial);
        // 미보정 사유 유지 확인
        expect(result.trace.map((s) => s.reasons)).toEqual(ORDER.map(() => [CAMERA]));
    });
});
