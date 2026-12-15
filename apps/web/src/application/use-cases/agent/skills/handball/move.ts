// 단일 인물 공 관측과 핸드볼 기술 문턱 자료형 가져오기
import type { BallArmObservationV1, HandballRules } from "@replay/shared-types";
// 카메라 움직임 미보정 사유 가져오기
import { CAMERA } from "../../controller";
// 사실 칸 자료형 가져오기
import type { AgentSlot } from "../../memory";
// 핸드볼 시점과 기억과 표본 계산 도구 가져오기
import {
    cameraMissing,
    closestArmSide,
    confirmed,
    contactPrior,
    coverage,
    MOVE_KEYS,
    reading,
    refuted,
    undecided,
    windowed,
    type BallArmView,
    type HandballMemory
} from "./keys";

// 단일 인물 공 관측 표본의 자료 구조 정의
type Sample = BallArmObservationV1;

// 카메라 보정 기준 상자 높이 정규화 팔 접근 속도 반환
function armTowardRatio(sample: Sample): number | null {
    // 비보정 좌표계 표본 거절
    if (sample.coordinateSpace !== "SOURCE_IMAGE_PIXELS_WITH_CAMERA_COMPENSATION") return null;
    // 선수 상자 높이 참조
    const height = reading(sample, "actorBoxHeight");
    // 양수 아닌 높이의 빈 값 반환
    if (height === null || height <= 0) return null;
    // 최근접 팔 쪽 참조
    const side = closestArmSide(sample);
    // 최근접 팔 쪽 접근 속도 우선 사용
    if (side !== null) {
        // 최근접 팔 쪽 속도 키 선택
        const key = side.side === "LEFT" ? MOVE_KEYS[0] : MOVE_KEYS[1];
        // 최근접 팔 쪽 속도 참조
        const direct = reading(sample, key);
        // 측정된 최근접 팔 쪽 정규화 속도 반환
        if (direct !== null) return direct / height;
    }
    // 양쪽 측정 가능 접근 속도 정규화 목록 생성
    const speeds = MOVE_KEYS.flatMap((key) => {
        // 개별 팔 접근 속도 참조
        const value = reading(sample, key);
        // 유효 속도만 높이 비율로 유지
        return value === null ? [] : [value / height];
    });
    // 측정값 없음의 빈 값과 최대 정규화 접근 속도 반환
    return speeds.length === 0 ? null : Math.max(...speeds);
}

// 표본의 카메라 보정 팔 접근 속도 유효 여부 확인
function speedMeasured(sample: Sample): boolean {
    // 정규화 팔 접근 속도 존재 여부 반환
    return armTowardRatio(sample) !== null;
}

// 접촉 구간 안 카메라 보정 팔 접근 속도의 팔 이동 판단 반환
export function handMove(
    view: BallArmView,
    rule: HandballRules["handMove"],
    memory: HandballMemory
): AgentSlot {
    // 선행 공과 팔 접촉 칸 확인 결과 참조
    const touch = contactPrior(memory);
    // 선행 접촉 반박과 미확인 반환
    if (!touch.ok) return touch.slot;
    // 접촉 구간 안 표본 목록 생성
    const inside = windowed(view.samples, touch.range);
    // 빈 접촉 구간의 측정 부족 반환
    if (inside.length === 0) return undecided("MEASUREMENT_COVERAGE_LOW");
    // 비보정 좌표계 표본 포함의 카메라 미보정 반환
    if (inside.some((sample) => sample.coordinateSpace !== "SOURCE_IMAGE_PIXELS_WITH_CAMERA_COMPENSATION")) {
        // 카메라 미보정 미확인 칸 반환
        return undecided(CAMERA);
    }
    // 접촉 구간 팔 접근 속도 측정 비율 계산
    const cov = coverage(inside, speedMeasured);
    // 측정 비율 부족 분기
    if (cov < rule.minCoverage) {
        // 카메라 미보정과 일반 측정 부족 구분 반환
        return undecided(cameraMissing(inside, MOVE_KEYS) ? CAMERA : "MEASUREMENT_COVERAGE_LOW");
    }
    // 접촉 구간 정규화 접근 속도 목록 생성
    const ratios = inside.flatMap((sample) => {
        // 표본 정규화 접근 속도 참조
        const value = armTowardRatio(sample);
        // 유효 속도만 목록 유지
        return value === null ? [] : [value];
    });
    // 유효 속도 없음의 측정 부족 반환
    if (ratios.length === 0) return undecided("MEASUREMENT_COVERAGE_LOW");
    // 접촉 구간 최대 정규화 접근 속도 계산
    const peak = Math.max(...ratios);
    // 공 방향 접근 문턱 이상의 확인 반환
    if (peak >= rule.confirmTowardSpeed) {
        // 접촉 구간 확인 칸 반환
        return confirmed(view, speedMeasured, touch.range, peak);
    }
    // 공 반대 방향 후퇴 문턱 이하의 반박 반환
    if (peak <= rule.refuteAwaySpeed) return refuted(view, speedMeasured, peak);
    // 두 문턱 사이 미확인 반환
    return undecided("BETWEEN_THRESHOLDS", peak);
}
