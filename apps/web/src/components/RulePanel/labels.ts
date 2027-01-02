// 규정 평가 화면 문구와 변환 기능의 공유 계약 읽음
import type { JudgmentView } from "@replay/application";
import type {
    IncidentQuestion,
    PipelineFilterReason,
    RuleCitation
} from "@replay/shared-types";

// 규정 필터 사유별 사용자 안내 문구 연결
export const filterReasons: Record<PipelineFilterReason, string> = {
    // 재개 사건의 시간과 근거 오류 상태의 안내 문구 연결
    INVALID_SCENE_EVENT: "재개 장면의 시간 범위나 관찰 근거가 맞지 않아 제외됐습니다",
    // 재개 사건 관측 근거 부재 상태의 안내 문구 연결
    SCENE_EVENT_UNAVAILABLE: "세트피스의 시간대별 관찰 근거가 없습니다",
    // 코너킥 재개 장면 관측 상태의 안내 문구 연결
    SITUATION_OBSERVED: "영상에서 코너킥 재개 장면이 관찰됐습니다",
    // 해당 판본의 참고 규정 부재 상태의 안내 문구 연결
    RULE_CLAUSES_UNAVAILABLE: "이 판본에 연결된 코너킥 검토 조항이 없습니다",
    // 공 후보 추적 범위 오류 상태의 안내 문구 연결
    INVALID_TRACKING: "추적 결과의 범위가 맞지 않아 제외됐습니다",
    // 공 후보 추적 경로 부재 상태의 안내 문구 연결
    TRACKING_UNAVAILABLE: "이 구간에서는 공 후보 경로를 확보하지 못했습니다",
    // 영상 일부의 추적만 확보 상태의 안내 문구 연결
    TRACKING_INCOMPLETE: "영상 일부의 추적 결과만 있어 추가 판단을 보류했습니다",
    // 카메라 움직임 보정 미확인 상태의 안내 문구 연결
    CAMERA_MOTION_UNVERIFIED: "공 후보의 화면 위치는 이어졌지만 카메라 움직임 보정은 확인되지 않았습니다",
    // 영상 구간 범위 오류 상태의 안내 문구 연결
    INVALID_INTERVAL: "유효하지 않은 영상 구간이어서 표시 대상에서 제외됐습니다",
    // 장면 영상 근거 제공 불가 상태의 안내 문구 연결
    EVIDENCE_UNAVAILABLE: "이 장면의 영상 근거를 제공할 수 없습니다",
    // 경기와 규정 판본 미확인 상태의 안내 문구 연결
    RULE_CONTEXT_UNVERIFIED: "경기와 적용 규정 판본이 확인되지 않았습니다",
    // 사건 유형 미확인 상태의 안내 문구 연결
    INCIDENT_UNCLASSIFIED: "화면 변화 후보이며 사건 유형은 확인되지 않았습니다",
    // 신체 접촉 관측 미지원 상태의 안내 문구 연결
    CONTACT_UNOBSERVED: "현재 파이프라인은 신체 접촉을 확인하지 않습니다",
    // 접촉 강도 측정 미지원 상태의 안내 문구 연결
    INTENSITY_UNOBSERVED: "현재 파이프라인은 접촉 강도를 측정하지 않습니다",
};

