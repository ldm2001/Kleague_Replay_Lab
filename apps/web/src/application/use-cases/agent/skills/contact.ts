// 기술별 문턱 자료형 가져오기
import type { AgentRules } from "@replay/shared-types";
// 사실 칸 기억과 칸 자료형 가져오기
import type { AgentMemory, AgentSlot } from "../memory";
// 결합 시점 자료형 가져오기
import type { AgentView } from "../view";
// 손목 거리 근접 판단 가져오기
import { proximity } from "./series";

// 손목 거리 접촉 구간의 신체 또는 장비 접촉 판단 반환
export function contact(
    view: AgentView,
    rule: AgentRules["contact"],
    memory: AgentMemory
): AgentSlot {
    // 접촉 문턱의 근접 판단 반환
    return proximity(view, {
        near: rule.confirmBelow,
        far: rule.refuteAbove,
        minMs: rule.confirmMinMs,
        minCoverage: rule.minCoverage
    });
}
