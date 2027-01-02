// 검토 보조 장면 구분과 관찰 단서 형식 읽음
import type { CandidateView } from "@replay/application";
import type {
    BroadcastCue,
    ReviewGuideTopicId,
    ReviewSceneKind,
    ReviewSceneView,
    RuleCitation,
    SceneCues,
    ScoreCue
} from "@replay/shared-types";
import { clause } from "../RulePanel/model";
import { time } from "../SceneList/model";

// 결론 분기와 단서 칩의 시각적 강조 강도 구분 정의
type OutcomeTone = "safe" | "info" | "warn" | "danger";

// 장면에서 실제 관측된 핵심 단서 칩 한 건 정의
type CueChip = Readonly<{
    // 화면에 표시할 짧은 관측 문구
    label: string;
    // 강조 강도
    tone: OutcomeTone;
}>;

// 규정 적용 결과 분기 한 건의 자료 구조 정의
type SceneOutcome = Readonly<{
    // 결과 판정이나 재개 유형의 짧은 배지
    verdict: string;
    // 어떤 상황이면 이 결과에 해당하는지 설명
    when: string;
    // 강조 강도
    tone: OutcomeTone;
}>;

// 장면별 문제-규정-결론 설명 묶음 정의
export type SceneStory = Readonly<{
    // 좌측 목록과 하단 카드에 표시할 짧은 유형 이름
    shortKind: string;
    // 상단 상태 배지 문구
    badge: string;
    // 이 장면만의 특징이 드러나는 제목
    headline: string;
    // 이 장면에서 실제 측정된 핵심 단서 칩 목록
    chips: readonly CueChip[];
    // 왜 이 장면이 문제가 되는지 이 클립 관측 기준으로 설명
    why: string;
    // 근거가 되는 IFAB 규정 조항 짧은 이름
    ruleTitle: string;
    // 이 장면 상황에 맞춘 IFAB 규정 핵심 풀이
    ruleBody: string;
    // 규정 적용 시 영상 상황에 따라 갈리는 결과 목록
    outcomes: readonly SceneOutcome[];
    // 자동 확정이 아님을 알리는 경계 문구
    boundary: string;
    // 접이식 상세 영역에 분리 보관할 세부 관측 수치 문자열
    techDetail?: string;
    // 접이식 공식 IFAB 조항 출처로 연결할 주제 목록
    topics: readonly ReviewGuideTopicId[];
}>;

// 득점 관련 VAR 범위 장면의 고유 설명 묶음 정의
type GoalStory = Readonly<{
    // 이 득점 장면만의 고유 제목
    headline: string;
    // 이 득점 장면에서 관측된 핵심 단서 칩 목록
    chips: readonly CueChip[];
    // 왜 이 득점 장면을 확인하는지 이 클립 관측 기준으로 설명
    why: string;
    // 근거 규정 짧은 이름
    ruleTitle: string;
    // 대회요강과 IFAB 규정 핵심 풀이
    ruleBody: string;
    // 규정 적용 결과 분기 목록
    outcomes: readonly SceneOutcome[];
}>;

// 동작 유형별 한글 이름 정의
const ACTION_NAMES: Readonly<Record<string, string>> = {
    HOLDING: "잡기",
    PUSHING: "밀기",
    TACKLE: "태클",
    HANDBALL: "핸드볼"
};

// 사후 교차 대조 시각 단서 한글 이름 정의
const CROSSCHECK_CUE_LABELS: Readonly<Record<string, string>> = {
    ASSISTANT_FLAG: "부심 깃발",
    VAR_GRAPHIC: "VAR 화면",
    PENALTY_SIGNAL: "PK 신호",
    CARD_SHOWN: "카드 제시",
    MEDICAL_STAFF: "의료진 투입",
    PLAYER_PROTEST: "선수 항의",
    PLAYER_DOWN: "선수 쓰러짐",
    REFEREE_WHISTLE_OR_STOP: "휘슬·중단",
    SCORE_UNCHANGED_AFTER_GOAL: "득점 후 점수 미변동",
    FACE_OR_HEAD_HIT: "안면·머리 충격",
    HANDBALL_GESTURE: "핸드볼 어필",
    YELLOW_CARD_ONLY: "옐로카드 제시"
};

// 사후 교차 대조 비쟁점 장면 유형 집합 정의
const CROSSCHECK_NOISE_TYPES: ReadonlySet<string> = new Set([
    "ORDINARY_PLAY",
    "GOAL_NORMAL",
    "REPLAY_ONLY",
    "CROWD_OR_BENCH",
    "UNCLEAR"
]);

// 사후 교차 대조 장면 유형 한글 이름 정의
const CROSSCHECK_TYPE_LABELS: Readonly<Record<string, string>> = {
    OFFSIDE_FLAG: "오프사이드·깃발",
    INJURY_STOPPAGE: "부상·중단",
    PROTEST_CONFRONTATION: "판정 항의",
    GOAL_DISALLOWED_SUSPECT: "득점 취소 의심",
    VAR_REVIEW: "VAR 확인",
    FACE_STRIKE_OR_INJURY: "안면 가격·부상",
    HANDBALL_APPEAL: "핸드볼 의혹",
    PENALTY_NON_CALL: "PK 미선언 의심",
    CARD_SEVERITY_REVIEW: "경고·퇴장 논란",
    DELAY_OR_DISSENT_CARD: "경고·항의 중단"
};

// 오디오 부재 또는 미보존을 나타내는 분석 한계 코드 집합 정의
const AUDIO_MISSING_LIMITATIONS: ReadonlySet<string> = new Set([
    "audio_evidence_incomplete",
    "audio_absent",
    "no_source_audio",
    "audio_not_preserved",
    "audio_unavailable"
]);

// 분석 한계 목록 기준 음향 관측 가능 여부 확인
export const audioAvailable = (limitations?: readonly string[]): boolean =>
    !(limitations ?? []).some((item) => AUDIO_MISSING_LIMITATIONS.has(item));

// 규정 인용 목록을 중복 없는 조항 요약 문자열로 변환
export const citationSummary = (citations?: readonly RuleCitation[]): string | null => {
    if (!citations || citations.length === 0) return null;
    const labels = [...new Set(citations.map((item) => clause(item)))];
    return labels.length > 0 ? labels.join(" · ") : null;
};

// 지속 시간과 프레임 수의 괄호 보조 표기 조합
const detailParens = (duration: string | null, frames: string | null): string => {
    const parts = [duration, frames].filter((item): item is string => Boolean(item));
    return parts.length > 0 ? `(${parts.join(" · ")})` : "";
};

// 원본 시각을 재생 구간 범위 안으로 제한
const clampMs = (value: number, minMs: number, maxMs: number): number =>
    Math.max(minMs, Math.min(maxMs, value));

// 밀리초 길이를 초 단위 소수 한 자리 표기로 변환
const secondsText = (ms: number): string => `${(Math.max(100, ms) / 1000).toFixed(1)}초`;

// 관측 시작과 종료 시각 범위 문자열 생성
const spanText = (startMs?: number, endMs?: number): string | null => {
    if (typeof startMs !== "number") return null;
    const head = time(startMs);
    if (typeof endMs !== "number" || endMs <= startMs + 900) return `${head} 무렵`;
    return `${head}~${time(endMs)}`;
};

// 장면별 실제 측정 단서 중 핵심 원인 우선 상위 4개 선별해 한 줄 칩 목록 생성
const cueChips = (
    cues: SceneCues | undefined,
    whistleMs?: number | null,
    hasAudio = true
): readonly CueChip[] => {
    const chips: CueChip[] = [];
    if (!cues && typeof whistleMs !== "number") return chips;
    const wMs = typeof cues?.whistleMs === "number" ? cues.whistleMs : whistleMs;
    // 직접 중단 원인인 휘슬과 동작 신호를 위치·기하 단서보다 먼저 배치
    if (typeof wMs === "number") {
        const repeat = cues?.whistleCount && cues.whistleCount > 1 ? ` ${cues.whistleCount}회` : "";
        chips.push({ label: `휘슬${repeat} (${time(wMs)})`, tone: "danger" });
    }
    if (cues?.actions && cues.actions.length > 0) {
        const names = cues.actions.map((item) => ACTION_NAMES[item] ?? item).join("·");
        chips.push({ label: `${names} 신호`, tone: "warn" });
    }
    if (cues?.penaltyArea === "INSIDE_BOX") {
        chips.push({ label: "페널티박스 안 (PK 검토 위치)", tone: "danger" });
    } else if (cues?.penaltyArea === "BOX_LINE") {
        chips.push({ label: "페널티박스 경계 부근", tone: "warn" });
    } else if (cues?.penaltyArea === "OUTSIDE_BOX") {
        const dist =
            typeof cues.boxMarginM === "number" ? `약 ${cues.boxMarginM.toFixed(1)}m · ` : "";
        chips.push({ label: `페널티박스 밖 (${dist}프리킥 위치)`, tone: "info" });
    }
    if (cues?.nearGoal) {
        chips.push({ label: "득점 직전 전개", tone: "danger" });
    }
    if (cues?.fallDetected) {
        chips.push({ label: "낙상·충돌 감지(2D)", tone: "warn" });
    } else if (cues?.hotspotDuel) {
        chips.push({ label: "공 경합·충돌(2D)", tone: "info" });
    }
    if (typeof cues?.pitchDistanceM === "number") {
        chips.push({
            label: `지면 거리 약 ${cues.pitchDistanceM.toFixed(1)}m`,
            tone: cues.pitchDistanceM <= 1.2 ? "warn" : "info"
        });
    }
    if (typeof wMs !== "number" && hasAudio && cues && (cues.frameCount ?? 0) > 0) {
        chips.push({ label: "직후 휘슬 없음", tone: "safe" });
    }
    if (
        typeof cues?.ballDeflectDeg === "number" &&
        (cues.ballNearby || cues.actions?.includes("HANDBALL"))
    ) {
        chips.push({ label: `공 꺾임 ${cues.ballDeflectDeg}°`, tone: "danger" });
    } else if (cues?.ballNearby) {
        chips.push({ label: "공 근접", tone: "info" });
    }
    if (typeof cues?.durationMs === "number" && cues.durationMs >= 200) {
        chips.push({
            label: `근접 ${secondsText(cues.durationMs)}`,
            tone: cues.durationMs >= 3000 ? "warn" : "info"
        });
    }
    if (cues?.fastMotion) {
        chips.push({ label: "고속 전개", tone: "info" });
    }
    if (typeof cues?.torsoTiltDeg === "number") {
        chips.push({ label: `상체 기울임 ${cues.torsoTiltDeg}°`, tone: "warn" });
    }
    if (cues?.handClose) {
        chips.push({ label: "손목 근접(2D)", tone: "warn" });
    } else if (cues?.bodyOverlap) {
        chips.push({ label: "화면 겹침(2D)", tone: "info" });
    }
    const cc = cues?.crossCheck;
    if (cc?.verdict === "AGREE" && !CROSSCHECK_NOISE_TYPES.has(cc.sceneType)) {
        const cueLabel = cc.cues
            .map((item) => CROSSCHECK_CUE_LABELS[item])
            .find((item): item is string => Boolean(item));
        chips.push({
            label: cueLabel ?? "화면 대조 일치",
            tone: cueLabel ? "warn" : "info"
        });
    }
    return chips.slice(0, 4);
};

