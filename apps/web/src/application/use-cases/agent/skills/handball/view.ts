// 단일 인물 공 관측과 핸드볼 기술 문턱 자료형 가져오기
import type { BallArmObservationV1, HandballRules } from "@replay/shared-types";
// 사실 칸 자료형 가져오기
import type { AgentSlot } from "../../memory";
// 핸드볼 시점과 기억과 표본 계산 도구 가져오기
import {
    BODY_VIEW_KEYS,
    confirmed,
    coverage,
    LEFT_ARM_VIEW_KEYS,
    measured,
    refuted,
    RIGHT_ARM_VIEW_KEYS,
    undecided,
    type BallArmView,
    type HandballMemory
} from "./keys";

// 단일 인물 공 관측 표본의 자료 구조 정의
type Sample = BallArmObservationV1;

// 표본의 한쪽 이상 팔 벌림 각도와 손목 높이 동시 측정 여부 확인
function armVisible(sample: Sample): boolean {
    // 왼팔 또는 오른팔 자세 측정 쌍 충족 여부 반환
    return measured(sample, LEFT_ARM_VIEW_KEYS) || measured(sample, RIGHT_ARM_VIEW_KEYS);
}

// 표본의 몸통 기울기와 카메라 보정 선수 속력 동시 측정 여부 확인
function bodyVisible(sample: Sample): boolean {
    // 몸통 움직임 측정 쌍 충족 여부 반환
    return measured(sample, BODY_VIEW_KEYS);
}

// 팔 자세 측정 비율만의 순수 관측 가능성 판단 반환
export function handArmView(
    view: BallArmView,
    rule: HandballRules["handArmView"],
    _memory: HandballMemory
): AgentSlot {
    // 빈 표본 목록의 측정 부족 반환
    if (view.samples.length === 0) return undecided("MEASUREMENT_COVERAGE_LOW");
    // 팔 자세 측정 비율 계산
    const cov = coverage(view.samples, armVisible);
    // 확인 비율 이상의 확인 반환
    if (cov >= rule.confirmCoverage) {
        // 시점 전체 확인 칸 반환
        return confirmed(view, armVisible, { startMs: view.startMs, endMs: view.endMs }, cov);
    }
    // 반박 비율 이하의 반박 반환
    if (cov <= rule.refuteCoverage) return refuted(view, armVisible, cov);
    // 두 비율 사이 미확인 반환
    return undecided("BETWEEN_THRESHOLDS", cov);
}

// 몸통 움직임 측정 비율만의 순수 관측 가능성 판단 반환
export function handBodyView(
    view: BallArmView,
    rule: HandballRules["handBodyView"],
    _memory: HandballMemory
): AgentSlot {
    // 빈 표본 목록의 측정 부족 반환
    if (view.samples.length === 0) return undecided("MEASUREMENT_COVERAGE_LOW");
    // 몸통 움직임 측정 비율 계산
    const cov = coverage(view.samples, bodyVisible);
    // 확인 비율 이상의 확인 반환
    if (cov >= rule.confirmCoverage) {
        // 시점 전체 확인 칸 반환
        return confirmed(view, bodyVisible, { startMs: view.startMs, endMs: view.endMs }, cov);
    }
    // 반박 비율 이하의 반박 반환
    if (cov <= rule.refuteCoverage) return refuted(view, bodyVisible, cov);
    // 두 비율 사이 미확인 반환
    return undecided("BETWEEN_THRESHOLDS", cov);
}
