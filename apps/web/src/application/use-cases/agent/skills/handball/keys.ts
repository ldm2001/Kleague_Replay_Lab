// 단일 인물 공 관측과 핸드볼 사실 이름 자료형 가져오기
import type { BallArmObservationV1, HandballFact } from "@replay/shared-types";
// 카메라 움직임 미보정 사유 가져오기
import { CAMERA } from "../../controller";
// 사실 칸 자료형 가져오기
import type { AgentSlot } from "../../memory";
// 중앙값과 미확인 칸과 선행 조건과 시각 범위 자료형 가져오기
import { median, undecided, type Bounds, type Prior } from "../series";

// 단일 인물 공 관측 표본의 자료 구조 정의
type Sample = BallArmObservationV1;

// 표본 측정 검사 조건의 자료 구조 정의
export type SampleCheck = readonly string[] | ((sample: Sample) => boolean);

// 핸드볼 관측 결합 시점의 자료 구조 정의
export type BallArmView = Readonly<{
    // 일반 후보 식별자
    candidateId: string;
    // 참여자 연속 구간 식별자
    continuityId: number;
    // 관측 영상 구간 식별자
    segmentId: string;
    // 행위자 추적 식별자
    actorTrackId: string;
    // 프레임 시각 순 단일 인물 공 관측 표본 목록
    samples: readonly Sample[];
    // 첫 표본 프레임 시각
    startMs: number;
    // 마지막 표본 프레임 시각
    endMs: number;
}>;

// 핸드볼 관측 사실별 칸 기억의 자료 구조 정의
export type HandballMemory = Readonly<Record<HandballFact, AgentSlot | null>>;

// 최근접 팔 쪽 거리 쌍의 자료 구조 정의
export type ArmSideDistance = Readonly<{
    // 최근접 팔 구분
    side: "LEFT" | "RIGHT";
    // 공과 판정 팔 구역 최단 거리
    playable: number;
    // 같은 쪽 어깨 안전 구역 최단 거리 또는 빈 값
    safe: number | null;
}>;

// 핸드볼 판정 팔 거리 측정 키 목록 정의
export const PLAYABLE_ARM_KEYS = [
    "ballToLeftPlayableArmDistance",
    "ballToRightPlayableArmDistance"
] as const;

// 핸드볼 어깨 안전 구역 거리 측정 키 목록 정의
export const SHOULDER_SAFE_KEYS = [
    "ballToLeftShoulderSafeDistance",
    "ballToRightShoulderSafeDistance"
] as const;

// 팔 공 방향 접근 속도 측정 키 목록 정의
export const MOVE_KEYS = [
    "leftArmTowardBallSpeed",
    "rightArmTowardBallSpeed"
] as const;

// 왼팔 자세 관측 측정 키 목록 정의
export const LEFT_ARM_VIEW_KEYS = [
    "leftArmAbductionAngle",
    "leftWristAboveShoulder"
] as const;

// 오른팔 자세 관측 측정 키 목록 정의
export const RIGHT_ARM_VIEW_KEYS = [
    "rightArmAbductionAngle",
    "rightWristAboveShoulder"
] as const;

// 몸통 움직임 관측 측정 키 목록 정의
export const BODY_VIEW_KEYS = [
    "torsoTiltAngle",
    "actorCompensatedSpeed"
] as const;

// 카메라 보정 불가 측정 사유 집합 정의
const CAMERA_REASONS: ReadonlySet<string> = new Set([
    CAMERA,
    "CAMERA_MOTION_UNAVAILABLE",
    "CAMERA_TRANSFORM_MISMATCH",
    "LOW_GRASS_COVERAGE"
]);

// 미확인 칸 생성 도구 재공개
export { undecided };
// 시각 범위 자료형 재공개
export type { Bounds };

// 측정 상태 유한 원값 또는 빈 값 반환
export function reading(sample: Sample, key: string): number | null {
    // 측정 항목 참조
    const m = sample.measurements[key];
    // 측정 상태 유한값의 원값과 그 밖의 빈 값 반환
    return m?.state === "MEASURED" && typeof m.value === "number" && Number.isFinite(m.value)
        ? m.value
        : null;
}

