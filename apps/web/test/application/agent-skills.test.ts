// 규정 에이전트 기술 공용 표본 계산 시험
import { describe, expect, it } from "vitest";
import type { InteractionObservationV1 } from "@replay/shared-types";
import {
    agentMemory,
    memoryWrite,
    type AgentMemory,
    type AgentSlot
} from "../../src/application/use-cases/agent/memory";
import { action } from "../../src/application/use-cases/agent/skills/action";
import { contact } from "../../src/application/use-cases/agent/skills/contact";
import { direction } from "../../src/application/use-cases/agent/skills/direction";
import { grip } from "../../src/application/use-cases/agent/skills/grip";
import { impeded } from "../../src/application/use-cases/agent/skills/impeded";
import { pulling } from "../../src/application/use-cases/agent/skills/pulling";
import {
    coverage,
    decrease,
    gap,
    longest,
    measured,
    median,
    runs,
    scaled,
    side,
    span
} from "../../src/application/use-cases/agent/skills/series";
import { agentView, type AgentView } from "../../src/application/use-cases/agent/view";
import { agentCase, agentPreset, agentSample } from "../fixtures/agent";

// 관측 계약의 연속 관측 최대 간격 정의
const GAP = 250;

// 행위자 왼손목 측정 키 목록 정의
const WRIST = ["aLeftWristToBTorso"];

// 행위자 왼손목 측정값 하나의 표본 생성
function wrist(timestampMs: number, value: number | null): InteractionObservationV1 {
    // 지정 시각과 왼손목 측정값의 표본 반환
    return agentSample({ timestampMs, values: { aLeftWristToBTorso: value } });
}

// 행위자 왼손목 측정 조건 확인
const test = (sample: InteractionObservationV1) => measured(sample, WRIST);

// 연속 구간의 시작과 종료 시각 목록 반환
function bounds(samples: readonly InteractionObservationV1[]): number[][] {
    // 연속 구간별 시작과 종료 시각 반환
    return runs(samples, test).map((run) => [run.startMs, run.endMs]);
}

