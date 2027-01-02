// 통합 타임라인 자료 형식과 도우미 기능의 공유 계약 읽음
import type { AnalysisView, CandidateView } from "@replay/application";
import type {
    ReviewAssistView,
    ReviewSceneKind,
    ReviewSceneView
} from "@replay/shared-types";
import { time } from "../SceneList/model";
import { goalState, sceneShortLabel, SCORE_NAMES } from "./guide";

// 통합 타임라인 상단 분류 필터 구분 정의
export type TimelineCategory = "PROBLEM" | "INCIDENT" | "STOP" | "GOAL";

// 장면별 타임라인 분류 버킷 구분 정의
export type SceneBucket = Exclude<TimelineCategory, "PROBLEM">;

// 상단 분류 필터 칩 한 건의 자료 구조 정의
export type CategoryPill = Readonly<{
    // 필터 식별자
    id: TimelineCategory;
    // 화면에 표시할 짧은 분류 이름
    label: string;
    // 해당 분류에 속한 장면 수
    count: number;
    // 기본 문제 장면과 구분되는 참고용 보조 필터 여부
    secondary?: boolean;
}>;

// 완료 후보와 미확정 검토 후보를 함께 담는 통합 타임라인 항목 정의
export type TimelineEntry =
    | Readonly<{
          // 항목 고유 키
          key: string;
          // 출처 구분
          source: "candidate";
          // 완료 또는 공개 후보 원자료
          candidate: CandidateView;
          // 원본 기준 시작 시각
          startMs: number;
          // 원본 기준 종료 시각
          endMs: number;
          // 동일 시각 보조 정렬 순번
          order: number;
          // 상단 필터 분류 버킷
          bucket: SceneBucket;
          // 사건 우선 초기 선택 대상 여부
          incident: boolean;
          // 반칙·휘슬 단서가 없는 단순 득점 VAR 참고 장면 여부
          cleanGoal: boolean;
          // 좌측 행에 표시할 짧은 유형 이름
          shortKind: string;
          // 캡션과 접근성 표기에 사용할 전체 이름
          fullLabel: string;
          // 완료 분석과 검토 후보를 구분하는 짧은 상태 표기
          statusTag: string;
          // 상태 표기의 강조 구분
          statusTone: "completed" | "review";
      }>
    | Readonly<{
          // 항목 고유 키
          key: string;
          // 출처 구분
          source: "review";
          // 미확정 검토 후보 원자료
          scene: ReviewSceneView;
          // 원본 기준 시작 시각
          startMs: number;
          // 원본 기준 종료 시각
          endMs: number;
          // 동일 시각 보조 정렬 순번
          order: number;
          // 상단 필터 분류 버킷
          bucket: SceneBucket;
          // 사건 우선 초기 선택 대상 여부
          incident: boolean;
          // 반칙·휘슬 단서가 없는 단순 득점 VAR 참고 장면 여부
          cleanGoal: false;
          // 좌측 행에 표시할 짧은 유형 이름
          shortKind: string;
          // 캡션과 접근성 표기에 사용할 전체 이름
          fullLabel: string;
          // 완료 분석과 검토 후보를 구분하는 짧은 상태 표기
          statusTag: string;
          // 상태 표기의 강조 구분
          statusTone: "review";
      }>;

// IFAB 재생 속도 확인 선택지 목록 정의
export const SPEED_OPTIONS = [
    { rate: 1, label: "1x" },
    { rate: 0.5, label: "0.5x" },
    { rate: 0.25, label: "0.25x" }
] as const;

// 사건 우선 초기 선택에 포함하는 반칙·경합·휘슬 검토 후보 구분 집합 정의
export const INCIDENT_REVIEW_KINDS: ReadonlySet<ReviewSceneKind> = new Set([
    "HOLDING_REVIEW",
    "PUSHING_REVIEW",
    "TACKLE_REVIEW",
    "HANDBALL_REVIEW",
    "GOAL_REVIEW",
    "DUEL_CONTACT",
    "WHISTLE_STOP"
]);

// 휘슬·중단 분류 필터에 속하는 검토 후보 구분 집합 정의
export const STOP_REVIEW_KINDS: ReadonlySet<ReviewSceneKind> = new Set([
    "WHISTLE_STOP",
    "CORNER_PATTERN"
]);

