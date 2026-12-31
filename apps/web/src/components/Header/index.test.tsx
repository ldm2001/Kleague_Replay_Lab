// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Header } from "./index.js";

describe("Header", () => {
    afterEach(() => {
        // 테스트 문서 구조과 모형 정리
        cleanup();
        // 시험도구 모의동작복원 결과 처리 수행
        vi.restoreAllMocks();
    });

    it("compact header on scroll", () => {
        // 애니메이션 프레임 모형 구성
        vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((callback) => {
            // 애니메이션 프레임 콜백을 시작 시각으로 호출
            callback(0);
            // 1 반환
            return 1;
        });
        // 랜딩 헤더 렌더링
        render(<Header mode="landing" />);
        // 시험자료 시험용 시험자료 요소조회 결과 준비
        const header = document.querySelector(".site-header");
        // 질의 반환값의 지정 속성 적용 확인
        expect(header).toHaveAttribute("data-scrolled", "false");

        // 객체 결과 처리 수행
        Object.defineProperty(globalThis, "scrollY", { configurable: true, value: 120 });
        // 스크롤 이벤트 전달
        globalThis.dispatchEvent(new Event("scroll"));

        // 질의 반환값의 지정 속성 적용 확인
        expect(header).toHaveAttribute("data-scrolled", "true");
    });

    it("keeps archive navigation reachable on mobile widths", () => {
        // 랜딩 모드 헤더의 판례 아카이브 링크와 모바일 표시 클래스 확인
        const { unmount } = render(<Header mode="landing" />);
        const landingArchive = screen.getByRole("link", { name: "판례 아카이브" });
        expect(landingArchive).toHaveAttribute("href", "/archive");
        expect(landingArchive).toHaveClass("site-nav-archive");
        unmount();

        // 분석 모드 헤더에서도 판례 아카이브 이동 링크 노출 확인
        render(<Header mode="analysis" />);
        expect(screen.getByRole("link", { name: "판례 아카이브" })).toHaveAttribute(
            "href",
            "/archive"
        );

        // 700px 이하 모바일 미디어 쿼리에서 전체 내비게이션 숨김 해제 확인
        const css = readFileSync(resolve("apps/web/src/components/Header/style.css"), "utf8");
        const mobileBlock = css.slice(css.indexOf("@media (max-width: 700px)"));
        expect(mobileBlock).not.toMatch(/\.site-nav\s*\{[^}]*display:\s*none/);
        expect(mobileBlock).toContain(".site-nav-archive");
    });
});
