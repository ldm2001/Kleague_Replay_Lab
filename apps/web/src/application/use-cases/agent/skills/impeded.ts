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
    median,
    prior,
    refuted,
    side,
    undecided,
    values,
    windowed
} from "./series";

// 접촉 전 기준 대비 접촉 구간 대상 속도 감소율의 이동 방해 판단 반환
export function impeded(
    view: AgentView,
    rule: AgentRules["impeded"],
    memory: AgentMemory
): AgentSlot {
    // 선행 접촉 칸 확인 결과 참조
    const touch = prior(memory);
    // 선행 접촉 반박과 미확인 반환
    if (!touch.ok) return touch.slot;
    // 대상 속도 키 참조
    const key = side(view.actorSide).targetSpeed;
    // 대상 속도 키 목록 생성
    const speed = [key];
    // 접촉 구간 측정 부족 반환
    if (coverage(view.samples, speed, touch.range) < rule.minCoverage) {
        // 측정 부족 칸 반환
        return undecided("MEASUREMENT_COVERAGE_LOW");
    }
    // 접촉 전 표본 목록 생성
    const before = view.samples.filter((s) => s.frame.timestampMs < touch.range.startMs);
    // 접촉 전 대상 속도 중앙값 계산
    const baseline = median(values(before, key));
    // 접촉 전 측정 없음의 측정 부족 반환
    if (baseline === null) return undecided("MEASUREMENT_COVERAGE_LOW");
    // 느린 기준 속도 반환
    if (baseline < rule.minBaseline) return undecided("BASELINE_TOO_SLOW");
    // 접촉 구간 대상 속도 중앙값 계산
    const during = median(values(windowed(view.samples, touch.range), key));
    // 접촉 구간 측정 없음의 측정 부족 반환
    if (during === null) return undecided("MEASUREMENT_COVERAGE_LOW");
    // 기준 대비 감소율 계산
    const drop = 1 - during / baseline;
    // 확인 감소율 이상의 확인 반환
    if (drop >= rule.confirmDrop) return confirmed(view, speed, touch.range, drop);
    // 반박 감소율 이하의 반박 반환
    if (drop <= rule.refuteDrop) return refuted(view, speed, drop);
    // 두 문턱 사이 반환
    return undecided("BETWEEN_THRESHOLDS", drop);
}
