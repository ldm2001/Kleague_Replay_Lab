// 상호작용 관측 자료형 가져오기
import type { InteractionObservationV1 } from "@replay/shared-types";
// 사실 칸 기억과 칸 자료형 가져오기
import type { AgentMemory, AgentSlot } from "../memory";
// 결합 시점 자료형 가져오기
import type { AgentView } from "../view";

// 관측 표본의 자료 구조 정의
type Sample = InteractionObservationV1;

// 시작과 종료 시각 범위의 자료 구조 정의
export type Bounds = Readonly<{
    // 시작 시각
    startMs: number;
    // 종료 시각
    endMs: number;
}>;

// 조건을 이어서 만족한 표본 연속 구간의 자료 구조 정의
export type Run = Readonly<{
    // 프레임 시각 순 구간 표본
    samples: readonly Sample[];
    // 첫 표본 프레임 시각
    startMs: number;
    // 마지막 표본 프레임 시각
    endMs: number;
}>;

// 행위자와 대상 쪽 측정 키 대응의 자료 구조 정의
export type SideKeys = Readonly<{
    // 행위자 손목과 대상 몸통 거리 키
    actorWrists: readonly string[];
    // 대상 손목과 행위자 몸통 거리 키
    targetWrists: readonly string[];
    // 행위자 팔꿈치 각도 키
    actorElbows: readonly string[];
    // 대상 화면 속도 키
    targetSpeed: string;
    // 대상 카메라 보정 속도 키
    targetCompensatedSpeed: string;
}>;

// 만드는 중인 연속 구간의 자료 구조 정의
type Open = { samples: Sample[]; startMs: number; endMs: number };

// 행위자 쪽 참여자별 측정 키 대응 정의
const SIDES: Readonly<Record<AgentView["actorSide"], SideKeys>> = {
    // 첫째 참여자 행위자 대응
    A: {
        actorWrists: ["aLeftWristToBTorso", "aRightWristToBTorso"],
        targetWrists: ["bLeftWristToATorso", "bRightWristToATorso"],
        actorElbows: ["aLeftElbowAngle", "aRightElbowAngle"],
        targetSpeed: "participantBSpeed",
        targetCompensatedSpeed: "participantBCompensatedSpeed"
    },
    // 둘째 참여자 행위자 대응
    B: {
        actorWrists: ["bLeftWristToATorso", "bRightWristToATorso"],
        targetWrists: ["aLeftWristToBTorso", "aRightWristToBTorso"],
        actorElbows: ["bLeftElbowAngle", "bRightElbowAngle"],
        targetSpeed: "participantASpeed",
        targetCompensatedSpeed: "participantACompensatedSpeed"
    }
};

// 측정 상태 유한 원값 또는 빈 값 반환
const reading = (sample: Sample, key: string): number | null => {
    // 측정값 참조
    const m = sample.measurements[key];
    // 측정 상태 유한값의 원값과 그 밖의 빈 값 반환
    return m?.state === "MEASURED" && typeof m.value === "number" && Number.isFinite(m.value)
        ? m.value
        : null;
};

// 행위자 쪽 참여자의 측정 키 대응 반환
export function side(actorSide: AgentView["actorSide"]): SideKeys {
    // 행위자 쪽 측정 키 대응 반환
    return SIDES[actorSide];
}

// 측정 키 모두의 측정 상태 유한값 확인
export function measured(sample: Sample, keys: readonly string[]): boolean {
    // 측정 키별 원값 존재 여부 반환
    return keys.every((key) => reading(sample, key) !== null);
}

// 거리와 속도의 프레임 높이 비율과 각도 원값 반환
export function scaled(sample: Sample, key: string): number | null {
    // 측정 상태 유한 원값 참조
    const value = reading(sample, key);
    // 측정 불가의 빈 값과 각도 원값과 거리와 속도의 높이 비율 반환
    return value === null || sample.measurements[key]?.unit === "deg"
        ? value
        : value / sample.frame.height;
}

// 첫 표본의 연속 관측 최대 간격 반환
export function gap(samples: readonly Sample[]): number | null {
    // 첫 표본 방법의 최대 간격 또는 빈 값 반환
    return samples[0]?.method.maxGapMs ?? null;
}

// 조건 충족 표본이 최대 간격 이내로 이어진 연속 구간 목록 반환
export function streaks(
    samples: readonly Sample[],
    test: (sample: Sample) => boolean
): readonly Run[] {
    // 첫 표본의 최대 간격 참조
    const limit = gap(samples);
    // 연속 구간 목록 보관 공간 생성
    const found: Open[] = [];
    // 현재 이어지는 연속 구간 보관
    let open: Open | null = null;
    // 표본별 조건과 간격 검사
    for (const sample of samples) {
        // 표본 프레임 시각 참조
        const t = sample.frame.timestampMs;
        // 조건과 간격에 따른 구간 끊음과 연장과 시작 분기
        if (!test(sample)) {
            // 조건 불충족 표본의 열린 구간 닫음
            open = null;
        } else if (open !== null && limit !== null && t - open.endMs <= limit) {
            // 간격 이내 표본 추가
            open.samples.push(sample);
            // 구간 종료 시각 갱신
            open.endMs = t;
        } else {
            // 새 연속 구간 생성
            open = { samples: [sample], startMs: t, endMs: t };
            // 연속 구간 목록 추가
            found.push(open);
        }
    }
    // 연속 구간 목록 반환
    return found;
}

