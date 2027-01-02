// 정형 규정 기준 조회 기능 가져옴
import { DUAL_EDITION_NOTICE, reviewRuleGuides } from "@replay/rule-data";
// 득점별 점수 표시 상태와 본방 근거 계산 기능 가져옴
import {
    liveEvidence,
    revertedScores,
    scoreStates,
    type LiveEvidence,
    type PerceptionAdmission
} from "@replay/rule-engine";
// 유효 기한 계산에 필요한 시계 계약 가져옴
import type { Clock } from "../../ports/clock/clock";
// 영상과 분석 진행 상태 조회 계약 가져옴
import type {
    AnalysisResultStore,
    AnalysisView,
    CandidateView,
    SceneMetricSnapshot
} from "../../ports/repositories/status";
// 공유 자료 계약과 검증 기능 가져옴
import {
    AUTOMATIC_NOT_ASSESSED,
    AUTOMATIC_REVIEW_VERSION,
    crossCheckData,
    publicOutcome,
    broadcastCueData,
    VAR_SCOPE_NOT_ASSESSED,
    type CrossCheckObservation,
    type IncidentEvaluatorVersion,
    type IncidentQuestion,
    type IncidentScope,
    type PublicIncidentConclusion,
    type PublicIncidentEvaluation,
    type ReviewAssistView,
    type ReviewGuideTopicId,
    type ReviewSceneKind,
    type ReviewSceneView,
    type RuleCitation,
    type SceneCues,
    type ScoreCue,
    type VarScopeEvaluation
} from "@replay/shared-types";
// 조회 원자료의 내부 화면 모델 구성 기능 가져옴
import { mediaView } from "./view";

// 검토 보조 구역에 노출할 최대 후보 장면 수 정의
const MAX_REVIEW_SCENES = 12;

// 미확정 검토 장면과 득점 전개 단서의 공개 범위 형식 정의
type ReviewGate = Readonly<{ scenes: boolean; goals: boolean }>;

// 인식 실행 승인 상태별 미확정 검토 장면과 득점 단서의 공개 여부 정의
// 엔진의 승인 상태가 늘면 누락 키 컴파일 오류로 공개 여부 결정 요구
// 미승인 실행은 득점 구간 밖이거나 판단 시각이 득점 구간보다 앞선 문제 장면만 공개
// 득점 전개 장면과 득점 단서는 보류하되 점수가 오르지 않은 득점은 문제 장면으로 공개
const REVIEW_OPEN: Readonly<Record<PerceptionAdmission["status"], ReviewGate>> = {
    NOT_ADMITTED: { scenes: true, goals: false }
};

// 휘슬 또는 경기 중단 검토 구간을 판별하는 사유 코드 집합 정의
const WHISTLE_REASONS: ReadonlySet<string> = new Set([
    "WHISTLE",
    "AUDIO_WHISTLE",
    "WHISTLE_CUE"
]);

// 근접 경합 검토 구간을 판별하는 사유 코드 집합 정의
const DUEL_REASONS: ReadonlySet<string> = new Set([
    "LOCAL_OBSERVER_EVIDENCE_REQUIRED",
    "CLOSE_INTERACTION"
]);

// 그라운드 히트맵 낙상·공 경합 단서를 판별하는 사유 코드 집합 정의
const HOTSPOT_DUEL_REASONS: ReadonlySet<string> = new Set([
    "PITCH_HOTSPOT_FALL",
    "PITCH_HOTSPOT_BALL_DUEL"
]);
// 중계 편집 역추적 최상위 사유 코드 집합 정의
const EDITORIAL_REASONS: ReadonlySet<string> = new Set([
    "BROADCAST_VAR_OVERLAY",
    "BROADCAST_SCORE_REVERT",
    "PENALTY_PRECEDING_PLAY",
    "BROADCAST_REPLAY_ORIGIN",
    "BROADCAST_STOP_PATTERN"
]);
const REPLAY_SKIP_REASON = "BROADCAST_REPLAY_SKIP";
const RESTART_KICK_REASON = "RESTART_KICK_WHISTLE";
const VAR_WAIT_REASON = "VAR_WAIT_SCREEN";
const VAR_ORIGIN_REASON = "VAR_INCIDENT_ORIGIN";
const SWEEP_ORIGIN_REASON = "SWEEP_CONTROVERSY_ORIGIN";
// 교차 대조에서 오탐으로 분류하는 장면 유형 집합 정의
const NOISE_CROSSCHECK_TYPES: ReadonlySet<string> = new Set([
    "ORDINARY_PLAY",
    "GOAL_NORMAL",
    "REPLAY_ONLY",
    "CROWD_OR_BENCH"
]);
// 교차 대조에서 실제 쟁점으로 분류하는 장면 유형 집합 정의
const ISSUE_CROSSCHECK_TYPES: ReadonlySet<string> = new Set([
    "FOUL_CONTEST",
    "VAR_REVIEW",
    "OFFSIDE_FLAG",
    "INJURY_STOPPAGE",
    "PROTEST_CONFRONTATION",
    "GOAL_DISALLOWED_SUSPECT",
    "FACE_STRIKE_OR_INJURY",
    "HANDBALL_APPEAL",
    "PENALTY_NON_CALL",
    "CARD_SEVERITY_REVIEW",
    "DELAY_OR_DISSENT_CARD"
]);
// 연속 반응·항의·부상 후속 장면을 묶는 교차 대조 유형 집합 정의
const AFTERMATH_CROSSCHECK_TYPES: ReadonlySet<string> = new Set([
    "PROTEST_CONFRONTATION",
    "INJURY_STOPPAGE",
    "GOAL_DISALLOWED_SUSPECT"
]);

// 후보에 저장된 유효한 사후 교차 대조 결과 추출
const crossCheck = (candidate: CandidateView): CrossCheckObservation | null =>
    crossCheckData(candidate.observation) ? candidate.observation : null;

// 일치 판정과 비쟁점 장면 유형이 충돌한 저장 응답 여부 확인
const contradictoryNoiseCrossCheck = (cc: CrossCheckObservation | null): boolean =>
    cc !== null && cc.verdict === "AGREE" && NOISE_CROSSCHECK_TYPES.has(cc.sceneType);

// 득점 취소 의심 중 점수 변화나 항의 없는 정상 세리머니 과승격 여부 확인
const celebrationOnlyDisallowed = (
    cc: CrossCheckObservation | null,
    hasScoreCue: boolean
): boolean => {
    if (!cc || cc.sceneType !== "GOAL_DISALLOWED_SUSPECT" || hasScoreCue) return false;
    return (
        cc.cues.includes("GOAL_CELEBRATION") &&
        !cc.cues.includes("SCORE_UNCHANGED_AFTER_GOAL") &&
        !cc.cues.includes("PLAYER_PROTEST") &&
        !cc.cues.includes("VAR_GRAPHIC")
    );
};

// 근접 경합 검토 구간을 판별하는 후보 분류 집합 정의
const DUEL_CATEGORIES: ReadonlySet<string> = new Set([
    "FOUL_CANDIDATE",
    "CONTACT",
    "PENALTY_AREA"
]);

// 공개 가능한 사건 평가기 판본 집합 정의
const INCIDENT_EVALUATORS: ReadonlySet<string> = new Set([
    "holding-criteria-v2",
    "pushing-criteria-v1",
    "tackle-criteria-v1",
    "handball-criteria-v1"
]);

// 공개 가능한 사건 평가 범위 집합 정의
const INCIDENT_SCOPES: ReadonlySet<string> = new Set([
    "HOLDING_ONLY",
    "PUSHING_ONLY",
    "TACKLE_ONLY",
    "HANDBALL_ONLY"
]);

// 공개 가능한 독립 평가 질문 집합 정의
const INCIDENT_QUESTIONS: ReadonlySet<string> = new Set([
    "offence",
    "risk",
    "restart",
    "disciplinary",
    "originalDecisionComparison",
    "varIntervention"
]);

// 에피소드 감지 사유 코드별 검토 보조 장면 구분표 정의
const EPISODE_KINDS: Readonly<Record<string, ReviewSceneKind>> = {
    HOLDING_EPISODE_DETECTED: "HOLDING_REVIEW",
    PUSHING_EPISODE_DETECTED: "PUSHING_REVIEW",
    TACKLE_EPISODE_DETECTED: "TACKLE_REVIEW",
    HANDBALL_EPISODE_DETECTED: "HANDBALL_REVIEW"
};

// 반칙 이름이 붙는 검토 장면 구분 모음 정의
const LABEL_KINDS: ReadonlySet<ReviewSceneKind> = new Set(Object.values(EPISODE_KINDS));

// 검토 보조 장면 구분별 중립 표시 기준 정의
type SceneSpec = Readonly<{
    // 화면에 표시할 장면 이름
    title: string;
    // 확정 판정이 아님을 명시한 구간 안내
    summary: string;
    // 함께 확인할 추천 규정 가이드 주제 목록
    topics: readonly ReviewGuideTopicId[];
    // 클립 증거가 있을 때의 선별 우선순위
    clipRank: number;
    // 정지 프레임만 있을 때의 선별 우선순위
    frameRank: number;
}>;

// 검토 보조 장면 구분별 중립 표시 기준표 정의
const SCENE_SPECS: Readonly<Record<ReviewSceneKind, SceneSpec>> = {
    CORNER_PATTERN: {
        title: "코너킥 관찰 장면",
        summary: "코너킥 출발 패턴이 관찰된 구간입니다. 관련 규정 기준으로 직접 확인해 보세요",
        topics: ["CORNER_RESTART", "FOUL_JUDGMENT", "RESTART_DECISION"],
        clipRank: 2,
        frameRank: 5
    },
    WHISTLE_STOP: {
        title: "휘슬·중단 전후 구간",
        summary:
            "휘슬 또는 경기 중단 단서가 포착된 구간입니다. 자동 반칙 판정이 아니므로 영상을 보며 직접 확인하세요",
        topics: ["FOUL_JUDGMENT", "RESTART_DECISION", "VAR_INTERVENTION"],
        clipRank: 1,
        frameRank: 4
    },
    DUEL_CONTACT: {
        title: "근접 경합 검토 구간",
        summary:
            "선수 간 근접 경합이나 접촉 가능성이 포착된 구간입니다. 자동 반칙 판정이 아니므로 규정 기준으로 직접 확인하세요",
        topics: ["FOUL_JUDGMENT", "RESTART_DECISION", "VAR_INTERVENTION"],
        clipRank: 0,
        frameRank: 3
    },
    HOLDING_REVIEW: {
        title: "잡기 경합 검토 후보",
        summary:
            "잡기 동작 가능성이 감지된 검토 후보 구간입니다. 자동 반칙 확정이 아니므로 규정 기준으로 직접 확인하세요",
        topics: ["FOUL_JUDGMENT", "RESTART_DECISION", "VAR_INTERVENTION"],
        clipRank: 0,
        frameRank: 3
    },
    PUSHING_REVIEW: {
        title: "밀기 경합 검토 후보",
        summary:
            "밀기 동작 가능성이 감지된 검토 후보 구간입니다. 자동 반칙 확정이 아니므로 정상 속도와 규정 기준으로 직접 확인하세요",
        topics: ["FOUL_JUDGMENT", "RESTART_DECISION", "VAR_INTERVENTION"],
        clipRank: 0,
        frameRank: 3
    },
    TACKLE_REVIEW: {
        title: "태클 경합 검토 후보",
        summary:
            "태클 동작 가능성이 감지된 검토 후보 구간입니다. 자동 반칙 확정이 아니므로 공 접촉 순서와 위험성을 직접 확인하세요",
        topics: ["FOUL_JUDGMENT", "RESTART_DECISION", "VAR_INTERVENTION"],
        clipRank: 0,
        frameRank: 3
    },
    HANDBALL_REVIEW: {
        title: "핸드볼 검토 후보",
        summary:
            "공과 팔의 근접 및 궤적 변화가 감지된 검토 후보 구간입니다. 자동 반칙 확정이 아니므로 고의성과 팔 위치를 직접 확인하세요",
        topics: ["FOUL_JUDGMENT", "RESTART_DECISION", "VAR_INTERVENTION"],
        clipRank: 0,
        frameRank: 3
    },
    MOTION_REVIEW: {
        title: "주요 경합·변화 구간",
        summary:
            "화면 변화가 크게 포착되어 직접 돌려볼 수 있는 구간입니다. 자동 반칙 판정이나 VAR 개입 판단이 아닙니다",
        topics: ["FOUL_JUDGMENT", "RESTART_DECISION", "VAR_INTERVENTION"],
        clipRank: 6,
        frameRank: 7
    },
    GOAL_REVIEW: {
        title: "득점 표시 뒤 점수 변화 없음",
        summary:
            "GOAL 표시가 나온 뒤 방송 점수 표시가 오르지 않은 구간입니다. 득점 취소 여부와 사유는 확인되지 않았으므로 영상을 보며 직접 확인하세요",
        topics: ["VAR_INTERVENTION", "FOUL_JUDGMENT", "RESTART_DECISION"],
        clipRank: -1,
        frameRank: -1
    }
};

