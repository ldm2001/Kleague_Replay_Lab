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
    longest,
    prior,
    refuted,
    streaks,
    side,
    span,
    undecided,
    windowed,
    wrists
} from "./series";

// 접촉 구간 안 행위자 손목 근접 최장 구간 길이의 잡기 유지 판단 반환
export function grip(
    view: AgentView,
    rule: AgentRules["grip"],
    memory: AgentMemory
): AgentSlot {
    // 선행 접촉 칸 확인 결과 참조
    const touch = prior(memory);
    // 선행 접촉 반박과 미확인 반환
    if (!touch.ok) return touch.slot;
    // 행위자 쪽 측정 키 대응 참조
    const keys = side(view.actorSide);
    // 접촉 구간 안 행위자 손목 근접 최장 연속 구간 참조
    const best = longest(streaks(windowed(view.samples, touch.range), (s) => closer(s, keys)));
    // 최장 구간 길이와 구간 없음의 0 계산
    const length = best === null ? 0 : span(best);
    // 확인 길이 이상의 확인 반환
    if (best !== null && length >= rule.confirmMinMs) {
        // 최장 구간과 길이의 확인 칸 반환
        return confirmed(view, wrists(keys), best, length);
    }
    // 반박 길이 이하의 반박 반환
    if (length <= rule.refuteMaxMs) return refuted(view, wrists(keys), length);
    // 두 문턱 사이 반환
    return undecided("BETWEEN_THRESHOLDS", length);
}
