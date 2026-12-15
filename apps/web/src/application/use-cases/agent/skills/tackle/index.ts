// 태클 기술 이름과 기술별 문턱 자료형 가져오기
import type { TackleRules, TackleSkill } from "@replay/shared-types";
// 사실 칸 자료형 가져오기
import type { AgentSlot } from "../../memory";
// 결합 시점 자료형 가져오기
import type { AgentView } from "../../view";
// 태클 동작 관측 기술 가져오기
import { tackleAction } from "./action";
// 태클 공 접촉 기술 가져오기
import { tackleBall } from "./ball";
// 태클 공 경합 기술 가져오기
import { tackleChallenge } from "./challenge";
// 태클 상대 접촉 기술 가져오기
import { tackleContact } from "./contact";
// 태클 발 들림 기술 가져오기
import { tackleFoot } from "./foot";
// 태클 기억 자료형 가져오기
import type { TackleMemory } from "./keys";
// 태클 다리 신전 기술 가져오기
import { tackleLeg } from "./leg";
// 태클 접촉 선후 기술 가져오기
import { tackleOrder } from "./order";

// 시점과 태클 기술 문턱과 기억의 사실 칸 판단 함수 자료 구조 정의
export type TackleHandler<S extends TackleSkill> = (
    view: AgentView,
    rule: TackleRules[S],
    memory: TackleMemory
) => AgentSlot;

// 태클 기술 이름별 판단 함수 정의
export const TACKLE_SKILLS: { readonly [S in TackleSkill]: TackleHandler<S> } = {
    tackleAction,
    tackleLeg,
    tackleFoot,
    tackleChallenge,
    tackleBall,
    tackleContact,
    tackleOrder
};
