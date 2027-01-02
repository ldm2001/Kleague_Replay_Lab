"use client";

// 화면 구성에 필요한 기능과 공유 자료 형식 읽음
import * as React from "react";
import type { AnalysisView } from "@replay/application";
import { images, path } from "../../assets/image";
import { Footer } from "../../components/Footer";
import { AssistPanel } from "../../components/AssistPanel";
import { SceneView } from "../../components/SceneView";
import { goalState } from "../../components/SceneView/guide";
import "./style.css";

// 결과 조회 중과 조회 성공 및 실패를 구분할 상태 형식 정의
type State =
    | Readonly<{ kind: "LOADING" }>
    | Readonly<{ kind: "READY"; analysis: AnalysisView; polling: boolean }>
    | Readonly<{ kind: "ERROR"; status: number | null }>;

// 응답 상태 코드를 함께 보존하는 결과 조회 오류 정의
class StatusError extends Error {
    // 오류 응답 상태 코드 보관
    public constructor(public readonly status: number) {
        super(String(status));
    }
}

// 오류 상태 코드별 배지와 복구 안내 문구 반환
const errorCopy = (status: number | null): Readonly<{ badge: string; detail: string }> => {
    // 세션 만료 또는 다른 브라우저 접근 차단 안내 반환
    if (status === 401 || status === 403) {
        return {
            badge: "세션 만료 · 접근 제한",
            detail: "이 분석 결과는 업로드한 브라우저 세션에서만 24시간 동안 열람할 수 있습니다. 세션이 만료되었거나 다른 브라우저에서 열었다면 영상을 다시 분석해 주세요."
        };
    }
    // 보관 기간 경과 또는 없는 분석 링크 안내 반환
    if (status === 404 || status === 410) {
        return {
            badge: "보관 만료 · 결과 없음",
            detail: "24시간 보관 기간이 지났거나 존재하지 않는 분석 링크입니다. 새 영상을 올려 다시 분석할 수 있습니다."
        };
    }
    // 네트워크 또는 서버 일시 오류 안내 반환
    return {
        badge: "일시 연결 오류",
        detail: "분석 결과를 불러오는 중 일시 오류가 발생했습니다. 잠시 후 다시 시도하거나 새 영상을 분석해 주세요."
    };
};

// 후보 준비 상태의 배경 재조회 간격 밀리초
const POLL_MS = 2500;
// 배경 재조회 연속 일시 오류 허용 상한
const POLL_ERROR_LIMIT = 5;
// 배경 재조회를 즉시 중단하는 종료 응답 코드
const TERMINAL_STATUS = new Set([401, 403, 404, 410]);

// 폴링 변경 감지를 위한 경량 상태 서명 생성
const pollSignature = (analysis: AnalysisView): string =>
    [
        analysis.status,
        analysis.stage,
        analysis.progressPercent,
        analysis.failureCode ?? "",
        analysis.candidates.length,
        analysis.reviewAssist?.reviewScenes.length ?? 0,
        analysis.evaluatedCount ?? 0,
        analysis.completedScopeCount ?? 0
    ].join("|");

// 경과 초를 읽기 쉬운 분·초 표기로 변환
const elapsedText = (seconds: number): string => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return mins > 0 ? `${mins}분 ${secs}초 경과` : `${secs}초 경과`;
};
// 1단계 작업 진행 상태 집합
const STAGE_STATUS = new Set([
    "QUEUED",
    "SEGMENTING",
    "DETECTING",
    "EXTRACTING_FACTS",
    "BUILDING_EVIDENCE",
    "APPLYING_RULES"
]);

// 서버 파이프라인이 아직 최종 완료 전인지 확인
const activeJob = (analysis: AnalysisView): boolean =>
    analysis.stage !== "FAILED" &&
    !analysis.failureCode &&
    (STAGE_STATUS.has(analysis.status) ||
        (analysis.status === "CANDIDATES_READY" &&
            analysis.resultPolicy === "COMPLETED_ONLY" &&
            analysis.stage !== "SUCCEEDED"));

// 배경 재조회가 필요한 미완료 상태 여부 확인
const pendingPoll = (analysis: AnalysisView): boolean =>
    activeJob(analysis) ||
    (analysis.status === "CANDIDATES_READY" &&
        analysis.stage !== "FAILED" &&
        !analysis.failureCode);

