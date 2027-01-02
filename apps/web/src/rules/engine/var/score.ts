// 점수판 관측 자료형 가져오기
import type { Scoreboard } from "@replay/shared-types";

// 원본 기준 시작과 종료 시각의 자료 구조 정의
type Span = Readonly<{
    // 원본 기준 시작 시각
    startMs: number;
    // 원본 기준 종료 시각
    endMs: number;
}>;

// 관측이 성립한 점수판의 자료 구조 정의
type Board = Extract<Scoreboard, { status: "OBSERVED" }>;

// 득점 표시 뒤 점수 표시의 상태와 근거 표지 정의
type ScoreLabel = Readonly<{
    // 오름과 되돌림과 그대로임과 확인 보류 상태
    state: "ADVANCED" | "REVERTED" | "KEPT" | "NOT_OBSERVED";
    // 상태를 읽은 점수판 또는 결과 표시
    basis: "SCORE_BUG" | "RESULT_GRAPHIC" | null;
    // 상태를 눈으로 확인할 수 있는 원본 시각
    atMs: number | null;
}>;

// 득점 표시별 점수 표시 상태의 자료 구조 정의
export type ScoreState = Span & ScoreLabel;

// 구간이 본방 화면이라는 점수판 근거의 단계 정의
export type LiveEvidence = "LIVE" | "PARTIAL" | "NONE" | "NOT_OBSERVED";

// 점수판이 사라진 뒤 득점 표시가 나올 때까지 허용하는 간격
const HANDOVER_MS = 2500;
// 점수가 그대로라고 판단하는 데 필요한 점수판 노출 시간
const SHOWN_MS = 2000;
// 득점 표시 뒤 리플레이 위에 점수판이 돌아올 수 있는 시간
const RETURN_MS = 5000;
// 확인하지 못한 득점의 상태와 근거 표지
const UNSEEN: ScoreLabel = { state: "NOT_OBSERVED", basis: null, atMs: null };

// 한 구간과 여러 구간이 겹치는 시간의 합 계산
const overlap = (target: Span, spans: readonly Span[]): number =>
    spans.reduce(
        (total, span) =>
            total +
            Math.max(
                0,
                Math.min(target.endMs, span.endMs) - Math.max(target.startMs, span.startMs)
            ),
        0
    );

// 득점 표시 하나의 점수 표시 상태와 판독 구간의 변화 수 계산
const reading = (board: Board, goal: Span, next: Span | undefined) => {
    // 득점 표시가 끝난 뒤 다음 득점 표시 전까지의 판독 구간 계산
    const range = { startMs: goal.endMs, endMs: next?.startMs ?? Infinity };
    // 판독 구간 안에서 바뀐 점수 칸 선별
    const changes = board.changes.filter(
        (item) => item.atMs >= range.startMs && item.atMs < range.endMs
    );
    // 판독 구간의 첫 변화와 둘째 변화 참조
    const [first, second] = changes;

    // 상태와 근거 표지에 변화 수를 더한 결과 반환
    const label = (value: ScoreLabel) => ({ ...value, count: changes.length });
    // 득점 표시 직전 또는 득점 표시와 겹쳐 보이던 점수판 확인
    const handover = board.spans.some(
        (span) => span.startMs <= goal.startMs && goal.startMs - span.endMs <= HANDOVER_MS
    );
    // 직전 점수판이 없거나 결과 표시가 점수판과 다른 득점의 보류
    if (!handover || (!next && board.result?.sameAsLast === false)) {
        return label(UNSEEN);
    }
    // 한 번만 바뀌고 옛 모양으로 돌아가지 않은 점수의 오름 반환
    if (first && !second && !first.restores) {
        return label({ state: "ADVANCED", basis: "SCORE_BUG", atMs: first.atMs });
    }
    // 같은 칸에서 올랐다가 되돌아간 점수의 되돌림 반환
    if (
        changes.length === 2 &&
        first?.cell === second?.cell &&
        !first?.restores &&
        second?.restores
    ) {
        return label({ state: "REVERTED", basis: "SCORE_BUG", atMs: second.atMs });
    }
    // 설명되지 않는 변화의 보류
    if (first) return label(UNSEEN);
    // 점수판이 충분히 다시 보였는데 바뀌지 않은 점수 반환
    if (overlap(range, board.spans) >= SHOWN_MS) {
        // 득점 표시가 끝난 뒤 점수판이 처음 보인 시각 계산
        const shown = board.spans.find((span) => span.endMs > range.startMs);
        const atMs = Math.max(range.startMs, shown?.startMs ?? range.startMs);
        return label({ state: "KEPT", basis: "SCORE_BUG", atMs });
    }
    // 마지막 득점 뒤 결과 표시가 직전 점수판과 같은 점수 반환
    if (!next && board.result) {
        return label({ state: "KEPT", basis: "RESULT_GRAPHIC", atMs: board.result.startMs });
    }
    // 점수를 다시 볼 수 없던 득점의 보류
    return label(UNSEEN);
};