// 범위의 종료 시각과 시작 시각 차이 반환
export function span(bounds: Bounds): number {
    // 범위 길이 반환
    return bounds.endMs - bounds.startMs;
}

// 가장 긴 연속 구간과 같은 길이의 앞선 구간 반환
export function longest(list: readonly Run[]): Run | null {
    // 더 긴 구간만 교체한 최장 구간 반환
    return list.reduce<Run | null>(
        (best, run) => (best === null || span(run) > span(best) ? run : best),
        null
    );
}

// 범위 안 표본 대비 측정 표본 비율 반환
export function coverage(
    samples: readonly Sample[],
    keys: readonly string[],
    bounds: Bounds
): number {
    // 경계 포함 범위 안 표본 선택
    const inside = samples.filter(
        (s) => s.frame.timestampMs >= bounds.startMs && s.frame.timestampMs <= bounds.endMs
    );
    // 범위 안 측정 표본 수 계산
    const count = inside.filter((s) => measured(s, keys)).length;
    // 빈 범위의 0과 그 밖의 측정 비율 반환
    return inside.length === 0 ? 0 : count / inside.length;
}

// 값 목록의 중앙값 반환
export function median(values: readonly number[]): number | null {
    // 오름차순 정렬 사본 생성
    const sorted = [...values].sort((x, y) => x - y);
    // 가운데 위치 계산
    const middle = Math.floor(sorted.length / 2);
    // 가운데 값 참조
    const upper = sorted[middle];
    // 짝수 개수의 앞쪽 가운데 값 참조
    const lower = sorted[middle - 1];
    // 빈 목록의 빈 값 반환
    if (upper === undefined) return null;
    // 짝수 개수의 두 가운데 값 평균과 홀수 개수의 가운데 값 반환
    return sorted.length % 2 === 0 && lower !== undefined ? (lower + upper) / 2 : upper;
}

// 앞선 값 대비 뒤 값의 최대 감소량 반환
export function decrease(values: readonly number[]): number | null {
    // 앞선 값 최댓값 보관
    let peak: number | null = null;
    // 최대 감소량 보관
    let best: number | null = null;
    // 값별 앞선 최댓값 대비 감소량 갱신
    for (const v of values) {
        // 앞선 값이 있을 때의 최대 감소량 갱신
        if (peak !== null) best = best === null ? peak - v : Math.max(best, peak - v);
        // 앞선 값 최댓값 갱신
        peak = peak === null ? v : Math.max(peak, v);
    }
    // 최대 감소량 또는 값 둘 미만의 빈 값 반환
    return best;
}

// 동작과 접촉 근접 판단 문턱의 자료 구조 정의
export type Reach = Readonly<{
    // 확인 거리 미만 문턱
    near: number;
    // 반박 거리 초과 문턱
    far: number;
    // 확인 최소 구간 길이
    minMs: number;
    // 최소 측정 비율
    minCoverage: number;
}>;

// 선행 접촉 칸 확인 결과의 자료 구조 정의
export type Prior =
    // 선행 접촉 확인과 접촉 구간
    | Readonly<{ ok: true; range: Bounds }>
    // 선행 접촉 반박과 미확인의 미확인 칸
    | Readonly<{ ok: false; slot: AgentSlot }>;

// 행위자와 대상 손목 거리 키 넷 반환
export function wrists(keys: SideKeys): readonly string[] {
    // 행위자 손목과 대상 손목 키 결합 반환
    return [...keys.actorWrists, ...keys.targetWrists];
}

// 경계 포함 범위 안 표본 반환
export function windowed(samples: readonly Sample[], bounds: Bounds): readonly Sample[] {
    // 프레임 시각의 범위 포함 표본 반환
    return samples.filter(
        (s) => s.frame.timestampMs >= bounds.startMs && s.frame.timestampMs <= bounds.endMs
    );
}

// 측정 키 중 측정값의 최솟값 반환
export function least(sample: Sample, keys: readonly string[]): number {
    // 측정값 없는 키를 뺀 높이 비율 최솟값 반환
    return Math.min(...keys.flatMap((key) => scaled(sample, key) ?? []));
}

// 표본별 측정 키 최솟값 중 최솟값 반환
export function lowest(samples: readonly Sample[], keys: readonly string[]): number {
    // 표본별 최솟값의 최솟값 반환
    return Math.min(...samples.map((s) => least(s, keys)));
}