describe("agent skill series", () => {
    it("maps actor and target keys for actor side A", () => {
        // 첫째 참여자 행위자의 측정 키 대응 확인
        expect(side("A")).toEqual({
            actorWrists: ["aLeftWristToBTorso", "aRightWristToBTorso"],
            targetWrists: ["bLeftWristToATorso", "bRightWristToATorso"],
            actorElbows: ["aLeftElbowAngle", "aRightElbowAngle"],
            targetSpeed: "participantBSpeed"
        });
    });

    it("mirrors the keys for actor side B", () => {
        // 둘째 참여자 행위자의 측정 키 대응 확인
        expect(side("B")).toEqual({
            actorWrists: ["bLeftWristToATorso", "bRightWristToATorso"],
            targetWrists: ["aLeftWristToBTorso", "aRightWristToBTorso"],
            actorElbows: ["bLeftElbowAngle", "bRightElbowAngle"],
            targetSpeed: "participantASpeed"
        });
    });

    it("treats a sample as measured only when every key has a finite measured value", () => {
        // 왼손목 둘과 비유한 측정값 하나의 표본 생성
        const sample = agentSample({
            timestampMs: 1000,
            values: { aLeftWristToBTorso: 30, bLeftWristToATorso: 40, aLeftElbowAngle: Number.NaN }
        });
        // 모든 키 측정의 참 확인
        expect(measured(sample, ["aLeftWristToBTorso", "bLeftWristToATorso"])).toBe(true);
        // 측정 불가 키 포함의 거짓 확인
        expect(measured(sample, ["aLeftWristToBTorso", "aRightWristToBTorso"])).toBe(false);
        // 비유한 측정값의 거짓 확인
        expect(measured(sample, ["aLeftElbowAngle"])).toBe(false);
    });

    it("scales px and px_per_s by frame height and keeps deg", () => {
        // 높이 400 프레임의 거리와 속도와 각도 표본 생성
        const sample = agentSample({
            timestampMs: 1000,
            height: 400,
            values: { aLeftWristToBTorso: 100, participantBSpeed: 200, aLeftElbowAngle: 90 }
        });
        // 거리의 높이 비율 확인
        expect(scaled(sample, "aLeftWristToBTorso")).toBe(0.25);
        // 속도의 높이 비율 확인
        expect(scaled(sample, "participantBSpeed")).toBe(0.5);
        // 각도의 원값 유지 확인
        expect(scaled(sample, "aLeftElbowAngle")).toBe(90);
        // 측정 불가의 빈 값 확인
        expect(scaled(sample, "bLeftWristToATorso")).toBeNull();
    });

    it("reads the gap from the first sample method", () => {
        // 첫 표본 최대 간격 확인
        expect(gap([wrist(1000, 1)])).toBe(GAP);
        // 빈 표본 목록의 빈 값 확인
        expect(gap([])).toBeNull();
    });

    it("joins a gap equal to the max gap and splits a gap above it", () => {
        // 최대 간격과 같은 간격과 넘는 간격의 표본 생성
        const samples = [wrist(1000, 1), wrist(1000 + GAP, 1), wrist(1001 + GAP * 2, 1)];
        // 같은 간격 연결과 넘는 간격 분리 확인
        expect(bounds(samples)).toEqual([
            [1000, 1250],
            [1501, 1501]
        ]);
        // 연속 구간 길이 확인
        expect(runs(samples, test).map(span)).toEqual([250, 0]);
    });

    it("breaks a run at a sample that fails the condition", () => {
        // 가운데 측정 불가 표본 생성
        const samples = [wrist(1000, 1), wrist(1100, null), wrist(1200, 1)];
        // 측정 불가 표본의 분리 확인
        expect(bounds(samples)).toEqual([
            [1000, 1000],
            [1200, 1200]
        ]);
        // 분리된 구간별 표본 수 확인
        expect(runs(samples, test).map((run) => run.samples.length)).toEqual([1, 1]);
    });

    it("picks the longest run and keeps the earliest on a tie", () => {
        // 길이 100과 100과 200의 세 구간 표본 생성
        const samples = [1000, 1100, 1500, 1600, 2000, 2200].map((t) => wrist(t, 1));
        // 가장 긴 구간 선택 확인
        expect(longest(runs(samples, test))).toMatchObject({ startMs: 2000, endMs: 2200 });
        // 같은 길이 두 구간의 표본 생성
        const tie = [1000, 1100, 1500, 1600].map((t) => wrist(t, 1));
        // 같은 길이의 앞선 구간 선택 확인
        expect(longest(runs(tie, test))).toMatchObject({ startMs: 1000, endMs: 1100 });
        // 빈 목록의 빈 값 확인
        expect(longest([])).toBeNull();
    });

    it("computes coverage inside an inclusive range and 0 for an empty range", () => {
        // 측정과 측정 불가가 번갈아 나오는 표본 생성
        const samples = [wrist(1000, 1), wrist(1100, null), wrist(1200, 1), wrist(1300, null)];
        // 경계 포함 범위의 측정 비율 확인
        expect(coverage(samples, WRIST, { startMs: 1000, endMs: 1200 })).toBeCloseTo(2 / 3);
        // 표본 없는 범위의 0 확인
        expect(coverage(samples, WRIST, { startMs: 5000, endMs: 6000 })).toBe(0);
        // 빈 표본 목록의 0 확인
        expect(coverage([], WRIST, { startMs: 1000, endMs: 2000 })).toBe(0);
    });

    it("takes the middle value or the mean of the two middle values", () => {
        // 홀수 개수의 가운데 값 확인
        expect(median([3, 1, 2])).toBe(2);
        // 짝수 개수의 두 가운데 값 평균 확인
        expect(median([4, 1, 3, 2])).toBe(2.5);
        // 빈 목록의 빈 값 확인
        expect(median([])).toBeNull();
    });

    it("finds the largest earlier minus later decrease", () => {
        // 첫 값 기준 최대 감소량 확인
        expect(decrease([170, 150, 160, 120])).toBe(50);
        // 뒤에 나온 최댓값 기준 감소량 확인
        expect(decrease([100, 140, 90])).toBe(50);
        // 증가만 있는 값의 음수 감소량 확인
        expect(decrease([100, 110])).toBe(-10);
        // 값 하나의 빈 값 확인
        expect(decrease([90])).toBeNull();
        // 빈 목록의 빈 값 확인
        expect(decrease([])).toBeNull();
    });
});

