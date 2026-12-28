// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import * as React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DUAL_EDITION_NOTICE, officialPrecedents, reviewRuleGuides } from "@replay/rule-data";
import type { ReviewAssistView } from "@replay/shared-types";
import { AssistPanel } from "./index";

// 시험용 검토 보조 묶음 생성
const assistFixture = (): ReviewAssistView => ({
    editionNotice: DUAL_EDITION_NOTICE,
    matchedMatchKey: "kleague2-2026-r20-cheongju-suwon",
    ruleGuides: reviewRuleGuides(),
    reviewScenes: [
        {
            id: "scene-1",
            index: 2,
            kind: "CORNER_PATTERN",
            title: "코너킥 관찰 장면",
            summary:
                "코너킥 출발 패턴이 관찰된 구간입니다. 적법성이나 반칙 여부는 아래 규정 기준으로 직접 확인하세요",
            startMs: 12000,
            endMs: 21000,
            recommendedTopics: ["CORNER_RESTART", "FOUL_JUDGMENT"],
            evidence: [
                { evidenceId: "ev-frame-1", kind: "FRAME" },
                { evidenceId: "ev-clip-1", kind: "CLIP" }
            ]
        },
        {
            id: "scene-2",
            index: 5,
            kind: "MOTION_REVIEW",
            title: "주요 경합·변화 구간",
            summary:
                "화면 변화가 크게 포착되어 직접 돌려볼 수 있는 구간입니다. 자동 반칙 판정이나 VAR 개입 판단이 아닙니다",
            startMs: 65000,
            endMs: 70000,
            recommendedTopics: ["FOUL_JUDGMENT", "VAR_INTERVENTION"],
            evidence: [{ evidenceId: "ev-clip-2", kind: "CLIP" }]
        }
    ],
    precedents: officialPrecedents()
});

