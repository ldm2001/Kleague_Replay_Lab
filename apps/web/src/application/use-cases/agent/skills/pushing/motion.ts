// 밀기 기술별 문턱과 상호작용 관측 자료형 가져오기
import type { InteractionObservationV1, PushingRules } from "@replay/shared-types";
// 카메라 움직임 미보정 사유 가져오기
import { CAMERA } from "../../controller";
// 사실 칸 자료형 가져오기
import type { AgentSlot } from "../../memory";
// 결합 시점 자료형 가져오기
import type { AgentView } from "../../view";
// 표본 계산과 칸 생성 도구 가져오기
import {
    confirmed,
    coverage,
    median,
    refuted,
    undecided,
    values,
    windowed,
    type Bounds
} from "../series";
// 밀기 기억과 측정 키와 반동 계산 도구 가져오기
import {
    pushPrior,
    pushSide,
    recoil,
    uncompensated,
    type PushingMemory,
    type PushingSideKeys
} from "./keys";

// 관측 표본의 자료 구조 정의
type Sample = InteractionObservationV1;

// 단일 운동 지표 변화량과 미측정 사유의 자료 구조 정의
type Channel =
    | Readonly<{ value: number; reason: null }>
    | Readonly<{ value: null; reason: string }>;

// 기준 구간 대비 접촉 후 구간의 대상 반동 속도 변화량 계산
function recoilChange(
    view: AgentView,
    keys: PushingSideKeys,
    rule: PushingRules["pushMotion"],
    baseSamples: readonly Sample[],
    postSamples: readonly Sample[],
    postRange: Bounds
): Channel {
    // 접촉 후 구간 대상 방사 속도 측정 부족 분기
    if (coverage(view.samples, [keys.targetRadial], postRange) < rule.minCoverage) {
        // 카메라 미보정과 일반 측정 부족 구분 반환
        return {
            value: null,
            reason: uncompensated(postSamples, [keys.targetRadial])
                ? CAMERA
                : "MEASUREMENT_COVERAGE_LOW"
        };
    }
    // 대상 방사 속도와 대상 상자 높이의 공동 측정 부족 반환
    if (
        coverage(view.samples, [keys.targetRadial, keys.targetHeight], postRange) <
        rule.minCoverage
    ) {
        // 측정 부족 반환
        return { value: null, reason: "MEASUREMENT_COVERAGE_LOW" };
    }
    // 기준 구간과 접촉 후 구간의 정규화 반동 속도 목록 생성
    const baseValues = baseSamples.flatMap((sample) => recoil(sample, keys) ?? []);
    const postValues = postSamples.flatMap((sample) => recoil(sample, keys) ?? []);
    // 기준 구간 반동 속도 중앙값 계산
    const baseMed = median(baseValues);
    // 기준 구간 반동 속도 없음 분기
    if (baseMed === null) {
        // 기준 구간 미보정과 일반 측정 부족 구분 반환
        return {
            value: null,
            reason: uncompensated(baseSamples, [keys.targetRadial])
                ? CAMERA
                : "MEASUREMENT_COVERAGE_LOW"
        };
    }
    // 접촉 후 구간 반동 속도 없음의 측정 부족 반환
    if (postValues.length === 0) return { value: null, reason: "MEASUREMENT_COVERAGE_LOW" };
    // 접촉 후 최대 반동과 기준 중앙값 차이 계산
    const delta = Math.max(...postValues) - baseMed;
    // 음의 영 없는 반동 변화량 반환
    return { value: delta === 0 ? 0 : delta, reason: null };
}

