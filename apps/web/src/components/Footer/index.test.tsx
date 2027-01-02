// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import * as React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Footer } from "./index.js";

describe("Footer", () => {
    afterEach(() => {
        // 이전 시험에서 렌더링한 화면 정리
        cleanup();
    });

    it("renders minimal brand summary and copyright without menu links", () => {
        // 푸터 렌더링
        render(<Footer />);
        // 서비스 이름과 설명 및 안내 문구와 저작권 표기 확인
        expect(screen.getByText("K LEAGUE Replay Lab")).toBeInTheDocument();
        expect(
            screen.getByText("영상 근거와 공개 규정을 비교하는 판정 보조 시스템")
        ).toBeInTheDocument();
        expect(screen.getByText("공식 판정이 아닌 기술적 보조 의견입니다")).toBeInTheDocument();
        expect(screen.getByText("Copyright © Lee Dong Min. All Rights Reserved.")).toBeInTheDocument();
        // 불필요한 메뉴 내비게이션과 링크가 제거됐는지 확인
        expect(screen.queryByRole("navigation", { name: "푸터 메뉴" })).not.toBeInTheDocument();
        expect(screen.queryAllByRole("link")).toHaveLength(0);
    });
});