// 측정된 근접과 자세 단서를 명사형 구절로 조합
const bodyPhrase = (cues: SceneCues): string => {
    const parts: string[] = [];
    if (cues.handClose && cues.bodyOverlap) {
        parts.push("가까이 엉켜 손이 닿을 듯한");
    } else if (cues.handClose) {
        parts.push("상대 가까이로 손이 다가간");
    } else if (cues.bodyOverlap) {
        parts.push("두 선수의 몸이 가깝게 겹친");
    } else {
        parts.push("두 선수가 가깝게 붙은");
    }
    if (typeof cues.torsoTiltDeg === "number" && cues.torsoTiltDeg >= 30) {
        parts.push("상체가 크게 기운");
    } else if (cues.armBent) {
        parts.push("팔을 굽힌");
    } else if (cues.fastMotion) {
        parts.push("빠르게 전개된");
    }
    return `${parts.join(" · ")} 움직임`;
};

// 측정된 근접과 자세 단서를 완결된 한국어 서술 문장으로 조합
const bodyNarrative = (cues: SceneCues): string =>
    `${bodyPhrase(cues)}이 포착됐습니다`;

// 접이식 영역에 넣을 세부 측정 수치 문장 생성
const techSummary = (cues: SceneCues | undefined, frames: string | null): string | undefined => {
    if (!cues) return undefined;
    const notes: string[] = [];
    if (frames) notes.push(`관측 ${frames}`);
    if (typeof cues.pitchDistanceM === "number") {
        notes.push(`지면 거리 약 ${cues.pitchDistanceM.toFixed(1)}m`);
    }
    if (typeof cues.torsoTiltDeg === "number") notes.push(`상체 기울임 ${cues.torsoTiltDeg}°`);
    if (cues.bodyOverlap) notes.push("화면 겹침(2D 기준 · 실제 접촉은 영상 확인)");
    else if (cues.handClose) notes.push("손목 근접(2D 기준 · 실제 접촉은 영상 확인)");
    return notes.length > 0 ? `상세 관측 수치 · ${notes.join(" · ")}` : undefined;
};

// 휘슬 감지 여부에 따른 짧은 음향 문장 생성
const whistleNarrative = (
    cues: SceneCues | undefined,
    whistleMs?: number | null,
    hasAudio = true
): string => {
    const wMs = typeof cues?.whistleMs === "number" ? cues.whistleMs : whistleMs;
    if (typeof wMs === "number") {
        const repeat =
            cues?.whistleCount && cues.whistleCount > 1 ? ` ${cues.whistleCount}회` : "";
        return `${time(wMs)} 부근에서 주심 휘슬 소리가${repeat} 함께 감지됐습니다`;
    }
    if (cues?.nearGoal) {
        return "득점 직전 전개(APP)와 겹쳐 공격팀 반칙 시 골 취소 사유입니다";
    }
    if (hasAudio && cues && (cues.frameCount ?? 0) > 0) {
        return "직후 휘슬 없이 속행돼 정당한 경합인지 확인이 필요합니다";
    }
    return "";
};

// 점수 관찰 상태별 목록과 카드의 짧은 이름 표 정의
export const SCORE_NAMES: Readonly<Record<ScoreCue["state"], string>> = {
    KEPT: "점수 변화 없음",
    REVERTED: "점수 되돌아감"
};

// 점수를 확인한 화면 표시별 이름 표 정의
const SCORE_BOARDS: Readonly<Record<ScoreCue["basis"], string>> = {
    SCORE_BUG: "점수판",
    RESULT_GRAPHIC: "경기 결과 표시"
};

// 점수 관찰의 제목과 확인 시각 칩과 근거 문장 생성
const scoreText = (
    cue: ScoreCue,
    goalAt: string | null
): Readonly<{ headline: string; chip: CueChip; why: string }> => {
    const lead = goalAt ? `${goalAt} GOAL 표시 뒤` : "GOAL 표시 뒤";
    const board = SCORE_BOARDS[cue.basis];
    const seenAt = time(cue.atMs);
    const kept = cue.state === "KEPT";
    const fact = kept
        ? `${seenAt}에 보인 ${board}의 점수가 GOAL 표시 전과 같습니다`
        : `올랐던 ${board}의 점수가 ${seenAt}에 GOAL 표시 전으로 되돌아갔습니다`;
    return {
        headline: kept
            ? `${lead} 점수 표시가 오르지 않은 장면`
            : `${lead} 점수 표시가 올랐다가 되돌아간 장면`,
        chip: { label: `${SCORE_NAMES[cue.state]} (${seenAt})`, tone: "warn" },
        why: `${fact}. 득점 취소 여부와 사유는 확인되지 않았습니다. 주심 신호와 경기 재개 방식을 영상에서 확인하세요`
    };
};

// 득점 범위만 완료된 후보를 단순 득점과 문제 단서가 있는 득점으로 구분
export const goalState = (
    candidate: CandidateView,
    cues: SceneCues | undefined
): "PLAIN" | "ISSUE" | null => {
    const scope = candidate.varScopeEvaluation;
    const goalScope =
        scope?.kind === "COMPETITION_VAR_SCOPE" &&
        scope.status === "COMPLETED" &&
        scope.topic === "GOAL_RELATED";
    const evaluated =
        candidate.automaticJudgment?.status === "COMPLETED" ||
        (candidate.incidentEvaluations?.some((item) => item.conclusions.length > 0) ?? false);
    if (!goalScope || evaluated) return null;
    const issue =
        candidate.scoreCue !== undefined ||
        (cues?.actions?.length ?? 0) > 0 ||
        typeof cues?.whistleMs === "number";
    return issue ? "ISSUE" : "PLAIN";
};

// 장면 유형별 좌측 목록용 짧은 표시 이름 반환
const kindShortLabel = (kind: ReviewSceneKind): string => {
    switch (kind) {
        case "HOLDING_REVIEW":
            return "잡기 경합";
        case "PUSHING_REVIEW":
            return "밀기 경합";
        case "TACKLE_REVIEW":
            return "태클 경합";
        case "HANDBALL_REVIEW":
            return "핸드볼 후보";
        case "WHISTLE_STOP":
            return "휘슬·중단";
        case "DUEL_CONTACT":
            return "근접 경합";
        case "CORNER_PATTERN":
            return "코너킥 관찰";
        case "GOAL_REVIEW":
            return "득점 검토";
        default:
            return "화면 변화";
    }
};

// 검토 후보 장면의 관찰 단서를 반영한 짧은 유형 이름 반환
export const sceneShortLabel = (scene: ReviewSceneView): string => {
    if (scene.kind === "GOAL_REVIEW" && scene.scoreCue) {
        return SCORE_NAMES[scene.scoreCue.state];
    }
    const cues = scene.cues;
    if (cues?.crossCheck?.verdict === "AGREE") {
        const ccLabel = CROSSCHECK_TYPE_LABELS[cues.crossCheck.sceneType];
        if (ccLabel) return ccLabel;
    }
    if (cues?.varOverlay) return "VAR 확인";
    if (cues?.precedingPenalty) return "PK·중단 원인";
    if (cues?.replayedOrigin) return "리플레이 원장면";
    if (cues?.stoppagePattern) return "경기 중단";
    if (scene.kind === "DUEL_CONTACT") {
        const hasWhistle =
            typeof cues?.whistleMs === "number" || typeof scene.whistleMs === "number";
        if (hasWhistle) return "휘슬 경합";
        if (cues?.nearGoal) return "득점 직전 경합";
        if (cues?.ballNearby && typeof cues.ballDeflectDeg === "number" && cues.ballDeflectDeg >= 25) {
            return "공 충돌·낙상";
        }
        if (cues?.ballNearby && cues.fastMotion) {
            return cues.fallDetected ? "고속 낙상·충돌" : "고속 공 경합";
        }
        if (cues?.ballNearby === false && (cues.fallDetected || (cues.torsoTiltDeg ?? 0) >= 30)) {
            return (cues.durationMs ?? 0) >= 7000 ? "오프더볼 경합" : "순간 충돌·낙상";
        }
        if (cues?.fallDetected) {
            return typeof cues.durationMs === "number" && cues.durationMs < 3000
                ? "짧은 공 다툼"
                : "낙상·충돌";
        }
        if (cues?.hotspotDuel) return "공 경합";
    }
    return kindShortLabel(scene.kind);
};

// 편집 역추적 설명에 쓸 짧은 위치 표기 생성
const areaShort = (cues: SceneCues): string | null => {
    if (cues.penaltyArea === "INSIDE_BOX") return "페널티박스 안";
    if (cues.penaltyArea === "BOX_LINE") return "박스 경계";
    if (cues.penaltyArea === "OUTSIDE_BOX") {
        return typeof cues.boxMarginM === "number"
            ? `박스 밖 약 ${cues.boxMarginM.toFixed(1)}m`
            : "박스 밖";
    }
    return null;
};

// 편집 역추적 장면의 실제 관측 단서 문구 조합
const cueSummary = (cues: SceneCues): string | null => {
    const parts: string[] = [];
    if (typeof cues.pitchDistanceM === "number") {
        parts.push(`지면 거리 약 ${cues.pitchDistanceM.toFixed(1)}m`);
    }
    if (typeof cues.torsoTiltDeg === "number") {
        parts.push(`상체 ${cues.torsoTiltDeg}° 기울어짐`);
    } else if (cues.fallDetected) {
        parts.push("넘어짐 감지");
    }
    if (cues.hotspotDuel) {
        parts.push("공 주변 경합");
    }
    if (cues.handClose) {
        parts.push("손·팔 근접");
    }
    return parts.length > 0 ? parts.join(" · ") : null;
};

// 편집 역추적 장면의 휘슬 요약 구절 생성
const whistlePhrase = (
    hasWhistle: boolean,
    wMsRaw: number | null,
    whistleCount?: number
): string | null => {
    if (!hasWhistle || wMsRaw === null) return null;
    const countText =
        typeof whistleCount === "number" && whistleCount >= 2 ? ` ${whistleCount}회` : "";
    return `${time(wMsRaw)} 휘슬${countText}`;
};

