// 밀기 기술 이름과 기술별 문턱 자료형 가져오기
import type { PushingRules, PushingSkill } from "@replay/shared-types";
// 사실 칸 자료형 가져오기
import type { AgentSlot } from "../../memory";
// 결합 시점 자료형 가져오기
import type { AgentView } from "../../view";
// 밀기 동작 관측 기술 가져오기
import { pushAction } from "./action";
// 밀기 신체 접촉 기술 가져오기
import { pushContact } from "./contact";
// 밀기 상대 방향 신전 기술 가져오기
import { pushExtension } from "./extension";
// 밀기 기억 자료형 가져오기
import type { PushingMemory } from "./keys";
// 밀기 상대 움직임 변화 기술 가져오기
import { pushMotion } from "./motion";

// 시점과 밀기 기술 문턱과 기억의 사실 칸 판단 함수 자료 구조 정의
export type PushingHandler<S extends PushingSkill> = (
    view: AgentView,
    rule: PushingRules[S],
    memory: PushingMemory
) => AgentSlot;

// 밀기 기술 이름별 판단 함수 정의
export const PUSHING_SKILL_MAP: { readonly [S in PushingSkill]: PushingHandler<S> } = {
    pushAction,
    pushContact,
    pushExtension,
    pushMotion
};
