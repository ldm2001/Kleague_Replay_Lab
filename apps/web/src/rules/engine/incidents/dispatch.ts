// 규정과 사건 관측 및 질문별 평가 자료형과 사건 구조 검증 기능 가져오기
import {
    incidentRecordData,
    type IncidentEvaluationV1,
    type IncidentRecordV1,
    type RuleSet
} from "@replay/shared-types";
// 사실 승인과 위험성 입력 자료형 가져오기
import type { IncidentAdmission, IncidentRiskInput } from "./evidence";
// 핸드볼 규정 평가 기능과 행위자 역할 자료형 가져오기
import { handballVerdict, type HandballActorRole } from "./handball";
// 잡기 규정 평가 기능 가져오기
import { holdingVerdict } from "./holding";
// 밀기 규정 평가 기능 가져오기
import { pushingVerdict } from "./pushing";
// 태클 규정 평가 기능 가져오기
import { tackleVerdict } from "./tackle";

// 행위 유형별 사건 규정 평가 분기
export const incidentVerdict = (
    record: IncidentRecordV1,
    actionId: string,
    input: Readonly<{
        rules: RuleSet;
        admission: IncidentAdmission;
        risk?: IncidentRiskInput | undefined;
        actorRole?: HandballActorRole | null | undefined;
        opponentTeamId?: string | null | undefined;
    }>
): IncidentEvaluationV1 => {
    // 사건 자료 구조 오류 시 오류로 처리 중단
    if (!incidentRecordData(record)) throw new Error("INCIDENT_RECORD_INVALID");
    // 현재 평가할 행위 조회
    const action = record.actions.find((item) => item.id === actionId);
    // 요청한 행위 누락 시 오류로 처리 중단
    if (!action) throw new Error("INCIDENT_ACTION_NOT_FOUND");
    // 잡기 행위는 잡기 규정 평가기로 분기
    if (action.type === "HOLDING_MOTION") return holdingVerdict(record, actionId, input);
    // 밀기 행위는 밀기 규정 평가기로 분기
    if (action.type === "PUSHING_MOTION") return pushingVerdict(record, actionId, input);
    // 태클 행위는 태클 규정 평가기로 분기
    if (action.type === "TACKLE_MOTION") return tackleVerdict(record, actionId, input);
    // 핸드볼 행위는 핸드볼 규정 평가기로 분기
    if (action.type === "HAND_ARM_BALL_CONTACT") return handballVerdict(record, actionId, input);
    // 미지원 행위 유형은 미지원 결론으로 반환
    return holdingVerdict(record, actionId, input);
};