// 기술 시험 프레임 시각 목록 정의
const TIMES = [1000, 1100, 1200, 1300, 1400, 1500, 1600, 1700, 1800, 1900, 2000];

// 시험 고정 보정 기술별 문턱 정의
const RULES = {
    action: agentPreset.facts.actionObserved.rule,
    contact: agentPreset.facts.bodyOrEquipmentContact.rule,
    direction: agentPreset.facts.directionObserved.rule,
    grip: agentPreset.facts.gripMaintained.rule,
    pulling: agentPreset.facts.pulling.rule,
    impeded: agentPreset.facts.movementImpeded.rule
};

// 모든 칸이 빈 기억 정의
const EMPTY = agentMemory();

// 모든 시각의 같은 값 목록 생성
const fill = (value: number | null) => TIMES.map(() => value);

// 시각 목록 중 경계 포함 범위 안 시각 반환
const range = (startMs: number, endMs: number) =>
    TIMES.filter((t) => t >= startMs && t <= endMs);

// 행위자와 대상 왼손목 거리와 추가 측정값 목록의 높이 1000 표본 목록 생성
function track(
    actor: readonly (number | null)[],
    target: readonly (number | null)[],
    extra: Readonly<Record<string, readonly (number | null)[]>> = {}
): InteractionObservationV1[] {
    // 시각별 표본 반환
    return TIMES.map((timestampMs, i) => {
        // 행위자 왼손목 거리 참조
        const a = actor[i] ?? null;
        // 대상 왼손목 거리 참조
        const b = target[i] ?? null;
        // 시각 위치의 추가 측정값 생성
        const more = Object.fromEntries(
            Object.entries(extra).map(([key, list]) => [key, list[i] ?? null])
        );
        // 오른손목 10 차이 손목 넷과 추가 측정값 표본 반환
        return agentSample({
            timestampMs,
            height: 1000,
            values: {
                aLeftWristToBTorso: a,
                aRightWristToBTorso: a === null ? null : a + 10,
                bLeftWristToATorso: b,
                bRightWristToATorso: b === null ? null : b + 10,
                ...more
            }
        });
    });
}

// 기본 판례에 결합한 시점 반환
function scene(samples: readonly InteractionObservationV1[]): AgentView {
    // 기본 판례 결합 결과 생성
    const bound = agentView(samples, agentCase());
    // 결합 실패 거절
    if (bound.view === null) throw new Error(`AGENT_VIEW_FAILED ${bound.reasons.join(" ")}`);
    // 결합 시점 반환
    return bound.view;
}

// 지정 상태와 구간의 접촉 칸만 기록한 기억 생성
function touched(
    startMs: number | null,
    endMs: number | null,
    state: AgentSlot["state"] = "CONFIRMED"
): AgentMemory {
    // 접촉 칸 기록 기억 반환
    return memoryWrite(agentMemory(), "bodyOrEquipmentContact", {
        state,
        reasons: [],
        startMs,
        endMs,
        frames: [],
        measure: null,
        direction: null
    });
}

// 사유 하나와 측정값의 미확인 칸 생성
function pending(reason: string, measure: number | null = null): AgentSlot {
    // 구간과 표본 시각 없는 미확인 칸 반환
    return {
        state: "UNKNOWN",
        reasons: [reason],
        startMs: null,
        endMs: null,
        frames: [],
        measure,
        direction: null
    };
}

