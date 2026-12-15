// 태클 기술별 문턱 자료형 가져오기
import type { TackleRules } from "@replay/shared-types";
// 사실 칸 자료형 가져오기
import type { AgentSlot } from "../../memory";
// 결합 시점 자료형 가져오기
import type { AgentView } from "../../view";
// 미확인 칸 생성 도구 가져오기
import { undecided } from "../series";
// 태클 기억 자료형 가져오기
import type { TackleMemory } from "./keys";

// 공 접촉과 상대 접촉의 최초 시각 비교와 여유 간격 기반 선후 판단 반환
export function tackleOrder(
    _view: AgentView,
    rule: TackleRules["tackleOrder"],
    memory: TackleMemory
): AgentSlot {
    // 선행 공 접촉과 상대 접촉 칸 참조
    const ball = memory.ballContact;
    const opp = memory.opponentContact;
    // 선행 접촉 하나 이상 반박의 선행 반박 반환
    if (ball?.state === "REFUTED" || opp?.state === "REFUTED") {
        // 선행 반박 칸 반환
        return undecided("PREREQUISITE_REFUTED");
    }
    // 선행 접촉 미확인과 시각 없음의 선행 미확인 반환
    if (
        ball === null ||
        opp === null ||
        ball.state !== "CONFIRMED" ||
        opp.state !== "CONFIRMED" ||
        ball.startMs === null ||
        opp.startMs === null
    ) {
        // 선행 미확인 칸 반환
        return undecided("PREREQUISITE_UNKNOWN");
    }
    // 공 접촉과 상대 접촉 최초 시각 및 시각 차이 계산
    const ballMs = ball.startMs;
    const oppMs = opp.startMs;
    const delta = oppMs - ballMs;
    // 공 접촉이 여유 간격 초과로 앞선 경우의 확인 반환
    if (ballMs + rule.orderMarginMs < oppMs) {
        // 공 선접촉 확인 칸 반환
        return {
            state: "CONFIRMED",
            reasons: [],
            startMs: ballMs,
            endMs: oppMs,
            frames: [ballMs, oppMs],
            measure: delta,
            direction: null
        };
    }
    // 상대 접촉이 여유 간격 초과로 앞선 경우의 반박 반환
    if (oppMs + rule.orderMarginMs < ballMs) {
        // 상대 선접촉 반박 칸 반환
        return {
            state: "REFUTED",
            reasons: [],
            startMs: oppMs,
            endMs: ballMs,
            frames: [oppMs, ballMs],
            measure: delta,
            direction: null
        };
    }
    // 여유 간격 이내 동시 근접의 선후 판별 불가 보류 반환
    return undecided("CONTACT_ORDER_TOO_CLOSE", delta);
}
