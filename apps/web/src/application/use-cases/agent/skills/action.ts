// 기술별 문턱 자료형 가져오기
import type { AgentRules } from "@replay/shared-types";
// 사실 칸 기억과 칸 자료형 가져오기
import type { AgentMemory, AgentSlot } from "../memory";
// 결합 시점 자료형 가져오기
import type { AgentView } from "../view";
// 손목 거리 근접 판단 가져오기
import { proximity } from "./series";

// 손목 거리 근접 구간의 동작 관측 판단 반환
export function action(
    view: AgentView,
    rule: AgentRules["action"],
    memory: AgentMemory
): AgentSlot {
    // 동작 문턱의 근접 판단 반환
    return proximity(view, {
        near: rule.nearBelow,
        far: rule.farAbove,
        minMs: rule.minMs,
        minCoverage: rule.minCoverage
    });
}