// 내부 판정 어휘의 화면 표기
export const labels: Record<string, string> = {
    // 판단에 필요한 사실이 확인되지 않음 의미의 내부 코드를 화면 문구에 연결
    FACTS_UNDETERMINED: "판단에 필요한 사실이 확인되지 않음",
    // 현재 규칙 엔진이 지원하지 않는 경기 상황 의미의 내부 코드를 화면 문구에 연결
    CONTEXT_UNSUPPORTED: "현재 규칙 엔진이 지원하지 않는 경기 상황",
    // 부주의 의미의 내부 코드를 화면 문구에 연결
    CARELESS: "부주의",
    // 무모함 의미의 내부 코드를 화면 문구에 연결
    RECKLESS: "무모함",
    // 과도한 힘 의미의 내부 코드를 화면 문구에 연결
    EXCESSIVE_FORCE: "과도한 힘",
    // 판단 보류 의미의 내부 코드를 화면 문구에 연결
    uncertain: "판단 보류",
    // 가능성 있음 의미의 내부 코드를 화면 문구에 연결
    possible: "가능성 있음",
    // 명확함 의미의 내부 코드를 화면 문구에 연결
    clear: "명확함",
    // 없음 의미의 내부 코드를 화면 문구에 연결
    none: "없음",
    // 정상 속도 의미의 내부 코드를 화면 문구에 연결
    NORMAL: "정상 속도",
    // 슬로모션 의미의 내부 코드를 화면 문구에 연결
    SLOW: "슬로모션",
    // 미확인 의미의 내부 코드를 화면 문구에 연결
    UNKNOWN: "미확인",
    // 충족 의미의 내부 코드를 화면 문구에 연결
    MET: "충족",
    // 미충족 의미의 내부 코드를 화면 문구에 연결
    NOT_MET: "미충족",
    // 판단 보류 의미의 내부 코드를 화면 문구에 연결
    UNDETERMINED: "판단 보류",
    // 주심 직접 검토 의미의 내부 코드를 화면 문구에 연결
    OFR: "주심 직접 검토",
    // 비디오 판독 사실 확인 의미의 내부 코드를 화면 문구에 연결
    VAR_ONLY: "VAR 사실 확인",
    // 해당 없음 의미의 내부 코드를 화면 문구에 연결
    NONE: "해당 없음",
    // 카메라 각도나 가림으로 판단 근거 부족 의미의 내부 코드를 화면 문구에 연결
    CAMERA_INSUFFICIENT: "카메라 각도나 가림으로 판단 근거 부족",
    // 정상 속도에서 강도를 확인하지 못함 의미의 내부 코드를 화면 문구에 연결
    SLOW_MOTION_ONLY: "정상 속도에서 강도를 확인하지 못함",
    // 접촉 강도나 밀림을 확정하지 못함 의미의 내부 코드를 화면 문구에 연결
    SEVERITY_UNDETERMINED: "접촉 강도나 밀림을 확정하지 못함",
    // 현재 규칙의 검토 범위 밖 의미의 내부 코드를 화면 문구에 연결
    OUT_OF_SCOPE: "현재 규칙의 검토 범위 밖",
    // 규정 결과와 일치 의미의 내부 코드를 화면 문구에 연결
    MATCH: "규정 결과와 일치",
    // 규정 결과와 차이 있음 의미의 내부 코드를 화면 문구에 연결
    MISMATCH: "규정 결과와 차이 있음",
    // 경기 속행 의미의 내부 코드를 화면 문구에 연결
    PLAY_CONTINUED: "경기 속행",
    // 직접 프리킥 의미의 내부 코드를 화면 문구에 연결
    DIRECT_FREE_KICK: "직접 프리킥",
    // 간접 프리킥 의미의 내부 코드를 화면 문구에 연결
    INDIRECT_FREE_KICK: "간접 프리킥",
    // 페널티킥 의미의 내부 코드를 화면 문구에 연결
    PENALTY_KICK: "페널티킥",
    // 드롭볼 의미의 내부 코드를 화면 문구에 연결
    DROP_BALL: "드롭볼",
    // 스로인 의미의 내부 코드를 화면 문구에 연결
    THROW_IN: "스로인",
    // 골킥 의미의 내부 코드를 화면 문구에 연결
    GOAL_KICK: "골킥",
    // 코너킥 의미의 내부 코드를 화면 문구에 연결
    CORNER_KICK: "코너킥",
    // 킥오프 의미의 내부 코드를 화면 문구에 연결
    KICK_OFF: "킥오프",
    // 공격 팀 의미의 내부 코드를 화면 문구에 연결
    ATTACKING_TEAM: "공격 팀",
    // 수비 팀 의미의 내부 코드를 화면 문구에 연결
    DEFENDING_TEAM: "수비 팀",
    // 경고 의미의 내부 코드를 화면 문구에 연결
    CAUTION: "경고",
    // 두 번째 경고 의미의 내부 코드를 화면 문구에 연결
    SECOND_CAUTION: "두 번째 경고",
    // 퇴장 의미의 내부 코드를 화면 문구에 연결
    SEND_OFF: "퇴장",
    // 득점 인정 의미의 내부 코드를 화면 문구에 연결
    GOAL: "득점 인정",
    // 득점 불인정 의미의 내부 코드를 화면 문구에 연결
    NO_GOAL: "득점 불인정",
    // 득점 상황 아님 의미의 내부 코드를 화면 문구에 연결
    NOT_APPLICABLE: "득점 상황 아님",
    // 재개 방식 의미의 내부 코드를 화면 문구에 연결
    RESTART_INFERRED: "재개 방식",
    // 주심 신호 의미의 내부 코드를 화면 문구에 연결
    REFEREE_SIGNAL: "주심 신호",
    // 비디오 판독 또는 의미의 내부 코드를 화면 문구에 연결
    VAR_OFR: "VAR 또는 OFR",
    // 사용자 확인 의미의 내부 코드를 화면 문구에 연결
    USER_INPUT: "사용자 확인",
    // 경기 보고서 의미의 내부 코드를 화면 문구에 연결
    MATCH_REPORT: "경기 보고서"
};