// 진행 중인 분석의 통합 진행률 계산
const waitPercent = (analysis: AnalysisView): number => {
    const raw = Math.max(0, Math.min(100, Math.round(analysis.progressPercent || 0)));
    if (analysis.status === "CANDIDATES_READY") {
        return Math.min(99, 45 + Math.round(raw * 0.54));
    }
    return Math.min(45, 10 + Math.round(raw * 0.35));
};

// 진행 중인 분석 단계 안내 문구 선택
const waitLabel = (analysis: AnalysisView): string => {
    const raw = Math.max(0, Math.min(100, Math.round(analysis.progressPercent || 0)));
    if (analysis.status === "CANDIDATES_READY") {
        if (analysis.stage === "BUILDING_EVIDENCE") return "최종 결과 클립 정리 중";
        if (raw >= 30) return "정밀 관절·피치·반칙 분석 중";
        if (raw >= 15) return "그라운드 충돌 히트맵 탐색 중";
        return "정밀 반칙 분석 준비 중";
    }
    if (analysis.stage === "SEGMENTING") return "장면 구간 나누는 중";
    if (analysis.stage === "DETECTING") return "경기장 주요 구간 찾는 중";
    if (analysis.stage === "EXTRACTING_FACTS") return "1단계 장면 탐색 중";
    if (analysis.stage === "BUILDING_EVIDENCE") return "1단계 구간 정리 중";
    return "영상 분석 준비 중";
};

// 요청 취소 오류 여부 확인
const abortError = (error: unknown): boolean =>
    error instanceof DOMException && error.name === "AbortError";

