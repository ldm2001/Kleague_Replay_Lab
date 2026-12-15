// 밀기 기술별 문턱 자료형 가져오기
import type { PushingRules } from "@replay/shared-types";
// 카메라 움직임 미보정 사유 가져오기
import { CAMERA } from "../../controller";
// 사실 칸 자료형 가져오기
import type { AgentSlot } from "../../memory";
// 결합 시점 자료형 가져오기
import type { AgentView } from "../../view";
// 표본 계산과 칸 생성 도구 가져오기
import { confirmed, coverage, refuted, undecided, values, windowed } from "../series";
// 밀기 기억과 측정 키와 신전 계산 도구 가져오기
import {
    increase,
    pushPrior,
    pushSide,
    ratio,
    uncompensated,
    type PushingMemory
} from "./keys";

// 접촉 구간 안 행위자 팔꿈치 신전과 손목 대상 방향 속도의 밀기 신전 판단 반환
export function pushExtension(
    view: AgentView,
    rule: PushingRules["pushExtension"],
    memory: PushingMemory
): AgentSlot {
    // 선행 신체 접촉 칸 확인 결과 참조
    const touch = pushPrior(memory);
    // 선행 접촉 반박과 미확인 반환
    if (!touch.ok) return touch.slot;
    // 행위자 쪽 밀기 측정 키 대응 참조
    const keys = pushSide(view.actorSide);
    // 접촉 구간 안 표본 목록 생성
    const inside = windowed(view.samples, touch.range);
    // 행위자 손목 방사 속도 측정 비율 부족 분기
    if (coverage(view.samples, keys.actorWristRadial, touch.range) < rule.minCoverage) {
        // 카메라 미보정과 일반 측정 부족 구분 반환
        return undecided(
            uncompensated(inside, keys.actorWristRadial) ? CAMERA : "MEASUREMENT_COVERAGE_LOW"
        );
    }
    // 손목 방사 속도와 행위자 상자 높이의 공동 측정 부족 반환
    if (
        coverage(view.samples, [...keys.actorWristRadial, keys.actorHeight], touch.range) <
        rule.minCoverage
    ) {
        // 측정 부족 칸 반환
        return undecided("MEASUREMENT_COVERAGE_LOW");
    }
    // 행위자 팔꿈치 각도 측정 부족 반환
    if (coverage(view.samples, keys.actorElbows, touch.range) < rule.minCoverage) {
        // 측정 부족 칸 반환
        return undecided("MEASUREMENT_COVERAGE_LOW");
    }
    // 팔꿈치별 최대 증가량 목록 생성
    const gains = keys.actorElbows.flatMap((key) => increase(values(inside, key)) ?? []);
    // 상자 높이로 정규화한 손목 방사 속도 목록 생성
    const speeds = inside.flatMap((sample) =>
        keys.actorWristRadial.flatMap((key) => ratio(sample, key, keys.actorHeight) ?? [])
    );
    // 신전 각도 증가량과 손목 방사 속도 최댓값 계산
    const extend = gains.length === 0 ? null : Math.max(...gains);
    const speed = speeds.length === 0 ? null : Math.max(...speeds);
    // 증가량 또는 속도 없음의 측정 부족 반환
    if (extend === null || speed === null) return undecided("MEASUREMENT_COVERAGE_LOW");
    // 판단에 사용한 측정 키 목록 생성
    const used = [...keys.actorElbows, ...keys.actorWristRadial, keys.actorHeight];
    // 팔꿈치 신전과 손목 대상 방향 속도 동시 충족의 확인 반환
    if (extend >= rule.confirmExtendDeg && speed >= rule.confirmWristSpeed) {
        // 접촉 구간과 신전 각도와 행위자에서 대상 방향 표지의 확인 칸 반환
        return confirmed(view, used, touch.range, extend, "ACTOR_TO_TARGET");
    }
    // 두 지표 모두 반박 문턱 이하의 반박 반환
    if (extend <= rule.refuteExtendDeg && speed <= rule.refuteWristSpeed) {
        // 시점 범위와 신전 각도의 반박 칸 반환
        return refuted(view, used, extend);
    }
    // 두 문턱 사이 반환
    return undecided("BETWEEN_THRESHOLDS", extend);
}