describe("AssistPanel", () => {
    afterEach(() => {
        // 이전 시험에서 렌더링한 화면 정리
        cleanup();
    });

    it("dual IFAB edition guides", () => {
        // 검토 보조 패널 렌더링
        render(<AssistPanel analysisId="analysis-1" assist={assistFixture()} />);
        // 두 IFAB 판본 병기 안내 표시 확인
        expect(screen.getByText(DUAL_EDITION_NOTICE)).toBeInTheDocument();
        expect(
            screen.getByRole("region", { name: "IFAB 2025-26 기준 조항" })
        ).toBeInTheDocument();
        expect(
            screen.getByRole("region", { name: "IFAB 2026-27 기준 조항" })
        ).toBeInTheDocument();

        // VAR 개입 질문 선택 시 2025-26과 2026-27 개정 차이 표시 확인
        fireEvent.click(screen.getByRole("button", { name: /VAR 개입/ }));
        expect(screen.getByText(/두 번째 경고/)).toBeInTheDocument();
        // 영문 원문 비교 토글이 기본 접힘 상태인지 확인
        const rawDetails = document.querySelector("details.guide-raw-details");
        expect(rawDetails).not.toBeNull();
        expect(rawDetails).not.toHaveAttribute("open");
        // 사용자 설정이나 사실 입력 폼 요소가 없는지 확인
        expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
        expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
        expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    });

    it("review scene replay guide jump", () => {
        // 검토 보조 패널 렌더링
        render(<AssistPanel analysisId="analysis-1" assist={assistFixture()} />);
        // 검토해볼 영상 장면 탭 선택
        fireEvent.click(screen.getByRole("tab", { name: "검토해볼 영상 장면 (2건)" }));
        // 선택한 장면 클립 주소와 미확정 배지 확인
        const video = document.querySelector("video");
        expect(video).toHaveAttribute("src", "/api/analyses/analysis-1/evidence/ev-clip-1");
        expect(screen.getByText("코너킥 관찰 · 미확정")).toBeInTheDocument();

        // 추천 규정 기준 바로가기 클릭 시 규정 체크 탭과 해당 질문으로 전환 확인
        fireEvent.click(screen.getByRole("button", { name: "코너킥 기준 보기 →" }));
        expect(
            screen.getByRole("heading", { name: "코너킥은 오프사이드가 되나?" })
        ).toBeInTheDocument();
    });

    it("goal review badge without a cancellation claim", () => {
        // 득점 검토 장면 한 건만 있는 검토 보조 묶음 준비
        const base = assistFixture();
        const scene = {
            ...base.reviewScenes[0]!,
            id: "scene-goal",
            kind: "GOAL_REVIEW" as const,
            title: "득점 표시 뒤 점수 변화 없음",
            scoreCue: { state: "KEPT", basis: "SCORE_BUG", atMs: 30000 } as const
        };
        // 검토 보조 패널 렌더링
        render(<AssistPanel analysisId="analysis-1" assist={{ ...base, reviewScenes: [scene] }} />);
        // 검토해볼 영상 장면 탭 선택
        fireEvent.click(screen.getByRole("tab", { name: "검토해볼 영상 장면 (1건)" }));
        // 관찰 범위를 밝힌 미확정 배지 확인
        expect(screen.getByText("점수 표시 관찰 · 득점 취소 확정 아님")).toBeInTheDocument();
    });

    it("result page hides precedents", () => {
        // 결과 화면용 검토 보조 패널 렌더링
        render(<AssistPanel analysisId="analysis-1" assist={assistFixture()} />);
        // 공식 판례 탭과 협회 결론 카드가 결과 화면에 노출되지 않음 확인
        expect(screen.queryByRole("tab", { name: /K리그 공식 판례/ })).not.toBeInTheDocument();
        expect(screen.queryByText(/협회 공식 결론/)).not.toBeInTheDocument();
        expect(screen.queryByText("경합 과정 팔 가격 장면")).not.toBeInTheDocument();
        expect(screen.queryByRole("link", { name: "판례 아카이브" })).not.toBeInTheDocument();
    });

    it("standalone precedent highlight category filter", () => {
        // 독립 아카이브 모드 렌더링
        render(<AssistPanel assist={assistFixture()} standalone />);
        // 현재 경기 공식 브리핑 배지 표시 확인
        expect(screen.getAllByText("현재 영상 경기 공식 브리핑").length).toBeGreaterThan(0);

        // 핸드볼 유형 필터 선택 시 해당 판례만 표시 확인
        const tabpanel = screen.getByRole("tabpanel", { name: "K리그 공식 판례" });
        fireEvent.click(within(tabpanel).getByRole("button", { name: "핸드볼" }));
        expect(
            within(tabpanel).getByRole("heading", { name: "페널티박스 주변 핸드볼 논란" })
        ).toBeInTheDocument();
        expect(
            within(tabpanel).queryByRole("heading", { name: "경합 과정 팔 가격 장면" })
        ).not.toBeInTheDocument();
    });

    it("Korean clause topic labels", () => {
        // 검토 보조 패널 렌더링
        render(<AssistPanel analysisId="analysis-1" assist={assistFixture()} />);
        // 규정 질문 카드 목록 준비
        const cards = [...document.querySelectorAll<HTMLButtonElement>("button.topic-card")];
        // 질문 카드 수와 규정 질문 수의 일치 확인
        expect(cards).toHaveLength(reviewRuleGuides().length);
        // 질문 카드별 순회
        for (const card of cards) {
            // 질문 카드 선택
            fireEvent.click(card);
            // 선택 질문의 두 판본 조항 이름 수집
            const names = [...document.querySelectorAll(".edition-clause-name")].map(
                (item) => item.textContent ?? ""
            );
            // 조항 이름이 한 건 이상 표시됨 확인
            expect(names.length).toBeGreaterThan(0);
            // 조항 이름별 순회
            for (const name of names) {
                // 조항 번호 표기 대신 한글 주제 이름 표시 확인
                expect(name).toMatch(/[가-힣]/);
                // 조항 번호 표기의 이름 자리 반복 부재 확인
                expect(name).not.toMatch(/^IFAB /);
            }
        }
    });

    it("foul guide includes tackle and handball checkpoints with dual edition clauses", () => {
        // 검토 보조 패널 렌더링
        render(<AssistPanel analysisId="analysis-1" assist={assistFixture()} />);
        // 태클과 핸드볼 체크포인트 표시 확인
        expect(screen.getByText(/태클 시 공 먼저 터치/)).toBeInTheDocument();
        expect(screen.getByText(/무조건 노파울 아님/)).toBeInTheDocument();
        expect(screen.getByText(/핸드볼 \(겨드랑이 아래 팔·손\)/)).toBeInTheDocument();
        // 두 판본의 핸드볼과 위험한 플레이 조항 한글 이름 표시 확인
        expect(screen.getAllByText("핸드볼 반칙 기준")).toHaveLength(2);
        expect(screen.getAllByText("핸드볼 득점 취소")).toHaveLength(2);
        expect(screen.getAllByText("위험한 플레이")).toHaveLength(2);
    });

    it("embedded mode hides duplicate review scenes tab", () => {
        // 장면 검토 화면에 내장된 검토 보조 패널 렌더링
        render(<AssistPanel analysisId="analysis-1" assist={assistFixture()} embedded />);
        // 내장 모드에서는 중복 영상 장면 탭을 숨기고 규정 가이드만 표시 확인
        expect(screen.queryByRole("tab", { name: /검토해볼 영상 장면/ })).not.toBeInTheDocument();
        expect(document.querySelector("video")).toBeNull();
        expect(screen.getByRole("region", { name: "IFAB 2025-26 기준 조항" })).toBeInTheDocument();
    });
});
