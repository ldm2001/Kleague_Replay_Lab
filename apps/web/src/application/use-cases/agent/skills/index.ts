// 기술 이름과 기술별 문턱 자료형 가져오기
import type { AgentRules, AgentSkill } from "@replay/shared-types";
// 사실 칸 기억과 칸 자료형 가져오기
import type { AgentMemory, AgentSlot } from "../memory";
// 결합 시점 자료형 가져오기
import type { AgentView } from "../view";
// 동작 관측 기술 가져오기
import { action } from "./action";
// 접촉 관측 기술 가져오기
import { contact } from "./contact";
// 방향 관측 기술 가져오기
import { direction } from "./direction";
// 잡기 유지 기술 가져오기
import { grip } from "./grip";
// 이동 방해 기술 가져오기
import { impeded } from "./impeded";
// 당기기 기술 가져오기
import { pulling } from "./pulling";

// 시점과 기술 문턱과 기억의 사실 칸 판단 함수 자료 구조 정의
export type Skill<S extends AgentSkill> = (
    view: AgentView,
    rule: AgentRules[S],
    memory: AgentMemory
) => AgentSlot;

// 기술 이름별 판단 함수 정의
export const SKILLS: { readonly [S in AgentSkill]: Skill<S> } = {
    action,
    contact,
    direction,
    grip,
    pulling,
    impeded
};