// 점수가 올랐다가 되돌아간 득점 장면의 이름과 구간 안내 정의
const REVERT_TEXT: Readonly<Pick<SceneSpec, "title" | "summary">> = {
    title: "득점 표시 뒤 점수 되돌아감",
    summary:
        "GOAL 표시 뒤 방송 점수 표시가 올랐다가 되돌아간 구간입니다. 득점 취소 여부와 사유는 확인되지 않았으므로 영상을 보며 직접 확인하세요"
};

// 같은 순위 안에서 점수판이 보인 정도에 따른 선별 순서 정의
const LIVE_RANKS: Readonly<Record<LiveEvidence, number>> = {
    LIVE: 0,
    PARTIAL: 1,
    NONE: 2,
    NOT_OBSERVED: 0
};

// 외부 식별자의 고유 식별자 형식 검사 패턴 생성
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// 결과 조회 입력
export type ReportInput = Readonly<{
    // 업로드 소유자를 구별하는 익명 세션 식별자
    anonymousSessionId: string;
    // 분석 기록의 식별자
    analysisId: string;
}>;

// 분석 결과 조회 결과
export type ReportResult = AnalysisView | null | Readonly<{ kind: "INVALID_INPUT" }>;

// 분석 결과 의존성
export type ReportDependencies = Readonly<{
    // 유효 기한 계산에 사용하는 시계
    clock: Clock;
    // 기록을 조회하고 보존하는 저장소 기능
    repository: AnalysisResultStore;
}>;

// 대회요강 인용이 범주 평가와 같은 시즌과 규정 판본에 속하는지 확인
const bookClause = (item: RuleCitation, value: VarScopeEvaluation): boolean =>
    item.authority === "KLEAGUE" &&
    item.edition === value.season &&
    item.ruleId.startsWith(`${value.ruleVersionId}-`);

// 서버의 범위 평가만 공개하며 기존 판정 이력과 단순 장면 인식은 완료 근거에서 제외
const completedScope = (candidate: CandidateView): boolean => {
    // 후보에 연결한 영상 판독 범주 평가 읽음
    const value = candidate.varScopeEvaluation;
    // 범주 평가의 출처를 대조할 방송 단서 읽음
    const cue = candidate.broadcastCue;
    // 범주 평가의 완료 상태와 방송 단서 및 검증 규정 출처 일치 확인
    if (
        !value ||
        candidate.filter?.status === "EXCLUDED" ||
        !broadcastCueData(cue, candidate.startMs, candidate.endMs) ||
        value.kind !== "COMPETITION_VAR_SCOPE" ||
        value.status !== "COMPLETED" ||
        value.topic !== "GOAL_RELATED" ||
        value.included !== true ||
        value.provenance?.origin !== "VIDEO_CUE_AND_COMPETITION_RULES" ||
        value.provenance.evaluatorVersion !== "competition-var-scope-v1" ||
        value.provenance.cueMethod !== cue.method ||
        value.provenance.cueStartMs !== cue.startMs ||
        value.provenance.cueEndMs !== cue.endMs ||
        !/^[0-9a-f]{64}$/.test(value.provenance.sourceSha256) ||
        !/^[0-9a-f]{64}$/.test(value.provenance.ruleDocumentSha256) ||
        !Array.isArray(value.citations) ||
        value.citations.length === 0 ||
        !Array.isArray(value.delegations) ||
        !Array.isArray(value.evidenceIds) ||
        value.evidenceIds.length === 0 ||
        !Array.isArray(value.notAssessed) ||
        !VAR_SCOPE_NOT_ASSESSED.every((item) => value.notAssessed.includes(item))
    ) {
        // 검증 요건을 충족하지 못한 범주 결과의 공개 불가 반환
        return false;
    }
    // 현재 후보의 영상 클립 증거 식별자 집합 생성
    const clips = new Set(
        (candidate.evidence ?? [])
            .filter((item) => item.kind === "CLIP")
            .map((item) => item.evidenceId)
    );
    // 실제 클립 근거와 같은 대회 시즌 규정 인용 및 위임 조항의 일치 여부 반환
    return (
        value.evidenceIds.every((id) => clips.has(id)) &&
        value.citations.every((item) => bookClause(item, value)) &&
        value.delegations.every((item) => bookClause(item, value))
    );
};

// 완료된 자동 판정의 공개 조건 확인
const completedAutomatic = (candidate: CandidateView): boolean => {
    // 후보에 연결한 자동 반칙 평가 읽음
    const value = candidate.automaticJudgment;
    // 자동 밀기 평가의 완료 결론과 검증 생산자 및 규정 계약 확인
    if (
        !value ||
        value.kind !== "AUTOMATIC_PUSHING" ||
        value.status !== "COMPLETED" ||
        value.evaluatorVersion !== AUTOMATIC_REVIEW_VERSION ||
        value.candidateIndex !== candidate.index ||
        !/^[a-f0-9]{64}$/.test(value.sourceSha256) ||
        !value.producer?.methodId ||
        !value.producer.version ||
        !/^[a-f0-9]{64}$/.test(value.producer.validationReportSha256) ||
        value.rule?.verificationStatus !== "VERIFIED" ||
        !UUID.test(value.rule.id) ||
        !UUID.test(value.rule.matchId) ||
        candidate.filter?.status === "EXCLUDED" ||
        !value.result ||
        !["FOUL", "NO_FOUL"].includes(value.result.decision) ||
        !value.result.restart ||
        value.result.restart === "UNKNOWN" ||
        value.result.disciplinary === null ||
        value.result.inconclusiveReason !== null ||
        value.result.varAssessment !== null ||
        !Array.isArray(value.result.citations) ||
        !value.result.citations.length ||
        !value.result.citations.some(
            (citation) =>
                citation.authority === "IFAB" &&
                `ifab-${citation.edition}` === value.rule.ifabVersionId
        ) ||
        !Array.isArray(value.notAssessed) ||
        !AUTOMATIC_NOT_ASSESSED.every((item) => value.notAssessed.includes(item)) ||
        !Array.isArray(value.evidenceIds) ||
        !value.evidenceIds.length
    ) {
        // 완료 공개 요건을 충족하지 못한 자동 판단 제외 반환
        return false;
    }
    // 공개할 증거 식별자와 파일 종류의 조회표 생성
    const evidence = new Map(
        (candidate.evidence ?? []).map((item) => [item.evidenceId, item.kind])
    );
    // 모든 증거가 존재하며 영상 클립 근거도 포함되었는지 반환
    return (
        value.evidenceIds.every((id) => evidence.has(id)) &&
        value.evidenceIds.some((id) => evidence.get(id) === "CLIP")
    );
};

// 공개 가능한 규정 인용 한 건의 필수 필드 검증과 투영
const citationEntry = (item: unknown): RuleCitation | null => {
    // 일반 객체가 아닌 인용 항목 제외
    if (!item || typeof item !== "object" || Array.isArray(item)) {
        return null;
    }
    // 인용 원자료의 속성 참조
    const raw = item as Record<string, unknown>;
    // 필수 규정 인용 필드 형식 확인
    if (
        typeof raw.ruleId !== "string" ||
        raw.ruleId.length === 0 ||
        typeof raw.ruleRevision !== "number" ||
        typeof raw.ruleContentSha256 !== "string" ||
        typeof raw.authority !== "string" ||
        typeof raw.edition !== "string" ||
        typeof raw.law !== "string" ||
        typeof raw.section !== "string" ||
        typeof raw.relevance !== "string" ||
        typeof raw.quoteSnapshot !== "string" ||
        (raw.sourcePage !== null && typeof raw.sourcePage !== "string")
    ) {
        return null;
    }
    // 허용된 규정 인용 필드만 복사하여 반환
    return {
        ruleId: raw.ruleId,
        ruleRevision: raw.ruleRevision,
        ruleContentSha256: raw.ruleContentSha256,
        authority: raw.authority as RuleCitation["authority"],
        edition: raw.edition,
        law: raw.law,
        section: raw.section,
        relevance: raw.relevance as RuleCitation["relevance"],
        quoteSnapshot: raw.quoteSnapshot,
        sourcePage: raw.sourcePage,
        ...(raw.sourceUrl !== undefined
            ? { sourceUrl: typeof raw.sourceUrl === "string" ? raw.sourceUrl : null }
            : {})
    };
};

// 질문별 완료 결론 값의 형식 확인과 공개 투영
const conclusionValue = (
    question: IncidentQuestion,
    raw: unknown
): PublicIncidentConclusion["value"] | null => {
    // 비어 있는 결론 값 제외
    if (raw === null || raw === undefined) {
        return null;
    }
    // 경기 재개 질문의 재개 방식과 수혜 팀 구조 확인
    if (question === "restart") {
        if (typeof raw !== "object" || Array.isArray(raw)) {
            return null;
        }
        const entry = raw as Record<string, unknown>;
        if (
            (entry.type !== "DIRECT_FREE_KICK" && entry.type !== "PENALTY_KICK") ||
            typeof entry.beneficiaryTeamId !== "string" ||
            entry.beneficiaryTeamId.length === 0
        ) {
            return null;
        }
        return {
            type: entry.type,
            beneficiaryTeamId: entry.beneficiaryTeamId
        };
    }
    // 문자열 결론 값의 비어 있지 않음 확인
    if (typeof raw !== "string" || raw.length === 0) {
        return null;
    }
    // 검증된 문자열 결론 값 반환
    return raw as PublicIncidentConclusion["value"];
};