// 손목과 팔꿈치와 대상 속도를 모두 측정한 시점 반환
function full(): AgentView {
    // 모든 측정 키 측정 시점 반환
    return scene(
        track(fill(20), fill(400), {
            aLeftElbowAngle: fill(170),
            aRightElbowAngle: fill(165),
            participantBSpeed: fill(800)
        })
    );
}

// 의존 기술 넷의 같은 시점과 기억 판단 목록 반환
function dependents(view: AgentView, memory: AgentMemory): AgentSlot[] {
    // 방향과 잡기 유지와 당기기와 이동 방해 판단 반환
    return [
        direction(view, RULES.direction, memory),
        grip(view, RULES.grip, memory),
        pulling(view, RULES.pulling, memory),
        impeded(view, RULES.impeded, memory)
    ];
}

describe("action skill", () => {
    it("confirms the longest near run of at least minMs with its smallest distance", () => {
        // 1100부터 1500까지 동작 근접 문턱 미만 거리 시점 생성
        const view = scene(
            track([300, 150, 100, 50, 100, 150, 300, 300, 300, 300, 300], fill(400))
        );
        // 최장 근접 구간과 최소 거리의 확인 칸 확인
        expect(action(view, RULES.action, EMPTY)).toEqual({
            state: "CONFIRMED",
            reasons: [],
            startMs: 1100,
            endMs: 1500,
            frames: range(1100, 1500),
            measure: 0.05,
            direction: null
        });
    });

    it("refutes when every measured sample is beyond farAbove", () => {
        // 1500 행위자 손목만 측정 불가인 먼 거리 시점 생성
        const view = scene(track(TIMES.map((t) => (t === 1500 ? null : 500)), fill(600)));
        // 시점 범위와 측정 표본 시각의 반박 칸 확인
        expect(action(view, RULES.action, EMPTY)).toEqual({
            state: "REFUTED",
            reasons: [],
            startMs: 1000,
            endMs: 2000,
            frames: TIMES.filter((t) => t !== 1500),
            measure: 0.5,
            direction: null
        });
    });

    it("leaves a short near run or a middle distance between thresholds", () => {
        // 1100 한 표본만 가까운 시점 생성
        const short = scene(track(TIMES.map((t) => (t === 1100 ? 150 : 300)), fill(400)));
        // 최소 길이 미달 근접의 문턱 사이 확인
        expect(action(short, RULES.action, EMPTY)).toEqual(pending("BETWEEN_THRESHOLDS", 0.15));
        // 두 문턱 사이 거리 시점 생성
        const middle = scene(track(fill(300), fill(400)));
        // 중간 거리의 문턱 사이 확인
        expect(action(middle, RULES.action, EMPTY)).toEqual(pending("BETWEEN_THRESHOLDS", 0.3));
    });

    it("reports low coverage when fewer than minCoverage of the samples are measured", () => {
        // 열한 표본 중 다섯만 손목 넷을 측정한 시점 생성
        const view = scene(track(TIMES.map((t) => (t < 1500 ? 300 : null)), fill(400)));
        // 측정 부족 칸 확인
        expect(action(view, RULES.action, EMPTY)).toEqual(pending("MEASUREMENT_COVERAGE_LOW"));
    });
});