// 중계 편집·역추적 근거가 있는 장면의 사람 말 설명 카드 생성
const editorialStory = (
    scene: ReviewSceneView,
    span: string,
    chips: readonly CueChip[],
    boundary: string,
    hasWhistle: boolean,
    wMsRaw: number | null
): SceneStory | null => {
    const cues = scene.cues;
    if (!cues) return null;
    const area = areaShort(cues);
    const observed = cueSummary(cues);
    const whistleText = whistlePhrase(hasWhistle, wMsRaw, cues.whistleCount);
    const whistleNote = whistleText ? ` (${whistleText} 동반)` : "";
    const fallOrTilt = Boolean(
        cues.fallDetected || (typeof cues.torsoTiltDeg === "number" && cues.torsoTiltDeg >= 30)
    );
    const hasContact = Boolean(
        fallOrTilt ||
            cues.hotspotDuel ||
            cues.bodyOverlap ||
            typeof cues.pitchDistanceM === "number"
    );
    if (cues.varOverlay) {
        const headline = `${span} ${area ? `${area} ` : ""}VAR 판독으로 이어진 라이브 장면`;
        const detail = [observed, whistleText].filter(Boolean).join(" · ");
        const why = detail
            ? `${span} 구간(${detail}) 직후 방송 화면에 VAR 확인 자막이 표시돼 원장면을 찾아 올렸습니다. 오심이나 개입 필요 여부는 영상을 직접 확인하세요.`
            : `뒤이어 방송 화면에 VAR 확인 자막이 표시돼 그 직전 라이브 구간(${span})을 찾아 올렸습니다${whistleNote}. 오심이나 개입 필요 여부는 영상을 직접 확인하세요.`;
        return {
            shortKind: "VAR 확인",
            badge: "VAR 자막 역추적 · 자동 확정 아님",
            headline,
            chips: [{ label: "VAR 자막 포착", tone: "danger" as const }, ...chips].slice(0, 4),
            why,
            ruleTitle: "IFAB VAR 프로토콜 (4대 개입 범주)",
            ruleBody:
                "VAR은 득점 · 페널티킥 · 다이렉트 퇴장 · 선수 오인 네 가지 중 명백한 오류나 놓친 중대 사건에만 개입합니다",
            outcomes: [
                {
                    verdict: "원심 유지 · 정상 진행",
                    when: "명백한 오류나 놓친 반칙이 확인되지 않은 경우",
                    tone: "safe"
                },
                {
                    verdict: "PK · 득점 취소 등 판정 변경",
                    when: "박스 안 반칙·핸드볼·오프사이드 등 명백한 오류가 확인된 경우",
                    tone: "warn"
                },
                {
                    verdict: "다이렉트 퇴장 · 선수 오인 정정",
                    when: "심각한 반칙이나 카드 대상 착오가 확인된 경우",
                    tone: "danger"
                }
            ],
            boundary,
            topics: ["VAR_INTERVENTION", "FOUL_JUDGMENT", "RESTART_DECISION"]
        };
    }
    if (cues.precedingPenalty) {
        const outsideBox = cues.penaltyArea === "OUTSIDE_BOX";
        const detail = [observed, whistleText].filter(Boolean).join(" · ");
        if (outsideBox) {
            const headline = `${span} ${area ? `${area} ` : ""}${fallOrTilt ? "충돌·" : ""}장기 중단 직전 라이브 구간`;
            const why = detail
                ? `긴 경기 중단 뒤 재개 휘슬이 감지돼 ${span} 구간(${detail})을 먼저 올렸습니다. 프리킥 반칙·경고·부상 중단 여부를 확인하세요.`
                : `긴 경기 중단 뒤 재개 휘슬이 감지돼 직전 라이브 구간(${span})을 찾아 올렸습니다${whistleNote}. 프리킥 반칙·경고·부상 중단 여부를 확인하세요.`;
            return {
                shortKind: "장기 중단 원인",
                badge: "장기 중단 역추적 · 자동 확정 아님",
                headline,
                chips: [{ label: "장기 중단 역추적", tone: "info" as const }, ...chips].slice(0, 4),
                why,
                ruleTitle: "IFAB 제12조(반칙) · 제13조(프리킥) · 제5조",
                ruleBody:
                    "박스 밖 반칙은 직접·간접 프리킥으로 재개하며, 부상·경고·퇴장 사유로 중단이 길어질 수 있습니다",
                outcomes: [
                    {
                        verdict: "비접촉 · 부상 중단",
                        when: "신체 반칙 없이 부상이나 공 아웃으로 중단된 경우",
                        tone: "safe"
                    },
                    {
                        verdict: "프리킥 반칙 · 경고",
                        when: "박스 밖 접촉 반칙이나 유망 공격 저지가 확인된 경우",
                        tone: "warn"
                    },
                    {
                        verdict: "퇴장 대상 · VAR 검토",
                        when: "심각한 반칙이나 폭력 행위가 의심되는 경우",
                        tone: "danger"
                    }
                ],
                boundary,
                topics: ["FOUL_JUDGMENT", "RESTART_DECISION", "VAR_INTERVENTION"]
            };
        }
        const headline = `${span} ${area ? `${area} ` : ""}${fallOrTilt ? "충돌·" : ""}페널티킥·중단 직전 라이브 구간`;
        const why = detail
            ? `긴 경기 중단 뒤 재개 휘슬이 감지돼 ${span} 구간(${detail})을 먼저 올렸습니다. 박스 안 반칙·핸드볼·공 선터치 여부를 확인하세요.`
            : `긴 경기 중단 뒤 재개 휘슬이 감지돼 킥 장면 대신 직전 라이브 구간(${span})을 찾아 올렸습니다${whistleNote}. 박스 안 반칙·핸드볼·공 선터치 여부를 확인하세요.`;
        return {
            shortKind: "PK·중단 원인",
            badge: "PK·장기 중단 역추적 · 자동 확정 아님",
            headline,
            chips: [{ label: "PK·중단 역추적", tone: "danger" as const }, ...chips].slice(0, 4),
            why,
            ruleTitle: "IFAB 제14조(페널티킥) · 제12조(반칙) · VAR",
            ruleBody:
                "인플레이 중 페널티박스 안 수비수 반칙·핸드볼은 PK이며, PK 판정과 미선언은 모두 VAR 검토 범주입니다",
            outcomes: [
                {
                    verdict: "정당한 경합 · 공 선터치",
                    when: "수비수가 반칙 없이 공을 먼저 처리한 경우",
                    tone: "safe"
                },
                {
                    verdict: "박스 안 반칙 · 핸드볼 → PK",
                    when: "부주의·무모한 접촉이나 부자연스러운 팔 확대가 확인된 경우",
                    tone: "warn"
                },
                {
                    verdict: "명백한 PK 오류 → VAR 검토",
                    when: "현장 판정과 실제 접촉이 뚜렷하게 어긋나는 경우",
                    tone: "danger"
                }
            ],
            boundary,
            topics: ["FOUL_JUDGMENT", "VAR_INTERVENTION", "RESTART_DECISION"]
        };
    }
    if (cues.replayedOrigin) {
        const insideBox = cues.penaltyArea === "INSIDE_BOX" || cues.penaltyArea === "BOX_LINE";
        const clashLabel = fallOrTilt ? "충돌·넘어짐" : "밀착 경합";
        const headline =
            insideBox && hasWhistle && wMsRaw !== null
                ? `${span} ${area} 경합 · ${time(wMsRaw)} 휘슬 뒤 리플레이`
                : insideBox && hasContact
                  ? `${span} ${area} ${clashLabel} · 리플레이 원장면`
                  : whistleText && hasContact
                    ? `${span} ${whistleText} 중단 · 리플레이 원장면`
                    : area && hasContact
                      ? `${span} ${area} ${clashLabel} · 리플레이 원장면`
                      : `${span} 득점 외 중계 리플레이로 다시 비춘 장면`;
        const leadParts = [area, observed].filter(Boolean);
        const checkGuide = insideBox
            ? "페널티박스 안 반칙·핸드볼과 공 선터치 여부를 1.0x 정상 속도로 확인하세요."
            : whistleText
              ? "휘슬 직전 접촉 반칙인지 오프사이드·볼 아웃 중단인지 1.0x로 확인하세요."
              : "프리킥 반칙이나 위험한 충돌 여부로 리플레이가 붙었는지 1.0x로 확인하세요.";
        const why =
            leadParts.length > 0
                ? `${span}에서 ${leadParts.join(" · ")}이 관측됐고${whistleText ? ` ${whistleText} 뒤` : ""} 중계 리플레이가 붙었습니다. ${checkGuide}`
                : `득점과 무관한 중계 리플레이가 이어진 원래 구간(${span})${whistleNote}입니다. ${checkGuide}`;
        return {
            shortKind: "리플레이 원장면",
            badge: "리플레이 역추적 · 자동 확정 아님",
            headline,
            chips: [{ label: "리플레이 원장면", tone: "warn" as const }, ...chips].slice(0, 4),
            why,
            ruleTitle: "IFAB 제12조(반칙) · 제11조(오프사이드) · VAR",
            ruleBody:
                "접촉 강도는 슬로모션이 아닌 정상 속도(1.0x)로 확인해야 하며, PK·퇴장·득점 취소 사안만 VAR 대상입니다",
            outcomes: [
                {
                    verdict: "정당한 경합 · 노파울",
                    when: "1.0x에서 자연스러운 몸싸움이나 공 선터치인 경우",
                    tone: "safe"
                },
                {
                    verdict: "반칙 · 오프사이드 확인",
                    when: "잡기·밀기·태클 반칙이나 오프사이드가 확인된 경우",
                    tone: "warn"
                },
                {
                    verdict: "카드 · VAR 대상 사안",
                    when: "위험한 접촉이나 박스 안 중대 반칙이 확인된 경우",
                    tone: "danger"
                }
            ],
            boundary,
            topics: ["FOUL_JUDGMENT", "RESTART_DECISION", "VAR_INTERVENTION"]
        };
    }
    if (cues.stoppagePattern) {
        const headline = `${span} ${area ? `${area} ` : ""}${whistleText ? `${whistleText} 후 ` : "직후 "}경기가 멈춘 라이브 장면`;
        const detail = [area, observed].filter(Boolean).join(" · ");
        const why = detail
            ? `${span}(${detail}) 직후 클로즈업 화면이 길게 이어지며 경기가 멈췄습니다${whistleNote}. 반칙·오프사이드·부상 중 중단 원인을 확인하세요.`
            : `이 라이브 구간(${span}) 직후 클로즈업 화면이 길게 이어지며 경기가 멈췄습니다${whistleNote}. 반칙·오프사이드·부상 중 중단 원인을 확인하세요.`;
        return {
            shortKind: "경기 중단",
            badge: "중단 패턴 역추적 · 자동 확정 아님",
            headline,
            chips: [{ label: "경기 중단 포착", tone: "info" as const }, ...chips].slice(0, 4),
            why,
            ruleTitle: "IFAB 제5조(주심 판정) · 제12조(반칙)",
            ruleBody:
                "중단 원인이 신체 반칙이면 직접 프리킥·PK, 오프사이드나 비접촉 위반이면 간접 프리킥으로 재개합니다",
            outcomes: [
                {
                    verdict: "비접촉 중단 · 오프사이드",
                    when: "신체 반칙 없이 오프사이드나 부상으로 멈춘 경우",
                    tone: "safe"
                },
                {
                    verdict: "접촉 반칙 → 직접 프리킥 / PK",
                    when: "직전 동작에서 상대를 막거나 넘어뜨린 경우",
                    tone: "warn"
                },
                {
                    verdict: "PK · 퇴장 오심만 VAR 대상",
                    when: "일반 프리킥이나 단순 경고는 VAR 개입 대상 아님",
                    tone: "info"
                }
            ],
            boundary,
            topics: ["FOUL_JUDGMENT", "RESTART_DECISION", "VAR_INTERVENTION"]
        };
    }
    return null;
};

