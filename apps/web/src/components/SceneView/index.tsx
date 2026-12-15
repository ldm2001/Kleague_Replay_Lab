"use client";

// 화면 구성에 필요한 기능과 공유 자료 형식 읽음
import * as React from "react";
import type { AnalysisView, CandidateView } from "@replay/application";
import type {
    ReviewAssistView,
    ReviewGuideTopicId,
    ReviewSceneKind,
    ReviewSceneView
} from "@replay/shared-types";
import { AssistPanel } from "../AssistPanel";
import { RulePanel } from "../RulePanel";
import { SceneList } from "../SceneList";
import { range, time } from "../SceneList/model";

// 우측 설명 패널의 보기 구분 정의
type PanelTab = "scene" | "guide";

// 좌측 재생기 장면 출처 구분 정의
type SourceTab = "completed" | "review";

// 검토 후보 유형별 미확정 구분 배지 정의
const REVIEW_BADGES: Readonly<Record<ReviewSceneKind, string>> = {
    // 코너킥 관찰 후보 배지
    CORNER_PATTERN: "코너킥 관찰 · 미확정",
    // 근접 경합 후보 배지
    DUEL_CONTACT: "근접 경합 · 미확정",
    // 휘슬 중단 후보 배지
    WHISTLE_STOP: "휘슬 중단 · 미확정",
    // 잡기 검토 후보 배지
    HOLDING_REVIEW: "잡기 검토 후보",
    // 밀기 검토 후보 배지
    PUSHING_REVIEW: "밀기 검토 후보",
    // 태클 검토 후보 배지
    TACKLE_REVIEW: "태클 검토 후보",
    // 핸드볼 검토 후보 배지
    HANDBALL_REVIEW: "핸드볼 검토 후보",
    // 주요 변화 구간 후보 배지
    MOTION_REVIEW: "주요 변화 구간 · 미확정"
};

// 검토 후보 기본 미확정 배지 문구 정의
const DEFAULT_REVIEW_BADGE = "경합·변화 구간 · 미확정";

// 추천 규정 주제별 바로가기 버튼 문구 정의
const TOPIC_BUTTONS: Readonly<Record<ReviewGuideTopicId, string>> = {
    // 반칙 여부 기준 바로가기 문구
    FOUL_JUDGMENT: "반칙 여부 기준 보기 →",
    // 프리킥과 페널티킥 기준 바로가기 문구
    RESTART_DECISION: "프리킥 · PK 기준 보기 →",
    // VAR 개입 기준 바로가기 문구
    VAR_INTERVENTION: "VAR 개입 기준 보기 →",
    // 코너킥 기준 바로가기 문구
    CORNER_RESTART: "코너킥 기준 보기 →"
};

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

// 검토 후보 유형별 미확정 배지 문구 반환
const reviewBadge = (kind: string): string =>
    Object.hasOwn(REVIEW_BADGES, kind)
        ? REVIEW_BADGES[kind as ReviewSceneKind]
        : DEFAULT_REVIEW_BADGE;

// 선택 주제를 첫 항목으로 배치한 규정 가이드 묶음 반환
const guideBundle = (
    assist: ReviewAssistView,
    topic: ReviewGuideTopicId | null
): ReviewAssistView => {
    // 선택 주제가 없거나 이미 첫 항목이면 원본 보조 자료 유지
    if (!topic || assist.ruleGuides[0]?.id === topic) {
        return assist;
    }
    // 목록 안에서 요청한 규정 주제 조회
    const target = assist.ruleGuides.find((item) => item.id === topic);
    // 요청 주제가 없으면 원본 보조 자료 반환
    if (!target) {
        return assist;
    }
    // 요청 주제를 첫 항목으로 올려 가이드 초기 선택에 연결
    return {
        ...assist,
        ruleGuides: [target, ...assist.ruleGuides.filter((item) => item.id !== topic)]
    };
};

// 증거 주소 생성
const source = (analysisId: string, evidenceId: string) =>
    `/api/analyses/${analysisId}/evidence/${evidenceId}`;