// 장면 증거 선택
export const media = (candidate: CandidateView, kind: "FRAME" | "CLIP") =>
    candidate.evidence?.find(
        (item) =>
            item.kind === kind &&
            (kind !== "CLIP" ||
                !candidate.automaticJudgment ||
                candidate.automaticJudgment.evidenceIds.includes(item.evidenceId))
    ) ?? null;

// 검토 후보 증거 선택
export const reviewMedia = (scene: ReviewSceneView, kind: "FRAME" | "CLIP") =>
    scene.evidence.find((item) => item.kind === kind) ?? null;

// 인코딩된 증거 주소 생성
export const source = (analysisId: string, evidenceId: string) =>
    `/api/analyses/${encodeURIComponent(analysisId)}/evidence/${encodeURIComponent(evidenceId)}`;

// 클립 상대 초를 짧은 분·초 표기로 변환
export const clipClock = (sec: number): string => {
    const safe = Math.max(0, Math.round(sec));
    const mins = Math.floor(safe / 60);
    const rem = safe % 60;
    return `${mins}:${String(rem).padStart(2, "0")}`;
};

// 분류별 타임라인 상단 제목 반환
export const categoryHeading = (category: TimelineCategory): string => {
    switch (category) {
        case "GOAL": return "득점 참고 (VAR)";
        case "INCIDENT": return "반칙·경합 장면";
        case "STOP": return "휘슬·중단 장면";
        default: return "문제·경합 장면";
    }
};

// 단순 화면 변화를 제외하고 실제 반칙·경합·휘슬·코너 후보만 선별
export const focusedScenes = (scenes: readonly ReviewSceneView[]): readonly ReviewSceneView[] =>
    scenes.filter((item) => item.kind !== "MOTION_REVIEW");

// 공개 후보 한 건을 통합 타임라인 항목으로 변환
export const candidateEntry = (
    candidate: CandidateView,
    order: number,
    goalCues: ReviewAssistView["goalCues"]
): TimelineEntry => {
    const scope = candidate.varScopeEvaluation;
    const automaticCompleted = candidate.automaticJudgment?.status === "COMPLETED";
    const incidentCompleted =
        candidate.incidentEvaluations?.some((item) => item.conclusions.length > 0) ?? false;
    const scopeCompleted =
        scope?.kind === "COMPETITION_VAR_SCOPE" && scope.status === "COMPLETED";
    const goalScopeCompleted = scopeCompleted && scope.topic === "GOAL_RELATED";
    const goal = goalState(candidate, goalCues?.[candidate.id]);
    const cleanGoal = goal === "PLAIN";
    const issueGoal = goal === "ISSUE";
    // 점수 관찰이 있는 득점은 관찰 상태를 짧은 이름으로 사용
    const goalLabel = candidate.scoreCue
        ? SCORE_NAMES[candidate.scoreCue.state]
        : issueGoal
          ? "득점 직전 이슈"
          : "득점 VAR";
    const cornerObserved =
        candidate.sceneEvent?.kind === "CORNER_KICK" && candidate.sceneEvent.status === "OBSERVED";
    const fullLabel = automaticCompleted
        ? "밀기 평가 장면"
        : incidentCompleted
          ? "반칙 평가 장면"
          : goalScopeCompleted
            ? "득점 관련 장면"
            : cornerObserved
              ? "코너킥 장면"
              : "후보 장면";
    const shortKind = automaticCompleted
        ? "밀기 평가"
        : incidentCompleted
          ? "반칙 평가"
          : goalScopeCompleted
            ? goalLabel
            : cornerObserved
              ? "코너킥"
              : "후보 장면";
    const statusTag =
        automaticCompleted || incidentCompleted
            ? "규정 평가 완료"
            : scopeCompleted
              ? "VAR 범위 완료"
              : cornerObserved
                ? "관찰 장면"
                : "분석 후보";
    const statusTone =
        automaticCompleted || incidentCompleted || scopeCompleted ? "completed" : "review";
    const bucket: SceneBucket =
        automaticCompleted || incidentCompleted || issueGoal
            ? "INCIDENT"
            : cleanGoal
              ? "GOAL"
              : cornerObserved
                ? "STOP"
                : "INCIDENT";
    return {
        key: `candidate:${candidate.id}`,
        source: "candidate",
        candidate,
        startMs: candidate.startMs,
        endMs: candidate.endMs,
        order,
        bucket,
        incident: automaticCompleted || incidentCompleted || issueGoal,
        cleanGoal,
        shortKind,
        fullLabel,
        statusTag,
        statusTone
    };
};