// 검토 후보 장면 하나의 실제 측정 단서로 고유한 설명 생성
const baseReviewStory = (scene: ReviewSceneView, hasAudio = true): SceneStory => {
    const cues = scene.cues;
    const focusMs = clampMs(scene.focusMs ?? scene.startMs, scene.startMs, scene.endMs);
    const focusAt = time(focusMs);
    const wMsRaw = typeof cues?.whistleMs === "number" ? cues.whistleMs : scene.whistleMs;
    const hasWhistle = typeof wMsRaw === "number";
    const span = spanText(cues?.startMs, cues?.endMs) ?? `${focusAt} 무렵`;
    const duration =
        typeof cues?.durationMs === "number" && cues.durationMs >= 200
            ? `약 ${secondsText(cues.durationMs)}`
            : null;
    const frames =
        typeof cues?.actionFrames === "number" && cues.actionFrames > 0
            ? `${cues.actionFrames}프레임`
            : typeof cues?.frameCount === "number" && cues.frameCount > 0
              ? `${cues.frameCount}프레임`
              : null;
    const chips = cueChips(cues, scene.whistleMs, hasAudio);
    const audioLine = whistleNarrative(cues, scene.whistleMs, hasAudio);
    const sustained = typeof cues?.durationMs === "number" && cues.durationMs >= 3000;
    const boundary =
        "자동 포착 검토 후보이며 VAR 개입 확정이 아닙니다 · 영상 근거와 규정을 함께 확인하세요";
    const techDetail = techSummary(cues, frames);
    const shortKind = kindShortLabel(scene.kind);

    switch (scene.kind as ReviewSceneKind) {
        case "HOLDING_REVIEW": {
            const headline = !cues
                ? `${focusAt} 무렵 상대를 붙잡는 동작이 포착된 장면`
                : cues.nearGoal
                  ? `${span} 득점 직전 ${cues.fastMotion ? "빠른 돌파 중 " : ""}상대를 붙잡는 동작 포착`
                  : hasWhistle
                    ? `${span} ${duration ? `${duration} ` : ""}밀착 잡기 동작 + ${time(wMsRaw!)} 휘슬 포착`
                    : cues.fastMotion
                      ? `${span} 고속 돌파 중 ${duration ? `${duration} ` : ""}손목 밀착${hasAudio ? " · 휘슬 없이 속행" : " 포착"}`
                      : duration
                        ? `${span} ${duration} 동안 상대를 붙잡는 동작 포착`
                        : `${focusAt} 무렵 상대를 붙잡는 동작이 포착된 장면`;
            const why = cues
                ? [
                      `${span} 사이${duration ? ` ${duration} 동안` : ""}${frames ? `(${frames})` : ""} ${bodyNarrative(cues)}.`,
                      audioLine
                  ]
                      .filter(Boolean)
                      .join(" ")
                : [
                      "두 선수가 가까이 붙은 상태에서 손이나 팔로 상대를 붙잡는 움직임이 포착됐습니다. 경합 과정에서 상대를 잡는 행위는 공격 흐름을 끊거나 페널티킥으로 직결될 수 있어 반칙 여부를 따져야 하는 구간입니다.",
                      audioLine
                  ]
                      .filter(Boolean)
                      .join(" ");
            const ruleBody = cues?.nearGoal
                ? "손·팔로 상대 움직임을 막으면 잡기 반칙이며, 득점 직전 공격팀 반칙은 VAR로 골이 취소됩니다"
                : sustained
                  ? "스친 정도는 노파울이나, 길게 붙잡아 움직임을 막으면 반칙입니다 (수비수 박스 안이면 PK)"
                  : "짧아도 상대 돌파를 막았다면 잡기 반칙, 스친 수준이면 노파울입니다 (1.0x 정상 속도 확인)";
            return {
                shortKind,
                badge: "잡기 검토 후보 · 자동 확정 아님",
                headline,
                chips,
                why,
                ruleTitle: "IFAB 제12조(Law 12.1 잡기) · 제14조(PK) · VAR 1항",
                ruleBody,
                outcomes: cues?.nearGoal
                    ? [
                          {
                              verdict: "움직임 방해 없음 → 정상 진행",
                              when: "스친 수준으로 흐름을 막지 않았다면 노파울",
                              tone: "safe"
                          },
                          {
                              verdict: "수비수 박스 안 잡기 → PK / 어드밴티지",
                              when: "득점이면 어드밴티지 인정, 막혔다면 PK",
                              tone: "warn"
                          },
                          {
                              verdict: "공격자 잡기 반칙 → 득점 취소 (VAR)",
                              when: "득점 직전 공격팀 잡기 반칙이면 VAR로 취소",
                              tone: "danger"
                          }
                      ]
                    : [
                          {
                              verdict: "노파울 · 그대로 진행",
                              when: "팔이 닿았어도 상대 움직임을 막지 않았다면 노파울",
                              tone: "safe"
                          },
                          {
                              verdict: "잡기 반칙 · 프리킥 / PK",
                              when: "실제로 움직임을 막았다면 박스 밖 프리킥 · 안 PK",
                              tone: "warn"
                          },
                          {
                              verdict: "경고 / 퇴장 · VAR 대상",
                              when: "유망 공격 저지는 경고 · 명백한 득점 기회는 퇴장(VAR)",
                              tone: "danger"
                          }
                      ],
                boundary,
                topics: ["FOUL_JUDGMENT", "RESTART_DECISION", "VAR_INTERVENTION"]
            };
        }
        case "PUSHING_REVIEW": {
            const tiltNote =
                typeof cues?.torsoTiltDeg === "number"
                    ? ` · 상체 ${cues.torsoTiltDeg}° 기울어짐`
                    : "";
            const headline = !cues
                ? `${focusAt} 무렵 상대를 미는 동작이 포착된 장면`
                : cues.nearGoal
                  ? `${span} 득점 직전 밀기 의심 동작${tiltNote} 포착`
                  : hasWhistle
                    ? `${span} 밀기 동작${tiltNote} + ${time(wMsRaw!)} 휘슬 포착`
                    : `${span} ${duration ? `${duration} ` : ""}상대를 미는 동작${tiltNote} 포착`;
            const why = cues
                ? [
                      `${span} 사이${duration ? ` ${duration} 동안` : ""}${frames ? `(${frames})` : ""} 팔을 뻗어 상대를 미는 듯한 움직임과 함께 ${bodyNarrative(cues)}.`,
                      audioLine
                  ]
                      .filter(Boolean)
                      .join(" ")
                : [
                      "경합 도중 팔을 뻗어 상대를 밀치는 움직임이 포착됐습니다. 정당한 어깨싸움과 반칙 밀기의 경계가 애매해 박스 안이나 득점 직전에 나오면 PK나 득점 취소 논란으로 이어집니다.",
                      audioLine
                  ]
                      .filter(Boolean)
                      .join(" ");
            return {
                shortKind,
                badge: "밀기 검토 후보 · 자동 확정 아님",
                headline,
                chips,
                why,
                ruleTitle: "IFAB 제12조(Law 12.1 밀기) · 제14조 · VAR 3항",
                ruleBody:
                    "자연스러운 어깨싸움은 허용되지만, 손·팔로 밀어 균형을 무너뜨리면 반칙입니다 (1.0x 정상 속도 확인)",
                outcomes: [
                    {
                        verdict: "노파울 · 그대로 진행",
                        when: "자연스러운 어깨싸움이거나 정상 속도에서 경미하면 노파울",
                        tone: "safe"
                    },
                    {
                        verdict: "밀기 반칙 · 프리킥 / PK",
                        when: "손·팔로 밀어 균형을 무너뜨리면 박스 밖 프리킥 · 안 PK",
                        tone: "warn"
                    },
                    {
                        verdict: "득점 취소 · VAR 대상",
                        when: "득점 직전 공격자 밀기 반칙이면 VAR로 득점 취소",
                        tone: "danger"
                    }
                ],
                boundary,
                topics: ["FOUL_JUDGMENT", "RESTART_DECISION", "VAR_INTERVENTION"]
            };
        }
        case "TACKLE_REVIEW": {
            const ballNote = cues?.ballNearby ? " · 공 근접" : "";
            const headline = !cues
                ? `${focusAt} 무렵 다리를 뻗는 태클 경합이 포착된 장면`
                : hasWhistle
                  ? `${span} 하체 태클 경합${ballNote} + ${time(wMsRaw!)} 휘슬 포착`
                  : `${span} ${cues.fastMotion ? "고속 " : ""}하체 태클 경합${ballNote} 포착`;
            const why = cues
                ? [
                      `${span} 사이${duration ? ` ${duration} 동안` : ""}${frames ? `(${frames})` : ""} 다리를 뻗는 태클 경합에서 ${bodyNarrative(cues)}${cues.ballNearby ? " (공이 경합 바로 근처에서 관측됨)" : ""}.`,
                      audioLine
                  ]
                      .filter(Boolean)
                      .join(" ")
                : [
                      "공을 향해 다리를 뻗거나 슬라이딩하며 상대와 부딪히는 태클 동작이 포착됐습니다. 공을 먼저 건드렸더라도 발바닥(스터드) 노출이나 거친 충돌이 있으면 경고·퇴장까지 나올 수 있어 위험성을 구분해야 합니다.",
                      audioLine
                  ]
                      .filter(Boolean)
                      .join(" ");
            return {
                shortKind,
                badge: "태클 검토 후보 · 자동 확정 아님",
                headline,
                chips,
                why,
                ruleTitle: "IFAB 제12조(Law 12.1 · 12.2) · VAR 3항",
                ruleBody:
                    "공 터치 지점은 0.25x, 강도(부주의·무모함·과도한 힘)는 1.0x 정상 속도로 판단합니다",
                outcomes: [
                    {
                        verdict: "정당한 태클 · 그대로 진행",
                        when: "공을 깔끔하게 처리했고 위험한 접촉이 없으면 노파울",
                        tone: "safe"
                    },
                    {
                        verdict: "반칙 · 프리킥 / PK",
                        when: "부주의한 태클이면 카드 없이 직접 프리킥 또는 PK",
                        tone: "warn"
                    },
                    {
                        verdict: "경고 또는 퇴장 · VAR 대상",
                        when: "무모한 태클은 경고 · 스터드 노출·과도한 힘은 퇴장(VAR)",
                        tone: "danger"
                    }
                ],
                boundary,
                topics: ["FOUL_JUDGMENT", "RESTART_DECISION", "VAR_INTERVENTION"]
            };
        }
        case "HANDBALL_REVIEW": {
            const deflectNote =
                typeof cues?.ballDeflectDeg === "number"
                    ? ` · 공 방향 ${cues.ballDeflectDeg}° 꺾임`
                    : "";
            const headline = !cues
                ? `${focusAt} 무렵 공이 팔 부근을 지난 장면`
                : cues.nearGoal
                  ? `${span} 득점 직전 팔 부근 공 통과${deflectNote} 포착`
                  : `${span} 공과 팔 근접${deflectNote} 장면 포착`;
            const why = cues
                ? [
                      `${span} 사이 공이 선수 팔 부근을 지나갔으며${typeof cues.ballDeflectDeg === "number" ? ` 공의 이동 방향이 약 ${cues.ballDeflectDeg}° 급격히 바뀌었습니다` : " 팔 위치와 공 접촉 여부를 확인해야 합니다"}.`,
                      audioLine
                  ]
                      .filter(Boolean)
                      .join(" ")
                : [
                      "공이 선수 팔 근처를 지나며 궤적이 바뀌는 움직임이 포착됐습니다. 페널티박스 안이면 PK, 공격자라면 득점 취소로 곧바로 이어져 접촉 부위와 팔 위치가 핵심 쟁점이 됩니다.",
                      audioLine
                  ]
                      .filter(Boolean)
                      .join(" ");
            return {
                shortKind,
                badge: "핸드볼 검토 후보 · 자동 확정 아님",
                headline,
                chips,
                why,
                ruleTitle: "IFAB 제12조(Law 12.1 핸드볼) · VAR 1항 · 3항",
                ruleBody:
                    "겨드랑이 아래 팔·손만 해당하며 고의 이동·부자연스러운 확대 시 반칙입니다 (공격자 접촉 직후 본인 득점은 무조건 취소)",
                outcomes: [
                    {
                        verdict: "핸드볼 아님 · 그대로 진행",
                        when: "어깨 위 접촉이거나 팔이 자연스러운 위치면 노파울",
                        tone: "safe"
                    },
                    {
                        verdict: "핸드볼 반칙 · 프리킥 / PK",
                        when: "고의 이동이나 부자연스러운 팔 확대면 프리킥 · 박스 안 PK",
                        tone: "warn"
                    },
                    {
                        verdict: "공격자 득점 취소 · VAR 대상",
                        when: "고의 없어도 공격자 팔에 맞고 곧바로 본인 득점이면 취소",
                        tone: "danger"
                    }
                ],
                boundary,
                topics: ["FOUL_JUDGMENT", "RESTART_DECISION", "VAR_INTERVENTION"]
            };
        }
        case "WHISTLE_STOP": {
            const edStory = editorialStory(scene, span, chips, boundary, hasWhistle, wMsRaw ?? null);
            if (edStory) return edStory;
            const whistleAt = hasWhistle ? time(wMsRaw!) : focusAt;
            const headline = hasWhistle
                ? `${whistleAt} 주심 휘슬 포착 · 직전 상황과 중단 사유 확인`
                : `${focusAt} 무렵 주심 휘슬 전후로 경기가 멈춘 장면`;
            const why = hasWhistle
                ? `${whistleAt} 부근 주심 휘슬${cues?.whistleCount && cues.whistleCount > 1 ? ` ${cues.whistleCount}회` : ""} 감지 · 공 아웃·오프사이드 중단인지 직전 반칙인지 1~3초 앞을 1.0x로 확인하세요`
                : "주심 휘슬이 감지된 구간입니다. 직전 1~3초의 반칙·아웃·오프사이드 여부를 확인하세요";
            return {
                shortKind,
                badge: "휘슬 포착 구간 · 자동 확정 아님",
                headline,
                chips,
                why,
                ruleTitle: "IFAB 제12조 · 제14조 · VAR 프로토콜 1항",
                ruleBody:
                    "인플레이 중 박스 밖 반칙은 직접 프리킥, 안은 PK입니다. VAR은 득점·PK·다이렉트 퇴장·선수 오인만 개입합니다",
                outcomes: [
                    {
                        verdict: "VAR 대상 아님 · 원심 유지",
                        when: "일반 프리킥·단순 경고·아웃 중단이면 VAR 대상 아님",
                        tone: "safe"
                    },
                    {
                        verdict: "직접 프리킥 또는 PK",
                        when: "휘슬 직전 1.0x에서 명백한 반칙이면 박스 밖 프리킥 · 안 PK",
                        tone: "warn"
                    },
                    {
                        verdict: "중단 중 충돌 · 카드만 가능",
                        when: "공이 나간 뒤 충돌이면 프리킥·PK 없이 카드 조치만 가능",
                        tone: "info"
                    }
                ],
                boundary,
                topics: ["FOUL_JUDGMENT", "RESTART_DECISION", "VAR_INTERVENTION"]
            };
        }
        case "DUEL_CONTACT": {
            const edStory = editorialStory(scene, span, chips, boundary, hasWhistle, wMsRaw ?? null);
            if (edStory) return edStory;
            const duelShort = sceneShortLabel(scene);
            const bodyObs = (cues?.frameCount ?? 0) > 0;
            const tilt = typeof cues?.torsoTiltDeg === "number" ? cues.torsoTiltDeg : null;
            const deflect =
                typeof cues?.ballDeflectDeg === "number" && cues.ballDeflectDeg >= 25
                    ? cues.ballDeflectDeg
                    : null;
            const whistleRepeat =
                cues?.whistleCount && cues.whistleCount > 1 ? ` ${cues.whistleCount}회` : "";

            // 유형 1: 휘슬 중단이 함께 포착된 경합 장면
            if (hasWhistle) {
                const whistleBefore = typeof cues?.startMs === "number" && wMsRaw! < cues.startMs;
                const whistleDuring =
                    typeof cues?.startMs === "number" &&
                    typeof cues?.endMs === "number" &&
                    wMsRaw! >= cues.startMs &&
                    wMsRaw! < cues.endMs;
                const headline = whistleBefore
                    ? `${time(wMsRaw!)} 주심 휘슬${whistleRepeat} 뒤 근접 구간 포착`
                    : whistleDuring
                      ? `${time(wMsRaw!)} 주심 휘슬${whistleRepeat} · ${span} 근접 경합 구간 포착`
                      : `${time(wMsRaw!)} 주심 휘슬${whistleRepeat} · 직전 ${duration ?? "짧은"} 경합 후 경기 중단`;
                const why = whistleBefore
                    ? `${time(wMsRaw!)}에 주심 휘슬이${whistleRepeat} 먼저 감지됐고 뒤이어 ${span} 구간에서 ${cues ? `${bodyPhrase(cues)}이` : "근접 장면이"} 이어졌습니다. 휘슬 시점의 중단 사유와 휘슬 뒤 충돌 여부를 구분해 확인하세요.`
                    : whistleDuring
                      ? `${span} ${cues ? bodyPhrase(cues) : "근접 경합"} 중 ${time(wMsRaw!)} 부근에서 주심 휘슬이${whistleRepeat} 함께 울렸습니다. ${cues?.ballNearby ? "공 경합 반칙인지" : "오프사이드·오프더볼 접촉인지"} 휘슬 전후 동작을 확인하세요.`
                      : `${span} ${cues ? bodyPhrase(cues) : "근접 경합"} 직후 ${time(wMsRaw!)}에 주심 휘슬이${whistleRepeat} 감지됐습니다. ${cues?.ballNearby ? "공 경합 반칙인지" : "오프사이드·오프더볼 접촉인지"} 휘슬 직전 동작을 확인하세요.`;
                return {
                    shortKind: duelShort,
                    badge: "휘슬 동반 경합 · 자동 확정 아님",
                    headline,
                    chips,
                    why,
                    ruleTitle: "IFAB 제5조(주심 판정) · 제12조(반칙) · 제11조(오프사이드)",
                    ruleBody: whistleBefore
                        ? "휘슬로 경기가 먼저 멈춘 뒤 발생한 충돌은 프리킥·PK가 아니라 징계(카드) 대상 여부만 따지며, 휘슬 직전 원인이 신체 반칙이면 직접 프리킥·PK입니다"
                        : "휘슬 중단 원인이 신체 접촉 반칙이면 직접 프리킥·PK, 오프사이드나 비접촉 위반이면 간접 프리킥으로 재개합니다",
                    outcomes: [
                        {
                            verdict: "오프사이드 · 비접촉 중단 → 간접 프리킥 / 드롭볼",
                            when: "신체 반칙이 아니라 오프사이드·부상 등으로 멈춘 경우",
                            tone: "safe"
                        },
                        {
                            verdict: "휘슬 직전 접촉 반칙 → 직접 프리킥 / PK",
                            when: "휘슬 직전 상대를 걸거나 밀어 넘어뜨린 반칙이 확인된 경우",
                            tone: "warn"
                        },
                        {
                            verdict: "PK · 퇴장 오심일 때만 VAR 개입",
                            when: "페널티킥이나 다이렉트 퇴장의 명백한 오심인 경우에만 개입",
                            tone: "info"
                        }
                    ],
                    boundary,
                    ...(techDetail ? { techDetail } : {}),
                    topics: ["FOUL_JUDGMENT", "RESTART_DECISION", "VAR_INTERVENTION"]
                };
            }

            // 유형 2: 득점 직전 공격 과정(APP) 문전 경합
            if (cues?.nearGoal) {
                return {
                    shortKind: duelShort,
                    badge: "득점 직전(APP) 경합 · 자동 확정 아님",
                    headline: `${span} 득점 직전 문전 경합${frames ? ` (${frames}${tilt ? ` · 상체 ${tilt}°` : ""})` : ""}`,
                    chips,
                    why: `득점 직전 공격 과정(${span}${duration ? ` · ${duration}` : ""}${frames ? ` · ${frames}` : ""})에서 ${bodyNarrative(cues)}. 공격팀 반칙이 분명하면 득점 취소 대상입니다.`,
                    ruleTitle: "득점 과정(APP) VAR 검토 범주 · IFAB VAR 프로토콜",
                    ruleBody:
                        "득점으로 이어진 공격 전개(APP) 중 공격팀의 밀기·잡기·진로 방해가 명백하면 VAR 검토로 골이 취소됩니다",
                    outcomes: [
                        {
                            verdict: "정당한 문전 경합 → 정상 득점 인정",
                            when: "1.0x에서 자연스러운 몸싸움이고 오프사이드·핸드볼이 없는 경우",
                            tone: "safe"
                        },
                        {
                            verdict: "수비수 반칙 후 득점 → 어드밴티지 골 인정",
                            when: "수비 측 접촉에도 공격팀이 그대로 득점에 성공한 경우",
                            tone: "info"
                        },
                        {
                            verdict: "공격팀 반칙 확인 → VAR 득점 취소",
                            when: "득점 직전 공격자가 수비수를 밀거나 잡아 균형을 무너뜨린 경우",
                            tone: "danger"
                        }
                    ],
                    boundary,
                    topics: ["FOUL_JUDGMENT", "VAR_INTERVENTION"]
                };
            }

            // 유형 3: 공 궤적 급변과 충돌·낙상이 함께 포착된 공 경합
            if (cues?.ballNearby && deflect !== null) {
                const clashCue = cues.fallDetected ? "낙상·충돌 단서" : "근접 단서";
                return {
                    shortKind: duelShort,
                    badge: "공 경합 충돌 · 자동 확정 아님",
                    headline: `${span} 공 경합 충돌 (공 ${deflect}° 꺾임${tilt ? ` · 기울임 ${tilt}°` : ""})`,
                    chips,
                    why: `${span}${detailParens(duration, frames)} 구간에서 공 궤적 약 ${deflect}° 꺾임과 ${clashCue}가 함께 관측됐습니다(${bodyPhrase(cues)}). 실제 선터치 순서와 충돌 강도를 0.25x·1.0x로 확인하세요.`,
                    ruleTitle: "IFAB 제12조 12.1 (공 경합 충돌 · 부주의·무모한 접촉)",
                    ruleBody:
                        "공을 먼저 건드렸더라도 후속 동작이 부주의·무모하거나 상대를 위험하게 걸면 반칙이며, 머리 충돌 시 즉시 경기를 중단합니다",
                    outcomes: [
                        {
                            verdict: "깔끔한 공 선터치 · 우발 충돌 → 노파울",
                            when: "공을 먼저 처리했고 후속 동작에 무리한 타격이 없는 경우",
                            tone: "safe"
                        },
                        {
                            verdict: "부주의 · 무모한 충돌 → 직접 프리킥 / 경고",
                            when: "공보다 상대를 먼저 치거나 무리한 속도로 충돌한 경우",
                            tone: "warn"
                        },
                        {
                            verdict: "과도한 힘 · 위험한 접촉 → 퇴장 · VAR",
                            when: "머리·발목 등 안전을 위협하는 심각한 반칙에 해당하는 경우",
                            tone: "danger"
                        }
                    ],
                    boundary,
                    topics: ["FOUL_JUDGMENT", "RESTART_DECISION", "VAR_INTERVENTION"]
                };
            }

            // 유형 4: 고속 돌파 중 공 경합과 중심 이탈·낙상
            if (cues?.ballNearby && cues.fastMotion) {
                return {
                    shortKind: duelShort,
                    badge: cues.fallDetected
                        ? "고속 돌파 낙상·충돌 · 확정 아님"
                        : "고속 공 경합 · 자동 확정 아님",
                    headline: `${span} 고속 공 경합 중 ${tilt && tilt >= 45 ? `큰 중심 이탈(${tilt}°)` : `${cues.fallDetected ? "낙상·충돌" : "밀착 경합"}${tilt ? `(${tilt}°)` : ""}`}`,
                    chips,
                    why: `${span}${detailParens(duration, frames)} 빠른 돌파 전개에서 공을 다투며 ${bodyNarrative(cues)}. ${hasAudio ? "직후 휘슬이 없어 " : ""}속도 경쟁 중 정상 어깨싸움인지 돌파 저지 반칙인지 확인하세요.`,
                    ruleTitle: "IFAB 제12조 12.1·12.2 (돌파 저지 · SPA / DOGSO)",
                    ruleBody:
                        "고속 돌파 중 어깨가 아닌 팔·다리로 균형을 무너뜨리면 반칙이며, 유망한 공격(SPA) 차단은 경고, 명백한 득점 기회 저지(DOGSO)는 퇴장입니다",
                    outcomes: [
                        {
                            verdict: "속도 경쟁 중 정상 어깨싸움 → 노파울",
                            when: "공을 다투며 어깨 대 어깨로 자연스럽게 밀린 경우",
                            tone: "safe"
                        },
                        {
                            verdict: "돌파 중 발걸림 · 밀기 → 프리킥 / 유망한 공격 저지(SPA) 경고",
                            when: "유망한 공격 돌파를 팔·다리로 끊어 넘어뜨린 경우",
                            tone: "warn"
                        },
                        {
                            verdict: "결정적 득점 기회 저지(DOGSO) → 퇴장 · VAR",
                            when: "최종 수비수 뒤 골문 정면의 명백한 득점 기회를 반칙으로 막은 경우",
                            tone: "danger"
                        }
                    ],
                    boundary,
                    topics: ["FOUL_JUDGMENT", "RESTART_DECISION", "VAR_INTERVENTION"]
                };
            }

            // 유형 5: 공이 주변에 없는 오프더볼 접촉·자리싸움·낙상
            if (cues && cues.ballNearby === false && (cues.fallDetected || (tilt ?? 0) >= 30)) {
                const longBattle =
                    (typeof cues.durationMs === "number" && cues.durationMs >= 7000) ||
                    (cues.frameCount ?? 0) >= 80;
                return {
                    shortKind: duelShort,
                    badge: longBattle
                        ? "지속 오프더볼 경합 · 확정 아님"
                        : "오프더볼 충돌·낙상 · 확정 아님",
                    headline: longBattle
                        ? `${span} 공 없는 구간 ${duration ?? ""} 지속 자리싸움 (${frames ?? ""}${tilt ? ` · ${tilt}°` : ""})`
                        : `${span} 공 없는 구간 순간 충돌·낙상 (${duration ?? frames ?? "단발"}${tilt ? ` · ${tilt}°` : ""})`,
                    chips,
                    why: `${span}${detailParens(duration, frames)} 공이 근처에 잡히지 않은 오프더볼 상태에서 ${bodyNarrative(cues)}. 공을 다투지 않는 충돌은 정당한 어깨싸움이 성립하지 않으므로 진로 방해 여부를 확인하세요.`,
                    ruleTitle: "IFAB 제12조 12.1 (오프더볼 진로 방해 · 신체 접촉)",
                    ruleBody:
                        "공이 플레이 가능한 거리에 없을 때 상대를 막거나 밀어 넘어뜨리면 정당한 어깨싸움이 아니며, 신체 접촉이 동반되면 직접 프리킥·PK입니다",
                    outcomes: [
                        {
                            verdict: "우연한 동선 겹침 · 접촉 미미 → 노파울",
                            when: "서로 시선이 공을 향하다 우발적으로 스치거나 스스로 미끄러진 경우",
                            tone: "safe"
                        },
                        {
                            verdict: "접촉 없이 진로만 차단 → 간접 프리킥",
                            when: "공을 다투지 않으면서 신체 접촉 없이 상대의 이동 경로를 막은 경우",
                            tone: "info"
                        },
                        {
                            verdict: "공 없이 막거나 넘어뜨림 → 직접 프리킥 / PK",
                            when: "오프더볼 상태에서 팔·몸으로 상대를 밀거나 걸어 넘어뜨린 경우",
                            tone: "warn"
                        }
                    ],
                    boundary,
                    topics: ["FOUL_JUDGMENT", "RESTART_DECISION", "VAR_INTERVENTION"]
                };
            }

            // 유형 6: 짧은 문전·터치라인 공 다툼 및 기본 근접 경합
            const shortBurst = typeof cues?.durationMs === "number" && cues.durationMs < 3000;
            const headline = !cues
                ? `${focusAt} 무렵 두 선수가 가까이 부딪힌 경합 장면`
                : shortBurst
                  ? `${span} 짧은 순간 공 다툼·충돌 (${duration ?? frames ?? "순간"}${tilt ? ` · 기울임 ${tilt}°` : ""})`
                  : cues.fallDetected
                    ? `${focusAt} 무렵 그라운드 낙상·충돌 포착${tilt ? ` (상체 ${tilt}°)` : ""}`
                    : cues.hotspotDuel && !bodyObs
                      ? `${focusAt} 무렵 공 주변 밀집 경합·충돌 포착`
                      : `${span} 두 선수가 맞부딪힌 근접 경합${frames ? ` (${frames})` : ""}`;
            const why = !cues
                ? "두 선수가 가까이 붙어 몸싸움을 벌이는 움직임이 포착됐습니다. 1.0x 정상 속도에서 정당한 어깨싸움인지 움직임 방해인지 확인하세요."
                : shortBurst
                  ? `${span}${detailParens(duration, frames)} 짧은 순간 ${bodyNarrative(cues)}. 순식간에 벌어진 접촉이라 1.0x 정상 속도로 강도를 확인하고 0.5x로 접촉 부위를 보세요.`
                  : cues.fallDetected && !bodyObs
                    ? `${focusAt} 무렵 2D 그라운드 화면에서 선수가 넘어지거나 부딪힌 단서가 포착됐습니다. 단순 미끄러짐인지 무리한 접촉인지 1.0x 정상 속도로 확인하세요.`
                    : `${span}${detailParens(duration, frames)} ${bodyNarrative(cues)}. 별도의 뚜렷한 잡기·태클 신호는 약해 정당한 경합과 무리한 접촉을 구분하는 것이 핵심입니다.`;
            return {
                shortKind: duelShort,
                badge: cues?.fallDetected
                    ? "낙상·충돌 검토 후보 · 확정 아님"
                    : "근접 경합 · 자동 확정 아님",
                headline,
                chips,
                why,
                ruleTitle: shortBurst
                    ? "IFAB 제12조 12.1 (짧은 혼전 접촉 · 1.0x 강도 기준)"
                    : "IFAB 제12조(Law 12.1) · VAR 프로토콜 1항 · 3항",
                ruleBody: shortBurst
                    ? "짧은 혼전에서도 발걸림·팔 사용·위험한 태클은 반칙이지만, 슬로모션 착시를 피하기 위해 강도는 반드시 1.0x 정상 속도로 판단합니다"
                    : "자연스러운 어깨싸움은 허용하고, 움직임을 방해하거나 위험한 접촉만 반칙입니다 (1.0x 정상 속도 확인)",
                outcomes: [
                    {
                        verdict: "노파울 · 그대로 진행",
                        when: "1.0x 정상 속도에서 자연스러운 어깨싸움·경미한 접촉이면 노파울",
                        tone: "safe"
                    },
                    {
                        verdict: "반칙 · 프리킥 / PK / 카드",
                        when: "발걸림·팔 사용·부주의는 프리킥·PK, 거칠면 경고, 위험하면 퇴장",
                        tone: "warn"
                    },
                    {
                        verdict: "VAR 대상은 4대 상황만",
                        when: "PK·다이렉트 퇴장·득점 직전 오류만 VAR 대상",
                        tone: "info"
                    }
                ],
                boundary,
                topics: ["FOUL_JUDGMENT", "RESTART_DECISION", "VAR_INTERVENTION"]
            };
        }
        case "CORNER_PATTERN":
            return {
                shortKind,
                badge: "코너킥 관찰 · 자동 확정 아님",
                headline: `${focusAt} 무렵 코너킥 재개 패턴이 포착된 장면`,
                chips,
                why: "코너 재개 패턴 포착 · 오프사이드 예외와 킥 직후 문전 잡기·밀기 여부를 확인하세요",
                ruleTitle: "IFAB 제11조 3항(오프사이드 예외) · 제17조 1항(코너킥)",
                ruleBody:
                    "코너킥 직접 패스는 오프사이드가 적용되지 않으며, 공이 코너 아크에서 확실히 움직인 뒤 인플레이됩니다",
                outcomes: [
                    {
                        verdict: "오프사이드 아님 · 정상 진행",
                        when: "코너킥 패스를 다른 선수에 맞기 전 바로 받은 공격수는 위치와 무관하게 오프사이드가 성립하지 않습니다",
                        tone: "safe"
                    },
                    {
                        verdict: "문전 반칙 시 PK · VAR 대상",
                        when: "공이 차여 인플레이가 된 뒤 박스 안에서 수비수가 상대를 잡거나 밀면 페널티킥(PK)과 VAR 검토 대상이 됩니다",
                        tone: "warn"
                    }
                ],
                boundary,
                topics: ["CORNER_RESTART", "FOUL_JUDGMENT", "RESTART_DECISION"]
            };
        case "GOAL_REVIEW": {
            // 점수 관찰이 있으면 관찰 문장을 쓰고 없으면 서버 제목과 요약 유지
            const text = scene.scoreCue ? scoreText(scene.scoreCue, null) : null;
            return {
                shortKind: sceneShortLabel(scene),
                badge: "점수 표시 관찰 · 득점 취소 확정 아님",
                headline: text?.headline ?? scene.title,
                chips: (text ? [text.chip, ...chips] : chips).slice(0, 4),
                why: text?.why ?? scene.summary,
                ruleTitle: "VAR 프로토콜 1항 · 득점 / 득점 취소",
                ruleBody:
                    "득점 여부는 VAR 대상 4가지(득점·득점 취소, 페널티킥 여부, 다이렉트 레드카드, 선수 오인)에 포함됩니다. 공격 전개 중 반칙이나 오프사이드가 확인되면 득점이 취소됩니다",
                outcomes: [
                    {
                        verdict: "이후 점수 반영 → 득점 인정",
                        when: "뒤이은 화면에서 점수가 오르고 킥오프로 재개되면 득점이 인정된 장면입니다",
                        tone: "safe"
                    },
                    {
                        verdict: "VAR 검토 대상",
                        when: "주심의 취소 신호나 VAR 안내가 보이면 공격 전개 중 반칙과 오프사이드를 확인하세요",
                        tone: "info"
                    },
                    {
                        verdict: "오프사이드 · 핸드볼 · 아웃 → 득점 취소",
                        when: "오프사이드·볼 아웃·공격자 팔 접촉 직후 득점 시 취소",
                        tone: "danger"
                    }
                ],
                boundary:
                    "방송 화면의 점수 표시 관찰이며 득점 취소나 그 사유의 판정이 아닙니다",
                topics: ["VAR_INTERVENTION", "FOUL_JUDGMENT", "RESTART_DECISION"]
            };
        }
        default:
            return {
                shortKind,
                badge: "화면 변화 구간 · 경합 미확인",
                headline: `${focusAt} 무렵 화면 전환 · 움직임 변화 구간`,
                chips,
                why: "단순 픽셀 변화가 크게 잡힌 구간으로 중계 그래픽이나 카메라 전환일 수 있으며 실제 선수 경합 여부는 확인되지 않았습니다",
                ruleTitle: "IFAB 제12조(반칙) · 제14조(PK) · VAR 1항",
                ruleBody:
                    "화면 변화만으로는 반칙이나 경합을 판단할 수 없습니다. 실제 인플레이 중 선수 간 밀기·잡기·태클·핸드볼 접촉이 있을 때만 IFAB 반칙 기준을 적용합니다",
                outcomes: [
                    {
                        verdict: "경합 없음 · 그래픽 / 전환",
                        when: "라인업 화면이나 카메라 전환처럼 선수 경합이 없는 장면이라면 반칙 검토 대상이 아닙니다",
                        tone: "safe"
                    },
                    {
                        verdict: "실제 반칙 확인 시 프리킥 / PK",
                        when: "인플레이 중 실제 밀기·잡기·태클·핸드볼 반칙이 확인된 경우에만 위치에 따라 직접 프리킥 또는 PK가 적용됩니다",
                        tone: "warn"
                    }
                ],
                boundary: "단순 화면 변화 감지 구간이며 경합이나 반칙 판정이 아닙니다",
                topics: ["FOUL_JUDGMENT", "RESTART_DECISION", "VAR_INTERVENTION"]
            };
    }
};

