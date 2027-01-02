// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import * as React from "react";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LandingView } from "./index.js";

describe("LandingView", () => {
    afterEach(() => {
        // 테스트 문서 구조 정리
        cleanup();
    });

    it("renders full-screen hero without scrolling sections or footer", () => {
        // 랜딩 화면 렌더링
        render(<LandingView />);

        // 랜딩 이미지 자산 존재 확인
        expect(existsSync(resolve("apps/web/src/assets/image/hero/kleague-ball.jpg"))).toBe(true);
        expect(existsSync(resolve("apps/web/src/assets/image/review/foul.jpg"))).toBe(true);
        expect(existsSync(resolve("apps/web/src/assets/image/review/handball.jpg"))).toBe(true);
        expect(existsSync(resolve("apps/web/src/assets/image/review/charging.webp"))).toBe(true);
        expect(existsSync(resolve("apps/web/src/assets/image/review/goal.jpg"))).toBe(true);
        expect(existsSync(resolve("apps/web/src/assets/image/brand/kleague-logo.png"))).toBe(true);
        expect(existsSync(resolve("apps/web/src/assets/image/brand/kleague-logo-light.png"))).toBe(
            true
        );

        // 첫 화면 핵심 제목과 로고 및 주요 이동 링크 확인
        expect(
            screen.getByRole("heading", { name: "경기 판정의 새로운 근거를 열다" })
        ).toBeInTheDocument();
        expect(screen.getByTestId("hero-art")).toHaveAttribute(
            "src",
            "/apps/web/src/assets/image/hero/kleague-ball.jpg"
        );
        expect(screen.getByTestId("site-logo")).toHaveAttribute(
            "src",
            "/apps/web/src/assets/image/brand/kleague-logo-light.png"
        );
        expect(screen.getByRole("link", { name: "영상 분석 시작하기" })).toHaveAttribute(
            "href",
            "/analyze"
        );
        expect(screen.getByRole("link", { name: "규정 아카이브" })).toHaveAttribute(
            "href",
            "/archive"
        );

        // 하단 섹션과 푸터 및 부동 도구 미노출 확인
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(screen.queryByRole("contentinfo")).not.toBeInTheDocument();
        expect(
            screen.queryByText("Copyright © Lee Dong Min. All Rights Reserved.")
        ).not.toBeInTheDocument();
        expect(screen.queryByRole("link", { name: "맨 위로" })).not.toBeInTheDocument();
        expect(screen.queryByRole("link", { name: "기술 소개로 이동" })).not.toBeInTheDocument();
        expect(screen.queryByRole("link", { name: "분석 시작" })).not.toBeInTheDocument();
    });

    it("opens each info modal from header buttons without in-modal tab switcher", () => {
        // 랜딩 화면 렌더링
        render(<LandingView />);

        // 기술 소개 모달 열기 확인
        fireEvent.click(screen.getByRole("button", { name: "기술 소개" }));
        let dialog = screen.getByRole("dialog");
        expect(
            within(dialog).queryByRole("group", { name: "안내 항목 전환" })
        ).not.toBeInTheDocument();
        expect(within(dialog).getByRole("heading", { name: "어떻게 분석하나요?" })).toBeInTheDocument();
        expect(within(dialog).getByText("RT-DETR")).toBeInTheDocument();
        expect(within(dialog).getByText(/검증된 대회/)).toBeInTheDocument();
        expect(dialog).not.toHaveTextContent(/경기 날짜|업로드 날짜/);

        // 닫기 버튼 클릭으로 창 종료 확인
        fireEvent.click(within(dialog).getByRole("button", { name: "창 닫기" }));
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

        // 헤더 분석 기능 버튼으로 단독 모달 열기 확인
        fireEvent.click(screen.getByRole("button", { name: "분석 기능" }));
        dialog = screen.getByRole("dialog");
        expect(within(dialog).getByRole("heading", { name: "주요 분석 기능" })).toBeInTheDocument();
        expect(within(dialog).getByText("판정 후보 탐지")).toBeInTheDocument();
        expect(within(dialog).getByText("IFAB와 K리그 요강 대조")).toBeInTheDocument();
        fireEvent.click(within(dialog).getByRole("button", { name: "창 닫기" }));
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

        // 헤더 규정 버튼으로 단독 모달 열기 확인
        fireEvent.click(screen.getByRole("button", { name: "규정" }));
        dialog = screen.getByRole("dialog");
        expect(
            within(dialog).getByRole("heading", { name: "판정 근거를 한눈에 보기" })
        ).toBeInTheDocument();
        expect(within(dialog).getByText("판정 결과 읽기")).toBeInTheDocument();
        fireEvent.click(within(dialog).getByRole("button", { name: "창 닫기" }));
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

        // 헤더 검토 범위 버튼으로 단독 모달 열기와 4개 예시 이미지 확인
        fireEvent.click(screen.getByRole("button", { name: "검토 범위" }));
        dialog = screen.getByRole("dialog");
        expect(within(dialog).getByRole("heading", { name: "주요 검토 범위" })).toBeInTheDocument();
        expect(within(dialog).getByRole("img", { name: "파울 판정 예시" })).toHaveAttribute(
            "src",
            "/apps/web/src/assets/image/review/foul.jpg"
        );
        expect(within(dialog).getByRole("img", { name: "핸드볼 판정 예시" })).toHaveAttribute(
            "src",
            "/apps/web/src/assets/image/review/handball.jpg"
        );
        expect(within(dialog).getByRole("img", { name: "차징과 터치 판정 예시" })).toHaveAttribute(
            "src",
            "/apps/web/src/assets/image/review/charging.webp"
        );
        expect(within(dialog).getByRole("img", { name: "득점 취소 판정 예시" })).toHaveAttribute(
            "src",
            "/apps/web/src/assets/image/review/goal.jpg"
        );
        expect(
            within(dialog).queryByRole("link", { name: "분석 흐름 보기" })
        ).not.toBeInTheDocument();

        // Escape 키 입력으로 창 종료 확인
        fireEvent.keyDown(document, { key: "Escape" });
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
});