// 완료된 질문 결론 한 건의 공개 가능 조건 확인과 비공개 필드 제거
const conclusionEntry = (item: unknown): PublicIncidentConclusion | null => {
    // 일반 객체가 아닌 결론 항목 제외
    if (!item || typeof item !== "object" || Array.isArray(item)) {
        return null;
    }
    // 결론 원자료의 속성 참조
    const raw = item as Record<string, unknown>;
    // 질문 식별자와 근거 및 인용 배열 존재 확인
    if (
        typeof raw.question !== "string" ||
        !INCIDENT_QUESTIONS.has(raw.question) ||
        !Array.isArray(raw.evidenceIds) ||
        raw.evidenceIds.length === 0 ||
        !raw.evidenceIds.every((id) => typeof id === "string" && id.length > 0) ||
        !Array.isArray(raw.citations) ||
        raw.citations.length === 0
    ) {
        return null;
    }
    // 질문별 완료 결론 값 검증
    const question = raw.question as IncidentQuestion;
    const value = conclusionValue(question, raw.value);
    if (value === null) {
        return null;
    }
    // 모든 규정 인용의 유효성 확인과 투영
    const citations: RuleCitation[] = [];
    for (const citation of raw.citations) {
        const entry = citationEntry(citation);
        if (!entry) {
            return null;
        }
        citations.push(entry);
    }
    // 허용된 공개 질문 결론 필드만 반환
    return {
        question,
        value,
        evidenceIds: [...(raw.evidenceIds as readonly string[])],
        citations
    };
};

// 질문별 사건 평가 한 건의 공개 계약 확인과 비공개 진단 필드 제거
const incidentEntry = (item: unknown): PublicIncidentEvaluation | null => {
    // 일반 객체가 아닌 평가 항목 제외
    if (!item || typeof item !== "object" || Array.isArray(item)) {
        return null;
    }
    // 평가 원자료의 속성 참조
    const raw = item as Record<string, unknown>;
    // 필수 스키마와 평가기 판본과 범위와 식별자 및 목록 확인
    if (
        raw.schemaVersion !== "incident-evaluation-v1" ||
        typeof raw.evaluatorVersion !== "string" ||
        !INCIDENT_EVALUATORS.has(raw.evaluatorVersion) ||
        typeof raw.scope !== "string" ||
        !INCIDENT_SCOPES.has(raw.scope) ||
        typeof raw.incidentId !== "string" ||
        raw.incidentId.length === 0 ||
        typeof raw.actionId !== "string" ||
        raw.actionId.length === 0 ||
        (raw.ruleVersionId !== null &&
            (typeof raw.ruleVersionId !== "string" || raw.ruleVersionId.length === 0)) ||
        !Array.isArray(raw.conclusions) ||
        raw.conclusions.length === 0 ||
        !Array.isArray(raw.notAssessed) ||
        !raw.notAssessed.every((item) => typeof item === "string" && INCIDENT_QUESTIONS.has(item))
    ) {
        return null;
    }
    // 모든 질문 결론의 완료 요건 확인과 투영
    const conclusions: PublicIncidentConclusion[] = [];
    for (const conclusion of raw.conclusions) {
        const entry = conclusionEntry(conclusion);
        if (!entry) {
            return null;
        }
        conclusions.push(entry);
    }
    // 비공개 진단과 원시 점수를 제외하고 공개 사건 평가 필드만 반환
    return {
        schemaVersion: "incident-evaluation-v1",
        evaluatorVersion: raw.evaluatorVersion as IncidentEvaluatorVersion,
        scope: raw.scope as IncidentScope,
        incidentId: raw.incidentId,
        actionId: raw.actionId,
        ruleVersionId: raw.ruleVersionId,
        conclusions,
        notAssessed: [...(raw.notAssessed as readonly IncidentQuestion[])]
    };
};

// 완료된 질문별 사건 규정 평가의 공개 가능 항목 선별
export const completedIncidents = (
    candidate: CandidateView
): readonly PublicIncidentEvaluation[] => {
    // 제외 후보이거나 사건 평가 목록이 비어 있으면 빈 목록 반환
    if (
        candidate.filter?.status === "EXCLUDED" ||
        !Array.isArray(candidate.incidentEvaluations) ||
        candidate.incidentEvaluations.length === 0
    ) {
        return [];
    }
    // 공개 계약과 완료 결론 조건을 충족한 평가만 선별
    return candidate.incidentEvaluations.flatMap((item) => {
        const entry = incidentEntry(item);
        return entry ? [entry] : [];
    });
};

// 후보에 포함된 중립 분류 코드 추출
const sceneCategory = (candidate: CandidateView): string | null => {
    // 확장 메타데이터의 문자열 분류값 읽음
    const raw = (candidate as CandidateView & Readonly<{ category?: unknown }>).category;
    // 문자열이면 대문자로 정규화하여 반환
    return typeof raw === "string" ? raw.trim().toUpperCase() : null;
};

// 후보의 필터 영역에 담긴 확장 사유 코드 목록 추출
const filterReasonList = (candidate: CandidateView): readonly string[] => {
    // 필터 원자료 참조
    const filter = candidate.filter as
        | (CandidateView["filter"] & Readonly<{ reasons?: unknown }>)
        | undefined;
    // 필터가 없으면 빈 목록 반환
    if (!filter) {
        return [];
    }
    // 필터의 사유 코드와 확장 사유 목록 수집
    const extra = Array.isArray(filter.reasons)
        ? filter.reasons.filter((item): item is string => typeof item === "string")
        : [];
    // 대문자로 정규화한 필터 사유 목록 반환
    return [...(filter.reasonCodes ?? []), ...extra].map((item) => item.trim().toUpperCase());
};

// 에피소드 감지 사유 코드나 분류에 대응하는 검토 장면 구분 조회
const episodeKind = (
    reasons: readonly string[],
    category: string | null
): ReviewSceneKind | null => {
    // 사유 코드 목록에서 지원하는 에피소드 구분 탐색
    for (const reason of reasons) {
        if (Object.hasOwn(EPISODE_KINDS, reason)) {
            return EPISODE_KINDS[reason]!;
        }
    }
    // 후보 분류 코드에서 지원하는 에피소드 구분 확인
    if (category !== null && Object.hasOwn(EPISODE_KINDS, category)) {
        return EPISODE_KINDS[category]!;
    }
    // 일치하는 에피소드 구분 없음 반환
    return null;
};

// 판본 3 실측 지표에서 저장된 반칙 가설의 정지·걷기·단발 오탐 여부 확인
const plausibleAction = (reason: string, candidate: CandidateView): boolean => {
    const metric = candidate.sceneMetric;
    // 선수 키 실측이 없는 기존 시험 표본과 구판 자료는 그대로 유지
    if (!metric || typeof metric.avgHeight !== "number" || metric.avgHeight <= 0) {
        return true;
    }
    const close = typeof metric.hypCloseFrames === "number" ? metric.hypCloseFrames : 0;
    const speed = typeof metric.hypSpeedRatio === "number" ? metric.hypSpeedRatio : 0;
    const duration = typeof metric.hypDurationMs === "number" ? metric.hypDurationMs : 0;
    if (reason === "HOLDING_EPISODE_DETECTED") {
        // 나란히 달린 쌍과 구분하도록 막힘이나 직후의 넘어짐이나 직후의 휘슬이 있을 때만 인정
        const blocked = (metric.holdImpededFrames ?? 0) > 0;
        const followed =
            (metric.holdFallFrames ?? 0) >= 2 || typeof metric.holdWhistleMs === "number";
        return close >= 3 && duration >= 300 && (blocked || (speed >= 0.7 && followed));
    }
    if (reason === "PUSHING_EPISODE_DETECTED") {
        if (typeof metric.hypPushExtFrames === "number" && metric.hypPushExtFrames < 1) {
            return false;
        }
        return close >= 2 && speed >= 0.7 && duration >= 150;
    }
    if (reason === "TACKLE_EPISODE_DETECTED") {
        const lasting = metric.hypCount >= 3 && duration >= 200;
        // 태클은 공을 향한 도전이므로 같은 두 선수의 발 근처에서 공이 측정된 경우만 인정
        if (metric.hypMinBallDist !== undefined) {
            return lasting && metric.hypMinBallDist !== null && metric.hypMinBallDist <= 90;
        }
        const ballNear = typeof metric.minBallDist === "number" && metric.minBallDist <= 90;
        const tilted = typeof metric.maxTilt === "number" && metric.maxTilt >= 25;
        return lasting && (ballNear || tilted || speed >= 0.75);
    }
    return true;
};

// 그라운드 히트맵의 낙상 또는 공 경합 사유 보유 여부 확인
const hotspotMark = (candidate: CandidateView): boolean =>
    (candidate.reasons ?? []).some((item) =>
        HOTSPOT_DUEL_REASONS.has(item.trim().toUpperCase())
    );

// 후보의 중계 편집 역추적 사유 보유 여부 확인
const editorialMark = (candidate: CandidateView): boolean =>
    (candidate.reasons ?? []).some((item) =>
        EDITORIAL_REASONS.has(item.trim().toUpperCase())
    );

// 후보의 휘슬 시각 또는 휘슬 사유 보유 여부 확인
const whistleMark = (candidate: CandidateView): boolean =>
    typeof candidate.whistleMs === "number" ||
    (candidate.reasons ?? []).some((item) => WHISTLE_REASONS.has(item.trim().toUpperCase()));

// 편집 역추적 후보가 실제 휘슬·낙상·근접 접촉 근거를 동반하는지 확인
const corroboratedEditorial = (candidate: CandidateView): boolean => {
    const reasons = (candidate.reasons ?? []).map((item) => item.trim().toUpperCase());
    if (
        (reasons.includes("BROADCAST_VAR_OVERLAY") && !reasons.includes(VAR_WAIT_REASON)) ||
        reasons.includes("PENALTY_PRECEDING_PLAY")
    ) {
        return true;
    }
    if (
        !reasons.includes("BROADCAST_REPLAY_ORIGIN") &&
        !reasons.includes("BROADCAST_STOP_PATTERN")
    ) {
        return false;
    }
    const metric = candidate.sceneMetric;
    return (
        whistleMark(candidate) ||
        (metric?.closeContactFrames ?? 0) >= 2 ||
        (metric?.contactFallFrames ?? 0) >= 2 ||
        hotspotMark(candidate)
    );
};

// 정밀 관측 전이지만 강한 낙상·충돌 열점으로 남은 후보 여부 확인
const unobservedFallHotspot = (candidate: CandidateView): boolean => {
    if (candidate.sceneMetric != null) return false;
    const reasons = (candidate.reasons ?? []).map((item) => item.trim().toUpperCase());
    return (
        reasons.includes("PITCH_HOTSPOT_FALL") &&
        reasons.includes("PITCH_HOTSPOT_CLASH") &&
        reasons.includes("LOCAL_OBSERVER_EVIDENCE_REQUIRED")
    );
};

// 관측과 휘슬·낙상 근거가 모두 없는 단순 편집 역추적 후보 여부 확인
const emptyBareEditorial = (candidate: CandidateView): boolean => {
    const reasons = (candidate.reasons ?? []).map((item) => item.trim().toUpperCase());
    if (
        !reasons.includes("BROADCAST_REPLAY_ORIGIN") &&
        !reasons.includes("BROADCAST_STOP_PATTERN")
    ) {
        return false;
    }
    if (
        reasons.includes("BROADCAST_VAR_OVERLAY") ||
        reasons.includes("PENALTY_PRECEDING_PLAY")
    ) {
        return false;
    }
    return !corroboratedEditorial(candidate) && (candidate.sceneMetric?.obsCount ?? 0) === 0;
};

