"use client";

// 화면 구성에 필요한 기능과 공유 자료 형식 읽음
import * as React from "react";
import type { AnalysisView, CandidateView } from "@replay/application";
import type {
    ReviewAssistView,
    ReviewSceneKind,
    ReviewSceneView
} from "@replay/shared-types";
import { AssistPanel } from "../AssistPanel";
import { RulePanel } from "../RulePanel";
import { clause } from "../RulePanel/model";
import { range, time } from "../SceneList/model";
import {
    audioAvailable,
    goalState,
    reviewStory,
    sceneShortLabel,
    SCORE_NAMES,
    type SceneStory
} from "./guide";

// 통합 타임라인 상단 분류 필터 구분 정의
type TimelineCategory = "PROBLEM" | "INCIDENT" | "STOP" | "GOAL";

// 장면별 타임라인 분류 버킷 구분 정의
type SceneBucket = Exclude<TimelineCategory, "PROBLEM">;

// 상단 분류 필터 칩 한 건의 자료 구조 정의
type CategoryPill = Readonly<{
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
type TimelineEntry =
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
const SPEED_OPTIONS = [
    { rate: 1, label: "1x" },
    { rate: 0.5, label: "0.5x" },
    { rate: 0.25, label: "0.25x" }
] as const;

// 사건 우선 초기 선택에 포함하는 반칙·경합·휘슬 검토 후보 구분 집합 정의
const INCIDENT_REVIEW_KINDS: ReadonlySet<ReviewSceneKind> = new Set([
    "HOLDING_REVIEW",
    "PUSHING_REVIEW",
    "TACKLE_REVIEW",
    "HANDBALL_REVIEW",
    "GOAL_REVIEW",
    "DUEL_CONTACT",
    "WHISTLE_STOP"
]);

// 휘슬·중단 분류 필터에 속하는 검토 후보 구분 집합 정의
const STOP_REVIEW_KINDS: ReadonlySet<ReviewSceneKind> = new Set([
    "WHISTLE_STOP",
    "CORNER_PATTERN"
]);

// 장면 증거 선택
const media = (candidate: CandidateView, kind: "FRAME" | "CLIP") =>
    candidate.evidence?.find(
        (item) =>
            item.kind === kind &&
            (kind !== "CLIP" ||
                !candidate.automaticJudgment ||
                candidate.automaticJudgment.evidenceIds.includes(item.evidenceId))
    ) ?? null;

// 검토 후보 증거 선택
const reviewMedia = (scene: ReviewSceneView, kind: "FRAME" | "CLIP") =>
    scene.evidence.find((item) => item.kind === kind) ?? null;

// 증거 주소 생성
const source = (analysisId: string, evidenceId: string) =>
    `/api/analyses/${analysisId}/evidence/${evidenceId}`;

// 단순 화면 변화를 제외하고 실제 반칙·경합·휘슬·코너 후보만 선별
const focusedScenes = (scenes: readonly ReviewSceneView[]): readonly ReviewSceneView[] =>
    scenes.filter((item) => item.kind !== "MOTION_REVIEW");

// 공개 후보 한 건을 통합 타임라인 항목으로 변환
const candidateEntry = (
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
const reviewEntry = (scene: ReviewSceneView, order: number): TimelineEntry => ({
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
const timelineOrder = (first: TimelineEntry, second: TimelineEntry): number => {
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
const timelineList = (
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
const hasProblemIncidents = (entries: readonly TimelineEntry[]): boolean =>
    entries.some((item) => item.incident);

// 문제 장면 존재 여부에 따라 기본 활성 분류 결정
const defaultCategory = (entries: readonly TimelineEntry[]): TimelineCategory =>
    entries.some((item) => !item.cleanGoal) ? "PROBLEM" : "GOAL";

// 활성 분류에 해당하는 타임라인 항목 목록 필터링
const categoryEntries = (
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
const categoryPills = (entries: readonly TimelineEntry[]): readonly CategoryPill[] => {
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
const initialKey = (entries: readonly TimelineEntry[], analysis: AnalysisView): string | null => {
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
const rowNote = (entry: TimelineEntry): string => {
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

// 통합 타임라인 한 행 표시
const TimelineRow = React.memo(function TimelineRow({
    entry,
    index,
    active,
    onSelect
}: Readonly<{
    entry: TimelineEntry;
    index: number;
    active: boolean;
    onSelect: (entryKey: string) => void;
}>) {
    const row = React.useRef<HTMLLIElement>(null);
    const num = String(index + 1).padStart(2, "0");
    // 선택된 행이 가려지지 않도록 목록 영역 안으로 이동
    React.useEffect(() => {
        if (active && typeof row.current?.scrollIntoView === "function") {
            row.current.scrollIntoView({ block: "nearest" });
        }
    }, [active]);
    // 타임라인 한 행 반환
    return (
        <li ref={row}>
            <button
                type="button"
                aria-current={active ? "true" : undefined}
                aria-label={`${entry.fullLabel} ${num} ${time(entry.startMs)}부터 ${time(entry.endMs)} ${entry.statusTag}`}
                onClick={() => onSelect(entry.key)}
            >
                {/* 시간순 순번 표기 */}
                <span className="rail-num">{num}</span>
                {/* 짧은 유형 이름과 상태 표기 및 시각 범위 표시 */}
                <span className="rail-copy">
                    <span className="rail-row-head">
                        <strong>{entry.shortKind}</strong>
                        <em className={`rail-status ${entry.statusTone}`}>{entry.statusTag}</em>
                    </span>
                    <small>{rowNote(entry)}</small>
                </span>
            </button>
        </li>
    );
});

// 좌측 통합 시간순 경기 장면 타임라인 표시
function TimelineRail({
    entries,
    pills,
    category,
    activeKey,
    enrichingNote,
    onCategory,
    onSelect
}: Readonly<{
    entries: readonly TimelineEntry[];
    pills: readonly CategoryPill[];
    category: TimelineCategory;
    activeKey: string | null;
    enrichingNote: boolean;
    onCategory: (next: TimelineCategory) => void;
    onSelect: (entryKey: string) => void;
}>) {
    const heading = category === "GOAL" ? "득점 참고 (VAR)" : "문제·경합 장면";
    // 통합 타임라인 세로 목록 화면 반환
    return (
        <aside className="rail-panel timeline-rail-panel" aria-label="경기 장면 타임라인">
            {/* 상단 제목과 현재 표시 건수 안내 */}
            <header>
                <strong>{heading}</strong>
                <span>{entries.length}건 · 시간순</span>
            </header>
            {enrichingNote ? (
                <p className="timeline-enrich-note">
                    그라운드 충돌·반칙 분석이 끝나면 문제 장면으로 자동 전환됩니다
                </p>
            ) : null}
            {pills.length > 0 ? (
                // 문제 장면 필터와 참고용 득점 필터 칩 표시
                <div className="timeline-filters" role="group" aria-label="장면 분류 필터">
                    {pills.map((pill) => (
                        <button
                            key={pill.id}
                            type="button"
                            aria-pressed={category === pill.id}
                            className={[
                                "timeline-pill",
                                pill.secondary ? "secondary" : "",
                                category === pill.id ? "active" : ""
                            ]
                                .filter(Boolean)
                                .join(" ")}
                            onClick={() => onCategory(pill.id)}
                        >
                            <span>{pill.label}</span>
                            <em>{pill.count}</em>
                        </button>
                    ))}
                </div>
            ) : null}
            {/* 시간순 정렬된 통합 장면 목록 표시 */}
            <ol className="scene-rail timeline-rail">
                {entries.map((entry, idx) => (
                    <TimelineRow
                        key={entry.key}
                        entry={entry}
                        index={idx}
                        active={entry.key === activeKey}
                        onSelect={onSelect}
                    />
                ))}
            </ol>
        </aside>
    );
}

// 공식 IFAB 2025-26과 2026-27 근거 조항 목록 표시
function IfabCitations({
    assist,
    story,
    recommended
}: Readonly<{
    assist?: ReviewAssistView | undefined;
    story: SceneStory;
    recommended: readonly string[];
}>) {
    // 이 장면과 직접 관련된 공식 IFAB 근거 조항 묶음 수집
    const matchedGuides = (assist?.ruleGuides ?? []).filter((item) =>
        (recommended.length > 0 ? recommended : story.topics).includes(item.id)
    );
    if (matchedGuides.length === 0) return null;
    // 공식 조항 목록 반환
    return (
        <div className="review-raw-body">
            {assist?.editionNotice ? (
                <p className="review-edition-note">{assist.editionNotice}</p>
            ) : null}
            {matchedGuides.map((topic) => (
                <div key={topic.id} className="review-topic-block">
                    <strong>{topic.question}</strong>
                    {topic.editionDifference ? (
                        <p className="review-diff-note">{topic.editionDifference}</p>
                    ) : null}
                    <ul className="review-clause-links">
                        {topic.editions.flatMap((edition) =>
                            edition.citations.slice(0, 3).map((item) => (
                                <li key={`${edition.versionId}:${item.ruleId}`}>
                                    {item.sourceUrl ? (
                                        <a
                                            href={item.sourceUrl}
                                            target="_blank"
                                            rel="noreferrer"
                                        >
                                            IFAB {edition.edition} ·{" "}
                                            {clause(item).replace(/^IFAB /, "")}
                                            {item.sourcePage ? ` (p.${item.sourcePage})` : ""} ↗
                                        </a>
                                    ) : (
                                        <span>
                                            IFAB {edition.edition} ·{" "}
                                            {clause(item).replace(/^IFAB /, "")}
                                        </span>
                                    )}
                                </li>
                            ))
                        )}
                    </ul>
                </div>
            ))}
        </div>
    );
}

// 우측 스튜디오 장면 설명과 IFAB 기준 카드 표시
function ReviewCard({
    scene,
    story,
    assist
}: Readonly<{
    scene: ReviewSceneView;
    story: SceneStory;
    assist?: ReviewAssistView | undefined;
}>) {
    // 우측 장면 설명 카드 반환
    return (
        <section className="review-card studio-inspector-card" aria-label="미확정 검토 후보">
            {/* 상단 상태 배지와 장면 고유 제목 및 관측 단서 표시 */}
            <header className="studio-card-top">
                <span className="review-kind-badge">{story.badge}</span>
                <h2>{story.headline}</h2>
                {story.chips.length > 0 ? (
                    <ul className="fact-chip-list" aria-label="이 장면 관측 단서">
                        {story.chips.map((chip) => (
                            <li key={chip.label}>
                                <span className={`scene-check-tag tone-${chip.tone}`}>
                                    {chip.label}
                                </span>
                            </li>
                        ))}
                    </ul>
                ) : null}
            </header>
            {/* 한 화면에 담기는 3단 핵심 요약 표시 */}
            <div className="studio-step-stack">
                <section className="studio-step-item" aria-label="왜 문제인지">
                    <div className="studio-step-head">
                        <span className="evidence-num">1</span>
                        <strong>왜 이 장면이 문제인가요</strong>
                    </div>
                    <p>{story.why}</p>
                </section>
                <section className="studio-step-item rule" aria-label="적용 IFAB 규정">
                    <div className="studio-step-head">
                        <span className="evidence-num">2</span>
                        <strong>IFAB 규정에 이런 내용이 있습니다</strong>
                        <span className="studio-rule-pill">{story.ruleTitle}</span>
                    </div>
                    <p>{story.ruleBody}</p>
                </section>
                <section className="studio-step-item" aria-label="이 장면의 판단 기준">
                    <div className="studio-step-head">
                        <span className="evidence-num">3</span>
                        <strong>그래서 이 장면은 이렇게 판단합니다</strong>
                    </div>
                    <ul className="studio-outcome-list">
                        {story.outcomes.map((item) => (
                            <li key={item.verdict} className={`studio-outcome-row tone-${item.tone}`}>
                                <span className="studio-outcome-tag">
                                    <span className="outcome-dot" aria-hidden="true" />
                                    {item.verdict}
                                </span>
                                <p>{item.when}</p>
                            </li>
                        ))}
                    </ul>
                </section>
            </div>
            {/* 자동 포착 후보의 판정 경계 안내 표시 */}
            <p className="studio-disclaimer">
                <strong>반칙 확정 아님</strong> · {story.boundary}
            </p>
            {/* 공식 IFAB 2025-26 · 2026-27 근거 조항 접이식 표시 */}
            <details className="review-raw-details">
                <summary>근거 IFAB 규정 조항 보기 (2025-26 · 2026-27)</summary>
                <IfabCitations
                    assist={assist}
                    story={story}
                    recommended={scene.recommendedTopics}
                />
            </details>
        </section>
    );
}

// 화면 요소 구성
export function SceneView({
    analysis,
    assist,
    enriching = false
}: Readonly<{
    analysis: AnalysisView;
    assist?: ReviewAssistView | undefined;
    enriching?: boolean;
}>) {
    // 단순 화면 변화 잡음을 제외한 검토 후보 목록 준비
    const reviewScenes = React.useMemo(
        () => focusedScenes(assist?.reviewScenes ?? []),
        [assist?.reviewScenes]
    );
    const reviewCount = reviewScenes.length;
    // 완료 평가 전용 결과 화면에서는 문제 없는 단순 정상 득점을 목록에서 제외
    const hideCleanGoals = analysis.resultPolicy === "COMPLETED_ONLY" && assist !== undefined;
    // 완료 후보와 미확정 검토 후보를 시간순 단일 타임라인으로 통합
    const timeline = React.useMemo(
        () => timelineList(analysis.candidates, reviewScenes, assist?.goalCues, hideCleanGoals),
        [analysis.candidates, assist?.goalCues, hideCleanGoals, reviewScenes]
    );
    // 다중 분류 존재 시 상단 분류 필터 칩 목록 계산
    const pills = React.useMemo(() => categoryPills(timeline), [timeline]);
    // 사용자가 직접 장면이나 필터를 조작했는지 기록
    const manualPick = React.useRef(false);
    // 좌측 타임라인 상단 분류 필터 상태 관리 (단순 득점 제외 문제 장면 기본 우선)
    const [category, setCategory] = React.useState<TimelineCategory>(() =>
        defaultCategory(timeline)
    );
    // 현재 선택된 타임라인 항목 키 관리
    const [selectedKey, setSelectedKey] = React.useState<string | null>(() =>
        initialKey(categoryEntries(timeline, defaultCategory(timeline)), analysis)
    );
    // 영상 재생 속도 상태 관리 (IFAB 기준 기본 정상 속도)
    const [speed, setSpeed] = React.useState<number>(1);
    // 재생기 직접 탐색과 속도 제어용 요소 참조
    const videoRef = React.useRef<HTMLVideoElement | null>(null);

    // 배경 정밀 분석 완료로 사건 후보가 새로 도착하면 미조작 시 문제 장면으로 자동 전환
    React.useEffect(() => {
        if (!manualPick.current) {
            const nextCat = defaultCategory(timeline);
            setCategory(nextCat);
            const next = initialKey(categoryEntries(timeline, nextCat), analysis);
            if (next !== null) {
                setSelectedKey(next);
            }
        }
    }, [analysis, timeline]);

    // 현재 필터가 비어 있으면 기본 분류로 안전 보정
    const baseCategory = defaultCategory(timeline);
    const activeCategory: TimelineCategory =
        category === baseCategory || pills.some((item) => item.id === category)
            ? category
            : baseCategory;
    // 활성 분류에 해당하는 타임라인 목록 계산
    const visible = React.useMemo(
        () => categoryEntries(timeline, activeCategory),
        [activeCategory, timeline]
    );
    // 현재 활성 목록에서 선택된 항목 위치 계산
    const matchedIndex =
        selectedKey !== null ? visible.findIndex((entry) => entry.key === selectedKey) : -1;
    const stageIndex = matchedIndex >= 0 ? matchedIndex : 0;
    const activeEntry = visible[stageIndex] ?? null;
    const stageTotal = visible.length;
    const stageLast = Math.max(0, stageTotal - 1);

    // 타임라인 항목 키 기준 장면 선택
    const entryPick = React.useCallback((entryKey: string) => {
        manualPick.current = true;
        setSelectedKey(entryKey);
    }, []);

    // 활성 필터 목록 순번 기준 이전·다음 장면 이동
    const stepMove = React.useCallback(
        (targetIndex: number) => {
            if (visible.length === 0) return;
            const bounded = Math.max(0, Math.min(targetIndex, visible.length - 1));
            const next = visible[bounded];
            if (next) {
                manualPick.current = true;
                setSelectedKey(next.key);
            }
        },
        [visible]
    );

    // 상단 분류 필터 선택과 활성 항목 정합 유지
    const categoryPick = React.useCallback(
        (nextCategory: TimelineCategory) => {
            manualPick.current = true;
            setCategory(nextCategory);
            const nextList = categoryEntries(timeline, nextCategory);
            if (nextList.length > 0 && !nextList.some((entry) => entry.key === selectedKey)) {
                setSelectedKey(nextList[0]!.key);
            }
        },
        [selectedKey, timeline]
    );

    // 재생 속도 변경 시 활성 영상 요소에 즉시 적용
    const speedPick = React.useCallback((rate: number) => {
        setSpeed(rate);
        if (videoRef.current) {
            videoRef.current.playbackRate = rate;
        }
    }, []);

    // 키보드 장면 이동
    const key = React.useCallback(
        (event: React.KeyboardEvent<HTMLElement>) => {
            if (
                event.target instanceof HTMLInputElement ||
                event.target instanceof HTMLSelectElement ||
                event.target instanceof HTMLTextAreaElement ||
                event.target instanceof HTMLVideoElement ||
                event.target instanceof HTMLAudioElement ||
                (event.target instanceof Element &&
                    event.target.closest("video, audio, .playback-bar") !== null)
            ) {
                return;
            }
            if (event.key === "ArrowLeft") {
                event.preventDefault();
                stepMove(stageIndex - 1);
            }
            if (event.key === "ArrowRight") {
                event.preventDefault();
                stepMove(stageIndex + 1);
            }
        },
        [stageIndex, stepMove]
    );

    // 작업 상태와 단계 및 실패 코드로 영상 처리 실패 확인
    if (analysis.status === "FAILED" || analysis.stage === "FAILED" || analysis.failureCode) {
        return (
            <section className="scene-gallery empty">
                <h2>영상 처리를 완료하지 못했습니다</h2>
                <p>
                    처리 오류로 완료된 분석 결과를 제공할 수 없습니다. 파울이 없다는 판정은 아닙니다
                </p>
            </section>
        );
    }
    // 완료된 평가만 공개하는 정책에서 확정 장면과 검토 후보가 모두 없는지 확인
    if (analysis.resultPolicy === "COMPLETED_ONLY" && timeline.length === 0) {
        return (
            <section className="scene-gallery empty">
                <h2>
                    {hideCleanGoals && analysis.candidates.length > 0
                        ? "표시할 반칙·문제 장면이 없습니다"
                        : "완료된 분석 결과가 없습니다"}
                </h2>
                <p>
                    {hideCleanGoals && analysis.candidates.length > 0
                        ? "득점 장면을 제외하면 검증을 마쳐 표시할 수 있는 반칙·충돌·휘슬 장면이 없습니다. 파울이 없다는 판정은 아닙니다"
                        : "이번 영상에서 규정 평가를 완료한 장면이 없습니다. 파울이 없다는 판정은 아닙니다"}
                </p>
            </section>
        );
    }

    // 2단계 그라운드 충돌·반칙 분석이 끝나기 전에는 미완성 후보 대신 단일 진행 대기 화면 표시
    const waitingForIncidents = enriching && analysis.status === "CANDIDATES_READY";
    if (waitingForIncidents) {
        const pct = Math.max(0, Math.min(100, Math.round(analysis.progressPercent || 0)));
        const stageText =
            analysis.stage === "BUILDING_EVIDENCE"
                ? "최종 결과 클립 정리 중"
                : pct >= 30
                  ? "정밀 관절·피치·반칙 분석 중"
                  : pct >= 15
                    ? "그라운드 충돌 히트맵 탐색 중"
                    : "정밀 반칙 분석 준비 중";
        return (
            <section
                className="scene-gallery empty enriching-wait"
                aria-label="정밀 분석 진행 상태"
            >
                <span className="enriching-badge">
                    <span className="enriching-dot" aria-hidden="true" />
                    {stageText} · {pct}%
                </span>
                <h2>영상을 분석하고 있습니다</h2>
                <div
                    className="enriching-progress"
                    role="progressbar"
                    aria-valuenow={pct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                >
                    <span style={{ width: `${Math.max(6, pct)}%` }} />
                </div>
                <p>전체 정밀 분석이 끝나면 최종 결과 화면으로 자동 전환됩니다</p>
            </section>
        );
    }

    // 표시할 장면 없음 표시
    if (!activeEntry) {
        return (
            <section className="scene-gallery empty">
                <h2>
                    {analysis.diagnostics
                        ? "인식된 코너킥 장면이 없습니다"
                        : "탐지된 주요 장면이 없습니다"}
                </h2>
                {analysis.diagnostics ? (
                    <p>
                        현재 인식 범위는 코너킥 장면입니다. 다른 사건이나 파울이 없다는 뜻은
                        아닙니다
                    </p>
                ) : null}
            </section>
        );
    }

    // 선택 항목의 출처별 미디어와 표시 정보 구성
    const reviewMode = activeEntry.source === "review";
    const candidate = activeEntry.source === "candidate" ? activeEntry.candidate : null;
    const reviewScene = activeEntry.source === "review" ? activeEntry.scene : null;
    const frame = candidate ? media(candidate, "FRAME") : null;
    const clip = candidate ? media(candidate, "CLIP") : null;
    const frameSource = frame ? source(analysis.analysisId, frame.evidenceId) : undefined;
    const scope = candidate?.varScopeEvaluation;
    const completedGoalScope =
        scope?.kind === "COMPETITION_VAR_SCOPE" &&
        scope.status === "COMPLETED" &&
        scope.topic === "GOAL_RELATED";
    const evidenceUnavailable =
        Boolean(analysis.diagnostics) &&
        activeEntry.fullLabel === "코너킥 장면" &&
        (candidate?.filter?.reasonCodes.includes("EVIDENCE_UNAVAILABLE") ?? false);

    // 미확정 검토 후보 활성 시 재생할 증거와 설명 계산
    const reviewFrame = reviewScene ? reviewMedia(reviewScene, "FRAME") : null;
    const reviewClip = reviewScene ? reviewMedia(reviewScene, "CLIP") : null;
    const reviewPoster = reviewFrame
        ? source(analysis.analysisId, reviewFrame.evidenceId)
        : undefined;
    const activeReviewStory = reviewScene
        ? reviewStory(reviewScene, audioAvailable(analysis.limitations))
        : null;
    const goalCues = candidate ? assist?.goalCues?.[candidate.id] : undefined;

    // 현재 재생기 출처에 맞춘 미디어와 표시 문구 선택
    const stageClip = reviewMode ? reviewClip : clip;
    const stagePoster = reviewMode ? reviewPoster : frameSource;
    const stageNum = String(stageIndex + 1).padStart(2, "0");
    const stageLabel = `${activeEntry.fullLabel} ${stageNum}`;
    const stageStartMs = activeEntry.startMs;
    const stageEndMs = activeEntry.endMs;
    const stageRange = range(stageStartMs, stageEndMs);
    const stageUnavailable = !reviewMode && Boolean(evidenceUnavailable);

    // 현재 클립에서 먼저 보여줄 핵심 순간과 휘슬 시각 계산
    const focusMs = reviewScene
        ? (reviewScene.focusMs ?? reviewScene.startMs)
        : completedGoalScope && candidate?.broadcastCue
          ? typeof candidate.anchorMs === "number" &&
            candidate.anchorMs < candidate.broadcastCue.startMs - 1000
              ? candidate.anchorMs
              : Math.max(stageStartMs, candidate.broadcastCue.startMs - 8000)
          : (candidate?.anchorMs ?? stageStartMs);
    const whistleMs = reviewScene
        ? (reviewScene.cues?.whistleMs ?? reviewScene.whistleMs ?? null)
        : (goalCues?.whistleMs ?? null);
    const focusOffsetSec = reviewMode
        ? Math.max(0, (focusMs - stageStartMs - 1200) / 1000)
        : Math.max(0, (focusMs - stageStartMs) / 1000);

    // 안전하게 영상 재생 시작
    const playSafe = (video: HTMLVideoElement) => {
        const playback = typeof video.play === "function" ? video.play() : undefined;
        if (playback && typeof playback.catch === "function") {
            void playback.catch(() => {});
        }
    };

    // 클립 메타데이터 준비 시 핵심 순간으로 자동 이동하고 선택 재생 속도 유지
    const readySeek = (event: React.SyntheticEvent<HTMLVideoElement>) => {
        const video = event.currentTarget;
        video.playbackRate = speed;
        if (
            focusOffsetSec > 0.3 &&
            Number.isFinite(video.duration) &&
            video.duration > focusOffsetSec + 0.5
        ) {
            video.currentTime = focusOffsetSec;
        }
    };

    // 핵심 순간으로 바로 이동해 재생 시작
    const focusJump = () => {
        const video = videoRef.current;
        if (!video) return;
        const limit = Number.isFinite(video.duration)
            ? Math.max(0, video.duration - 0.2)
            : focusOffsetSec;
        video.currentTime = Math.min(focusOffsetSec, limit);
        video.playbackRate = speed;
        playSafe(video);
    };

    // 휘슬 포착 순간으로 이동해 재생 시작
    const whistleJump = () => {
        const video = videoRef.current;
        if (!video || typeof whistleMs !== "number") return;
        const rawSec = Math.max(0, (whistleMs - stageStartMs - 800) / 1000);
        const limit = Number.isFinite(video.duration) ? Math.max(0, video.duration - 0.15) : rawSec;
        video.currentTime = Math.min(rawSec, limit);
        video.playbackRate = speed;
        playSafe(video);
    };

    // 현재 재생 시각에서 지정 초만큼 앞뒤 이동
    const timeStep = (deltaSec: number) => {
        const video = videoRef.current;
        if (!video) return;
        const limit = Number.isFinite(video.duration) ? video.duration : Number.POSITIVE_INFINITY;
        video.currentTime = Math.max(0, Math.min(limit, video.currentTime + deltaSec));
    };

    // 현재 상태에 맞는 3단 스튜디오 화면 반환
    return (
        <section className="scene-gallery" aria-label="장면 캐러셀" tabIndex={0} onKeyDown={key}>
            {analysis.resultPolicy === "COMPLETED_ONLY" &&
            analysis.candidates.length === 0 &&
            reviewCount > 0 ? (
                // 완료 평가가 없는 비득점 영상에서도 판정 경계를 먼저 명시
                <p className="review-only-banner" role="status">
                    완료된 규정 평가는 없습니다 (파울 없음 판정 아님) · 아래 포착된 경합·문제 후보를
                    직접 확인하세요
                </p>
            ) : null}
            {/* 좌측 통합 타임라인과 중앙 재생기와 우측 분석 패널의 3단 배치 */}
            <div className="gallery-layout">
                {/* 좌측 통합 시간순 경기 장면 타임라인 */}
                <div className="scene-sidebar">
                    <TimelineRail
                        entries={visible}
                        pills={pills}
                        category={activeCategory}
                        activeKey={activeEntry.key}
                        enrichingNote={false}
                        onCategory={categoryPick}
                        onSelect={entryPick}
                    />
                </div>

                {/* 중앙 기본 컨트롤 영상 재생기와 한 줄 정밀 확인 바 */}
                <div className="scene-center">
                    <div className="scene-stage">
                        <div className="scene-media">
                            {stageClip ? (
                                <video
                                    key={stageClip.evidenceId}
                                    ref={videoRef}
                                    controls
                                    preload="metadata"
                                    poster={stagePoster}
                                    onLoadedMetadata={readySeek}
                                    src={source(analysis.analysisId, stageClip.evidenceId)}
                                />
                            ) : stagePoster ? (
                                <img src={stagePoster} alt={`${stageLabel} 핵심 프레임`} />
                            ) : (
                                <p>
                                    {stageUnavailable ? "영상 근거 제공 불가" : "영상 준비 중"}
                                </p>
                            )}
                        </div>
                        {stageClip ? (
                            <div className="playback-bar" aria-label="영상 정밀 확인 조작">
                                <div className="playback-jump">
                                    <button
                                        type="button"
                                        className="marker-jump-btn focus"
                                        aria-label={`핵심 순간 (${time(focusMs)})`}
                                        onClick={focusJump}
                                    >
                                        <span className="dot" aria-hidden="true" />
                                        핵심 {time(focusMs)}
                                    </button>
                                    {typeof whistleMs === "number" ? (
                                        <button
                                            type="button"
                                            className="marker-jump-btn whistle"
                                            aria-label={`휘슬 순간 (${time(whistleMs)})`}
                                            onClick={whistleJump}
                                        >
                                            <span className="dot" aria-hidden="true" />
                                            휘슬 {time(whistleMs)}
                                        </button>
                                    ) : null}
                                    <button
                                        type="button"
                                        className="step-btn"
                                        aria-label="1초 뒤로"
                                        onClick={() => timeStep(-1)}
                                    >
                                        -1초
                                    </button>
                                    <button
                                        type="button"
                                        className="step-btn"
                                        aria-label="1초 앞으로"
                                        onClick={() => timeStep(1)}
                                    >
                                        +1초
                                    </button>
                                </div>
                                <div className="playback-right">
                                    <div
                                        className="playback-speeds"
                                        role="group"
                                        aria-label="재생 속도"
                                    >
                                        {SPEED_OPTIONS.map((option) => (
                                            <button
                                                key={option.rate}
                                                type="button"
                                                aria-pressed={speed === option.rate}
                                                className={
                                                    speed === option.rate ? "active" : undefined
                                                }
                                                onClick={() => speedPick(option.rate)}
                                            >
                                                {option.label}
                                            </button>
                                        ))}
                                    </div>
                                    <span className="player-counter">
                                        {stageNum} / {String(stageTotal).padStart(2, "0")}
                                    </span>
                                </div>
                            </div>
                        ) : (
                            <div className="player-frame-bar">
                                <span className="player-counter">
                                    {stageNum} / {String(stageTotal).padStart(2, "0")}
                                </span>
                            </div>
                        )}
                    </div>

                    {/* 재생기 바로 아래 선택 장면 이름과 구간 표시 줄 */}
                    <div className="stage-meta-strip">
                        <span
                            className={
                                activeEntry.statusTone === "review"
                                    ? "stage-kind-pill review"
                                    : "stage-kind-pill completed"
                            }
                        >
                            {activeReviewStory
                                ? activeReviewStory.shortKind
                                : activeEntry.shortKind}
                        </span>
                        <span className="scene-caption">
                            {stageLabel} · {stageRange}
                        </span>
                    </div>
                </div>

                {/* 우측 장면별 고유 설명과 하단 이전·다음 장면 이동 바 */}
                <div className="scene-inspector">
                    {reviewScene && activeReviewStory ? (
                        <ReviewCard
                            scene={reviewScene}
                            story={activeReviewStory}
                            assist={assist}
                        />
                    ) : candidate ? (
                        <RulePanel
                            analysis={analysis}
                            candidate={candidate}
                            scene={`${stageLabel} · ${time(candidate.startMs)} ~ ${time(candidate.endMs)}`}
                            cues={assist?.goalCues?.[candidate.id]}
                        />
                    ) : null}

                    {/* 우측 하단 이전·다음 장면 이동 버튼 바 표시 */}
                    <nav className="inspector-footer" aria-label="장면 이동">
                        <button
                            type="button"
                            className="nav-prev-btn"
                            aria-label="이전 장면"
                            disabled={stageIndex === 0}
                            onClick={() => stepMove(stageIndex - 1)}
                        >
                            ← 이전 장면
                        </button>
                        <button
                            type="button"
                            className="nav-next-btn"
                            aria-label="다음 장면"
                            disabled={stageIndex === stageLast}
                            onClick={() => stepMove(stageIndex + 1)}
                        >
                            다음 장면 →
                        </button>
                    </nav>

                    {assist ? (
                        <details className="other-guides-details">
                            <summary>다른 상황 IFAB 규정 찾아보기 (프리킥·PK · VAR · 코너킥)</summary>
                            <AssistPanel
                                analysisId={analysis.analysisId}
                                assist={assist}
                                embedded
                            />
                        </details>
                    ) : null}
                </div>
            </div>
        </section>
    );
}
