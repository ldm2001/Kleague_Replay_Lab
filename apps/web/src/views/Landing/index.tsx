"use client";

// 화면 구성에 필요한 기능과 공유 자료 형식 읽음
import * as React from "react";
import { CaseSlider } from "../../components/CaseSlider";
import { Header, type LandingInfoId } from "../../components/Header";
import { SolutionDeck } from "../../components/SolutionDeck";
import { images, path } from "../../assets/image";
import "./style.css";

// 분석 기능 카드 데이터
const services = [
    { title: "판정 후보 탐지", text: "파울과 핸드볼과 차징과 득점 취소 장면을 후보로 모읍니다." },
    {
        title: "IFAB와 K리그 요강 대조",
        text: "검증된 대회 출처에 맞는 규정 판본을 대조하고 미확인 판본은 함께 병기합니다.",
    },
    { title: "근거 프레임과 클립", text: "장면 전후의 실제 영상을 결과와 함께 보여줍니다." },
    { title: "낮은 확신도 표시", text: "판단이 어려운 장면을 숨기지 않고 확인 대상으로 남깁니다." },
    { title: "VAR 검토 범위", text: "검토 범주와 문턱과 절차를 분리해 설명합니다." },
    { title: "영상 한계 기록", text: "각도와 속도와 누락 장면을 근거의 한계로 표시합니다." },
] as const;

// 검토 범위 카드 데이터
const cases = [
    {
        // 카드 제목 연결
        title: "파울",
        // 카드 설명 연결
        text: "접촉과 강도와 정상 속도 장면을 확인합니다.",
        // 카드 색상 구분 연결
        tone: "blue",
        // 카드 이미지 주소 연결
        image: images.review.foul,
    },
    {
        // 카드 제목 연결
        title: "핸드볼",
        // 카드 설명 연결
        text: "공의 접촉과 팔의 위치와 의도 판단을 분리합니다.",
        // 카드 색상 구분 연결
        tone: "red",
        // 카드 이미지 주소 연결
        image: images.review.handball,
    },
    {
        // 카드 제목 연결
        title: "차징과 터치",
        // 카드 설명 연결
        text: "경합 과정과 마지막 터치를 시간순으로 보여줍니다.",
        // 카드 색상 구분 연결
        tone: "green",
        // 카드 이미지 주소 연결
        image: images.review.charging,
    },
    {
        // 카드 제목 연결
        title: "득점 취소",
        // 카드 설명 연결
        text: "득점 직전 반칙과 VAR 검토 가능성을 대조합니다.",
        // 카드 색상 구분 연결
        tone: "violet",
        // 카드 이미지 주소 연결
        image: images.review.goal,
    },
] as const;

// 결과 읽기 순서 데이터
const help = [
    { number: "01", title: "영상 사실", text: "무엇이 실제로 보이는지 먼저 확인" },
    { number: "02", title: "규정 조건", text: "해당 장면에 적용되는 조항 확인" },
    { number: "03", title: "확신도와 한계", text: "판단 가능한 범위와 불확실성 표시" },
    { number: "04", title: "판정 결과 읽기", text: "관측 판정과 규정 적용 결과를 비교" },
] as const;

// 안내 창 항목별 제목과 설명 사전 생성
const modalMeta: Readonly<Record<LandingInfoId, Readonly<{ title: string; description: string }>>> = {
    tech: {
        title: "어떻게 분석하나요?",
        description:
            "하이라이트 영상 한 편을 올리면 영상·음향·경기장 좌표·규정 엔진이 4단계로 협력해 확인이 필요한 장면을 추려냅니다.",
    },
    services: {
        title: "주요 분석 기능",
        description: "판정 확인에 필요한 기능을 하나의 흐름으로 연결합니다.",
    },
    rules: {
        title: "판정 근거를 한눈에 보기",
        description: "결과를 읽는 순서를 고정해 장면과 규정의 차이를 놓치지 않습니다.",
    },
    cases: {
        title: "주요 검토 범위",
        description: "확정 판정이 아니라 영상과 규정에 기반한 보조 의견을 제공합니다.",
    },
};