// 미확정 검토 후보 가로 썸네일 목록 표시
function ReviewRail({
    analysisId,
    scenes,
    active,
    onSelect
}: Readonly<{
    analysisId: string;
    scenes: readonly ReviewSceneView[];
    active: number;
    onSelect: (index: number) => void;
}>) {
    // 검토 후보 목록 화면 반환
    return (
        <aside className="rail-panel review-rail-panel" aria-label="미확정 검토 후보 목록">
            {/* 검토 후보 목록 제목 영역 표시 */}
            <header>
                {/* 경합 문제 후보 목록 제목 표시 */}
                <strong>경합·문제 후보</strong>
                {/* 검토 후보 건수와 미확정 구분 표시 */}
                <span>{scenes.length}건 · 미확정</span>
            </header>
            {/* 선택 가능한 검토 후보 목록의 순서 있는 목록 표시 */}
            <ol className="scene-rail review-scene-rail">
                {scenes.map((scene, idx) => {
                    // 검토 후보 대표 프레임 선택
                    const frame = reviewMedia(scene, "FRAME");
                    // 검토 후보 순번이 붙은 표시 이름 생성
                    const label = `${scene.title} ${String(idx + 1).padStart(2, "0")}`;
                    // 검토 후보 한 행 반환
                    return (
                        <li key={scene.id}>
                            <button
                                type="button"
                                aria-current={idx === active ? "true" : undefined}
                                aria-label={`${label} ${time(scene.startMs)}부터 ${time(scene.endMs)} 미확정 후보`}
                                onClick={() => onSelect(idx)}
                            >
                                {/* 검토 후보 대표 프레임 표시 */}
                                <span className="rail-thumb">
                                    {frame ? (
                                        <img
                                            src={source(analysisId, frame.evidenceId)}
                                            alt=""
                                            loading="lazy"
                                            decoding="async"
                                        />
                                    ) : (
                                        <span>구간</span>
                                    )}
                                </span>
                                {/* 검토 후보 이름과 시간 범위 및 미확정 배지 표시 */}
                                <span className="rail-copy">
                                    <strong>{label}</strong>
                                    <small>{range(scene.startMs, scene.endMs)}</small>
                                    <em className="review-chip">미확정 후보</em>
                                </span>
                            </button>
                        </li>
                    );
                })}
            </ol>
        </aside>
    );
}

// 미확정 검토 후보 설명과 규정 기준 바로가기 카드 표시
function ReviewCard({
    scene,
    order,
    onTopic
}: Readonly<{
    scene: ReviewSceneView;
    order: number;
    onTopic: (topic: ReviewGuideTopicId) => void;
}>) {
    // 검토 후보 순번이 붙은 제목 생성
    const label = `${scene.title} ${String(order + 1).padStart(2, "0")}`;
    // 미확정 검토 후보 안내 카드 반환
    return (
        <section className="review-card" aria-label="미확정 검토 후보">
            {/* 미확정 후보 유형 배지와 시간 범위의 상단 바 표시 */}
            <header className="review-card-head">
                <span className="review-kind-badge">{reviewBadge(scene.kind)}</span>
                <span className="review-time-pill">{range(scene.startMs, scene.endMs)}</span>
            </header>
            {/* 검토 후보 제목과 설명 및 판정 경계 안내 표시 */}
            <div className="review-card-body">
                <h2>{label}</h2>
                <p className="review-card-summary">{scene.summary}</p>
                {/* 자동 포착 후보의 판정 경계 안내 표시 */}
                <p className="review-card-notice">
                    <strong>반칙 확정 아님</strong> · 자동으로 포착된 검토 후보이며 반칙 확정이나
                    VAR 개입 판정이 아닙니다
                </p>
                {scene.recommendedTopics.length > 0 ? (
                    // 추천 규정 주제별 바로가기 버튼 구역 표시
                    <div className="review-card-topics" aria-label="관련 규정 기준 바로가기">
                        <p className="review-topics-label">관련 규정 기준 바로 확인</p>
                        <div className="review-topic-actions">
                            {scene.recommendedTopics.map((topic) => (
                                <button
                                    key={topic}
                                    type="button"
                                    onClick={() => onTopic(topic)}
                                >
                                    {TOPIC_BUTTONS[topic] ?? "규정 기준 보기 →"}
                                </button>
                            ))}
                        </div>
                    </div>
                ) : null}
            </div>
        </section>
    );
}

