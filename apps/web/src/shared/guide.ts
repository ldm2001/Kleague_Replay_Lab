// 규정 인용 계약 가져옴
import type { RuleCitation } from "./citation";
// 교차 대조 어휘 계약 가져옴
import type { CrossCheckCue, CrossCheckSceneType, CrossCheckVerdict } from "./observation";
// 점수 표시 관측 계약 가져옴
import type { ScoreCue } from "./scope";

// 검토 보조 규정 가이드의 주제 식별자 정의
export type ReviewGuideTopicId =
    | "FOUL_JUDGMENT"
    | "RESTART_DECISION"
    | "VAR_INTERVENTION"
    | "CORNER_RESTART";

// 검토 보조 장면의 중립 관찰 구분 정의
export type ReviewSceneKind =
    | "CORNER_PATTERN"
    | "DUEL_CONTACT"
    | "WHISTLE_STOP"
    | "HOLDING_REVIEW"
    | "PUSHING_REVIEW"
    | "TACKLE_REVIEW"
    | "HANDBALL_REVIEW"
    | "GOAL_REVIEW"
    | "MOTION_REVIEW";

// 공식 판례의 판정 유형 구분 정의
export type PrecedentCategory = "ARM_FOUL" | "HANDBALL" | "PUSHING_GOAL_CANCEL" | "HOLDING";

// 공식 판례의 협회 결론 구분 정의
export type PrecedentOutcome = "CORRECT" | "INCORRECT";

// 판본별 규정 인용 묶음 정의
export type RuleGuideEdition = Readonly<{
    // 규정 판본 식별자
    versionId: string;
    // 사람이 읽는 판본 이름
    edition: string;
    // 해당 판본의 관련 조항 인용 목록
    citations: readonly RuleCitation[];
}>;

// 규정 체크 항목별 IFAB 조항 인용 근거 정의
export type RuleGuideCheckpoint = Readonly<{
    // 장면을 보며 확인하는 상황 조건
    condition: string;
    // IFAB 규칙에 따른 판단 기준 요약
    criterion: string;
    // 이 항목의 근거가 되는 IFAB 판본별 조항 인용 목록
    citations: readonly RuleCitation[];
}>;

// 질문별 규정 체크 기준 항목 정의
export type RuleGuideTopic = Readonly<{
    // 주제 식별자
    id: ReviewGuideTopicId;
    // 사용자가 궁금해하는 핵심 질문 제목
    question: string;
    // 질문에 대한 핵심 요약 안내
    summary: string;
    // 장면을 보며 확인할 규정 체크 항목 목록
    checkpoints: readonly string[];
    // 각 체크 항목과 대응 IFAB 판본별 조항 인용 목록
    items: readonly RuleGuideCheckpoint[];
    // 두 판본 사이에 달라진 규정 차이 안내
    editionDifference: string | null;
    // 판본 미확정 시 함께 제시하는 IFAB 판본별 조항 목록
    editions: readonly RuleGuideEdition[];
}>;

// 대한축구협회 심판평가협의체 공식 결론 판례 정의
export type OfficialPrecedent = Readonly<{
    // 판례 고유 식별자
    id: string;
    // 등록된 경기 원본과 대응하는 경기 키
    matchKey: string | null;
    // 대회 이름
    competition: "K리그1" | "K리그2";
    // 시즌 연도
    season: string;
    // 라운드 번호
    round: number;
    // 경기 일자
    matchDate: string;
    // 대진 경기 이름
    matchLabel: string;
    // 판정 유형 코드
    category: PrecedentCategory;
    // 화면에 표시할 판정 유형 이름
    categoryLabel: string;
    // 논란 장면 제목
    title: string;
    // 장면 상황 요약
    sceneSummary: string;
    // 주심의 현장 판정과 VAR 개입 요약
    onFieldAndVar: string;
    // 협회 심판평가협의체 공식 결론 구분
    outcome: PrecedentOutcome;
    // 공식 결론 요약 설명
    officialConclusion: string;
    // 협회 공식 발표 일자
    announcedDate: string;
    // 관련 규정 조항 안내 목록
    relatedClauses: readonly string[];
    // 함께 확인할 규정 가이드 주제 목록
    relatedTopics: readonly ReviewGuideTopicId[];
    // 공식 발표 또는 보도 출처 주소 목록
    sourceUrls: readonly string[];
}>;

// 공개 검토 장면에 노출할 사후 교차 대조 요약 정의
export type SceneCrossCheck = Readonly<{
    // 로컬 가설과의 일치 여부
    verdict: CrossCheckVerdict;
    // 화면 기준 장면 유형
    sceneType: CrossCheckSceneType;
    // 확인된 시각 단서 목록
    cues: readonly CrossCheckCue[];
    // 사람 말 한 줄 관찰 요약
    summary: string;
}>;

