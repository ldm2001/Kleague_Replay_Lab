// 기술별 문턱 자료형 가져오기
import type { AgentRules } from "@replay/shared-types";
// 사실 칸 기억과 칸 자료형 가져오기
import type { AgentMemory, AgentSlot } from "../memory";
// 결합 시점 자료형 가져오기
import type { AgentView } from "../view";
// 표본 계산과 칸 생성 도구 가져오기
import {
    closer,
    confirmed,
    coverage,
    measured,
    prior,
    side,
    undecided,
    windowed,
    wrists
} from "./series";

// 접촉 구간 안 행위자 손목 근접 비율의 방향 관측 판단 반환
export function direction(
    view: AgentView,
    rule: AgentRules["direction"],
    memory: AgentMemory
): AgentSlot {
    // 선행 접촉 칸 확인 결과 참조
    const touch = prior(memory);
    // 선행 접촉 반박과 미확인 반환
    if (!touch.ok) return touch.slot;
    // 행위자 쪽 측정 키 대응 참조
    const keys = side(view.actorSide);
    // 손목 넷 키 참조
    const hands = wrists(keys);
    // 접촉 구간 측정 부족 반환
    if (coverage(view.samples, hands, touch.range) < rule.minCoverage) {
        // 측정 부족 칸 반환
        return undecided("MEASUREMENT_COVERAGE_LOW");
    }
    // 접촉 구간 안 손목 넷 측정 표본 목록 생성
    const seen = windowed(view.samples, touch.range).filter((s) => measured(s, hands));
    // 측정 표본 없음의 측정 부족 반환
    if (seen.length === 0) return undecided("MEASUREMENT_COVERAGE_LOW");
    // 행위자 손목 근접 표본 비율 계산
    const ratio = seen.filter((s) => closer(s, keys)).length / seen.length;
    // 확인 비율 이상의 행위자에서 대상 방향 확인 반환
    if (ratio >= rule.majority) {
        // 접촉 구간과 근접 비율의 방향 확인 칸 반환
        return confirmed(view, hands, touch.range, ratio, "ACTOR_TO_TARGET");
    }
    // 반대 비율 이하의 방향 불일치 반환
    if (ratio <= 1 - rule.majority) return undecided("DIRECTION_NOT_ACTOR_TO_TARGET", ratio);
    // 두 문턱 사이 반환
    return undecided("BETWEEN_THRESHOLDS", ratio);
}