// 후보의 중립 메타데이터로 검토 보조 장면 구분 판별
const sceneKind = (candidate: CandidateView): ReviewSceneKind => {
    // 사유 코드 목록을 대문자로 정규화
    const reasons = (candidate.reasons ?? []).map((item) => item.trim().toUpperCase());
    // 필터 사유 코드 목록과 후보 중립 분류 코드 읽음
    const filterReasons = filterReasonList(candidate);
    const category = sceneCategory(candidate);
    // 실측 오탐 기준을 통과한 잡기 밀기 태클 핸드볼 에피소드 사유 우선 분류
    const validReasons = [...reasons, ...filterReasons].filter(
        (reason) => !Object.hasOwn(EPISODE_KINDS, reason) || plausibleAction(reason, candidate)
    );
    const validCategory =
        category !== null &&
        (!Object.hasOwn(EPISODE_KINDS, category) || plausibleAction(category, candidate))
            ? category
            : null;
    const episode = episodeKind(validReasons, validCategory);
    if (episode !== null) {
        return episode;
    }
    // 관찰된 코너킥 패턴 분류
    if (
        candidate.sceneEvent?.kind === "CORNER_KICK" &&
        candidate.sceneEvent.status === "OBSERVED"
    ) {
        // 코너킥 관찰 구분 반환
        return "CORNER_PATTERN";
    }
    // 피치 보정 실측이 원거리(2.2m 초과)로 확인된 비접촉 2D 착시 쌍 여부 판별
    const metric = candidate.sceneMetric;
    const whistlePresent = whistleMark(candidate);
    const hasEditorial = editorialMark(candidate);
    const isRestartKick = reasons.includes(RESTART_KICK_REASON);
    // 재개 킥 휘슬만 있고 역추적·유효 동작 가설이 없는 후보는 후순위로 강등
    if (isRestartKick && !hasEditorial) {
        return "MOTION_REVIEW";
    }
    // 앞선 반칙 원장면으로 역추적된 VAR 대기 화면 후보는 강등
    if (reasons.includes(VAR_WAIT_REASON)) {
        return "MOTION_REVIEW";
    }
    const pitchFar =
        typeof metric?.minPitchDistM === "number" &&
        Number.isFinite(metric.minPitchDistM) &&
        metric.minPitchDistM > 2.2;
    // 중계 편집 역추적 후보는 뒷받침 근거 유무에 따라 경합·중단·화면 변화로 구분
    if (hasEditorial) {
        if (emptyBareEditorial(candidate)) {
            return "MOTION_REVIEW";
        }
        if (!corroboratedEditorial(candidate)) {
            return "WHISTLE_STOP";
        }
        const hasClose =
            !pitchFar &&
            ((typeof metric?.closeContactFrames === "number" && metric.closeContactFrames >= 2) ||
                (metric?.contactFallFrames ?? 0) >= 2 ||
                hotspotMark(candidate));
        return hasClose ? "DUEL_CONTACT" : "WHISTLE_STOP";
    }
    // 그라운드 히트맵 후보는 접촉·넘어짐 실측이 있거나 미관측 강한 낙상 충돌일 때 경합으로 승격
    if (hotspotMark(candidate)) {
        if (!pitchFar) {
            if (typeof metric?.closeContactFrames === "number") {
                if (metric.closeContactFrames >= 2) {
                    return "DUEL_CONTACT";
                }
                // 근접 접촉 뒤 1초 안의 넘어짐이 두 프레임 이상 실측된 후보 승격
                if ((metric.contactFallFrames ?? 0) >= 2) {
                    return "DUEL_CONTACT";
                }
            } else if ((metric?.obsCount ?? 0) > 0 || unobservedFallHotspot(candidate)) {
                // 동시성 실측이 없는 관측 후보와 미관측 강한 낙상 충돌 열점 유지
                return "DUEL_CONTACT";
            }
        }
        // 접촉 근거 없는 휘슬 동반 열점은 경합이 아닌 휘슬 중단으로 분류
        if (whistlePresent) {
            return "WHISTLE_STOP";
        }
        return "MOTION_REVIEW";
    }
    // 휘슬 또는 중단 단서 사유 포함 여부 확인
    if (whistlePresent) {
        // 휘슬 중단 구분 반환
        return "WHISTLE_STOP";
    }
    // 판본 3 실측 영상에서 반칙 동작과 휘슬이 모두 없는 단순 근접 잡음은 화면 변화로 강등
    const v3Noise = metric != null && typeof metric.avgHeight === "number" && metric.avgHeight > 0;
    if (
        !v3Noise &&
        !pitchFar &&
        (reasons.some((reason) => DUEL_REASONS.has(reason)) ||
            (category !== null && DUEL_CATEGORIES.has(category)))
    ) {
        // 근접 경합 구분 반환
        return "DUEL_CONTACT";
    }
    // 기본 화면 변화 검토 구분 반환
    return "MOTION_REVIEW";
};

// 에피소드 감지 사유 코드별 공개 동작 이름 표 정의
const ACTION_TAGS: Readonly<Record<string, "HOLDING" | "PUSHING" | "TACKLE" | "HANDBALL">> = {
    HOLDING_EPISODE_DETECTED: "HOLDING",
    PUSHING_EPISODE_DETECTED: "PUSHING",
    TACKLE_EPISODE_DETECTED: "TACKLE",
    HANDBALL_EPISODE_DETECTED: "HANDBALL"
};

// 기존 쌍 관측이 하나도 없는 후보에 쓸 빈 장면 지표 정의
const BLANK_METRIC: SceneMetricSnapshot = {
    obsCount: 0,
    hypCount: 0,
    minMs: null,
    maxMs: null,
    minGap: null,
    minWrist: null,
    minElbow: null,
    maxTilt: null,
    maxSpeed: null,
    minBallDist: null,
    maxBallDeflect: null
};

// 접촉 지표의 채워진 다섯 값만 기존 장면 지표에 덮은 후보 생성
const contactView = (candidate: CandidateView): CandidateView => {
    const contact = candidate.contactMetric;
    if (!contact) {
        return candidate;
    }
    const base = candidate.sceneMetric ?? BLANK_METRIC;
    return {
        ...candidate,
        sceneMetric: {
            ...base,
            closeContactFrames: contact.closeContactFrames ?? base.closeContactFrames ?? null,
            contactFallFrames: contact.contactFallFrames ?? base.contactFallFrames ?? null,
            contactMinMs: contact.contactMinMs ?? base.contactMinMs ?? null,
            contactMaxMs: contact.contactMaxMs ?? base.contactMaxMs ?? null,
            minPitchDistM: contact.minPitchDistM ?? base.minPitchDistM ?? null
        }
    };
};

// 후보와 시간이 겹치는 완료 득점 선별
const crossedGoals = (
    candidate: CandidateView,
    goals: readonly CandidateView[]
): readonly CandidateView[] =>
    goals.filter(
        (goal) => goal.endMs >= candidate.startMs && goal.startMs <= candidate.endMs
    );

// 득점 그래픽이 사라진 뒤 같은 득점의 세리머니와 리플레이로 보는 시간 정의
const GOAL_REPLAY_MS = 15000;

// 휘슬 없이 득점 그래픽 뒤에 시작해 같은 득점의 리플레이로 보는 후보 여부 확인
const goalReplay = (candidate: CandidateView, goals: readonly CandidateView[]): boolean =>
    !whistleMark(candidate) &&
    goals.some(
        (goal) =>
            goal.id !== candidate.id &&
            goal.broadcastCue != null &&
            candidate.startMs >= goal.broadcastCue.startMs &&
            candidate.startMs <= goal.broadcastCue.endMs + GOAL_REPLAY_MS
    );

// 득점 구간과의 선후를 가르는 휘슬 또는 첫 근접 시각 선택
const decisionMs = (candidate: CandidateView): number | null => {
    if (typeof candidate.whistleMs === "number") {
        return candidate.whistleMs;
    }
    const contact = candidate.contactMetric;
    // 근접 표본이 없으면 앞섰다고 볼 근거가 없으므로 빈 값 반환
    return (contact?.closeContactFrames ?? 0) >= 1 ? (contact?.contactMinMs ?? null) : null;
};

// 판단 시각이 겹친 모든 득점보다 앞서고 겹침이 득점마다 후보 길이의 절반 이하인지 확인
const goalAhead = (candidate: CandidateView, crossed: readonly CandidateView[]): boolean => {
    const moment = decisionMs(candidate);
    const length = candidate.endMs - candidate.startMs;
    return (
        moment !== null &&
        crossed.every((goal) => {
            const shared =
                Math.min(goal.endMs, candidate.endMs) - Math.max(goal.startMs, candidate.startMs);
            return moment < goal.startMs && shared * 2 <= length;
        })
    );
};

// 후보 사유에서 화면에 쓸 만한 동작 이름만 모음
const sceneActions = (candidate: CandidateView) => [
    ...new Set(
        (candidate.reasons ?? [])
            .map((item) => item.trim().toUpperCase())
            .filter(
                (reason) =>
                    Object.hasOwn(ACTION_TAGS, reason) && plausibleAction(reason, candidate)
            )
            .map((reason) => ACTION_TAGS[reason]!)
    )
];

// 잡기로만 이름 붙인 장면의 잡기 쌍 지표 읽음
// 다른 쌍의 휘슬과 넘어짐과 위치가 섞이지 않도록 장면 전체 지표 대신 사용
const holdMetric = (candidate: CandidateView) => {
    const actions = sceneActions(candidate);
    const metric = candidate.sceneMetric;
    return actions.length === 1 &&
        actions[0] === "HOLDING" &&
        metric?.holdWhistleMs !== undefined
        ? metric
        : null;
};

