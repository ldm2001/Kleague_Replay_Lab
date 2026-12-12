// 판례 입력과 상호작용 관측 자료형 가져오기
import type { AgentCaseInput, InteractionObservationV1 } from "@replay/shared-types";

// 시점 결합 실패 사유의 자료 구조 정의
export type ViewReason = "BOUND_VIEW_MISSING" | "BOUND_VIEW_AMBIGUOUS";

// 판례에 결합한 관측 시점의 자료 구조 정의
export type AgentView = Readonly<{
    // 일반 후보 식별자
    candidateId: string;
    // 첫째 참여자 연속 구간 식별자
    continuityId: number;
    // 영상 구간 식별자
    segmentId: string;
    // 시점 전체에 한 번 고정한 행위자 쪽 참여자
    actorSide: "A" | "B";
    // 프레임 시각 순 관측 표본
    samples: readonly InteractionObservationV1[];
    // 첫 표본 프레임 시각
    startMs: number;
    // 마지막 표본 프레임 시각
    endMs: number;
}>;

// 시점 결합 결과의 자료 구조 정의
type Result = Readonly<{ view: AgentView | null; reasons: readonly ViewReason[] }>;

// 참여자 트랙 쌍과 판례 행위자와 대상 트랙 쌍의 일치 확인
const pair = (o: InteractionObservationV1, actor: string, target: string) =>
    (o.participantA.trackId === actor && o.participantB.trackId === target) ||
    (o.participantA.trackId === target && o.participantB.trackId === actor);

// 후보와 첫째 참여자 연속 구간의 묶음 키 생성
const group = (o: InteractionObservationV1) =>
    JSON.stringify([o.candidateId, o.participantA.continuityId]);

// 실패 사유만 담은 결합 결과 생성
const failure = (reason: ViewReason): Result => ({ view: null, reasons: [reason] });

// 판례 구간과 트랙 쌍과 시간 범위의 관측 시점 결합 반환
export function agentView(
    observations: readonly InteractionObservationV1[],
    input: AgentCaseInput
): Result {
    // 판례 행위자와 대상 트랙 참조
    const { actor, target } = input.tracks;
    // 판례 구간과 트랙 쌍과 프레임 시각 범위 안 관측 선택
    const bound = observations.filter(
        (o) =>
            o.participantA.segmentId === actor.segmentId &&
            pair(o, actor.trackId, target.trackId) &&
            o.frame.timestampMs >= input.startMs &&
            o.frame.timestampMs <= input.endMs
    );
    // 프레임 시각 순 표본 정렬
    const samples = [...bound].sort((x, y) => x.frame.timestampMs - y.frame.timestampMs);
    // 첫 표본 참조
    const first = samples[0];
    // 마지막 표본 참조
    const last = samples.at(-1);
    // 묶음 없음의 시점 없음 반환
    if (first === undefined || last === undefined) return failure("BOUND_VIEW_MISSING");
    // 후보와 연속 구간 묶음 여럿의 시점 모호 반환
    if (new Set(samples.map(group)).size > 1) return failure("BOUND_VIEW_AMBIGUOUS");
    // 같은 프레임 시각 중복의 시점 모호 반환
    if (new Set(samples.map((s) => s.frame.timestampMs)).size < samples.length) {
        // 중복 시각 결합 결과 반환
        return failure("BOUND_VIEW_AMBIGUOUS");
    }
    // 첫 표본 기준 행위자 쪽과 시점 범위의 결합 결과 반환
    return {
        view: {
            candidateId: first.candidateId,
            continuityId: first.participantA.continuityId,
            segmentId: first.participantA.segmentId,
            actorSide: first.participantA.trackId === actor.trackId ? "A" : "B",
            samples,
            startMs: first.frame.timestampMs,
            endMs: last.frame.timestampMs
        },
        reasons: []
    };
}
