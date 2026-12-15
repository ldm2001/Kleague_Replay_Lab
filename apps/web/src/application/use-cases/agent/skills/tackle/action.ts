// 상호작용 관측과 태클 기술별 문턱 자료형 가져오기
import type { InteractionObservationV1, TackleRules } from "@replay/shared-types";
// 사실 칸 자료형 가져오기
import type { AgentSlot } from "../../memory";
// 결합 시점 자료형 가져오기
import type { AgentView } from "../../view";
// 표본 계산과 연속 구간과 칸 생성 도구 가져오기
import {
    coverage,
    decrease,
    longest,
    refuted,
    scaled,
    span,
    streaks,
    undecided,
    values,
    windowed,
    type Run
} from "../series";
// 태클 기억과 측정 키와 간격 도구 가져오기
import {
    anyCoverage,
    frameGap,
    raw,
    tackleSide,
    type TackleMemory,
    type TackleSideKeys
} from "./keys";

// 관측 표본의 자료 구조 정의
type Sample = InteractionObservationV1;

// 검출 상자 간격과 하체 간격 중 측정된 프레임 높이 비율 최솟값 반환
function gapMetric(sample: Sample, keys: TackleSideKeys): number | null {
    // 상자 간격과 하체 간격의 프레임 높이 비율 참조
    const box = scaled(sample, keys.gap);
    const lower = scaled(sample, keys.lowerGap);
    // 두 값 모두 없음의 빈 값 반환
    if (box === null && lower === null) return null;
    // 한쪽만 측정된 값 반환
    if (box === null) return lower;
    if (lower === null) return box;
    // 두 비율 중 최솟값 반환
    return Math.min(box, lower);
}

// 근접 연속 구간 안 행위자 슬라이딩 몸통 기울기 충족 여부 확인
function sliding(
    run: Run,
    keys: TackleSideKeys,
    rule: TackleRules["tackleAction"]
): boolean {
    // 구간 안 표본 중 슬라이딩 문턱 이상 몸통 기울기 존재 여부 반환
    return run.samples.some((sample) => {
        // 행위자 몸통 기울기 각도 참조
        const tilt = raw(sample, keys.actorTilt);
        // 슬라이딩 기울기 문턱 충족 여부 반환
        return tilt !== null && tilt >= rule.slideMinDeg;
    });
}

// 근접 연속 구간 진입과 구간 안 하체 접근 여부 확인
function limbApproach(
    view: AgentView,
    run: Run,
    keys: TackleSideKeys,
    rule: TackleRules["tackleAction"]
): boolean {
    // 구간 안 하체 간격 비율 목록 생성
    const runLower = values(run.samples, keys.lowerGap);
    // 구간 안 근접 문턱 미만 하체 간격 부재의 거짓 반환
    if (!runLower.some((value) => value < rule.nearBelow)) return false;
    // 시점 시작부터 구간 종료까지 하체 간격 비율 목록 생성
    const priorLower = values(
        windowed(view.samples, { startMs: view.startMs, endMs: run.endMs }),
        keys.lowerGap
    );
    // 하체 간격 최대 감소량 계산
    const drop = decrease(priorLower);
    // 양수 접근 감소 존재 여부 반환
    return drop !== null && drop > 0;
}

// 프레임 간격과 근접 구간과 슬라이딩 또는 하체 접근의 태클 동작 관측 판단 반환
export function tackleAction(
    view: AgentView,
    rule: TackleRules["tackleAction"],
    _memory: TackleMemory
): AgentSlot {
    // 빈 표본 목록의 측정 부족 반환
    if (view.samples.length === 0) return undecided("MEASUREMENT_COVERAGE_LOW");
    // 연속 표본 프레임 시각 간격 중앙값 계산
    const step = frameGap(view.samples);
    // 프레임 간격 부족 또는 상한 초과의 프레임률 부족 반환
    if (step === null || step > rule.maxFrameGapMs) {
        // 프레임률 부족 칸 반환
        return undecided("FRAME_RATE_INSUFFICIENT", step);
    }
    // 행위자 쪽 태클 측정 키 대응 참조
    const keys = tackleSide(view.actorSide);
    // 상자 간격과 하체 간격 키 목록 생성
    const nearKeys = [keys.gap, keys.lowerGap];
    // 근접 측정 비율 부족 반환
    if (anyCoverage(view.samples, nearKeys, view) < rule.minCoverage) {
        // 측정 부족 칸 반환
        return undecided("MEASUREMENT_COVERAGE_LOW");
    }
    // 근접 문턱 미만 측정 표본의 연속 구간 목록 생성
    const runs = streaks(view.samples, (sample) => {
        // 표본 근접 거리 비율 참조
        const metric = gapMetric(sample, keys);
        // 근접 문턱 미만 여부 반환
        return metric !== null && metric < rule.nearBelow;
    });
    // 최소 길이와 슬라이딩 또는 하체 접근을 충족한 최장 구간 참조
    const best = longest(
        runs.filter(
            (run) =>
                span(run) >= rule.minMs &&
                (sliding(run, keys, rule) || limbApproach(view, run, keys, rule))
        )
    );
    // 조건 충족 근접 구간의 확인 반환
    if (best !== null) {
        // 구간 안 근접 비율 최솟값 계산
        const measure = Math.min(...best.samples.flatMap((sample) => gapMetric(sample, keys) ?? []));
        // 태클 동작 확인 칸 반환
        return {
            state: "CONFIRMED",
            reasons: [],
            startMs: best.startMs,
            endMs: best.endMs,
            frames: best.samples.map((sample) => sample.frame.timestampMs),
            measure,
            direction: null
        };
    }
    // 상자 간격 측정 비율 충족의 원거리 반박 확인
    if (coverage(view.samples, [keys.gap], view) >= rule.minCoverage) {
        // 상자 간격 프레임 높이 비율 목록 생성
        const boxes = values(view.samples, keys.gap);
        // 측정 상자 간격 전체 원거리 문턱 초과의 반박 반환
        if (boxes.length > 0) {
            // 최소 상자 간격 비율 계산
            const minBox = Math.min(...boxes);
            // 원거리 문턱 초과 반박 칸 반환
            if (minBox > rule.farAbove) return refuted(view, [keys.gap], minBox);
        }
    }
    // 측정된 근접 거리 비율 목록 생성
    const seen = view.samples.flatMap((sample) => gapMetric(sample, keys) ?? []);
    // 측정 표본 없음의 측정 부족 반환
    if (seen.length === 0) return undecided("MEASUREMENT_COVERAGE_LOW");
    // 두 문턱 사이 반환
    return undecided("BETWEEN_THRESHOLDS", Math.min(...seen));
}