// 후보의 비공개 측정 요약과 휘슬 및 득점 중첩 여부를 중립 관찰 단서로 변환
const sceneCues = (
    candidate: CandidateView,
    goals: readonly CandidateView[],
    isGoal: boolean
): SceneCues | undefined => {
    const metric = candidate.sceneMetric;
    const reasons = (candidate.reasons ?? []).map((item) => item.trim().toUpperCase());
    const actions = sceneActions(candidate);
    const hold = isGoal ? null : holdMetric(candidate);
    const whistleMs = hold ? hold.holdWhistleMs : candidate.whistleMs;
    const whistlePresent = typeof whistleMs === "number";
    const contactTracked = typeof metric?.closeContactFrames === "number";
    const contactActive = contactTracked && (metric?.closeContactFrames ?? 0) > 0;
    // 동시성 실측이 있을 때는 근접 프레임의 실제 큰 기울기가 동반된 경우만 낙상 단서 인정
    const fallDetected = hold
        ? (hold.holdFallFrames ?? 0) >= 2
        : reasons.includes("PITCH_HOTSPOT_FALL") &&
          (!contactTracked ||
              (typeof metric?.contactMaxTilt === "number" && metric.contactMaxTilt >= 32));
    const hotspotDuel =
        reasons.includes("PITCH_HOTSPOT_BALL_DUEL") || reasons.includes("PITCH_HOTSPOT_CLASH");
    const varOverlay = reasons.includes("BROADCAST_VAR_OVERLAY");
    const precedingPenalty = reasons.includes("PENALTY_PRECEDING_PLAY");
    const replayedOrigin = reasons.includes("BROADCAST_REPLAY_ORIGIN");
    const stoppagePattern = reasons.includes("BROADCAST_STOP_PATTERN");
    const cc = crossCheck(candidate);
    const validCc =
        cc && !contradictoryNoiseCrossCheck(cc) && !celebrationOnlyDisallowed(cc, isGoal)
            ? cc
            : null;
    // 휘슬 뒤 득점과 리플레이 및 짧은 꼬리 겹침은 득점 직전 전개에서 제외
    const candLength = Math.max(0, candidate.endMs - candidate.startMs);
    const minOverlap = Math.min(3000, Math.round(candLength * 0.5));
    const nearGoal =
        !isGoal &&
        crossedGoals(candidate, goals).some((goal) => {
            if (typeof candidate.whistleMs === "number" && goal.startMs > candidate.whistleMs) {
                return false;
            }
            if (goalReplay(candidate, [goal])) {
                return false;
            }
            if (goal.broadcastCue != null && candidate.startMs >= goal.broadcastCue.startMs) {
                return false;
            }
            const overlap =
                Math.min(goal.endMs, candidate.endMs) - Math.max(goal.startMs, candidate.startMs);
            return overlap >= minOverlap || goalAhead(candidate, [goal]);
        });
    // 실제 관측·휘슬·동작·그라운드 단서가 하나도 없으면 빈 값 반환
    if (
        !metric &&
        !whistlePresent &&
        actions.length === 0 &&
        !nearGoal &&
        !fallDetected &&
        !hotspotDuel &&
        !varOverlay &&
        !precedingPenalty &&
        !replayedOrigin &&
        !stoppagePattern &&
        !validCc
    ) {
        return undefined;
    }
    const scopedAction = actions.length > 0;
    const minMs =
        scopedAction && typeof metric?.hypMinMs === "number"
            ? metric.hypMinMs
            : contactActive && typeof metric?.contactMinMs === "number"
              ? metric.contactMinMs
              : typeof metric?.minMs === "number"
                ? metric.minMs
                : undefined;
    const maxMs =
        scopedAction && typeof metric?.hypMaxMs === "number"
            ? metric.hypMaxMs
            : contactActive && typeof metric?.contactMaxMs === "number"
              ? metric.contactMaxMs
              : typeof metric?.maxMs === "number"
                ? metric.maxMs
                : undefined;
    const durationMs =
        minMs !== undefined && maxMs !== undefined && maxMs >= minMs ? maxMs - minMs : undefined;
    // 잡기 전 휘슬이 섞인 횟수를 잡기 직후 휘슬의 횟수로 표시하지 않음
    const counted = !hold || candidate.whistleMs === hold.holdWhistleMs;
    const whistleCount =
        counted && typeof candidate.whistleCount === "number" && candidate.whistleCount > 0
            ? candidate.whistleCount
            : whistlePresent
              ? 1
              : undefined;
    const height = typeof metric?.avgHeight === "number" && metric.avgHeight > 0 ? metric.avgHeight : null;
    const handClose =
        typeof metric?.minWristRatio === "number"
            ? metric.minWristRatio <= 0.16
            : typeof metric?.minWrist === "number"
              ? metric.minWrist <= 18
              : undefined;
    // 표지가 붙은 쌍의 공 거리가 집계된 동작 장면은 다른 선수의 속도와 공 거리를 섞지 않음
    const ownPair = scopedAction && metric?.hypMinBallDist !== undefined;
    const fastMotion =
        ownPair && typeof metric?.hypSpeedRatio === "number"
            ? metric.hypSpeedRatio >= 1.5
            : height !== null && typeof metric?.maxCompSpeed === "number"
              ? metric.maxCompSpeed / height >= 1.5
              : typeof metric?.maxSpeed === "number"
                ? metric.maxSpeed >= 230
                : undefined;
    const ballLimit = height !== null ? Math.max(90, height * 1.4) : 90;
    const ballDistance = ownPair ? metric?.hypMinBallDist : metric?.minBallDist;
    const ballNearby = typeof ballDistance === "number" ? ballDistance <= ballLimit : undefined;
    // 동시 근접 프레임이 추적되면 원거리 단독 기울기 대신 근접 프레임 기울기만 사용
    const peakTilt =
        scopedAction && typeof metric?.hypMaxTilt === "number"
            ? metric.hypMaxTilt
            : contactTracked
              ? (metric?.contactMaxTilt ?? undefined)
              : metric?.maxTilt;
    const rawPitchDist = hold
        ? (hold.holdPitchDistM ?? null)
        : contactActive &&
            typeof metric?.contactMinPitchDistM === "number" &&
            Number.isFinite(metric.contactMinPitchDistM)
          ? metric.contactMinPitchDistM
          : typeof metric?.minPitchDistM === "number" && Number.isFinite(metric.minPitchDistM)
            ? metric.minPitchDistM
            : null;
    const pitchDistanceM =
        rawPitchDist !== null ? Math.round(rawPitchDist * 10) / 10 : undefined;
    const margin = hold
        ? (hold.holdBoxMarginM ?? null)
        : contactActive &&
            typeof metric?.contactBoxMarginM === "number" &&
            Number.isFinite(metric.contactBoxMarginM)
          ? metric.contactBoxMarginM
          : typeof metric?.minBoxMarginM === "number" && Number.isFinite(metric.minBoxMarginM)
            ? metric.minBoxMarginM
            : null;
    const penaltyArea: SceneCues["penaltyArea"] =
        margin === null
            ? undefined
            : margin <= -0.5
              ? "INSIDE_BOX"
              : margin <= 0.5
                ? "BOX_LINE"
                : "OUTSIDE_BOX";
    const boxMarginM =
        penaltyArea === "OUTSIDE_BOX" && margin !== null
            ? Math.round(margin * 10) / 10
            : undefined;
    return {
        ...(minMs !== undefined ? { startMs: minMs } : {}),
        ...(maxMs !== undefined ? { endMs: maxMs } : {}),
        ...(durationMs !== undefined ? { durationMs } : {}),
        ...(metric && metric.obsCount > 0 ? { frameCount: metric.obsCount } : {}),
        ...(actions.length > 0 && metric && metric.hypCount > 0
            ? { actionFrames: metric.hypCount }
            : {}),
        ...(actions.length > 0 ? { actions } : {}),
        ...(typeof metric?.minGap === "number" ? { bodyOverlap: metric.minGap <= 2 } : {}),
        ...(handClose !== undefined ? { handClose } : {}),
        ...(typeof metric?.minElbow === "number" ? { armBent: metric.minElbow <= 55 } : {}),
        ...(typeof peakTilt === "number" && peakTilt >= 18
            ? { torsoTiltDeg: Math.round(peakTilt) }
            : {}),
        ...(fastMotion !== undefined ? { fastMotion } : {}),
        ...(ballNearby !== undefined ? { ballNearby } : {}),
        ...((ballNearby === true || actions.includes("HANDBALL")) &&
        typeof metric?.maxBallDeflect === "number" &&
        metric.maxBallDeflect >= 20
            ? { ballDeflectDeg: Math.round(metric.maxBallDeflect) }
            : {}),
        ...(whistleCount !== undefined ? { whistleCount } : {}),
        ...(typeof whistleMs === "number" ? { whistleMs } : {}),
        ...(nearGoal ? { nearGoal: true } : {}),
        ...(fallDetected ? { fallDetected: true } : {}),
        ...(hotspotDuel ? { hotspotDuel: true } : {}),
        ...(pitchDistanceM !== undefined ? { pitchDistanceM } : {}),
        ...(penaltyArea !== undefined ? { penaltyArea } : {}),
        ...(boxMarginM !== undefined ? { boxMarginM } : {}),
        ...(varOverlay ? { varOverlay: true } : {}),
        ...(precedingPenalty ? { precedingPenalty: true } : {}),
        ...(replayedOrigin ? { replayedOrigin: true } : {}),
        ...(stoppagePattern ? { stoppagePattern: true } : {}),
        ...(validCc
            ? {
                  crossCheck: {
                      verdict: validCc.verdict,
                      sceneType: validCc.sceneType,
                      cues: validCc.cues,
                      summary: validCc.summary
                  }
              }
            : {})
    };
};

// 후보별 점수 표시 관측과 본방 근거 순서의 조회 기능 정의
type ScoreBook = Readonly<{
    // 득점 표시 뒤 점수가 오르지 않은 후보의 관측 조회
    cue: (candidate: CandidateView) => ScoreCue | null;
    // 후보 구간에 점수판이 보인 정도의 선별 순서 조회
    rank: (candidate: CandidateView) => number;
    // 최종 점수판 시작 시각 조회
    resultStartMs: number | null;
}>;

// 내부 점수판 관측으로 후보별 점수 표시와 본방 근거 조회 기능 구성
const scoreBook = (source: AnalysisView["scoreSource"]): ScoreBook => {
    const board = source?.board ?? null;
    const goals = source?.goals ?? [];
    // 전체 득점 표시의 점수 상태와 미연결 되돌림 변화를 한 번만 계산
    const states = scoreStates(board, goals);
    const reverts = revertedScores(board, goals);
    const resultStartMs =
        board?.status === "OBSERVED" ? (board.result?.startMs ?? null) : null;
    return {
        cue: (candidate) => {
            const graphic = candidate.broadcastCue;
            if (broadcastCueData(graphic, candidate.startMs, candidate.endMs)) {
                // 후보의 득점 표시와 시각이 같은 점수 상태 조회
                const found = states.find(
                    (item) => item.startMs === graphic.startMs && item.endMs === graphic.endMs
                );
                if (!found || found.basis === null || found.atMs === null) return null;
                const { state, basis, atMs } = found;
                // 오른 점수와 확인하지 못한 점수의 비공개
                return state === "KEPT" || state === "REVERTED" ? { state, basis, atMs } : null;
            }
            const upper = (candidate.reasons ?? []).map((item) => item.trim().toUpperCase());
            if (!upper.includes("BROADCAST_SCORE_REVERT")) return null;
            const matched = reverts.find(
                (item) =>
                    candidate.endMs >= item.raisedAtMs - 30_000 &&
                    candidate.startMs <= item.revertedAtMs + 5_000
            );
            return matched
                ? { state: "REVERTED", basis: "SCORE_BUG", atMs: matched.revertedAtMs }
                : null;
        },
        rank: (candidate) => LIVE_RANKS[liveEvidence(board, goals, candidate)],
        resultStartMs
    };
};

// 실측 근접 접촉 시간 구간 추출
const contactSpan = (candidate: CandidateView): readonly [number, number] | null => {
    const contact = candidate.contactMetric;
    const metric = candidate.sceneMetric;
    const frames = contact?.closeContactFrames ?? metric?.closeContactFrames ?? 0;
    const start = contact?.contactMinMs ?? metric?.contactMinMs ?? null;
    const end = contact?.contactMaxMs ?? metric?.contactMaxMs ?? null;
    if (
        frames < 1 ||
        typeof start !== "number" ||
        typeof end !== "number" ||
        !Number.isFinite(start) ||
        !Number.isFinite(end)
    ) {
        return null;
    }
    return [start, end];
};

