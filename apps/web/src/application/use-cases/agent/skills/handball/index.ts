// 핸드볼 기술 이름과 기술별 문턱 자료형 가져오기
import type { HandballRules, HandballSkill } from "@replay/shared-types";
// 사실 칸 자료형 가져오기
import type { AgentSlot } from "../../memory";
// 핸드볼 동작 관측 기술 가져오기
import { handAction } from "./action";
// 핸드볼 공과 손팔 접촉 기술 가져오기
import { handContact } from "./contact";
// 핸드볼 직접 및 즉각 득점 연계 기술 가져오기
import { handDirectGoal, handImmediateGoal } from "./goal";
// 핸드볼 시점과 기억 자료형 가져오기
import type { BallArmView, HandballMemory } from "./keys";
// 핸드볼 팔 공 방향 이동 기술 가져오기
import { handMove } from "./move";
// 핸드볼 팔 자세 및 몸통 움직임 관측 기술 가져오기
import { handArmView, handBodyView } from "./view";

// 시점과 핸드볼 기술 문턱과 기억의 사실 칸 판단 함수 자료 구조 정의
export type HandballHandler<S extends HandballSkill> = (
    view: BallArmView,
    rule: HandballRules[S],
    memory: HandballMemory
) => AgentSlot;

// 핸드볼 기술 이름별 판단 함수 정의
export const HANDBALL_SKILLS: { readonly [S in HandballSkill]: HandballHandler<S> } = {
    handAction,
    handContact,
    handMove,
    handArmView,
    handBodyView,
    handDirectGoal,
    handImmediateGoal
};
