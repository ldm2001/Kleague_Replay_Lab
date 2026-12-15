// 단일 인물 공 관측과 핸드볼 기술 문턱 자료형 가져오기
import type { BallArmObservationV1, HandballRules } from "@replay/shared-types";
// 사실 칸 자료형 가져오기
import type { AgentSlot } from "../../memory";
// 핸드볼 시점과 기억과 표본 계산 도구 가져오기
import {
    confirmed,
    coverage,
    frameGapMedian,
    playableArmRatio,
    refuted,
    undecided,
    type BallArmView,
    type HandballMemory
} from "./keys";

// 단일 인물 공 관측 표본의 자료 구조 정의
type Sample = BallArmObservationV1;

// 표본의 유효 판정 팔 거리 비율 존재 여부 확인
function armMeasured(sample: Sample): boolean {
    // 정규화 판정 팔 거리 비율 존재 여부 반환
    return playableArmRatio(sample) !== null;
}

// 프레임 간격과 판정 팔 근접 비율의 핸드볼 동작 관측 판단 반환
export function handAction(
    view: BallArmView,
    rule: HandballRules["handAction"],
    _memory: HandballMemory
): AgentSlot {
    // 빈 표본 목록의 측정 부족 반환
    if (view.samples.length === 0) return undecided("MEASUREMENT_COVERAGE_LOW");
    // 인접 프레임 간격 중앙값 계산
    const gap = frameGapMedian(view.samples);
    // 최대 허용 프레임 간격 초과의 프레임률 부족 반환
    if (gap !== null && gap > rule.maxFrameGapMs) {
        // 프레임률 부족 미확인 칸 반환
        return undecided("FRAME_RATE_INSUFFICIENT", gap);
    }
    // 판정 팔 정규화 거리 측정 비율 부족 반환
    if (coverage(view.samples, armMeasured) < rule.minCoverage) {
        // 측정 부족 미확인 칸 반환
        return undecided("MEASUREMENT_COVERAGE_LOW");
    }
    // 유효 정규화 거리 비율 표본 목록 생성
    const pairs = view.samples.flatMap((sample) => {
        // 표본 정규화 거리 비율 참조
        const ratio = playableArmRatio(sample);
        // 유효 비율만 목록 유지
        return ratio === null ? [] : [{ sample, ratio }];
    });
    // 유효 표본 없음의 측정 부족 반환
    if (pairs.length === 0) return undecided("MEASUREMENT_COVERAGE_LOW");
    // 전체 표본 최단 정규화 거리 계산
    const minRatio = Math.min(...pairs.map((item) => item.ratio));
    // 근접 문턱 이하 표본 목록 생성
    const near = pairs.filter((item) => item.ratio <= rule.nearBelow);
    // 근접 표본 존재의 확인 반환
    if (near.length > 0) {
        // 첫 근접 표본과 마지막 근접 표본 참조
        const first = near[0]!.sample;
        const last = near[near.length - 1]!.sample;
        // 근접 구간 확인 칸 반환
        return confirmed(
            view,
            (sample) => {
                // 표본 정규화 거리 비율 참조
                const ratio = playableArmRatio(sample);
                // 근접 문턱 이하 충족 여부 반환
                return ratio !== null && ratio <= rule.nearBelow;
            },
            { startMs: first.frame.timestampMs, endMs: last.frame.timestampMs },
            minRatio
        );
    }
    // 모든 측정 표본 원거리 문턱 이상의 반박 반환
    if (minRatio >= rule.farAbove) return refuted(view, armMeasured, minRatio);
    // 두 문턱 사이 미확인 반환
    return undecided("BETWEEN_THRESHOLDS", minRatio);
}