// 기준 구간 대비 접촉 후 구간의 대상 몸통 기울기 변화량 계산
function tiltChange(
    view: AgentView,
    keys: PushingSideKeys,
    rule: PushingRules["pushMotion"],
    baseSamples: readonly Sample[],
    postSamples: readonly Sample[],
    postRange: Bounds
): Channel {
    // 접촉 후 구간 몸통 기울기 측정 부족 반환
    if (coverage(view.samples, [keys.targetTilt], postRange) < rule.minCoverage) {
        // 측정 부족 반환
        return { value: null, reason: "MEASUREMENT_COVERAGE_LOW" };
    }
    // 기준 구간 중앙값과 접촉 후 구간 기울기 목록 계산
    const baseMed = median(values(baseSamples, keys.targetTilt));
    const postValues = values(postSamples, keys.targetTilt);
    // 기준 또는 접촉 후 기울기 없음의 측정 부족 반환
    if (baseMed === null || postValues.length === 0) {
        // 측정 부족 반환
        return { value: null, reason: "MEASUREMENT_COVERAGE_LOW" };
    }
    // 접촉 후 최대 기울기와 기준 중앙값 차이 계산
    const delta = Math.max(...postValues) - baseMed;
    // 음의 영 없는 기울기 변화량 반환
    return { value: delta === 0 ? 0 : delta, reason: null };
}

// 접촉 전 기준 대비 접촉 후 구간 반동과 몸통 기울기 변화의 상대 움직임 변화 판단 반환
export function pushMotion(
    view: AgentView,
    rule: PushingRules["pushMotion"],
    memory: PushingMemory
): AgentSlot {
    // 선행 신체 접촉 칸 확인 결과 참조
    const touch = pushPrior(memory);
    // 선행 접촉 반박과 미확인 반환
    if (!touch.ok) return touch.slot;
    // 행위자 쪽 밀기 측정 키 대응 참조
    const keys = pushSide(view.actorSide);
    // 기준 구간과 시점 종료 안 접촉 후 구간 정의
    const baseRange: Bounds = { startMs: view.startMs, endMs: touch.range.startMs };
    const postRange: Bounds = {
        startMs: touch.range.startMs,
        endMs: Math.min(view.endMs, touch.range.endMs + rule.postWindowMs)
    };
    // 기준 구간과 접촉 후 구간 표본 목록 생성
    const baseSamples = windowed(view.samples, baseRange);
    const postSamples = windowed(view.samples, postRange);
    // 대상 반동 속도 변화량과 몸통 기울기 변화량 계산
    const recoilDelta = recoilChange(view, keys, rule, baseSamples, postSamples, postRange);
    const tiltDelta = tiltChange(view, keys, rule, baseSamples, postSamples, postRange);
    // 반동 변화량 확인 문턱 이상의 확인 반환
    if (recoilDelta.value !== null && recoilDelta.value >= rule.confirmRecoil) {
        // 접촉 후 구간과 반동 변화량의 확인 칸 반환
        return confirmed(
            view,
            [keys.targetRadial, keys.targetHeight],
            postRange,
            recoilDelta.value
        );
    }
    // 몸통 기울기 변화량 확인 문턱 이상의 확인 반환
    if (tiltDelta.value !== null && tiltDelta.value >= rule.confirmLeanDeg) {
        // 접촉 후 구간과 기울기 변화량의 확인 칸 반환
        return confirmed(view, [keys.targetTilt], postRange, tiltDelta.value);
    }
    // 반동 지표 누락의 미확인 사유 반환
    if (recoilDelta.value === null) return undecided(recoilDelta.reason);
    // 기울기 지표 누락의 미확인 사유 반환
    if (tiltDelta.value === null) return undecided(tiltDelta.reason);
    // 반동과 기울기 모두 반박 문턱 이하의 반박 반환
    if (recoilDelta.value <= rule.refuteRecoil && tiltDelta.value <= rule.refuteLeanDeg) {
        // 시점 범위와 반동 변화량의 반박 칸 반환
        return refuted(
            view,
            [keys.targetRadial, keys.targetHeight, keys.targetTilt],
            recoilDelta.value
        );
    }
    // 두 문턱 사이 반환
    return undecided("BETWEEN_THRESHOLDS", recoilDelta.value);
}