// 두 후보가 같은 실측 접촉 구간을 공유하는지 확인
const sameContact = (first: CandidateView, second: CandidateView): boolean => {
    const windowOverlap =
        Math.min(first.endMs, second.endMs) - Math.max(first.startMs, second.startMs);
    if (windowOverlap < 3000) return false;
    const one = contactSpan(first);
    const two = contactSpan(second);
    if (one === null || two === null) return false;
    return Math.min(one[1], two[1]) - Math.max(one[0], two[0]) >= -1500;
};

// 두 구간을 같은 장면으로 볼 만큼 겹치는지 확인
const sameScene = (first: CandidateView, second: CandidateView): boolean => {
    const overlap =
        Math.min(first.endMs, second.endMs) - Math.max(first.startMs, second.startMs);
    if (overlap <= 0) return false;
    const shorter = Math.min(first.endMs - first.startMs, second.endMs - second.startMs);
    // 짧은 쪽 구간이 통째로 포함되면 길이와 무관하게 같은 장면으로 처리
    return (
        overlap >= shorter ||
        (shorter >= 4000 && overlap / shorter >= 0.65) ||
        sameContact(first, second)
    );
};

// 후보에 반칙 가설이 붙은 관측 구간 읽음
const actionSpan = ({ sceneMetric }: CandidateView): readonly [number, number] | null =>
    typeof sceneMetric?.hypMinMs === "number" && typeof sceneMetric.hypMaxMs === "number"
        ? [sceneMetric.hypMinMs, sceneMetric.hypMaxMs]
        : null;

// 반칙 이름이 붙은 두 후보가 같은 동작을 담았는지 가설이 붙은 구간으로 확인
const sameAction = (first: CandidateView, second: CandidateView): boolean => {
    const one = actionSpan(first);
    const two = actionSpan(second);
    // 가설 구간이 없는 구판 자료는 장면 구간의 겹침으로 비교
    if (one === null || two === null) return sameScene(first, second);
    const overlap = Math.min(one[1], two[1]) - Math.max(one[0], two[0]);
    const shorter = Math.min(one[1] - one[0], two[1] - two[0]);
    return overlap >= 0 && overlap >= shorter * 0.65;
};

// 검토 장면 선별에 쓰는 후보와 구분 및 표시 묶음 정의
// 표시 묶음은 0 기존 장면과 1 새로 추가된 장면과 2 움직임 후보
type SceneEntry = Readonly<{ candidate: CandidateView; kind: ReviewSceneKind; group: number }>;

// 겹친 장면의 휘슬을 대표 장면에서도 볼 수 있는지 확인
const whistleShown = ({ candidate }: SceneEntry, whistleMs: number): boolean => {
    const hold = holdMetric(candidate);
    // 잡기 장면은 구간 안의 휘슬이라도 잡기 직후의 휘슬만 표시
    if (hold) return hold.holdWhistleMs === whistleMs;
    return (
        candidate.whistleMs === whistleMs ||
        (candidate.startMs <= whistleMs && whistleMs < candidate.endMs)
    );
};

// 먼저 고른 장면과 같은 장면을 다시 보여 주는지 확인
const repeated = (lead: SceneEntry, entry: SceneEntry): boolean => {
    // 점수가 오르지 않은 득점과 화면에 내지 않는 움직임 후보는 비교에서 제외
    if (entry.kind === "GOAL_REVIEW" || entry.kind === "MOTION_REVIEW") return false;
    // 반칙 이름이 붙은 장면은 같은 동작을 담은 이름 붙은 장면이 있을 때만 제외
    if (LABEL_KINDS.has(entry.kind)) {
        return LABEL_KINDS.has(lead.kind) && sameAction(lead.candidate, entry.candidate);
    }
    // 득점 장면에는 이름 없는 경합만 합치고 휘슬과 코너킥 장면은 따로 유지
    if (lead.kind === "GOAL_REVIEW") {
        return entry.kind === "DUEL_CONTACT" && sameScene(lead.candidate, entry.candidate);
    }
    // 대표 장면에 보이지 않는 휘슬을 담은 장면은 많이 겹쳐도 다른 순간으로 유지
    // 단 접촉 구간이 같고 휘슬이 접촉보다 5초 이상 앞선 경합 중복 카드는 병합 허용
    const { whistleMs } = entry.candidate;
    if (typeof whistleMs === "number" && !whistleShown(lead, whistleMs)) {
        const entryContact = contactSpan(entry.candidate);
        const staleWhistle =
            entry.kind === "DUEL_CONTACT" &&
            sameContact(lead.candidate, entry.candidate) &&
            entryContact !== null &&
            entryContact[0] - whistleMs >= 5000;
        if (!staleWhistle) return false;
    }
    return sameScene(lead.candidate, entry.candidate);
};

