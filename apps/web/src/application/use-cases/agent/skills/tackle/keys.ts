// 상호작용 관측과 태클 사실 이름 자료형 가져오기
import type { InteractionObservationV1, TackleFact } from "@replay/shared-types";
// 카메라 움직임 미보정 사유 가져오기
import { CAMERA } from "../../controller";
// 사실 칸 자료형 가져오기
import type { AgentSlot } from "../../memory";
// 결합 시점 자료형 가져오기
import type { AgentView } from "../../view";
// 중앙값과 시각 범위 자료형 가져오기
import { median, windowed, type Bounds } from "../series";

// 관측 표본의 자료 구조 정의
type Sample = InteractionObservationV1;

// 태클 관측 사실별 칸 기억의 자료 구조 정의
export type TackleMemory = Readonly<Record<TackleFact, AgentSlot | null>>;

// 태클 행위자와 대상 쪽 측정 키 대응의 자료 구조 정의
export type TackleSideKeys = Readonly<{
    // 두 참여자 검출 상자 간격 키
    gap: string;
    // 행위자 상자 높이 키
    actorHeight: string;
    // 대상 상자 높이 키
    targetHeight: string;
    // 행위자 몸통 기울기 각도 키
    actorTilt: string;
    // 대상 몸통 기울기 각도 키
    targetTilt: string;
    // 행위자 하체와 대상 하체 최소 거리 키
    lowerGap: string;
    // 행위자 좌우 무릎 각도 키 목록
    actorKnees: readonly string[];
    // 행위자 높은 발목 상승 높이 키
    actorAnkleHeight: string;
    // 행위자 발목과 공 중심 최소 거리 키
    actorFootBall: string;
    // 행위자 발목의 공 방향 접근 속도 키
    actorBallApproach: string;
    // 대상 카메라 보정 속도 키
    targetCompSpeed: string;
    // 공 카메라 보정 속력 키
    ballSpeed: string;
    // 공 이동 방향 꺾임 각도 키
    ballTurn: string;
}>;

// 카메라 보정 불가 측정 사유 집합 정의
const CAMERA_REASONS: ReadonlySet<string> = new Set([
    CAMERA,
    "CAMERA_MOTION_UNAVAILABLE",
    "CAMERA_TRANSFORM_MISMATCH",
    "LOW_GRASS_COVERAGE"
]);

// 행위자 쪽 참여자별 태클 측정 키 대응 정의
const SIDES: Readonly<Record<AgentView["actorSide"], TackleSideKeys>> = {
    // 첫째 참여자 행위자 대응
    A: {
        gap: "boxGap",
        actorHeight: "aBoxHeight",
        targetHeight: "bBoxHeight",
        actorTilt: "aTorsoTiltAngle",
        targetTilt: "bTorsoTiltAngle",
        lowerGap: "aLowerLimbToBGap",
        actorKnees: ["aLeftKneeAngle", "aRightKneeAngle"],
        actorAnkleHeight: "aMaxAnkleHeight",
        actorFootBall: "aFootToBallDistance",
        actorBallApproach: "aFootApproachSpeedToBall",
        targetCompSpeed: "participantBCompensatedSpeed",
        ballSpeed: "ballSpeed",
        ballTurn: "ballDirectionChange"
    },
    // 둘째 참여자 행위자 대응
    B: {
        gap: "boxGap",
        actorHeight: "bBoxHeight",
        targetHeight: "aBoxHeight",
        actorTilt: "bTorsoTiltAngle",
        targetTilt: "aTorsoTiltAngle",
        lowerGap: "bLowerLimbToAGap",
        actorKnees: ["bLeftKneeAngle", "bRightKneeAngle"],
        actorAnkleHeight: "bMaxAnkleHeight",
        actorFootBall: "bFootToBallDistance",
        actorBallApproach: "bFootApproachSpeedToBall",
        targetCompSpeed: "participantACompensatedSpeed",
        ballSpeed: "ballSpeed",
        ballTurn: "ballDirectionChange"
    }
};