// 6대 논란 유형별 맞춤 IFAB·VAR 설명 카드 구성
const controversyStory = (scene: ReviewSceneView, base: SceneStory): SceneStory | null => {
    if (scene.kind === "GOAL_REVIEW") return null;
    const cc = scene.cues?.crossCheck;
    if (cc?.verdict !== "AGREE") return null;
    const summary = cc.summary.trim();
    const why = summary ? `${summary} · ${base.why}` : base.why;
    const cueChipLabel = cc.cues
        .map((item) => CROSSCHECK_CUE_LABELS[item])
        .find((item): item is string => Boolean(item));
    const chips =
        cueChipLabel && !base.chips.some((chip) => chip.label === cueChipLabel)
            ? [{ label: cueChipLabel, tone: "warn" as const }, ...base.chips].slice(0, 4)
            : base.chips;
    switch (cc.sceneType) {
        case "FACE_STRIKE_OR_INJURY":
            return {
                ...base,
                shortKind: "안면 가격·부상",
                badge: "안면 가격·부상 검토 · 자동 확정 아님",
                chips,
                why,
                ruleTitle: "IFAB 제12조(폭력 행위·무모한 팔 사용) · VAR 3항(다이렉트 퇴장)",
                ruleBody:
                    "공중볼이나 경합 중 팔·팔꿈치로 상대 얼굴·머리를 가격하면 강도에 따라 경고 또는 다이렉트 퇴장이며, 퇴장 대상은 VAR 개입 범주입니다",
                outcomes: [
                    {
                        verdict: "자연스러운 팔 위치 · 우발 충돌",
                        when: "점프 자세상 불가피한 접촉으로 위험성이 낮은 경우",
                        tone: "safe"
                    },
                    {
                        verdict: "무모한 팔 사용 → 반칙 · 경고",
                        when: "상대 안전을 무시한 팔 스윙으로 가격한 경우",
                        tone: "warn"
                    },
                    {
                        verdict: "폭력 행위 · 과도한 힘 → 퇴장 · VAR",
                        when: "팔꿈치로 안면을 강하게 가격해 다이렉트 퇴장 대상인 경우",
                        tone: "danger"
                    }
                ],
                topics: ["FOUL_JUDGMENT", "VAR_INTERVENTION", "RESTART_DECISION"]
            };
        case "HANDBALL_APPEAL":
            return {
                ...base,
                shortKind: "핸드볼 의혹",
                badge: "핸드볼 검토 후보 · 자동 확정 아님",
                chips,
                why,
                ruleTitle: "IFAB 제12조(핸드볼) · 제14조(PK) · VAR 2항",
                ruleBody:
                    "고의적 손·팔 접촉이나 몸을 부자연스럽게 넓힌 상태에서 맞으면 핸드볼이며, 박스 안 수비수 위반이면 PK와 VAR 검토 범주입니다",
                outcomes: [
                    {
                        verdict: "자연스러운 팔 · 몸 굴절 → 노파울",
                        when: "몸에 붙어 있거나 가까운 신체 굴절로 피할 수 없는 경우",
                        tone: "safe"
                    },
                    {
                        verdict: "박스 밖 핸드볼 → 직접 프리킥",
                        when: "페널티박스 바깥에서 부자연스럽게 팔에 맞은 경우",
                        tone: "info"
                    },
                    {
                        verdict: "박스 안 핸드볼 → PK · VAR 대상",
                        when: "페널티박스 안 수비수 핸드볼로 PK 판정·미선언 오류가 의심될 때",
                        tone: "danger"
                    }
                ],
                topics: ["FOUL_JUDGMENT", "VAR_INTERVENTION", "RESTART_DECISION"]
            };
        case "PENALTY_NON_CALL":
            return {
                ...base,
                shortKind: "PK 미선언 의심",
                badge: "PK 미선언 검토 · 자동 확정 아님",
                chips,
                why,
                ruleTitle: "IFAB 제12조(발걸림·접촉 반칙) · 제14조(PK) · VAR 2항",
                ruleBody:
                    "페널티박스 안에서 수비수가 공보다 상대를 먼저 걷어차거나 넘어뜨리면 PK이며, 명백한 PK 미선언은 VAR 검토 범주입니다",
                outcomes: [
                    {
                        verdict: "공 선터치 · 정당한 태클 → 노파울",
                        when: "수비수가 반칙 없이 공을 먼저 건드려 걷어낸 경우",
                        tone: "safe"
                    },
                    {
                        verdict: "공 접촉 전 상대 발 가격 → PK 선언",
                        when: "박스 안에서 상대 다리나 발을 먼저 차 균형을 무너뜨린 경우",
                        tone: "warn"
                    },
                    {
                        verdict: "명백한 PK 미선언 → VAR 개입 범주",
                        when: "현장 판정(코너킥·골킥·속행)과 실제 반칙이 뚜렷이 어긋날 때",
                        tone: "danger"
                    }
                ],
                topics: ["FOUL_JUDGMENT", "VAR_INTERVENTION", "RESTART_DECISION"]
            };
        case "CARD_SEVERITY_REVIEW":
            return {
                ...base,
                shortKind: "경고·퇴장 논란",
                badge: "징계 수위 검토 · 자동 확정 아님",
                chips,
                why,
                ruleTitle: "IFAB 제12조(심각한 반칙·DOGSO) · VAR 3항(다이렉트 퇴장)",
                ruleBody:
                    "상대 안전을 위협하는 과도한 힘이나 명백한 득점 기회 저지(DOGSO)는 다이렉트 퇴장이며, 경고로 그친 경우 VAR 3항 검토 범주입니다",
                outcomes: [
                    {
                        verdict: "무모한 반칙 → 경고 유지",
                        when: "위험도가 과도한 힘 수준에 이르지 않은 무모한 태클인 경우",
                        tone: "safe"
                    },
                    {
                        verdict: "심각한 반칙 · 폭력 행위 → 다이렉트 퇴장",
                        when: "높은 속도·스터드 노출·위험 부위 가격으로 안전을 위협한 경우",
                        tone: "danger"
                    },
                    {
                        verdict: "다이렉트 퇴장 누락 → VAR 3항 개입",
                        when: "현장 경고 판정이 명백한 퇴장 오심으로 판단되는 경우",
                        tone: "warn"
                    }
                ],
                topics: ["FOUL_JUDGMENT", "VAR_INTERVENTION", "RESTART_DECISION"]
            };
        case "DELAY_OR_DISSENT_CARD":
            return {
                ...base,
                shortKind: "경고·항의 중단",
                badge: "재개 지연·항의 경고 · 자동 확정 아님",
                chips,
                why,
                ruleTitle: "IFAB 제12조(경기 재개 지연·항의 경고) · VAR 비대상",
                ruleBody:
                    "경기 재개를 늦추거나 판정에 항의하면 경고 사유이지만, 단순 경고(YC) 자체는 IFAB VAR 프로토콜상 VAR 개입 대상이 아닙니다",
                outcomes: [
                    {
                        verdict: "정당한 재개 지연·항의 경고",
                        when: "고의적인 시간 지연이나 과도한 언행·제스처가 확인된 경우",
                        tone: "warn"
                    },
                    {
                        verdict: "일관성·기준 논란 가능",
                        when: "유사 장면 대비 경고 기준이 엄격하거나 불일치해 보이는 경우",
                        tone: "info"
                    },
                    {
                        verdict: "단순 경고 → VAR 개입 불가",
                        when: "다이렉트 퇴장이나 선수 오인이 아닌 한 VAR은 개입하지 않음",
                        tone: "safe"
                    }
                ],
                topics: ["VAR_INTERVENTION", "FOUL_JUDGMENT", "RESTART_DECISION"]
            };
        default:
            return null;
    }
};