// 득점 표시마다 뒤따르는 점수 표시가 올랐는지 계산
export const scoreStates = (
    board: Scoreboard | null,
    cues: readonly Span[]
): readonly ScoreState[] => {
    // 시작과 끝이 같은 득점 표시를 하나로 줄이고 시작 순서로 정렬
    const goals = cues
        .map(({ startMs, endMs }) => ({ startMs, endMs }))
        .filter(
            (goal, index, all) =>
                all.findIndex(
                    (item) => item.startMs === goal.startMs && item.endMs === goal.endMs
                ) === index
        )
        .sort((left, right) => left.startMs - right.startMs || left.endMs - right.endMs);
    // 점수판 관측이 없는 분석의 모든 득점 보류
    if (board?.status !== "OBSERVED") return goals.map((goal) => ({ ...goal, ...UNSEEN }));
    // 득점별 점수 표시 상태 계산
    const readings = goals.map((goal, index) => reading(board, goal, goals[index + 1]));
    // 설명되지 않는 변화가 남은 마지막 득점 위치 조회
    const unexplained = readings.findLastIndex(
        (item) => item.state === "NOT_OBSERVED" && item.count > 0
    );
    // 변화나 결과 표시로 점수 칸 위치가 맞는지 확인
    const proven = board.changes.length > 0 || board.result !== null;
    // 늦은 반영이나 어긋난 칸 때문일 수 있는 그대로인 점수의 보류
    return goals.map((goal, index) => {
        // 현재 득점의 상태와 근거 표지 참조
        const { state, basis, atMs } = readings[index]!;
        const doubtful = state === "KEPT" && (!proven || index < unexplained);
        return { ...goal, ...(doubtful ? UNSEEN : { state, basis, atMs }) };
    });
};

// 득점 표시 없이 점수판에서 올랐다가 되돌아간 구간 정보 정의
export type RevertedScore = Readonly<{
    // 점수가 처음 오른 원본 시각
    raisedAtMs: number;
    // 오른 점수가 이전 값으로 되돌아간 원본 시각
    revertedAtMs: number;
    // 점수가 오르고 되돌아간 점수 칸 위치
    cell: "LEFT" | "RIGHT";
}>;

// 득점 표시로 이미 연결되지 않은 점수판 되돌림 변화 목록 반환
export const revertedScores = (
    board: Scoreboard | null,
    goals: readonly Span[]
): readonly RevertedScore[] => {
    // 점수판 관측이 없는 분석은 되돌림 없음
    if (board?.status !== "OBSERVED") return [];
    // 득점 표시 상태로 이미 설명된 되돌림 시각 수집
    const covered = new Set(
        scoreStates(board, goals)
            .filter((item) => item.state === "REVERTED" && item.atMs !== null)
            .map((item) => item.atMs as number)
    );
    const pending: Partial<Record<"LEFT" | "RIGHT", number>> = {};
    const reverted: RevertedScore[] = [];
    for (const change of board.changes) {
        if (!change.restores) {
            pending[change.cell] = change.atMs;
            continue;
        }
        const raisedAtMs = pending[change.cell];
        delete pending[change.cell];
        if (raisedAtMs !== undefined && !covered.has(change.atMs)) {
            reverted.push({ raisedAtMs, revertedAtMs: change.atMs, cell: change.cell });
        }
    }
    return reverted;
};

// 구간 목록에서 보호 구간을 절단해 남은 본방 표시 구간 반환
const trimSpans = (spans: readonly Span[], cuts: readonly Span[]): Span[] => {
    let remaining: Span[] = [...spans];
    for (const cut of cuts) {
        if (cut.endMs <= cut.startMs) continue;
        const next: Span[] = [];
        for (const span of remaining) {
            if (span.endMs <= cut.startMs || span.startMs >= cut.endMs) {
                next.push(span);
                continue;
            }
            if (span.startMs < cut.startMs) {
                next.push({ startMs: span.startMs, endMs: cut.startMs });
            }
            if (span.endMs > cut.endMs) {
                next.push({ startMs: cut.endMs, endMs: span.endMs });
            }
        }
        remaining = next;
    }
    return remaining;
};

// 후보 구간이 본방 화면이라는 점수판 근거 계산
export const liveEvidence = (
    board: Scoreboard | null,
    goals: readonly Span[],
    target: Span
): LiveEvidence => {
    // 점수판 관측이 없는 분석의 근거 보류
    if (board?.status !== "OBSERVED") return "NOT_OBSERVED";
    // 득점 표시 직후 리플레이 보호 구간만 절단하고 뒤이은 본방 구간 보존
    const cuts = goals.map((goal) => ({ startMs: goal.endMs, endMs: goal.endMs + RETURN_MS }));
    const spans = trimSpans(board.spans, cuts);
    // 후보 구간의 길이 계산
    const length = target.endMs - target.startMs;
    // 후보 가운데 점수판이 보인 비율 계산
    const ratio =
        length > 0
            ? overlap(target, spans) / length
            : Number(
                  spans.some(
                      (span) => span.startMs <= target.startMs && target.startMs <= span.endMs
                  )
              );
    // 절반 이상과 일부와 없음으로 나눈 근거 단계 반환
    return ratio >= 0.5 ? "LIVE" : ratio > 0 ? "PARTIAL" : "NONE";
};
