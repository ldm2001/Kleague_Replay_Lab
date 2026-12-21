// 정형 규정 기준과 공식 판례 조회 기능 가져옴
import { DUAL_EDITION_NOTICE, officialPrecedents, reviewRuleGuides } from "@replay/rule-data";
// 인식 실행 승인 상태 자료형 가져옴
import type { PerceptionAdmission } from "@replay/rule-engine";
// 유효 기한 계산에 필요한 시계 계약 가져옴
import type { Clock } from "../../ports/clock/clock";
// 영상과 분석 진행 상태 조회 계약 가져옴
import type {
    AnalysisResultStore,
    AnalysisView,
    CandidateView
} from "../../ports/repositories/status";
// 공유 자료 계약과 검증 기능 가져옴
import {
    AUTOMATIC_NOT_ASSESSED,
    AUTOMATIC_REVIEW_VERSION,
    publicOutcome,
    broadcastCueData,
    VAR_SCOPE_NOT_ASSESSED,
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
// 미승인 실행은 득점 구간 밖 문제 장면만 공개하고 득점 전개 장면과 득점 단서는 보류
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
    }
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
        return close >= 3 && speed >= 0.7 && duration >= 300;
    }
    if (reason === "PUSHING_EPISODE_DETECTED") {
        if (typeof metric.hypPushExtFrames === "number" && metric.hypPushExtFrames < 1) {
            return false;
        }
        return close >= 2 && speed >= 0.7 && duration >= 150;
    }
    if (reason === "TACKLE_EPISODE_DETECTED") {
        const ballNear = typeof metric.minBallDist === "number" && metric.minBallDist <= 90;
        const tilted = typeof metric.maxTilt === "number" && metric.maxTilt >= 25;
        return metric.hypCount >= 3 && duration >= 200 && (ballNear || tilted || speed >= 0.75);
    }
    return true;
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
    const whistlePresent =
        typeof candidate.whistleMs === "number" ||
        reasons.some((reason) => WHISTLE_REASONS.has(reason));
    const pitchFar =
        typeof metric?.minPitchDistM === "number" &&
        Number.isFinite(metric.minPitchDistM) &&
        metric.minPitchDistM > 2.2;
    const hotspotReason = reasons.some((reason) => HOTSPOT_DUEL_REASONS.has(reason));
    // 그라운드 히트맵 후보는 휘슬 동반 또는 동일 프레임 근접 충격 실측 시에만 근접 경합으로 승격
    if (hotspotReason) {
        if (whistlePresent) {
            return "DUEL_CONTACT";
        }
        if (pitchFar) {
            return "MOTION_REVIEW";
        }
        if (typeof metric?.closeContactFrames === "number") {
            if (metric.closeContactFrames >= 2) {
                return "DUEL_CONTACT";
            }
            // 근접 접촉 뒤 1초 안의 넘어짐이 두 프레임 이상 실측된 후보 승격
            if ((metric.contactFallFrames ?? 0) >= 2) {
                return "DUEL_CONTACT";
            }
            return "MOTION_REVIEW";
        }
        // 동시성 실측이 없는 후보는 선수 쌍 관측이 하나라도 있을 때만 근접 경합으로 유지
        if ((metric?.obsCount ?? 0) > 0) {
            return "DUEL_CONTACT";
        }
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

// 후보의 비공개 측정 요약과 휘슬 및 득점 중첩 여부를 중립 관찰 단서로 변환
const sceneCues = (
    candidate: CandidateView,
    goals: readonly CandidateView[],
    isGoal: boolean
): SceneCues | undefined => {
    const metric = candidate.sceneMetric;
    const reasons = (candidate.reasons ?? []).map((item) => item.trim().toUpperCase());
    const actions = [
        ...new Set(
            reasons
                .filter(
                    (reason) =>
                        Object.hasOwn(ACTION_TAGS, reason) && plausibleAction(reason, candidate)
                )
                .map((reason) => ACTION_TAGS[reason]!)
        )
    ];
    const whistlePresent = typeof candidate.whistleMs === "number";
    const contactTracked = typeof metric?.closeContactFrames === "number";
    const contactActive = contactTracked && (metric?.closeContactFrames ?? 0) > 0;
    // 동시성 실측이 있을 때는 근접 프레임의 실제 큰 기울기가 동반된 경우만 낙상 단서 인정
    const fallDetected =
        reasons.includes("PITCH_HOTSPOT_FALL") &&
        (!contactTracked ||
            (typeof metric?.contactMaxTilt === "number" && metric.contactMaxTilt >= 32));
    const hotspotDuel =
        reasons.includes("PITCH_HOTSPOT_BALL_DUEL") || reasons.includes("PITCH_HOTSPOT_CLASH");
    const nearGoal =
        !isGoal &&
        goals.some((goal) => goal.endMs >= candidate.startMs && goal.startMs <= candidate.endMs);
    // 실제 관측·휘슬·동작·그라운드 단서가 하나도 없으면 빈 값 반환
    if (
        !metric &&
        !whistlePresent &&
        actions.length === 0 &&
        !nearGoal &&
        !fallDetected &&
        !hotspotDuel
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
    const whistleCount =
        typeof candidate.whistleCount === "number" && candidate.whistleCount > 0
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
    const fastMotion =
        height !== null && typeof metric?.maxCompSpeed === "number"
            ? metric.maxCompSpeed / height >= 1.5
            : typeof metric?.maxSpeed === "number"
              ? metric.maxSpeed >= 230
              : undefined;
    const ballLimit = height !== null ? Math.max(90, height * 1.4) : 90;
    const ballNearby =
        typeof metric?.minBallDist === "number" ? metric.minBallDist <= ballLimit : undefined;
    // 동시 근접 프레임이 추적되면 원거리 단독 기울기 대신 근접 프레임 기울기만 사용
    const peakTilt =
        scopedAction && typeof metric?.hypMaxTilt === "number"
            ? metric.hypMaxTilt
            : contactTracked
              ? (metric?.contactMaxTilt ?? undefined)
              : metric?.maxTilt;
    const rawPitchDist =
        contactActive &&
        typeof metric?.contactMinPitchDistM === "number" &&
        Number.isFinite(metric.contactMinPitchDistM)
            ? metric.contactMinPitchDistM
            : typeof metric?.minPitchDistM === "number" && Number.isFinite(metric.minPitchDistM)
              ? metric.minPitchDistM
              : null;
    const pitchDistanceM =
        rawPitchDist !== null ? Math.round(rawPitchDist * 10) / 10 : undefined;
    const margin =
        contactActive &&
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
        ...(whistlePresent ? { whistleMs: candidate.whistleMs! } : {}),
        ...(nearGoal ? { nearGoal: true } : {}),
        ...(fallDetected ? { fallDetected: true } : {}),
        ...(hotspotDuel ? { hotspotDuel: true } : {}),
        ...(pitchDistanceM !== undefined ? { pitchDistanceM } : {}),
        ...(penaltyArea !== undefined ? { penaltyArea } : {}),
        ...(boxMarginM !== undefined ? { boxMarginM } : {})
    };
};

// 완료 평가에 들지 않은 후보 중 증거가 연결된 검토 보조 장면 선별
const reviewScenes = (
    all: readonly CandidateView[],
    completedIds: ReadonlySet<string>,
    goals: readonly CandidateView[],
    goalPlay: boolean
): readonly ReviewSceneView[] => {
    // 제외되지 않고 재생 또는 미리보기 증거를 가진 미완료 후보 선별
    // 득점 전개 보류 시 완료된 득점 구간과 시간이 겹치는 후보 제외
    const eligible = all.filter(
        (candidate) =>
            !completedIds.has(candidate.id) &&
            candidate.filter?.status !== "EXCLUDED" &&
            (candidate.evidence?.length ?? 0) > 0 &&
            (goalPlay ||
                !goals.some(
                    (goal) => goal.endMs >= candidate.startMs && goal.startMs <= candidate.endMs
                ))
    );
    // 후보별 중립 관찰 구분 부여
    const tagged = eligible.map((candidate) => ({
        candidate,
        kind: sceneKind(candidate)
    }));
    // 경합·휘슬·코너 관찰과 클립 보유 장면을 우선하는 순위 계산
    const priority = (
        entry: Readonly<{ candidate: CandidateView; kind: ReviewSceneKind }>
    ): number => {
        const clipPresent = entry.candidate.evidence?.some((item) => item.kind === "CLIP") ?? false;
        const spec = SCENE_SPECS[entry.kind];
        return clipPresent ? spec.clipRank : spec.frameRank;
    };
    // 동일 근접 경합 유형이 절반 이상 겹칠 때 관측 신호가 강한 대표 장면만 유지
    const signalStrength = (candidate: CandidateView): number =>
        (typeof candidate.whistleMs === "number" ? 1000 : 0) +
        (candidate.sceneMetric?.obsCount ?? 0) +
        ((candidate.reasons ?? []).some((item) => item.toUpperCase() === "PITCH_HOTSPOT_FALL")
            ? 25
            : 0);
    const deduped: Array<Readonly<{ candidate: CandidateView; kind: ReviewSceneKind }>> = [];
    for (const entry of [...tagged].sort(
        (first, second) =>
            priority(first) - priority(second) ||
            signalStrength(second.candidate) - signalStrength(first.candidate) ||
            first.candidate.startMs - second.candidate.startMs ||
            first.candidate.index - second.candidate.index
    )) {
        // 득점 그래픽 직후 득점 구간 끝과 겹치는 리플레이 코너킥 관찰 후보 제외
        if (
            entry.kind === "CORNER_PATTERN" &&
            goals.some(
                (goal) =>
                    goal.broadcastCue != null &&
                    goal.endMs - goal.startMs >= 10000 &&
                    entry.candidate.startMs >= goal.broadcastCue.startMs - 500 &&
                    entry.candidate.startMs <= goal.endMs
            )
        ) {
            continue;
        }
        if (entry.kind === "DUEL_CONTACT") {
            const duplicate = deduped.some((kept) => {
                if (kept.kind !== "DUEL_CONTACT") return false;
                const overlap =
                    Math.min(kept.candidate.endMs, entry.candidate.endMs) -
                    Math.max(kept.candidate.startMs, entry.candidate.startMs);
                if (overlap <= 0) return false;
                const shorter = Math.min(
                    kept.candidate.endMs - kept.candidate.startMs,
                    entry.candidate.endMs - entry.candidate.startMs
                );
                return shorter >= 4000 && overlap / shorter >= 0.65;
            });
            if (duplicate) continue;
        }
        deduped.push(entry);
    }
    // 우선순위 선별 뒤 사용자가 시간순으로 탐색할 수 있도록 원본 시각순 정렬
    const chosen = deduped
        .slice(0, MAX_REVIEW_SCENES)
        .sort(
            (first, second) =>
                first.candidate.startMs - second.candidate.startMs ||
                first.candidate.index - second.candidate.index
        );
    // 내부 점수와 미검증 사실 없이 중립 관찰 안내와 핵심 시각 및 증거 참조만 반환
    return chosen.map(({ candidate, kind }): ReviewSceneView => {
        const spec = SCENE_SPECS[kind];
        const cues = sceneCues(candidate, goals, false);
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
                : typeof candidate.whistleMs === "number"
                  ? candidate.whistleMs - 1500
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
            ...(typeof candidate.whistleMs === "number" ? { whistleMs: candidate.whistleMs } : {}),
            ...(cues ? { cues } : {}),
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
    gate: ReviewGate
): ReviewAssistView => {
    // 완료 평가에 포함된 후보 식별자 집합 생성
    const completedIds = new Set(completed.map((item) => item.id));
    // 완료된 득점 관련 후보와 전체 풀의 측정 단서 조회표 구성
    const goalCandidates = completed.filter(
        (item) => item.varScopeEvaluation?.topic === "GOAL_RELATED"
    );
    const poolById = new Map(all.map((item) => [item.id, item]));
    const goalCuesEntries: Array<[string, SceneCues]> = [];
    for (const goal of goalCandidates) {
        const enriched = poolById.get(goal.id) ?? goal;
        const cues = sceneCues(enriched, goalCandidates, true);
        if (cues) {
            goalCuesEntries.push([goal.id, cues]);
        }
    }
    const goalCues =
        goalCuesEntries.length > 0 ? Object.fromEntries(goalCuesEntries) : undefined;
    // 검증된 원본 문맥의 경기 키가 있으면 공식 판례 우선 연결에 사용
    const matchedMatchKey =
        completed.find((item) => item.varScopeEvaluation?.provenance.matchKey)?.varScopeEvaluation
            ?.provenance.matchKey ?? null;
    // 확인된 공식 판례 중 현재 경기와 일치하는 사례를 앞에 배치
    const precedents = [...officialPrecedents()].sort((first, second) => {
        const firstMatch = matchedMatchKey !== null && first.matchKey === matchedMatchKey ? 0 : 1;
        const secondMatch = matchedMatchKey !== null && second.matchKey === matchedMatchKey ? 0 : 1;
        return firstMatch - secondMatch || second.matchDate.localeCompare(first.matchDate);
    });
    // 병기 규정 가이드와 검토 보조 장면 및 공식 판례 묶음 반환
    return {
        editionNotice: DUAL_EDITION_NOTICE,
        matchedMatchKey,
        ruleGuides: reviewRuleGuides(),
        // 미확정 검토 장면과 득점 단서는 각 공개 조건이 열린 경우에만 포함
        reviewScenes: gate.scenes
            ? reviewScenes(all, completedIds, goalCandidates, gate.goals)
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
    // 공개 응답에서 내부 진단과 평가 집계 및 내부 검토 후보 풀 제거
    const {
        diagnostics: _diagnostics,
        filterSummary: _filterSummary,
        automaticReviewSummary: _review,
        reviewPool,
        ...publicResult
    } = result;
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
                incidentEvaluations: _incidents,
                episodeFocusMs: _episodeFocusMs,
                whistleMs: _whistleMs,
                whistleCount: _whistleCount,
                sceneMetric: _sceneMetric,
                ...visible
            } = candidate;
            // 완료된 범주 평가에 연결된 방송 단서만 선택
            const cue = completedScope(candidate) ? candidate.broadcastCue : null;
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
        reviewAssist: reviewAssist(reviewPool ?? result.candidates, candidates, gate),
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
