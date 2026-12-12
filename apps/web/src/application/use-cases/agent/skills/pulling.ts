// 기술별 문턱 자료형 가져오기
import type { AgentRules } from "@replay/shared-types";
// 사실 칸 기억과 칸 자료형 가져오기
import type { AgentMemory, AgentSlot } from "../memory";
// 결합 시점 자료형 가져오기
import type { AgentView } from "../view";
// 표본 계산과 칸 생성 도구 가져오기
import {
    confirmed,
    coverage,
    decrease,
    longest,
    measured,
    prior,
    refuted,
    streaks,
    side,
    span,
    undecided,
    values,
    windowed
} from "./series";

// 접촉 구간 안 행위자 팔꿈치 각도 최대 감소량의 당기기 판단 반환
export function pulling(
    view: AgentView,
    rule: AgentRules["pulling"],
    memory: AgentMemory
): AgentSlot {
    // 선행 접촉 칸 확인 결과 참조
    const touch = prior(memory);
    // 선행 접촉 반박과 미확인 반환
    if (!touch.ok) return touch.slot;
    // 행위자 팔꿈치 각도 키 참조
    const elbows = side(view.actorSide).actorElbows;
    // 접촉 구간 측정 부족 반환
    if (coverage(view.samples, elbows, touch.range) < rule.minCoverage) {
        // 측정 부족 칸 반환
        return undecided("MEASUREMENT_COVERAGE_LOW");
    }
    // 접촉 구간 안 팔꿈치 측정 최장 연속 구간 참조
    const best = longest(streaks(windowed(view.samples, touch.range), (s) => measured(s, elbows)));
    // 팔꿈치별 최대 감소량 목록 생성
    const drops =
        best === null ? [] : elbows.flatMap((key) => decrease(values(best.samples, key)) ?? []);
    // 팔꿈치 최대 감소량과 감소량 없음의 빈 값 계산
    const delta = drops.length === 0 ? null : Math.max(...drops);
    // 확인 감소량 이상의 확인 반환
    if (best !== null && delta !== null && delta >= rule.confirmDeltaDeg) {
        // 최장 구간과 감소량의 확인 칸 반환
        return confirmed(view, elbows, best, delta);
    }
    // 구간 없음과 최소 길이 미달과 감소량 없음의 측정 부족 반환
    if (best === null || delta === null || span(best) < rule.minMs) {
        // 측정 부족 칸 반환
        return undecided("MEASUREMENT_COVERAGE_LOW");
    }
    // 반박 감소량 이하의 반박 반환
    if (delta <= rule.refuteDeltaDeg) return refuted(view, elbows, delta);
    // 두 문턱 사이 반환
    return undecided("BETWEEN_THRESHOLDS", delta);
}
