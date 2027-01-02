"use client";

// 화면 구성에 필요한 기능과 공유 자료 형식 읽음
import * as React from "react";
import Link from "next/link";
import type {
    ReviewAssistView,
    ReviewGuideTopicId,
    RuleGuideCheckpoint,
    RuleGuideTopic
} from "@replay/shared-types";
import { Footer } from "../../components/Footer";
import { Header } from "../../components/Header";
import {
    GLOSSARY_TERMS,
    QUICK_FILTERS,
    badge,
    checkpointAnchorId,
    citationCode,
    citationGroups,
    clauseBaseKey,
    clauseTopic,
    fallbackItems,
    foulSections,
    safeTopicMeta,
    topicFromParam
} from "../../components/AssistPanel/guide";
import { compactClauseTags, provenanceText, searchableText } from "./model";
import "./style.css";

// 검색 결과 한 건의 자료 형식 정의
type SearchMatch = Readonly<{
    topicId: ReviewGuideTopicId;
    topicLabel: string;
    index: number;
    anchorId: string;
    item: RuleGuideCheckpoint;
}>;

// 독립 IFAB 규정 아카이브 전용 레퍼런스 화면 구성
export function ArchiveView({ assist }: Readonly<{ assist: ReviewAssistView }>) {
    const guides = assist.ruleGuides;
    const defaultTopicId: ReviewGuideTopicId = guides[0]?.id ?? "FOUL_JUDGMENT";
    // 현재 선택된 규정 주제 상태 관리
    const [topicId, setTopicId] = React.useState<ReviewGuideTopicId>(defaultTopicId);
    // 주제 전체 검색어 상태 관리
    const [query, setQuery] = React.useState("");
    // 개별 체크포인트 원문 펼침 상태 집합 관리
    const [openIds, setOpenIds] = React.useState<ReadonlySet<string>>(() => new Set());
    // 조항 이동이나 앵커 진입으로 강조할 체크포인트 식별자 관리
    const [highlightId, setHighlightId] = React.useState<string | null>(null);
    // 링크 복사 알림 문구 관리
    const [copyNotice, setCopyNotice] = React.useState("");
    // 복사 알림 타이머 참조 보관
    const noticeTimerRef = React.useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);

    // 현재 선택된 주제와 항목 목록 조회
    const activeGuide: RuleGuideTopic | null =
        guides.find((item) => item.id === topicId) ?? guides[0] ?? null;
    const activeItems = React.useMemo(
        () =>
            activeGuide
                ? activeGuide.items && activeGuide.items.length > 0
                    ? activeGuide.items
                    : fallbackItems(activeGuide.checkpoints)
                : [],
        [activeGuide]
    );
    const activeMeta = activeGuide ? safeTopicMeta(activeGuide.id) : null;

    // 짧은 복사 완료 알림 표시
    const announceCopy = React.useCallback((message: string) => {
        setCopyNotice(message);
        if (noticeTimerRef.current !== null) globalThis.clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = globalThis.setTimeout(() => {
            setCopyNotice("");
            noticeTimerRef.current = null;
        }, 2400);
    }, []);

    // 지정 체크포인트로 펼침과 강조 및 스크롤 이동 처리
    const focusCheckpoint = React.useCallback((anchorId: string) => {
        setOpenIds((prev) => {
            const next = new Set(prev);
            next.add(anchorId);
            return next;
        });
        setHighlightId(anchorId);
        globalThis.requestAnimationFrame(() => {
            const target = document.getElementById(anchorId);
            target?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
    }, []);

    // URL 쿼리와 해시에서 현재 주제와 앵커 상태 복원
    React.useEffect(() => {
        const applyLocation = () => {
            const params = new URLSearchParams(globalThis.location.search);
            const resolved = topicFromParam(params.get("topic"), guides);
            if (resolved) setTopicId(resolved);
            const hash = globalThis.location.hash.replace(/^#/, "");
            if (hash.startsWith("cp-")) {
                setOpenIds((prev) => {
                    const next = new Set(prev);
                    next.add(hash);
                    return next;
                });
                setHighlightId(hash);
            }
        };
        applyLocation();
        globalThis.addEventListener("popstate", applyLocation);
        return () => {
            globalThis.removeEventListener("popstate", applyLocation);
            if (noticeTimerRef.current !== null) globalThis.clearTimeout(noticeTimerRef.current);
        };
    }, [guides]);

    // 주제 전환과 URL 히스토리 동기화 처리
    const selectTopic = React.useCallback(
        (nextId: ReviewGuideTopicId, anchorId?: string) => {
            setTopicId(nextId);
            setHighlightId(anchorId ?? null);
            const meta = safeTopicMeta(nextId);
            const url = new URL(globalThis.location.href);
            url.searchParams.set("topic", meta.slug);
            url.hash = anchorId ? `#${anchorId}` : "";
            globalThis.history.pushState(null, "", `${url.pathname}${url.search}${url.hash}`);
            if (anchorId) {
                focusCheckpoint(anchorId);
            }
        },
        [focusCheckpoint]
    );

    // 주제 또는 체크포인트 공유 링크 복사 처리
    const copyLink = React.useCallback(
        async (targetTopicId: ReviewGuideTopicId, anchorId?: string) => {
            const meta = safeTopicMeta(targetTopicId);
            const url = new URL(globalThis.location.href);
            url.searchParams.set("topic", meta.slug);
            url.hash = anchorId ? `#${anchorId}` : "";
            const text = url.toString();
            try {
                if (globalThis.navigator?.clipboard?.writeText) {
                    await globalThis.navigator.clipboard.writeText(text);
                    announceCopy("링크가 복사되었습니다");
                    return;
                }
            } catch {
                // 클립보드 권한 차단 시 안내 문구로 폴백
            }
            announceCopy("주소창의 링크를 직접 복사해 주세요");
        },
        [announceCopy]
    );

    // 주제 탭 방향키 이동 처리
    const onTopicKeyDown = (
        event: React.KeyboardEvent<HTMLButtonElement>,
        currentId: ReviewGuideTopicId
    ) => {
        const idx = guides.findIndex((item) => item.id === currentId);
        if (idx < 0) return;
        let nextIndex: number | null = null;
        if (event.key === "ArrowDown" || event.key === "ArrowRight") {
            nextIndex = (idx + 1) % guides.length;
        } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
            nextIndex = (idx - 1 + guides.length) % guides.length;
        } else if (event.key === "Home") {
            nextIndex = 0;
        } else if (event.key === "End") {
            nextIndex = guides.length - 1;
        }
        if (nextIndex === null) return;
        const target = guides[nextIndex];
        if (!target) return;
        event.preventDefault();
        selectTopic(target.id);
        document.getElementById(`archive-tab-${target.id}`)?.focus();
    };

    // 현재 주제의 전체 원문 펼침 여부 계산
    const allAnchorIds = React.useMemo(
        () =>
            activeGuide
                ? activeItems.map((_, index) => checkpointAnchorId(activeGuide.id, index))
                : [],
        [activeGuide, activeItems]
    );
    const allExpanded =
        allAnchorIds.length > 0 && allAnchorIds.every((id) => openIds.has(id));

    // 현재 주제의 전체 원문 일괄 펼치기 또는 접기 처리
    const toggleAllDetails = () => {
        setOpenIds((prev) => {
            const next = new Set(prev);
            if (allExpanded) {
                for (const id of allAnchorIds) next.delete(id);
            } else {
                for (const id of allAnchorIds) next.add(id);
            }
            return next;
        });
    };

    // 개별 체크포인트 펼침 상태 토글
    const setDetailOpen = (anchorId: string, open: boolean) => {
        setOpenIds((prev) => {
            const next = new Set(prev);
            if (open) {
                next.add(anchorId);
            } else {
                next.delete(anchorId);
            }
            return next;
        });
    };

    // 4개 주제 전체 대상 검색 결과 계산
    const trimmedQuery = query.trim();
    const searchMatches = React.useMemo((): readonly SearchMatch[] => {
        if (!trimmedQuery) return [];
        const needle = trimmedQuery.toLowerCase();
        const results: SearchMatch[] = [];
        for (const guide of guides) {
            const items =
                guide.items && guide.items.length > 0
                    ? guide.items
                    : fallbackItems(guide.checkpoints);
            const topicLabel = safeTopicMeta(guide.id).label;
            for (const [index, item] of items.entries()) {
                if (!searchableText(item).includes(needle)) continue;
                results.push({
                    topicId: guide.id,
                    topicLabel,
                    index,
                    anchorId: checkpointAnchorId(guide.id, index),
                    item
                });
            }
        }
        return results;
    }, [guides, trimmedQuery]);

    // 하단 판본 색인 조항을 인용한 첫 체크포인트로 이동
    const jumpToClause = (baseKey: string) => {
        if (!activeGuide) return;
        const foundIndex = activeItems.findIndex((item) =>
            item.citations.some((citation) => clauseBaseKey(citation.ruleId) === baseKey)
        );
        if (foundIndex < 0) return;
        const anchorId = checkpointAnchorId(activeGuide.id, foundIndex);
        focusCheckpoint(anchorId);
    };

    // 개별 체크포인트 행 렌더링
    const renderCheckpoint = (
        guideId: ReviewGuideTopicId,
        item: RuleGuideCheckpoint,
        index: number,
        headingLevel: "h3" | "h4",
        stepNumber?: number
    ) => {
        const anchorId = checkpointAnchorId(guideId, index);
        const tag = badge(item.condition, item.criterion);
        const groups = citationGroups(item.citations);
        const clauseTags = compactClauseTags(groups);
        const isOpen = openIds.has(anchorId);
        const isHighlighted = highlightId === anchorId;
        const HeadingTag = headingLevel;
        return (
            <li
                key={anchorId}
                id={anchorId}
                className={isHighlighted ? "archive-cp is-highlighted" : "archive-cp"}
            >
                {/* 경기 상황을 제목으로 우선 배치하고 링크 복사 버튼 연결 */}
                <div className="archive-cp-top">
                    <div className="archive-cp-title-wrap">
                        {stepNumber !== undefined ? (
                            <span className="archive-cp-num" aria-hidden="true">
                                {String(stepNumber).padStart(2, "0")}
                            </span>
                        ) : null}
                        <HeadingTag className="archive-cp-condition">{item.condition}</HeadingTag>
                    </div>
                    <button
                        type="button"
                        className="archive-cp-link-btn"
                        aria-label={`${item.condition} 링크 복사`}
                        onClick={() => void copyLink(guideId, anchorId)}
                    >
                        <svg
                            width="14"
                            height="14"
                            viewBox="0 0 16 16"
                            fill="none"
                            aria-hidden="true"
                        >
                            <path
                                d="M6.5 9.5L9.5 6.5M7 5L8.2 3.8a2.4 2.4 0 0 1 3.4 3.4L10.4 8.4M9 11l-1.2 1.2a2.4 2.4 0 0 1-3.4-3.4L5.6 7.6"
                                stroke="currentColor"
                                strokeWidth="1.5"
                                strokeLinecap="round"
                            />
                        </svg>
                        <span>링크</span>
                    </button>
                </div>

                {/* 핵심 판정 배지와 결론 문구 표시 */}
                <div className="archive-cp-verdict">
                    <span className={`checkpoint-tag tone-${tag.tone}`}>{tag.label}</span>
                    <strong className="archive-cp-criterion">{item.criterion}</strong>
                </div>

                {/* 클릭되지 않는 중립 조항 요약 태그 표시 */}
                {clauseTags.length > 0 ? (
                    <ul className="archive-cp-tags" aria-label="연결 조항 요약">
                        {clauseTags.map((label) => (
                            <li key={label}>
                                <span>{label}</span>
                            </li>
                        ))}
                    </ul>
                ) : null}

                {/* 필요 시 펼쳐 보는 공식 원문 및 조항 요약 상세 영역 */}
                {groups.length > 0 ? (
                    <details
                        className="archive-clause-details"
                        open={isOpen}
                        onToggle={(event) => {
                            setDetailOpen(anchorId, event.currentTarget.open);
                        }}
                    >
                        <summary>
                            <svg
                                className="archive-chevron"
                                width="14"
                                height="14"
                                viewBox="0 0 16 16"
                                fill="none"
                                aria-hidden="true"
                            >
                                <path
                                    d="M4 6l4 4 4-4"
                                    stroke="currentColor"
                                    strokeWidth="1.75"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                />
                            </svg>
                            <span>
                                근거 조항 보기 ({groups.length}건 · {provenanceText(groups)})
                            </span>
                        </summary>
                        <div className="archive-cite-list">
                            {groups.map((group) => (
                                <div key={group.id} className="archive-cite-group">
                                    <div className="archive-cite-head">
                                        {group.topic ? (
                                            <span className="archive-cite-topic">{group.topic}</span>
                                        ) : null}
                                        <span
                                            className={
                                                group.kind === "verbatim"
                                                    ? "archive-provenance is-verbatim"
                                                    : "archive-provenance is-summary"
                                            }
                                        >
                                            {group.kind === "verbatim" ? "공식 원문" : "조항 요약"}
                                        </span>
                                        {group.refs.map((ref) => (
                                            <span key={ref.key} className="archive-cite-ref">
                                                {ref.label}
                                            </span>
                                        ))}
                                    </div>
                                    {group.editionDiffNote ? (
                                        <p className="archive-cite-diff">{group.editionDiffNote}</p>
                                    ) : null}
                                    {group.kind === "verbatim" ? (
                                        <>
                                            {group.translation ? (
                                                <p className="archive-cite-ko">
                                                    {group.translation}
                                                </p>
                                            ) : null}
                                            <div className="archive-cite-en-box">
                                                <span className="archive-cite-en-label">
                                                    원문 (EN)
                                                </span>
                                                <blockquote
                                                    className="archive-cite-en"
                                                    lang={group.isEnglish ? "en" : undefined}
                                                >
                                                    {group.quote}
                                                </blockquote>
                                            </div>
                                        </>
                                    ) : (
                                        <p className="archive-cite-summary">{group.summaryText}</p>
                                    )}
                                </div>
                            ))}
                        </div>
                    </details>
                ) : null}
            </li>
        );
    };

    // 독립 규정 아카이브 전체 화면 반환
    return (
        <div className="archive-page" id="top">
            {/* 키보드 사용자용 본문 바로가기 링크 표시 */}
            <a className="archive-skip" href="#archive-main">
                본문으로 건너뛰기
            </a>

            {/* 상단 이동 헤더 표시 */}
            <Header mode="archive" />

            {/* 아카이브 본문 표시 */}
            <main id="archive-main" className="archive-main">
                {/* 페이지 제목과 병기 배경 안내 및 핵심 분석 시작 버튼 표시 */}
                <header className="archive-header">
                    <div className="archive-header-copy">
                        <h1>IFAB 규정 아카이브</h1>
                        <p className="archive-subtitle">
                            IFAB 2025-26 · 2026-27 경기규칙의 공식 원문과 조항 요약을 경기 상황별로
                            정리했습니다
                        </p>
                        <p className="archive-meta-note">
                            <strong>{assist.editionNotice}</strong>
                            <span>
                                K리그 일정이 두 IFAB 판본에 걸쳐 있어 함께 표기하며 현재 반칙 · 재개
                                · VAR · 코너킥 4대 주제를 다룹니다
                            </span>
                        </p>
                    </div>
                    <Link className="archive-primary-cta" href="/analyze">
                        영상 분석하기
                    </Link>
                </header>

                {/* 4개 주제 전체 검색 입력창과 빠른 상황 필터 표시 */}
                <section className="archive-search-section" aria-label="규정 검색">
                    <div className="archive-search-row">
                        <label className="archive-sr-only" htmlFor="archive-search">
                            상황이나 조항 검색
                        </label>
                        <span className="archive-search-icon" aria-hidden="true">
                            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                                <circle
                                    cx="7"
                                    cy="7"
                                    r="4.75"
                                    stroke="currentColor"
                                    strokeWidth="1.6"
                                />
                                <path
                                    d="M10.8 10.8L14 14"
                                    stroke="currentColor"
                                    strokeWidth="1.6"
                                    strokeLinecap="round"
                                />
                            </svg>
                        </span>
                        <input
                            id="archive-search"
                            type="search"
                            className="archive-search-input"
                            value={query}
                            onChange={(event) => setQuery(event.target.value)}
                            placeholder="예: 핸드볼, 잡기, 어드밴티지, 두 번째 경고, 오프사이드"
                        />
                        {trimmedQuery ? (
                            <button
                                type="button"
                                className="archive-search-clear"
                                onClick={() => setQuery("")}
                            >
                                검색 지우기
                            </button>
                        ) : null}
                    </div>
                    <div className="archive-quick-filters" aria-label="자주 찾는 상황 필터">
                        {QUICK_FILTERS.map((term) => {
                            const selected = trimmedQuery === term;
                            return (
                                <button
                                    key={term}
                                    type="button"
                                    aria-pressed={selected}
                                    className={
                                        selected ? "archive-filter-chip active" : "archive-filter-chip"
                                    }
                                    onClick={() => setQuery(selected ? "" : term)}
                                >
                                    {term}
                                </button>
                            );
                        })}
                    </div>
                </section>

                {/* 링크 복사 결과 스크린리더 알림 영역 표시 */}
                <p className="archive-sr-only" aria-live="polite">
                    {copyNotice}
                </p>

                {trimmedQuery ? (
                    // 전체 4대 주제 통합 검색 결과 표시
                    <section className="archive-search-results" aria-label="검색 결과">
                        <div className="archive-results-head">
                            <h2>검색 결과</h2>
                            <p role="status">
                                &ldquo;{trimmedQuery}&rdquo; 일치 항목 {searchMatches.length}건
                            </p>
                        </div>
                        {searchMatches.length === 0 ? (
                            <div className="archive-empty">
                                <p>검색 조건과 일치하는 규정 항목이 없습니다</p>
                                <button
                                    type="button"
                                    className="archive-utility-btn"
                                    onClick={() => setQuery("")}
                                >
                                    검색 초기화
                                </button>
                            </div>
                        ) : (
                            <ul className="archive-match-list">
                                {searchMatches.map((match) => {
                                    const tag = badge(match.item.condition, match.item.criterion);
                                    return (
                                        <li key={`${match.topicId}:${match.anchorId}`} className="archive-match-item">
                                            <div className="archive-match-meta">
                                                <span className="archive-match-topic">
                                                    {match.topicLabel}
                                                </span>
                                                <span className={`checkpoint-tag tone-${tag.tone}`}>
                                                    {tag.label}
                                                </span>
                                            </div>
                                            <h3>{match.item.condition}</h3>
                                            <p>{match.item.criterion}</p>
                                            <button
                                                type="button"
                                                className="archive-utility-btn"
                                                onClick={() => {
                                                    setQuery("");
                                                    selectTopic(match.topicId, match.anchorId);
                                                }}
                                            >
                                                해당 주제에서 보기
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </section>
                ) : guides.length === 0 || !activeGuide || !activeMeta ? (
                    // 규정 데이터가 비어 있을 때 안내 표시
                    <div className="archive-empty">
                        <p>표시할 규정 기준이 아직 준비되지 않았습니다</p>
                    </div>
                ) : (
                    // 데스크톱 2열 레퍼런스 레이아웃 및 모바일 고정 탐색 구성
                    <div className="archive-layout">
                        <aside className="archive-rail">
                            <div
                                className="archive-topic-list"
                                role="tablist"
                                aria-label="규정 질문 선택"
                            >
                                {guides.map((guide) => {
                                    const meta = safeTopicMeta(guide.id);
                                    const selected = guide.id === activeGuide.id;
                                    return (
                                        <button
                                            key={guide.id}
                                            id={`archive-tab-${guide.id}`}
                                            type="button"
                                            role="tab"
                                            aria-selected={selected}
                                            aria-controls="archive-topic-panel"
                                            tabIndex={selected ? 0 : -1}
                                            className={
                                                selected ? "archive-topic-btn active" : "archive-topic-btn"
                                            }
                                            onClick={() => selectTopic(guide.id)}
                                            onKeyDown={(event) => onTopicKeyDown(event, guide.id)}
                                        >
                                            <span className="archive-topic-btn-head">
                                                <strong>{meta.label}</strong>
                                                {meta.hasEditionChange ? (
                                                    <span className="archive-change-pill">
                                                        2026-27 변경
                                                    </span>
                                                ) : null}
                                            </span>
                                            <span className="archive-topic-btn-tags">
                                                {meta.tags.map((item) => (
                                                    <span key={item}>{item}</span>
                                                ))}
                                            </span>
                                        </button>
                                    );
                                })}
                            </div>

                            {/* 데스크톱용 현재 주제 항목 빠른 이동 목차 표시 */}
                            <nav className="archive-toc" aria-label="현재 주제 목차">
                                <span className="archive-toc-title">항목 바로가기</span>
                                <ol>
                                    {activeItems.map((item, index) => {
                                        const anchorId = checkpointAnchorId(activeGuide.id, index);
                                        return (
                                            <li key={anchorId}>
                                                <button
                                                    type="button"
                                                    onClick={() => focusCheckpoint(anchorId)}
                                                >
                                                    {item.condition}
                                                </button>
                                            </li>
                                        );
                                    })}
                                </ol>
                            </nav>

                            {/* 핵심 규정 용어 접힘 풀이 표시 */}
                            <details className="archive-glossary">
                                <summary>
                                    <span>주요 용어 풀이</span>
                                    <svg
                                        className="archive-chevron"
                                        width="14"
                                        height="14"
                                        viewBox="0 0 16 16"
                                        fill="none"
                                        aria-hidden="true"
                                    >
                                        <path
                                            d="M4 6l4 4 4-4"
                                            stroke="currentColor"
                                            strokeWidth="1.75"
                                            strokeLinecap="round"
                                            strokeLinejoin="round"
                                        />
                                    </svg>
                                </summary>
                                <dl>
                                    {GLOSSARY_TERMS.map((entry) => (
                                        <div key={entry.term}>
                                            <dt>{entry.term}</dt>
                                            <dd>{entry.meaning}</dd>
                                        </div>
                                    ))}
                                </dl>
                            </details>
                        </aside>

                        {/* 우측 집중 읽기 영역 표시 */}
                        <section
                            id="archive-topic-panel"
                            className="archive-content"
                            role="tabpanel"
                            aria-labelledby={`archive-tab-${activeGuide.id}`}
                        >
                            <div className="archive-topic-head">
                                <div>
                                    <h2>{activeGuide.question}</h2>
                                    <p className="archive-topic-summary">{activeGuide.summary}</p>
                                </div>
                                <div className="archive-topic-actions">
                                    <button
                                        type="button"
                                        className="archive-utility-btn"
                                        onClick={toggleAllDetails}
                                    >
                                        {allExpanded ? "전체 원문 접기" : "전체 원문 펼치기"}
                                    </button>
                                    <button
                                        type="button"
                                        className="archive-utility-btn"
                                        onClick={() => void copyLink(activeGuide.id)}
                                    >
                                        주제 링크 복사
                                    </button>
                                </div>
                            </div>

                            {/* 두 판본 핵심 개정 차이를 체크포인트 상단에 평탄 배너로 배치 */}
                            {activeGuide.editionDifference ? (
                                <div className="archive-diff-banner">
                                    <strong>2025-26 · 2026-27 차이</strong>
                                    <p>{activeGuide.editionDifference}</p>
                                </div>
                            ) : null}

                            {/* 반칙 여부는 3개 소그룹으로 나누고 나머지 주제는 간결 목록으로 출력 */}
                            {activeGuide.id === "FOUL_JUDGMENT" ? (
                                <div className="archive-subgroups">
                                    {foulSections(activeItems).map((group) => (
                                        <div key={group.id} className="archive-subgroup">
                                            <div className="archive-subgroup-head">
                                                <h3>{group.title}</h3>
                                                <p>{group.description}</p>
                                            </div>
                                            {group.ordered ? (
                                                <ol className="archive-cp-list">
                                                    {group.entries.map(({ item, index }, pos) =>
                                                        renderCheckpoint(
                                                            activeGuide.id,
                                                            item,
                                                            index,
                                                            "h4",
                                                            pos + 1
                                                        )
                                                    )}
                                                </ol>
                                            ) : (
                                                <ul className="archive-cp-list">
                                                    {group.entries.map(({ item, index }) =>
                                                        renderCheckpoint(
                                                            activeGuide.id,
                                                            item,
                                                            index,
                                                            "h4"
                                                        )
                                                    )}
                                                </ul>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <ul className="archive-cp-list">
                                    {activeItems.map((item, index) =>
                                        renderCheckpoint(activeGuide.id, item, index, "h3")
                                    )}
                                </ul>
                            )}

                            {/* 클릭 시 해당 조항 체크포인트로 이동하는 하단 판본 색인 표시 */}
                            <div className="archive-editions">
                                {activeGuide.editions.map((edition) => (
                                    <section
                                        key={edition.versionId}
                                        className="archive-edition-col"
                                        aria-label={`IFAB ${edition.edition} 기준 조항`}
                                    >
                                        <div className="archive-edition-head">
                                            <h3>IFAB {edition.edition}</h3>
                                            <span>인용 조항 {edition.citations.length}건</span>
                                        </div>
                                        <ul className="archive-edition-list">
                                            {edition.citations.map((item) => {
                                                const label =
                                                    clauseTopic(item.ruleId) ?? citationCode(item);
                                                const code = citationCode(item);
                                                const baseKey = clauseBaseKey(item.ruleId);
                                                return (
                                                    <li key={item.ruleId}>
                                                        <button
                                                            type="button"
                                                            className="archive-edition-btn"
                                                            onClick={() => jumpToClause(baseKey)}
                                                        >
                                                            <span className="archive-edition-name">
                                                                {label}
                                                            </span>
                                                            <span className="archive-edition-code">
                                                                {code}
                                                            </span>
                                                        </button>
                                                    </li>
                                                );
                                            })}
                                        </ul>
                                    </section>
                                ))}
                            </div>

                            {/* 모바일 긴 스크롤 복귀 버튼 표시 */}
                            <div className="archive-back-top-wrap">
                                <a className="archive-utility-btn" href="#top">
                                    맨 위로 이동
                                </a>
                            </div>
                        </section>
                    </div>
                )}

                {/* 아카이브 열람 후 영상 분석으로 이어지는 하단 전환 띠 표시 */}
                <section className="archive-handoff" aria-label="영상 분석 바로가기">
                    <div>
                        <h2>논란 장면을 영상으로 확인해볼까요?</h2>
                        <p>
                            하이라이트 영상을 올리면 주요 경합·휘슬 장면과 관련 규정 기준을 함께
                            정리합니다
                        </p>
                    </div>
                    <Link className="archive-primary-cta" href="/analyze">
                        영상 분석하기
                    </Link>
                </section>
            </main>

            {/* 아카이브 전용 참고 자료 고지 푸터 표시 */}
            <Footer disclaimer="공개 IFAB 경기규칙 인용 참고 자료이며 공식 판정이 아닙니다" />
        </div>
    );
}