// 교차 대조 일치가 있으면 사람 말 요약을 앞세우고 세부 관측 수치를 접이식에 첨부
export const reviewStory = (scene: ReviewSceneView, hasAudio = true): SceneStory => {
    const base = baseReviewStory(scene, hasAudio);
    const cues = scene.cues;
    const frames =
        typeof cues?.actionFrames === "number" && cues.actionFrames > 0
            ? `${cues.actionFrames}프레임`
            : typeof cues?.frameCount === "number" && cues.frameCount > 0
              ? `${cues.frameCount}프레임`
              : null;
    const techDetail = base.techDetail ?? techSummary(cues, frames);
    const withTech = (story: SceneStory): SceneStory =>
        techDetail ? { ...story, techDetail } : story;
    const custom = controversyStory(scene, base);
    if (custom) return withTech(custom);
    const cc = cues?.crossCheck;
    if (cc?.verdict !== "AGREE" || CROSSCHECK_NOISE_TYPES.has(cc.sceneType)) return withTech(base);
    const summary = cc.summary.trim();
    const ccShort = CROSSCHECK_TYPE_LABELS[cc.sceneType];
    const cueChipLabel = cc.cues
        .map((item) => CROSSCHECK_CUE_LABELS[item])
        .find((item): item is string => Boolean(item));
    const chips =
        cueChipLabel && !base.chips.some((chip) => chip.label === cueChipLabel)
            ? [{ label: cueChipLabel, tone: "warn" as const }, ...base.chips].slice(0, 4)
            : base.chips;
    return withTech({
        ...base,
        ...(ccShort ? { shortKind: ccShort } : {}),
        chips,
        why: summary ? `${summary} · ${base.why}` : base.why
    });
};

