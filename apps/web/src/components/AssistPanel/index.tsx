"use client";

// 화면 구성에 필요한 기능과 공유 자료 형식 읽음
import * as React from "react";
import type {
    ReviewAssistView,
    ReviewGuideTopicId,
    ReviewSceneKind,
    ReviewSceneView
} from "@replay/shared-types";
import {
    badge,
    citationCode,
    citationGroups,
    clauseTopic,
    fallbackItems,
    safeTopicMeta
} from "./guide";
import "./style.css";

// 검토 보조 패널의 입력 속성 정의
type AssistPanelProps = Readonly<{
    // 증거 클립과 프레임 주소 생성에 사용할 분석 식별자
    analysisId?: string;
    // 서버가 확정 판정 구역과 분리해 전달한 검토 보조 자료
    assist: ReviewAssistView;
    // 독립 규정 아카이브 페이지 여부
    standalone?: boolean;
    // 영상 우측 패널에 직접 통합된 컴팩트 배치 여부
    embedded?: boolean;
    // 결과 화면 폴백에서 단순 화면 변화 잡음을 제외할지 여부
    hideMotionNoise?: boolean;
}>;

// 검토 보조 구역의 탭 구분 정의
type Tab = "guides" | "scenes";

// 밀리초를 분초 표기로 변환
const timeText = (ms: number): string => {
    // 음수 시각을 0초로 보정
    const seconds = Math.max(0, Math.floor(ms / 1000));
    // 두 자리 분과 초 문자열 반환
    return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
};

// 증거 미디어 조회 주소 생성
const mediaUrl = (analysisId: string, evidenceId: string): string =>
    `/api/analyses/${analysisId}/evidence/${evidenceId}`;

// 검토 보조 장면에서 지정 종류의 첫 증거 선택
const sceneMedia = (scene: ReviewSceneView, kind: "FRAME" | "CLIP") =>
    scene.evidence.find((item) => item.kind === kind) ?? null;

// 검토 보조 장면 구분별 미확정 배지 표 정의
const SCENE_BADGES: Readonly<Record<ReviewSceneKind, string>> = {
    CORNER_PATTERN: "코너킥 관찰 · 미확정",
    DUEL_CONTACT: "근접 경합 · 미확정",
    WHISTLE_STOP: "휘슬 중단 · 미확정",
    HOLDING_REVIEW: "잡기 검토 후보 · 반칙 확정 아님",
    PUSHING_REVIEW: "밀기 검토 후보 · 반칙 확정 아님",
    TACKLE_REVIEW: "태클 검토 후보 · 반칙 확정 아님",
    HANDBALL_REVIEW: "핸드볼 검토 후보 · 반칙 확정 아님",
    GOAL_REVIEW: "점수 표시 관찰 · 득점 취소 확정 아님",
    MOTION_REVIEW: "화면 변화 구간 · 미확정"
};

// 검토 보조 장면 구분에 맞는 미확정 배지 문구 반환
const sceneBadge = (kind: string): string =>
    Object.hasOwn(SCENE_BADGES, kind)
        ? SCENE_BADGES[kind as ReviewSceneKind]
        : "화면 변화 구간 · 미확정";

