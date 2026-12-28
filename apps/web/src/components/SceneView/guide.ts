// 검토 보조 장면 구분과 관찰 단서 형식 읽음
import type { CandidateView } from "@replay/application";
import type {
    BroadcastCue,
    ReviewGuideTopicId,
    ReviewSceneKind,
    ReviewSceneView,
    SceneCues,
    ScoreCue
} from "@replay/shared-types";
import { time } from "../SceneList/model";

// 결론 분기와 단서 칩의 시각적 강조 강도 구분 정의
export type OutcomeTone = "safe" | "info" | "warn" | "danger";

// 장면에서 실제 관측된 핵심 단서 칩 한 건 정의
export type CueChip = Readonly<{
    // 화면에 표시할 짧은 관측 문구
    label: string;
    // 강조 강도
    tone: OutcomeTone;
}>;

// 우측 분석 패널에서 클릭해 해당 시각으로 이동하는 근거 단계 한 건 정의
export type EvidenceStep = Readonly<{
    // 단계 번호
    order: 1 | 2 | 3 | 4;
    // 단계 짧은 제목
    title: string;
    // 클릭 시 재생기를 이동시킬 원본 기준 시각 밀리초
    atMs: number;
    // 재생기 하단 안내 배지에 표시할 짧은 설명
    pill: string;
    // 해당 시각에서 확인된 관찰과 규정 기준 풀이
    body: string;
}>;

// 규정 적용 결과 분기 한 건의 자료 구조 정의
export type SceneOutcome = Readonly<{
    // 결과 판정이나 재개 유형의 짧은 배지
    verdict: string;
    // 3개 요약 칩에 표시할 짧은 이름
    pill: string;
    // 어떤 상황이면 이 결과에 해당하는지 설명
    when: string;
    // 강조 강도
    tone: OutcomeTone;
}>;

// 장면별 문제-규정-결론 설명과 클릭 근거 단계 묶음 정의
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
    // 우측 패널에 표시할 클릭 가능한 근거 4단계
    steps: readonly EvidenceStep[];
    // 하단 검토 기준 요약 상자의 제목
    summaryTitle: string;
    // 하단 검토 기준 요약 상자의 짧은 보조 설명
    summarySub: string;
    // 규정 적용 시 영상 상황에 따라 갈리는 결과 목록
    outcomes: readonly SceneOutcome[];
    // 자동 확정이 아님을 알리는 경계 문구
    boundary: string;
    // 접이식 공식 IFAB 조항 출처로 연결할 주제 목록
    topics: readonly ReviewGuideTopicId[];
}>;

