// 상호작용 관측과 밀기 사실 이름 자료형 가져오기
import type { InteractionObservationV1, PushingFact } from "@replay/shared-types";
// 카메라 움직임 미보정 사유 가져오기
import { CAMERA } from "../../controller";
// 사실 칸 자료형 가져오기
import type { AgentSlot } from "../../memory";
// 결합 시점 자료형 가져오기
import type { AgentView } from "../../view";
// 미확인 칸 생성과 선행 조건 자료형 가져오기
import { undecided, type Prior } from "../series";

// 관측 표본의 자료 구조 정의
type Sample = InteractionObservationV1;

// 밀기 관측 사실별 칸 기억의 자료 구조 정의
export type PushingMemory = Readonly<Record<PushingFact, AgentSlot | null>>;

// 밀기 행위자와 대상 쪽 측정 키 대응의 자료 구조 정의
export type PushingSideKeys = Readonly<{
    // 두 참여자 검출 상자 간격 키
    gap: string;
    // 행위자 손목과 대상 몸통 거리 키
    actorWrists: readonly string[];
    // 행위자 팔꿈치 각도 키
    actorElbows: readonly string[];
    // 행위자 손목의 대상 방향 보정 방사 속도 키
    actorWristRadial: readonly string[];
    // 대상의 행위자 방향 보정 방사 속도 키로 반동 속도는 부호 반전 사용
    targetRadial: string;
    // 대상 몸통 기울기 각도 키
    targetTilt: string;
    // 행위자 상자 높이 키
    actorHeight: string;
    // 대상 상자 높이 키
    targetHeight: string;
}>;

// 카메라 보정 불가 측정 사유 집합 정의
const CAMERA_REASONS: ReadonlySet<string> = new Set([
    CAMERA,
    "CAMERA_MOTION_UNAVAILABLE",
    "CAMERA_TRANSFORM_MISMATCH",
    "LOW_GRASS_COVERAGE"
]);

// 행위자 쪽 참여자별 밀기 측정 키 대응 정의
const SIDES: Readonly<Record<AgentView["actorSide"], PushingSideKeys>> = {
    // 첫째 참여자 행위자 대응으로 대상 B 반동은 -bCompensatedRadialSpeedTowardA
    A: {
        gap: "boxGap",
        actorWrists: ["aLeftWristToBTorso", "aRightWristToBTorso"],
        actorElbows: ["aLeftElbowAngle", "aRightElbowAngle"],
        actorWristRadial: ["aLeftWristRadialSpeedTowardB", "aRightWristRadialSpeedTowardB"],
        targetRadial: "bCompensatedRadialSpeedTowardA",
        targetTilt: "bTorsoTiltAngle",
        actorHeight: "aBoxHeight",
        targetHeight: "bBoxHeight"
    },
    // 둘째 참여자 행위자 대응으로 대상 A 반동은 -aCompensatedRadialSpeedTowardB
    B: {
        gap: "boxGap",
        actorWrists: ["bLeftWristToATorso", "bRightWristToATorso"],
        actorElbows: ["bLeftElbowAngle", "bRightElbowAngle"],
        actorWristRadial: ["bLeftWristRadialSpeedTowardA", "bRightWristRadialSpeedTowardA"],
        targetRadial: "aCompensatedRadialSpeedTowardB",
        targetTilt: "aTorsoTiltAngle",
        actorHeight: "bBoxHeight",
        targetHeight: "aBoxHeight"
    }
};

// 행위자 쪽 참여자의 밀기 측정 키 대응 반환
export function pushSide(actorSide: AgentView["actorSide"]): PushingSideKeys {
    // 행위자 쪽 밀기 측정 키 대응 반환
    return SIDES[actorSide];
}

// 밀기 기억의 신체 접촉 칸 선행 조건 확인
export function pushPrior(memory: PushingMemory): Prior {
    // 신체 접촉 칸 참조
    const slot = memory.bodyContact;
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

// 앞선 값 대비 뒤 값의 최대 증가량 반환
export function increase(list: readonly number[]): number | null {
    // 앞선 값 최솟값 보관
    let floor: number | null = null;
    // 최대 증가량 보관
    let best: number | null = null;
    // 값별 앞선 최솟값 대비 증가량 갱신
    for (const v of list) {
        // 앞선 값이 있을 때의 최대 증가량 갱신
        if (floor !== null) best = best === null ? v - floor : Math.max(best, v - floor);
        // 앞선 값 최솟값 갱신
        floor = floor === null ? v : Math.min(floor, v);
    }
    // 최대 증가량 또는 값 둘 미만의 빈 값 반환
    return best;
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

// 대상 상자 높이로 정규화한 행위자 반대 방향 반동 속도 반환
export function recoil(sample: Sample, keys: PushingSideKeys): number | null {
    // 대상의 행위자 방향 정규화 방사 속도 참조
    const radial = ratio(sample, keys.targetRadial, keys.targetHeight);
    // 측정 불가의 빈 값과 행위자 반대 방향 부호 반전 값 반환
    if (radial === null) return null;
    // 음의 영 없는 반동 속도 반환
    return radial === 0 ? 0 : -radial;
}

// 카메라 보정 부재로 인한 방사 속도 측정 누락 여부 확인
export function uncompensated(samples: readonly Sample[], keys: readonly string[]): boolean {
    // 표본 없음의 거짓 반환
    if (samples.length === 0) return false;
    // 비보정 좌표계와 키 누락과 카메라 사유 존재 여부 반환
    return samples.some((sample) => {
        // 비보정 좌표계의 미보정 참 반환
        if (sample.coordinateSpace === "SOURCE_IMAGE_PIXELS_UNCOMPENSATED") return true;
        // 방사 속도 키별 누락과 카메라 사유 확인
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