// 완료 평가에 들지 않은 후보 중 증거가 연결된 검토 보조 장면 선별
const reviewScenes = (
    all: readonly CandidateView[],
    completedIds: ReadonlySet<string>,
    goals: readonly CandidateView[],
    goalPlay: boolean,
    score: ScoreBook
): readonly ReviewSceneView[] => {
    // 점수가 오르지 않은 득점과 겹침 및 리플레이 제외에 쓰는 나머지 득점 구분
    const kept = goals.filter(
        (goal) => goal.scoreCue !== undefined || score.cue(goal) !== null
    );
    const counted = goals.filter(
        (goal) => goal.scoreCue === undefined && score.cue(goal) === null
    );
    // 제외되지 않고 재생 또는 미리보기 증거를 가진 미완료 후보 선별
    const eligible = all.filter(
        (candidate) =>
            !completedIds.has(candidate.id) &&
            candidate.filter?.status !== "EXCLUDED" &&
            (candidate.evidence?.length ?? 0) > 0
    );
    const hasVarOrigin = eligible.some((candidate) => {
        const upper = (candidate.reasons ?? []).map((item) => item.trim().toUpperCase());
        return upper.includes("BROADCAST_VAR_OVERLAY") && !upper.includes(VAR_WAIT_REASON);
    });
    // 후보별 중립 관찰 구분과 표시 묶음 부여
    const tagged = eligible.flatMap((candidate): readonly SceneEntry[] => {
        // 점수가 오르지 않은 득점은 제외 규칙과 일화 사유보다 먼저 득점 장면으로 구분
        if (score.cue(candidate) !== null) {
            return [{ candidate, kind: "GOAL_REVIEW", group: 0 }];
        }
        // 득점 전개 보류 시 득점 구간과 겹친 후보는 판단 시각이 앞선 경우만 유지
        const crossed = goalPlay ? [] : crossedGoals(candidate, counted);
        if (crossed.length > 0 && !goalAhead(candidate, crossed)) {
            return [];
        }
        // 득점 구간이 끝난 뒤 이어지는 같은 득점의 리플레이 제외
        if (!goalPlay && goalReplay(candidate, counted)) {
            return [];
        }
        // 중계 리플레이 및 단순 재개 킥 휘슬 후보는 검토 목록에서 제외
        const upperReasons = (candidate.reasons ?? []).map((item) => item.trim().toUpperCase());
        const hasEd = upperReasons.some((item) => EDITORIAL_REASONS.has(item));
        const hardVar =
            upperReasons.includes("BROADCAST_VAR_OVERLAY") && !upperReasons.includes(VAR_WAIT_REASON);
        const cc = crossCheck(candidate);
        if (
            upperReasons.includes(REPLAY_SKIP_REASON) &&
            !upperReasons.includes("BROADCAST_VAR_OVERLAY")
        ) {
            return [];
        }
        if (hasVarOrigin && upperReasons.includes(VAR_WAIT_REASON)) {
            return [];
        }
        if (upperReasons.includes(RESTART_KICK_REASON) && !hasEd) {
            return [];
        }
        // 교차 대조가 오탐으로 기각한 후보는 하드 팩트 외 제외 또는 강등
        let ccDemoted = false;
        if (!hardVar && cc?.verdict === "DISAGREE" && cc.confidence >= 0.72) {
            if (NOISE_CROSSCHECK_TYPES.has(cc.sceneType)) {
                if (
                    cc.sceneType === "REPLAY_ONLY" ||
                    cc.sceneType === "CROWD_OR_BENCH" ||
                    (cc.sceneType === "GOAL_NORMAL" && !whistleMark(candidate))
                ) {
                    return [];
                }
                const strongLocal =
                    whistleMark(candidate) && (candidate.sceneMetric?.closeContactFrames ?? 0) >= 2;
                if (cc.sceneType === "ORDINARY_PLAY" && cc.confidence >= 0.8 && !strongLocal) {
                    return [];
                }
                ccDemoted = true;
            } else if (cc.cues.length === 0) {
                ccDemoted = true;
            }
        }
        // 모순된 일치+비쟁점 저장 응답은 강한 로컬 근거 없는 약한 후보만 제외
        if (
            !hardVar &&
            contradictoryNoiseCrossCheck(cc) &&
            (cc?.confidence ?? 0) >= 0.8 &&
            !hasEd &&
            !upperReasons.includes(SWEEP_ORIGIN_REASON) &&
            !whistleMark(candidate)
        ) {
            return [];
        }
        // 경기 종료 점수판 직전의 단순 중단 패턴 후보 제외
        if (
            upperReasons.includes("BROADCAST_STOP_PATTERN") &&
            !upperReasons.includes("BROADCAST_VAR_OVERLAY") &&
            !upperReasons.includes("PENALTY_PRECEDING_PLAY") &&
            !hotspotMark(candidate) &&
            (candidate.sceneMetric?.closeContactFrames ?? 0) < 2 &&
            ((score.resultStartMs !== null && candidate.endMs >= score.resultStartMs - 5000) ||
                (upperReasons.includes(RESTART_KICK_REASON) &&
                    (candidate.sceneMetric?.obsCount ?? 0) === 0))
        ) {
            return [];
        }
        const kind = sceneKind(candidate);
        // 오표시가 잦은 코너킥 관찰 카드는 사용자 검토 장면에서 제외하고 원시 진단만 보존
        if (kind === "CORNER_PATTERN") {
            return [];
        }
        const joined = contactView(candidate);
        // 움직임으로 구분된 열점 후보만 접촉 지표로 근접 경합 여부 재확인
        const raised =
            kind === "MOTION_REVIEW" &&
            hotspotMark(candidate) &&
            sceneKind(joined) === "DUEL_CONTACT";
        const bareEditorial = hasEd && !corroboratedEditorial(candidate);
        const unobservedFall = unobservedFallHotspot(candidate);
        // 교차 대조 일치 시 쟁점 유형에 맞게 우선순위 승격
        const hasLocalGround =
            hasEd ||
            hotspotMark(candidate) ||
            whistleMark(candidate) ||
            (candidate.sceneMetric?.obsCount ?? 0) > 0;
        const ccAgreed =
            !ccDemoted &&
            cc?.verdict === "AGREE" &&
            ISSUE_CROSSCHECK_TYPES.has(cc.sceneType) &&
            cc.confidence >= 0.65 &&
            !celebrationOnlyDisallowed(cc, score.cue(candidate) !== null);
        // 로컬 근거 없는 순수 스윕 후보는 2차 정밀 대조가 일치한 경우에만 노출
        if (upperReasons.includes(SWEEP_ORIGIN_REASON) && !hasLocalGround && !ccAgreed) {
            return [];
        }
        const ccPromotedKind =
            ccAgreed && cc && kind === "MOTION_REVIEW" && !raised
                ? cc.sceneType === "FOUL_CONTEST" ||
                  cc.sceneType === "PENALTY_NON_CALL" ||
                  cc.sceneType === "HANDBALL_APPEAL" ||
                  cc.sceneType === "FACE_STRIKE_OR_INJURY"
                    ? "DUEL_CONTACT"
                    : "WHISTLE_STOP"
                : null;
        // 새로 보이는 장면만 접촉 지표를 읽고 기존 장면은 내용 유지
        const added = raised || crossed.length > 0;
        const shown: ReviewSceneKind = ccDemoted
            ? "MOTION_REVIEW"
            : ccPromotedKind ?? (raised ? "DUEL_CONTACT" : kind);
        return [
            {
                candidate: added ? joined : candidate,
                kind: shown,
                group: ccDemoted
                    ? 2
                    : ccAgreed
                      ? 0
                      : shown === "MOTION_REVIEW"
                        ? 2
                        : added || bareEditorial || (unobservedFall && !corroboratedEditorial(candidate))
                          ? 1
                          : 0
            }
        ];
    });
    // 경합·휘슬·코너 관찰과 클립 보유 장면을 우선하는 순위 계산
    const priority = (entry: SceneEntry): number => {
        const clipPresent = entry.candidate.evidence?.some((item) => item.kind === "CLIP") ?? false;
        const spec = SCENE_SPECS[entry.kind];
        return clipPresent ? spec.clipRank : spec.frameRank;
    };
    // 겹친 장면의 대표와 우선순위를 고를 때 중계 역추적·휘슬·낙상·교차 대조 신호 합산
    const signalStrength = (candidate: CandidateView): number => {
        const upper = (candidate.reasons ?? []).map((item) => item.trim().toUpperCase());
        const corroborated = corroboratedEditorial(candidate);
        const cc = crossCheck(candidate);
        const ccBoost =
            cc?.verdict === "AGREE" &&
            cc.confidence >= 0.65 &&
            !celebrationOnlyDisallowed(cc, score.cue(candidate) !== null)
                ? cc.sceneType === "VAR_REVIEW" || cc.sceneType === "GOAL_DISALLOWED_SUSPECT"
                    ? 2500
                    : cc.sceneType === "FACE_STRIKE_OR_INJURY" ||
                        cc.sceneType === "HANDBALL_APPEAL" ||
                        cc.sceneType === "PENALTY_NON_CALL" ||
                        cc.sceneType === "CARD_SEVERITY_REVIEW"
                      ? 2200
                      : cc.sceneType === "OFFSIDE_FLAG" ||
                          cc.sceneType === "INJURY_STOPPAGE" ||
                          cc.sceneType === "PROTEST_CONFRONTATION" ||
                          cc.sceneType === "DELAY_OR_DISSENT_CARD"
                        ? 1800
                        : cc.sceneType === "FOUL_CONTEST"
                          ? 1500
                          : 0
                : 0;
        return (
            (upper.includes("BROADCAST_VAR_OVERLAY") && !upper.includes(VAR_WAIT_REASON)
                ? 5000 + (upper.includes(VAR_ORIGIN_REASON) ? 1000 : 0)
                : 0) +
            (upper.includes("PENALTY_PRECEDING_PLAY") ? 3000 : 0) +
            (upper.includes("BROADCAST_REPLAY_ORIGIN") ? (corroborated ? 2000 : 150) : 0) +
            (upper.includes("BROADCAST_STOP_PATTERN") ? (corroborated ? 1000 : 100) : 0) +
            (typeof candidate.whistleMs === "number" ? 1000 : 0) +
            (unobservedFallHotspot(candidate) ? 600 : 0) +
            ccBoost +
            (candidate.sceneMetric?.obsCount ?? 0) +
            (upper.includes("PITCH_HOTSPOT_FALL") ? 25 : 0)
        );
    };
    // 묶음과 순위가 같은 장면은 신호가 강하고 시각이 앞선 차례로 비교
    const tie = (first: SceneEntry, second: SceneEntry): number =>
        signalStrength(second.candidate) - signalStrength(first.candidate) ||
        first.candidate.startMs - second.candidate.startMs ||
        first.candidate.index - second.candidate.index;
    // 이름 없는 경합보다 반칙 이름이 붙은 장면을 대표로 고르는 차례
    const unnamed = (entry: SceneEntry): number => (LABEL_KINDS.has(entry.kind) ? 0 : 1);
    // 로컬 근거 없는 순수 후속 스윕 반응 장면 여부 확인
    const bareAftermath = (entry: SceneEntry): boolean => {
        if (
            entry.kind === "GOAL_REVIEW" ||
            entry.kind === "MOTION_REVIEW" ||
            LABEL_KINDS.has(entry.kind)
        ) {
            return false;
        }
        const upper = (entry.candidate.reasons ?? []).map((item) => item.trim().toUpperCase());
        if (
            !upper.includes(SWEEP_ORIGIN_REASON) ||
            hotspotMark(entry.candidate) ||
            upper.includes("WHISTLE_CUE") ||
            upper.includes("BROADCAST_VAR_OVERLAY") ||
            upper.includes("BROADCAST_REPLAY_ORIGIN") ||
            upper.includes("PENALTY_PRECEDING_PLAY") ||
            upper.includes("BROADCAST_STOP_PATTERN")
        ) {
            return false;
        }
        const cc = crossCheck(entry.candidate);
        return cc?.verdict === "AGREE" && AFTERMATH_CROSSCHECK_TYPES.has(cc.sceneType);
    };
    type DedupEntry = SceneEntry & Readonly<{ clusterEndMs: number }>;
    // 같은 중단 사건에 연속으로 붙은 순수 후속 반응 스윕 카드 여부 확인
    const sameAftermath = (lead: DedupEntry, entry: SceneEntry): boolean => {
        if (!bareAftermath(entry)) return false;
        if (lead.kind === "GOAL_REVIEW" || lead.kind === "MOTION_REVIEW") return false;
        if (
            entry.candidate.startMs < lead.candidate.startMs - 2000 ||
            entry.candidate.startMs > lead.clusterEndMs + 3000
        ) {
            return false;
        }
        const entryCc = crossCheck(entry.candidate);
        const leadCc = crossCheck(lead.candidate);
        if (leadCc?.verdict === "AGREE" && entryCc && leadCc.sceneType === entryCc.sceneType) {
            return true;
        }
        const leadReasons = (lead.candidate.reasons ?? []).map((item) => item.trim().toUpperCase());
        return Boolean(
            (leadCc?.verdict === "AGREE" &&
                (AFTERMATH_CROSSCHECK_TYPES.has(leadCc.sceneType) ||
                    leadCc.cues.includes("PLAYER_PROTEST"))) ||
                leadReasons.includes("BROADCAST_REPLAY_ORIGIN") ||
                leadReasons.includes("PENALTY_PRECEDING_PLAY") ||
                leadReasons.includes("BROADCAST_VAR_OVERLAY")
        );
    };
    // 점수가 오르지 않은 완료 득점은 따로 표시되므로 비교 대상에만 추가
    const fixed = kept.map(
        (goal): SceneEntry => ({ candidate: goal, kind: "GOAL_REVIEW", group: 0 })
    );
    const deduped: DedupEntry[] = [];
    // 새 장면이 기존 장면을 밀어내지 않도록 이름 다음으로 표시 묶음과 본문·후속 여부를 비교
    for (const entry of [...tagged].sort(
        (first, second) =>
            unnamed(first) - unnamed(second) ||
            first.group - second.group ||
            Number(bareAftermath(first)) - Number(bareAftermath(second)) ||
            priority(first) - priority(second) ||
            tie(first, second)
    )) {
        if (fixed.some((lead) => repeated(lead, entry))) continue;
        // 같은 장면과 연속 후속 반응은 대표 한 장만 남기고 군집 종료 시각만 확장
        const twin = deduped.findIndex(
            (lead) => repeated(lead, entry) || sameAftermath(lead, entry)
        );
        const lead = deduped[twin];
        if (lead) {
            // 대표 카드에 유효 교차 대조가 없으면 흡수된 겹침 카드의 유효 쟁점 대조 결과 승계
            const leadCc = crossCheck(lead.candidate);
            const leadHasCc =
                leadCc !== null &&
                leadCc.verdict === "AGREE" &&
                ISSUE_CROSSCHECK_TYPES.has(leadCc.sceneType) &&
                !contradictoryNoiseCrossCheck(leadCc) &&
                !celebrationOnlyDisallowed(leadCc, score.cue(lead.candidate) !== null);
            const entryCc = crossCheck(entry.candidate);
            const entryAgreed =
                entryCc !== null &&
                entryCc.verdict === "AGREE" &&
                ISSUE_CROSSCHECK_TYPES.has(entryCc.sceneType) &&
                !celebrationOnlyDisallowed(entryCc, score.cue(entry.candidate) !== null);
            const mergedCandidate =
                !leadHasCc && entryAgreed
                    ? { ...lead.candidate, observation: entryCc }
                    : lead.candidate;
            deduped[twin] = {
                ...lead,
                candidate: mergedCandidate,
                group: Math.min(lead.group, entry.group),
                clusterEndMs: Math.max(lead.clusterEndMs, entry.candidate.endMs)
            };
            continue;
        }
        deduped.push({ ...entry, clusterEndMs: entry.candidate.endMs });
    }
    // 묶음과 순위를 지킨 채 점수판이 보이지 않은 장면의 선별 순서만 낮춤
    const ranked = [...deduped].sort(
        (first, second) =>
            first.group - second.group ||
            priority(first) - priority(second) ||
            score.rank(first.candidate) - score.rank(second.candidate) ||
            tie(first, second)
    );
    // 우선순위 선별 뒤 사용자가 시간순으로 탐색할 수 있도록 원본 시각순 정렬
    const chosen = ranked
        .slice(0, MAX_REVIEW_SCENES)
        .sort(
            (first, second) =>
                first.candidate.startMs - second.candidate.startMs ||
                first.candidate.index - second.candidate.index
        );
    // 내부 점수와 미검증 사실 없이 중립 관찰 안내와 핵심 시각 및 증거 참조만 반환
    return chosen.map(({ candidate, kind }): ReviewSceneView => {
        // 득점 장면에만 점수 표시 관측과 상태에 맞는 이름 및 안내 연결
        const mark = kind === "GOAL_REVIEW" ? score.cue(candidate) : null;
        const spec = {
            ...SCENE_SPECS[kind],
            ...(mark?.state === "REVERTED" ? REVERT_TEXT : {})
        };
        const cues = sceneCues(candidate, goals, kind === "GOAL_REVIEW");
        // 유효한 동작 가설 시작 시각과 휘슬 직전 시각과 동시 근접 시각과 대표 시각 순으로 핵심 순간 선택
        const actionFocus =
            (cues?.actions?.length ?? 0) > 0 && typeof candidate.episodeFocusMs === "number"
                ? candidate.episodeFocusMs
                : null;
        const contactFocus =
            (candidate.sceneMetric?.closeContactFrames ?? 0) > 0 &&
            typeof candidate.sceneMetric?.contactMinMs === "number"
                ? candidate.sceneMetric.contactMinMs
                : null;
        const rawFocus =
            actionFocus !== null
                ? actionFocus
                : typeof cues?.whistleMs === "number"
                  ? cues.whistleMs - 1500
                  : contactFocus !== null
                    ? contactFocus
                    : candidate.anchorMs;
        const focusMs =
            typeof rawFocus === "number"
                ? Math.max(candidate.startMs, Math.min(candidate.endMs, rawFocus))
                : undefined;
        return {
            id: candidate.id,
            index: candidate.index,
            kind,
            title: spec.title,
            summary: spec.summary,
            startMs: candidate.startMs,
            endMs: candidate.endMs,
            ...(focusMs !== undefined ? { focusMs } : {}),
            ...(typeof cues?.whistleMs === "number" ? { whistleMs: cues.whistleMs } : {}),
            ...(cues ? { cues } : {}),
            ...(mark ? { scoreCue: mark } : {}),
            recommendedTopics: spec.topics,
            evidence: (candidate.evidence ?? []).map((item) => ({
                evidenceId: item.evidenceId,
                kind: item.kind
            }))
        };
    });
};