describe("contact skill", () => {
    it("confirms the longest run below confirmBelow of at least confirmMinMs", () => {
        // 1300부터 1600까지 접촉 확인 문턱 미만 거리 시점 생성
        const view = scene(track([300, 150, 100, 30, 20, 20, 30, 100, 150, 300, 300], fill(400)));
        // 최장 접촉 구간과 최소 거리의 확인 칸 확인
        expect(contact(view, RULES.contact, EMPTY)).toEqual({
            state: "CONFIRMED",
            reasons: [],
            startMs: 1300,
            endMs: 1600,
            frames: range(1300, 1600),
            measure: 0.02,
            direction: null
        });
    });

    it("refutes when every measured sample is beyond refuteAbove", () => {
        // 모든 시각 접촉 반박 문턱 초과 거리 시점 생성
        const view = scene(track(fill(150), fill(400)));
        // 시점 범위와 전체 표본 시각의 반박 칸 확인
        expect(contact(view, RULES.contact, EMPTY)).toEqual({
            state: "REFUTED",
            reasons: [],
            startMs: 1000,
            endMs: 2000,
            frames: TIMES,
            measure: 0.15,
            direction: null
        });
    });

    it("leaves a short contact run or a middle distance between thresholds", () => {
        // 1300 한 표본만 접촉 확인 문턱 미만인 시점 생성
        const short = scene(
            track([300, 150, 100, 30, 100, 150, 300, 300, 300, 300, 300], fill(400))
        );
        // 최소 길이 미달 접촉의 문턱 사이 확인
        expect(contact(short, RULES.contact, EMPTY)).toEqual(pending("BETWEEN_THRESHOLDS", 0.03));
        // 두 문턱 사이 거리 시점 생성
        const middle = scene(track(fill(80), fill(400)));
        // 중간 거리의 문턱 사이 확인
        expect(contact(middle, RULES.contact, EMPTY)).toEqual(pending("BETWEEN_THRESHOLDS", 0.08));
    });

    it("reports low coverage when fewer than minCoverage of the samples are measured", () => {
        // 열한 표본 중 다섯만 손목 넷을 측정한 시점 생성
        const view = scene(track(TIMES.map((t) => (t < 1500 ? 20 : null)), fill(400)));
        // 측정 부족 칸 확인
        expect(contact(view, RULES.contact, EMPTY)).toEqual(pending("MEASUREMENT_COVERAGE_LOW"));
    });
});

describe("direction skill", () => {
    it("confirms actor to target when the actor hand is closer in at least majority", () => {
        // 1500 대상 손목만 측정 불가인 행위자 근접 시점 생성
        const view = scene(track(fill(20), TIMES.map((t) => (t === 1500 ? null : 400))));
        // 접촉 구간과 측정 표본 시각과 방향 표지의 확인 칸 확인
        expect(direction(view, RULES.direction, touched(1300, 1700))).toEqual({
            state: "CONFIRMED",
            reasons: [],
            startMs: 1300,
            endMs: 1700,
            frames: [1300, 1400, 1600, 1700],
            measure: 1,
            direction: "ACTOR_TO_TARGET"
        });
    });

    it("marks a target-closer majority as not actor to target", () => {
        // 1300만 행위자 손목이 더 가까운 시점 생성
        const view = scene(track(TIMES.map((t) => (t === 1300 ? 20 : 400)), fill(30)));
        // 근접 비율 5분의 1의 방향 불일치 확인
        expect(direction(view, RULES.direction, touched(1300, 1700))).toEqual(
            pending("DIRECTION_NOT_ACTOR_TO_TARGET", 0.2)
        );
    });

    it("leaves an even split between the thresholds", () => {
        // 행위자와 대상 손목이 번갈아 가까운 시점 생성
        const view = scene(
            track(
                TIMES.map((_, i) => (i % 2 === 0 ? 20 : 40)),
                TIMES.map((_, i) => (i % 2 === 0 ? 40 : 20))
            )
        );
        // 근접 비율 절반의 문턱 사이 확인
        expect(direction(view, RULES.direction, touched(1300, 1600))).toEqual(
            pending("BETWEEN_THRESHOLDS", 0.5)
        );
    });

    it("reports low coverage inside the contact span", () => {
        // 1300부터 1500까지 대상 손목 측정 불가 목록 생성
        const target = TIMES.map((t) => (t >= 1300 && t <= 1500 ? null : 400));
        // 접촉 구간 다섯 표본 중 셋의 측정 불가 시점 생성
        const view = scene(track(fill(20), target));
        // 측정 부족 칸 확인
        expect(direction(view, RULES.direction, touched(1300, 1700))).toEqual(
            pending("MEASUREMENT_COVERAGE_LOW")
        );
    });
});

