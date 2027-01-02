"use client";

// 화면 구성에 필요한 기능과 공유 자료 형식 읽음
import * as React from "react";
import Link from "next/link";
import { images, path } from "../../assets/image";
import "./style.css";

// 랜딩과 분석 및 아카이브 화면을 구분할 헤더 모드 정의
type HeaderMode = "landing" | "analysis" | "archive";

// 랜딩 헤더에서 모달로 여는 안내 항목 식별자 정의
export type LandingInfoId = "tech" | "services" | "rules" | "cases";

// 랜딩 헤더 안내 버튼 목록 생성
const landingInfoItems: readonly Readonly<{ id: LandingInfoId; label: string }>[] = [
    { id: "tech", label: "기술 소개" },
    { id: "services", label: "분석 기능" },
    { id: "rules", label: "규정" },
    { id: "cases", label: "검토 범위" }
];

// 화면 구성에 필요한 읽기 전용 입력 속성 형식 정의
type Props = Readonly<{
    mode: HeaderMode;
    activeInfo?: LandingInfoId | null;
    onSelectInfo?: (id: LandingInfoId) => void;
    onBrandClick?: () => void;
}>;

// 화면 종류별 헤더 반환
export function Header({ mode, activeInfo = null, onSelectInfo, onBrandClick }: Props) {
    // 랜딩 모드 확인
    const landing = mode === "landing";
    // 아카이브 모드 확인
    const archive = mode === "archive";
    // 헤더 참조
    const header = React.useRef<HTMLElement>(null);

    // 스크롤 상태 연결
    React.useEffect(() => {
        // 랜딩 화면에서만 스크롤 상태 연결
        if (!landing) return;
        // 예약된 화면 갱신 식별자
        let frame = 0;

        // 헤더 스크롤 상태 반영
        const viewport = () => {
            // 실행한 화면 갱신 예약 식별자 초기화
            frame = 0;
            // 헤더 요소가 연결되어 있으면 스크롤 상태 반영
            if (header.current) header.current.dataset.scrolled = String(globalThis.scrollY > 1);
        };

        // 스크롤 이벤트를 다음 프레임으로 묶기
        const scrollState = () => {
            // 중복 예약 없이 다음 화면 갱신 시점에 스크롤 반영 예약
            if (frame === 0) frame = globalThis.requestAnimationFrame(viewport);
        };
        // 현재 스크롤 위치를 즉시 화면에 반영
        viewport();
        // 스크롤을 막지 않는 방식으로 위치 변경 감지 연결
        globalThis.addEventListener("scroll", scrollState, { passive: true });
        // 이벤트 해제와 예약 취소
        return () => {
            // 화면 종료 후 남지 않도록 스크롤 감지 연결 해제
            globalThis.removeEventListener("scroll", scrollState);
            // 남아 있는 화면 갱신 예약 취소
            if (frame !== 0) globalThis.cancelAnimationFrame(frame);
        };
    }, [landing]);

    // 브랜드 로고 내부 표시 구성
    const brandLockup = (
        <span className="site-logo-lockup">
            {landing ? (
                <>
                    {/* 밝은 리그 로고 이미지 표시 */}
                    <img
                        className="site-logo site-logo-light"
                        data-testid="site-logo"
                        src={path(images.brandLight)}
                        alt="K LEAGUE"
                        decoding="async"
                    />
                    {/* 어두운 리그 로고 이미지 표시 */}
                    <img
                        className="site-logo site-logo-dark"
                        src={path(images.brand)}
                        alt=""
                        aria-hidden="true"
                        decoding="async"
                    />
                </>
            ) : (
                // 리그 로고 이미지 표시
                <img
                    className="site-logo"
                    data-testid="site-logo"
                    src={path(images.brand)}
                    alt="K LEAGUE"
                    decoding="async"
                />
            )}
            {/* 상단 메뉴의 보조 문구 표시 */}
            <small>Replay Lab</small>
        </span>
    );

    // 헤더 화면 구성 반환
    return (
        <header
            ref={header}
            className={landing ? "site-header" : "analysis-topbar"}
            data-scrolled="false"
        >
            {landing ? (
                <a
                    className="site-brand"
                    href="#top"
                    aria-label="K리그 판정 보조 홈"
                    onClick={
                        onBrandClick
                            ? (event) => {
                                  // 해시 이동 대신 열린 안내 창 닫기 실행
                                  event.preventDefault();
                                  onBrandClick();
                              }
                            : undefined
                    }
                >
                    {brandLockup}
                </a>
            ) : (
                <Link className="site-brand" href="/" aria-label="K리그 판정 보조 홈">
                    {brandLockup}
                </Link>
            )}

            {landing ? (
                <nav className="site-nav" aria-label="주요 메뉴">
                    {landingInfoItems.map((item) => {
                        // 현재 선택된 안내 창 여부 확인
                        const active = activeInfo === item.id;
                        return (
                            <button
                                key={item.id}
                                type="button"
                                className={active ? "site-nav-btn is-active" : "site-nav-btn"}
                                aria-haspopup="dialog"
                                aria-expanded={active}
                                aria-controls={active ? "landing-info-dialog" : undefined}
                                onClick={() => onSelectInfo?.(item.id)}
                            >
                                {item.label}
                            </button>
                        );
                    })}
                    {/* 규정 아카이브 이동 링크 표시 */}
                    <Link className="site-nav-archive" href="/archive">
                        규정 아카이브
                    </Link>
                </nav>
            ) : (
                <nav className="analysis-actions" aria-label="페이지 이동">
                    {archive ? (
                        // 현재 페이지 재로딩을 막는 비링크 위치 표시
                        <span className="analysis-current" aria-current="page">
                            규정 아카이브
                        </span>
                    ) : (
                        // 규정 아카이브 이동 링크 표시
                        <Link className="analysis-back" href="/archive">
                            규정 아카이브
                        </Link>
                    )}
                    {/* 홈 화면 복귀 링크 표시 */}
                    <Link className="analysis-back" href="/">
                        홈으로
                    </Link>
                </nav>
            )}
        </header>
    );
}