// 판정 문구 변환
export const decision = (value: JudgmentView["decision"]): string => {
    // 판정 종류에 따라 사용자 안내 문구 분기
    switch (value) {
        // 파울 가능성 안내 반환
        case "FOUL": return "파울 가능성 있음";
        // 파울 근거 없음 안내 반환
        case "NO_FOUL": return "파울 근거 없음";
        // 정상 접촉 가능성 안내 반환
        case "NORMAL_CONTACT": return "정상적인 접촉 가능성";
        // 판정 보류 안내 반환
        case "INCONCLUSIVE": return "판정 보류";
        // 검토 범위 밖 안내 반환
        case "OUT_OF_SCOPE": return "검토 범위 밖";
    }
};

// 사건 재개 결론 값의 자료 구조 정의
export type IncidentRestartValue = Readonly<{
    // 경기 재개 방식
    type: string;
    // 재개 수혜 팀 식별자
    beneficiaryTeamId: string;
}>;

// 질문별 완료 사건 결론 한 건의 자료 구조 정의
export type IncidentPublicConclusion = Readonly<{
    // 이번 규정 평가가 답하는 질문
    question: IncidentQuestion;
    // 질문별 완료 결론 값
    value: string | IncidentRestartValue;
    // 연결된 증거 식별자 목록
    evidenceIds: readonly string[];
    // 결론에 연결된 규정 인용 목록
    citations: readonly RuleCitation[];
}>;

// 공개 직전 필터를 거친 질문별 사건 평가 결과의 자료 구조 정의
export type IncidentPublicView = Readonly<{
    // 전송 자료의 구조 버전
    schemaVersion: string;
    // 판정 계산기의 버전
    evaluatorVersion: string;
    // 현재 평가 범위
    scope: string;
    // 경합 사건 식별자
    incidentId: string;
    // 사건 안의 행위 식별자
    actionId: string;
    // 실제로 적용한 규정 판본 식별자
    ruleVersionId: string | null;
    // 완료된 질문별 규정 결론 목록
    conclusions: readonly IncidentPublicConclusion[];
    // 이번 평가에서 판단하지 않은 질문 목록
    notAssessed: readonly IncidentQuestion[];
}>;

// 질문 결론 강조 강도 구분 정의
export type ConclusionTone = "foul" | "clear" | "info";

// 질문 결론 표시 문구 묶음 정의
export type ConclusionSummary = Readonly<{
    // 질문 결론의 핵심 문구
    verdict: string;
    // 재개 수혜 팀 같은 보조 설명 문구
    detail: string | null;
    // 결론 강조 강도
    tone: ConclusionTone;
}>;

