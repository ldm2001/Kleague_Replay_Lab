// 상호작용 관측과 태클 기술별 문턱 자료형 가져오기
import type { InteractionObservationV1, TackleRules } from "@replay/shared-types";
// 카메라 움직임 미보정 사유 가져오기
import { CAMERA } from "../../controller";
// 사실 칸 자료형 가져오기
import type { AgentSlot } from "../../memory";
// 결합 시점 자료형 가져오기
import type { AgentView } from "../../view";
// 확인과 중앙값과 반박과 미확인 칸과 범위 표본 도구 가져오기
import { confirmed, median, refuted, undecided, windowed } from "../series";
// 태클 기억과 측정 키와 정규화와 미보정 도구 가져오기
import {
    pairRatio,
    raw,
    tackleSide,
    uncompensated,
    type TackleMemory,
    type TackleSideKeys
} from "./keys";

// 관측 표본의 자료 구조 정의
type Sample = InteractionObservationV1;

// 접촉 후 반응 관측 상태의 자료 구조 정의
type Reaction = "HIT" | "MISS" | "NONE";

// 접촉 전 기준 대비 접촉 후 구간 대상 카메라 보정 속도 감소율 반응 확인
function speedDrop(
    samples: readonly Sample[],
    index: number,
    keys: TackleSideKeys,
    rule: TackleRules["tackleContact"]
): Reaction {
    // 접촉 후보 표본과 시각 참조
    const pivot = samples[index];
    if (pivot === undefined) return "NONE";
    const t = pivot.frame.timestampMs;
    // 접촉 직전 표본의 대상 보정 속도 목록 생성
    const before = samples
        .slice(0, index)
        .flatMap((sample) => raw(sample, keys.targetCompSpeed) ?? []);
    // 접촉 직전 중앙값과 첫 표본 후보의 현재 속도 기준 선택
    const base = before.length > 0 ? median(before) : raw(pivot, keys.targetCompSpeed);
    // 접촉 후 구간 대상 보정 속도 목록 생성
    const post = windowed(samples, { startMs: t, endMs: t + rule.postWindowMs }).flatMap(
        (sample) => raw(sample, keys.targetCompSpeed) ?? []
    );
    // 유효 기준 속도 또는 접촉 후 속도 없음의 미관측 반환
    if (base === null || base <= 0 || post.length === 0) return "NONE";
    // 기준 대비 최대 속도 감소율 계산
    const drop = 1 - Math.min(...post) / base;
    // 속도 감소 문턱 충족 여부 반환
    return drop >= rule.confirmSpeedDrop ? "HIT" : "MISS";
}

// 접촉 전 기준 대비 접촉 후 구간 대상 몸통 기울기 증가 반응 확인
function tiltFall(
    samples: readonly Sample[],
    index: number,
    keys: TackleSideKeys,
    rule: TackleRules["tackleContact"]
): Reaction {
    // 접촉 후보 표본과 시각 참조
    const pivot = samples[index];
    if (pivot === undefined) return "NONE";
    const t = pivot.frame.timestampMs;
    // 접촉 직전 표본의 대상 몸통 기울기 목록 생성
    const before = samples
        .slice(0, index)
        .flatMap((sample) => raw(sample, keys.targetTilt) ?? []);
    // 접촉 직전 중앙값과 첫 표본 후보의 현재 기울기 기준 선택
    const base = before.length > 0 ? median(before) : raw(pivot, keys.targetTilt);
    // 접촉 후 구간 대상 몸통 기울기 목록 생성
    const post = windowed(samples, { startMs: t, endMs: t + rule.postWindowMs }).flatMap(
        (sample) => raw(sample, keys.targetTilt) ?? []
    );
    // 기준 기울기 또는 접촉 후 기울기 없음의 미관측 반환
    if (base === null || post.length === 0) return "NONE";
    // 접촉 후 최대 기울기 증가량 계산
    const gain = Math.max(...post) - base;
    // 넘어짐 기울기 문턱 충족 여부 반환
    return gain >= rule.confirmFallDeg ? "HIT" : "MISS";
}

// 하체 근접과 접촉 후 대상 속도 감소 또는 기울기 증가 동시 확인의 상대 접촉 판단 반환
export function tackleContact(
    view: AgentView,
    rule: TackleRules["tackleContact"],
    _memory: TackleMemory
): AgentSlot {
    // 행위자 쪽 태클 측정 키 대응 참조
    const keys = tackleSide(view.actorSide);
    // 하체 간격과 두 참여자 상자 높이 키 목록 생성
    const distKeys = [keys.lowerGap, keys.actorHeight, keys.targetHeight];
    // 시점 표본 목록 참조
    const samples = view.samples;
    // 프레임별 두 상자 최대 높이 정규화 하체 간격 목록 생성
    const dists = samples.map((sample) =>
        pairRatio(sample, keys.lowerGap, keys.actorHeight, keys.targetHeight)
    );
    // 측정 완료 정규화 하체 간격 목록 생성
    const valid = dists.flatMap((value) => (value === null ? [] : [value]));
    // 빈 시점과 하체 거리 측정 비율 부족 반환
    if (samples.length === 0 || valid.length / samples.length < rule.minCoverage) {
        // 측정 부족 칸 반환
        return undecided("MEASUREMENT_COVERAGE_LOW");
    }
    // 하체 근접 관측 여부와 반응 측정 관측 여부 보관
    let closeSeen = false;
    let observed = false;
    // 이른 프레임부터 하체 근접과 접촉 후 대상 반응 동시 확인 탐색
    for (let i = 0; i < samples.length; i += 1) {
        // 현재 프레임 정규화 하체 간격 참조
        const dist = dists[i] ?? null;
        // 근접 문턱 초과와 미측정 프레임 건너뜀
        if (dist === null || dist > rule.confirmLegDist) continue;
        // 하체 근접 관측 표시
        closeSeen = true;
        // 접촉 후 구간 속도 감소와 넘어짐 기울기 반응 검사
        const speed = speedDrop(samples, i, keys, rule);
        const fall = tiltFall(samples, i, keys, rule);
        // 두 반응 중 하나 충족 시 최초 접촉 시각 확인 칸 반환
        if (speed === "HIT" || fall === "HIT") {
            // 최초 확인 프레임 시각 참조
            const t = samples[i]!.frame.timestampMs;
            // 최초 상대 접촉 시각의 확인 칸 반환
            return confirmed(view, distKeys, { startMs: t, endMs: t }, dist);
        }
        // 반응 지표 하나 이상 측정됨 기록
        if (speed === "MISS" || fall === "MISS") observed = true;
    }
    // 시점 최소 정규화 하체 간격 계산
    const minDist = Math.min(...valid);
    // 근접 후 반응 미충족과 반응 지표 누락 구분 반환
    if (closeSeen) {
        // 반응 지표 모두 누락의 카메라 미보정 또는 측정 부족 반환
        if (!observed) {
            return undecided(
                uncompensated(samples, [keys.targetCompSpeed])
                    ? CAMERA
                    : "MEASUREMENT_COVERAGE_LOW"
            );
        }
        // 반응 미충족 근접의 두 문턱 사이 반환
        return undecided("BETWEEN_THRESHOLDS", minDist);
    }
    // 모든 측정 프레임 반박 문턱 이상의 반박 반환
    if (minDist >= rule.refuteLegDist) return refuted(view, distKeys, minDist);
    // 두 문턱 사이 반환
    return undecided("BETWEEN_THRESHOLDS", minDist);
}
