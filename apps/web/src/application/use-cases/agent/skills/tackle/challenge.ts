// 태클 기술별 문턱 자료형 가져오기
import type { TackleRules } from "@replay/shared-types";
// 카메라 움직임 미보정 사유 가져오기
import { CAMERA } from "../../controller";
// 사실 칸 자료형 가져오기
import type { AgentSlot } from "../../memory";
// 결합 시점 자료형 가져오기
import type { AgentView } from "../../view";
// 표본 계산과 칸 생성 도구 가져오기
import { coverage, refuted, scaled, undecided, values } from "../series";
// 태클 기억과 측정 키와 정규화와 미보정 도구 가져오기
import { ratio, tackleSide, uncompensated, type TackleMemory } from "./keys";

// 공 근접 거리와 공 방향 접근 속도의 공 경합 판단 반환
export function tackleChallenge(
    view: AgentView,
    rule: TackleRules["tackleChallenge"],
    _memory: TackleMemory
): AgentSlot {
    // 행위자 쪽 태클 측정 키 대응 참조
    const keys = tackleSide(view.actorSide);
    // 발목과 공 거리의 측정 비율 충족 여부 확인
    const distOk = coverage(view.samples, [keys.actorFootBall], view) >= rule.minCoverage;
    // 발목과 공 거리의 프레임 높이 비율 목록 생성
    const distList = values(view.samples, keys.actorFootBall);
    // 최소 공 거리 비율 계산
    const minDist = distList.length === 0 ? null : Math.min(...distList);
    // 상자 높이 정규화 공 접근 속도 표본 목록 생성
    const speedEntries = view.samples.flatMap((sample) => {
        // 정규화 공 방향 접근 속도 계산
        const value = ratio(sample, keys.actorBallApproach, keys.actorHeight);
        // 유한 속도만 표본과 묶어 포함
        return value === null ? [] : [{ sample, value }];
    });
    // 공 접근 속도의 측정 비율 충족 여부 확인
    const speedOk =
        view.samples.length > 0 && speedEntries.length / view.samples.length >= rule.minCoverage;
    // 최대 공 접근 속도 계산
    const maxSpeed =
        speedEntries.length === 0 ? null : Math.max(...speedEntries.map((entry) => entry.value));
    // 공 근접과 접근 속도 동시 충족 표본 목록 생성
    const hit = view.samples.flatMap((sample) => {
        // 발목과 공 거리 비율과 정규화 접근 속도 참조
        const dist = scaled(sample, keys.actorFootBall);
        const speed = ratio(sample, keys.actorBallApproach, keys.actorHeight);
        // 두 확인 조건 동시 충족 표본 포함
        return dist !== null &&
            speed !== null &&
            dist <= rule.ballNearRatio &&
            speed >= rule.confirmApproach
            ? [{ sample, value: speed }]
            : [];
    });
    // 두 지표 측정 충족과 동시 확인 표본 존재의 확인 반환
    if (distOk && speedOk && hit.length > 0) {
        // 확인 구간 경계 표본과 최대 접근 속도 참조
        const first = hit[0];
        const last = hit.at(-1);
        const peak = Math.max(...hit.map((entry) => entry.value));
        // 공 경합 확인 칸 반환
        if (first !== undefined && last !== undefined) {
            return {
                state: "CONFIRMED",
                reasons: [],
                startMs: first.sample.frame.timestampMs,
                endMs: last.sample.frame.timestampMs,
                frames: hit.map((entry) => entry.sample.frame.timestampMs),
                measure: peak,
                direction: null
            };
        }
    }
    // 충분한 거리 측정에서 공이 내내 원거리인 경우의 반박 반환
    if (distOk && minDist !== null && minDist >= rule.ballFarRatio) {
        // 원거리 공 반박 칸 반환
        return refuted(view, [keys.actorFootBall], minDist);
    }
    // 충분한 속도 측정에서 공 방향 접근이 반박 문턱 이하인 경우의 반박 반환
    if (speedOk && maxSpeed !== null && maxSpeed <= rule.refuteApproach) {
        // 미접근 반박 칸 반환
        return refuted(view, [keys.actorBallApproach, keys.actorHeight], maxSpeed);
    }
    // 발목과 공 거리 측정 부족 반환
    if (!distOk) return undecided("MEASUREMENT_COVERAGE_LOW");
    // 공 접근 속도 측정 부족의 카메라 미보정 구분 반환
    if (!speedOk) {
        return undecided(
            uncompensated(view.samples, [keys.actorBallApproach])
                ? CAMERA
                : "MEASUREMENT_COVERAGE_LOW"
        );
    }
    // 두 문턱 사이 반환
    return undecided("BETWEEN_THRESHOLDS", minDist);
}
