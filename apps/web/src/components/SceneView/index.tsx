"use client";

// 화면 구성에 필요한 기능과 공유 자료 형식 읽음
import * as React from "react";
import type { AnalysisView } from "@replay/application";
import type { ReviewAssistView, ReviewSceneView } from "@replay/shared-types";
import { AssistPanel } from "../AssistPanel";
import { RulePanel } from "../RulePanel";
import { clause } from "../RulePanel/model";
import { range, time } from "../SceneList/model";
import { audioAvailable, reviewStory, type SceneStory } from "./guide";
import {
    categoryEntries,
    categoryHeading,
    categoryPills,
    clipClock,
    defaultCategory,
    focusedScenes,
    initialKey,
    media,
    reviewMedia,
    rowNote,
    source,
    SPEED_OPTIONS,
    timelineList,
    type CategoryPill,
    type TimelineCategory,
    type TimelineEntry
} from "./timeline";
import "./style.css";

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
    onCategory,
    onSelect
}: Readonly<{
    entries: readonly TimelineEntry[];
    pills: readonly CategoryPill[];
    category: TimelineCategory;
    activeKey: string | null;
    onCategory: (next: TimelineCategory) => void;
    onSelect: (entryKey: string) => void;
}>) {
    const heading = categoryHeading(category);
    // 통합 타임라인 세로 목록 화면 반환
    return (
        <aside className="rail-panel timeline-rail-panel" aria-label="경기 장면 타임라인">
            {/* 상단 제목과 현재 표시 건수 안내 */}
            <header>
                <strong>{heading}</strong>
                <span>{entries.length}건 · 시간순</span>
            </header>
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
                                    <span>
                                        IFAB {edition.edition} ·{" "}
                                        {clause(item).replace(/^IFAB /, "")}
                                        {item.sourcePage ? ` (p.${item.sourcePage})` : ""}
                                    </span>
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
                {story.techDetail ? (
                    <p className="review-tech-detail">{story.techDetail}</p>
                ) : null}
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
    assist
}: Readonly<{
    analysis: AnalysisView;
    assist?: ReviewAssistView | undefined;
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
    // 수동 점프 직후 자동 메타데이터 시크가 덮어쓰지 않도록 보호
    const manualSeekRef = React.useRef(false);
    // 증거 미디어별 로딩 실패 상태와 재시도 버전 관리
    const [mediaFailed, setMediaFailed] = React.useState<Readonly<Record<string, boolean>>>({});
    const [mediaRetry, setMediaRetry] = React.useState<Readonly<Record<string, number>>>({});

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

    // 타임라인 항목 키 기준 장면 선택과 기본 속도 복원
    const entryPick = React.useCallback((entryKey: string) => {
        manualPick.current = true;
        manualSeekRef.current = false;
        setSpeed(1);
        setSelectedKey(entryKey);
    }, []);

    // 활성 필터 목록 순번 기준 이전·다음 장면 이동과 기본 속도 복원
    const stepMove = React.useCallback(
        (targetIndex: number) => {
            if (visible.length === 0) return;
            const bounded = Math.max(0, Math.min(targetIndex, visible.length - 1));
            const next = visible[bounded];
            if (next) {
                manualPick.current = true;
                manualSeekRef.current = false;
                setSpeed(1);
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

    // 키보드 장면 이동과 재생 단축키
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
            if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
                event.preventDefault();
                stepMove(stageIndex - 1);
                return;
            }
            if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                event.preventDefault();
                stepMove(stageIndex + 1);
                return;
            }
            const video = videoRef.current;
            if (!video) return;
            if (event.key === " ") {
                event.preventDefault();
                if (video.paused) {
                    const playback = typeof video.play === "function" ? video.play() : undefined;
                    if (playback && typeof playback.catch === "function") void playback.catch(() => {});
                } else if (typeof video.pause === "function") {
                    video.pause();
                }
                return;
            }
            if (event.key === "j" || event.key === "J") {
                event.preventDefault();
                const limit = Number.isFinite(video.duration) ? video.duration : Number.POSITIVE_INFINITY;
                video.currentTime = Math.max(0, Math.min(limit, video.currentTime - 2));
                return;
            }
            if (event.key === "l" || event.key === "L") {
                event.preventDefault();
                const limit = Number.isFinite(video.duration) ? video.duration : Number.POSITIVE_INFINITY;
                video.currentTime = Math.max(0, Math.min(limit, video.currentTime + 2));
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
    const stageKind = activeReviewStory ? activeReviewStory.shortKind : activeEntry.shortKind;
    const stageLabel = `${activeEntry.fullLabel} ${stageNum}`;
    const stageStartMs = activeEntry.startMs;
    const stageEndMs = activeEntry.endMs;
    const stageRange = range(stageStartMs, stageEndMs);
    const stageUnavailable = !reviewMode && Boolean(evidenceUnavailable);
    const stageSpanSec = Math.max(1, (stageEndMs - stageStartMs) / 1000);
    const clipId = stageClip?.evidenceId ?? null;
    const clipFailed = clipId ? Boolean(mediaFailed[clipId]) : false;
    const clipRetry = clipId ? (mediaRetry[clipId] ?? 0) : 0;
    const posterId = reviewMode ? (reviewFrame?.evidenceId ?? null) : (frame?.evidenceId ?? null);
    const posterFailed = posterId ? Boolean(mediaFailed[posterId]) : false;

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
    const whistleOffsetSec =
        typeof whistleMs === "number"
            ? Math.min(stageSpanSec, Math.max(0, (whistleMs - stageStartMs) / 1000))
            : null;
    const focusPct = Math.max(0, Math.min(100, (focusOffsetSec / stageSpanSec) * 100));
    const whistlePct =
        whistleOffsetSec !== null
            ? Math.max(0, Math.min(100, (whistleOffsetSec / stageSpanSec) * 100))
            : null;

    // 증거 미디어 로딩 실패와 재시도 처리
    const markMediaError = (evidenceId: string) => {
        setMediaFailed((prev) => ({ ...prev, [evidenceId]: true }));
    };

    const retryMedia = (evidenceId: string) => {
        setMediaFailed((prev) => ({ ...prev, [evidenceId]: false }));
        setMediaRetry((prev) => ({ ...prev, [evidenceId]: (prev[evidenceId] ?? 0) + 1 }));
    };

    // 안전하게 영상 재생 시작
    const playSafe = (video: HTMLVideoElement) => {
        const playback = typeof video.play === "function" ? video.play() : undefined;
        if (playback && typeof playback.catch === "function") {
            void playback.catch(() => {});
        }
    };

    // 클립 메타데이터 준비 시 수동 점프가 없는 경우에만 핵심 순간으로 이동
    const readySeek = (event: React.SyntheticEvent<HTMLVideoElement>) => {
        const video = event.currentTarget;
        video.playbackRate = speed;
        if (manualSeekRef.current) return;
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
        manualSeekRef.current = true;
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
        manualSeekRef.current = true;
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
                        onCategory={categoryPick}
                        onSelect={entryPick}
                    />
                    <p className="sidebar-hint">
                        24시간 임시 보관 · ←/→ 이동 · Space 재생
                    </p>
                </div>

                {/* 중앙 기본 컨트롤 영상 재생기와 동기화 마커 바 */}
                <div className="scene-center">
                    <div className="scene-stage">
                        <div className="scene-media">
                            {stageClip && !clipFailed ? (
                                <video
                                    key={`${stageClip.evidenceId}:${clipRetry}`}
                                    ref={videoRef}
                                    controls
                                    preload="metadata"
                                    poster={posterFailed ? undefined : stagePoster}
                                    onLoadedMetadata={readySeek}
                                    onError={() => markMediaError(stageClip.evidenceId)}
                                    src={
                                        clipRetry > 0
                                            ? `${source(analysis.analysisId, stageClip.evidenceId)}?r=${clipRetry}`
                                            : source(analysis.analysisId, stageClip.evidenceId)
                                    }
                                />
                            ) : stageClip && clipFailed ? (
                                <div className="media-error-box" role="alert">
                                    <strong>영상을 불러오지 못했습니다</strong>
                                    <p>
                                        보관 기한(24시간)이 지났거나 일시적인 연결 오류일 수 있습니다
                                    </p>
                                    <div className="media-error-actions">
                                        <button
                                            type="button"
                                            onClick={() => retryMedia(stageClip.evidenceId)}
                                        >
                                            영상 다시 불러오기
                                        </button>
                                        <a href="/analyze">새 영상 분석</a>
                                    </div>
                                </div>
                            ) : stagePoster && !posterFailed ? (
                                <img
                                    src={stagePoster}
                                    alt={`${stageLabel} 핵심 프레임`}
                                    onError={() => {
                                        if (posterId) markMediaError(posterId);
                                    }}
                                />
                            ) : (
                                <p>
                                    {stageUnavailable || posterFailed
                                        ? "영상 근거 제공 불가"
                                        : "영상 준비 중"}
                                </p>
                            )}
                        </div>
                        {stageClip && !clipFailed ? (
                            <>
                                {/* 원본 시각과 클립 상대 시각을 잇는 동기화 마커 바 */}
                                <div className="clip-sync-strip" aria-hidden="true">
                                    <span>0:00 ({time(stageStartMs)})</span>
                                    <div className="clip-sync-track">
                                        <input
                                            type="range"
                                            className="clip-sync-marker focus"
                                            min={0}
                                            max={100}
                                            step={0.1}
                                            value={focusPct}
                                            readOnly
                                            tabIndex={-1}
                                            aria-hidden="true"
                                        />
                                        {whistlePct !== null ? (
                                            <input
                                                type="range"
                                                className="clip-sync-marker whistle"
                                                min={0}
                                                max={100}
                                                step={0.1}
                                                value={whistlePct}
                                                readOnly
                                                tabIndex={-1}
                                                aria-hidden="true"
                                            />
                                        ) : null}
                                    </div>
                                    <span>
                                        {clipClock(stageSpanSec)} ({time(stageEndMs)})
                                    </span>
                                </div>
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
                                            <small className="marker-rel">
                                                ({clipClock(focusOffsetSec)})
                                            </small>
                                        </button>
                                        {typeof whistleMs === "number" && whistleOffsetSec !== null ? (
                                            <button
                                                type="button"
                                                className="marker-jump-btn whistle"
                                                aria-label={`휘슬 순간 (${time(whistleMs)})`}
                                                onClick={whistleJump}
                                            >
                                                <span className="dot" aria-hidden="true" />
                                                휘슬 {time(whistleMs)}
                                                <small className="marker-rel">
                                                    ({clipClock(whistleOffsetSec)})
                                                </small>
                                            </button>
                                        ) : null}
                                        <span className="step-group" role="group" aria-label="1초 이동">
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
                                        </span>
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
                            </>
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
                            {stageKind}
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
