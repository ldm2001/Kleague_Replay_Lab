// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import * as React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DUAL_EDITION_NOTICE } from "@replay/rule-data";
import { archiveAssist } from "../../bootstrap/archive";
import { ArchiveView } from "./index";

describe("ArchiveView", () => {
    afterEach(() => {
        // 이전 시험에서 렌더링한 화면과 주소 상태 정리
        cleanup();
        globalThis.history.replaceState(null, "", "/");
    });

    it("renders dedicated archive reference layout without precedents or PDF links", () => {
        // 독립 규정 아카이브 화면 렌더링
        render(<ArchiveView assist={archiveAssist()} />);
        // 건너뛰기 링크와 내비게이션 랜드마크 및 비링크 현재 페이지 표기 확인
        expect(screen.getByRole("link", { name: "본문으로 건너뛰기" })).toHaveAttribute(
            "href",
            "#archive-main"
        );
        expect(screen.getByRole("navigation", { name: "페이지 이동" })).toBeInTheDocument();
        expect(screen.queryByRole("link", { name: "규정 아카이브" })).not.toBeInTheDocument();
        expect(screen.getByText("규정 아카이브")).toHaveAttribute("aria-current", "page");
        // 페이지 제목과 상·하단 분석 이동 링크 확인
        expect(screen.getByRole("heading", { name: "IFAB 규정 아카이브" })).toBeInTheDocument();
        const analyzeLinks = screen.getAllByRole("link", { name: "영상 분석하기" });
        expect(analyzeLinks.length).toBe(2);
        expect(analyzeLinks.every((link) => link.getAttribute("href") === "/analyze")).toBe(true);
        // 공식 판례 및 PDF 링크 미노출 확인
        expect(screen.queryByRole("tab", { name: /K리그 공식 판례/ })).not.toBeInTheDocument();
        expect(screen.queryByText("경합 과정 팔 가격 장면")).not.toBeInTheDocument();
        expect(screen.queryByText(/협회 공식 결론/)).not.toBeInTheDocument();
        expect(screen.queryByText(/원문 PDF/)).not.toBeInTheDocument();
        expect(document.querySelectorAll('a[href*="downloads.theifab.com"]')).toHaveLength(0);
        // 병기 안내와 두 판본 조항 영역 및 전용 푸터 문구 확인
        expect(screen.getByText(DUAL_EDITION_NOTICE)).toBeInTheDocument();
        expect(
            screen.getByRole("region", { name: "IFAB 2025-26 기준 조항" })
        ).toBeInTheDocument();
        expect(
            screen.getByRole("region", { name: "IFAB 2026-27 기준 조항" })
        ).toBeInTheDocument();
        expect(
            screen.getByText("공개 IFAB 경기규칙 인용 참고 자료이며 공식 판정이 아닙니다")
        ).toBeInTheDocument();
        // 반칙 여부 3개 소그룹 분리와 기본 접힘 상태 확인
        expect(screen.getByRole("heading", { name: "제재 수위 4단계" })).toBeInTheDocument();
        expect(screen.getByRole("heading", { name: "주요 반칙 유형" })).toBeInTheDocument();
        expect(screen.getByRole("heading", { name: "영상 확인 기준" })).toBeInTheDocument();
        expect(document.querySelectorAll("details.archive-clause-details[open]")).toHaveLength(0);
    });

    it("supports expandable clauses, provenance separation, tablist keyboard nav, and URL sync", () => {
        // 독립 규정 아카이브 화면 렌더링
        render(<ArchiveView assist={archiveAssist()} />);
        // 전체 원문 펼치기 클릭 후 번역과 영문 원문 및 요약 접두어 제거 확인
        fireEvent.click(screen.getByRole("button", { name: "전체 원문 펼치기" }));
        expect(
            screen.getAllByText(/부주의하거나 무모하거나 과도한 힘을 사용하여/).length
        ).toBeGreaterThan(0);
        expect(screen.getAllByText(/A direct free kick is awarded/).length).toBeGreaterThan(0);
        expect(screen.queryByText(/규정 요약:/)).not.toBeInTheDocument();
        expect(screen.getAllByText("공식 원문").length).toBeGreaterThan(0);
        expect(screen.getAllByText("조항 요약").length).toBeGreaterThan(0);
        // 방향키로 프리킥 · PK 이동과 URL 동기화 및 Law 5.3 안내 확인
        const foulTab = screen.getByRole("tab", { name: /반칙 여부/ });
        foulTab.focus();
        fireEvent.keyDown(foulTab, { key: "ArrowRight" });
        expect(globalThis.location.search).toBe("?topic=restart");
        expect(screen.getByText(/Law 5\.3 어드밴티지/)).toBeInTheDocument();
        // VAR 개입 이동 후 VAR 제외 중립 색상 확인
        fireEvent.click(screen.getByRole("tab", { name: /VAR 개입/ }));
        expect(globalThis.location.search).toBe("?topic=var");
        expect(screen.getByText("VAR 제외")).toHaveClass("tone-neutral");
        // popstate 복원 동작 확인
        globalThis.history.pushState(null, "", "/archive?topic=corner");
        act(() => {
            globalThis.dispatchEvent(new PopStateEvent("popstate"));
        });
        expect(
            screen.getByRole("heading", { name: "코너킥은 오프사이드가 되나?" })
        ).toBeInTheDocument();
    });

    it("searches across all topics and jumps to citing checkpoints from clause index", () => {
        // 독립 규정 아카이브 화면 렌더링
        render(<ArchiveView assist={archiveAssist()} />);
        const search = screen.getByLabelText("상황이나 조항 검색");
        // 비활성 주제의 두 번째 경고 검색 확인
        fireEvent.change(search, { target: { value: "두 번째 경고" } });
        const results = screen.getByRole("region", { name: "검색 결과" });
        expect(within(results).getByText(/일치 항목/)).toBeInTheDocument();
        expect(within(results).getAllByText("VAR 개입").length).toBeGreaterThan(0);
        // 일치 결과 없음 안내와 초기화 확인
        fireEvent.change(search, { target: { value: "존재하지않는규정어휘" } });
        expect(screen.getByText("검색 조건과 일치하는 규정 항목이 없습니다")).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "검색 초기화" }));
        // 하단 판본 색인 버튼 클릭 시 핸드볼 항목 자동 펼침과 강조 확인
        const region25 = screen.getByRole("region", { name: "IFAB 2025-26 기준 조항" });
        fireEvent.click(within(region25).getByRole("button", { name: /핸드볼 반칙 기준/ }));
        const handballItem = document.getElementById("cp-foul-7");
        expect(handballItem).toHaveClass("is-highlighted");
        expect(handballItem?.querySelector("details")).toHaveAttribute("open");
    });
});
