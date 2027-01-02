// 교차 대조 일치 판정 어휘 목록 정의
export const CROSSCHECK_VERDICTS = Object.freeze(["AGREE", "DISAGREE", "UNCERTAIN"] as const);
// 교차 대조 장면 유형 어휘 목록 정의
export const CROSSCHECK_SCENE_TYPES = Object.freeze([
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
    "DELAY_OR_DISSENT_CARD",
    "GOAL_NORMAL",
    "ORDINARY_PLAY",
    "REPLAY_ONLY",
    "CROWD_OR_BENCH",
    "UNCLEAR"
] as const);
// 교차 대조 시각 단서 어휘 목록 정의
export const CROSSCHECK_CUES = Object.freeze([
    "PLAYER_DOWN",
    "REFEREE_WHISTLE_OR_STOP",
    "PENALTY_SIGNAL",
    "CARD_SHOWN",
    "ASSISTANT_FLAG",
    "VAR_GRAPHIC",
    "MEDICAL_STAFF",
    "PLAYER_PROTEST",
    "SCORE_UNCHANGED_AFTER_GOAL",
    "GOAL_CELEBRATION",
    "FACE_OR_HEAD_HIT",
    "HANDBALL_GESTURE",
    "YELLOW_CARD_ONLY"
] as const);

// 교차 대조 일치 판정 구분 정의
export type CrossCheckVerdict = (typeof CROSSCHECK_VERDICTS)[number];
// 교차 대조 장면 유형 구분 정의
export type CrossCheckSceneType = (typeof CROSSCHECK_SCENE_TYPES)[number];
// 교차 대조 시각 단서 구분 정의
export type CrossCheckCue = (typeof CROSSCHECK_CUES)[number];

// 과거 영상 관찰 결과와의 하위 호환 타입
export type LegacySceneObservation = Readonly<{
    // 관찰에 사용한 로컬 모델
    model: string;
    // 확인 가능한 사건 유형
    category: "PUSHING" | "OTHER" | "UNKNOWN";
    // 접촉의 관측 여부
    contact: "YES" | "NO" | "UNKNOWN";
    // 상대 선수 이동 변화
    displacement: "clear" | "none" | "possible" | "uncertain";
    // 모델이 본 카메라 충족도
    camera: "LOW" | "MEDIUM" | "HIGH";
    // 모델 관찰 요약
    summary: string;
    // 실제 입력 프레임 시각
    timestamps: readonly number[];
}>;

// 외부 멀티모달 API 사후 교차 대조 관측 자료 정의
export type CrossCheckObservation = Readonly<{
    // 교차 대조 자료 구조 판본
    schemaVersion: "scene-crosscheck-v1";
    // 대조에 사용한 모델 식별자
    model: string;
    // 로컬 가설과의 대조 일치 여부
    verdict: CrossCheckVerdict;
    // 화면 기준 장면 유형 분류
    sceneType: CrossCheckSceneType;
    // 화면에서 확인한 시각 단서 목록
    cues: readonly CrossCheckCue[];
    // 모델 대조 확신도
    confidence: number;
    // 사람 말 한 줄 관찰 요약
    summary: string;
    // 실제 입력 프레임 시각
    timestamps: readonly number[];
}>;

// 영상 관찰 결과 공용 타입 정의
export type SceneObservation = LegacySceneObservation | CrossCheckObservation;

// 허용 어휘 포함 여부 확인
const inList = (value: unknown, allowed: readonly string[]): value is string =>
    typeof value === "string" && allowed.includes(value);

// 프레임 시각 배열 범위와 정수 여부 확인
const validTimestamps = (value: unknown): value is readonly number[] =>
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= 8 &&
    value.every((time) => Number.isSafeInteger(time) && time >= 0);

// 사후 교차 대조 응답 경계 검증
export const crossCheckData = (value: unknown): value is CrossCheckObservation => {
    // 배열과 빈 응답 차단
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    // 검증할 필드 조회
    const item = value as Record<string, unknown>;
    // 필수 판본과 허용 어휘 및 확신도와 시각 범위 확인
    return (
        item.schemaVersion === "scene-crosscheck-v1" &&
        typeof item.model === "string" &&
        item.model.length > 0 &&
        item.model.length <= 128 &&
        inList(item.verdict, CROSSCHECK_VERDICTS) &&
        inList(item.sceneType, CROSSCHECK_SCENE_TYPES) &&
        Array.isArray(item.cues) &&
        item.cues.length <= 10 &&
        item.cues.every((cue) => inList(cue, CROSSCHECK_CUES)) &&
        typeof item.confidence === "number" &&
        Number.isFinite(item.confidence) &&
        item.confidence >= 0 &&
        item.confidence <= 1 &&
        typeof item.summary === "string" &&
        item.summary.trim().length > 0 &&
        item.summary.length <= 240 &&
        validTimestamps(item.timestamps)
    );
};

// 과거 모델 관찰 출력 경계 검증
const legacyObservationData = (value: unknown): value is LegacySceneObservation => {
    // 배열과 빈 응답 차단
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    // 검증할 필드 조회
    const item = value as Record<string, unknown>;
    // 문자열 길이와 허용 어휘와 프레임 시각 확인
    return (
        typeof item.model === "string" &&
        item.model.length > 0 &&
        item.model.length <= 128 &&
        inList(item.category, ["PUSHING", "OTHER", "UNKNOWN"]) &&
        inList(item.contact, ["YES", "NO", "UNKNOWN"]) &&
        inList(item.displacement, ["clear", "none", "possible", "uncertain"]) &&
        inList(item.camera, ["LOW", "MEDIUM", "HIGH"]) &&
        typeof item.summary === "string" &&
        item.summary.trim().length > 0 &&
        item.summary.length <= 1200 &&
        validTimestamps(item.timestamps)
    );
};

// 모델 출력은 경계에서 다시 검증
export const observationData = (value: unknown): value is SceneObservation =>
    crossCheckData(value) || legacyObservationData(value);
