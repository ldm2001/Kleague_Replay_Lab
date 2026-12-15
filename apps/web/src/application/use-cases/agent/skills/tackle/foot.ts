// 태클 기술별 문턱 자료형 가져오기
import type { TackleRules } from "@replay/shared-types";
// 사실 칸 자료형 가져오기
import type { AgentSlot } from "../../memory";
// 결합 시점 자료형 가져오기
import type { AgentView } from "../../view";
// 반박과 미확인 칸 생성 도구 가져오기
import { refuted, undecided } from "../series";
// 태클 기억과 측정 키와 비율 계산 도구 가져오기
import { ratio, tackleSide, type TackleMemory } from "./keys";

// 행위자 발목 상승 높이 비율 최댓값의 발 들림 판단 반환
export function tackleFoot(
    view: AgentView,
    rule: TackleRules["tackleFoot"],
    _memory: TackleMemory
): AgentSlot {
    // 행위자 쪽 태클 측정 키 대응 참조
    const keys = tackleSide(view.actorSide);
    // 발목 높이와 행위자 상자 높이 키 목록 생성
    const pair = [keys.actorAnkleHeight, keys.actorHeight];
    // 상자 높이 정규화 발목 상승 비율 표본 목록 생성
    const entries = view.samples.flatMap((sample) => {
        // 정규화 발목 상승 비율 계산
        const value = ratio(sample, keys.actorAnkleHeight, keys.actorHeight);
        // 유한 비율만 표본과 묶어 포함
        return value === null ? [] : [{ sample, value }];
    });
    // 빈 시점과 측정 비율 부족 반환
    if (view.samples.length === 0 || entries.length / view.samples.length < rule.minCoverage) {
        // 측정 부족 칸 반환
        return undecided("MEASUREMENT_COVERAGE_LOW");
    }
    // 시점 최대 발목 상승 비율 계산
    const peak = Math.max(...entries.map((entry) => entry.value));
    // 발 들림 확인 문턱 이상의 확인 반환
    if (peak >= rule.confirmRaisedRatio) {
        // 확인 문턱 이상 표본 목록 생성
        const hit = entries
            .filter((entry) => entry.value >= rule.confirmRaisedRatio)
            .map((entry) => entry.sample);
        // 확인 구간 경계 표본 참조
        const first = hit[0];
        const last = hit.at(-1);
        // 확인 구간 존재 시 확인 칸 반환
        if (first !== undefined && last !== undefined) {
            return {
                state: "CONFIRMED",
                reasons: [],
                startMs: first.frame.timestampMs,
                endMs: last.frame.timestampMs,
                frames: hit.map((sample) => sample.frame.timestampMs),
                measure: peak,
                direction: null
            };
        }
    }
    // 낮은 발 반박 문턱 이하의 반박 반환
    if (peak <= rule.refuteLowRatio) return refuted(view, pair, peak);
    // 두 문턱 사이 반환
    return undecided("BETWEEN_THRESHOLDS", peak);
}