// 측정 키 모두의 측정 상태 유한값 확인
export function measured(sample: Sample, keys: readonly string[]): boolean {
    // 측정 키별 원값 존재 여부 반환
    return keys.every((key) => reading(sample, key) !== null);
}

// 경계 포함 시각 범위 안 표본 목록 반환
export function windowed(samples: readonly Sample[], bounds: Bounds): readonly Sample[] {
    // 범위 안 프레임 시각 표본 반환
    return samples.filter(
        (s) => s.frame.timestampMs >= bounds.startMs && s.frame.timestampMs <= bounds.endMs
    );
}

// 단일 표본의 조건 충족 여부 확인
function matched(sample: Sample, check: SampleCheck): boolean {
    // 함수 조건과 키 목록 조건 분기 반환
    return typeof check === "function" ? check(sample) : measured(sample, check);
}

// 범위 안 표본 대비 조건 충족 표본 비율 반환
export function coverage(
    samples: readonly Sample[],
    check: SampleCheck,
    bounds?: Bounds
): number {
    // 대상 구간 표본 목록 참조
    const inside = bounds === undefined ? samples : windowed(samples, bounds);
    // 빈 구간의 0 반환
    if (inside.length === 0) return 0;
    // 조건 충족 표본 수 계산
    const count = inside.filter((s) => matched(s, check)).length;
    // 충족 비율 반환
    return count / inside.length;
}

// 공과 양쪽 판정 팔 구역 거리 중 최솟값 반환
export function minPlayableArmDist(sample: Sample): number | null {
    // 측정된 양쪽 판정 팔 거리 수집
    const values = PLAYABLE_ARM_KEYS.flatMap((key) => {
        // 개별 측정값 참조
        const v = reading(sample, key);
        // 유효 수치만 목록 유지
        return v === null ? [] : [v];
    });
    // 측정값 없음의 빈 값과 최솟값 반환
    return values.length === 0 ? null : Math.min(...values);
}

// 공과 양쪽 어깨 안전 구역 거리 중 최솟값 반환
export function minShoulderSafeDist(sample: Sample): number | null {
    // 측정된 양쪽 어깨 안전 구역 거리 수집
    const values = SHOULDER_SAFE_KEYS.flatMap((key) => {
        // 개별 측정값 참조
        const v = reading(sample, key);
        // 유효 수치만 목록 유지
        return v === null ? [] : [v];
    });
    // 측정값 없음의 빈 값과 최솟값 반환
    return values.length === 0 ? null : Math.min(...values);
}

// 공과 가장 가까운 판정 팔 쪽과 같은 쪽 어깨 안전 구역 거리 반환
export function closestArmSide(sample: Sample): ArmSideDistance | null {
    // 양쪽 판정 팔 거리와 어깨 안전 구역 거리 참조
    const leftPlay = reading(sample, PLAYABLE_ARM_KEYS[0]);
    const rightPlay = reading(sample, PLAYABLE_ARM_KEYS[1]);
    const leftSafe = reading(sample, SHOULDER_SAFE_KEYS[0]);
    const rightSafe = reading(sample, SHOULDER_SAFE_KEYS[1]);
    // 양쪽 판정 팔 모두 미측정의 빈 값 반환
    if (leftPlay === null && rightPlay === null) return null;
    // 왼팔만 측정 또는 왼팔이 더 가까운 경우 반환
    if (rightPlay === null || (leftPlay !== null && leftPlay < rightPlay)) {
        // 왼팔 쪽 거리 쌍 반환
        return { side: "LEFT", playable: leftPlay!, safe: leftSafe };
    }
    // 오른팔만 측정 또는 오른팔이 더 가까운 경우 반환
    if (leftPlay === null || rightPlay < leftPlay) {
        // 오른팔 쪽 거리 쌍 반환
        return { side: "RIGHT", playable: rightPlay, safe: rightSafe };
    }
    // 양쪽 동일 거리의 보수적 어깨 안전 구역 최솟값 선택
    const safe = leftSafe !== null && rightSafe !== null ? Math.min(leftSafe, rightSafe) : null;
    // 동일 거리 기준 거리 쌍 반환
    return { side: "LEFT", playable: leftPlay, safe };
}

