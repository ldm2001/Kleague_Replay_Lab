// 점수판 관측 계약 가져옴
import type { Scoreboard } from "@replay/shared-types";

// 점수판 구간 두 개와 점수 증가 한 번을 담은 관측 자료 생성
export const scoreboard = (
    values: Partial<Extract<Scoreboard, { status: "OBSERVED" }>> = {}
): Scoreboard => ({
    // 점수판 판독 방법과 판본
    method: "broadcast-scoreboard-v1",
    // 점수판 관측 성립 상태
    status: "OBSERVED",
    // 점수판이 보인 구간 목록
    spans: [{ startMs: 0, endMs: 20_000 }, { startMs: 30_000, endMs: 60_000 }],
    // 점수 칸의 숫자 변화 목록
    changes: [{ atMs: 31_000, cell: "LEFT", restores: false }],
    // 경기 결과 표시 구간
    result: null,
    ...values
});

// 사유만 담은 점수판 미관측 자료 생성
export const unseenboard = (
    reason: Extract<Scoreboard, { status: "NOT_OBSERVED" }>["reason"] = "NO_SPAN"
): Scoreboard => ({ method: "broadcast-scoreboard-v1", status: "NOT_OBSERVED", reason });