// 행위자 쪽 참여자의 태클 측정 키 대응 반환
export function tackleSide(actorSide: AgentView["actorSide"]): TackleSideKeys {
    // 행위자 쪽 태클 측정 키 대응 반환
    return SIDES[actorSide];
}

// 측정 상태 유한 원값 또는 빈 값 반환
export function raw(sample: Sample, key: string): number | null {
    // 측정값 참조
    const m = sample.measurements[key];
    // 측정 상태 유한값의 원값과 그 밖의 빈 값 반환
    return m?.state === "MEASURED" && typeof m.value === "number" && Number.isFinite(m.value)
        ? m.value
        : null;
}

// 측정 원값을 기준 상자 높이로 나눈 비율 또는 빈 값 반환
export function ratio(sample: Sample, key: string, heightKey: string): number | null {
    // 측정 원값과 기준 상자 높이 참조
    const value = raw(sample, key);
    const height = raw(sample, heightKey);
    // 측정 불가와 양수 아닌 높이의 빈 값 반환
    if (value === null || height === null || height <= 0) return null;
    // 상자 높이 비율 반환
    return value / height;
}

// 측정 원값을 두 참여자 상자 높이 중 최댓값으로 나눈 비율 반환
export function pairRatio(
    sample: Sample,
    key: string,
    firstHeight: string,
    secondHeight: string
): number | null {
    // 측정 원값과 두 상자 높이 참조
    const value = raw(sample, key);
    const first = raw(sample, firstHeight);
    const second = raw(sample, secondHeight);
    // 측정 불가의 빈 값 반환
    if (value === null || first === null || second === null) return null;
    // 두 상자 높이 중 최댓값 계산
    const scale = Math.max(first, second);
    // 양수 아닌 기준 높이의 빈 값 반환
    if (scale <= 0) return null;
    // 기준 높이 정규화 비율 반환
    return value / scale;
}

// 연속 표본 프레임 시각 간격의 중앙값 반환
export function frameGap(samples: readonly Sample[]): number | null {
    // 연속 시각 간격 목록 보관 공간 생성
    const deltas: number[] = [];
    // 인접 표본 사이 시각 차이 수집
    for (let i = 1; i < samples.length; i += 1) {
        // 직전과 현재 표본 참조
        const prev = samples[i - 1];
        const curr = samples[i];
        // 인접 시각 차이 추가
        if (prev !== undefined && curr !== undefined) {
            deltas.push(curr.frame.timestampMs - prev.frame.timestampMs);
        }
    }
    // 수집한 간격 목록의 중앙값 반환
    return median(deltas);
}

// 측정 키 중 하나 이상의 측정 상태 유한값 확인
export function anyMeasured(sample: Sample, keys: readonly string[]): boolean {
    // 측정 키 중 하나 이상 원값 존재 여부 반환
    return keys.some((key) => raw(sample, key) !== null);
}

// 범위 안 표본 대비 측정 키 하나 이상 측정 표본 비율 반환
export function anyCoverage(
    samples: readonly Sample[],
    keys: readonly string[],
    bounds: Bounds
): number {
    // 경계 포함 범위 안 표본 목록 생성
    const inside = windowed(samples, bounds);
    // 범위 안 측정 표본 수 계산
    const count = inside.filter((sample) => anyMeasured(sample, keys)).length;
    // 빈 범위의 0과 그 밖의 측정 비율 반환
    return inside.length === 0 ? 0 : count / inside.length;
}

// 카메라 보정 부재로 인한 측정 누락 여부 확인
export function uncompensated(samples: readonly Sample[], keys: readonly string[]): boolean {
    // 표본 없음의 거짓 반환
    if (samples.length === 0) return false;
    // 비보정 좌표계와 키 누락과 카메라 사유 존재 여부 반환
    return samples.some((sample) => {
        // 비보정 좌표계의 미보정 참 반환
        if (sample.coordinateSpace === "SOURCE_IMAGE_PIXELS_UNCOMPENSATED") return true;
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