// 화면 요소 구성
export function ResultView({ analysisId }: Readonly<{ analysisId: string }>) {
    // 결과 화면은 서버가 계산한 후보와 규정 필터 상태를 재계산하지 않고 표시
    // 결과 조회 상태 관리
    const [state, setState] = React.useState<State>({ kind: "LOADING" });
    // 오류 화면 다시 시도 횟수 관리
    const [attempt, setAttempt] = React.useState(0);
    // 대기 화면 경과 초 표시 상태 관리
    const [elapsedSec, setElapsedSec] = React.useState(0);
    // 대기 완료 시 스크린리더 알림과 포커스 이동 참조
    const [doneNotice, setDoneNotice] = React.useState("");
    const wasWaitingRef = React.useRef(false);
    const readyHeadingRef = React.useRef<HTMLHeadingElement | null>(null);
    // 서버 결과가 완료된 평가만 공개하는 정책인지 확인
    const completedOnly =
        state.kind === "READY" && state.analysis.resultPolicy === "COMPLETED_ONLY";
    // 아직 최종 분석이 끝나지 않아 결과 대신 진행 대기 화면을 보여줄지 확인
    const waiting = state.kind === "READY" && activeJob(state.analysis);
    // 단순 화면 변화 잡음을 제외한 보조 검토 장면 목록
    const cleanReviewAssist = React.useMemo(() => {
        if (state.kind !== "READY" || !state.analysis.reviewAssist) return undefined;
        return {
            ...state.analysis.reviewAssist,
            reviewScenes: state.analysis.reviewAssist.reviewScenes.filter(
                (item) => item.kind !== "MOTION_REVIEW"
            )
        };
    }, [state]);
    // 공개 후보마다 단순 득점과 문제 단서가 있는 득점 구분
    const goalStates =
        state.kind === "READY"
            ? state.analysis.candidates.map((item) =>
                  goalState(item, state.analysis.reviewAssist?.goalCues?.[item.id])
              )
            : [];
    // 단순 화면 변화를 제외한 검토 장면과 문제 단서가 있는 득점의 합계 계산
    const reviewSceneCount =
        state.kind === "READY"
            ? (state.analysis.reviewAssist?.reviewScenes.filter(
                  (item) => item.kind !== "MOTION_REVIEW"
              ).length ?? 0) + goalStates.filter((item) => item === "ISSUE").length
            : 0;
    // 정상 득점만 존재하는지 확인해 문제 장면 없는 경우 본문 구성을 단순화
    const hasNonGoalCandidate = goalStates.some((item) => item !== "PLAIN");
    // 실패 상태의 분석에서는 보조 검토 장면 폴백을 노출하지 않음
    const failed =
        state.kind === "READY" &&
        (state.analysis.status === "FAILED" ||
            state.analysis.stage === "FAILED" ||
            Boolean(state.analysis.failureCode));
    // 영상 장면과 함께 우측 통합 설명 패널을 표시할 수 있는지 확인
    const hasScenes =
        state.kind === "READY" &&
        ((state.analysis.reviewAssist ? hasNonGoalCandidate : state.analysis.candidates.length > 0) ||
            reviewSceneCount > 0) &&
        !failed;

    // 대기 중 경과 시간 계산과 완료 전환 알림 및 포커스 이동
    React.useEffect(() => {
        if (waiting) {
            wasWaitingRef.current = true;
            setDoneNotice("");
            const started = Date.now();
            const interval = globalThis.setInterval(() => {
                setElapsedSec(Math.floor((Date.now() - started) / 1000));
            }, 1000);
            return () => {
                globalThis.clearInterval(interval);
            };
        }
        setElapsedSec(0);
        if (state.kind === "READY" && wasWaitingRef.current) {
            wasWaitingRef.current = false;
            setDoneNotice("영상 분석이 완료되어 결과 화면으로 전환되었습니다");
            readyHeadingRef.current?.focus();
        }
    }, [state.kind, waiting]);

    // 분석 식별자가 바뀔 때 결과 조회와 후보 준비 상태의 배경 재조회 연결
    React.useEffect(() => {
        // 분석 식별자에 귀속된 결과만 조회하며 브라우저 상태로 판정 조건을 만들지 않음
        // 효과 활성 상태와 재조회 예약 및 현재 요청 취소 제어
        let active = true;
        let timer: ReturnType<typeof globalThis.setTimeout> | null = null;
        let controller = new AbortController();
        let failures = 0;
        let signature = "";
        let lastWaiting = false;
        let shouldPoll = false;
        // 인코딩된 현재 분석 결과 요청 경로
        const endpoint = `/api/analyses/${encodeURIComponent(analysisId)}`;

        // 예약된 배경 재조회 타이머 정리
        const timerEnd = () => {
            // 예약 타이머 존재 확인
            if (timer !== null) {
                // 예약된 배경 재조회 취소
                globalThis.clearTimeout(timer);
                // 타이머 참조 초기화
                timer = null;
            }
        };

        // 배경 재조회 중지 상태를 화면에 반영
        const pollIdle = () => {
            shouldPoll = false;
            // 기존 후보 화면은 유지하고 배경 재조회 표시만 종료
            setState((current) =>
                current.kind === "READY" && current.polling
                    ? { ...current, polling: false }
                    : current
            );
        };

        // 다음 배경 재조회 예약
        const nextPoll = () => {
            // 기존 예약 정리
            timerEnd();
            // 종료된 효과 또는 숨은 탭 예약 차단
            if (!active || !shouldPoll || document.hidden) return;
            // 지정 간격 뒤 배경 재조회 실행
            timer = globalThis.setTimeout(() => {
                // 실행 시점 타이머 참조 초기화
                timer = null;
                // 배경 상태 재조회 실행
                void polling();
            }, POLL_MS);
        };

        // 후보 준비 상태의 배경 결과 재조회
        const polling = async (): Promise<void> => {
            // 종료된 효과나 비활성 탭 요청 차단
            if (!active || document.hidden) return;
            // 이번 재조회 요청의 취소 제어 생성
            controller = new AbortController();
            // 배경 재조회 실패가 기존 1단계 후보 화면을 지우지 않도록 보호
            try {
                // 캐시 없는 최신 분석 결과 요청
                const response = await fetch(endpoint, {
                    cache: "no-store",
                    signal: controller.signal
                });
                // 응답 대기 중 종료된 효과 중단
                if (!active) return;
                // 종료 응답 코드는 즉시 중단하고 대기 중이면 오류 화면으로 전환
                if (TERMINAL_STATUS.has(response.status)) {
                    shouldPoll = false;
                    timerEnd();
                    if (lastWaiting) {
                        setState({ kind: "ERROR", status: response.status });
                    } else {
                        pollIdle();
                    }
                    return;
                }
                // 일시 오류 응답은 예외 경로로 전달
                if (!response.ok) throw new Error(String(response.status));
                // 최신 분석 결과 본문 변환
                const next = (await response.json()) as AnalysisView;
                // 본문 변환 중 종료된 효과 중단
                if (!active) return;
                // 성공 응답으로 연속 오류 횟수 초기화
                failures = 0;
                // 아직 최종 완료 전인지 확인
                const pending = pendingPoll(next);
                lastWaiting = activeJob(next);
                shouldPoll = pending;
                // 경량 상태 서명 비교로 불필요한 재렌더 방지
                const nextSignature = pollSignature(next);
                if (nextSignature !== signature) {
                    // 갱신된 응답 서명과 화면 상태 반영
                    signature = nextSignature;
                    setState({ kind: "READY", analysis: next, polling: pending });
                }
                // 후보 준비 상태가 유지되면 다음 재조회 예약
                if (pending) {
                    nextPoll();
                }
            } catch (error: unknown) {
                // 취소된 요청과 종료된 효과 중단
                if (!active || abortError(error)) return;
                // 연속 일시 오류 횟수 누적
                failures += 1;
                // 허용 상한 미만일 때만 다음 재조회 예약
                if (failures < POLL_ERROR_LIMIT) {
                    nextPoll();
                    return;
                }
                // 허용 상한 도달 시 배경 재조회 중단
                pollIdle();
            }
        };

        // 탭 가시성 변경 시 백그라운드 폴링 중단과 복귀 즉시 갱신
        const visibility = () => {
            if (!active || !shouldPoll) return;
            if (document.hidden) {
                timerEnd();
                return;
            }
            void polling();
        };
        document.addEventListener("visibilitychange", visibility);

        // 분석 식별자 변경 시 이전 결과 화면 초기화
        setState((current) => (current.kind === "LOADING" ? current : { kind: "LOADING" }));
        // 초기 분석 결과 요청 실행
        void fetch(endpoint, { cache: "no-store", signal: controller.signal })
            .then(async (response) => {
                // 오류 응답 중단
                if (!response.ok) throw new StatusError(response.status);
                // 결과 본문 변환
                return response.json() as Promise<AnalysisView>;
            })
            .then((analysis) => {
                // 응답 대기 중 종료된 효과 중단
                if (!active) return;
                // 초기 응답 서명과 배경 재조회 여부 저장
                const pending = pendingPoll(analysis);
                lastWaiting = activeJob(analysis);
                shouldPoll = pending;
                signature = pollSignature(analysis);
                // 결과 화면 상태 저장
                setState({ kind: "READY", analysis, polling: pending });
                // 후보 준비 상태면 배경 재조회 시작
                if (pending) {
                    nextPoll();
                }
            })
            .catch((error: unknown) => {
                // 취소된 요청과 종료된 효과는 상태 변경 생략
                if (!active || abortError(error)) return;
                // 응답 상태 코드를 포함한 조회 실패 상태 저장
                const status = error instanceof StatusError ? error.status : null;
                setState({ kind: "ERROR", status });
            });

        // 화면 종료와 식별자 변경 시 타이머와 이벤트 및 진행 요청 정리
        return () => {
            // 이후 비동기 응답의 상태 변경 차단
            active = false;
            document.removeEventListener("visibilitychange", visibility);
            // 예약된 배경 재조회 취소
            timerEnd();
            // 진행 중인 조회 요청 취소
            controller.abort();
        };
    }, [analysisId, attempt]);

    // 현재 상태에 맞는 분석 결과 화면 반환
    return (
        <div className="result-page">
            {/* 상단 단일 줄 스튜디오 바 표시 */}
            <header className="result-topbar">
                <div className="result-topbar-inner">
                    <div className="result-heading">
                        {/* 서비스 홈 이동 케이리그 로고 표기 */}
                        <a
                            className="result-brand"
                            href="/"
                            aria-label="K리그 판정 보조 홈"
                        >
                            <span className="result-logo-lockup">
                                <img
                                    className="result-brand-logo"
                                    data-testid="site-logo"
                                    src={path(images.brand)}
                                    alt="K LEAGUE"
                                    decoding="async"
                                />
                                <small>Replay Lab</small>
                            </span>
                        </a>
                        <span className="result-divider" aria-hidden="true" />
                        {state.kind === "READY" ? (
                            <>
                                {/* 영상 검토 결과의 페이지 제목 표시 */}
                                <h1 ref={readyHeadingRef} tabIndex={-1}>
                                    영상 검토 결과
                                </h1>
                                {completedOnly && !waiting ? (
                                    // 완료된 분석 요약 상태 문구 표시
                                    <p className="result-status" role="status">
                                        {(state.analysis.evaluatedCount ?? 0) > 0
                                            ? `밀기 규정 평가 ${state.analysis.evaluatedCount}건 · VAR 범위 분석 ${state.analysis.completedScopeCount ?? 0}건${reviewSceneCount > 0 ? ` · 경합·문제 후보 ${reviewSceneCount}건` : ""}`
                                            : reviewSceneCount > 0
                                              ? `경합·문제 후보 ${reviewSceneCount}건`
                                              : state.analysis.reviewAssist &&
                                                  (state.analysis.completedScopeCount ?? 0) > 0 &&
                                                  !hasNonGoalCandidate
                                                ? "표시할 경합·문제 장면 0건"
                                                : (state.analysis.completedScopeCount ?? 0) > 0
                                                  ? `완료된 VAR 범위 분석 ${state.analysis.completedScopeCount}건`
                                                  : `완료된 분석 결과 ${state.analysis.candidates.length}건`}
                                    </p>
                                ) : null}
                            </>
                        ) : (
                            <span className="result-topbar-label">영상 검토 결과</span>
                        )}
                    </div>
                    {/* 우측 홈·규정 아카이브 이동과 새 영상 분석 버튼 표시 */}
                    <div className="result-header-actions">
                        <a href="/archive" className="result-secondary-btn result-archive-link">
                            규정 아카이브
                        </a>
                        <a href="/" className="result-secondary-btn">
                            홈으로
                        </a>
                        <a href="/analyze" className="result-primary-btn">
                            새 영상 분석
                        </a>
                    </div>
                </div>
            </header>
            {/* 분석 완료 전환을 알리는 상시 스크린리더 알림 영역 */}
            <p className="result-sr-only" aria-live="polite">
                {doneNotice}
            </p>
            {state.kind === "LOADING" ? (
                // 분석 결과 조회 상태의 본문 영역 표시
                <main className="result-state" aria-busy="true">
                    <div className="result-state-card is-loading">
                        {/* 결과 불러오는 중의 안내 문구 표시 */}
                        <p>결과 불러오는 중</p>
                    </div>
                </main>
            ) : null}
            {state.kind === "ERROR" ? (() => {
                const copy = errorCopy(state.status);
                const retryable = state.status === null || state.status >= 500;
                return (
                    // 분석 결과 조회 실패 상태의 단일 카드 영역 표시
                    <main className="result-state">
                        <section
                            className="result-state-card"
                            aria-labelledby="result-error-title"
                        >
                            {/* 오류 원인 구분 배지 표시 */}
                            <span className="result-state-badge">{copy.badge}</span>
                            {/* 결과 조회 실패 제목 표시 */}
                            <h1 id="result-error-title">결과를 불러오지 못했습니다</h1>
                            {/* 상태 코드별 원인 및 안내 문구 표시 */}
                            <p className="result-state-desc">{copy.detail}</p>
                            {/* 복구와 이동 버튼 묶음 표시 */}
                            <div className="result-state-actions">
                                <a className="result-primary-btn" href="/analyze">
                                    분석 페이지로 이동
                                </a>
                                {retryable ? (
                                    <button
                                        type="button"
                                        className="result-secondary-btn"
                                        onClick={() => setAttempt((count) => count + 1)}
                                    >
                                        다시 시도
                                    </button>
                                ) : null}
                                <a className="result-secondary-btn" href="/archive">
                                    규정 아카이브
                                </a>
                            </div>
                        </section>
                    </main>
                );
            })() : null}
            {state.kind === "READY" ? (
                // 분석 결과 본문의 본문 영역 표시
                <main className="result-main">
                    {waiting ? (
                        // 직접 결과 주소로 진입한 미완료 작업의 단일 대기 화면 표시
                        <div className="result-wait-wrap">
                            <section
                                className="enriching-wait"
                                aria-label="분석 진행 상태"
                            >
                                <span className="enriching-badge">
                                    <span className="enriching-dot" aria-hidden="true" />
                                    {waitLabel(state.analysis)} · {waitPercent(state.analysis)}%
                                </span>
                                <h2>영상을 분석하고 있습니다</h2>
                                <progress
                                    className="enriching-progress"
                                    value={Math.max(6, waitPercent(state.analysis))}
                                    max={100}
                                    aria-label="분석 진행률"
                                />
                                <p className="enriching-meta">
                                    {elapsedSec > 0 ? `${elapsedText(elapsedSec)} · ` : ""}
                                    이 페이지를 닫아도 24시간 내 같은 브라우저 주소로 다시 열 수 있습니다
                                </p>
                                <p aria-live="polite">
                                    {state.polling
                                        ? "전체 정밀 분석이 끝나면 최종 결과 화면으로 자동 전환됩니다"
                                        : "자동 갱신이 중단되었습니다 · 아래 버튼으로 다시 시도해 주세요"}
                                </p>
                                {!state.polling ? (
                                    <button
                                        type="button"
                                        className="result-secondary-btn"
                                        onClick={() => setAttempt((count) => count + 1)}
                                    >
                                        자동 갱신 다시 시도
                                    </button>
                                ) : null}
                            </section>
                        </div>
                    ) : (
                        <>
                            {!completedOnly ? (
                                <div className="result-legacy-status">
                                    {/* 파이프라인 처리 결과의 안내 문구 표시 */}
                                    <p role="status">
                                        {state.analysis.diagnostics
                                            ? `인식된 장면 ${state.analysis.diagnostics.recognizedEventCount}건`
                                            : `후보 ${state.analysis.candidates.length}건`}{" "}
                                        · 파이프라인 처리 결과
                                    </p>
                                    {state.analysis.diagnostics ? (
                                        <p>현재 코너킥 장면 인식 범위</p>
                                    ) : null}
                                    {!state.analysis.diagnostics && state.analysis.filterSummary ? (
                                        // 필터 요약 건수 안내 문구 표시
                                        <p>
                                            규정 필터 확인 {state.analysis.filterSummary.checkedCount}
                                            건 · 재개 장면 관찰{" "}
                                            {state.analysis.filterSummary.observedCount ?? 0}건 ·
                                            검토 규정 연결{" "}
                                            {state.analysis.filterSummary.applicableCount ?? 0}건 ·
                                            근거 부족{" "}
                                            {state.analysis.filterSummary.undeterminedCount}건 ·
                                            유효하지 않은 구간 제외{" "}
                                            {state.analysis.filterSummary.excludedCount}건
                                        </p>
                                    ) : null}
                                    {/* 파이프라인 처리 결과 경계 안내 문구 표시 */}
                                    <p>
                                        영상에서 추출한 장면과 규정 검토 조건입니다. 장면 인식은 규정
                                        준수나 파울 판정을 의미하지 않습니다
                                    </p>
                                </div>
                            ) : null}
                            {/* 장면별 영상 재생과 우측 설명·규정 가이드 통합 표시 */}
                            <SceneView
                                key={analysisId}
                                analysis={state.analysis}
                                assist={cleanReviewAssist}
                            />
                            {!hasScenes && !failed && cleanReviewAssist ? (
                                // 표시할 장면이 없을 때만 하단에 규정 가이드를 단독 표시
                                <AssistPanel
                                    analysisId={analysisId}
                                    assist={cleanReviewAssist}
                                    hideMotionNoise
                                />
                            ) : null}
                            {!completedOnly && state.analysis.diagnostics ? (
                                // 처리 진단의 내용 구역 표시
                                <section aria-label="처리 진단">
                                    {/* 처리 진단의 구역 제목 표시 */}
                                    <h2>처리 진단</h2>
                                    {/* 사건 종류를 인식하지 못한 내부 후보 건의 안내 문구 표시 */}
                                    <p>
                                        사건 종류를 인식하지 못한 내부 후보{" "}
                                        {state.analysis.diagnostics.rawProposalCount}건
                                    </p>
                                    {/* 유효하지 않은 처리 결과 건의 안내 문구 표시 */}
                                    <p>
                                        유효하지 않은 처리 결과{" "}
                                        {state.analysis.diagnostics.invalidOutputCount}건
                                    </p>
                                    {/* 분석 결과의 안내 문구 표시 */}
                                    <p>
                                        내부 후보는 사건 종류가 확인되지 않은 처리 기록이며 정상
                                        플레이나 파울 없음 판정이 아닙니다
                                    </p>
                                </section>
                            ) : null}
                        </>
                    )}
                </main>
            ) : null}
            {/* 공통 푸터 표시 */}
            <Footer />
        </div>
    );
}