describe("grip skill", () => {
    it("confirms the longest actor-closer run inside contact of at least confirmMinMs", () => {
        // 모든 시각 행위자 손목이 더 가까운 시점 생성
        const view = scene(track(fill(20), fill(400)));
        // 접촉 구간으로 제한한 최장 구간 길이의 확인 칸 확인
        expect(grip(view, RULES.grip, touched(1300, 1700))).toEqual({
            state: "CONFIRMED",
            reasons: [],
            startMs: 1300,
            endMs: 1700,
            frames: range(1300, 1700),
            measure: 400,
            direction: null
        });
    });

    it("refutes a short or missing actor-closer run", () => {
        // 1300과 1400만 행위자 손목이 더 가까운 거리 목록 생성
        const actor = TIMES.map((t) => (t === 1300 || t === 1400 ? 20 : 400));
        // 길이 100 근접 구간 시점 생성
        const short = scene(track(actor, fill(30)));
        // 길이 100의 시점 범위 반박 칸 확인
        expect(grip(short, RULES.grip, touched(1300, 1700))).toEqual({
            state: "REFUTED",
            reasons: [],
            startMs: 1000,
            endMs: 2000,
            frames: TIMES,
            measure: 100,
            direction: null
        });
        // 행위자 손목이 한 번도 더 가깝지 않은 시점 생성
        const apart = scene(track(fill(400), fill(30)));
        // 근접 구간 없음의 길이 0 반박 확인
        expect(grip(apart, RULES.grip, touched(1300, 1700))).toMatchObject({
            state: "REFUTED",
            measure: 0
        });
    });

    it("leaves a run between refuteMaxMs and confirmMinMs unknown", () => {
        // 1300부터 1600까지 행위자 손목이 더 가까운 거리 목록 생성
        const actor = TIMES.map((t) => (t >= 1300 && t <= 1600 ? 20 : 400));
        // 길이 300 근접 구간 시점 생성
        const view = scene(track(actor, fill(30)));
        // 길이 300의 문턱 사이 확인
        expect(grip(view, RULES.grip, touched(1300, 1700))).toEqual(
            pending("BETWEEN_THRESHOLDS", 300)
        );
    });
});

