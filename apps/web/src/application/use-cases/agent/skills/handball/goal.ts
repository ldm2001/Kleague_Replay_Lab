// 단일 인물 공 관측과 핸드볼 기술 문턱 자료형 가져오기
import type { BallArmObservationV1, HandballRules } from "@replay/shared-types";
// 사실 칸 자료형 가져오기
import type { AgentSlot } from "../../memory";
// 핸드볼 시점과 기억과 표본 계산 도구 가져오기
import {
    confirmed,
    contactPrior,
    refuted,
    undecided,
    windowed,
    type BallArmView,
    type HandballMemory
} from "./keys";

// 단일 인물 공 관측 표본의 자료 구조 정의
type Sample = BallArmObservationV1;

// 표본의 득점 단서 연계 존재 여부 확인
function linkedGoal(sample: Sample): boolean {
    // 득점 후보 식별자와 시각 차이 동시 존재 여부 반환
    return sample.goalCue.linkedGoalCandidateId !== null && sample.goalCue.deltaMs !== null;
}

// 표본의 허용 시간 범위 안 득점 단서 연계 여부 확인
function validGoal(sample: Sample, maxGoalDeltaMs: number): boolean {
    // 연계 존재와 비음수 허용 시간 이내 여부 반환
    return (
        linkedGoal(sample) &&
        sample.goalCue.deltaMs! >= 0 &&
        sample.goalCue.deltaMs! <= maxGoalDeltaMs
    );
}

// 연계 시작과 끝 사이 끊김 없는 득점 단서 연속성 확인
function linkContinuity(samples: readonly Sample[]): boolean {
    // 첫 연계 위치와 마지막 연계 위치 탐색
    let firstIndex: number | null = null;
    let lastIndex: number | null = null;
    for (let index = 0; index < samples.length; index += 1) {
        // 연계 존재 표본 위치 갱신
        if (linkedGoal(samples[index]!)) {
            if (firstIndex === null) firstIndex = index;
            lastIndex = index;
        }
    }
    // 연계 없음의 거짓 반환
    if (firstIndex === null || lastIndex === null) return false;
    // 첫 연계와 마지막 연계 사이 끊김 여부 검사
    for (let index = firstIndex; index <= lastIndex; index += 1) {
        // 중간 끊김 발견의 거짓 반환
        if (!linkedGoal(samples[index]!)) return false;
    }
    // 연속 연계 참 반환
    return true;
}

// 접촉 이후 표본의 공 추적 식별자 단일 연속성 확인
function ballContinuity(samples: readonly Sample[], startMs: number): boolean {
    // 접촉 이후 공 추적 식별자 집합 생성
    const tracks = new Set<string>();
    for (const sample of samples) {
        // 접촉 이전 표본 건너뜀
        if (sample.frame.timestampMs < startMs) continue;
        // 비어 있지 않은 공 추적 식별자 수집
        if (sample.ball.trackId !== null) tracks.add(sample.ball.trackId);
    }
    // 단일 추적 이하 유지 여부 반환
    return tracks.size <= 1;
}