// 득점 관련 VAR 범위 장면의 실제 관찰 단서별 고유 설명 생성
const goalScene = (
    cue: BroadcastCue | null | undefined,
    cues: SceneCues | undefined,
    competition: string,
    season: string,
    clipStartMs?: number,
    clipEndMs?: number,
    citations?: readonly RuleCitation[],
    hasAudio = true
): GoalStory => {
    const startBound = clipStartMs ?? cues?.startMs ?? cue?.startMs ?? 0;
    const endBound = clipEndMs ?? cue?.endMs ?? startBound + 16000;
    const goalAt = cue ? time(cue.startMs) : null;
    const span = spanText(cues?.startMs, cues?.endMs);
    const chips: CueChip[] = [
        ...(goalAt ? [{ label: `GOAL (${goalAt})`, tone: "info" as const }] : []),
        ...cueChips(cues, cues?.whistleMs, hasAudio)
    ].slice(0, 4);
    const hasActions = Boolean(cues?.actions && cues.actions.length > 0);
    const hasWhistle = typeof cues?.whistleMs === "number";
    const hasContact = (cues?.frameCount ?? 0) > 0;
    const actionLabel = hasActions
        ? cues!.actions!.map((item) => ACTION_NAMES[item] ?? item).join("·")
        : "";
    const ruleLead = citationSummary(citations) ?? "대회요강";
    const ruleTitle = `${competition} ${season} ${ruleLead} · IFAB Law 12 · VAR 프로토콜`;

    // 득점 구간에서 반칙 동작 가설이 함께 포착된 경우
    if (hasActions && cues) {
        return {
            headline: `득점 직전 ${span ?? ""} ${actionLabel} 의심 동작(${cues.actionFrames ?? cues.frameCount ?? 0}프레임)이 포착된 골 장면`,
            chips,
            why: `${goalAt ? `${goalAt} GOAL 표시 · ` : ""}${span ?? "직전 구간"}에서 ${actionLabel} 신호(${cues.actionFrames ?? cues.frameCount}프레임)와 ${bodyPhrase(cues)}이 함께 포착됐습니다`,
            ruleTitle,
            ruleBody: `${ruleLead}의 득점 VAR 대상이며, 공격 전개(APP) 중 공격팀 ${actionLabel} 반칙이 확인되면 득점이 취소됩니다`,
            outcomes: [
                {
                    verdict: "반칙·오류 없음 → 정상 득점 인정",
                    when: "1.0x에서 정당한 경합이고 오프사이드·핸드볼이 없으면 인정",
                    tone: "safe"
                },
                {
                    verdict: "공격자 핸드볼 · 오프사이드 확인 시 취소",
                    when: "공격자 팔 접촉 직후 본인 득점이나 패스 순간 오프사이드면 취소",
                    tone: "warn"
                },
                {
                    verdict: `${actionLabel} 반칙 확인 → 득점 취소 (VAR)`,
                    when: `${span ?? "직전 경합"}에서 공격팀 ${actionLabel} 반칙이 분명하면 VAR로 취소`,
                    tone: "danger"
                }
            ]
        };
    }

    // 득점 구간 안에서 주심 휘슬 소리가 함께 포착된 경우
    if (hasWhistle && cues) {
        const wAt = time(cues.whistleMs!);
        return {
            headline: `${wAt} 주심 휘슬 소리와 ${hasContact && span ? `${span} 근접 장면이 ` : ""}함께 포착된 골 장면`,
            chips,
            why: `${goalAt ? `${goalAt} GOAL 표시 · ` : ""}${wAt} 주심 휘슬 감지 · 골라인 통과 전 중단 휘슬인지, 득점 후 휘슬인지 확인하세요`,
            ruleTitle,
            ruleBody: `${ruleLead}의 득점 VAR 대상이며, 골 이전 휘슬 중단이나 공격 전개 중 반칙·오프사이드·핸드볼 시 취소됩니다`,
            outcomes: [
                {
                    verdict: "오류 없음 → 정상 득점 인정",
                    when: "득점 이후 휘슬이고 공격 과정에 반칙·오프사이드가 없으면 인정",
                    tone: "safe"
                },
                {
                    verdict: "VAR 검토 대상 · 득점 과정 확인",
                    when: "대회요강상 득점 과정(APP) 전체를 VAR로 점검할 수 있는 범주",
                    tone: "info"
                },
                {
                    verdict: "득점 전 중단 · 반칙 확인 → 득점 취소",
                    when: "골 이전 중단 휘슬이나 공격팀 반칙·오프사이드·핸드볼 시 취소",
                    tone: "danger"
                }
            ]
        };
    }

    // 득점 구간에서 2D 선수 근접 장면이 함께 포착된 경우
    if (hasContact && cues) {
        const style = cues.fastMotion
            ? "고속 전개 중 근접 장면"
            : cues.handClose
              ? "선수 근접 장면(2D)"
              : "근접 전개 장면";
        const signalLabel = hasAudio ? "반칙·휘슬 신호는 없어" : "반칙 신호는 없어";
        return {
            headline: `${span ?? "득점 구간"} ${style}(${cues.frameCount}프레임)이 포착된 골 장면`,
            chips,
            why: `${goalAt ? `${goalAt} GOAL 표시 · ` : ""}${span ?? "구간 내"}에서 ${bodyNarrative(cues)}. ${signalLabel} 정당한 경합과 오프사이드·핸드볼을 확인하세요`,
            ruleTitle,
            ruleBody: `${ruleLead}의 득점 VAR 대상입니다. 자연스러운 어깨싸움은 허용되나, 공격팀 밀기·잡기나 팔 접촉 직후 본인 득점은 취소됩니다`,
            outcomes: [
                {
                    verdict: "정당한 경합 → 정상 득점 인정",
                    when: "1.0x에서 자연스러운 몸싸움이고 오프사이드·핸드볼 없으면 인정",
                    tone: "safe"
                },
                {
                    verdict: "오프사이드 · 볼 아웃 확인",
                    when: "패스 순간 오프사이드이거나 공이 라인 밖을 나갔다면 취소",
                    tone: "warn"
                },
                {
                    verdict: "공격자 반칙 · 핸드볼 → 득점 취소 (VAR)",
                    when: `${span ?? "직전 경합"}에서 공격팀 반칙이나 팔 접촉 직후 득점이면 취소`,
                    tone: "danger"
                }
            ]
        };
    }

    // 득점 구간에서 별도 밀착 경합이나 휘슬이 포착되지 않은 정상 전개 참고 장면
    const clipSec = Math.max(1, Math.round((endBound - startBound) / 1000));
    const leadSec = cue ? Math.max(0, Math.round((cue.startMs - startBound) / 1000)) : 0;
    const spanNote =
        cue && leadSec > 0 && leadSec <= 60
            ? `${time(startBound)}~${time(endBound)}(${clipSec}초) 라이브 전개 · ${goalAt} GOAL 표시`
            : goalAt
              ? `${goalAt} GOAL 표시`
              : "";
    const missingLabel = hasAudio ? "근접 경합·휘슬" : "근접 경합";
    return {
        headline: goalAt
            ? `${goalAt} 득점 장면 · ${missingLabel} 미포착 (오프사이드·핸드볼 중심)`
            : "VAR로 확인할 수 있는 득점 장면입니다",
        chips,
        why: `${spanNote ? `${spanNote} · ` : ""}${missingLabel} 신호가 없어 신체 접촉 반칙보다는 패스 순간 오프사이드·공격자 핸드볼·라인 아웃을 확인하세요`,
        ruleTitle,
        ruleBody: `${ruleLead}의 득점 VAR 대상이며, 공격 전개(APP) 중 오프사이드·볼 아웃이나 공격자 팔 접촉 직후 본인 득점은 취소됩니다`,
        outcomes: [
            {
                verdict: "오류 없음 → 정상 득점 인정",
                when: "오프사이드·핸드볼·라인 아웃 오류가 없으면 그대로 인정",
                tone: "safe"
            },
            {
                verdict: "VAR 검토 대상",
                when: "대회요강상 득점 과정(APP) 오류를 VAR로 점검하는 범주",
                tone: "info"
            },
            {
                verdict: "오프사이드 · 핸드볼 · 아웃 → 득점 취소",
                when: "오프사이드·볼 아웃·공격자 팔 접촉 직후 득점 시 취소",
                tone: "danger"
            }
        ]
    };
};

// 득점 장면 설명 생성과 점수 관찰이 있을 때의 제목과 근거 교체
export const goalStory = (
    cue: BroadcastCue | null | undefined,
    cues: SceneCues | undefined,
    competition: string,
    season: string,
    clipStartMs?: number,
    clipEndMs?: number,
    scoreCue?: ScoreCue,
    citations?: readonly RuleCitation[],
    hasAudio = true
): GoalStory => {
    const story = goalScene(
        cue,
        cues,
        competition,
        season,
        clipStartMs,
        clipEndMs,
        citations,
        hasAudio
    );
    if (!scoreCue) return story;
    const text = scoreText(scoreCue, cue ? time(cue.startMs) : null);
    // 점수 칩을 GOAL 시각 칩 바로 뒤에 배치
    const lead = cue ? 1 : 0;
    const chips = [...story.chips.slice(0, lead), text.chip, ...story.chips.slice(lead)];
    return { ...story, headline: text.headline, chips: chips.slice(0, 4), why: text.why };
};
