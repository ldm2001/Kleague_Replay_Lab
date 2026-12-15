// 상호작용 관측과 태클 기술별 문턱 자료형 가져오기
import type { InteractionObservationV1, TackleRules } from "@replay/shared-types";
// 사실 칸 자료형 가져오기
import type { AgentSlot } from "../../memory";
// 결합 시점 자료형 가져오기
import type { AgentView } from "../../view";
// 확인과 반박과 미확인 칸 생성 도구 가져오기
import { confirmed, refuted, undecided } from "../series";
// 태클 기억과 측정 키와 비율과 원값 도구 가져오기
import {
    ratio,
    raw,
    tackleSide,
    type TackleMemory,
    type TackleSideKeys
} from "./keys";

// 관측 표본의 자료 구조 정의
type Sample = InteractionObservationV1;

// 지정 프레임에서 공 방향 꺾임 또는 공 속력 급변 관측 여부 확인
function kinematics(
    samples: readonly Sample[],
    index: number,
    keys: TackleSideKeys,
    rule: TackleRules["tackleBall"]
): boolean {
    // 범위 밖 표본 인덱스의 거짓 반환
    if (index < 0 || index >= samples.length) return false;
    // 현재 표본 참조
    const curr = samples[index];
    // 표본 없음의 거짓 반환
    if (curr === undefined) return false;
    // 공 이동 방향 꺾임 각도 참조
    const turn = raw(curr, keys.ballTurn);
    // 방향 꺾임 문턱 이상의 참 반환
    if (turn !== null && turn >= rule.confirmDeflectDeg) return true;
    // 직전 프레임 없는 첫 표본의 거짓 반환
    if (index < 1) return false;
    // 직전 표본 참조
    const prev = samples[index - 1];
    // 직전 표본 없음의 거짓 반환
    if (prev === undefined) return false;
    // 직전과 현재 공 속력 참조
    const before = raw(prev, keys.ballSpeed);
    const now = raw(curr, keys.ballSpeed);
    // 양수 직전 속력 대비 공 속력 변화율 충족 여부 반환
    return (
        before !== null &&
        now !== null &&
        before > 0 &&
        Math.abs(now - before) / before >= rule.confirmSpeedRatio
    );
}

// 발과 공 근접 및 동일 또는 다음 프레임 공 운동 변화 동시 확인의 공 접촉 판단 반환
export function tackleBall(
    view: AgentView,
    rule: TackleRules["tackleBall"],
    _memory: TackleMemory
): AgentSlot {
    // 행위자 쪽 태클 측정 키 대응 참조
    const keys = tackleSide(view.actorSide);
    // 발과 공 거리와 행위자 상자 높이 키 목록 생성
    const distKeys = [keys.actorFootBall, keys.actorHeight];
    // 시점 표본 목록 참조
    const samples = view.samples;
    // 프레임별 상자 높이 정규화 발과 공 거리 목록 생성
    const dists = samples.map((sample) => ratio(sample, keys.actorFootBall, keys.actorHeight));
    // 측정 완료 정규화 거리 목록 생성
    const valid = dists.flatMap((value) => (value === null ? [] : [value]));
    // 빈 시점과 거리 측정 비율 부족 반환
    if (samples.length === 0 || valid.length / samples.length < rule.minCoverage) {
        // 측정 부족 칸 반환
        return undecided("MEASUREMENT_COVERAGE_LOW");
    }
    // 2차원 겹침 착시 판별용 근접 관측 여부 보관
    let closeSeen = false;
    // 이른 프레임부터 발과 공 근접과 공 운동 변화 동시 확인 탐색
    for (let i = 0; i < samples.length; i += 1) {
        // 현재 프레임 정규화 거리 참조
        const dist = dists[i] ?? null;
        // 근접 문턱 초과와 미측정 프레임 건너뜀
        if (dist === null || dist > rule.confirmBallDist) continue;
        // 근접 관측 표시
        closeSeen = true;
        // 현재 또는 다음 프레임의 공 방향 꺾임 또는 속력 급변 확인
        if (kinematics(samples, i, keys, rule) || kinematics(samples, i + 1, keys, rule)) {
            // 최초 확인 프레임 시각 참조
            const t = samples[i]!.frame.timestampMs;
            // 최초 공 접촉 시각의 확인 칸 반환
            return confirmed(view, distKeys, { startMs: t, endMs: t }, dist);
        }
    }
    // 시점 최소 발과 공 정규화 거리 계산
    const minDist = Math.min(...valid);
    // 공 운동 변화 없는 근접 겹침의 굴절 미관측 보류 반환
    if (closeSeen) return undecided("BALL_DEFLECTION_UNOBSERVED", minDist);
    // 모든 측정 프레임 원거리 반박 문턱 이상의 반박 반환
    if (minDist >= rule.refuteBallDist) return refuted(view, distKeys, minDist);
    // 두 문턱 사이 반환
    return undecided("BETWEEN_THRESHOLDS", minDist);
}