// 접촉 구간 직접 득점 연계의 직접 득점 판단 반환
export function handDirectGoal(
    view: BallArmView,
    rule: HandballRules["handDirectGoal"],
    memory: HandballMemory
): AgentSlot {
    // 선행 공과 팔 접촉 칸 확인 결과 참조
    const touch = contactPrior(memory);
    // 선행 접촉 반박과 미확인 반환
    if (!touch.ok) return touch.slot;
    // 접촉 구간 표본과 접촉 이후 표본 목록 생성
    const contactSamples = windowed(view.samples, touch.range);
    const postSamples = view.samples.filter((s) => s.frame.timestampMs >= touch.range.startMs);
    // 접촉 이후 득점 단서 연계 표본 목록 생성
    const linked = postSamples.filter(linkedGoal);
    // 득점 연계 미관측의 미확인 반환
    if (linked.length === 0) return undecided("GOAL_LINK_UNOBSERVED");
    // 상이한 득점 후보 식별자 충돌 확인
    const ids = new Set(linked.map((s) => s.goalCue.linkedGoalCandidateId!));
    if (ids.size > 1) return undecided("GOAL_LINK_CONFLICT");
    // 접촉 구간 안 직접 연계 표본 목록 생성
    const contactLinked = contactSamples.filter(linkedGoal);
    // 접촉 구간 직접 연계 부재 분기
    if (contactLinked.length === 0) {
        // 전체 연계가 허용 시간 밖인 경우 반박 반환
        const postValid = linked.filter((s) => validGoal(s, rule.maxGoalDeltaMs));
        if (postValid.length === 0) {
            // 최단 시각 차이 계산과 반박 칸 반환
            const minDelta = Math.min(...linked.map((s) => s.goalCue.deltaMs!));
            return refuted(view, linkedGoal, minDelta);
        }
        // 접촉 구간 직접 연계 미확인 반환
        return undecided("DIRECT_GOAL_UNVERIFIED");
    }
    // 허용 시간 범위 안 직접 연계 표본 목록 생성
    const validDirect = contactLinked.filter((s) => validGoal(s, rule.maxGoalDeltaMs));
    // 허용 시간 밖 연계만의 반박 반환
    if (validDirect.length === 0) {
        // 최단 시각 차이 계산과 반박 칸 반환
        const minDelta = Math.min(...contactLinked.map((s) => s.goalCue.deltaMs!));
        return refuted(view, linkedGoal, minDelta);
    }
    // 연계 끊김 또는 공 추적 변경의 중단 미확인 반환
    const firstValid = validDirect[0]!;
    if (!linkContinuity(postSamples) || !ballContinuity(postSamples, firstValid.frame.timestampMs)) {
        // 직접 득점 연속성 중단 미확인 반환
        return undecided("DIRECT_GOAL_INTERRUPTED");
    }
    // 허용 범위 최단 시각 차이와 확인 구간 계산
    const minDelta = Math.min(...validDirect.map((s) => s.goalCue.deltaMs!));
    const lastValid = validDirect[validDirect.length - 1]!;
    // 직접 득점 확인 칸 반환
    return confirmed(
        view,
        (s) => validGoal(s, rule.maxGoalDeltaMs),
        { startMs: firstValid.frame.timestampMs, endMs: lastValid.frame.timestampMs },
        minDelta
    );
}

// 접촉 및 접촉 직후 득점 연계의 즉각 득점 판단 반환
export function handImmediateGoal(
    view: BallArmView,
    rule: HandballRules["handImmediateGoal"],
    memory: HandballMemory
): AgentSlot {
    // 선행 공과 팔 접촉 칸 확인 결과 참조
    const touch = contactPrior(memory);
    // 선행 접촉 반박과 미확인 반환
    if (!touch.ok) return touch.slot;
    // 접촉 이후 표본 목록 생성
    const postSamples = view.samples.filter((s) => s.frame.timestampMs >= touch.range.startMs);
    // 득점 단서 연계 표본 목록 생성
    const linked = postSamples.filter(linkedGoal);
    // 득점 연계 미관측의 미확인 반환
    if (linked.length === 0) return undecided("GOAL_LINK_UNOBSERVED");
    // 상이한 득점 후보 식별자 충돌 확인
    const ids = new Set(linked.map((s) => s.goalCue.linkedGoalCandidateId!));
    if (ids.size > 1) return undecided("GOAL_LINK_CONFLICT");
    // 허용 시간 범위 안 득점 연계 표본 목록 생성
    const valid = linked.filter((s) => validGoal(s, rule.maxGoalDeltaMs));
    // 허용 시간 범위 충족 표본 존재의 확인 반환
    if (valid.length > 0) {
        // 최단 시각 차이와 확인 구간 계산
        const minDelta = Math.min(...valid.map((s) => s.goalCue.deltaMs!));
        const firstValid = valid[0]!;
        const lastValid = valid[valid.length - 1]!;
        // 즉각 득점 확인 칸 반환
        return confirmed(
            view,
            (s) => validGoal(s, rule.maxGoalDeltaMs),
            { startMs: firstValid.frame.timestampMs, endMs: lastValid.frame.timestampMs },
            minDelta
        );
    }
    // 허용 시간 밖 연계만의 반박 반환
    const minDelta = Math.min(...linked.map((s) => s.goalCue.deltaMs!));
    return refuted(view, linkedGoal, minDelta);
}