// 미확정 검토 후보 한 건을 통합 타임라인 항목으로 변환
export const reviewEntry = (scene: ReviewSceneView, order: number): TimelineEntry => ({
    key: `review:${scene.id}`,
    source: "review",
    scene,
    startMs: scene.startMs,
    endMs: scene.endMs,
    order,
    bucket: STOP_REVIEW_KINDS.has(scene.kind) ? "STOP" : "INCIDENT",
    incident: INCIDENT_REVIEW_KINDS.has(scene.kind),
    cleanGoal: false,
    shortKind: sceneShortLabel(scene),
    fullLabel: scene.title,
    statusTag: "검토 후보",
    statusTone: "review"
});

// 통합 타임라인의 시작 시각 오름차순과 사건 우선 정렬 비교
export const timelineOrder = (first: TimelineEntry, second: TimelineEntry): number => {
    if (first.startMs !== second.startMs) {
        return first.startMs - second.startMs;
    }
    if (first.incident !== second.incident) {
        return first.incident ? -1 : 1;
    }
    if (first.source !== second.source) {
        return first.source === "review" ? -1 : 1;
    }
    return first.endMs - second.endMs || first.order - second.order;
};

// 완료 후보와 미확정 검토 후보를 시간순 단일 타임라인으로 구성
export const timelineList = (
    candidates: readonly CandidateView[],
    scenes: readonly ReviewSceneView[],
    goalCues: ReviewAssistView["goalCues"],
    hideCleanGoals: boolean
): readonly TimelineEntry[] => {
    const candidateEntries = candidates
        .map((item, idx) => candidateEntry(item, idx, goalCues))
        .filter((item) => !(hideCleanGoals && item.cleanGoal));
    const entries: TimelineEntry[] = [
        ...candidateEntries,
        ...scenes.map((item, idx) => reviewEntry(item, candidates.length + idx))
    ];
    return entries.sort(timelineOrder);
};

// 반칙·경합·휘슬 등 실제 문제 사건 존재 여부 확인
export const hasProblemIncidents = (entries: readonly TimelineEntry[]): boolean =>
    entries.some((item) => item.incident);

// 문제 장면 존재 여부에 따라 기본 활성 분류 결정
export const defaultCategory = (entries: readonly TimelineEntry[]): TimelineCategory =>
    entries.some((item) => !item.cleanGoal) ? "PROBLEM" : "GOAL";

// 활성 분류에 해당하는 타임라인 항목 목록 필터링
export const categoryEntries = (
    entries: readonly TimelineEntry[],
    category: TimelineCategory
): readonly TimelineEntry[] => {
    if (category === "PROBLEM") {
        // 반칙·충돌·휘슬 사건이 존재할 때만 단순 정상 득점을 기본 목록에서 분리
        if (!hasProblemIncidents(entries)) {
            return entries;
        }
        const problems = entries.filter((item) => !item.cleanGoal);
        return problems.length > 0 ? problems : entries;
    }
    return entries.filter((item) => item.bucket === category);
};

// 문제 장면과 참고용 득점 범위를 구분하는 상단 분류 필터 칩 목록 생성
export const categoryPills = (entries: readonly TimelineEntry[]): readonly CategoryPill[] => {
    const separateGoals = hasProblemIncidents(entries);
    const problemCount = separateGoals
        ? entries.filter((item) => !item.cleanGoal).length
        : entries.length;
    const incidentCount = entries.filter(
        (item) => (!separateGoals || !item.cleanGoal) && item.bucket === "INCIDENT"
    ).length;
    const stopCount = entries.filter(
        (item) => (!separateGoals || !item.cleanGoal) && item.bucket === "STOP"
    ).length;
    const goalCount = entries.filter((item) => item.cleanGoal).length;
    if (problemCount === 0) {
        return [];
    }
    const splitProblems = incidentCount > 0 && stopCount > 0;
    if (!splitProblems && (!separateGoals || goalCount === 0)) {
        return [];
    }
    const pills: CategoryPill[] = [{ id: "PROBLEM", label: "문제 장면", count: problemCount }];
    if (splitProblems) {
        pills.push({ id: "INCIDENT", label: "반칙·경합", count: incidentCount });
        pills.push({ id: "STOP", label: "휘슬·중단", count: stopCount });
    }
    if (goalCount > 0) {
        pills.push({
            id: "GOAL",
            label: separateGoals ? "득점 참고" : "득점·VAR",
            count: goalCount,
            secondary: separateGoals
        });
    }
    return pills;
};