// 장면별 측정 관측에서 추출한 중립 관찰 단서 요약 정의
export type SceneCues = Readonly<{
    // 주요 경합이나 동작이 시작된 원본 시각 밀리초
    startMs?: number;
    // 주요 경합이나 동작이 끝난 원본 시각 밀리초
    endMs?: number;
    // 관측된 경합·동작 지속 시간 밀리초
    durationMs?: number;
    // 근접 상호작용이 관측된 프레임 수
    frameCount?: number;
    // 반칙 동작 가설이 포착된 프레임 수
    actionFrames?: number;
    // 함께 포착된 동작 유형 목록
    actions?: readonly ("HOLDING" | "PUSHING" | "TACKLE" | "HANDBALL")[];
    // 두 선수 경계 상자가 겹칠 정도로 밀착했는지 여부
    bodyOverlap?: boolean;
    // 손목이 상대 몸통 가까이 닿았는지 여부
    handClose?: boolean;
    // 팔꿈치가 강하게 굽혀진 자세 관측 여부
    armBent?: boolean;
    // 한쪽 선수의 상체가 크게 기울어진 최대 각도
    torsoTiltDeg?: number;
    // 빠른 이동 속도의 돌파 중 경합 여부
    fastMotion?: boolean;
    // 공이 경합 주변에서 관측됐는지 여부
    ballNearby?: boolean;
    // 공 이동 방향의 급격한 꺾임 각도
    ballDeflectDeg?: number;
    // 구간 전후에서 감지된 휘슬 횟수
    whistleCount?: number;
    // 구간 전후에서 감지된 첫 휘슬 시각 밀리초
    whistleMs?: number;
    // 득점 구간과 겹치는지 여부
    nearGoal?: boolean;
    // 그라운드 히트맵 낙상·슬라이딩 단서 포착 여부
    fallDetected?: boolean;
    // 그라운드 히트맵 공 경합·충돌 단서 포착 여부
    hotspotDuel?: boolean;
    // 피치 보정 기반 두 선수 지면 발끝 최소 거리 미터
    pitchDistanceM?: number;
    // 피치 보정 기반 FIFA 페널티박스 위치 관측 구분
    penaltyArea?: "INSIDE_BOX" | "BOX_LINE" | "OUTSIDE_BOX";
    // 페널티박스 경계로부터 바깥쪽 거리 미터
    boxMarginM?: number;
    // 정지 픽셀 잠금 VAR 자막 역추적 여부
    varOverlay?: boolean;
    // 비득점 리플레이의 직전 라이브 원장면 역추적 여부
    replayedOrigin?: boolean;
    // 직후 연속 클로즈업 경기 중단 패턴 역추적 여부
    stoppagePattern?: boolean;
    // 장기 중단 뒤 재개 휘슬의 직전 원인 구간 역추적 여부
    precedingPenalty?: boolean;
    // 사후 교차 대조 결과 요약
    crossCheck?: SceneCrossCheck;
}>;

// 완료 평가와 분리해 제공하는 검토 보조용 후보 장면 정의
export type ReviewSceneView = Readonly<{
    // 후보 고유 식별자
    id: string;
    // 원본 후보 순번
    index: number;
    // 중립 관찰 구분
    kind: ReviewSceneKind;
    // 화면에 표시할 장면 이름
    title: string;
    // 확정 판정이 아님을 명시한 구간 안내
    summary: string;
    // 원본 기준 시작 시각
    startMs: number;
    // 원본 기준 종료 시각
    endMs: number;
    // 재생기에서 먼저 보여줄 핵심 순간의 원본 기준 시각
    focusMs?: number;
    // 구간 전후에서 함께 감지된 휘슬 소리의 원본 기준 시각
    whistleMs?: number | null;
    // 이 장면에서 실제 측정된 중립 관찰 단서 요약
    cues?: SceneCues;
    // 득점 표시 뒤 오르지 않은 점수 표시 관측
    scoreCue?: ScoreCue;
    // 함께 확인할 추천 규정 가이드 주제 목록
    recommendedTopics: readonly ReviewGuideTopicId[];
    // 재생과 미리보기에 사용할 증거 목록
    evidence: readonly Readonly<{
        // 증거 식별자
        evidenceId: string;
        // 증거 형식
        kind: "FRAME" | "CLIP";
    }>[];
}>;

// 확정 판정 구역과 분리해 제공하는 검토 보조 묶음 정의
export type ReviewAssistView = Readonly<{
    // 경기 판본 미확정 시 두 IFAB 판본을 함께 제시한다는 안내
    editionNotice: string;
    // 등록된 원본 경기 키가 있으면 공식 판례 강조 연결에 사용
    matchedMatchKey: string | null;
    // 질문별 IFAB 2025-26과 2026-27 병기 체크 기준 목록
    ruleGuides: readonly RuleGuideTopic[];
    // 완료 평가 외에 사용자가 직접 돌려볼 수 있는 검토 보조 장면 목록
    reviewScenes: readonly ReviewSceneView[];
    // 완료된 득점 장면별 실제 관찰 단서 요약표
    goalCues?: Readonly<Record<string, SceneCues>>;
    // 비교 참고용 K리그 공식 판례 목록
    precedents: readonly OfficialPrecedent[];
}>;
