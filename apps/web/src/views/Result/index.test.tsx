// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import * as React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AnalysisView } from "@replay/application";
import {
    DUAL_EDITION_NOTICE,
    competitionRules,
    officialPrecedents,
    reviewRuleGuides
} from "@replay/rule-data";
import { scopeVerdict } from "@replay/rule-engine";
import { VAR_SCOPE_NOT_ASSESSED, videoSource } from "@replay/shared-types";
import { analysis as resultFixture } from "../../../test/fixtures/result";
import { ResultView } from "./index";
import { automaticJudgment } from "../../../test/fixtures/automatic";

// 분석 시험용 22222222 2222 4222 8222 222222222222 준비
const ANALYSIS = "22222222-2222-4222-8222-222222222222";
// 화면자료 시험용 결과 시험자료 결과 준비
const view = resultFixture();

// 결과 화면 테스트
describe("ResultView", () => {
    it("separate automatic VAR scope counts", async () => {
        // 시험도구 호출감시 결과 일회응답설정 결과 처리 수행
        vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
            new Response(
                JSON.stringify({
                    ...view,
                    resultPolicy: "COMPLETED_ONLY",
                    evaluatedCount: 1,
                    completedScopeCount: 2,
                    candidates: [{ ...view.candidates[0]!, automaticJudgment: automaticJudgment() }]
                })
            )
        );
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(<ResultView analysisId={ANALYSIS} />);
        // 화면의 밀기 규정 평가 1건 · 범위 분석 2건 요소의 화면 표시 확인
        expect(
            await screen.findByText("밀기 규정 평가 1건 · VAR 범위 분석 2건")
        ).toBeInTheDocument();
    });
    afterEach(() => {
        // 이전 시험에서 렌더링한 화면 정리
        cleanup();
        // 시험도구 가짜 타이머 해제
        vi.useRealTimers();
        // 시험도구 모의동작복원 결과 처리 수행
        vi.restoreAllMocks();
    });

    // 요청 분석 조회 확인
    it("requested analysis target", async () => {
        // 시험도구 호출감시 결과 일회응답설정 결과 처리 수행
        vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
            new Response(JSON.stringify(view), { status: 200 })
        );
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(<ResultView analysisId={ANALYSIS} />);

        // 조건대기 결과 처리 수행
        await waitFor(() =>
            expect(screen.getByRole("heading", { name: "영상 검토 결과" })).toBeInTheDocument()
        );
        // 통신함수의 지정 형식 문자열 및 시험자료 부분객체 결과 인자 전달 확인
        expect(fetch).toHaveBeenCalledWith(
            `/api/analyses/${ANALYSIS}`,
            expect.objectContaining({ cache: "no-store" })
        );
        // 화면의 새 영상 분석 요소의 지정 속성 적용 확인
        expect(screen.getByRole("link", { name: "새 영상 분석" })).toHaveAttribute(
            "href",
            "/analyze"
        );
        // 화면의 장면 캐러셀 요소의 화면 표시 확인
        expect(screen.getByLabelText("장면 캐러셀")).toBeInTheDocument();
        // 결과 화면 하단 푸터 노출 확인
        expect(screen.getByRole("contentinfo")).toBeInTheDocument();
        expect(
            screen.getByText("Copyright © Lee Dong Min. All Rights Reserved.")
        ).toBeInTheDocument();
    });

    // 결과 오류 화면 확인
    it("result error state", async () => {
        // 시험도구 호출감시 결과 일회응답설정 결과 처리 수행
        vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
            new Response(JSON.stringify({ kind: "NOT_FOUND" }), { status: 404 })
        );
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(<ResultView analysisId={ANALYSIS} />);

        // 조건대기 결과 처리 수행
        await waitFor(() =>
            expect(
                screen.getByRole("heading", { name: "결과를 불러오지 못했습니다" })
            ).toBeInTheDocument()
        );
        // 화면의 분석 페이지로 이동 요소의 지정 속성 적용 확인
        expect(screen.getByRole("link", { name: "분석 페이지로 이동" })).toHaveAttribute(
            "href",
            "/analyze"
        );
        // 보관 만료 안내와 본문 카드 아카이브 링크 확인
        expect(screen.getByText("보관 만료 · 결과 없음")).toBeInTheDocument();
        expect(
            within(screen.getByRole("main")).getByRole("link", { name: "규정 아카이브" })
        ).toHaveAttribute("href", "/archive");
    });

    // 영구 오류 세션 만료 안내와 다시 시도 미노출 확인
    it("401 session error guidance hides retry button", async () => {
        // 세션 만료 401 응답 구성
        vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
            new Response(JSON.stringify({ kind: "UNAUTHORIZED" }), { status: 401 })
        );
        render(<ResultView analysisId={ANALYSIS} />);

        // 세션 만료 안내 문구 표시와 무의미한 다시 시도 버튼 숨김 확인
        expect(await screen.findByText("세션 만료 · 접근 제한")).toBeInTheDocument();
        expect(screen.getByText(/업로드한 브라우저 세션에서만 24시간/)).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "다시 시도" })).not.toBeInTheDocument();
    });

    // 일시 오류 안내와 다시 시도 복구 확인
    it("500 transient error shows retry and recovers", async () => {
        // 첫 조회 500 후 재시도 성공 응답 구성
        const network = vi
            .spyOn(globalThis, "fetch")
            .mockResolvedValueOnce(
                new Response(JSON.stringify({ kind: "UNAVAILABLE" }), { status: 500 })
            )
            .mockResolvedValueOnce(new Response(JSON.stringify(view), { status: 200 }));
        render(<ResultView analysisId={ANALYSIS} />);

        // 일시 연결 오류 안내 확인
        expect(await screen.findByText("일시 연결 오류")).toBeInTheDocument();

        // 다시 시도 클릭 시 재조회 후 정상 결과 전환 확인
        fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
        await waitFor(() =>
            expect(screen.getByRole("heading", { name: "영상 검토 결과" })).toBeInTheDocument()
        );
        expect(network).toHaveBeenCalledTimes(2);
    });

    it("zero-config result view", async () => {
        // 시험도구 호출감시 결과 일회응답설정 결과 처리 수행
        vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(JSON.stringify(view)));
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(<ResultView analysisId={ANALYSIS} />);
        // 조건대기 결과 처리 수행
        await waitFor(() => expect(screen.getByText("01 / 03")).toBeInTheDocument());
        // 화면 역할요소검색 결과의 화면에 표시되지 않음 확인
        expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
        // 화면 역할요소검색 결과의 화면에 표시되지 않음 확인
        expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
        // 화면의 아래에서 장면의 접촉 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByText(/아래에서 장면의 접촉/)).not.toBeInTheDocument();
    });

    it("server observed applicable counts", async () => {
        // 시험도구 호출감시 결과 일회응답설정 결과 처리 수행
        vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
            new Response(
                JSON.stringify({
                    ...view,
                    filterSummary: {
                        checkedCount: 3,
                        observedCount: 1,
                        applicableCount: 1,
                        undeterminedCount: 1,
                        excludedCount: 0
                    }
                })
            )
        );
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(<ResultView analysisId={ANALYSIS} />);
        // 조건대기 결과 처리 수행
        await waitFor(() =>
            expect(screen.getByText(/재개 장면 관찰 1건 · 검토 규정 연결 1건/)).toBeInTheDocument()
        );
        // 화면의 영상에서 추출한 장면과 규정 검토 조건입니다 요소의 화면 표시 확인
        expect(screen.getByText(/영상에서 추출한 장면과 규정 검토 조건입니다/)).toBeInTheDocument();
        // 화면의 화면 변화로 찾은 후보이며 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByText(/화면 변화로 찾은 후보이며/)).not.toBeInTheDocument();
    });

    it("legacy result without summary counts", async () => {
        // 시험도구 호출감시 결과 일회응답설정 결과 처리 수행
        vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
            new Response(
                JSON.stringify({
                    ...view,
                    filterSummary: { checkedCount: 3, undeterminedCount: 3, excludedCount: 0 }
                })
            )
        );
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(<ResultView analysisId={ANALYSIS} />);
        // 조건대기 결과 처리 수행
        await waitFor(() =>
            expect(screen.getByText(/재개 장면 관찰 0건 · 검토 규정 연결 0건/)).toBeInTheDocument()
        );
    });

    it("recognized scenes vs internal proposals", async () => {
        // 시험자료 시험 입력으로 기존 항목 및 진단 및 필터 요약 및 후보목록 자료 생성
        const scoped = {
            ...view,
            diagnostics: {
                rawProposalCount: 39,
                invalidOutputCount: 1,
                recognizedEventCount: 2,
                supportedEventTypes: ["CORNER_KICK"],
                reasons: ["INCIDENT_UNCLASSIFIED"]
            },
            filterSummary: {
                checkedCount: 42,
                observedCount: 2,
                applicableCount: 0,
                undeterminedCount: 39,
                excludedCount: 1
            },
            candidates: view.candidates.slice(0, 2).map((candidate) => ({
                ...candidate,
                judgment: null,
                sceneEvent: {
                    kind: "CORNER_KICK",
                    status: "OBSERVED",
                    method: "corner-geometry-motion-v1",
                    startMs: candidate.startMs,
                    endMs: candidate.endMs,
                    restartMs: candidate.anchorMs!,
                    evidenceTimestampsMs: [candidate.startMs, candidate.anchorMs!]
                } as const,
                filter: {
                    filterVersion: "pipeline-rules-v3",
                    status: "OBSERVED",
                    situation: "CORNER_KICK",
                    referenceOnly: true,
                    reasonCodes: ["SITUATION_OBSERVED"],
                    missingFields: [],
                    ruleReferences: [],
                    evidenceIds: []
                } as const
            }))
        };
        // 시험도구 호출감시 결과 일회응답설정 결과 처리 수행
        vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(JSON.stringify(scoped)));
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(<ResultView analysisId={ANALYSIS} />);

        // 화면의 인식된 장면 2건 · 파이프라인 처리 결과 요소 처리 수행
        await screen.findByText("인식된 장면 2건 · 파이프라인 처리 결과");
        // 화면의 현재 코너킥 장면 인식 범위 요소의 화면 표시 확인
        expect(screen.getByText("현재 코너킥 장면 인식 범위")).toBeInTheDocument();
        // 진단 시험용 화면의 처리 진단 요소 준비
        const diagnostics = screen.getByRole("region", { name: "처리 진단" });
        // 화면의 사건 종류를 인식하지 못한 내부 후보 39건 요소의 화면 표시 확인
        expect(
            within(diagnostics).getByText("사건 종류를 인식하지 못한 내부 후보 39건")
        ).toBeInTheDocument();
        // 화면의 유효하지 않은 처리 결과 1건 요소의 화면 표시 확인
        expect(within(diagnostics).getByText("유효하지 않은 처리 결과 1건")).toBeInTheDocument();
        // 화면의 근거 부족 39건 판단 보류 39건 규정 필터 확인 42건 요소의 화면에 표시되지 않음 확인
        expect(
            screen.queryByText(/근거 부족 39건|판단 보류 39건|규정 필터 확인 42건/)
        ).not.toBeInTheDocument();
        // 화면의 정상 플레이 39건 파울 없음 39건 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByText(/정상 플레이 39건|파울 없음 39건/)).not.toBeInTheDocument();
        // 화면의 코너킥 장면 요소의 항목 수 2 확인
        expect(screen.getAllByRole("button", { name: /^코너킥 장면/ })).toHaveLength(2);
        // 화면의 장면 인식은 규정 준수나 파울 판정을 의미하지 않습니다 요소의 화면 표시 확인
        expect(
            screen.getByText(/장면 인식은 규정 준수나 파울 판정을 의미하지 않습니다/)
        ).toBeInTheDocument();
    });

    it("unclassified proposals corner limit", async () => {
        // 시험도구 호출감시 결과 일회응답설정 결과 처리 수행
        vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
            new Response(
                JSON.stringify({
                    ...view,
                    candidates: [],
                    diagnostics: {
                        rawProposalCount: 39,
                        invalidOutputCount: 0,
                        recognizedEventCount: 0,
                        supportedEventTypes: ["CORNER_KICK"],
                        reasons: ["INCIDENT_UNCLASSIFIED"]
                    },
                    filterSummary: {
                        checkedCount: 39,
                        observedCount: 0,
                        applicableCount: 0,
                        undeterminedCount: 39,
                        excludedCount: 0
                    }
                })
            )
        );
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(<ResultView analysisId={ANALYSIS} />);

        // 화면의 인식된 장면 0건 · 파이프라인 처리 결과 요소 처리 수행
        await screen.findByText("인식된 장면 0건 · 파이프라인 처리 결과");
        // 화면의 인식된 코너킥 장면이 없습니다 요소의 화면 표시 확인
        expect(
            screen.getByRole("heading", { name: "인식된 코너킥 장면이 없습니다" })
        ).toBeInTheDocument();
        // 화면의 현재 코너킥 장면 인식 범위 요소의 화면 표시 확인
        expect(screen.getByText("현재 코너킥 장면 인식 범위")).toBeInTheDocument();
        // 화면의 사건 종류를 인식하지 못한 내부 후보 39건 요소의 화면 표시 확인
        expect(screen.getByText("사건 종류를 인식하지 못한 내부 후보 39건")).toBeInTheDocument();
        // 화면의 다른 사건이나 파울이 없다는 뜻은 아닙니다 요소의 화면 표시 확인
        expect(screen.getByText(/다른 사건이나 파울이 없다는 뜻은 아닙니다/)).toBeInTheDocument();
        // 화면의 근거 부족 39건 판단 보류 39건 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByText(/근거 부족 39건|판단 보류 39건/)).not.toBeInTheDocument();
        // 화면의 후보 장면 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByRole("button", { name: /^후보 장면/ })).not.toBeInTheDocument();
    });

    it("completed-only count empty state", async () => {
        // 시험도구 호출감시 결과 일회응답설정 결과 처리 수행
        vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
            new Response(
                JSON.stringify({
                    ...view,
                    resultPolicy: "COMPLETED_ONLY",
                    candidates: [],
                    evaluatedCount: 0,
                    judgmentStatus: "NOT_EVALUATED",
                    diagnostics: {
                        rawProposalCount: 39,
                        invalidOutputCount: 1,
                        recognizedEventCount: 2,
                        supportedEventTypes: ["CORNER_KICK"],
                        reasons: ["INCIDENT_UNCLASSIFIED"]
                    },
                    filterSummary: {
                        checkedCount: 42,
                        observedCount: 2,
                        applicableCount: 0,
                        undeterminedCount: 39,
                        excludedCount: 1
                    }
                })
            )
        );
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(<ResultView analysisId={ANALYSIS} />);

        // 화면의 완료된 분석 결과 0건 요소 처리 수행
        await screen.findByText("완료된 분석 결과 0건");
        // 화면의 완료된 분석 결과가 없습니다 요소의 화면 표시 확인
        expect(
            screen.getByRole("heading", { name: "완료된 분석 결과가 없습니다" })
        ).toBeInTheDocument();
        // 화면의 이번 영상에서 규정 평가를 완료한 장면이 없습니다 파울이 없다는 판정은 아닙니다 요소의 화면 표시 확인
        expect(
            screen.getByText(
                "이번 영상에서 규정 평가를 완료한 장면이 없습니다. 파울이 없다는 판정은 아닙니다"
            )
        ).toBeInTheDocument();
        // 화면의 새 영상 분석 요소의 지정 속성 적용 확인
        expect(screen.getByRole("link", { name: "새 영상 분석" })).toHaveAttribute(
            "href",
            "/analyze"
        );
        // 화면의 장면 캐러셀 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByRole("region", { name: "장면 캐러셀" })).not.toBeInTheDocument();
        // 화면의 처리 진단 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByRole("region", { name: "처리 진단" })).not.toBeInTheDocument();
        // 화면의 인식된 장면 코너킥 장면 인식 범위 내부 후보 규정 필터 확인 규정 검토 조건 조건 미확인 판단 보류 요소의 화면에 표시되지 않음 확인
        expect(
            screen.queryByText(
                /인식된 장면|코너킥 장면 인식 범위|내부 후보|규정 필터 확인|규정 검토 조건|조건 미확인|판단 보류/
            )
        ).not.toBeInTheDocument();
        // 화면의 장면 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByRole("button", { name: /장면/ })).not.toBeInTheDocument();
    });

    it("completed VAR scope count", async () => {
        // 원본 시험용 영상 원본 결과 준비
        const source = videoSource(
            "2242f5fc1b0e61e7b6ef9e184aab7ef4ff3dc13bfc9e03f9a16ab0e015b00857"
        )!;
        // 테스트용 단서와 실제 규정 엔진으로 화면 계약만 검증하며 실제 영상 분석 결과를 모사 범위에서 제외
        const scope = scopeVerdict(
            {
                source,
                startMs: 0,
                endMs: 2000,
                broadcastCue: {
                    kind: "GOAL_GRAPHIC",
                    method: "broadcast-goal-glyphs-v1",
                    startMs: 1000,
                    endMs: 1400,
                    evidenceTimestampsMs: [1000, 1200, 1400]
                },
                evidence: [{ evidenceId: "scope-clip", kind: "CLIP", startMs: 0, endMs: 2000 }]
            },
            competitionRules(source.competition, source.season)
        )!;
        // 적용범위 상태의 기대값 완료 일치 확인
        expect(scope.status).toBe("COMPLETED");
        // 결과 시험 입력으로 기존 항목 및 결과정책 완료 및 완료 적용범위 개수 7 및 평가완료 개수 0 자료 생성
        const result: AnalysisView = {
            ...view,
            resultPolicy: "COMPLETED_ONLY",
            completedScopeCount: 7,
            evaluatedCount: 0,
            judgmentStatus: "NOT_EVALUATED",
            candidates: [{ ...view.candidates[0]!, judgment: null, varScopeEvaluation: scope }],
            diagnostics: {
                rawProposalCount: 39,
                invalidOutputCount: 1,
                recognizedEventCount: 2,
                supportedEventTypes: ["GOAL_GRAPHIC"],
                reasons: []
            }
        };
        // 시험도구 호출감시 결과 일회응답설정 결과 처리 수행
        vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(JSON.stringify(result)));
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(<ResultView analysisId={ANALYSIS} />);

        // 화면의 완료된 범위 분석 7건 요소 처리 수행
        await screen.findByText("완료된 VAR 범위 분석 7건");
        // 화면의 처리 진단 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByRole("region", { name: "처리 진단" })).not.toBeInTheDocument();
        // 화면의 파울 가능성 있음 완료된 분석 결과 1건 인식된 장면 내부 후보 요소의 화면에 표시되지 않음 확인
        expect(
            screen.queryByText(/파울 가능성 있음|완료된 분석 결과 1건|인식된 장면|내부 후보/)
        ).not.toBeInTheDocument();
        // 화면 역할요소검색 결과의 화면에 표시되지 않음 확인
        expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
        // 화면 역할요소검색 결과의 화면에 표시되지 않음 확인
        expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    });

    it.each([undefined, "COMPLETED_ONLY"])(
        "failed analysis error state (%s)",
        async (resultPolicy) => {
            // 시험도구 호출감시 결과 일회응답설정 결과 처리 수행
            vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        ...view,
                        resultPolicy,
                        candidates: [],
                        evaluatedCount: 0,
                        judgmentStatus: "NOT_EVALUATED",
                        status: "FAILED",
                        stage: "FAILED",
                        failureCode: "WORKER_ERROR"
                    })
                )
            );
            // 현재 시험자료로 화면 컴포넌트 렌더링
            render(<ResultView analysisId={ANALYSIS} />);

            // 화면의 영상 처리를 완료하지 못했습니다 요소 처리 수행
            await screen.findByRole("heading", { name: "영상 처리를 완료하지 못했습니다" });
            // 화면의 완료된 분석 결과가 없습니다 요소의 화면에 표시되지 않음 확인
            expect(
                screen.queryByRole("heading", { name: "완료된 분석 결과가 없습니다" })
            ).not.toBeInTheDocument();
            // 화면의 탐지된 주요 장면이 없습니다 요소의 화면에 표시되지 않음 확인
            expect(
                screen.queryByRole("heading", { name: "탐지된 주요 장면이 없습니다" })
            ).not.toBeInTheDocument();
            // 화면의 새 영상 분석 요소의 지정 속성 적용 확인
            expect(screen.getByRole("link", { name: "새 영상 분석" })).toHaveAttribute(
                "href",
                "/analyze"
            );
        }
    );

    it("hides AssistPanel review scenes fallback on failed analysis", async () => {
        vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
            new Response(
                JSON.stringify({
                    ...view,
                    resultPolicy: "COMPLETED_ONLY",
                    candidates: [],
                    evaluatedCount: 0,
                    completedScopeCount: 0,
                    judgmentStatus: "NOT_EVALUATED",
                    status: "FAILED",
                    stage: "FAILED",
                    failureCode: "WORKER_ERROR",
                    reviewAssist: {
                        editionNotice: DUAL_EDITION_NOTICE,
                        matchedMatchKey: null,
                        ruleGuides: reviewRuleGuides(),
                        reviewScenes: [
                            {
                                id: "stale-stage1-scene",
                                index: 1,
                                kind: "WHISTLE_STOP",
                                title: "휘슬·중단 전후 구간",
                                summary: "실패한 분석의 1단계 장면",
                                startMs: 10_000,
                                endMs: 18_000,
                                focusMs: 14_000,
                                recommendedTopics: ["FOUL_JUDGMENT"],
                                evidence: [{ evidenceId: "c1", kind: "CLIP" }]
                            }
                        ],
                        precedents: []
                    }
                })
            )
        );
        render(<ResultView analysisId={ANALYSIS} />);
        await screen.findByRole("heading", { name: "영상 처리를 완료하지 못했습니다" });
        expect(screen.queryByText(/검토해볼 영상 장면/)).not.toBeInTheDocument();
        expect(screen.queryByText("휘슬·중단 전후 구간")).not.toBeInTheDocument();
    });

    it("review-assist panel beside results", async () => {
        // 완료 결과와 분리된 검토 보조 묶음을 함께 내려주는 응답 구성
        vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
            new Response(
                JSON.stringify({
                    ...view,
                    resultPolicy: "COMPLETED_ONLY",
                    candidates: [],
                    evaluatedCount: 0,
                    completedScopeCount: 0,
                    judgmentStatus: "NOT_EVALUATED",
                    reviewAssist: {
                        editionNotice: DUAL_EDITION_NOTICE,
                        matchedMatchKey: "kleague2-2026-r20-cheongju-suwon",
                        ruleGuides: reviewRuleGuides(),
                        reviewScenes: [],
                        precedents: officialPrecedents()
                    }
                })
            )
        );
        // 결과 화면 렌더링
        render(<ResultView analysisId={ANALYSIS} />);
        // 확정 판정 부재 안내와 별개로 규정 가이드 구역이 표시되고 공식 판례는 제외됨 확인
        expect(
            await screen.findByRole("heading", { name: "완료된 분석 결과가 없습니다" })
        ).toBeInTheDocument();
        expect(screen.getByRole("region", { name: "규정 가이드" })).toBeInTheDocument();
        expect(screen.getByText(DUAL_EDITION_NOTICE)).toBeInTheDocument();
        expect(screen.queryByRole("tab", { name: /K리그 공식 판례/ })).not.toBeInTheDocument();
        expect(screen.queryByText("경합 과정 팔 가격 장면")).not.toBeInTheDocument();
        expect(screen.queryByText(/협회 공식 결론/)).not.toBeInTheDocument();
    });

    it("withheld review scenes count wording", async () => {
        // 원본 시험용 영상 원본 결과 준비
        const source = videoSource(
            "2242f5fc1b0e61e7b6ef9e184aab7ef4ff3dc13bfc9e03f9a16ab0e015b00857"
        )!;
        // 테스트용 단서와 실제 규정 엔진으로 화면 계약만 검증하며 실제 영상 분석 결과를 모사 범위에서 제외
        const scope = scopeVerdict(
            {
                source,
                startMs: 0,
                endMs: 2000,
                broadcastCue: {
                    kind: "GOAL_GRAPHIC",
                    method: "broadcast-goal-glyphs-v1",
                    startMs: 1000,
                    endMs: 1400,
                    evidenceTimestampsMs: [1000, 1200, 1400]
                },
                evidence: [{ evidenceId: "scope-clip", kind: "CLIP", startMs: 0, endMs: 2000 }]
            },
            competitionRules(source.competition, source.season)
        )!;
        // 검토 후보와 득점 단서가 비공개인 응답에서 완료 득점 1건만 남는 응답 구성
        const result: AnalysisView = {
            ...view,
            resultPolicy: "COMPLETED_ONLY",
            completedScopeCount: 1,
            evaluatedCount: 0,
            judgmentStatus: "NOT_EVALUATED",
            candidates: [{ ...view.candidates[0]!, judgment: null, varScopeEvaluation: scope }],
            reviewAssist: {
                editionNotice: DUAL_EDITION_NOTICE,
                matchedMatchKey: null,
                ruleGuides: reviewRuleGuides(),
                reviewScenes: [],
                precedents: officialPrecedents()
            }
        };
        vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(JSON.stringify(result)));
        // 결과 화면 렌더링
        render(<ResultView analysisId={ANALYSIS} />);
        // 후보가 없다는 단정 대신 표시할 장면이 없다는 중립 건수 문구 표시 확인
        expect(await screen.findByText("표시할 경합·문제 장면 0건")).toBeInTheDocument();
        expect(screen.queryByText("경합·문제 후보 0건")).not.toBeInTheDocument();
    });

    it.each(["candidate", "scene"] as const)(
        "goal without a score increase as a $0 counts as a problem scene",
        async (source) => {
            // 원본 시험용 영상 원본 결과 준비
            const video = videoSource(
                "2242f5fc1b0e61e7b6ef9e184aab7ef4ff3dc13bfc9e03f9a16ab0e015b00857"
            )!;
            // 득점 표시 단서와 클립 근거로 완료된 득점 범위 평가 구성
            const scope = scopeVerdict(
                {
                    source: video,
                    startMs: 0,
                    endMs: 2000,
                    broadcastCue: {
                        kind: "GOAL_GRAPHIC",
                        method: "broadcast-goal-glyphs-v1",
                        startMs: 1000,
                        endMs: 1400,
                        evidenceTimestampsMs: [1000, 1200, 1400]
                    },
                    evidence: [{ evidenceId: "scope-clip", kind: "CLIP", startMs: 0, endMs: 2000 }]
                },
                competitionRules(video.competition, video.season)
            )!;
            const scoreCue = { state: "KEPT", basis: "SCORE_BUG", atMs: 30000 } as const;
            // 점수 관찰이 붙은 완료 득점 또는 득점 검토 장면 한 건만 있는 응답 구성
            const result: AnalysisView = {
                ...view,
                resultPolicy: "COMPLETED_ONLY",
                completedScopeCount: source === "candidate" ? 1 : 0,
                evaluatedCount: 0,
                judgmentStatus: "NOT_EVALUATED",
                candidates:
                    source === "candidate"
                        ? [
                              {
                                  ...view.candidates[0]!,
                                  judgment: null,
                                  varScopeEvaluation: scope,
                                  scoreCue
                              }
                          ]
                        : [],
                reviewAssist: {
                    editionNotice: DUAL_EDITION_NOTICE,
                    matchedMatchKey: null,
                    ruleGuides: reviewRuleGuides(),
                    reviewScenes:
                        source === "scene"
                            ? [
                                  {
                                      id: "goal-review",
                                      index: 1,
                                      kind: "GOAL_REVIEW",
                                      title: "득점 표시 뒤 점수 변화 없음",
                                      summary: "득점 표시 뒤 점수 관찰",
                                      startMs: 0,
                                      endMs: 2000,
                                      scoreCue,
                                      recommendedTopics: ["VAR_INTERVENTION"],
                                      evidence: [{ evidenceId: "goal-clip", kind: "CLIP" }]
                                  }
                              ]
                            : [],
                    precedents: officialPrecedents()
                }
            };
            vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
                new Response(JSON.stringify(result))
            );
            // 결과 화면 렌더링
            render(<ResultView analysisId={ANALYSIS} />);
            // 빈 화면 안내 대신 문제 후보 건수와 점수 관찰 장면 표시 확인
            expect(await screen.findByText("경합·문제 후보 1건")).toBeInTheDocument();
            expect(screen.getAllByText("점수 변화 없음").length).toBeGreaterThan(0);
            expect(screen.queryByText("표시할 경합·문제 장면 0건")).not.toBeInTheDocument();
        }
    );

    it("unified scene explanation with folded other-situations guide", async () => {
        // 완료 장면과 검토 보조 규정이 함께 있는 응답 구성
        vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
            new Response(
                JSON.stringify({
                    ...view,
                    reviewAssist: {
                        editionNotice: DUAL_EDITION_NOTICE,
                        matchedMatchKey: "kleague2-2026-r20-cheongju-suwon",
                        ruleGuides: reviewRuleGuides(),
                        reviewScenes: [],
                        precedents: officialPrecedents()
                    }
                })
            )
        );
        // 결과 화면 렌더링
        render(<ResultView analysisId={ANALYSIS} />);
        // 별도 쉬운 규정 기준 탭 분리가 없고 장면 설명과 접이식 다른 규정 찾아보기가 함께 표시됨 확인
        const otherGuideSummary = await screen.findByText(
            "다른 상황 IFAB 규정 찾아보기 (프리킥·PK · VAR · 코너킥)"
        );
        expect(screen.queryByRole("tab", { name: "쉬운 규정 기준" })).not.toBeInTheDocument();
        expect(screen.getByText("01 / 03")).toBeInTheDocument();

        // 두 번째 장면으로 이동해도 재생기와 접이식 규정 안내가 유지되고 판례는 노출되지 않음 확인
        fireEvent.click(screen.getByRole("button", { name: "다음 장면" }));
        expect(screen.getByText("02 / 03")).toBeInTheDocument();
        fireEvent.click(otherGuideSummary);
        expect(screen.getByRole("heading", { name: "반칙인가, 그냥 진행인가?" })).toBeInTheDocument();
        expect(screen.queryByText(/협회 공식 결론/)).not.toBeInTheDocument();
        expect(screen.queryByText("경합 과정 팔 가격 장면")).not.toBeInTheDocument();
    });

    // 정밀 분석 중 직접 진입 시 단일 대기 화면 유지와 완료 시 최종 결과 전환 확인
    it("CANDIDATES_READY live refresh to COMPLETED", async () => {
        // 가짜 타이머 활성화
        vi.useFakeTimers();
        // 2단계 정밀 분석 진행 중 응답과 최종 완료 응답 구성
        const phase1: AnalysisView = {
            ...view,
            status: "CANDIDATES_READY",
            stage: "EXTRACTING_FACTS",
            progressPercent: 40,
            resultPolicy: "COMPLETED_ONLY",
            evaluatedCount: 0,
            completedScopeCount: 5
        };
        const phase2: AnalysisView = {
            ...view,
            status: "COMPLETED",
            stage: "SUCCEEDED",
            progressPercent: 100,
            resultPolicy: "COMPLETED_ONLY",
            evaluatedCount: 1,
            completedScopeCount: 2,
            candidates: [
                { ...view.candidates[0]!, automaticJudgment: automaticJudgment() },
                ...view.candidates.slice(1)
            ]
        };
        // 초기 조회와 진행 갱신 재조회 및 최종 완료 응답 순서 구성
        const network = vi
            .spyOn(globalThis, "fetch")
            .mockResolvedValueOnce(new Response(JSON.stringify(phase1), { status: 200 }))
            .mockResolvedValueOnce(
                new Response(JSON.stringify({ ...phase1, progressPercent: 75 }), { status: 200 })
            )
            .mockResolvedValueOnce(new Response(JSON.stringify(phase2), { status: 200 }));

        // 결과 화면 렌더링 및 초기 응답 반영
        render(<ResultView analysisId={ANALYSIS} />);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        // 미완료 상태에서는 기초 후보 배너나 득점 참고 먼저 보기 없이 단일 진행 대기 화면만 표시
        expect(screen.getByRole("heading", { name: "영상을 분석하고 있습니다" })).toBeInTheDocument();
        expect(screen.getByText("정밀 관절·피치·반칙 분석 중 · 67%")).toBeInTheDocument();
        expect(screen.queryByText(/기초 후보를 먼저 표시하고 있습니다/)).not.toBeInTheDocument();
        expect(screen.queryByText(/기초 득점 VAR 참고 먼저 보기/)).not.toBeInTheDocument();
        expect(screen.queryByText(/완료된 VAR 범위 분석/)).not.toBeInTheDocument();

        // 첫 배경 재조회 주기 도달 시 진행률 갱신 유지 확인
        await act(async () => {
            await vi.advanceTimersByTimeAsync(2500);
        });
        expect(network).toHaveBeenCalledTimes(2);
        expect(network).toHaveBeenLastCalledWith(
            `/api/analyses/${ANALYSIS}`,
            expect.objectContaining({ cache: "no-store" })
        );
        expect(screen.getByText("정밀 관절·피치·반칙 분석 중 · 86%")).toBeInTheDocument();

        // 두 번째 배경 재조회 주기에서 완료 상태로 최종 결과 즉시 전환 확인
        await act(async () => {
            await vi.advanceTimersByTimeAsync(2500);
        });
        expect(network).toHaveBeenCalledTimes(3);
        expect(screen.getByText("밀기 규정 평가 1건 · VAR 범위 분석 2건")).toBeInTheDocument();
        expect(screen.queryByRole("heading", { name: "영상을 분석하고 있습니다" })).not.toBeInTheDocument();
        expect(screen.getByText("01 / 03")).toBeInTheDocument();

        // 완료 뒤 추가 시간이 지나도 배경 재조회 중단 확인
        await act(async () => {
            await vi.advanceTimersByTimeAsync(10000);
        });
        expect(network).toHaveBeenCalledTimes(3);
    });

    // 완료 상태의 배경 재조회 미실행 확인
    it("COMPLETED skips background polling", async () => {
        // 가짜 타이머 활성화
        vi.useFakeTimers();
        // 이미 완료된 분석 결과 응답 구성
        const network = vi
            .spyOn(globalThis, "fetch")
            .mockResolvedValueOnce(
                new Response(JSON.stringify({ ...view, status: "COMPLETED" }), { status: 200 })
            );

        // 결과 화면 렌더링 및 초기 응답 반영
        render(<ResultView analysisId={ANALYSIS} />);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        // 완료 상태에서는 정밀 분석 진행 안내 미표시 확인
        expect(screen.getByRole("heading", { name: "영상 검토 결과" })).toBeInTheDocument();
        expect(
            screen.queryByText(/정밀 분석이 완료되면 자동으로 갱신됩니다/)
        ).not.toBeInTheDocument();

        // 충분한 시간 경과 뒤에도 추가 요청 없음 확인
        await act(async () => {
            await vi.advanceTimersByTimeAsync(10000);
        });
        expect(network).toHaveBeenCalledTimes(1);
    });

    // 후보 준비 상태 언마운트 시 예약 타이머와 진행 요청 취소 확인
    it("unmount cancels pending poll timer and inflight request", async () => {
        // 가짜 타이머 활성화
        vi.useFakeTimers();
        // 첫 화면의 예약 타이머 취소 확인
        const firstNetwork = vi
            .spyOn(globalThis, "fetch")
            .mockResolvedValueOnce(new Response(JSON.stringify(view), { status: 200 }));

        const firstMount = render(<ResultView analysisId={ANALYSIS} />);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(firstNetwork).toHaveBeenCalledTimes(1);

        // 다음 재조회 주기 전 언마운트 실행
        firstMount.unmount();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(10000);
        });
        expect(firstNetwork).toHaveBeenCalledTimes(1);
        firstNetwork.mockRestore();

        // 진행 중인 배경 재조회 요청의 중단 신호 전달 확인
        let pollSignal: AbortSignal | undefined;
        const secondNetwork = vi
            .spyOn(globalThis, "fetch")
            .mockResolvedValueOnce(new Response(JSON.stringify(view), { status: 200 }))
            .mockImplementationOnce(
                (_input, init) =>
                    new Promise((_resolve, reject) => {
                        pollSignal = init?.signal ?? undefined;
                        pollSignal?.addEventListener("abort", () => {
                            reject(new DOMException("Aborted", "AbortError"));
                        });
                    })
            );

        const secondMount = render(<ResultView analysisId={ANALYSIS} />);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        // 첫 배경 재조회 시작 시점까지 이동
        await act(async () => {
            await vi.advanceTimersByTimeAsync(2500);
        });
        expect(secondNetwork).toHaveBeenCalledTimes(2);
        expect(pollSignal?.aborted).toBe(false);

        // 진행 중 요청이 있을 때 언마운트 후 중단 신호 확인
        secondMount.unmount();
        expect(pollSignal?.aborted).toBe(true);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(10000);
        });
        expect(secondNetwork).toHaveBeenCalledTimes(2);
    });

    // 일시 오류 시 1단계 후보 보존과 완만한 재시도 복구 확인
    it("transient poll error preserves Phase 1 candidates and recovers", async () => {
        // 가짜 타이머 활성화
        vi.useFakeTimers();
        // 초기 후보 준비 뒤 네트워크 오류와 503 오류 후 완료 응답 구성
        const network = vi
            .spyOn(globalThis, "fetch")
            .mockResolvedValueOnce(new Response(JSON.stringify(view), { status: 200 }))
            .mockRejectedValueOnce(new Error("network"))
            .mockResolvedValueOnce(new Response(null, { status: 503 }))
            .mockResolvedValueOnce(
                new Response(JSON.stringify({ ...view, status: "COMPLETED" }), { status: 200 })
            );

        // 결과 화면 렌더링 및 초기 응답 반영
        render(<ResultView analysisId={ANALYSIS} />);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(screen.getByText("01 / 03")).toBeInTheDocument();

        // 네트워크 오류 뒤에도 1단계 후보 유지와 오류 화면 미전환 확인
        await act(async () => {
            await vi.advanceTimersByTimeAsync(2500);
        });
        expect(network).toHaveBeenCalledTimes(2);
        expect(screen.getByText("01 / 03")).toBeInTheDocument();
        expect(
            screen.queryByRole("heading", { name: "결과를 불러오지 못했습니다" })
        ).not.toBeInTheDocument();

        // 서버 일시 오류 뒤에도 1단계 후보 유지 확인
        await act(async () => {
            await vi.advanceTimersByTimeAsync(2500);
        });
        expect(network).toHaveBeenCalledTimes(3);
        expect(screen.getByText("01 / 03")).toBeInTheDocument();
        expect(
            screen.queryByRole("heading", { name: "결과를 불러오지 못했습니다" })
        ).not.toBeInTheDocument();

        // 다음 재시도에서 완료 응답 수신 시 안내 숨김과 재조회 중단 확인
        await act(async () => {
            await vi.advanceTimersByTimeAsync(2500);
        });
        expect(network).toHaveBeenCalledTimes(4);
        expect(
            screen.queryByText(/정밀 분석이 완료되면 자동으로 갱신됩니다/)
        ).not.toBeInTheDocument();
        await act(async () => {
            await vi.advanceTimersByTimeAsync(10000);
        });
        expect(network).toHaveBeenCalledTimes(4);
    });

    // 연속 일시 오류 상한 도달 시 1단계 후보 보존과 재조회 중단 확인
    it("consecutive poll error cap stops polling while keeping candidates", async () => {
        // 가짜 타이머 활성화
        vi.useFakeTimers();
        // 초기 성공 뒤 반복 500 오류 응답 구성
        const network = vi
            .spyOn(globalThis, "fetch")
            .mockResolvedValueOnce(new Response(JSON.stringify(view), { status: 200 }))
            .mockImplementation(() => Promise.resolve(new Response(null, { status: 500 })));

        // 결과 화면 렌더링 및 초기 응답 반영
        render(<ResultView analysisId={ANALYSIS} />);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        // 허용 상한인 다섯 번의 연속 오류까지 재시도 수행
        for (let step = 0; step < 5; step += 1) {
            await act(async () => {
                await vi.advanceTimersByTimeAsync(2500);
            });
        }
        expect(network).toHaveBeenCalledTimes(6);
        expect(screen.getByText("01 / 03")).toBeInTheDocument();
        expect(
            screen.queryByRole("heading", { name: "결과를 불러오지 못했습니다" })
        ).not.toBeInTheDocument();
        expect(screen.queryByText(/기초 후보를 먼저 표시하고 있습니다/)).not.toBeInTheDocument();

        // 상한 이후 추가 시간 경과에도 재조회 중단 유지 확인
        await act(async () => {
            await vi.advanceTimersByTimeAsync(10000);
        });
        expect(network).toHaveBeenCalledTimes(6);
    });

    // 종료 응답 수신 시 1단계 후보 보존과 즉시 재조회 중단 확인
    it.each([404, 410])(
        "terminal poll status %d stops polling immediately",
        async (statusCode) => {
        // 가짜 타이머 활성화
        vi.useFakeTimers();
        // 초기 후보 준비 뒤 종료 응답 코드 반환 구성
        const network = vi
            .spyOn(globalThis, "fetch")
            .mockResolvedValueOnce(new Response(JSON.stringify(view), { status: 200 }))
            .mockResolvedValueOnce(new Response(null, { status: statusCode }));

        // 결과 화면 렌더링 및 초기 응답 반영
        render(<ResultView analysisId={ANALYSIS} />);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });

        // 첫 배경 재조회 종료 응답 뒤 즉시 중단 확인
        await act(async () => {
            await vi.advanceTimersByTimeAsync(2500);
        });
        expect(network).toHaveBeenCalledTimes(2);
        expect(screen.getByText("01 / 03")).toBeInTheDocument();
        expect(
            screen.queryByRole("heading", { name: "결과를 불러오지 못했습니다" })
        ).not.toBeInTheDocument();

        // 이후 추가 시간 경과에도 재시도 없음 확인
        await act(async () => {
            await vi.advanceTimersByTimeAsync(10000);
        });
        expect(network).toHaveBeenCalledTimes(2);
    });

    // 실제 작업자 → 요청 경로 → 데이터베이스 → 규정 결과를 그대로 렌더링하며 영상 디코딩이나 브라우저 검증은 포함 제외
    it.skipIf(!process.env.REPLAY_FRONTEND_RESULT)(
        "renders the real pipeline result according to its result policy",
        async () => {
            // 실제값 시험용 응답본문 해석 결과 준비
            const actual = JSON.parse(
                readFileSync(process.env.REPLAY_FRONTEND_RESULT!, "utf8")
            ) as AnalysisView;
            // 실제값 결과정책 비교 조건 비교 조건에 따른 처리 경로 분기
            if (actual.resultPolicy === "COMPLETED_ONLY" && (actual.completedScopeCount ?? 0) > 0) {
                // 실제값 후보목록 길이의 1 이상 확인
                expect(actual.candidates.length).toBeGreaterThanOrEqual(1);
                // 실제값 완료 적용범위 개수의 기대값 실제값 후보목록 길이 일치 확인
                expect(actual.completedScopeCount).toBe(actual.candidates.length);
                // 실제값 평가완료 개수의 기대값 0 일치 확인
                expect(actual.evaluatedCount).toBe(0);
                // 결과가 미평가 상태로 유지됨 확인
                expect(actual.judgmentStatus).toBe("NOT_EVALUATED");
                // 실제값의 진단 항목 없음 확인
                expect(actual).not.toHaveProperty("diagnostics");
                // 실제값의 필터 요약 항목 없음 확인
                expect(actual).not.toHaveProperty("filterSummary");
                // 실제값 후보목록의 각 사례 순회
                for (const candidate of actual.candidates) {
                    // 적용범위 시험용 후보 비디오판독범위평가 준비
                    const scope = candidate.varScopeEvaluation!;
                    // 적용범위의 종류 대회 비디오판독 적용범위 및 상태 완료 및 주제 득점관련 및 지정 항목 참 자료의 필드 일치 확인
                    expect(scope).toMatchObject({
                        kind: "COMPETITION_VAR_SCOPE",
                        status: "COMPLETED",
                        topic: "GOAL_RELATED",
                        included: true,
                        provenance: {
                            origin: "VIDEO_CUE_AND_COMPETITION_RULES",
                            evaluatorVersion: "competition-var-scope-v1",
                            cueMethod: "broadcast-goal-glyphs-v1"
                        }
                    });
                    // 원본 시험용 영상 원본 결과 준비
                    const source = videoSource(scope.provenance.sourceSha256);
                    // 원본의 값 존재 확인
                    expect(source).not.toBeNull();
                    // 규정집 시험용 대회 규정목록 결과 준비
                    const book = competitionRules(source!.competition, source!.season)!;
                    // 적용범위의 대회 및 시즌 및 규정 버전 식별자 자료의 필드 일치 확인
                    expect(scope).toMatchObject({
                        competition: source!.competition,
                        season: source!.season,
                        ruleVersionId: book.versionId
                    });
                    // 적용범위 출처정보의 경기 키 및 규정 해시 자료의 필드 일치 확인
                    expect(scope.provenance).toMatchObject({
                        matchKey: source!.matchKey,
                        ruleDocumentSha256: book.source.documentSha256
                    });
                    // 적용범위 미평가항목의 비디오판독 적용범위 기준 구조 일치 확인
                    expect(scope.notAssessed).toEqual(VAR_SCOPE_NOT_ASSESSED);
                    // 적용범위 인용목록 길이의 0 초과 확인
                    expect(scope.citations.length).toBeGreaterThan(0);
                    // 적용범위 인용목록의 각 사례 순회
                    for (const citation of scope.citations) {
                        // 인용의 권한 지정 문자열 및 판본 자료의 필드 일치 확인
                        expect(citation).toMatchObject({
                            authority: "KLEAGUE",
                            edition: source!.season
                        });
                        // 인용 규정 식별자 결과의 기대값 참 일치 확인
                        expect(citation.ruleId.startsWith(`${book.versionId}-`)).toBe(true);
                    }
                    // 적용범위 위임 조항 목록의 배열 형태 확인
                    expect(Array.isArray(scope.delegations)).toBe(true);
                    // 적용범위 위임 조항의 각 사례 순회
                    for (const delegation of scope.delegations) {
                        // 위임 조항의 권한과 판본 일치 확인
                        expect(delegation).toMatchObject({
                            authority: "KLEAGUE",
                            edition: source!.season
                        });
                        // 위임 조항 규정 식별자 결과의 기대값 참 일치 확인
                        expect(delegation.ruleId.startsWith(`${book.versionId}-`)).toBe(true);
                    }
                    // 적용범위 근거 식별자목록 길이의 0 초과 확인
                    expect(scope.evidenceIds.length).toBeGreaterThan(0);
                    // 적용범위 근거 식별자목록 전체충족 결과의 기대값 참 일치 확인
                    expect(
                        scope.evidenceIds.every((id) =>
                            candidate.evidence?.some(
                                (item) => item.evidenceId === id && item.kind === "CLIP"
                            )
                        )
                    ).toBe(true);
                    // 후보 판정의 빈 값 확인
                    expect(candidate.judgment).toBeNull();
                    // 적용범위의 판정 항목 없음 확인
                    expect(scope).not.toHaveProperty("decision");
                    // 적용범위의 지정 문자열 항목 없음 확인
                    expect(scope).not.toHaveProperty("intervention");
                }
                // 시험도구 호출감시 결과 일회응답설정 결과 처리 수행
                vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
                    new Response(JSON.stringify(actual))
                );
                // 현재 시험자료로 화면 컴포넌트 렌더링
                render(<ResultView analysisId={actual.analysisId} />);
                // 화면의 완료된 범위 분석 요소 처리 수행
                await screen.findByText(`완료된 VAR 범위 분석 ${actual.completedScopeCount}건`);
                // 장면 시험용 화면의 득점 관련 장면 요소 준비
                const sceneButtons = screen.getAllByRole("button", { name: /^득점 관련 장면/ });
                // 장면의 항목 수 실제값 후보목록 길이 확인
                expect(sceneButtons).toHaveLength(actual.candidates.length);
                // 장면 중 선택 항목의 지정 속성 적용 확인
                expect(sceneButtons[0]).toHaveAttribute("aria-current", "true");
                // 화면의 득점 관련 검토 범위 요소의 화면 표시 확인
                expect(
                    screen.getByRole("heading", { name: "득점 관련 VAR 검토 범위" })
                ).toBeInTheDocument();
                // 화면의 대회요강의 적용 범주에 해당 요소의 화면 표시 확인
                expect(screen.getByText("대회요강의 적용 범주에 해당")).toBeInTheDocument();
                // 첫결과 적용범위 시험용 실제값 후보목록 중 선택 항목 비디오판독범위평가 준비
                const firstScope = actual.candidates[0]!.varScopeEvaluation!;
                // 화면 문구요소조회 결과의 화면 표시 확인
                expect(screen.getByText(firstScope.explanation)).toBeInTheDocument();
                // 인용목록 시험용 화면의 리그 대회요강 요소 준비
                const citations = screen.getByRole("region", { name: "K리그 대회요강" });
                // 첫결과 적용범위 인용목록의 각 사례 순회
                for (const citation of firstScope.citations) {
                    // 인용목록의 인용 인용스냅샷 문구 표시 확인
                    expect(citations).toHaveTextContent(citation.quoteSnapshot);
                    // 인용목록 요소조회 결과의 값 존재 확인
                    expect(
                        citations.querySelector(`a[href='${citation.sourceUrl}']`)
                    ).not.toBeNull();
                }
                // 평가하지 않은 질문 구역 준비
                const unassessedRegion = screen.getByRole("region", {
                    name: "평가하지 않은 질문"
                });
                // 첫결과 적용범위 위임 조항의 각 사례 순회
                for (const delegation of firstScope.delegations) {
                    // 평가하지 않은 질문 구역의 위임 조항 문구 표시 확인
                    expect(unassessedRegion).toHaveTextContent(delegation.quoteSnapshot);
                }
                // 화면의 제공된 대회요강의 적용 범주 분석이며 실제 득점 인정· 실시·원심 오류·개입 필요성을 뜻하지 않습니다 요소의 화면 표시 확인
                expect(
                    screen.getByText(
                        "제공된 대회요강의 적용 범주 분석이며 실제 득점 인정·VAR 실시·원심 오류·개입 필요성을 뜻하지 않습니다"
                    )
                ).toBeInTheDocument();
                // 화면의 처리 진단 요소의 화면에 표시되지 않음 확인
                expect(screen.queryByRole("region", { name: "처리 진단" })).not.toBeInTheDocument();
                // 화면의 검토 요소의 화면에 표시되지 않음 확인
                expect(screen.queryByRole("region", { name: "VAR 검토" })).not.toBeInTheDocument();
                // 화면의 조건 미확인 판단 보류 판정 보류 규정 판단 근거 부족 파울 가능성 있음 검토를 실시했습니다 이 실시됐습니다 요소의 화면에 표시되지 않음 확인
                expect(
                    screen.queryByText(
                        /UNVERIFIED|조건 미확인|판단 보류|판정 보류|규정 판단 근거 부족|파울 가능성 있음|VAR 검토를 실시했습니다|VAR이 실시됐습니다/
                    )
                ).not.toBeInTheDocument();
                // 화면 역할요소검색 결과의 화면에 표시되지 않음 확인
                expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
                // 화면 역할요소검색 결과의 화면에 표시되지 않음 확인
                expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
                // 화면 역할요소검색 결과의 화면에 표시되지 않음 확인
                expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
                // 마지막 득점 관련 연속 장면을 선택하고 서버가 연결한 실제 클립 주소를 유지
                fireEvent.click(sceneButtons[sceneButtons.length - 1]!);
                // 장면 중 선택 항목의 지정 속성 적용 확인
                expect(sceneButtons[sceneButtons.length - 1]).toHaveAttribute(
                    "aria-current",
                    "true"
                );
                // 후보 시험용 실제값 후보목록 중 선택 항목 준비
                const lastCandidate = actual.candidates[actual.candidates.length - 1]!;
                // 영상조각 시험용 후보 근거 조회 결과 준비
                const lastClip = lastCandidate.evidence?.find((item) => item.kind === "CLIP");
                // 영상조각의 정의된 값 확인
                expect(lastClip).toBeDefined();
                // 화면의 장면 캐러셀 요소 요소조회 결과의 지정 속성 적용 확인
                expect(
                    screen.getByRole("region", { name: "장면 캐러셀" }).querySelector("video")
                ).toHaveAttribute(
                    "src",
                    `/api/analyses/${actual.analysisId}/evidence/${lastClip!.evidenceId}`
                );
                // 화면 문구요소조회 결과의 화면 표시 확인
                expect(
                    screen.getByText(lastCandidate.varScopeEvaluation!.explanation)
                ).toBeInTheDocument();
                // 대상 값 반환
                return;
            }
            // 실제값 결과정책 비교 조건에 따른 처리 경로 분기
            if (actual.resultPolicy === "COMPLETED_ONLY") {
                // 실제값 후보목록의 0개 항목 목록 기준 구조 일치 확인
                expect(actual.candidates).toEqual([]);
                // 실제값 평가완료 개수의 기대값 0 일치 확인
                expect(actual.evaluatedCount).toBe(0);
                // 결과가 미평가 상태로 유지됨 확인
                expect(actual.judgmentStatus).toBe("NOT_EVALUATED");
                // 실제값의 진단 항목 없음 확인
                expect(actual).not.toHaveProperty("diagnostics");
                // 실제값의 필터 요약 항목 없음 확인
                expect(actual).not.toHaveProperty("filterSummary");
                // 시험도구 호출감시 결과 일회응답설정 결과 처리 수행
                vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
                    new Response(JSON.stringify(actual))
                );
                // 현재 시험자료로 화면 컴포넌트 렌더링
                render(<ResultView analysisId={actual.analysisId} />);
                // 화면의 완료된 분석 결과 0건 요소 처리 수행
                await screen.findByText("완료된 분석 결과 0건");
                // 화면의 완료된 분석 결과가 없습니다 요소의 화면 표시 확인
                expect(
                    screen.getByRole("heading", { name: "완료된 분석 결과가 없습니다" })
                ).toBeInTheDocument();
                // 화면의 파울이 없다는 판정은 아닙니다 요소의 화면 표시 확인
                expect(screen.getByText(/파울이 없다는 판정은 아닙니다/)).toBeInTheDocument();
                // 화면의 새 영상 분석 요소의 지정 속성 적용 확인
                expect(screen.getByRole("link", { name: "새 영상 분석" })).toHaveAttribute(
                    "href",
                    "/analyze"
                );
                // 화면의 장면 요소의 화면에 표시되지 않음 확인
                expect(screen.queryByRole("button", { name: /장면/ })).not.toBeInTheDocument();
                // 화면의 장면 캐러셀 요소의 화면에 표시되지 않음 확인
                expect(
                    screen.queryByRole("region", { name: "장면 캐러셀" })
                ).not.toBeInTheDocument();
                // 화면의 처리 진단 요소의 화면에 표시되지 않음 확인
                expect(screen.queryByRole("region", { name: "처리 진단" })).not.toBeInTheDocument();
                // 화면의 인식된 장면 인식 범위 내부 후보 조건 미확인 판단 보류 판정 보류 요소의 화면에 표시되지 않음 확인
                expect(
                    screen.queryByText(
                        /인식된 장면|인식 범위|내부 후보|조건 미확인|판단 보류|판정 보류/
                    )
                ).not.toBeInTheDocument();
                // 화면 역할요소검색 결과의 화면에 표시되지 않음 확인
                expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
                // 화면 역할요소검색 결과의 화면에 표시되지 않음 확인
                expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
                // 대상 값 반환
                return;
            }
            // 코너킥 순번 시험용 실제값 후보목록 조회 순번 결과 준비
            const cornerIndex = actual.candidates.findIndex(
                (candidate) =>
                    candidate.sceneEvent?.kind === "CORNER_KICK" &&
                    candidate.sceneEvent.status === "OBSERVED"
            );
            // 코너킥 순번의 0 이상 확인
            expect(cornerIndex).toBeGreaterThanOrEqual(0);
            // 코너킥 시험용 실제값 후보목록 중 선택 항목 준비
            const corner = actual.candidates[cornerIndex]!;
            // 영상조각 시험용 코너킥 근거 조회 결과 준비
            const clip = corner.evidence?.find((item) => item.kind === "CLIP");
            // 영상조각의 정의된 값 확인
            expect(clip).toBeDefined();
            // 코너킥 필터의 상태 관측완료 및 참조 참 자료의 필드 일치 확인
            expect(corner.filter).toMatchObject({ status: "OBSERVED", referenceOnly: true });
            // 코너킥 필터 조건목록의 항목 수 4 확인
            expect(corner.filter?.conditions).toHaveLength(4);
            // 시험도구 호출감시 결과 일회응답설정 결과 처리 수행
            vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
                new Response(JSON.stringify(actual))
            );
            // 현재 시험자료로 화면 컴포넌트 렌더링
            render(<ResultView analysisId={actual.analysisId} />);
            // 화면의 코너킥 장면 요소를 코너킥 버튼에 저장
            const cornerButton = await screen.findByRole("button", {
                name: new RegExp(`^코너킥 장면 ${String(cornerIndex + 1).padStart(2, "0")} `)
            });
            // 결과 진입만으로 인식된 장면과 규정 조건이 처음부터 보인다
            expect(cornerButton).toHaveAttribute("aria-current", "true");
            // 화면의 코너킥 장면 요소의 화면 표시 확인
            expect(screen.getByRole("heading", { name: "코너킥 장면" })).toBeInTheDocument();
            // 화면의 적용 판본 미확정 · 참고 규정 요소의 화면 표시 확인
            expect(screen.getByText("적용 판본 미확정 · 참고 규정")).toBeInTheDocument();
            // 조건목록 시험용 화면의 코너킥 검토 조건 요소 준비
            const conditions = screen.getByRole("region", { name: "코너킥 검토 조건" });
            // 화면의 조건 미확인 요소의 항목 수 4 확인
            expect(within(conditions).getAllByText(/조건 미확인/)).toHaveLength(4);
            // 코너킥 필터 조건목록의 각 사례 순회
            for (const condition of corner.filter!.conditions!)
                // 시험자료 결과 문구요소조회 결과의 화면 표시 확인
                expect(within(conditions).getByText(condition.description)).toBeInTheDocument();
            // 화면의 장면 캐러셀 요소 요소조회 결과의 지정 속성 적용 확인
            expect(
                screen.getByRole("region", { name: "장면 캐러셀" }).querySelector("video")
            ).toHaveAttribute(
                "src",
                `/api/analyses/${actual.analysisId}/evidence/${clip!.evidenceId}`
            );
            // 화면의 파울 가능성 있음 요소의 화면에 표시되지 않음 확인
            expect(screen.queryByText("파울 가능성 있음")).not.toBeInTheDocument();
            // 화면 역할요소검색 결과의 화면에 표시되지 않음 확인
            expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
            // 화면 역할요소검색 결과의 화면에 표시되지 않음 확인
            expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
            // 실제값 진단에 따른 처리 경로 분기
            if (actual.diagnostics) {
                // 실제값 진단 인식완료 사건 개수의 기대값 실제값 후보목록 길이 일치 확인
                expect(actual.diagnostics.recognizedEventCount).toBe(actual.candidates.length);
                // 실제값 후보목록 전체충족 결과의 기대값 참 일치 확인
                expect(
                    actual.candidates.every(
                        (candidate) =>
                            candidate.sceneEvent?.kind === "CORNER_KICK" &&
                            candidate.sceneEvent.status === "OBSERVED"
                    )
                ).toBe(true);
                // 화면 역할요소조회 결과의 지정 형식 문자열 문구 표시 확인
                expect(screen.getByRole("status")).toHaveTextContent(
                    `인식된 장면 ${actual.diagnostics.recognizedEventCount}건`
                );
                // 화면의 처리 진단 요소의 지정 형식 문자열 문구 표시 확인
                expect(screen.getByRole("region", { name: "처리 진단" })).toHaveTextContent(
                    `사건 종류를 인식하지 못한 내부 후보 ${actual.diagnostics.rawProposalCount}건`
                );
                // 화면의 근거 부족 판단 보류 규정 필터 확인 요소의 화면에 표시되지 않음 확인
                expect(
                    screen.queryByText(/근거 부족 \d+건|판단 보류 \d+건|규정 필터 확인 \d+건/)
                ).not.toBeInTheDocument();
            }
            // 실제값 후보목록 길이 비교 조건에 따른 처리 경로 분기
            if (actual.candidates.length > 1) {
                // 화면의 이전 장면 다음 장면 요소에 사용자 클릭 이벤트 전달
                fireEvent.click(
                    screen.getByRole("button", {
                        name: cornerIndex > 0 ? "이전 장면" : "다음 장면"
                    })
                );
                // 코너킥 버튼의 지정 속성 미적용 확인
                expect(cornerButton).not.toHaveAttribute("aria-current", "true");
                // 코너킥 버튼에 사용자 클릭 이벤트 전달
                fireEvent.click(cornerButton);
                // 코너킥 버튼의 지정 속성 적용 확인
                expect(cornerButton).toHaveAttribute("aria-current", "true");
                // 화면의 코너킥 장면 요소의 화면 표시 확인
                expect(screen.getByRole("heading", { name: "코너킥 장면" })).toBeInTheDocument();
                // 화면의 장면 캐러셀 요소 요소조회 결과의 지정 속성 적용 확인
                expect(
                    screen.getByRole("region", { name: "장면 캐러셀" }).querySelector("video")
                ).toHaveAttribute(
                    "src",
                    `/api/analyses/${actual.analysisId}/evidence/${clip!.evidenceId}`
                );
            }
        }
    );
});
