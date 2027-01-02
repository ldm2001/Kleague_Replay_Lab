// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import * as React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CaseSlider } from "./index.js";

// 항목목록 시험용 4개 항목 목록 준비
const items = [
    { title: "파울", text: "접촉과 강도를 확인합니다", tone: "blue", image: "/foul.jpg" },
    { title: "핸드볼", text: "공과 팔의 위치를 확인합니다", tone: "red", image: "/handball.jpg" },
    { title: "차징과 터치", text: "경합과 마지막 터치를 확인합니다", tone: "green", image: "/charging.webp" },
    { title: "득점 취소", text: "득점 직전 상황을 확인합니다", tone: "violet", image: "/goal.jpg" },
] as const;

describe("CaseSlider", () => {
    afterEach(() => {
        // 테스트 문서 구조 정리
        cleanup();
    });

    it("fixed four-card grid without arrow buttons", () => {
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(<CaseSlider items={items} />);

        // 네 개의 카드가 고정 목록으로 모두 표시되고 이동 버튼이 없는지 확인
        expect(screen.getAllByRole("listitem")).toHaveLength(4);
        expect(screen.getByRole("heading", { name: "파울" })).toBeInTheDocument();
        expect(screen.getByRole("heading", { name: "핸드볼" })).toBeInTheDocument();
        expect(screen.getByRole("heading", { name: "차징과 터치" })).toBeInTheDocument();
        expect(screen.getByRole("heading", { name: "득점 취소" })).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "이전 검토 범위" })).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "다음 검토 범위" })).not.toBeInTheDocument();
        expect(screen.queryAllByRole("button")).toHaveLength(0);
    });
});