// 손목 넷 측정과 행위자 손목의 더 가까운 거리 확인
export function closer(sample: Sample, keys: SideKeys): boolean {
    // 손목 넷 측정과 행위자 손목 최솟값의 대상 손목 최솟값 미만 반환
    return (
        measured(sample, wrists(keys)) &&
        least(sample, keys.actorWrists) < least(sample, keys.targetWrists)
    );
}

// 표본별 측정 키 높이 비율 값 목록 반환
export function values(samples: readonly Sample[], key: string): readonly number[] {
    // 측정값 없는 표본을 뺀 값 목록 반환
    return samples.flatMap((s) => scaled(s, key) ?? []);
}

// 측정 키를 모두 측정한 표본 프레임 시각 목록 반환
function times(samples: readonly Sample[], keys: readonly string[]): readonly number[] {
    // 측정 표본의 프레임 시각 반환
    return samples.filter((s) => measured(s, keys)).map((s) => s.frame.timestampMs);
}

// 결정 구간과 구간 안 측정 표본 시각의 확인 칸 생성
export function confirmed(
    view: AgentView,
    keys: readonly string[],
    bounds: Bounds,
    measure: number,
    direction: AgentSlot["direction"] = null
): AgentSlot {
    // 구간 안 측정 표본 시각의 확인 칸 반환
    return {
        state: "CONFIRMED",
        reasons: [],
        startMs: bounds.startMs,
        endMs: bounds.endMs,
        frames: times(windowed(view.samples, bounds), keys),
        measure,
        direction
    };
}

// 시점 범위와 시점 전체 측정 표본 시각의 반박 칸 생성
export function refuted(view: AgentView, keys: readonly string[], measure: number): AgentSlot {
    // 시점 전체 측정 표본 시각의 반박 칸 반환
    return {
        state: "REFUTED",
        reasons: [],
        startMs: view.startMs,
        endMs: view.endMs,
        frames: times(view.samples, keys),
        measure,
        direction: null
    };
}

// 사유 하나와 측정값의 미확인 칸 생성
export function undecided(reason: string, measure: number | null = null): AgentSlot {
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

// 기억의 접촉 칸 선행 조건 확인
export function prior(memory: AgentMemory): Prior {
    // 접촉 칸 참조
    const slot = memory.bodyOrEquipmentContact;
    // 반박 접촉의 선행 반박 반환
    if (slot?.state === "REFUTED") return { ok: false, slot: undecided("PREREQUISITE_REFUTED") };
    // 빈 접촉과 미확인 접촉과 구간 없는 접촉의 선행 미확인 반환
    if (
        slot === null ||
        slot.state === "UNKNOWN" ||
        slot.startMs === null ||
        slot.endMs === null
    ) {
        // 선행 미확인 결과 반환
        return { ok: false, slot: undecided("PREREQUISITE_UNKNOWN") };
    }
    // 확인 접촉 구간 반환
    return { ok: true, range: { startMs: slot.startMs, endMs: slot.endMs } };
}

// 손목 거리 근접 구간과 시점 측정 범위의 동작과 접촉 판단 반환
export function proximity(view: AgentView, reach: Reach): AgentSlot {
    // 행위자 쪽 손목 넷 키 참조
    const keys = wrists(side(view.actorSide));
    // 시점 측정 부족 반환
    if (coverage(view.samples, keys, view) < reach.minCoverage) {
        // 측정 부족 칸 반환
        return undecided("MEASUREMENT_COVERAGE_LOW");
    }
    // 근접 문턱 미만 측정 표본의 최장 연속 구간 참조
    const best = longest(
        streaks(view.samples, (s) => measured(s, keys) && least(s, keys) < reach.near)
    );
    // 최소 길이 이상 근접 구간의 확인 반환
    if (best !== null && span(best) >= reach.minMs) {
        // 근접 구간과 구간 최소 거리의 확인 칸 반환
        return confirmed(view, keys, best, lowest(best.samples, keys));
    }
    // 손목 넷 측정 표본 목록 생성
    const seen = view.samples.filter((s) => measured(s, keys));
    // 측정 표본 없음의 측정 부족 반환
    if (seen.length === 0) return undecided("MEASUREMENT_COVERAGE_LOW");
    // 측정 표본 최소 거리 계산
    const measure = lowest(seen, keys);
    // 모든 측정 표본 반박 문턱 초과의 반박 반환
    if (measure > reach.far) return refuted(view, keys, measure);
    // 두 문턱 사이 반환
    return undecided("BETWEEN_THRESHOLDS", measure);
}

// 피치 지면 거리 측정이 신뢰 기준 안에서 2미터 넘게 떨어진 2D 깊이 착시 여부 확인
export function depthSeparated(samples: readonly Sample[]): boolean {
    const distances = samples.flatMap((sample) => {
        const dist = reading(sample, "pitchFootDistanceM");
        const err = reading(sample, "pitchReprojErrorPx");
        return dist !== null && err !== null && err <= 10 ? [dist] : [];
    });
    if (distances.length < 2) return false;
    const med = median(distances);
    return med !== null && med > 2.2;
}
