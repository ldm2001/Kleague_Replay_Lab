"use client";

// 화면 구성에 필요한 기능과 공유 자료 형식 읽음
import * as React from "react";
import type {
    OfficialPrecedent,
    PrecedentCategory,
    ReviewAssistView,
    ReviewGuideTopicId,
    ReviewSceneView
} from "@replay/shared-types";
import { clause } from "../RulePanel/model";

// 검토 보조 패널의 입력 속성 정의
type ReviewAssistPanelProps = Readonly<{
    // 증거 클립과 프레임 주소 생성에 사용할 분석 식별자
    analysisId?: string;
    // 서버가 확정 판정 구역과 분리해 전달한 검토 보조 자료
    assist: ReviewAssistView;
    // 독립 아카이브 페이지 여부
    standalone?: boolean;
}>;

// 검토 보조 구역의 탭 구분 정의
type Tab = "guides" | "scenes" | "precedents";

// 규정 질문별 짧은 탐색 라벨과 핵심 요약 정의
const TOPIC_META: Record<
    ReviewGuideTopicId,
    Readonly<{ label: string; button: string; hint: string }>
> = {
    FOUL_JUDGMENT: {
        label: "반칙 여부",
        button: "반칙 여부 기준",
        hint: "노파울 · 프리킥 · 경고 · 퇴장"
    },
    RESTART_DECISION: {
        label: "프리킥 · PK",
        button: "프리킥 · PK 기준",
        hint: "박스 안 PK · 밖 프리킥 · 진행"
    },
    VAR_INTERVENTION: {
        label: "VAR 개입",
        button: "VAR 개입 기준",
        hint: "VAR 보는 4가지 · 안 보는 경우"
    },
    CORNER_RESTART: {
        label: "코너킥",
        button: "코너킥 기준",
        hint: "오프사이드 예외 · 재개 위치"
    }
};

// 조항 식별자 끝 키별 짧은 한글 주제 보조 표기 정의
const CLAUSE_TOPICS: Readonly<Record<string, string>> = {
    "law-12-1-direct-free-kick": "직접 프리킥 반칙",
    "holding-definition": "잡기 반칙 정의",
    "law-12-1-holding": "잡기 반칙 성립",
    "law-12-1-discipline": "부주의 · 무모함 · 과도한 힘",
    "law-12-in-play": "인플레이 조건",
    "law-14-penalty": "페널티킥 적용",
    "law-12-continuing-holding": "계속 잡기 위치",
    "law-13-1-beneficiary": "프리킥 수혜 팀",
    "law-5-3-advantage": "어드밴티지 적용",
    "law-5-3-multiple-offences": "복수 위반 처리",
    "var-1-1-categories": "VAR 4대 검토 범주",
    "var-2-reviewable-decisions": "검토 가능 판정",
    "var-2-c-red-cards": "퇴장 판정 검토 범위",
    "var-2-e-corner-kick": "잘못 준 코너킥 검토",
    "var-1-3-clear-and-obvious": "명백한 오류 문턱",
    "var-1-10-restart-closes-window": "재개 전 검토 시한",
    "var-1-2-original-decision-required": "원심 우선 원칙",
    "var-3-replay-speed": "슬로모션 · 정상 속도 기준",
    "var-1-5-final-decision-ofr": "최종 판정 · OFR",
    "law-17-1-corner-procedure": "코너킥 절차",
    "law-11-3-direct-restart-offside": "코너킥 오프사이드 예외"
};

// 인용 식별자에서 판본 접두어를 뺀 끝 키로 짧은 한글 주제 보조 표기 조회
const clauseTopic = (ruleId: string): string | null => {
    // 구분자 뒤 끝 키에서 경기규칙 판본 접두어 제거
    const key = (ruleId.split(":").at(-1) ?? "").replace(/^ifab-\d{4}-\d{2}-/, "");
    // 사전이 직접 가진 키만 조회해 상속 속성 이름의 오인 방지
    const topic = Object.hasOwn(CLAUSE_TOPICS, key) ? CLAUSE_TOPICS[key] : undefined;
    // 주제 표기 반환하며 없으면 빈 값 반환
    return topic ?? null;
};

// 밀리초를 분초 표기로 변환
const formatTime = (ms: number): string => {
    // 음수 시각을 0초로 보정
    const seconds = Math.max(0, Math.floor(ms / 1000));
    // 두 자리 분과 초 문자열 반환
    return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
};

