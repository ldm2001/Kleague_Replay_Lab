// 밀기 기술별 문턱 자료형 가져오기
import type { PushingRules } from "@replay/shared-types";
// 사실 칸 자료형 가져오기
import type { AgentSlot } from "../../memory";
// 결합 시점 자료형 가져오기
import type { AgentView } from "../../view";
// 표본 계산과 칸 생성 도구 가져오기
import {
    confirmed,
    coverage,
    least,
    longest,
    lowest,
    measured,
    refuted,
    span,
    streaks,
    undecided
} from "../series";
// 밀기 기억과 측정 키 대응 도구 가져오기
import { pushSide, type PushingMemory } from "./keys";

// 행위자 손목과 대상 몸통 최소 거리의 밀기 신체 접촉 판단 반환
export function pushContact(
    view: AgentView,
    rule: PushingRules["pushContact"],
    _memory: PushingMemory
): AgentSlot {
    // 행위자 손목 거리 키 목록 참조
    const keys = pushSide(view.actorSide).actorWrists;
    // 시점 측정 부족 반환
    if (coverage(view.samples, keys, view) < rule.minCoverage) {
        // 측정 부족 칸 반환
        return undecided("MEASUREMENT_COVERAGE_LOW");
    }
    // 접촉 확인 문턱 이하 측정 표본의 최장 연속 구간 참조
    const best = longest(
        streaks(view.samples, (s) => measured(s, keys) && least(s, keys) <= rule.confirmBelow)
    );
    // 최소 길이 이상 접촉 구간의 확인 반환
    if (best !== null && span(best) >= rule.confirmMinMs) {
        // 접촉 구간과 최소 거리의 확인 칸 반환
        return confirmed(view, keys, best, lowest(best.samples, keys));
    }
    // 행위자 손목 측정 표본 목록 생성
    const seen = view.samples.filter((s) => measured(s, keys));
    // 측정 표본 없음의 측정 부족 반환
    if (seen.length === 0) return undecided("MEASUREMENT_COVERAGE_LOW");
    // 측정 표본 최소 거리 계산
    const measure = lowest(seen, keys);
    // 모든 측정 표본 반박 문턱 이상의 반박 반환
    if (measure >= rule.refuteAbove) return refuted(view, keys, measure);
    // 두 문턱 사이 반환
    return undecided("BETWEEN_THRESHOLDS", measure);
}
