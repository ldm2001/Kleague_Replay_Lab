// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import * as React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SolutionDeck } from "./index.js";

describe("SolutionDeck", () => {
    afterEach(() => {
        // 테스트 문서 구조 정리
        cleanup();
    });

    it("renders four analysis stages with approved technologies", () => {
        // 기술 파이프라인 영역 렌더링
        const { container } = render(<SolutionDeck />);
        // 요약 흐름 단계 수 확인
        const flow = screen.getByRole("list", { name: "분석 단계 요약" });
        expect(within(flow).getAllByRole("listitem")).toHaveLength(6);
        // 상세 기술 단계 수 확인
        const list = screen.getByRole("list", { name: "적용 기술 상세" });
        expect(within(list).getAllByRole("listitem").filter((el) => el.classList.contains("tech-stage-row"))).toHaveLength(4);
        // 승인된 주요 기술 이름 노출 확인
        for (const tech of [
            "그라운드 마스크",
            "샷·리플레이 분할",
            "휘슬 DSP 음향 탐지",
            "점수판 · VAR 자막 관측",
            "RT-DETR",
            "YOLO11m",
            "ByteTrack 추적",
            "ViTPose (17관절)",
            "PnLCalib (HRNetV2)",
            "105×68m 피치 호모그래피",
            "페널티박스 위치 계산",
            "Gemini 사후 교차 대조",
            "로컬 폴백 안전장치",
            "IFAB · K리그 규정 엔진",
        ]) {
            expect(within(list).getByText(tech)).toBeInTheDocument();
        }
        // 미승인 모델 및 날짜 추정 문구 미노출 확인
        expect(container).not.toHaveTextContent(/Gemma|Ollama/);
        expect(container).not.toHaveTextContent(/경기 날짜|업로드 날짜/);
    });

    it("states non-confirmation and edition matching principle", () => {
        // 기술 파이프라인 영역 렌더링
        render(<SolutionDeck />);
        // 반칙 단정 금지와 검증된 대회 출처 원칙 확인
        expect(screen.getByText(/반칙 단정 금지/)).toBeInTheDocument();
        expect(screen.getByText(/검증된 대회/)).toBeInTheDocument();
    });
});