// 독립 평가 질문별 한글 표시 이름 정의
export const INCIDENT_QUESTIONS: Readonly<Record<IncidentQuestion, string>> = {
    // 반칙 성립 질문 이름
    offence: "반칙 성립",
    // 위험성 질문 이름
    risk: "위험성",
    // 경기 재개 질문 이름
    restart: "경기 재개",
    // 징계 질문 이름
    disciplinary: "징계",
    // 원심 비교 질문 이름
    originalDecisionComparison: "원심 비교",
    // VAR 개입 질문 이름
    varIntervention: "VAR 개입"
};

// 사건 평가 범위별 한글 제목 정의
export const INCIDENT_SCOPES: Readonly<Record<string, string>> = {
    // 잡기 반칙 평가 범위 제목
    HOLDING_ONLY: "잡기 반칙 평가",
    // 밀기 반칙 평가 범위 제목
    PUSHING_ONLY: "밀기 반칙 평가",
    // 태클 반칙 평가 범위 제목
    TACKLE_ONLY: "태클 반칙 평가",
    // 핸드볼 반칙 평가 범위 제목
    HANDBALL_ONLY: "핸드볼 반칙 평가",
    // 차징 반칙 평가 범위 제목
    CHARGING_ONLY: "차징 반칙 평가"
};

// 반칙 성립 결론 값별 한글 문구와 강조 강도 정의
const OFFENCE_VALUES: Readonly<
    Record<string, Readonly<{ verdict: string; tone: ConclusionTone }>>
> = {
    // 잡기 반칙 성립 표기
    HOLDING_OFFENCE: { verdict: "잡기 반칙 성립", tone: "foul" },
    // 잡기 반칙 아님 표기
    NO_HOLDING_OFFENCE: { verdict: "잡기 반칙 아님", tone: "clear" },
    // 밀기 반칙 성립 표기
    PUSHING_OFFENCE: { verdict: "밀기 반칙 성립", tone: "foul" },
    // 밀기 반칙 아님 표기
    NO_PUSHING_OFFENCE: { verdict: "밀기 반칙 아님", tone: "clear" },
    // 태클 반칙 성립 표기
    TACKLE_OFFENCE: { verdict: "태클 반칙 성립", tone: "foul" },
    // 태클 반칙 아님 표기
    NO_TACKLE_OFFENCE: { verdict: "태클 반칙 아님", tone: "clear" },
    // 핸드볼 반칙 성립 표기
    HANDBALL_OFFENCE: { verdict: "핸드볼 반칙 성립", tone: "foul" },
    // 핸드볼 반칙 아님 표기
    NO_HANDBALL_OFFENCE: { verdict: "핸드볼 반칙 아님", tone: "clear" },
    // 차징 반칙 성립 표기
    CHARGING_OFFENCE: { verdict: "차징 반칙 성립", tone: "foul" },
    // 차징 반칙 아님 표기
    NO_CHARGING_OFFENCE: { verdict: "차징 반칙 아님", tone: "clear" },
    // 일반 반칙 성립 표기
    FOUL: { verdict: "반칙 성립", tone: "foul" },
    // 일반 반칙 아님 표기
    NO_FOUL: { verdict: "반칙 아님", tone: "clear" }
};

// 징계 완료 결론 값별 한글 문구와 강조 강도 정의
const DISCIPLINARY_VALUES: Readonly<
    Record<string, Readonly<{ verdict: string; tone: ConclusionTone }>>
> = {
    // 경고 표기
    CAUTION: { verdict: "경고", tone: "foul" },
    // 두 번째 경고 표기
    SECOND_CAUTION: { verdict: "두 번째 경고", tone: "foul" },
    // 퇴장 표기
    SEND_OFF: { verdict: "퇴장", tone: "foul" },
    // 징계 평가 완료 후 카드 없음 표기
    NONE: { verdict: "카드 없음", tone: "clear" }
};