// 득점 관련 VAR 범위 장면의 고유 설명과 클릭 근거 단계 묶음 정의
export type GoalStory = Readonly<{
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
    // 우측 패널에 표시할 클릭 가능한 근거 4단계
    steps: readonly EvidenceStep[];
    // 하단 요약 상자의 제목
    summaryTitle: string;
    // 하단 요약 상자의 짧은 보조 설명
    summarySub: string;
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

// 장면별 실제 측정 단서 중 핵심 상위 4개만 선별해 한 줄 칩 목록 생성
const cueChips = (cues: SceneCues | undefined, whistleMs?: number | null): readonly CueChip[] => {
    const chips: CueChip[] = [];
    if (!cues && typeof whistleMs !== "number") return chips;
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
    if (typeof cues?.pitchDistanceM === "number") {
        chips.push({
            label: `지면 거리 약 ${cues.pitchDistanceM.toFixed(1)}m`,
            tone: cues.pitchDistanceM <= 1.2 ? "warn" : "info"
        });
    }
    if (cues?.actions && cues.actions.length > 0) {
        const names = cues.actions.map((item) => ACTION_NAMES[item] ?? item).join("·");
        const count = cues.actionFrames ? ` (${cues.actionFrames}프레임)` : "";
        chips.push({ label: `${names} 신호${count}`, tone: "warn" });
    }
    if (cues?.fallDetected) {
        chips.push({ label: "낙상·충돌 감지(2D)", tone: "warn" });
    } else if (cues?.hotspotDuel) {
        chips.push({ label: "공 경합·충돌(2D)", tone: "info" });
    }
    const wMs = typeof cues?.whistleMs === "number" ? cues.whistleMs : whistleMs;
    if (typeof wMs === "number") {
        const repeat = cues?.whistleCount && cues.whistleCount > 1 ? ` ${cues.whistleCount}회` : "";
        chips.push({ label: `휘슬${repeat} (${time(wMs)})`, tone: "danger" });
    } else if (cues && (cues.frameCount ?? 0) > 0) {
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
    return chips.slice(0, 4);
};

// 피치 보정 기반 페널티박스 위치 관측 안내 문장 생성
const areaNarrative = (cues?: SceneCues): string | null => {
    if (cues?.penaltyArea === "INSIDE_BOX") {
        return "피치 보정 기준 페널티박스 안쪽 위치로 관측됐습니다. 수비수 반칙이 확인되면 IFAB 제14조 페널티킥(PK) 및 VAR 1항 검토 대상 위치입니다";
    }
    if (cues?.penaltyArea === "BOX_LINE") {
        return "피치 보정 기준 페널티박스 경계선 부근으로 관측됐습니다. IFAB 제1조상 경계선은 페널티박스 안에 포함되므로 실제 접촉 지점을 0.5x로 확인하세요";
    }
    if (cues?.penaltyArea === "OUTSIDE_BOX") {
        const dist =
            typeof cues.boxMarginM === "number" ? `약 ${cues.boxMarginM.toFixed(1)}m ` : "";
        return `피치 보정 기준 페널티박스 밖(${dist}지점)으로 관측됐습니다. 반칙이 확인되면 IFAB 제12조 직접 프리킥 위치이며 일반 프리킥은 VAR 개입 대상이 아닙니다`;
    }
    return null;
};

// 측정된 2D 화면 근접과 자세 단서를 짧은 한 줄 구절로 조합
const bodyNarrative = (cues: SceneCues): string => {
    const parts: string[] = [];
    if (typeof cues.pitchDistanceM === "number") {
        parts.push(`지면 거리 약 ${cues.pitchDistanceM.toFixed(1)}m`);
    }
    if (cues.bodyOverlap && cues.handClose) {
        parts.push("2D 화면 겹침·손목 근접");
    } else if (cues.bodyOverlap) {
        parts.push("2D 화면 겹침");
    } else if (cues.handClose) {
        parts.push("2D 손목 근접");
    } else {
        parts.push("2D 선수 근접");
    }
    if (typeof cues.torsoTiltDeg === "number") {
        parts.push(`상체 ${cues.torsoTiltDeg}° 기울임`);
    } else if (cues.armBent) {
        parts.push("팔꿈치 굽힘");
    } else if (cues.fastMotion) {
        parts.push("빠른 전개");
    }
    return `${parts.join("·")}이 관측됨 (실제 접촉은 영상 확인)`;
};

// 휘슬 감지 여부에 따른 짧은 음향 문장 생성
const whistleNarrative = (cues: SceneCues | undefined, whistleMs?: number | null): string => {
    const wMs = typeof cues?.whistleMs === "number" ? cues.whistleMs : whistleMs;
    if (typeof wMs === "number") {
        const repeat =
            cues?.whistleCount && cues.whistleCount > 1 ? ` ${cues.whistleCount}회` : "";
        return `${time(wMs)} 부근에서 주심 휘슬 소리가${repeat} 함께 감지됐습니다`;
    }
    if (cues?.nearGoal) {
        return "득점 직전 전개(APP)와 겹쳐 공격팀 반칙 시 골 취소 사유입니다";
    }
    if (cues && (cues.frameCount ?? 0) > 0) {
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
export const kindShortLabel = (kind: ReviewSceneKind): string => {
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
    if (scene.kind === "DUEL_CONTACT") {
        const cues = scene.cues;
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
    if (scene.kind === "GOAL_REVIEW" && scene.scoreCue) {
        return SCORE_NAMES[scene.scoreCue.state];
    }
    return kindShortLabel(scene.kind);
};

// 장면별 좌측 목록 행에 표시할 짧은 핵심 차이 요약 문구 생성
export const railTag = (scene: ReviewSceneView): string => {
    const rangeText = `${time(scene.startMs)}~${time(scene.endMs)}`;
    const cues = scene.cues;
    const areaLabel =
        cues?.penaltyArea === "INSIDE_BOX"
            ? "박스 안(PK)"
            : cues?.penaltyArea === "BOX_LINE"
              ? "박스 경계"
              : cues?.penaltyArea === "OUTSIDE_BOX"
                ? "박스 밖"
                : null;
    const wMs = typeof cues?.whistleMs === "number" ? cues.whistleMs : scene.whistleMs;
    if (typeof wMs === "number") {
        return areaLabel ? `${rangeText} · ${areaLabel} · 휘슬` : `${rangeText} · 휘슬 감지`;
    }
    if (areaLabel) {
        return `${rangeText} · ${areaLabel}`;
    }
    if (cues?.nearGoal) {
        return `${rangeText} · 득점 직전`;
    }
    if (cues?.fastMotion) {
        return `${rangeText} · 고속 경합`;
    }
    if (typeof cues?.durationMs === "number" && cues.durationMs >= 200) {
        return `${rangeText} · 핵심 ${time(scene.focusMs ?? cues.startMs ?? scene.startMs)}`;
    }
    return `${rangeText} · 미확정 후보`;
};

// 검토 후보 장면 하나의 실제 측정 단서로 고유한 설명과 클릭 근거 4단계 생성
export const reviewStory = (scene: ReviewSceneView): SceneStory => {
    const cues = scene.cues;
    const focusMs = clampMs(scene.focusMs ?? scene.startMs, scene.startMs, scene.endMs);
    const focusAt = time(focusMs);
    const wMsRaw = typeof cues?.whistleMs === "number" ? cues.whistleMs : scene.whistleMs;
    const hasWhistle = typeof wMsRaw === "number";
    const whistleAtMs = hasWhistle
        ? clampMs(wMsRaw!, scene.startMs, scene.endMs)
        : clampMs(cues?.endMs ?? scene.endMs - 1000, scene.startMs, scene.endMs);
    const actionStartMs = clampMs(cues?.startMs ?? focusMs, scene.startMs, scene.endMs);
    const actionMidMs = clampMs(
        typeof cues?.startMs === "number" && typeof cues?.endMs === "number"
            ? Math.round((cues.startMs + cues.endMs) / 2)
            : focusMs + 1000,
        scene.startMs,
        scene.endMs
    );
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
    const chips = cueChips(cues, scene.whistleMs);
    const audioLine = whistleNarrative(cues, scene.whistleMs);
    const sustained = typeof cues?.durationMs === "number" && cues.durationMs >= 3000;
    const boundary = "자동으로 포착된 검토 후보이며 반칙 확정이나 VAR 개입 판정이 아닙니다";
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
                      ? `${span} 고속 돌파 중 ${duration ? `${duration} ` : ""}손목 밀착 · 휘슬 없이 속행`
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
            const steps: readonly EvidenceStep[] = [
                {
                    order: 1,
                    title: "붙잡는 동작",
                    atMs: actionStartMs,
                    pill: "붙잡는 동작 포착",
                    body: cues
                        ? `${bodyNarrative(cues)}${frames ? ` (${frames} 포착)` : ""}`
                        : "두 선수가 붙은 상태에서 손·팔로 상대를 붙잡는 움직임이 포착됐습니다"
                },
                {
                    order: 2,
                    title: "지속·움직임 확인",
                    atMs: actionMidMs,
                    pill: duration ? `${duration} 밀착 구간` : "움직임 방해 확인",
                    body: cues
                        ? `${duration ? `${duration} 동안 ` : ""}${cues.fastMotion ? "빠른 돌파 속도 속에서 " : ""}접촉이 이어졌습니다. 실제 움직임을 막았는지 1.0x 정상 속도로 확인하세요`
                        : "접촉 직후 상대 속도가 줄거나 방향이 막혔는지 1.0x 정상 속도로 확인하세요"
                },
                {
                    order: 3,
                    title: cues?.nearGoal ? "득점 직전 전개 (APP)" : "발생 위치 · IFAB 기준",
                    atMs: focusMs,
                    pill: cues?.nearGoal ? "득점 직전 구간 확인" : "박스 내·외부 위치 확인",
                    body: cues?.nearGoal
                        ? "득점 구간과 겹치는 공격 전개(APP)입니다. 공격팀의 잡기 반칙이 확인되면 VAR 검토로 득점이 취소됩니다"
                        : (areaNarrative(cues) ??
                          "박스 내·외부 좌표는 자동 확정하지 않습니다. 접촉이 페널티박스 밖이면 직접 프리킥, 안까지 이어지면 PK 기준입니다")
                },
                {
                    order: 4,
                    title: "경기 상황 · 휘슬",
                    atMs: whistleAtMs,
                    pill: hasWhistle ? `휘슬 감지 (${time(wMsRaw!)})` : "직후 휘슬 없음",
                    body:
                        audioLine ||
                        "직후 휘슬 감지 여부와 공격 기회 저지(경고·퇴장) 해당 여부를 함께 확인하세요"
                }
            ];
            return {
                shortKind,
                badge: "잡기 검토 후보 · 자동 확정 아님",
                headline,
                chips,
                why,
                ruleTitle: "IFAB 제12조(Law 12.1 잡기) · 제14조(PK) · VAR 1항",
                ruleBody,
                steps,
                summaryTitle: cues?.nearGoal
                    ? "득점 직전 잡기 여부 · VAR 득점 취소 기준"
                    : "잡기 반칙 여부 · 직접 프리킥 / PK 검토",
                summarySub: cues?.nearGoal
                    ? "공격팀 잡기 반칙이면 득점 취소(VAR) · 수비수 반칙이면 PK 또는 어드밴티지"
                    : "박스 밖 반칙이면 직접 프리킥, 안이면 PK · 일반 프리킥은 VAR 개입 대상 아님",
                outcomes: cues?.nearGoal
                    ? [
                          {
                              verdict: "움직임 방해 없음 → 정상 진행",
                              pill: "노파울 진행",
                              when: "스친 수준으로 흐름을 막지 않았다면 노파울",
                              tone: "safe"
                          },
                          {
                              verdict: "수비수 박스 안 잡기 → PK / 어드밴티지",
                              pill: "프리킥 / PK",
                              when: "득점이면 어드밴티지 인정, 막혔다면 PK",
                              tone: "warn"
                          },
                          {
                              verdict: "공격자 잡기 반칙 → 득점 취소 (VAR)",
                              pill: "득점 취소 · VAR",
                              when: "득점 직전 공격팀 잡기 반칙이면 VAR로 취소",
                              tone: "danger"
                          }
                      ]
                    : [
                          {
                              verdict: "노파울 · 그대로 진행",
                              pill: "노파울 진행",
                              when: "팔이 닿았어도 상대 움직임을 막지 않았다면 노파울",
                              tone: "safe"
                          },
                          {
                              verdict: "잡기 반칙 · 프리킥 / PK",
                              pill: "프리킥 / PK",
                              when: "실제로 움직임을 막았다면 박스 밖 프리킥 · 안 PK",
                              tone: "warn"
                          },
                          {
                              verdict: "경고 / 퇴장 · VAR 대상",
                              pill: "경고·퇴장·VAR",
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
            const steps: readonly EvidenceStep[] = [
                {
                    order: 1,
                    title: "팔 뻗음 · 밀기 동작",
                    atMs: actionStartMs,
                    pill: "밀기 동작 포착",
                    body: cues
                        ? `${bodyNarrative(cues)}${frames ? ` (${frames} 포착)` : ""}`
                        : "경합 중 팔을 뻗어 상대를 밀치는 움직임이 포착됐습니다"
                },
                {
                    order: 2,
                    title: "상체 기울어짐 · 강도",
                    atMs: actionMidMs,
                    pill:
                        typeof cues?.torsoTiltDeg === "number"
                            ? `상체 ${cues.torsoTiltDeg}° 기울어짐`
                            : "정상 속도 강도 확인",
                    body:
                        typeof cues?.torsoTiltDeg === "number"
                            ? `상체가 약 ${cues.torsoTiltDeg}° 기울어지는 움직임이 측정됐습니다. 슬로모션은 과장되므로 1.0x 정상 속도로 밀기 세기를 확인하세요`
                            : "정당한 어깨싸움인지 팔로 밀어 균형을 무너뜨렸는지 1.0x 정상 속도로 확인하세요"
                },
                {
                    order: 3,
                    title: "발생 위치 · IFAB 기준",
                    atMs: focusMs,
                    pill: "박스 내·외부 위치 확인",
                    body: cues?.nearGoal
                        ? "득점 직전 공격 과정(APP)과 겹쳐 공격자 밀기 반칙이면 VAR로 득점이 취소됩니다"
                        : (areaNarrative(cues) ??
                          "수비수 페널티박스 안 밀기 반칙이면 PK, 박스 밖이면 직접 프리킥 기준입니다")
                },
                {
                    order: 4,
                    title: "경기 상황 · 휘슬",
                    atMs: whistleAtMs,
                    pill: hasWhistle ? `휘슬 감지 (${time(wMsRaw!)})` : "직후 휘슬 없음",
                    body: audioLine || "주심 휘슬 여부와 경기 재개 상황을 함께 확인하세요"
                }
            ];
            return {
                shortKind,
                badge: "밀기 검토 후보 · 자동 확정 아님",
                headline,
                chips,
                why,
                ruleTitle: "IFAB 제12조(Law 12.1 밀기) · 제14조 · VAR 3항",
                ruleBody:
                    "자연스러운 어깨싸움은 허용되지만, 손·팔로 밀어 균형을 무너뜨리면 반칙입니다 (1.0x 정상 속도 확인)",
                steps,
                summaryTitle: "밀기 반칙 여부 · 정상 속도(1.0x) 검토",
                summarySub: "어깨싸움은 허용, 팔로 균형을 무너뜨리면 반칙 · 박스 안 PK / 득점 직전 취소",
                outcomes: [
                    {
                        verdict: "노파울 · 그대로 진행",
                        pill: "노파울 진행",
                        when: "자연스러운 어깨싸움이거나 정상 속도에서 경미하면 노파울",
                        tone: "safe"
                    },
                    {
                        verdict: "밀기 반칙 · 프리킥 / PK",
                        pill: "프리킥 / PK",
                        when: "손·팔로 밀어 균형을 무너뜨리면 박스 밖 프리킥 · 안 PK",
                        tone: "warn"
                    },
                    {
                        verdict: "득점 취소 · VAR 대상",
                        pill: "득점 취소 · VAR",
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
            const steps: readonly EvidenceStep[] = [
                {
                    order: 1,
                    title: "하체 태클 · 접촉 지점",
                    atMs: actionStartMs,
                    pill: "태클 접촉 지점 확인",
                    body: cues?.ballNearby
                        ? "공이 경합 바로 근처에서 포착됐습니다. 발이 공에 먼저 닿았는지 0.25x 느린 속도로 확인하세요"
                        : "다리를 뻗는 하체 경합이 포착됐습니다. 발과 상대 다리 접촉 지점을 0.25x로 확인하세요"
                },
                {
                    order: 2,
                    title: "충돌 강도 · 위험성",
                    atMs: actionMidMs,
                    pill: "1.0x 충돌 강도 확인",
                    body: "IFAB 기준상 위험성(부주의·무모함·과도한 힘)과 스터드 노출 여부는 반드시 1.0x 정상 속도로 확인해야 합니다"
                },
                {
                    order: 3,
                    title: "발생 위치 · 카드 기준",
                    atMs: focusMs,
                    pill: "위치 · 카드 기준 확인",
                    body:
                        areaNarrative(cues) ??
                        "조심성 부족은 프리킥·PK, 다칠 위험이 있으면 경고, 안전을 위협하는 심한 태클은 다이렉트 퇴장 및 VAR 대상입니다"
                },
                {
                    order: 4,
                    title: "경기 상황 · 휘슬",
                    atMs: whistleAtMs,
                    pill: hasWhistle ? `휘슬 감지 (${time(wMsRaw!)})` : "직후 휘슬 없음",
                    body: audioLine || "태클 직후 주심 휘슬과 경기 중단 여부를 확인하세요"
                }
            ];
            return {
                shortKind,
                badge: "태클 검토 후보 · 자동 확정 아님",
                headline,
                chips,
                why,
                ruleTitle: "IFAB 제12조(Law 12.1 · 12.2) · VAR 3항",
                ruleBody:
                    "공 터치 지점은 0.25x, 강도(부주의·무모함·과도한 힘)는 1.0x 정상 속도로 판단합니다",
                steps,
                summaryTitle: "태클 반칙 · 위험성 3단계 검토",
                summarySub: "공 터치 지점은 0.25x, 강도는 1.0x · 과도한 힘·스터드 노출은 퇴장 및 VAR 대상",
                outcomes: [
                    {
                        verdict: "정당한 태클 · 그대로 진행",
                        pill: "노파울 진행",
                        when: "공을 깔끔하게 처리했고 위험한 접촉이 없으면 노파울",
                        tone: "safe"
                    },
                    {
                        verdict: "반칙 · 프리킥 / PK",
                        pill: "프리킥 / PK",
                        when: "부주의한 태클이면 카드 없이 직접 프리킥 또는 PK",
                        tone: "warn"
                    },
                    {
                        verdict: "경고 또는 퇴장 · VAR 대상",
                        pill: "경고·퇴장·VAR",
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
            const steps: readonly EvidenceStep[] = [
                {
                    order: 1,
                    title: "공·팔 접촉 부위",
                    atMs: actionStartMs,
                    pill:
                        typeof cues?.ballDeflectDeg === "number"
                            ? `공 방향 ${cues.ballDeflectDeg}° 꺾임`
                            : "공·팔 근접 확인",
                    body:
                        typeof cues?.ballDeflectDeg === "number"
                            ? `공 궤적이 약 ${cues.ballDeflectDeg}° 꺾였습니다. 겨드랑이 아래 팔·손에 맞았는지(어깨·소매 위는 제외) 0.25x로 확인하세요`
                            : "공이 겨드랑이 아래 팔·손에 실제로 닿았는지 0.25x 느린 속도로 확인하세요"
                },
                {
                    order: 2,
                    title: "팔 위치 · 고의성",
                    atMs: actionMidMs,
                    pill: "팔 자연스러움 확인",
                    body: "팔을 고의로 공 쪽으로 움직였거나 몸 면적을 부자연스럽게 넓혔는지 1.0x 정상 속도로 확인해야 합니다"
                },
                {
                    order: 3,
                    title: "공격자 득점 · 박스 위치",
                    atMs: focusMs,
                    pill: "득점·박스 위치 확인",
                    body:
                        areaNarrative(cues) ??
                        "공격자 손·팔에 맞고 직후 본인이 득점하면 고의가 없어도 무조건 반칙, 수비수 박스 안 반칙이면 PK 및 VAR 대상입니다"
                },
                {
                    order: 4,
                    title: "경기 상황 · 휘슬",
                    atMs: whistleAtMs,
                    pill: hasWhistle ? `휘슬 감지 (${time(wMsRaw!)})` : "직후 휘슬 없음",
                    body: audioLine || "직후 휘슬 또는 VAR 확인 여부를 함께 살펴보세요"
                }
            ];
            return {
                shortKind,
                badge: "핸드볼 검토 후보 · 자동 확정 아님",
                headline,
                chips,
                why,
                ruleTitle: "IFAB 제12조(Law 12.1 핸드볼) · VAR 1항 · 3항",
                ruleBody:
                    "겨드랑이 아래 팔·손만 해당하며 고의 이동·부자연스러운 확대 시 반칙입니다 (공격자 접촉 직후 본인 득점은 무조건 취소)",
                steps,
                summaryTitle: "핸드볼 성립 여부 · 접촉 부위·팔 위치 검토",
                summarySub: "겨드랑이 아래 접촉 + 부자연스러운 확대 시 반칙 · 수비수 박스 안 PK / 공격자 득점 취소",
                outcomes: [
                    {
                        verdict: "핸드볼 아님 · 그대로 진행",
                        pill: "노파울 진행",
                        when: "어깨 위 접촉이거나 팔이 자연스러운 위치면 노파울",
                        tone: "safe"
                    },
                    {
                        verdict: "핸드볼 반칙 · 프리킥 / PK",
                        pill: "프리킥 / PK",
                        when: "고의 이동이나 부자연스러운 팔 확대면 프리킥 · 박스 안 PK",
                        tone: "warn"
                    },
                    {
                        verdict: "공격자 득점 취소 · VAR 대상",
                        pill: "득점 취소 · VAR",
                        when: "고의 없어도 공격자 팔에 맞고 곧바로 본인 득점이면 취소",
                        tone: "danger"
                    }
                ],
                boundary,
                topics: ["FOUL_JUDGMENT", "RESTART_DECISION", "VAR_INTERVENTION"]
            };
        }
        case "WHISTLE_STOP": {
            const whistleAt = hasWhistle ? time(wMsRaw!) : focusAt;
            const headline = hasWhistle
                ? `${whistleAt} 주심 휘슬 포착 · 직전 상황과 중단 사유 확인`
                : `${focusAt} 무렵 주심 휘슬 전후로 경기가 멈춘 장면`;
            const why = hasWhistle
                ? `${whistleAt} 부근 주심 휘슬${cues?.whistleCount && cues.whistleCount > 1 ? ` ${cues.whistleCount}회` : ""} 감지 · 공 아웃·오프사이드 중단인지 직전 반칙인지 1~3초 앞을 1.0x로 확인하세요`
                : "주심 휘슬이 감지된 구간입니다. 직전 1~3초의 반칙·아웃·오프사이드 여부를 확인하세요";
            const steps: readonly EvidenceStep[] = [
                {
                    order: 1,
                    title: "휘슬 직전 경합",
                    atMs: actionStartMs,
                    pill: "휘슬 직전 경합 확인",
                    body:
                        cues && (cues.frameCount ?? 0) > 0
                            ? `${span} 사이${duration ? ` ${duration}` : ""}${frames ? `(${frames})` : ""} ${bodyNarrative(cues)}`
                            : "휘슬이 울리기 직전 1~3초 사이의 선수 접촉이나 볼 아웃 장면을 먼저 확인하세요"
                },
                {
                    order: 2,
                    title: "반칙 · 중단 사유",
                    atMs: actionMidMs,
                    pill: "1.0x 경합 강도 확인",
                    body: "밀기·잡기·태클 반칙으로 경기가 멈춘 것인지, 아웃·오프사이드 중단인지 1.0x 정상 속도로 확인하세요"
                },
                {
                    order: 3,
                    title: "발생 위치 · 재개 기준",
                    atMs: focusMs,
                    pill: "인플레이 · 위치 확인",
                    body:
                        areaNarrative(cues) ??
                        "인플레이 중 반칙이면 박스 밖 직접 프리킥·수비수 박스 안 PK, 이미 공이 나간 뒤 충돌이면 카드 조치만 가능합니다"
                },
                {
                    order: 4,
                    title: "주심 휘슬 감지",
                    atMs: whistleAtMs,
                    pill: `주심 휘슬 (${whistleAt})`,
                    body: audioLine || `${whistleAt} 부근에서 주심 휘슬 소리가 포착됐습니다`
                }
            ];
            return {
                shortKind,
                badge: "휘슬 포착 구간 · 자동 확정 아님",
                headline,
                chips,
                why,
                ruleTitle: "IFAB 제12조 · 제14조 · VAR 프로토콜 1항",
                ruleBody:
                    "인플레이 중 박스 밖 반칙은 직접 프리킥, 안은 PK입니다. VAR은 득점·PK·다이렉트 퇴장·선수 오인만 개입합니다",
                steps,
                summaryTitle: "주심 휘슬 중단 · 직전 경합 및 재개 검토",
                summarySub: "인플레이 중 박스 밖은 직접 프리킥, 안은 PK · 일반 프리킥·경고는 VAR 대상 아님",
                outcomes: [
                    {
                        verdict: "VAR 대상 아님 · 원심 유지",
                        pill: "원심 유지",
                        when: "일반 프리킥·단순 경고·아웃 중단이면 VAR 대상 아님",
                        tone: "safe"
                    },
                    {
                        verdict: "직접 프리킥 또는 PK",
                        pill: "프리킥 / PK",
                        when: "휘슬 직전 1.0x에서 명백한 반칙이면 박스 밖 프리킥 · 안 PK",
                        tone: "warn"
                    },
                    {
                        verdict: "중단 중 충돌 · 카드만 가능",
                        pill: "중단 중 카드",
                        when: "공이 나간 뒤 충돌이면 프리킥·PK 없이 카드 조치만 가능",
                        tone: "info"
                    }
                ],
                boundary,
                topics: ["FOUL_JUDGMENT", "RESTART_DECISION", "VAR_INTERVENTION"]
            };
        }
        case "DUEL_CONTACT": {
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
                return {
                    shortKind: duelShort,
                    badge: "휘슬 동반 경합 · 자동 확정 아님",
                    headline: `${time(wMsRaw!)} 주심 휘슬${whistleRepeat} · 직전 ${duration ?? "짧은"} 경합 후 경기 중단`,
                    chips,
                    why: `${span}${frames ? `(${frames})` : ""} ${cues ? bodyNarrative(cues) : "근접 경합"} 직후 ${time(wMsRaw!)}에 주심 휘슬이${whistleRepeat} 감지됐습니다. ${cues?.ballNearby ? "공 경합 반칙인지" : "오프사이드·오프더볼 접촉인지"} 휘슬 직전 동작을 확인하세요.`,
                    ruleTitle: "IFAB 제5조(주심 판정) · 제12조(반칙) · 제11조(오프사이드)",
                    ruleBody:
                        "휘슬 중단 원인이 신체 접촉 반칙이면 직접 프리킥·PK, 오프사이드나 비접촉 위반이면 간접 프리킥으로 재개합니다",
                    steps: [
                        {
                            order: 1,
                            title: "휘슬 직전 경합",
                            atMs: actionStartMs,
                            pill: "휘슬 직전 경합",
                            body: cues ? `${bodyNarrative(cues)}${frames ? ` (${frames})` : ""}` : "휘슬 직전 경합 구간"
                        },
                        {
                            order: 2,
                            title: "주심 휘슬 시점",
                            atMs: whistleAtMs,
                            pill: `휘슬 (${time(wMsRaw!)})`,
                            body: `${time(wMsRaw!)} 부근 주심 휘슬${whistleRepeat} 감지`
                        },
                        {
                            order: 3,
                            title: "반칙 vs 비접촉 구분",
                            atMs: focusMs,
                            pill: "재개 사유 확인",
                            body: "접촉 반칙과 오프사이드·부상 중단을 구분합니다"
                        },
                        {
                            order: 4,
                            title: "VAR 적용 범위",
                            atMs: actionMidMs,
                            pill: "VAR 범위 확인",
                            body: "PK·다이렉트 퇴장·득점 직전 오심만 VAR 대상입니다"
                        }
                    ],
                    summaryTitle: "휘슬 동반 경합 · 중단 사유와 재개 방식 확인",
                    summarySub: "접촉 반칙은 직접 프리킥·PK · 오프사이드는 간접 프리킥",
                    outcomes: [
                        {
                            verdict: "오프사이드 · 비접촉 중단 → 간접 프리킥 / 드롭볼",
                            pill: "간접 프리킥",
                            when: "신체 반칙이 아니라 오프사이드·부상 등으로 멈춘 경우",
                            tone: "safe"
                        },
                        {
                            verdict: "휘슬 직전 접촉 반칙 → 직접 프리킥 / PK",
                            pill: "직접 프리킥 / PK",
                            when: "휘슬 직전 상대를 걸거나 밀어 넘어뜨린 반칙이 확인된 경우",
                            tone: "warn"
                        },
                        {
                            verdict: "PK · 퇴장 오심만 → VAR 개입",
                            pill: "VAR 대상",
                            when: "일반 프리킥·경고 판정은 VAR 개입 대상이 아님",
                            tone: "info"
                        }
                    ],
                    boundary,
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
                    ruleTitle: "K리그 대회요강 제25조 1항 · IFAB VAR 프로토콜(APP)",
                    ruleBody:
                        "득점으로 이어진 공격 전개(APP) 중 공격팀의 밀기·잡기·진로 방해가 명백하면 VAR 검토로 골이 취소됩니다",
                    steps: [
                        {
                            order: 1,
                            title: "문전 근접 경합",
                            atMs: actionStartMs,
                            pill: "득점 직전 경합",
                            body: `${bodyNarrative(cues)}${frames ? ` (${frames})` : ""}`
                        },
                        {
                            order: 2,
                            title: "공격자 vs 수비자 주체",
                            atMs: actionMidMs,
                            pill: "반칙 주체 확인",
                            body: "공격팀 반칙이면 골 취소, 수비팀 반칙 후 득점이면 어드밴티지 인정"
                        },
                        {
                            order: 3,
                            title: "정상 속도 강도 확인",
                            atMs: focusMs,
                            pill: "1.0x 강도 확인",
                            body: "1.0x 정상 속도에서 정당한 어깨싸움인지 확인합니다"
                        },
                        {
                            order: 4,
                            title: "VAR 적용 범주",
                            atMs: whistleAtMs,
                            pill: "득점 VAR 대상",
                            body: "득점 상황의 공격 전개(APP) 전체는 VAR 검토 범주입니다"
                        }
                    ],
                    summaryTitle: "득점 직전(APP) 경합 · 정상 득점 vs VAR 취소",
                    summarySub: "공격팀 반칙 확인 시 VAR 득점 취소 · 정당한 경합이면 인정",
                    outcomes: [
                        {
                            verdict: "정당한 문전 경합 → 정상 득점 인정",
                            pill: "정상 득점",
                            when: "1.0x에서 자연스러운 몸싸움이고 오프사이드·핸드볼이 없는 경우",
                            tone: "safe"
                        },
                        {
                            verdict: "수비수 반칙 후 득점 → 어드밴티지 골 인정",
                            pill: "어드밴티지",
                            when: "수비 측 접촉에도 공격팀이 그대로 득점에 성공한 경우",
                            tone: "info"
                        },
                        {
                            verdict: "공격팀 반칙 확인 → VAR 득점 취소",
                            pill: "득점 취소 · VAR",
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
                return {
                    shortKind: duelShort,
                    badge: "공 경합 충돌 · 자동 확정 아님",
                    headline: `${span} 공 경합 충돌 (공 ${deflect}° 꺾임${tilt ? ` · 기울임 ${tilt}°` : ""})`,
                    chips,
                    why: `${span}${duration ? `(${duration}` : "("}${frames ? ` · ${frames})` : ")"} 공 주변에서 궤적이 약 ${deflect}° 바뀐 직후 ${cues.fallDetected ? "낙상·충돌 단서" : "근접 접촉"}와 ${bodyNarrative(cues)}. 공 선터치와 후속 충돌 강도를 확인하세요.`,
                    ruleTitle: "IFAB 제12조 12.1 (공 경합 충돌 · 부주의·무모한 접촉)",
                    ruleBody:
                        "공을 먼저 건드렸더라도 후속 동작이 부주의·무모하거나 상대를 위험하게 걸면 반칙이며, 머리 충돌 시 즉시 경기를 중단합니다",
                    steps: [
                        {
                            order: 1,
                            title: "공 궤적 변화·충돌",
                            atMs: actionStartMs,
                            pill: `공 ${deflect}° 변화`,
                            body: `공 방향이 약 ${deflect}° 바뀐 직후 ${bodyNarrative(cues)}`
                        },
                        {
                            order: 2,
                            title: "선터치·후속 접촉",
                            atMs: actionMidMs,
                            pill: "공 선터치 확인",
                            body: "공을 먼저 건드렸는지, 발이나 팔로 상대를 먼저 쳤는지 확인합니다"
                        },
                        {
                            order: 3,
                            title: "충돌 부위 · 위험성",
                            atMs: focusMs,
                            pill: "충돌 강도 확인",
                            body: "머리·안면 충돌이나 스터드 노출 등 위험 요소를 1.0x로 확인합니다"
                        },
                        {
                            order: 4,
                            title: "주심 속행 여부",
                            atMs: whistleAtMs,
                            pill: "직후 휘슬 없음",
                            body: "직후 휘슬 없이 속행됐는지, 부상 중단이 필요했는지 확인합니다"
                        }
                    ],
                    summaryTitle: "공 경합 충돌 · 정당한 선터치 vs 부주의·위험 충돌",
                    summarySub: "공 선터치 후 우발 충돌은 노파울 · 무모하거나 위험하면 프리킥·카드",
                    outcomes: [
                        {
                            verdict: "깔끔한 공 선터치 · 우발 충돌 → 노파울",
                            pill: "노파울 진행",
                            when: "공을 먼저 처리했고 후속 동작에 무리한 타격이 없는 경우",
                            tone: "safe"
                        },
                        {
                            verdict: "부주의 · 무모한 충돌 → 직접 프리킥 / 경고",
                            pill: "프리킥 / 경고",
                            when: "공보다 상대를 먼저 치거나 무리한 속도로 충돌한 경우",
                            tone: "warn"
                        },
                        {
                            verdict: "과도한 힘 · 위험한 접촉 → 퇴장 · VAR",
                            pill: "퇴장 · VAR",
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
                    why: `${span}${duration ? `(${duration}` : "("}${frames ? ` · ${frames})` : ")"} 빠른 돌파 전개에서 공을 다투며 ${bodyNarrative(cues)}. 직후 휘슬이 없어 속도 경쟁 중 정상 어깨싸움인지 돌파 저지 반칙인지 확인하세요.`,
                    ruleTitle: "IFAB 제12조 12.1·12.2 (돌파 저지 · SPA / DOGSO)",
                    ruleBody:
                        "고속 돌파 중 어깨가 아닌 팔·다리로 균형을 무너뜨리면 반칙이며, 유망한 공격(SPA) 차단은 경고, 명백한 득점 기회 저지(DOGSO)는 퇴장입니다",
                    steps: [
                        {
                            order: 1,
                            title: "고속 공 경합",
                            atMs: actionStartMs,
                            pill: "고속 전개 포착",
                            body: `${bodyNarrative(cues)}${frames ? ` (${frames})` : ""}`
                        },
                        {
                            order: 2,
                            title: "어깨싸움 vs 발걸림",
                            atMs: actionMidMs,
                            pill: "1.0x 접촉 확인",
                            body: "어깨 대 어깨 경합인지, 뒤쪽에서 발이나 팔로 걸었는지 1.0x로 봅니다"
                        },
                        {
                            order: 3,
                            title: "공격 유망성(SPA/DOGSO)",
                            atMs: focusMs,
                            pill: "징계 수위 확인",
                            body: "골문 방향과 커버 수비수 위치를 함께 확인합니다"
                        },
                        {
                            order: 4,
                            title: "휘슬 미감지 속행",
                            atMs: whistleAtMs,
                            pill: "직후 휘슬 없음",
                            body: "주심이 정당한 경합으로 속행했는지 놓친 반칙인지 비교합니다"
                        }
                    ],
                    summaryTitle: "고속 돌파 공 경합 · 정상 어깨싸움 vs 돌파 저지 반칙",
                    summarySub: "어깨싸움은 노파울 · 돌파 저지 반칙이면 프리킥과 SPA 경고 검토",
                    outcomes: [
                        {
                            verdict: "속도 경쟁 중 정상 어깨싸움 → 노파울",
                            pill: "노파울 진행",
                            when: "공을 다투며 어깨 대 어깨로 자연스럽게 밀린 경우",
                            tone: "safe"
                        },
                        {
                            verdict: "돌파 중 발걸림 · 밀기 → 프리킥 / SPA 경고",
                            pill: "프리킥 / 경고",
                            when: "유망한 공격 돌파를 팔·다리로 끊어 넘어뜨린 경우",
                            tone: "warn"
                        },
                        {
                            verdict: "결정적 득점 기회 저지 → DOGSO 퇴장 · VAR",
                            pill: "퇴장 · VAR",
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
                    why: `${span}${duration ? `(${duration}` : "("}${frames ? ` · ${frames})` : ")"} 공이 근처에 잡히지 않은 오프더볼 상태에서 ${bodyNarrative(cues)}. 공을 다투지 않는 충돌은 정당한 어깨싸움이 성립하지 않으므로 진로 방해 여부를 확인하세요.`,
                    ruleTitle: "IFAB 제12조 12.1 (오프더볼 진로 방해 · 신체 접촉)",
                    ruleBody:
                        "공이 플레이 가능한 거리에 없을 때 상대를 막거나 밀어 넘어뜨리면 정당한 어깨싸움이 아니며, 신체 접촉이 동반되면 직접 프리킥·PK입니다",
                    steps: [
                        {
                            order: 1,
                            title: "오프더볼 접촉 포착",
                            atMs: actionStartMs,
                            pill: "공 없는 구간 접촉",
                            body: `공 미근접 상태에서 ${bodyNarrative(cues)}${frames ? ` (${frames})` : ""}`
                        },
                        {
                            order: 2,
                            title: "진로 방해 여부",
                            atMs: actionMidMs,
                            pill: "진로 차단 확인",
                            body: "상대의 이동 경로에 고의로 몸을 끼워 넣었는지 확인합니다"
                        },
                        {
                            order: 3,
                            title: "접촉 유무 · 박스 위치",
                            atMs: focusMs,
                            pill: "직접 vs 간접 구분",
                            body: "신체 접촉이 있으면 직접 프리킥·PK, 접촉 없이 진로만 막으면 간접 프리킥"
                        },
                        {
                            order: 4,
                            title: "직후 휘슬 없음",
                            atMs: whistleAtMs,
                            pill: "직후 휘슬 없음",
                            body: "주심 시야 밖 오프더볼 반칙인지 우연한 동선 겹침인지 확인합니다"
                        }
                    ],
                    summaryTitle: longBattle
                        ? "지속 오프더볼 자리싸움 · 동선 겹침 vs 진로 방해 반칙"
                        : "오프더볼 순간 충돌 · 우연한 충돌 vs 고의 차단 반칙",
                    summarySub: "공 없는 접촉은 정당한 어깨싸움 불가 · 진로 방해 시 프리킥·PK",
                    outcomes: [
                        {
                            verdict: "우연한 동선 겹침 · 접촉 미미 → 노파울",
                            pill: "노파울 진행",
                            when: "서로 시선이 공을 향하다 우발적으로 스치거나 스스로 미끄러진 경우",
                            tone: "safe"
                        },
                        {
                            verdict: "접촉 없이 진로만 차단 → 간접 프리킥",
                            pill: "간접 프리킥",
                            when: "공을 다투지 않으면서 신체 접촉 없이 상대의 이동 경로를 막은 경우",
                            tone: "info"
                        },
                        {
                            verdict: "공 없이 막거나 넘어뜨림 → 직접 프리킥 / PK",
                            pill: "직접 프리킥 / PK",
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
                  ? `${span}(${duration ?? ""}${frames ? ` · ${frames}` : ""}) 짧은 순간 ${bodyNarrative(cues)}. 순식간에 벌어진 접촉이라 1.0x 정상 속도로 강도를 확인하고 0.5x로 접촉 부위를 보세요.`
                  : cues.fallDetected && !bodyObs
                    ? `${focusAt} 무렵 2D 그라운드 화면에서 선수가 넘어지거나 부딪힌 단서가 포착됐습니다. 단순 미끄러짐인지 무리한 접촉인지 1.0x 정상 속도로 확인하세요.`
                    : `${span}${duration ? `(${duration}` : "("}${frames ? ` · ${frames})` : ")"} ${bodyNarrative(cues)}. 별도의 뚜렷한 잡기·태클 신호는 약해 정당한 경합과 무리한 접촉을 구분하는 것이 핵심입니다.`;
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
                steps: [
                    {
                        order: 1,
                        title: cues?.fallDetected ? "낙상·충돌 단서" : "근접 몸싸움 포착",
                        atMs: actionStartMs,
                        pill: cues?.fallDetected ? "낙상·충돌 포착" : "근접 경합 포착",
                        body:
                            cues?.fallDetected && !bodyObs
                                ? "2D 그라운드 화면에서 낙상·충돌 단서가 포착됐습니다"
                                : cues
                                  ? `${bodyNarrative(cues)}${frames ? ` (${frames})` : ""}`
                                  : "두 선수가 가까이 붙어 몸싸움을 벌이는 움직임이 포착됐습니다"
                    },
                    {
                        order: 2,
                        title: "접촉 강도 · 1.0x 확인",
                        atMs: actionMidMs,
                        pill: "1.0x 강도 확인",
                        body: "자연스러운 어깨싸움인지 무리한 신체 접촉인지 1.0x 정상 속도로 확인하세요"
                    },
                    {
                        order: 3,
                        title: "발생 위치 · VAR 범위",
                        atMs: focusMs,
                        pill: "위치 · VAR 범위 확인",
                        body: "박스 안 PK·다이렉트 퇴장·득점 직전의 명백한 오류일 때만 VAR 대상입니다"
                    },
                    {
                        order: 4,
                        title: "경기 상황 · 휘슬",
                        atMs: whistleAtMs,
                        pill: "직후 휘슬 없음",
                        body: audioLine || "직후 주심 휘슬 여부와 경기 흐름을 함께 확인하세요"
                    }
                ],
                summaryTitle: shortBurst
                    ? "짧은 혼전 공 다툼 · 1.0x 정상 속도 강도 검토"
                    : "근접 몸싸움 · 정당한 경합 vs 반칙 검토",
                summarySub: "자연스러운 어깨싸움은 노파울 · 상대 움직임을 방해한 접촉만 프리킥 / PK 대상",
                outcomes: [
                    {
                        verdict: "노파울 · 그대로 진행",
                        pill: "노파울 진행",
                        when: "1.0x 정상 속도에서 자연스러운 어깨싸움·경미한 접촉이면 노파울",
                        tone: "safe"
                    },
                    {
                        verdict: "반칙 · 프리킥 / PK / 카드",
                        pill: "프리킥 / PK",
                        when: "발걸림·팔 사용·부주의는 프리킥·PK, 거칠면 경고, 위험하면 퇴장",
                        tone: "warn"
                    },
                    {
                        verdict: "VAR 대상은 4대 상황만",
                        pill: "경고·퇴장·VAR",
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
                steps: [
                    {
                        order: 1,
                        title: "코너킥 재개 시점",
                        atMs: actionStartMs,
                        pill: "코너킥 재개 확인",
                        body: "공이 코너 아크 안에 정지한 상태에서 차여 확실히 움직였는지 확인하세요"
                    },
                    {
                        order: 2,
                        title: "오프사이드 예외",
                        atMs: actionMidMs,
                        pill: "오프사이드 예외 확인",
                        body: "코너킥에서 직접 공을 받은 공격수는 위치와 무관하게 오프사이드가 적용되지 않습니다"
                    },
                    {
                        order: 3,
                        title: "문전 잡기·밀기 확인",
                        atMs: focusMs,
                        pill: "문전 경합 확인",
                        body: "공이 인플레이가 된 직후 박스 안에서 수비수가 상대를 잡거나 밀면 PK 및 VAR 대상이 됩니다"
                    },
                    {
                        order: 4,
                        title: "재개 후 흐름",
                        atMs: whistleAtMs,
                        pill: hasWhistle ? `휘슬 감지 (${time(wMsRaw!)})` : "문전 흐름 확인",
                        body: audioLine || "킥 직후 휘슬 여부와 문전 경합 결과를 함께 확인하세요"
                    }
                ],
                summaryTitle: "코너킥 재개 · 오프사이드 예외 및 문전 경합",
                summarySub: "직접 패스는 오프사이드 예외 · 인플레이 직후 문전 잡기·밀기는 PK / VAR 대상",
                outcomes: [
                    {
                        verdict: "오프사이드 아님 · 정상 진행",
                        pill: "정상 진행",
                        when: "코너킥 패스를 다른 선수에 맞기 전 바로 받은 공격수는 위치와 무관하게 오프사이드가 성립하지 않습니다",
                        tone: "safe"
                    },
                    {
                        verdict: "문전 반칙 시 PK · VAR 대상",
                        pill: "문전 PK · VAR",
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
            const scoreAtMs = clampMs(
                scene.scoreCue?.atMs ?? scene.endMs,
                scene.startMs,
                scene.endMs
            );
            return {
                shortKind: sceneShortLabel(scene),
                badge: "점수 표시 관찰 · 득점 취소 확정 아님",
                headline: text?.headline ?? scene.title,
                chips: (text ? [text.chip, ...chips] : chips).slice(0, 4),
                why: text?.why ?? scene.summary,
                ruleTitle: "VAR 프로토콜 1항 · 득점 / 득점 취소",
                ruleBody:
                    "득점 여부는 VAR 대상 4가지(득점·득점 취소, 페널티킥 여부, 다이렉트 레드카드, 선수 오인)에 포함됩니다. 공격 전개 중 반칙이나 오프사이드가 확인되면 득점이 취소됩니다",
                steps: [
                    {
                        order: 1,
                        title: "득점 전 공격 전개",
                        atMs: actionStartMs,
                        pill: "공격 전개 확인",
                        body: "GOAL 표시 전 공격 과정에 반칙이나 오프사이드가 없는지 확인하세요"
                    },
                    {
                        order: 2,
                        title: "GOAL 표시",
                        atMs: focusMs,
                        pill: "GOAL 표시",
                        body: "중계 화면에 GOAL 표시가 보인 시점입니다"
                    },
                    {
                        order: 3,
                        title: "주심 신호 · 재개",
                        atMs: whistleAtMs,
                        pill: "재개 방식 확인",
                        body: audioLine || "주심 신호와 킥오프 또는 프리킥 재개를 확인하세요"
                    },
                    {
                        order: 4,
                        title: "점수 표시 확인",
                        atMs: scoreAtMs,
                        pill: text?.chip.label ?? "점수 표시 확인",
                        body: text?.why ?? scene.summary
                    }
                ],
                summaryTitle: text?.headline ?? scene.title,
                summarySub: "득점 취소 여부와 사유 미확인 · 주심 신호와 재개 방식 확인",
                outcomes: [
                    {
                        verdict: "이후 점수 반영 → 득점 인정",
                        pill: "정상 득점",
                        when: "뒤이은 화면에서 점수가 오르고 킥오프로 재개되면 득점이 인정된 장면입니다",
                        tone: "safe"
                    },
                    {
                        verdict: "VAR 검토 대상",
                        pill: "VAR 검토 범위",
                        when: "주심의 취소 신호나 VAR 안내가 보이면 공격 전개 중 반칙과 오프사이드를 확인하세요",
                        tone: "info"
                    },
                    {
                        verdict: "오프사이드 · 핸드볼 · 아웃 → 득점 취소",
                        pill: "득점 취소 · VAR",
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
                steps: [
                    {
                        order: 1,
                        title: "화면 변화 시점",
                        atMs: actionStartMs,
                        pill: "화면 변화 포착",
                        body: "단순 화면 변화가 잡힌 구간으로 실제 선수 경합이 있는지 먼저 확인하세요"
                    },
                    {
                        order: 2,
                        title: "경합 여부 확인",
                        atMs: actionMidMs,
                        pill: "실제 경합 확인",
                        body: "라인업이나 중계 전환 화면이라면 반칙 검토 대상이 아닙니다"
                    },
                    {
                        order: 3,
                        title: "IFAB 적용 전제",
                        atMs: focusMs,
                        pill: "IFAB 기준 확인",
                        body: "인플레이 중 실제 밀기·잡기·태클·핸드볼이 확인된 경우에만 반칙 기준을 적용합니다"
                    },
                    {
                        order: 4,
                        title: "경기 상황",
                        atMs: whistleAtMs,
                        pill: "경기 상황 확인",
                        body: audioLine || "주심 휘슬이나 중단 여부를 확인하세요"
                    }
                ],
                summaryTitle: "화면 변화 감지 · 실제 경합 여부 확인",
                summarySub: "그래픽·전환 화면이면 검토 대상 아님 · 실제 반칙 확인 시만 프리킥 / PK 적용",
                outcomes: [
                    {
                        verdict: "경합 없음 · 그래픽 / 전환",
                        pill: "경합 없음",
                        when: "라인업 화면이나 카메라 전환처럼 선수 경합이 없는 장면이라면 반칙 검토 대상이 아닙니다",
                        tone: "safe"
                    },
                    {
                        verdict: "실제 반칙 확인 시 프리킥 / PK",
                        pill: "프리킥 / PK",
                        when: "인플레이 중 실제 밀기·잡기·태클·핸드볼 반칙이 확인된 경우에만 위치에 따라 직접 프리킥 또는 PK가 적용됩니다",
                        tone: "warn"
                    }
                ],
                boundary: "단순 화면 변화 감지 구간이며 경합이나 반칙 판정이 아닙니다",
                topics: ["FOUL_JUDGMENT", "RESTART_DECISION", "VAR_INTERVENTION"]
            };
    }
};

// 득점 관련 VAR 범위 장면의 실제 관찰 단서별 고유 설명과 클릭 근거 4단계 생성
const goalScene = (
    cue: BroadcastCue | null | undefined,
    cues: SceneCues | undefined,
    competition: string,
    season: string,
    clipStartMs?: number,
    clipEndMs?: number
): GoalStory => {
    const startBound = clipStartMs ?? cues?.startMs ?? cue?.startMs ?? 0;
    const endBound = clipEndMs ?? cue?.endMs ?? startBound + 16000;
    const goalMs = clampMs(cue?.startMs ?? endBound - 2000, startBound, endBound);
    const goalAt = cue ? time(cue.startMs) : null;
    const span = spanText(cues?.startMs, cues?.endMs);
    const duration =
        typeof cues?.durationMs === "number" && cues.durationMs >= 200
            ? `약 ${secondsText(cues.durationMs)}`
            : null;
    const chips: CueChip[] = [
        ...(goalAt ? [{ label: `GOAL (${goalAt})`, tone: "info" as const }] : []),
        ...cueChips(cues, cues?.whistleMs)
    ].slice(0, 4);
    const hasActions = Boolean(cues?.actions && cues.actions.length > 0);
    const hasWhistle = typeof cues?.whistleMs === "number";
    const hasContact = (cues?.frameCount ?? 0) > 0;
    const actionLabel = hasActions
        ? cues!.actions!.map((item) => ACTION_NAMES[item] ?? item).join("·")
        : "";
    const ruleTitle = `${competition} ${season} 대회요강 제25조 1항 · IFAB Law 12 · VAR 프로토콜`;
    const contactMs = clampMs(cues?.startMs ?? Math.max(startBound, goalMs - 8000), startBound, endBound);
    const midMs = clampMs(
        typeof cues?.startMs === "number" && typeof cues?.endMs === "number"
            ? Math.round((cues.startMs + cues.endMs) / 2)
            : Math.max(startBound, goalMs - 4000),
        startBound,
        endBound
    );
    const whistleStepMs = hasWhistle
        ? clampMs(cues!.whistleMs!, startBound, endBound)
        : goalMs;

    // 득점 구간에서 반칙 동작 가설이 함께 포착된 경우
    if (hasActions && cues) {
        return {
            headline: `득점 직전 ${span ?? ""} ${actionLabel} 의심 동작(${cues.actionFrames ?? cues.frameCount ?? 0}프레임)이 포착된 골 장면`,
            chips,
            why: `${goalAt ? `${goalAt} GOAL 표시 · ` : ""}${span ?? "직전 구간"}에서 ${actionLabel} 신호(${cues.actionFrames ?? cues.frameCount}프레임)와 ${bodyNarrative(cues)}`,
            ruleTitle,
            ruleBody: `대회요강 제25조 1항의 득점 VAR 대상이며, 공격 전개(APP) 중 공격팀 ${actionLabel} 반칙이 확인되면 득점이 취소됩니다`,
            steps: [
                {
                    order: 1,
                    title: `득점 직전 ${actionLabel} 동작`,
                    atMs: contactMs,
                    pill: `${actionLabel} 의심 동작 포착`,
                    body: `${span ?? "득점 직전"} 구간에서 ${actionLabel} 신호(${cues.actionFrames ?? cues.frameCount}프레임)와 함께 ${bodyNarrative(cues)}`
                },
                {
                    order: 2,
                    title: "공격 전개(APP) 반칙 확인",
                    atMs: midMs,
                    pill: "공격 전개 반칙 확인",
                    body: "공격팀이 상대 움직임을 방해한 반칙이 분명하다면 VAR 검토를 거쳐 득점이 취소됩니다 (1.0x 정상 속도 확인)"
                },
                {
                    order: 3,
                    title: "오프사이드 · 핸드볼 점검",
                    atMs: clampMs(goalMs - 2000, startBound, endBound),
                    pill: "오프사이드·핸드볼 확인",
                    body: "패스 순간 오프사이드나 공격자 손·팔 접촉 직후 본인이 득점한 경우도 함께 취소 사유에 해당합니다"
                },
                {
                    order: 4,
                    title: "GOAL 표시 · VAR 적용 범위",
                    atMs: goalMs,
                    pill: goalAt ? `GOAL 표시 (${goalAt})` : "VAR 득점 범위",
                    body: `${competition} ${season} 대회요강 제25조 1항의 득점 상황 VAR 적용 범주에 해당합니다`
                }
            ],
            summaryTitle: `득점 상황 VAR 적용 범주 · 직전 ${actionLabel} 점검`,
            summarySub: `공격 과정(APP) 중 공격팀 ${actionLabel} 반칙·핸드볼·오프사이드 확인 시 득점 취소`,
            outcomes: [
                {
                    verdict: "반칙·오류 없음 → 정상 득점 인정",
                    pill: "정상 득점",
                    when: "1.0x에서 정당한 경합이고 오프사이드·핸드볼이 없으면 인정",
                    tone: "safe"
                },
                {
                    verdict: "공격자 핸드볼 · 오프사이드 확인 시 취소",
                    pill: "오프사이드·핸드볼",
                    when: "공격자 팔 접촉 직후 본인 득점이나 패스 순간 오프사이드면 취소",
                    tone: "warn"
                },
                {
                    verdict: `${actionLabel} 반칙 확인 → 득점 취소 (VAR)`,
                    pill: "득점 취소 · VAR",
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
            ruleBody:
                "대회요강 제25조 1항의 득점 VAR 대상이며, 골 이전 휘슬 중단이나 공격 전개 중 반칙·오프사이드·핸드볼 시 취소됩니다",
            steps: [
                {
                    order: 1,
                    title: "구간 내 근접 경합",
                    atMs: contactMs,
                    pill: hasContact ? "근접 경합 포착" : "득점 전개 확인",
                    body:
                        hasContact && span
                            ? `${span} 구간에서 근접 장면 ${cues.frameCount}프레임이 관측됐습니다. 반칙 여부를 1.0x 속도로 확인하세요`
                            : "득점으로 이어진 공격 전개의 접촉이나 볼 아웃 여부를 확인하세요"
                },
                {
                    order: 2,
                    title: "주심 휘슬 시점 확인",
                    atMs: whistleStepMs,
                    pill: `주심 휘슬 (${wAt})`,
                    body: `${wAt} 부근에서 주심 휘슬이 감지됐습니다. 공이 골라인을 넘기 전 중단 휘슬인지 득점 후 휘슬인지 구분하세요`
                },
                {
                    order: 3,
                    title: "오프사이드 · 핸드볼 점검",
                    atMs: clampMs(goalMs - 2000, startBound, endBound),
                    pill: "오프사이드·핸드볼 확인",
                    body: "득점 직전 오프사이드나 공격자 손·팔 접촉 여부를 함께 확인하세요"
                },
                {
                    order: 4,
                    title: "GOAL 표시 · VAR 적용 범위",
                    atMs: goalMs,
                    pill: goalAt ? `GOAL 표시 (${goalAt})` : "VAR 득점 범위",
                    body: `${competition} ${season} 대회요강 제25조 1항의 득점 상황 VAR 적용 범주에 해당합니다`
                }
            ],
            summaryTitle: "득점 상황 VAR 적용 범주 · 휘슬 시점 확인",
            summarySub: "골라인 통과 전 중단 휘슬이나 공격 전개 반칙·오프사이드 시 득점 불인정",
            outcomes: [
                {
                    verdict: "오류 없음 → 정상 득점 인정",
                    pill: "정상 득점",
                    when: "득점 이후 휘슬이고 공격 과정에 반칙·오프사이드가 없으면 인정",
                    tone: "safe"
                },
                {
                    verdict: "VAR 검토 대상 · 득점 과정 확인",
                    pill: "VAR 검토 범위",
                    when: "대회요강상 득점 과정(APP) 전체를 VAR로 점검할 수 있는 범주",
                    tone: "info"
                },
                {
                    verdict: "득점 전 중단 · 반칙 확인 → 득점 취소",
                    pill: "득점 취소 · VAR",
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
        return {
            headline: `${span ?? "득점 구간"} ${style}(${cues.frameCount}프레임)이 포착된 골 장면`,
            chips,
            why: `${goalAt ? `${goalAt} GOAL 표시 · ` : ""}${span ?? "구간 내"}에서 ${bodyNarrative(cues)}. 반칙·휘슬 신호는 없어 정당한 경합과 오프사이드·핸드볼을 확인하세요`,
            ruleTitle,
            ruleBody:
                "대회요강 제25조 1항의 득점 VAR 대상입니다. 자연스러운 어깨싸움은 허용되나, 공격팀 밀기·잡기나 팔 접촉 직후 본인 득점은 취소됩니다",
            steps: [
                {
                    order: 1,
                    title: style,
                    atMs: contactMs,
                    pill: `${style} 포착`,
                    body: `${span ?? "득점 직전"}에서 ${bodyNarrative(cues)} (총 ${cues.frameCount}프레임)`
                },
                {
                    order: 2,
                    title: "어깨싸움 vs 반칙 구분",
                    atMs: midMs,
                    pill: "1.0x 정상 속도 확인",
                    body: "뚜렷한 휘슬이나 반칙 신호는 없었습니다. 정상 속도(1.0x)에서 정당한 어깨싸움인지 확인하세요"
                },
                {
                    order: 3,
                    title: "오프사이드 · 핸드볼 · 아웃",
                    atMs: clampMs(goalMs - 2000, startBound, endBound),
                    pill: "오프사이드·아웃 확인",
                    body: "패스 순간 오프사이드, 볼 라인 아웃, 공격자 손·팔 접촉 직후 득점 여부를 함께 점검하세요"
                },
                {
                    order: 4,
                    title: "GOAL 표시 · VAR 적용 범위",
                    atMs: goalMs,
                    pill: goalAt ? `GOAL 표시 (${goalAt})` : "VAR 득점 범위",
                    body: `${competition} ${season} 대회요강 제25조 1항의 득점 상황 VAR 적용 범주에 해당합니다`
                }
            ],
            summaryTitle: `득점 상황 VAR 적용 범주 · ${style} 확인`,
            summarySub: "자연스러운 어깨싸움이면 정상 득점 · 공격팀 반칙·핸드볼·오프사이드 시 취소",
            outcomes: [
                {
                    verdict: "정당한 경합 → 정상 득점 인정",
                    pill: "정상 득점",
                    when: "1.0x에서 자연스러운 몸싸움이고 오프사이드·핸드볼 없으면 인정",
                    tone: "safe"
                },
                {
                    verdict: "오프사이드 · 볼 아웃 확인",
                    pill: "오프사이드·아웃",
                    when: "패스 순간 오프사이드이거나 공이 라인 밖을 나갔다면 취소",
                    tone: "warn"
                },
                {
                    verdict: "공격자 반칙 · 핸드볼 → 득점 취소 (VAR)",
                    pill: "득점 취소 · VAR",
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
    return {
        headline: goalAt
            ? `${goalAt} 득점 장면 · 근접 경합·휘슬 미포착 (오프사이드·핸드볼 중심)`
            : "VAR로 확인할 수 있는 득점 장면입니다",
        chips,
        why: `${spanNote ? `${spanNote} · ` : ""}근접 경합·휘슬 신호가 없어 신체 접촉 반칙보다는 패스 순간 오프사이드·공격자 핸드볼·라인 아웃을 확인하세요`,
        ruleTitle,
        ruleBody:
            "대회요강 제25조 1항의 득점 VAR 대상이며, 공격 전개(APP) 중 오프사이드·볼 아웃이나 공격자 팔 접촉 직후 본인 득점은 취소됩니다",
        steps: [
            {
                order: 1,
                title: "경합·휘슬 미포착",
                atMs: contactMs,
                pill: "접촉 반칙 신호 없음",
                body: "이 구간에서는 선수 간 밀착 경합이나 주심 휘슬 소리가 별도로 감지되지 않았습니다"
            },
            {
                order: 2,
                title: "패스 순간 오프사이드 확인",
                atMs: midMs,
                pill: "오프사이드 확인",
                body: "마지막 패스 순간 공격수가 최종 수비수보다 앞서 있었는지 느린 속도로 확인하세요"
            },
            {
                order: 3,
                title: "공격자 핸드볼 · 라인 아웃",
                atMs: clampMs(goalMs - 2000, startBound, endBound),
                pill: "핸드볼·라인 아웃 확인",
                body: "공격자 손·팔 접촉 직후 본인 득점이나 공격 전개 중 공이 라인 밖으로 나간 사실이 없는지 확인하세요"
            },
            {
                order: 4,
                title: "GOAL 표시 · VAR 적용 범위",
                atMs: goalMs,
                pill: goalAt ? `GOAL 표시 (${goalAt})` : "VAR 득점 범위",
                body: `${competition} ${season} 대회요강 제25조 1항의 득점 상황 VAR 적용 범주에 해당합니다`
            }
        ],
        summaryTitle: "득점 상황 VAR 적용 범주 · 오프사이드·핸드볼 중심",
        summarySub: "밀착 경합 신호 없음 · 패스 순간 오프사이드·공격자 핸드볼·라인 아웃 확인",
        outcomes: [
            {
                verdict: "오류 없음 → 정상 득점 인정",
                pill: "정상 득점",
                when: "오프사이드·핸드볼·라인 아웃 오류가 없으면 그대로 인정",
                tone: "safe"
            },
            {
                verdict: "VAR 검토 대상",
                pill: "VAR 검토 범위",
                when: "대회요강상 득점 과정(APP) 오류를 VAR로 점검하는 범주",
                tone: "info"
            },
            {
                verdict: "오프사이드 · 핸드볼 · 아웃 → 득점 취소",
                pill: "득점 취소 · VAR",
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
    scoreCue?: ScoreCue
): GoalStory => {
    const story = goalScene(cue, cues, competition, season, clipStartMs, clipEndMs);
    if (!scoreCue) return story;
    const text = scoreText(scoreCue, cue ? time(cue.startMs) : null);
    // 점수 칩을 GOAL 시각 칩 바로 뒤에 배치
    const lead = cue ? 1 : 0;
    const chips = [...story.chips.slice(0, lead), text.chip, ...story.chips.slice(lead)];
    return { ...story, headline: text.headline, chips: chips.slice(0, 4), why: text.why };
};