// 랜딩 화면 구성 반환
export function LandingView() {
    // 현재 열린 안내 창 식별자 상태 관리
    const [activeInfo, setActiveInfo] = React.useState<LandingInfoId | null>(null);
    // 창을 연 요소 참조 보관
    const openerRef = React.useRef<HTMLElement | null>(null);
    // 열린 안내 창 참조 보관
    const dialogRef = React.useRef<HTMLElement | null>(null);
    // 안내 창 본문 스크롤 영역 참조 보관
    const bodyRef = React.useRef<HTMLDivElement | null>(null);
    // 이전 열림 상태 보관
    const wasOpenRef = React.useRef(false);

    // 지정 안내 창 열기 처리
    const openInfo = React.useCallback(
        (id: LandingInfoId) => {
            // 처음 열릴 때만 포커스를 복원할 버튼 보관
            if (activeInfo === null && document.activeElement instanceof HTMLElement) {
                openerRef.current = document.activeElement;
            }
            setActiveInfo(id);
        },
        [activeInfo]
    );

    // 열린 안내 창 닫기 처리
    const closeInfo = React.useCallback(() => {
        setActiveInfo(null);
    }, []);

    // 창 열림 상태에 따른 포커스와 키보드 및 배경 스크롤 제어
    React.useEffect(() => {
        if (activeInfo !== null) {
            if (!wasOpenRef.current) {
                wasOpenRef.current = true;
                dialogRef.current?.focus();
            }
            if (bodyRef.current) bodyRef.current.scrollTop = 0;
            document.body.classList.add("landing-modal-open");
            const onKeyDown = (event: KeyboardEvent) => {
                if (event.key === "Escape") closeInfo();
            };
            globalThis.addEventListener("keydown", onKeyDown);
            return () => {
                document.body.classList.remove("landing-modal-open");
                globalThis.removeEventListener("keydown", onKeyDown);
            };
        }
        if (wasOpenRef.current) {
            wasOpenRef.current = false;
            openerRef.current?.focus();
        }
    }, [activeInfo, closeInfo]);

    // 현재 선택된 안내 창 제목과 설명 조회
    const current = activeInfo ? modalMeta[activeInfo] : null;

    // 전체 화면 영웅 랜딩과 헤더 안내 창 구성 반환
    return (
        <div className="site-shell is-landing-only">
            {/* 공통 헤더 표시 */}
            <Header
                mode="landing"
                activeInfo={activeInfo}
                onSelectInfo={openInfo}
                onBrandClick={closeInfo}
            />

            {/* 단일 전체 화면 영웅 영역 표시 */}
            <main>
                <section className="hero" id="top" aria-labelledby="hero-title">
                    {/* 첫 화면 배경 이미지 표시 */}
                    <img
                        className="hero-art"
                        data-testid="hero-art"
                        // 표시할 영상이나 이미지 주소 연결
                        src={path(images.hero)}
                        // 이미지를 볼 수 없을 때 사용할 설명 연결
                        alt=""
                        // 장식 요소를 보조 기술의 읽기 대상에서 제외
                        aria-hidden="true"
                        // 이미지 해독으로 화면 갱신이 막히지 않도록 지정
                        decoding="async"
                        // 첫 화면 핵심 이미지의 읽기 우선순위 지정
                        fetchPriority="high"
                    />
                    {/* 영웅 제목과 핵심 시작 버튼 묶음 표시 */}
                    <div className="hero-copy">
                        <h1 id="hero-title">
                            경기 판정의
                            <br /> <span>새로운 근거를 열다</span>
                        </h1>
                        <p>
                            하이라이트 영상 속 판정 장면을 찾고
                            <br />
                            영상 근거와 IFAB와 K리그 규정을 함께 확인합니다.
                        </p>
                        <a className="hero-cta" href="/analyze">
                            영상 분석 시작하기 <span aria-hidden="true">→</span>
                        </a>
                    </div>
                </section>
            </main>

            {activeInfo && current ? (
                <div
                    className="landing-modal-backdrop"
                    onClick={(event) => {
                        // 배경 영역 직접 클릭 시 창 닫기 실행
                        if (event.target === event.currentTarget) closeInfo();
                    }}
                >
                    <section
                        ref={dialogRef}
                        id="landing-info-dialog"
                        className="landing-modal"
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="landing-modal-title"
                        tabIndex={-1}
                    >
                        {/* 선택된 안내 항목 제목과 닫기 버튼 상단 바 표시 */}
                        <div className="landing-modal-header">
                            <div className="landing-modal-heading">
                                <h2 id="landing-modal-title">{current.title}</h2>
                                <p>{current.description}</p>
                            </div>
                            <button
                                type="button"
                                className="landing-modal-close"
                                aria-label="창 닫기"
                                onClick={closeInfo}
                            >
                                <svg
                                    width="18"
                                    height="18"
                                    viewBox="0 0 18 18"
                                    fill="none"
                                    aria-hidden="true"
                                >
                                    <path
                                        d="M4.5 4.5L13.5 13.5M13.5 4.5L4.5 13.5"
                                        stroke="currentColor"
                                        strokeWidth="2"
                                        strokeLinecap="round"
                                    />
                                </svg>
                            </button>
                        </div>

                        {/* 선택된 안내 항목 본문 스크롤 영역 표시 */}
                        <div ref={bodyRef} className="landing-modal-body">

                            {activeInfo === "tech" ? <SolutionDeck /> : null}

                            {activeInfo === "services" ? (
                                <div className="service-grid">
                                    {services.map((service, index) => (
                                        <article className="service-item" key={service.title}>
                                            <span className="service-icon" aria-hidden="true">
                                                {String(index + 1).padStart(2, "0")}
                                            </span>
                                            <div>
                                                <h3>{service.title}</h3>
                                                <p>{service.text}</p>
                                            </div>
                                        </article>
                                    ))}
                                </div>
                            ) : null}

                            {activeInfo === "rules" ? (
                                <div className="help-grid">
                                    {help.map((item) => (
                                        <article key={item.number}>
                                            <strong>{item.number}</strong>
                                            <h3>{item.title}</h3>
                                            <p>{item.text}</p>
                                        </article>
                                    ))}
                                </div>
                            ) : null}

                            {activeInfo === "cases" ? (
                                <CaseSlider
                                    items={cases.map((item) => ({
                                        ...item,
                                        image: path(item.image),
                                    }))}
                                />
                            ) : null}
                        </div>

                        {/* 하단 규정 아카이브와 분석 시작 이동 바 표시 */}
                        <div className="landing-modal-footer">
                            <a className="landing-modal-archive" href="/archive">
                                IFAB 규정 아카이브 보기
                            </a>
                            <a className="landing-modal-cta" href="/analyze">
                                영상 분석 시작하기
                            </a>
                        </div>
                    </section>
                </div>
            ) : null}
        </div>
    );
}
