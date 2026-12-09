// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import * as React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { archiveAssist } from "../../bootstrap/archive";
import { ArchiveView } from "./index";

describe("ArchiveView", () => {
    afterEach(() => {
        // 이전 시험에서 렌더링한 화면 정리
        cleanup();
    });

    it("renders official precedents and dual-edition IFAB guides independently of video upload", () => {
        // 독립 아카이브 화면 렌더링
        render(<ArchiveView assist={archiveAssist()} />);
        // 페이지 제목과 분석 이동 링크 확인
        expect(
            screen.getByRole("heading", { name: "판정 일관성 아카이브" })
        ).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "영상 분석하기" })).toHaveAttribute(
            "href",
            "/analyze"
        );
        // 기본 탭에서 공식 판례 확인 후 규정 기준 탭 전환 확인
        expect(screen.getByText("경합 과정 팔 가격 장면")).toBeInTheDocument();
        fireEvent.click(screen.getByRole("tab", { name: "규정 체크 기준" }));
        expect(
            screen.getByRole("region", { name: "IFAB 2025-26 기준 조항" })
        ).toBeInTheDocument();
        expect(
            screen.getByRole("region", { name: "IFAB 2026-27 기준 조항" })
        ).toBeInTheDocument();
    });
});