// 사건 우선 규칙으로 최초 선택할 타임라인 항목 키 계산
export const initialKey = (entries: readonly TimelineEntry[], analysis: AnalysisView): string | null => {
    if (entries.length === 0) {
        return null;
    }
    // 반칙·충돌·휘슬 검토 후보 또는 완료 반칙 평가가 있으면 시간순 첫 사건 선택
    const firstIncident = entries.find((entry) => entry.incident);
    if (firstIncident) {
        return firstIncident.key;
    }
    // 완료된 득점 관련 VAR 범위 평가 우선 선택
    const firstScope = entries.find(
        (entry) =>
            entry.source === "candidate" &&
            entry.candidate.varScopeEvaluation?.kind === "COMPETITION_VAR_SCOPE" &&
            entry.candidate.varScopeEvaluation.status === "COMPLETED"
    );
    if (firstScope) {
        return firstScope.key;
    }
    // 인식된 코너킥 장면 우선 선택
    const firstCorner = entries.find((entry) =>
        entry.source === "candidate"
            ? analysis.diagnostics
                ? entry.candidate.sceneEvent?.kind === "CORNER_KICK" &&
                  entry.candidate.sceneEvent.status === "OBSERVED"
                : entry.candidate.filter?.situation === "CORNER_KICK" &&
                  (entry.candidate.filter.status === "OBSERVED" ||
                      entry.candidate.filter.status === "APPLICABLE")
            : entry.scene.kind === "CORNER_PATTERN"
    );
    if (firstCorner) {
        return firstCorner.key;
    }
    // 기본 첫 장면 반환
    return entries[0]!.key;
};

// 좌측 타임라인 한 행의 시각 범위와 장면별 실측 차이 표기 생성
export const rowNote = (entry: TimelineEntry): string => {
    const span = `${time(entry.startMs)}~${time(entry.endMs)}`;
    // 점수 관찰이 있는 장면은 점수를 확인한 화면 시각을 우선 표기
    const score = entry.source === "review" ? entry.scene.scoreCue : entry.candidate.scoreCue;
    if (score) {
        return `${span} · 점수 확인 ${time(score.atMs)}`;
    }
    if (entry.source === "review") {
        const cues = entry.scene.cues;
        const area =
            cues?.penaltyArea === "INSIDE_BOX"
                ? "박스 안(PK)"
                : cues?.penaltyArea === "BOX_LINE"
                  ? "박스 경계"
                  : cues?.penaltyArea === "OUTSIDE_BOX"
                    ? "박스 밖"
                    : null;
        const wMs = typeof cues?.whistleMs === "number" ? cues.whistleMs : entry.scene.whistleMs;
        if (typeof wMs === "number") {
            return area ? `${span} · ${area} · 휘슬` : `${span} · 휘슬 ${time(wMs)}`;
        }
        if (area) {
            return `${span} · ${area}`;
        }
        if (cues?.actions && cues.actions.length > 0 && typeof cues.actionFrames === "number") {
            return `${span} · ${cues.actionFrames}프레임`;
        }
        if (cues?.nearGoal) {
            return `${span} · 득점 직전`;
        }
        if (cues?.ballNearby && typeof cues.ballDeflectDeg === "number" && cues.ballDeflectDeg >= 25) {
            return `${span} · 공 ${cues.ballDeflectDeg}°`;
        }
        if (typeof cues?.torsoTiltDeg === "number" && cues.torsoTiltDeg >= 30) {
            return `${span} · 기울임 ${cues.torsoTiltDeg}°`;
        }
        if (typeof cues?.frameCount === "number" && cues.frameCount > 0) {
            return `${span} · ${cues.frameCount}프레임`;
        }
    }
    return span;
};