// 화면 요소 구성
export function SceneView({
    analysis,
    assist
}: Readonly<{ analysis: AnalysisView; assist?: ReviewAssistView | undefined }>) {
    // 우측 설명 패널의 현재 선택 탭 관리
    const [panelTab, setPanelTab] = React.useState<PanelTab>("scene");
    // 좌측 재생기의 확정 장면과 미확정 후보 전환 탭 관리
    const [sourceTab, setSourceTab] = React.useState<SourceTab>("completed");
    // 미확정 검토 후보 목록의 현재 선택 순번 관리
    const [reviewIndex, setReviewIndex] = React.useState(0);
    // 추천 버튼으로 바로 열 규정 가이드 주제 관리
    const [guideTopic, setGuideTopic] = React.useState<ReviewGuideTopicId | null>(null);
    // 서버에서 제외 후보를 제거한 뒤 남은 결과만 재생
    // 완료된 범위 평가를 우선 보여주되 이후 사용자가 선택한 위치는 유지
    const [index, setIndex] = React.useState(() => {
        // 자동 규정 평가나 사건 평가나 범위 평가를 완료한 첫 후보 위치 검색
        const completed = analysis.candidates.findIndex(
            (candidate) =>
                candidate.automaticJudgment?.status === "COMPLETED" ||
                (candidate.incidentEvaluations?.some((item) => item.conclusions.length > 0) ??
                    false) ||
                (candidate.varScopeEvaluation?.kind === "COMPETITION_VAR_SCOPE" &&
                    candidate.varScopeEvaluation.status === "COMPLETED")
        );
        // 완료된 평가 후보가 있으면 해당 위치를 초기 선택으로 반환
        if (completed >= 0) return completed;
        // 관측된 코너킥을 우선 선택하고 없으면 첫 후보 위치 반환
        return Math.max(
            0,
            analysis.candidates.findIndex((candidate) =>
                analysis.diagnostics
                    ? candidate.sceneEvent?.kind === "CORNER_KICK" &&
                      candidate.sceneEvent.status === "OBSERVED"
                    : candidate.filter?.situation === "CORNER_KICK" &&
                      (candidate.filter.status === "OBSERVED" ||
                          candidate.filter.status === "APPLICABLE")
            )
        );
    });
    // 검토 보조 후보 목록과 개수 계산
    const reviewScenes = assist?.reviewScenes ?? [];
    const reviewCount = reviewScenes.length;
    // 검토 후보가 있을 때만 검토 출처 활성화 허용
    const activeSource: SourceTab =
        sourceTab === "review" && reviewCount > 0 ? "review" : "completed";
    // 마지막 후보 위치 계산
    const last = Math.max(0, analysis.candidates.length - 1);
    // 마지막 검토 후보 위치 계산
    const reviewLast = Math.max(0, reviewCount - 1);
    // 범위를 지킨 현재 확정 후보와 검토 후보 선택
    const safeIndex = Math.min(index, last);
    const safeReviewIndex = Math.min(reviewIndex, reviewLast);
    const candidate = analysis.candidates[safeIndex] ?? null;
    const reviewScene = reviewScenes[safeReviewIndex] ?? null;

    // 장면 위치 제한
    const select = React.useCallback(
        (value: number) => {
            // 요청한 장면 위치를 첫 후보와 마지막 후보 사이로 제한
            setIndex(Math.max(0, Math.min(value, last)));
        },
        [last]
    );

    // 검토 후보 위치 제한
    const reviewSlot = React.useCallback(
        (value: number) => {
            // 요청한 검토 후보 위치를 첫 후보와 마지막 후보 사이로 제한
            setReviewIndex(Math.max(0, Math.min(value, reviewLast)));
        },
        [reviewLast]
    );

    // 추천 규정 주제 선택 시 우측 가이드 패널 전환
    const topicGuide = React.useCallback((topic: ReviewGuideTopicId) => {
        // 선택 규정 주제를 기록하고 쉬운 규정 기준 탭 활성화
        setGuideTopic(topic);
        setPanelTab("guide");
    }, []);

    // 키보드 장면 이동
    const key = React.useCallback(
        (event: React.KeyboardEvent<HTMLElement>) => {
            // 입력 요소의 방향키는 장면 이동에 사용하지 않도록 확인
            if (
                event.target instanceof HTMLInputElement ||
                event.target instanceof HTMLSelectElement ||
                event.target instanceof HTMLTextAreaElement
            ) {
                // 현재 입력에 대한 후속 동작 종료
                return;
            }
            // 현재 활성 출처의 위치와 이동 함수 선택
            const current = activeSource === "review" ? safeReviewIndex : safeIndex;
            const move = activeSource === "review" ? reviewSlot : select;
            // 왼쪽 방향키의 이전 장면 이동 여부 확인
            if (event.key === "ArrowLeft") {
                // 현재 입력의 브라우저 기본 동작 차단
                event.preventDefault();
                // 현재 위치보다 앞선 후보 선택
                move(current - 1);
            }
            // 오른쪽 방향키의 다음 장면 이동 여부 확인
            if (event.key === "ArrowRight") {
                // 현재 입력의 브라우저 기본 동작 차단
                event.preventDefault();
                // 현재 위치보다 뒤의 후보 선택
                move(current + 1);
            }
        },
        [activeSource, reviewSlot, safeIndex, safeReviewIndex, select]
    );

    // 작업 상태와 단계 및 실패 코드로 영상 처리 실패 확인
    if (analysis.status === "FAILED" || analysis.stage === "FAILED" || analysis.failureCode) {
        // 현재 상태에 맞는 장면 재생과 안내 화면 반환
        return (
            <section className="scene-gallery empty">
                {/* 영상 처리 실패 제목 표시 */}
                <h2>영상 처리를 완료하지 못했습니다</h2>
                {/* 선택 장면의 안내 문구 표시 */}
                <p>
                    처리 오류로 완료된 분석 결과를 제공할 수 없습니다. 파울이 없다는 판정은 아닙니다
                </p>
            </section>
        );
    }
    // 완료된 평가만 공개하는 정책에서 표시할 후보가 없는지 확인
    if (analysis.resultPolicy === "COMPLETED_ONLY" && !candidate) {
        // 현재 상태에 맞는 장면 재생과 안내 화면 반환
        return (
            <section className="scene-gallery empty">
                {/* 공개할 완료 평가 부재 제목 표시 */}
                <h2>완료된 분석 결과가 없습니다</h2>
                {/* 선택 장면의 안내 문구 표시 */}
                <p>
                    이번 영상에서 규정 평가를 완료한 장면이 없습니다. 파울이 없다는 판정은 아닙니다
                </p>
            </section>
        );
    }

    // 후보 장면 없음 표시
    if (!candidate) {
        // 현재 상태에 맞는 장면 재생과 안내 화면 반환
        return (
            <section className="scene-gallery empty">
                {/* 선택 장면의 구역 제목 표시 */}
                <h2>
                    {analysis.diagnostics
                        ? "인식된 코너킥 장면이 없습니다"
                        : "탐지된 주요 장면이 없습니다"}
                </h2>
                {analysis.diagnostics ? (
                    // 선택 장면의 안내 문구 표시
                    <p>
                        현재 인식 범위는 코너킥 장면입니다. 다른 사건이나 파울이 없다는 뜻은
                        아닙니다
                    </p>
                ) : null}
            </section>
        );
    }

    // 현재 후보의 대표 프레임 선택
    const frame = media(candidate, "FRAME");
    // 현재 후보의 클립 선택
    const clip = media(candidate, "CLIP");
    // 현재 후보의 대표 프레임 주소 생성
    const frameSource = frame ? source(analysis.analysisId, frame.evidenceId) : undefined;
    // 선택 후보의 비디오 판독 범위 평가 읽음
    const scope = candidate.varScopeEvaluation;
    // 득점 관련 비디오 판독 범위 평가 완료 여부 확인
    const completedGoalScope =
        scope?.kind === "COMPETITION_VAR_SCOPE" &&
        scope.status === "COMPLETED" &&
        scope.topic === "GOAL_RELATED";
    // 완료된 질문별 사건 평가 존재 여부 확인
    const completedIncident =
        candidate.incidentEvaluations?.some((item) => item.conclusions.length > 0) ?? false;
    // 완료된 평가와 관측 사건에 맞는 장면 이름 선택
    const sceneLabel =
        candidate.automaticJudgment?.status === "COMPLETED"
            ? "밀기 평가 장면"
            : completedIncident
              ? "반칙 평가 장면"
              : completedGoalScope
                ? "득점 관련 장면"
                : candidate.sceneEvent?.kind === "CORNER_KICK" &&
                    candidate.sceneEvent.status === "OBSERVED"
                  ? "코너킥 장면"
                  : "후보 장면";
    // 장면 이름과 목록 순번을 합친 표시 이름 생성
    const name = `${sceneLabel} ${String(safeIndex + 1).padStart(2, "0")}`;
    // 진단 장면의 영상 근거 제공 불가 여부 확인
    const evidenceUnavailable =
        Boolean(analysis.diagnostics) &&
        sceneLabel === "코너킥 장면" &&
        candidate.filter?.reasonCodes.includes("EVIDENCE_UNAVAILABLE");

    // 미확정 검토 후보 활성 시 재생할 증거와 제목 계산
    const reviewMode = activeSource === "review" && reviewScene !== null;
    const reviewFrame = reviewMode ? reviewMedia(reviewScene, "FRAME") : null;
    const reviewClip = reviewMode ? reviewMedia(reviewScene, "CLIP") : null;
    const reviewPoster = reviewFrame
        ? source(analysis.analysisId, reviewFrame.evidenceId)
        : undefined;
    const reviewName = reviewMode
        ? `${reviewScene.title} ${String(safeReviewIndex + 1).padStart(2, "0")}`
        : "";
    // 현재 재생기 출처에 맞춘 미디어와 이동 표시 값 선택
    const stageClip = reviewMode ? reviewClip : clip;
    const stagePoster = reviewMode ? reviewPoster : frameSource;
    const stageLabel = reviewMode ? reviewName : name;
    const stageRange = reviewMode
        ? range(reviewScene.startMs, reviewScene.endMs)
        : range(candidate.startMs, candidate.endMs);
    const stageIndex = reviewMode ? safeReviewIndex : safeIndex;
    const stageTotal = reviewMode ? reviewCount : analysis.candidates.length;
    const stageLast = reviewMode ? reviewLast : last;
    const stageMove = reviewMode ? reviewSlot : select;
    const stageUnavailable = !reviewMode && Boolean(evidenceUnavailable);
    // 추천 주제를 반영한 우측 규정 가이드 묶음 준비
    const activeAssist = assist ? guideBundle(assist, guideTopic) : null;

    // 현재 상태에 맞는 장면 재생과 우측 설명 화면 반환
    return (
        <section className="scene-gallery" aria-label="장면 캐러셀" tabIndex={0} onKeyDown={key}>
            {/* 영상 재생과 우측 설명 패널의 좌우 통합 화면 묶음 표시 */}
            <div className="gallery-layout">
                {/* 좌측 영상 재생기와 하단 장면 목록 묶음 표시 */}
                <div className="gallery-left">
                    {reviewCount > 0 ? (
                        // 확정 분석 장면과 미확정 경합 후보를 전환하는 출처 탭 바 표시
                        <div className="source-switch" role="tablist" aria-label="장면 출처 전환">
                            <button
                                type="button"
                                role="tab"
                                aria-selected={!reviewMode}
                                className={!reviewMode ? "active" : undefined}
                                onClick={() => {
                                    setSourceTab("completed");
                                    setPanelTab("scene");
                                }}
                            >
                                확정 분석 장면 ({analysis.candidates.length})
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={reviewMode}
                                className={reviewMode ? "active review" : "review"}
                                onClick={() => {
                                    setSourceTab("review");
                                    setPanelTab("scene");
                                }}
                            >
                                경합·문제 후보 ({reviewCount} · 미확정)
                            </button>
                        </div>
                    ) : null}
                    {/* 선택 장면 재생과 제목의 화면 묶음 표시 */}
                    <div className="scene-stage">
                        {/* 선택 장면 영상 근거의 화면 묶음 표시 */}
                        <div className="scene-media">
                            {/* 클립과 프레임과 준비 문구 중 하나 표시 */}
                            {stageClip ? (
                                // 선택 장면의 영상 재생기 표시
                                <video
                                    // 반복 화면 요소의 고유 항목 구분
                                    key={stageClip.evidenceId}
                                    // 브라우저 기본 영상 재생 조작부 표시
                                    controls
                                    // 영상의 미리 읽기 범위 지정
                                    preload="metadata"
                                    // 재생 전 대표 프레임을 영상 표지로 연결
                                    poster={stagePoster}
                                    // 표시할 영상이나 이미지 주소 연결
                                    src={source(analysis.analysisId, stageClip.evidenceId)}
                                />
                            ) : stagePoster ? (
                                // 선택 장면의 이미지 표시
                                <img
                                    // 표시할 영상이나 이미지 주소 연결
                                    src={stagePoster}
                                    // 이미지를 볼 수 없을 때 사용할 설명 연결
                                    alt={`${stageLabel} 핵심 프레임`}
                                />
                            ) : (
                                // 선택 장면의 안내 문구 표시
                                <p>
                                    {stageUnavailable ? "영상 근거 제공 불가" : "영상 준비 중"}
                                </p>
                            )}
                        </div>
                        {/* 선택 장면 이름과 이동 조작부의 화면 묶음 표시 */}
                        <div className="scene-caption">
                            {/* 선택 장면 이름과 시각의 화면 묶음 표시 */}
                            <div>
                                {/* 선택 장면 이름 표시 */}
                                <strong>{stageLabel}</strong>
                                {/* 선택 장면 시작과 끝 시각 및 길이 표시 */}
                                <span>{stageRange}</span>
                            </div>
                            {/* 이전 다음 장면 이동의 이동 메뉴 표시 */}
                            <nav className="scene-controls" aria-label="장면 이동">
                                {/* 이전 후보 이동 버튼 */}
                                <button
                                    type="button"
                                    // 보조 기술이 읽을 화면 요소 이름 지정
                                    aria-label="이전 장면"
                                    // 진행 상태와 선택 조건에 따라 입력 잠금
                                    disabled={stageIndex === 0}
                                    // 클릭 시 연결된 화면 동작 실행
                                    onClick={() => stageMove(stageIndex - 1)}
                                >
                                    {/* 선택 장면의 벡터 아이콘 표시 */}
                                    <svg viewBox="0 0 24 24" aria-hidden="true">
                                        <path d="m15 18-6-6 6-6" />
                                    </svg>
                                </button>
                                {/* 선택 장면의 짧은 문구 표시 */}
                                <span>
                                    {String(stageIndex + 1).padStart(2, "0")} /{" "}
                                    {String(stageTotal).padStart(2, "0")}
                                </span>
                                {/* 다음 후보 이동 버튼 */}
                                <button
                                    type="button"
                                    // 보조 기술이 읽을 화면 요소 이름 지정
                                    aria-label="다음 장면"
                                    // 진행 상태와 선택 조건에 따라 입력 잠금
                                    disabled={stageIndex === stageLast}
                                    // 클릭 시 연결된 화면 동작 실행
                                    onClick={() => stageMove(stageIndex + 1)}
                                >
                                    {/* 선택 장면의 벡터 아이콘 표시 */}
                                    <svg viewBox="0 0 24 24" aria-hidden="true">
                                        <path d="m9 18 6-6-6-6" />
                                    </svg>
                                </button>
                            </nav>
                        </div>
                    </div>
                    {reviewMode ? (
                        // 미확정 검토 후보의 가로 썸네일 선택 목록 표시
                        <ReviewRail
                            analysisId={analysis.analysisId}
                            scenes={reviewScenes}
                            active={safeReviewIndex}
                            onSelect={reviewSlot}
                        />
                    ) : (
                        // 영상 바로 아래 가로 장면 선택 목록 표시
                        <SceneList
                            analysisId={analysis.analysisId}
                            candidates={analysis.candidates}
                            active={safeIndex}
                            onSelect={select}
                        />
                    )}
                </div>
                {/* 영상 바로 옆에 붙는 설명과 쉬운 규정 가이드 패널 표시 */}
                <div className="scene-inspector">
                    {assist ? (
                        // 장면 설명과 쉬운 규정 기준을 한 자리에서 전환하는 탭 바 표시
                        <div
                            className="inspector-switch"
                            role="tablist"
                            aria-label="설명 보기 전환"
                        >
                            <button
                                type="button"
                                role="tab"
                                aria-selected={panelTab === "scene"}
                                className={panelTab === "scene" ? "active" : undefined}
                                onClick={() => setPanelTab("scene")}
                            >
                                이 장면 설명
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={panelTab === "guide"}
                                className={panelTab === "guide" ? "active" : undefined}
                                onClick={() => {
                                    if (panelTab !== "guide") {
                                        setGuideTopic(null);
                                        setPanelTab("guide");
                                    }
                                }}
                            >
                                쉬운 규정 기준
                            </button>
                        </div>
                    ) : null}
                    {panelTab === "scene" || !activeAssist ? (
                        reviewMode ? (
                            // 미확정 검토 후보의 설명과 추천 규정 바로가기 카드 표시
                            <ReviewCard
                                scene={reviewScene}
                                order={safeReviewIndex}
                                onTopic={topicGuide}
                            />
                        ) : (
                            // 선택 장면 이름과 시각을 함께 넘긴 규정 대조 결과 표시
                            <RulePanel
                                analysis={analysis}
                                candidate={candidate}
                                scene={`${name} · ${time(candidate.startMs)} ~ ${time(candidate.endMs)}`}
                            />
                        )
                    ) : (
                        // 영상을 보며 바로 대조하는 컴팩트 규정 가이드 표시
                        <AssistPanel
                            key={guideTopic ?? "default"}
                            analysisId={analysis.analysisId}
                            assist={activeAssist}
                            embedded
                        />
                    )}
                </div>
            </div>
        </section>
    );
}
