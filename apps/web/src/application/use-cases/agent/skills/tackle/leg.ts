// 상호작용 관측과 태클 기술별 문턱 자료형 가져오기
import type { InteractionObservationV1, TackleRules } from "@replay/shared-types";
// 사실 칸 자료형 가져오기
import type { AgentSlot } from "../../memory";
// 결합 시점 자료형 가져오기
import type { AgentView } from "../../view";
// 표본 측정 비율과 칸 생성 도구 가져오기
import { coverage, refuted, undecided } from "../series";
// 태클 기억과 측정 키와 원값 도구 가져오기
import { anyCoverage, raw, tackleSide, type TackleMemory } from "./keys";

// 관측 표본의 자료 구조 정의
type Sample = InteractionObservationV1;

// 표본 하나에서 측정된 행위자 무릎 각도 목록 반환
function kneeValues(sample: Sample, knees: readonly string[]): readonly number[] {
    // 측정 불가 무릎을 뺀 각도 목록 반환
    return knees.flatMap((key) => raw(sample, key) ?? []);
}

// 행위자 무릎 최대 각도의 태클 다리 신전 판단 반환
export function tackleLeg(
    view: AgentView,
    rule: TackleRules["tackleLeg"],
    _memory: TackleMemory
): AgentSlot {
    // 행위자 좌우 무릎 각도 키 목록 참조
    const knees = tackleSide(view.actorSide).actorKnees;
    // 무릎 하나 이상 측정 비율 부족 반환
    if (anyCoverage(view.samples, knees, view) < rule.minCoverage) {
        // 측정 부족 칸 반환
        return undecided("MEASUREMENT_COVERAGE_LOW");
    }
    // 시점 전체 측정 무릎 각도 목록 생성
    const angles = view.samples.flatMap((sample) => kneeValues(sample, knees));
    // 측정 무릎 각도 없음의 측정 부족 반환
    if (angles.length === 0) return undecided("MEASUREMENT_COVERAGE_LOW");
    // 시점 최대 무릎 각도 계산
    const peak = Math.max(...angles);
    // 직선 신전 확인 문턱 이상의 확인 반환
    if (peak >= rule.confirmStraightDeg) {
        // 확인 문턱 이상 표본 목록 생성
        const hit = view.samples.filter((sample) =>
            kneeValues(sample, knees).some((angle) => angle >= rule.confirmStraightDeg)
        );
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
    // 반박과 중립 판단 전 양쪽 무릎 측정 비율 확인
    if (coverage(view.samples, knees, view) < rule.minCoverage) {
        // 가려진 반대 다리 가능성의 측정 부족 반환
        return undecided("MEASUREMENT_COVERAGE_LOW");
    }
    // 굽힘 반박 문턱 이하의 반박 반환
    if (peak <= rule.refuteBentDeg) return refuted(view, knees, peak);
    // 두 문턱 사이 반환
    return undecided("BETWEEN_THRESHOLDS", peak);
}
