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

    it("prefixes landing hash links with root slash", () => {
        // 푸터 렌더링
        render(<Footer />);
        // 모든 푸터 링크의 주소 수집
        const links = screen.getAllByRole("link");
        const hrefs = links.map((link) => link.getAttribute("href") ?? "");

        // 하위 경로에서도 동작하도록 맨 앞이 해시 단독인 링크가 없음 확인
        expect(hrefs.some((href) => href.startsWith("#"))).toBe(false);
        expect(hrefs).toEqual(
            expect.arrayContaining(["/#solutions", "/#rules", "/#cases", "/#top", "/analyze"])
        );
    });
});