// 증거 미디어 조회 주소 생성
const mediaUrl = (analysisId: string, evidenceId: string): string =>
    `/api/analyses/${analysisId}/evidence/${evidenceId}`;

// 검토 보조 장면에서 지정 종류의 첫 증거 선택
const findMedia = (scene: ReviewSceneView, kind: "FRAME" | "CLIP") =>
    scene.evidence.find((item) => item.kind === kind) ?? null;

// 출처 주소에서 읽기 쉬운 매체 이름 추출
const sourceLabel = (url: string, index: number): string => {
    if (url.includes("assist.kleague.com")) return "K리그 어시스트";
    if (url.includes("xportsnews.com")) return "엑스포츠뉴스";
    if (url.includes("sportalkorea.com")) return "스포탈코리아";
    return `공식 출처 ${index + 1}`;
};

// 판례 유형별 필터 칩 라벨 정의
const categoryLabels: ReadonlyArray<Readonly<{ id: "ALL" | PrecedentCategory; label: string }>> = [
    { id: "ALL", label: "전체 판례" },
    { id: "ARM_FOUL", label: "팔 사용 반칙" },
    { id: "HANDBALL", label: "핸드볼" },
    { id: "PUSHING_GOAL_CANCEL", label: "득점 취소 · 푸싱" }
];