// 확정 판정과 분리된 IFAB 규정 인용 가이드 패널 반환
export function AssistPanel({
    analysisId,
    assist,
    standalone = false,
    embedded = false,
    hideMotionNoise = false
}: AssistPanelProps) {
    // 결과 화면 폴백에서는 단순 화면 변화 잡음을 제외한 장면 목록 사용
    const visibleScenes = hideMotionNoise
        ? assist.reviewScenes.filter((item) => item.kind !== "MOTION_REVIEW")
        : assist.reviewScenes;
    // 재생 가능한 검토 보조 장면 존재 여부 확인
    const hasScenes = !embedded && Boolean(analysisId) && visibleScenes.length > 0;
    // 검토 보조 장면이 있을 때만 상단 탭 전환 바 노출
    const tabBarVisible = hasScenes;
    // 현재 활성 탭 상태 관리
    const [tab, setTab] = React.useState<Tab>("guides");
    // 선택된 규정 가이드 주제 상태 관리
    const [topicId, setTopicId] = React.useState<ReviewGuideTopicId>(
        assist.ruleGuides[0]?.id ?? "FOUL_JUDGMENT"
    );
    // 선택된 검토 보조 장면 순번 상태 관리
    const [sceneIndex, setSceneIndex] = React.useState(0);

    // 현재 선택된 규정 체크 주제 조회
    const activeGuide =
        assist.ruleGuides.find((item) => item.id === topicId) ?? assist.ruleGuides[0] ?? null;
    // 현재 선택된 검토 보조 장면 조회
    const activeScene = visibleScenes[sceneIndex] ?? visibleScenes[0] ?? null;
    // 체크 항목 인용 목록 준비
    const guideItems = activeGuide
        ? activeGuide.items && activeGuide.items.length > 0
            ? activeGuide.items
            : fallbackItems(activeGuide.checkpoints)
        : [];
    // 특정 규정 질문 탭으로 바로 이동
    const guideView = (target: ReviewGuideTopicId) => {
        setTopicId(target);
        setTab("guides");
    };

    // 주제 선택 탭 방향키 이동 처리
    const onTopicKeyDown = (
        event: React.KeyboardEvent<HTMLButtonElement>,
        currentId: ReviewGuideTopicId
    ) => {
        const idx = assist.ruleGuides.findIndex((item) => item.id === currentId);
        if (idx < 0) return;
        let nextIndex: number | null = null;
        if (event.key === "ArrowRight" || event.key === "ArrowDown") {
            nextIndex = (idx + 1) % assist.ruleGuides.length;
        } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
            nextIndex = (idx - 1 + assist.ruleGuides.length) % assist.ruleGuides.length;
        } else if (event.key === "Home") {
            nextIndex = 0;
        } else if (event.key === "End") {
            nextIndex = assist.ruleGuides.length - 1;
        }
        if (nextIndex === null) return;
        const target = assist.ruleGuides[nextIndex];
        if (!target) return;
        event.preventDefault();
        setTopicId(target.id);
        document.getElementById(`assist-topic-${target.id}`)?.focus();
    };

    // 현재 선택된 검토 보조 장면의 클립과 프레임 조회
    const activeClip = activeScene ? sceneMedia(activeScene, "CLIP") : null;
    const activeFrame = activeScene ? sceneMedia(activeScene, "FRAME") : null;
    // 검토 보조 장면이 단건인지 여부 확인
    const singleScene = visibleScenes.length === 1;

    // 확정 결론 구역과 분리된 IFAB 규정 가이드 반환
    return (
        <section
            id="review-assist"
            className={embedded ? "assist-panel embedded" : "assist-panel"}
            aria-label="규정 가이드"
        >
            {standalone ? (
                // 독립 규정 아카이브에서는 병기 안내만 상단에 배치
                <div className="assist-edition-bar">
                    <p className="assist-edition-note">{assist.editionNotice}</p>
                </div>
            ) : !embedded ? (
                // 결과 화면 단독 표시일 때 제목과 요약 설명 헤더 표시
                <header className="assist-header">
                    <div>
                        <h2>IFAB 규정 체크 기준</h2>
                        <p className="assist-lede">
                            궁금한 상황을 고르면 IFAB 공식 규정 조항과 핵심 판단 기준을 함께
                            확인할 수 있습니다
                        </p>
                    </div>
                </header>
            ) : null}

            {tabBarVisible ? (
                // 검토 보조 장면이 함께 있을 때만 상단 전환 탭 표시
                (() => {
                    const tabs: Tab[] = ["guides", "scenes"];
                    const onTabKey = (event: React.KeyboardEvent<HTMLButtonElement>, current: Tab) => {
                        const idx = tabs.indexOf(current);
                        if (idx < 0) return;
                        let target: Tab | null = null;
                        if (event.key === "ArrowRight") target = tabs[(idx + 1) % tabs.length] ?? null;
                        if (event.key === "ArrowLeft")
                            target = tabs[(idx - 1 + tabs.length) % tabs.length] ?? null;
                        if (event.key === "Home") target = tabs[0] ?? null;
                        if (event.key === "End") target = tabs[tabs.length - 1] ?? null;
                        if (!target) return;
                        event.preventDefault();
                        setTab(target);
                        document.getElementById(`assist-tab-${target}`)?.focus();
                    };
                    return (
                        <div className="assist-tabs" role="tablist" aria-label="검토 보조 메뉴">
                            <button
                                id="assist-tab-guides"
                                type="button"
                                role="tab"
                                aria-selected={tab === "guides"}
                                aria-controls="assist-panel-guides"
                                tabIndex={tab === "guides" ? 0 : -1}
                                className={tab === "guides" ? "active" : undefined}
                                onClick={() => setTab("guides")}
                                onKeyDown={(event) => onTabKey(event, "guides")}
                            >
                                규정 체크 기준
                            </button>
                            <button
                                id="assist-tab-scenes"
                                type="button"
                                role="tab"
                                aria-selected={tab === "scenes"}
                                aria-controls="assist-panel-scenes"
                                tabIndex={tab === "scenes" ? 0 : -1}
                                className={tab === "scenes" ? "active" : undefined}
                                onClick={() => setTab("scenes")}
                                onKeyDown={(event) => onTabKey(event, "scenes")}
                            >
                                검토해볼 영상 장면 ({visibleScenes.length}건)
                            </button>
                        </div>
                    );
                })()
            ) : null}

            {/* 규정 체크 기준과 IFAB 조항 인용 본문 표시 */}
            {tab === "guides" && !activeGuide ? (
                <div className="assist-body">
                    <p className="assist-empty">표시할 규정 기준이 없습니다</p>
                </div>
            ) : tab === "guides" && activeGuide ? (
                <div
                    id="assist-panel-guides"
                    className="assist-body"
                    role={tabBarVisible ? "tabpanel" : undefined}
                    aria-label={tabBarVisible ? "규정 체크 기준" : undefined}
                >
                    {/* 네 가지 핵심 질문 선택 탭 목록 표시 */}
                    <div
                        className="assist-topic-grid"
                        role="tablist"
                        aria-label="규정 질문 선택"
                    >
                        {assist.ruleGuides.map((guide) => {
                            const meta = safeTopicMeta(guide.id);
                            const selected = guide.id === activeGuide.id;
                            return (
                                <button
                                    key={guide.id}
                                    id={`assist-topic-${guide.id}`}
                                    type="button"
                                    role="tab"
                                    aria-selected={selected}
                                    aria-controls="assist-guide-panel"
                                    tabIndex={selected ? 0 : -1}
                                    className={selected ? "topic-card active" : "topic-card"}
                                    onClick={() => setTopicId(guide.id)}
                                    onKeyDown={(event) => onTopicKeyDown(event, guide.id)}
                                >
                                    <strong>{meta.label}</strong>
                                    {!embedded ? <span>{meta.hint}</span> : null}
                                </button>
                            );
                        })}
                    </div>

                    {/* 선택 질문 요약과 항목별 IFAB 공식 원문 및 요약 표시 */}
                    <article
                        id="assist-guide-panel"
                        className="guide-card"
                        role="tabpanel"
                        aria-labelledby={`assist-topic-${activeGuide.id}`}
                    >
                        {standalone ? (
                            <h2>{activeGuide.question}</h2>
                        ) : (
                            <h3>{activeGuide.question}</h3>
                        )}
                        <p className="guide-summary">{activeGuide.summary}</p>
                        {activeGuide.editionDifference ? (
                            <div className="guide-diff">
                                <strong>2025-26 · 2026-27 차이</strong>
                                <p>{activeGuide.editionDifference}</p>
                            </div>
                        ) : null}
                        <ul className="guide-checkpoints">
                            {guideItems.map((item) => {
                                const tag = badge(item.condition, item.criterion);
                                const groups = citationGroups(item.citations);
                                return (
                                    <li key={`${item.condition}:${item.criterion}`}>
                                        <div className="checkpoint-head">
                                            <span className={`checkpoint-tag tone-${tag.tone}`}>
                                                {tag.label}
                                            </span>
                                            <strong className="checkpoint-result">
                                                {item.criterion}
                                            </strong>
                                        </div>
                                        <p className="checkpoint-when">{item.condition}</p>
                                        {groups.length > 0 ? (
                                            <div className="checkpoint-citations">
                                                {groups.map((group) => (
                                                    <div
                                                        key={group.id}
                                                        className="checkpoint-cite-group"
                                                    >
                                                        <div className="checkpoint-cite-refs">
                                                            {group.topic ? (
                                                                <span className="checkpoint-cite-topic">
                                                                    {group.topic}
                                                                </span>
                                                            ) : null}
                                                            {group.refs.map((ref) => (
                                                                <span
                                                                    key={ref.key}
                                                                    className="checkpoint-cite-chip"
                                                                >
                                                                    {ref.label}
                                                                </span>
                                                            ))}
                                                        </div>
                                                        {!embedded ? (
                                                            group.kind === "verbatim" ? (
                                                                group.translation ? (
                                                                    <>
                                                                        <p className="checkpoint-quote-ko">
                                                                            {group.translation}
                                                                        </p>
                                                                        <blockquote
                                                                            className="checkpoint-quote is-original"
                                                                            lang={
                                                                                group.isEnglish
                                                                                    ? "en"
                                                                                    : undefined
                                                                            }
                                                                        >
                                                                            {group.quote}
                                                                        </blockquote>
                                                                    </>
                                                                ) : (
                                                                    <blockquote
                                                                        className="checkpoint-quote"
                                                                        lang={
                                                                            group.isEnglish
                                                                                ? "en"
                                                                                : undefined
                                                                        }
                                                                    >
                                                                        {group.quote}
                                                                    </blockquote>
                                                                )
                                                            ) : (
                                                                <p className="checkpoint-summary">
                                                                    {group.summaryText}
                                                                </p>
                                                            )
                                                        ) : null}
                                                    </div>
                                                ))}
                                            </div>
                                        ) : null}
                                    </li>
                                );
                            })}
                        </ul>
                    </article>

                    {/* 두 판본 전체 인용 조항 색인을 상시 노출 */}
                    <div className="guide-editions-wrap">
                        {!standalone ? (
                            <p className="assist-edition-note">{assist.editionNotice}</p>
                        ) : null}
                        <div className="guide-editions">
                            {activeGuide.editions.map((edition) => (
                                <section
                                    key={edition.versionId}
                                    className="guide-edition-box"
                                    aria-label={`IFAB ${edition.edition} 기준 조항`}
                                >
                                    <div className="edition-head">
                                        {standalone ? (
                                            <h3>IFAB {edition.edition}</h3>
                                        ) : (
                                            <h4>IFAB {edition.edition}</h4>
                                        )}
                                        <span>인용 조항 {edition.citations.length}건</span>
                                    </div>
                                    <ul className="edition-clause-list">
                                        {edition.citations.map((item) => {
                                            const label =
                                                clauseTopic(item.ruleId) ?? citationCode(item);
                                            const code = citationCode(item);
                                            return (
                                                <li key={item.ruleId}>
                                                    <span className="edition-clause-chip">
                                                        <span className="edition-clause-name">
                                                            {label}
                                                        </span>
                                                        <small className="edition-clause-topic">
                                                            {code}
                                                        </small>
                                                    </span>
                                                </li>
                                            );
                                        })}
                                    </ul>
                                </section>
                            ))}
                        </div>
                    </div>
                </div>
            ) : null}

            {/* 검토 보조 영상 장면 탭 내용 표시 */}
            {tab === "scenes" && hasScenes && analysisId && activeScene ? (
                <div
                    id="assist-panel-scenes"
                    className="assist-body"
                    role="tabpanel"
                    aria-label="검토해볼 영상 장면"
                >
                    <div className="assist-scene-grid">
                        {/* 선택한 검토 보조 장면 재생기 표시 */}
                        <div className="assist-scene-player">
                            <div className="assist-media-box">
                                {activeClip ? (
                                    <video
                                        key={activeClip.evidenceId}
                                        controls
                                        preload="metadata"
                                        poster={
                                            activeFrame
                                                ? mediaUrl(analysisId, activeFrame.evidenceId)
                                                : undefined
                                        }
                                        src={mediaUrl(analysisId, activeClip.evidenceId)}
                                    />
                                ) : activeFrame ? (
                                    <img
                                        src={mediaUrl(analysisId, activeFrame.evidenceId)}
                                        alt={`${activeScene.title} 대표 프레임`}
                                    />
                                ) : (
                                    <p>영상 근거가 준비되지 않았습니다</p>
                                )}
                            </div>
                        </div>

                        {/* 단건일 때는 우측 안내 카드 표시 다건일 때는 목록과 안내 표시 */}
                        <div className="assist-scene-side">
                            <div className="assist-scene-meta">
                                <span className="assist-badge">
                                    {sceneBadge(activeScene.kind)}
                                </span>
                                <h3>
                                    {activeScene.title} ({timeText(activeScene.startMs)} ~{" "}
                                    {timeText(activeScene.endMs)})
                                </h3>
                                <p>{activeScene.summary}</p>
                                <div className="assist-scene-actions">
                                    {activeScene.recommendedTopics.map((id) => {
                                        const meta = safeTopicMeta(id);
                                        return (
                                            <button
                                                key={id}
                                                type="button"
                                                onClick={() => guideView(id)}
                                            >
                                                {meta.button} 보기 →
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {!singleScene ? (
                                <ol className="assist-scene-list" aria-label="검토 보조 장면 목록">
                                    {visibleScenes.map((scene, idx) => {
                                        const thumb = sceneMedia(scene, "FRAME");
                                        const clip = sceneMedia(scene, "CLIP");
                                        return (
                                            <li key={scene.id}>
                                                <button
                                                    type="button"
                                                    aria-current={
                                                        idx === sceneIndex ? "true" : undefined
                                                    }
                                                    onClick={() => setSceneIndex(idx)}
                                                >
                                                    <span className="assist-thumb">
                                                        {thumb ? (
                                                            <img
                                                                src={mediaUrl(
                                                                    analysisId,
                                                                    thumb.evidenceId
                                                                )}
                                                                alt=""
                                                                loading="lazy"
                                                                decoding="async"
                                                            />
                                                        ) : (
                                                            <span>구간</span>
                                                        )}
                                                    </span>
                                                    <span className="assist-scene-copy">
                                                        <strong>
                                                            {scene.title}{" "}
                                                            {String(idx + 1).padStart(2, "0")}
                                                        </strong>
                                                        <small>
                                                            {timeText(scene.startMs)} ~{" "}
                                                            {timeText(scene.endMs)} ·{" "}
                                                            {clip ? "클립 재생" : "프레임"}
                                                        </small>
                                                    </span>
                                                </button>
                                            </li>
                                        );
                                    })}
                                </ol>
                            ) : null}
                        </div>
                    </div>
                </div>
            ) : null}
        </section>
    );
}