// 확정 판정 구역과 분리해 제공할 규정 가이드와 검토 장면 및 공식 판례 조립
const reviewAssist = (
    all: readonly CandidateView[],
    completed: readonly CandidateView[],
    gate: ReviewGate,
    score: ScoreBook
): ReviewAssistView => {
    // 완료 평가에 포함된 후보 식별자 집합 생성
    const completedIds = new Set(completed.map((item) => item.id));
    // 완료된 득점 관련 후보와 미등록 영상 포함 전체 득점 방송 단서 분리 구성
    const goalCandidates = completed.filter(
        (item) => item.varScopeEvaluation?.topic === "GOAL_RELATED"
    );
    const goalSignals = [...goalCandidates];
    const seenGoalIds = new Set(goalCandidates.map((item) => item.id));
    for (const item of all) {
        if (item.broadcastCue?.kind === "GOAL_GRAPHIC" && !seenGoalIds.has(item.id)) {
            seenGoalIds.add(item.id);
            goalSignals.push(item);
        }
    }
    const poolById = new Map(all.map((item) => [item.id, item]));
    const goalCuesEntries: Array<[string, SceneCues]> = [];
    if (gate.goals) {
        for (const goal of goalCandidates) {
            const enriched = poolById.get(goal.id) ?? goal;
            const cues = sceneCues(enriched, goalCandidates, true);
            if (cues) {
                goalCuesEntries.push([goal.id, cues]);
            }
        }
    }
    const goalCues =
        goalCuesEntries.length > 0 ? Object.fromEntries(goalCuesEntries) : undefined;
    // 검증된 원본 문맥의 경기 키가 있으면 공식 판례 우선 연결에 사용
    const matchedMatchKey =
        completed.find((item) => item.varScopeEvaluation?.provenance.matchKey)?.varScopeEvaluation
            ?.provenance.matchKey ?? null;
    // 공식 판례는 업데이트와 정확성 우려로 비워서 반환
    const precedents: ReviewAssistView["precedents"] = [];
    // 병기 규정 가이드와 검토 보조 장면 묶음 반환
    return {
        editionNotice: DUAL_EDITION_NOTICE,
        matchedMatchKey,
        ruleGuides: reviewRuleGuides(),
        // 미확정 검토 장면과 득점 단서는 각 공개 조건이 열린 경우에만 포함
        reviewScenes: gate.scenes
            ? reviewScenes(all, completedIds, goalSignals, gate.goals, score)
            : [],
        ...(gate.goals && goalCues ? { goalCues } : {}),
        precedents
    };
};

// 결과 조회와 진행 조회가 같은 공개 경계를 사용
// 엔진이 내는 승인 상태는 미승인 하나이므로 운영 호출은 미승인 정책을 기본값으로 적용
// 참·거짓 인자는 검토 장면과 득점 단서 전체의 열림·닫힘으로 해석
export const publicAnalysis = (
    result: AnalysisView,
    open: boolean | ReviewGate = REVIEW_OPEN.NOT_ADMITTED
): AnalysisView => {
    // 공개 범위 인자를 장면·득점 단서별 조건으로 정규화
    const gate: ReviewGate = typeof open === "boolean" ? { scenes: open, goals: open } : open;
    // 예전 수동 평가 이력인지 구분하여 기존 조회 계약 보존
    if (
        !result.diagnostics &&
        !result.automaticReviewSummary &&
        result.resultPolicy !== "COMPLETED_ONLY"
    ) {
        // 자동 공개 정책 이전 이력을 변경 없이 반환
        return result;
    }
    // 공개 응답에서 내부 진단과 평가 집계 및 내부 검토 후보 풀과 점수판 관측 제거
    const {
        diagnostics: _diagnostics,
        filterSummary: _filterSummary,
        automaticReviewSummary: _review,
        reviewPool,
        scoreSource,
        ...publicResult
    } = result;
    // 완료된 득점과 검토 장면이 함께 쓰는 점수 표시 조회 기능 준비
    const score = scoreBook(scoreSource);
    // 완료 평가를 가진 후보만 원본 시각순으로 정렬하여 공개 자료 생성
    const candidates = result.candidates
        .filter(
            (candidate) =>
                completedScope(candidate) ||
                completedAutomatic(candidate) ||
                completedIncidents(candidate).length > 0
        )
        .sort((first, second) => first.startMs - second.startMs || first.index - second.index)
        .map((candidate): CandidateView => {
            // 공개 후보에서 미검증 관측과 예전 사실 및 판단 제거
            const {
                judgment: _judgment,
                facts: _facts,
                factRevisionId: _revision,
                observation: _observation,
                filter: _filter,
                tracking: _tracking,
                sceneEvent: _sceneEvent,
                automaticJudgment: _automatic,
                varScopeEvaluation: _scope,
                broadcastCue: _cue,
                scoreCue: _scoreCue,
                incidentEvaluations: _incidents,
                episodeFocusMs: _episodeFocusMs,
                whistleMs: _whistleMs,
                whistleCount: _whistleCount,
                sceneMetric: _sceneMetric,
                contactMetric: _contactMetric,
                ...visible
            } = candidate;
            // 완료된 범주 평가에 연결된 방송 단서만 선택
            const cue = completedScope(candidate) ? candidate.broadcastCue : null;
            // 완료된 득점 가운데 점수가 오르지 않은 득점의 관측만 선택
            const mark = cue ? score.cue(candidate) : null;
            // 완료된 질문별 사건 규정 평가만 비공개 진단 없이 선별
            const incidents = completedIncidents(candidate);
            // 비공개 관측과 기존 판단을 제거하고 완료된 질문 결과만 반환
            return {
                ...visible,
                // 사실과 규정을 대조한 판단 결과
                judgment: null,
                // 화면 변화 점수이며 접촉이나 파울 확률과 별개인 값
                signalScore: null,
                // 후보 생성 또는 처리 결과의 근거 사유
                reasons: [],
                ...(completedAutomatic(candidate)
                    ? {
                          // 완료 조건을 별도로 검사하는 자동 규정 평가 결과
                          automaticJudgment: {
                              ...candidate.automaticJudgment!,
                              // 해당 단계의 처리 결과
                              result: publicOutcome(candidate.automaticJudgment!.result)
                          }
                      }
                    : {}),
                ...(incidents.length > 0
                    ? {
                          // 질문별로 분리된 완료 사건 규정 평가 목록
                          incidentEvaluations: incidents
                      }
                    : {}),
                ...(cue
                    ? {
                          // 전체 반칙 판단과 별개인 영상 판독 범주 평가
                          varScopeEvaluation: candidate.varScopeEvaluation,
                          // 규정 사실과 구분하여 보존하는 방송 단서
                          broadcastCue: {
                              // 처리 분기 또는 자료 종류를 구별하는 값
                              kind: cue.kind,
                              // 관측 단서를 계산한 방법
                              method: cue.method,
                              // 원본 영상 기준 구간 시작 밀리초
                              startMs: cue.startMs,
                              // 원본 영상 기준 구간 종료 밀리초
                              endMs: cue.endMs,
                              // 근거가 관측된 원본 영상 시각 목록
                              evidenceTimestampsMs: [...cue.evidenceTimestampsMs]
                          }
                      }
                    : {}),
                ...(mark
                    ? {
                          // 득점 표시 뒤 오르지 않은 점수 표시 관측
                          scoreCue: mark
                      }
                    : {})
            };
        });
    // 영상 판독 범주 완료와 분리하여 자동 반칙 평가 완료 수 계산
    const evaluatedCount = candidates.filter(
        (candidate) =>
            candidate.automaticJudgment != null || (candidate.incidentEvaluations?.length ?? 0) > 0
    ).length;
    // 전체 반칙 완료와 구분한 부분 평가 집계 및 완료 후보만 반환
    return {
        ...publicResult,
        // 완료된 규정 평가만 공개하는 결과 정책
        resultPolicy: "COMPLETED_ONLY",
        // 자료를 해석하거나 표시하는 방식
        mode: evaluatedCount ? "ADJUDICATED" : "VISUAL_CHANGE_BASELINE",
        // 지원 밀기 질문의 완료를 영상의 모든 파울 평가 완료로 확대하지 않음
        judgmentStatus: evaluatedCount ? "PARTIAL" : "NOT_EVALUATED",
        // 완료된 반칙 규정 평가 수
        evaluatedCount,
        // 경기 문맥에 맞춰 연결한 규정 자료
        rule: null,
        // 전체 반칙 판단과 구분한 완료 범주 평가 수
        completedScopeCount: candidates.filter((candidate) => candidate.varScopeEvaluation != null)
            .length,
        // 확정 판정과 분리된 IFAB 병기 체크 기준과 검토 보조 장면 및 공식 판례
        reviewAssist: reviewAssist(
            reviewPool ?? result.candidates,
            candidates,
            gate,
            score
        ),
        // 파울 확정과 별개로 관리하는 후보 장면 목록
        candidates
    };
};

// 공개 가능한 분석 결과 구성
export const report =
    ({ clock, repository }: ReportDependencies) =>
    async (input: ReportInput): Promise<ReportResult> => {
        // 세션과 분석 식별자 확인
        if (!UUID.test(input.anonymousSessionId) || !UUID.test(input.analysisId)) {
            // 분석 결과 조회 식별자 오류 반환
            return { kind: "INVALID_INPUT" };
        }
        // 분석 결과 저장소 조회
        // 식별자 소문자 정규화
        const anonymousSessionId = input.anonymousSessionId.toLowerCase();
        // 분석 기록의 식별자의 대소문자 차이 제거
        const analysisId = input.analysisId.toLowerCase();
        // 결과 저장소 호출
        const snapshot = await repository.analysis({
            // 업로드 소유자를 구별하는 익명 세션 식별자
            anonymousSessionId,
            // 분석 기록의 식별자
            analysisId,
            // 유효 기한 판단에 사용하는 현재 시각
            now: clock.now().toISOString(),
        });
        // 한 스냅숏의 원자료를 규정 필터와 자동 평가 재검증에 대조한 분석 자료
        const result = snapshot ? mediaView(snapshot).analysis : null;
        // 과거 수동 평가 이력의 조회 계약은 유지
        return result ? publicAnalysis(result) : null;
    };