describe("pulling skill", () => {
    it("confirms the largest elbow decrease inside contact of at least confirmDeltaDeg", () => {
        // 접촉 전 200도와 접촉 구간 40도 감소의 왼팔꿈치 시점 생성
        const view = scene(
            track(fill(20), fill(400), {
                aLeftElbowAngle: [200, 200, 200, 170, 160, 150, 140, 130, 130, 130, 130],
                aRightElbowAngle: fill(165)
            })
        );
        // 접촉 구간 안 감소량의 확인 칸 확인
        expect(pulling(view, RULES.pulling, touched(1300, 1700))).toEqual({
            state: "CONFIRMED",
            reasons: [],
            startMs: 1300,
            endMs: 1700,
            frames: range(1300, 1700),
            measure: 40,
            direction: null
        });
    });

    it("confirms a large decrease even when the run is shorter than minMs", () => {
        // 1500 팔꿈치 측정 불가로 나뉜 30도 감소 시점 생성
        const view = scene(
            track(fill(20), fill(400), {
                aLeftElbowAngle: [170, 170, 170, 170, 140, null, 170, 170, 170, 170, 170],
                aRightElbowAngle: TIMES.map((t) => (t === 1500 ? null : 165))
            })
        );
        // 앞선 길이 100 구간의 확인 칸 확인
        expect(pulling(view, RULES.pulling, touched(1300, 1700))).toEqual({
            state: "CONFIRMED",
            reasons: [],
            startMs: 1300,
            endMs: 1400,
            frames: [1300, 1400],
            measure: 30,
            direction: null
        });
    });

    it("reports low coverage for a short run or a single sample without a large decrease", () => {
        // 1500 팔꿈치 측정 불가로 나뉜 감소 없는 시점 생성
        const view = scene(
            track(fill(20), fill(400), {
                aLeftElbowAngle: TIMES.map((t) => (t === 1500 ? null : 170)),
                aRightElbowAngle: TIMES.map((t) => (t === 1500 ? null : 165))
            })
        );
        // 최소 길이 미달 구간의 측정 부족 확인
        expect(pulling(view, RULES.pulling, touched(1300, 1700))).toEqual(
            pending("MEASUREMENT_COVERAGE_LOW")
        );
        // 표본 하나 접촉 구간의 감소량 없음 측정 부족 확인
        expect(pulling(view, RULES.pulling, touched(1300, 1300))).toEqual(
            pending("MEASUREMENT_COVERAGE_LOW")
        );
    });

    it("refutes a small decrease over a long enough run", () => {
        // 접촉 구간 4도 감소의 왼팔꿈치 시점 생성
        const view = scene(
            track(fill(20), fill(400), {
                aLeftElbowAngle: [170, 170, 170, 170, 170, 168, 167, 166, 170, 170, 170],
                aRightElbowAngle: fill(165)
            })
        );
        // 시점 범위와 팔꿈치 측정 표본 시각의 반박 칸 확인
        expect(pulling(view, RULES.pulling, touched(1300, 1700))).toEqual({
            state: "REFUTED",
            reasons: [],
            startMs: 1000,
            endMs: 2000,
            frames: TIMES,
            measure: 4,
            direction: null
        });
    });

    it("leaves a middle decrease unknown", () => {
        // 접촉 구간 12도 감소의 왼팔꿈치 시점 생성
        const view = scene(
            track(fill(20), fill(400), {
                aLeftElbowAngle: [170, 170, 170, 170, 165, 160, 158, 160, 170, 170, 170],
                aRightElbowAngle: fill(165)
            })
        );
        // 12도 감소의 문턱 사이 확인
        expect(pulling(view, RULES.pulling, touched(1300, 1700))).toEqual(
            pending("BETWEEN_THRESHOLDS", 12)
        );
    });

    it("reports low coverage inside the contact span", () => {
        // 접촉 구간 다섯 표본 중 셋의 팔꿈치 측정 불가 시점 생성
        const view = scene(
            track(fill(20), fill(400), {
                aLeftElbowAngle: TIMES.map((t) => (t >= 1300 && t <= 1500 ? null : 170)),
                aRightElbowAngle: fill(165)
            })
        );
        // 측정 부족 칸 확인
        expect(pulling(view, RULES.pulling, touched(1300, 1700))).toEqual(
            pending("MEASUREMENT_COVERAGE_LOW")
        );
    });
});