// VAR 개입 완료 결론 값별 한글 문구와 강조 강도 정의
export const VAR_VALUES: Readonly<Record<string, Readonly<{ verdict: string; tone: ConclusionTone }>>> = {
    // 개입 대상 아님 표기
    NO_INTERVENTION: { verdict: "VAR 개입 대상 아님", tone: "clear" },
    // 개입 권고 표기
    INTERVENTION_RECOMMENDED: { verdict: "VAR 개입 권고", tone: "foul" },
    // 원심 변경 표기
    OVERTURNED: { verdict: "원심 변경", tone: "foul" },
    // 원심 유지 표기
    CONFIRMED: { verdict: "원심 유지", tone: "clear" },
    // 판단 보류 표기
    UNDETERMINED: { verdict: "판단 보류", tone: "info" }
};

// 평가하지 않은 질문의 고정 경계 안내 문구 정의
export const UNASSESSED_QUESTION_NOTICE =
    "이 질문은 이번 분석에서 평가하지 않았습니다 (반칙 없음이나 카드 없음을 뜻하지 않습니다)";

// 사전의 직접 속성 값 조회
export const dictionary = <T,>(table: Readonly<Record<string, T>>, key: string): T | undefined =>
    Object.hasOwn(table, key) ? table[key] : undefined;

// 적용 규정 판본 식별자의 표시 이름 변환
export const editionLabel = (versionId: string): string =>
    versionId.startsWith("ifab-") ? `IFAB ${versionId.slice(5)}` : versionId;

// 평가 범위 코드의 한글 제목 반환
export const scopeTitle = (scope: string): string => dictionary(INCIDENT_SCOPES, scope) ?? "질문별 규정 평가";

// 완료된 질문 결론 한 건의 표시 문구와 강조 강도 변환
export const conclusionSummary = (item: IncidentPublicConclusion): ConclusionSummary => {
    // 경기 재개 결론의 재개 방식과 수혜 팀 표기 변환
    if (item.question === "restart") {
        // 재개 방식과 수혜 팀이 담긴 객체 값 처리
        if (typeof item.value === "object" && item.value !== null) {
            const typeLabel = dictionary(labels, item.value.type) ?? item.value.type;
            const teamLabel =
                dictionary(labels, item.value.beneficiaryTeamId) ?? item.value.beneficiaryTeamId;
            return {
                verdict: typeLabel,
                detail: teamLabel ? `수혜 팀 · ${teamLabel}` : null,
                tone: "info"
            };
        }
        return {
            verdict: dictionary(labels, item.value) ?? item.value,
            detail: null,
            tone: "info"
        };
    }
    // 문자열 결론 값 정규화
    const code = typeof item.value === "string" ? item.value : item.value.type;
    // 반칙 성립 결론 표기 변환
    if (item.question === "offence") {
        const entry = dictionary(OFFENCE_VALUES, code);
        return entry
            ? { verdict: entry.verdict, detail: null, tone: entry.tone }
            : { verdict: code, detail: null, tone: "info" };
    }
    // 징계 완료 결론 표기 변환
    if (item.question === "disciplinary") {
        const entry = dictionary(DISCIPLINARY_VALUES, code);
        return entry
            ? { verdict: entry.verdict, detail: null, tone: entry.tone }
            : { verdict: dictionary(labels, code) ?? code, detail: null, tone: "info" };
    }
    // VAR 개입 완료 결론 표기 변환
    if (item.question === "varIntervention") {
        const entry = dictionary(VAR_VALUES, code);
        return entry
            ? { verdict: entry.verdict, detail: null, tone: entry.tone }
            : { verdict: dictionary(labels, code) ?? code, detail: null, tone: "info" };
    }
    // 위험성 완료 결론 표기 변환
    if (item.question === "risk") {
        return {
            verdict: dictionary(labels, code) ?? code,
            detail: null,
            tone: code === "CARELESS" ? "info" : "foul"
        };
    }
    // 원심 비교 완료 결론 표기 변환
    return {
        verdict: dictionary(labels, code) ?? code,
        detail: null,
        tone: code === "MATCH" ? "clear" : code === "MISMATCH" ? "foul" : "info"
    };
};
