// 단일 인물 공 관측과 핸드볼 기술 문턱 자료형 가져오기
import type { BallArmObservationV1, HandballRules } from "@replay/shared-types";
// 사실 칸 자료형 가져오기
import type { AgentSlot } from "../../memory";
// 핸드볼 시점과 기억과 표본 계산 도구 가져오기
import {
    closestArmSide,
    confirmed,
    coverage,
    playableArmRatio,
    reading,
    refuted,
    undecided,
    type BallArmView,
    type HandballMemory
} from "./keys";

// 단일 인물 공 관측 표본의 자료 구조 정의
type Sample = BallArmObservationV1;

// 접촉 확인 표본과 정규화 거리 비율의 자료 구조 정의
type ContactHit = Readonly<{
    // 확인된 관측 표본
    sample: Sample;
    // 정규화 판정 팔 거리 비율
    ratio: number;
}>;

// 표본의 유효 판정 팔 거리 비율 존재 여부 확인
function armMeasured(sample: Sample): boolean {
    // 정규화 판정 팔 거리 비율 존재 여부 반환
    return playableArmRatio(sample) !== null;
}

// 단일 표본의 공 방향 굴절 또는 급감속 운동 변화 확인
function ballReaction(sample: Sample, rule: HandballRules["handContact"]): boolean {
    // 공 이동 방향 굴절 각도 참조
    const deflect = reading(sample, "ballDirectionChange");
    // 굴절 각도 확인 문턱 이상의 참 반환
    if (deflect !== null && deflect >= rule.confirmDeflectDeg) return true;
    // 공 속력과 직전 표본 대비 속력 변화량 참조
    const speed = reading(sample, "ballSpeed");
    const delta = reading(sample, "ballSpeedDelta");
    // 양수 속력 기준 감속 비율 확인 문턱 이상의 참 반환
    return speed !== null && speed > 0 && delta !== null && -delta / speed >= rule.confirmDecelRatio;
}

// 해당 프레임과 인접 프레임의 공 운동 변화 여부 확인
function neighborReaction(
    samples: readonly Sample[],
    index: number,
    rule: HandballRules["handContact"]
): boolean {
    // 현재 프레임 공 운동 변화 확인
    if (ballReaction(samples[index]!, rule)) return true;
    // 직전 프레임 공 운동 변화 확인
    if (index > 0 && ballReaction(samples[index - 1]!, rule)) return true;
    // 직후 프레임 공 운동 변화 확인
    return index + 1 < samples.length && ballReaction(samples[index + 1]!, rule);
}

// 3중 착시 방지 규칙 기반의 공과 손팔 접촉 판단 반환
export function handContact(
    view: BallArmView,
    rule: HandballRules["handContact"],
    _memory: HandballMemory
): AgentSlot {
    // 빈 표본 목록의 측정 부족 반환
    if (view.samples.length === 0) return undecided("MEASUREMENT_COVERAGE_LOW");
    // 판정 팔 정규화 거리 측정 비율 계산
    const cov = coverage(view.samples, armMeasured);
    // 3중 검증 통과 표본 목록과 경계 모호 및 굴절 부재 표지 초기화
    const hits: ContactHit[] = [];
    const ratios: number[] = [];
    let shoulderAmbiguous = false;
    let deflectionMissing = false;
    // 표본별 판정 팔 거리와 어깨 경계와 공 운동 변화 검사
    for (let index = 0; index < view.samples.length; index += 1) {
        // 현재 표본 참조
        const sample = view.samples[index]!;
        // 선수 상자 높이와 최근접 팔 거리 쌍 참조
        const height = reading(sample, "actorBoxHeight");
        const side = closestArmSide(sample);
        // 유효하지 않은 높이와 미측정 팔 거리 건너뜀
        if (height === null || height <= 0 || side === null) continue;
        // 정규화 판정 팔 거리 비율 계산
        const distRatio = side.playable / height;
        // 전체 측정 비율 목록 기록
        ratios.push(distRatio);
        // 접촉 거리 문턱 초과 표본 건너뜀
        if (distRatio > rule.confirmArmDist) continue;
        // 어깨 안전 구역이 판정 팔보다 가깝거나 미측정인 경우 확인 차단
        if (side.safe === null || side.safe <= side.playable) {
            // 어깨 경계 모호 표지 설정
            shoulderAmbiguous = true;
            // 다음 표본으로 진행
            continue;
        }
        // 현재 또는 인접 프레임의 공 굴절 또는 감속 확인 분기
        if (neighborReaction(view.samples, index, rule)) {
            // 3중 검증 통과 접촉 표본 기록
            hits.push({ sample, ratio: distRatio });
        } else {
            // 2차원 겹침 착시 의심 공 운동 변화 미관측 표지 설정
            deflectionMissing = true;
        }
    }
    // 3중 검증 통과 표본 존재의 확인 반환
    if (hits.length > 0) {
        // 첫 접촉 표본과 마지막 접촉 표본 참조
        const firstHit = hits[0]!.sample;
        const lastHit = hits[hits.length - 1]!.sample;
        // 통과 표본 최단 정규화 거리 계산
        const minHitRatio = Math.min(...hits.map((item) => item.ratio));
        // 통과 표본 관측 식별자 집합 생성
        const hitIds = new Set(hits.map((item) => item.sample.observationId));
        // 접촉 구간 확인 칸 반환
        return confirmed(
            view,
            (sample) => hitIds.has(sample.observationId),
            { startMs: firstHit.frame.timestampMs, endMs: lastHit.frame.timestampMs },
            minHitRatio
        );
    }
    // 어깨 경계 모호 표지의 미확인 반환
    if (shoulderAmbiguous) {
        // 어깨 경계 모호 미확인 칸 반환
        return undecided(
            "SHOULDER_BOUNDARY_AMBIGUOUS",
            ratios.length === 0 ? null : Math.min(...ratios)
        );
    }
    // 공 굴절 및 감속 미관측 표지의 미확인 반환
    if (deflectionMissing) {
        // 공 운동 변화 미관측 미확인 칸 반환
        return undecided(
            "BALL_DEFLECTION_UNOBSERVED",
            ratios.length === 0 ? null : Math.min(...ratios)
        );
    }
    // 측정 비율 부족 또는 측정 표본 없음의 미확인 반환
    if (cov < rule.minCoverage || ratios.length === 0) {
        // 측정 부족 미확인 칸 반환
        return undecided("MEASUREMENT_COVERAGE_LOW");
    }
    // 전체 측정 표본 최단 정규화 거리 계산
    const minRatio = Math.min(...ratios);
    // 모든 측정 표본 반박 거리 문턱 이상의 반박 반환
    if (minRatio >= rule.refuteArmDist) return refuted(view, armMeasured, minRatio);
    // 두 문턱 사이 미확인 반환
    return undecided("BETWEEN_THRESHOLDS", minRatio);
}