// 선수 상자 높이로 정규화한 최단 판정 팔 거리 비율 반환
export function playableArmRatio(sample: Sample): number | null {
    // 선수 상자 높이와 최단 판정 팔 거리 참조
    const height = reading(sample, "actorBoxHeight");
    const dist = minPlayableArmDist(sample);
    // 양수 아닌 높이와 미측정 거리의 빈 값 반환
    if (height === null || height <= 0 || dist === null) return null;
    // 정규화 거리 비율 반환
    return dist / height;
}

// 표본 목록의 인접 프레임 간격 중앙값 반환
export function frameGapMedian(samples: readonly Sample[]): number | null {
    // 표본 둘 미만의 빈 값 반환
    if (samples.length <= 1) return null;
    // 인접 프레임 시각 간격 목록 생성
    const gaps: number[] = [];
    // 인접 쌍별 시각 차이 수집
    for (let index = 1; index < samples.length; index += 1) {
        // 직전 표본과 현재 표본의 시각 차이 기록
        gaps.push(samples[index]!.frame.timestampMs - samples[index - 1]!.frame.timestampMs);
    }
    // 간격 중앙값 반환
    return median(gaps);
}

// 조건 충족 표본의 프레임 시각 목록 반환
function frameTimes(samples: readonly Sample[], check: SampleCheck): readonly number[] {
    // 조건 충족 표본의 프레임 시각 추출 반환
    return samples.filter((s) => matched(s, check)).map((s) => s.frame.timestampMs);
}

// 결정 구간과 조건 충족 표본 시각의 확인 칸 생성
export function confirmed(
    view: BallArmView,
    check: SampleCheck,
    bounds: Bounds,
    measure: number
): AgentSlot {
    // 결정 구간 확인 칸 반환
    return {
        state: "CONFIRMED",
        reasons: [],
        startMs: bounds.startMs,
        endMs: bounds.endMs,
        frames: frameTimes(windowed(view.samples, bounds), check),
        measure,
        direction: null
    };
}

// 시점 전체 범위와 조건 충족 표본 시각의 반박 칸 생성
export function refuted(view: BallArmView, check: SampleCheck, measure: number): AgentSlot {
    // 시점 전체 반박 칸 반환
    return {
        state: "REFUTED",
        reasons: [],
        startMs: view.startMs,
        endMs: view.endMs,
        frames: frameTimes(view.samples, check),
        measure,
        direction: null
    };
}

// 핸드볼 기억의 공과 팔 접촉 선행 조건 확인
export function contactPrior(memory: HandballMemory): Prior {
    // 공과 팔 접촉 칸 참조
    const slot = memory.ballHandArmContact;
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

// 카메라 보정 부재 또는 보정 불가 사유 존재 여부 확인
export function cameraMissing(samples: readonly Sample[], keys: readonly string[]): boolean {
    // 빈 표본 목록의 거짓 반환
    if (samples.length === 0) return false;
    // 비보정 좌표계와 키 누락과 카메라 사유 존재 여부 반환
    return samples.some((sample) => {
        // 비보정 좌표계의 미보정 참 반환
        if (sample.coordinateSpace !== "SOURCE_IMAGE_PIXELS_WITH_CAMERA_COMPENSATION") return true;
        // 지정 키별 누락과 카메라 사유 확인
        return keys.some((key) => {
            // 측정 항목 참조
            const m = sample.measurements[key];
            // 키 누락의 미보정 참 반환
            if (m === undefined) return true;
            // 미확인 측정의 카메라 사유 포함 여부 반환
            return (
                m.state === "UNKNOWN" &&
                m.reasons.some((reason) => CAMERA_REASONS.has(reason) || reason.startsWith("CAMERA_"))
            );
        });
    });
}