// 확정 판정과 분리된 규정 체크 기준과 검토 장면 및 공식 판례 패널
export function ReviewAssistPanel({
    analysisId,
    assist,
    standalone = false
}: ReviewAssistPanelProps) {
    // 재생 가능한 검토 보조 장면 존재 여부 확인
    const hasScenes = Boolean(analysisId) && assist.reviewScenes.length > 0;
    // 현재 영상 경기와 일치하는 공식 판례 건수 계산
    const matchedPrecedents = assist.matchedMatchKey
        ? assist.precedents.filter((item) => item.matchKey === assist.matchedMatchKey)
        : [];
    // 현재 활성 탭 상태 관리
    const [tab, setTab] = React.useState<Tab>(standalone ? "precedents" : "guides");
    // 선택된 규정 가이드 주제 상태 관리
    const [topicId, setTopicId] = React.useState<ReviewGuideTopicId>(
        assist.ruleGuides[0]?.id ?? "FOUL_JUDGMENT"
    );
    // 선택된 검토 보조 장면 순번 상태 관리
    const [sceneIndex, setSceneIndex] = React.useState(0);
    // 선택된 판례 유형 필터 상태 관리
    const [category, setCategory] = React.useState<"ALL" | PrecedentCategory>("ALL");

    // 현재 선택된 규정 체크 주제 조회
    const activeGuide =
        assist.ruleGuides.find((item) => item.id === topicId) ?? assist.ruleGuides[0] ?? null;
    // 현재 선택된 검토 보조 장면 조회
    const activeScene = assist.reviewScenes[sceneIndex] ?? assist.reviewScenes[0] ?? null;
    // 선택한 판례 유형에 맞는 공식 판례 목록 계산
    const filteredPrecedents: readonly OfficialPrecedent[] =
        category === "ALL"
            ? assist.precedents
            : assist.precedents.filter((item) => item.category === category);

    // 특정 규정 질문 탭으로 바로 이동
    const openGuide = (target: ReviewGuideTopicId) => {
        // 선택 주제를 갱신하고 규정 체크 탭으로 전환
        setTopicId(target);
        setTab("guides");
    };

    // 현재 선택된 검토 보조 장면의 클립과 프레임 조회
    const activeClip = activeScene ? findMedia(activeScene, "CLIP") : null;
    const activeFrame = activeScene ? findMedia(activeScene, "FRAME") : null;
    // 검토 보조 장면이 단건인지 여부 확인
    const singleScene = assist.reviewScenes.length === 1;
    // 현재 경기 브리핑 대표 경기 정보와 오심·정심 건수 조회
    const matchedHeader = matchedPrecedents[0] ?? null;
    const matchedIncorrect = matchedPrecedents.filter((item) => item.outcome === "INCORRECT").length;
    const matchedCorrect = matchedPrecedents.length - matchedIncorrect;

    // 확정 결론 구역과 분리된 검토 보조 화면 반환
    return (
        <section id="review-assist" className="assist-panel" aria-label="검토 보조 및 공식 판례">
            {/* 검토 보조 상단 제목과 경계 안내 및 판본 병기 안내 표시 */}
            <header className="assist-header">
                {/* 제목과 안내 묶음 표시 */}
                <div>
                    {/* 미확정 참고 구역임을 구분하는 표지 표시 */}
                    <p className="assist-kicker">
                        {standalone
                            ? "K리그 공식 판례 · 쉬운 규정 가이드"
                            : "직접 확인 가이드 · 공식 판례"}
                    </p>
                    {/* 구역 제목 표시 */}
                    <h2>
                        {standalone
                            ? "공식 판례와 쉬운 규정 기준"
                            : "반칙 · 프리킥 · VAR 쉽게 확인하기"}
                    </h2>
                    {/* 확정 판정이 아님을 밝히는 한 줄 경계 안내 표시 */}
                    <p className="assist-lede">
                        {standalone
                            ? "대한축구협회 심판위원회 공식 결론과 IFAB 경기규칙을 알기 쉽게 정리했습니다."
                            : "자동 반칙 판정이 아닌 공식 규칙 기준과 협회 판례입니다."}
                    </p>
                    {/* 두 IFAB 판본 병기 안내 표시 */}
                    <p className="assist-edition-note">{assist.editionNotice}</p>
                </div>
                {!standalone ? (
                    // 독립 아카이브 페이지 이동 링크 표시
                    <a className="assist-archive-link" href="/archive">
                        판례 아카이브
                    </a>
                ) : null}
            </header>

            {/* 규정 기준과 검토 장면 및 공식 판례 전환 탭 표시 */}
            <div className="assist-tabs" role="tablist" aria-label="검토 보조 메뉴">
                <button
                    type="button"
                    role="tab"
                    aria-selected={tab === "guides"}
                    className={tab === "guides" ? "active" : undefined}
                    onClick={() => setTab("guides")}
                >
                    규정 체크 기준
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={tab === "precedents"}
                    className={tab === "precedents" ? "active" : undefined}
                    onClick={() => setTab("precedents")}
                >
                    K리그 공식 판례 ({assist.precedents.length}건)
                    {matchedPrecedents.length > 0 ? (
                        // 현재 영상 경기의 공식 판례 건수 표지 표시
                        <span className="tab-pill">이 경기 {matchedPrecedents.length}건</span>
                    ) : null}
                </button>
                {hasScenes ? (
                    <button
                        type="button"
                        role="tab"
                        aria-selected={tab === "scenes"}
                        className={tab === "scenes" ? "active" : undefined}
                        onClick={() => setTab("scenes")}
                    >
                        검토해볼 영상 장면 ({assist.reviewScenes.length}건)
                    </button>
                ) : null}
            </div>

            {/* 규정 체크 기준 탭 내용 표시 */}
            {tab === "guides" && activeGuide ? (
                <div className="assist-body" role="tabpanel" aria-label="규정 체크 기준">
                    {/* 사용자가 궁금해하는 네 가지 핵심 질문 선택 카드 목록 표시 */}
                    <div className="assist-topic-grid" aria-label="규정 질문 선택">
                        {assist.ruleGuides.map((guide) => {
                            const meta = TOPIC_META[guide.id];
                            return (
                                <button
                                    key={guide.id}
                                    type="button"
                                    aria-pressed={guide.id === activeGuide.id}
                                    className={
                                        guide.id === activeGuide.id
                                            ? "topic-card active"
                                            : "topic-card"
                                    }
                                    onClick={() => setTopicId(guide.id)}
                                >
                                    <strong>{meta.label}</strong>
                                    <span>{meta.hint}</span>
                                </button>
                            );
                        })}
                    </div>

                    {/* 선택 질문 한국어 요약과 상황·결과 구분 체크포인트 목록 표시 */}
                    <article className="guide-card">
                        <h3>{activeGuide.question}</h3>
                        <p className="guide-summary">{activeGuide.summary}</p>
                        <ol className="guide-checkpoints">
                            {activeGuide.checkpoints.map((point) => {
                                const parts = point.split(" → ");
                                const condition = parts[0] ?? point;
                                const result = parts.length > 1 ? parts.slice(1).join(" → ") : null;
                                return (
                                    <li key={point}>
                                        {result ? (
                                            <>
                                                <span className="checkpoint-when">{condition}</span>
                                                <strong className="checkpoint-then">{result}</strong>
                                            </>
                                        ) : (
                                            <span>{point}</span>
                                        )}
                                    </li>
                                );
                            })}
                        </ol>
                        {activeGuide.editionDifference ? (
                            <div className="guide-diff">
                                <strong>2025-26 · 2026-27 규칙 차이</strong>
                                <p>{activeGuide.editionDifference}</p>
                            </div>
                        ) : null}
                    </article>

                    {/* 두 IFAB 판본의 조항 번호와 공식 링크를 컴팩트 칩으로 표시 */}
                    <div className="guide-editions">
                        {activeGuide.editions.map((edition) => (
                            <section
                                key={edition.versionId}
                                className="guide-edition-box"
                                aria-label={`IFAB ${edition.edition} 기준 조항`}
                            >
                                <div className="edition-head">
                                    <h4>IFAB {edition.edition}</h4>
                                    <span>근거 조항 {edition.citations.length}건</span>
                                </div>
                                <ul className="edition-clause-list">
                                    {edition.citations.map((item) => (
                                        <li key={item.ruleId}>
                                            <span className="edition-clause-copy">
                                                <span className="edition-clause-name">
                                                    {clauseTopic(item.ruleId) ?? clause(item)}
                                                </span>
                                                <small className="edition-clause-topic">
                                                    {clause(item).replace(/^IFAB /, "")}
                                                    {item.sourcePage
                                                        ? ` · p.${item.sourcePage}`
                                                        : ""}
                                                </small>
                                            </span>
                                            {item.sourceUrl ? (
                                                <a
                                                    href={item.sourceUrl}
                                                    target="_blank"
                                                    rel="noreferrer"
                                                >
                                                    원문 ↗
                                                </a>
                                            ) : null}
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        ))}
                    </div>

                    {/* 필요할 때만 펼쳐 확인하는 IFAB 영문 원문 발췌 비교 표시 */}
                    <details className="guide-raw-details">
                        <summary>IFAB 2025-26 · 2026-27 영문 원문 조항 비교 펼치기</summary>
                        <div className="guide-raw-grid">
                            {activeGuide.editions.map((edition) => (
                                <div key={edition.versionId} className="guide-raw-col">
                                    <h5>IFAB {edition.edition} 원문 발췌</h5>
                                    <ul>
                                        {edition.citations.map((item) => (
                                            <li key={item.ruleId}>
                                                <strong>
                                                    {clause(item)}
                                                    {item.sourcePage
                                                        ? ` · p.${item.sourcePage}`
                                                        : ""}
                                                </strong>
                                                <p>{item.quoteSnapshot}</p>
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            ))}
                        </div>
                    </details>
                </div>
            ) : null}

            {/* 검토 보조 영상 장면 탭 내용 표시 */}
            {tab === "scenes" && hasScenes && analysisId && activeScene ? (
                <div className="assist-body" role="tabpanel" aria-label="검토해볼 영상 장면">
                    <div
                        className={
                            singleScene ? "assist-scene-grid single" : "assist-scene-grid"
                        }
                    >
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
                                    {activeScene.kind === "CORNER_PATTERN"
                                        ? "코너킥 관찰 · 미확정"
                                        : "화면 변화 구간 · 미확정"}
                                </span>
                                <h3>
                                    {activeScene.title} ({formatTime(activeScene.startMs)} ~{" "}
                                    {formatTime(activeScene.endMs)})
                                </h3>
                                <p>{activeScene.summary}</p>
                                {/* 해당 장면과 바로 연결할 규정 체크 질문 버튼 목록 표시 */}
                                <div className="assist-scene-actions">
                                    {activeScene.recommendedTopics.map((id) => {
                                        const meta = TOPIC_META[id];
                                        return (
                                            <button
                                                key={id}
                                                type="button"
                                                onClick={() => openGuide(id)}
                                            >
                                                {meta.button} 보기 →
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {!singleScene ? (
                                <ol className="assist-scene-list" aria-label="검토 보조 장면 목록">
                                    {assist.reviewScenes.map((scene, idx) => {
                                        const thumb = findMedia(scene, "FRAME");
                                        const clip = findMedia(scene, "CLIP");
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
                                                            {formatTime(scene.startMs)} ~{" "}
                                                            {formatTime(scene.endMs)} ·{" "}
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

            {/* 공식 판례 비교 탭 내용 표시 */}
            {tab === "precedents" ? (
                <div className="assist-body" role="tabpanel" aria-label="K리그 공식 판례">
                    {/* 현재 영상 경기 공식 브리핑이 있으면 상단 한 줄 배너로 통합 안내 */}
                    {matchedHeader ? (
                        <div className="precedent-match-banner">
                            <strong>현재 영상 경기 공식 브리핑</strong>
                            <span>
                                {matchedHeader.competition} {matchedHeader.season}{" "}
                                {matchedHeader.round}R · {matchedHeader.matchDate} ·{" "}
                                {matchedHeader.matchLabel}
                            </span>
                            {/* 현재 경기 공식 판례의 오심 인정과 정심 건수 표시 */}
                            <span className="banner-count">
                                오심 인정 {matchedIncorrect}건 · 정심 {matchedCorrect}건
                            </span>
                        </div>
                    ) : null}

                    {/* 유형별 필터 버튼 표시 */}
                    <div className="assist-chips" aria-label="판례 유형 필터">
                        {categoryLabels.map((item) => (
                            <button
                                key={item.id}
                                type="button"
                                aria-pressed={category === item.id}
                                className={category === item.id ? "active" : undefined}
                                onClick={() => setCategory(item.id)}
                            >
                                {item.label}
                            </button>
                        ))}
                    </div>

                    {/* 판례 카드 목록 표시 */}
                    {filteredPrecedents.length > 0 ? (
                        <ul className="precedent-list">
                            {filteredPrecedents.map((item) => {
                                const sameMatch =
                                    assist.matchedMatchKey !== null &&
                                    item.matchKey === assist.matchedMatchKey;
                                const incorrect = item.outcome === "INCORRECT";
                                return (
                                    <li
                                        key={item.id}
                                        className={`precedent-card${sameMatch ? " matched" : ""}`}
                                    >
                                        <div className="precedent-top">
                                            <div className="precedent-badges">
                                                <span
                                                    className={
                                                        incorrect
                                                            ? "badge-incorrect"
                                                            : "badge-correct"
                                                    }
                                                >
                                                    {incorrect ? "오심 인정" : "정심"}
                                                </span>
                                                <span className="badge-cat">
                                                    {item.categoryLabel}
                                                </span>
                                            </div>
                                            {!sameMatch ? (
                                                <small>
                                                    {item.competition} {item.season} {item.round}R ·{" "}
                                                    {item.matchDate} · {item.matchLabel}
                                                </small>
                                            ) : (
                                                <small>브리핑 {item.announcedDate}</small>
                                            )}
                                        </div>
                                        <h3>{item.title}</h3>
                                        <p className="precedent-summary">{item.sceneSummary}</p>
                                        <dl className="precedent-facts">
                                            <div className="fact-onfield">
                                                <dt>현장 판정 · VAR</dt>
                                                <dd>{item.onFieldAndVar}</dd>
                                            </div>
                                            <div
                                                className={
                                                    incorrect
                                                        ? "fact-verdict incorrect"
                                                        : "fact-verdict correct"
                                                }
                                            >
                                                <dt>협회 공식 결론 ({item.announcedDate})</dt>
                                                <dd>{item.officialConclusion}</dd>
                                            </div>
                                        </dl>
                                        <div className="precedent-clauses">
                                            {item.relatedClauses.map((text) => (
                                                <span key={text} className="clause-pill">
                                                    {text}
                                                </span>
                                            ))}
                                        </div>
                                        <div className="precedent-footer">
                                            <div className="precedent-actions">
                                                {item.relatedTopics.map((id) => (
                                                    <button
                                                        key={id}
                                                        type="button"
                                                        onClick={() => openGuide(id)}
                                                    >
                                                        {TOPIC_META[id].button} →
                                                    </button>
                                                ))}
                                            </div>
                                            <div className="precedent-links">
                                                {item.sourceUrls.map((url, idx) => (
                                                    <a
                                                        key={url}
                                                        href={url}
                                                        target="_blank"
                                                        rel="noreferrer"
                                                    >
                                                        {sourceLabel(url, idx)} ↗
                                                    </a>
                                                ))}
                                            </div>
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                    ) : (
                        <p className="assist-empty">
                            선택한 유형에 등록된 공식 브리핑 판례가 아직 없습니다
                        </p>
                    )}

                    {/* 아카이브 수록 범위 고지 표시 */}
                    <p className="assist-footnote">
                        출처가 확인된 대한축구협회 심판평가협의체 공식 브리핑 판례부터 수록하며,
                        추가 판례는 공식 발표 확인 후 순차 등록합니다.
                    </p>
                </div>
            ) : null}
        </section>
    );
}