describe("impeded skill", () => {
    it("confirms a speed drop of at least confirmDrop against the pre-contact baseline", () => {
        // 1500 대상 속도만 측정 불가인 4분의 3 감소 시점 생성
        const view = scene(
            track(fill(20), fill(400), {
                participantBSpeed: [800, 800, 800, 200, 200, null, 200, 200, 300, 300, 300]
            })
        );
        // 접촉 구간과 속도 측정 표본 시각의 확인 칸 확인
        expect(impeded(view, RULES.impeded, touched(1300, 1700))).toEqual({
            state: "CONFIRMED",
            reasons: [],
            startMs: 1300,
            endMs: 1700,
            frames: [1300, 1400, 1600, 1700],
            measure: 0.75,
            direction: null
        });
    });

    it("refutes a speed that does not drop", () => {
        // 모든 시각 같은 대상 속도 시점 생성
        const view = scene(track(fill(20), fill(400), { participantBSpeed: fill(800) }));
        // 감소율 0의 시점 범위 반박 칸 확인
        expect(impeded(view, RULES.impeded, touched(1300, 1700))).toEqual({
            state: "REFUTED",
            reasons: [],
            startMs: 1000,
            endMs: 2000,
            frames: TIMES,
            measure: 0,
            direction: null
        });
    });

    it("leaves a middle drop unknown", () => {
        // 4분의 1 줄어든 대상 속도 시점 생성
        const view = scene(
            track(fill(20), fill(400), {
                participantBSpeed: [1000, 1000, 1000, 750, 750, 750, 750, 750, 1000, 1000, 1000]
            })
        );
        // 감소율 4분의 1의 문턱 사이 확인
        expect(impeded(view, RULES.impeded, touched(1300, 1700))).toEqual(
            pending("BETWEEN_THRESHOLDS", 0.25)
        );
    });

    it("reports a baseline slower than minBaseline", () => {
        // 접촉 전 기준 문턱 미만 대상 속도 시점 생성
        const view = scene(
            track(fill(20), fill(400), {
                participantBSpeed: [400, 400, 400, 100, 100, 100, 100, 100, 400, 400, 400]
            })
        );
        // 느린 기준 속도 확인
        expect(impeded(view, RULES.impeded, touched(1300, 1700))).toEqual(
            pending("BASELINE_TOO_SLOW")
        );
    });

    it("reports low coverage without a measured sample before contact", () => {
        // 모든 시각 대상 속도 측정 시점 생성
        const view = scene(track(fill(20), fill(400), { participantBSpeed: fill(800) }));
        // 시점 첫 시각에 시작한 접촉의 측정 부족 확인
        expect(impeded(view, RULES.impeded, touched(1000, 1500))).toEqual(
            pending("MEASUREMENT_COVERAGE_LOW")
        );
        // 1300 전 대상 속도 측정 불가 목록 생성
        const speed = TIMES.map((t) => (t < 1300 ? null : 800));
        // 접촉 전 대상 속도 측정 불가 시점 생성
        const blind = scene(track(fill(20), fill(400), { participantBSpeed: speed }));
        // 접촉 전 측정 없음의 측정 부족 확인
        expect(impeded(blind, RULES.impeded, touched(1300, 1700))).toEqual(
            pending("MEASUREMENT_COVERAGE_LOW")
        );
    });

    it("reports low coverage inside the contact span", () => {
        // 접촉 구간 다섯 표본 중 셋의 대상 속도 측정 불가 시점 생성
        const view = scene(
            track(fill(20), fill(400), {
                participantBSpeed: TIMES.map((t) => (t >= 1300 && t <= 1500 ? null : 800))
            })
        );
        // 측정 부족 칸 확인
        expect(impeded(view, RULES.impeded, touched(1300, 1700))).toEqual(
            pending("MEASUREMENT_COVERAGE_LOW")
        );
    });
});

describe("dependent skill prerequisites", () => {
    it("returns PREREQUISITE_REFUTED for a refuted contact", () => {
        // 반박 접촉 칸 기억의 의존 기술 판단 생성
        const slots = dependents(full(), touched(1000, 2000, "REFUTED"));
        // 의존 기술 넷의 선행 반박 확인
        expect(slots).toEqual(Array.from({ length: 4 }, () => pending("PREREQUISITE_REFUTED")));
    });

    it("returns PREREQUISITE_UNKNOWN for a missing or unknown contact or a missing span", () => {
        // 빈 접촉과 미확인 접촉과 구간 없는 접촉 기억 목록 생성
        const memories = [
            agentMemory(),
            touched(1300, 1700, "UNKNOWN"),
            touched(null, 1700),
            touched(1300, null)
        ];
        // 기억별 의존 기술 넷 판단 생성
        const slots = memories.map((memory) => dependents(full(), memory));
        // 기억별 의존 기술 넷의 선행 미확인 확인
        expect(slots).toEqual(
            memories.map(() => Array.from({ length: 4 }, () => pending("PREREQUISITE_UNKNOWN")))
        );
    });
});
