// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import * as React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { pipelineFilter } from "@replay/rule-engine";
import {
    DUAL_EDITION_NOTICE,
    officialPrecedents,
    reviewRuleGuides,
    ruleSet
} from "@replay/rule-data";
import type { AnalysisView } from "@replay/application";
import type {
    ReviewAssistView,
    ReviewSceneView,
    VarScopeEvaluation
} from "@replay/shared-types";
import { analysis } from "../../../test/fixtures/result";
import { SceneView } from "./index";
import { automaticJudgment } from "../../../test/fixtures/automatic";

// 화면 표시 전용 서버 응답 모형이며 실제 영상 출처 일치나 규정 평가를 검증하지 않음
const completedScope: VarScopeEvaluation = {
    kind: "COMPETITION_VAR_SCOPE",
    status: "COMPLETED",
    topic: "GOAL_RELATED",
    included: true,
    question: "득점 관련 장면이 대회 VAR 적용 범위에 포함되는가?",
    explanation: "대회요강의 득점 관련 범위에 포함됩니다",
    competition: "K리그1",
    season: "2026",
    ruleVersionId: "ui-only-competition-rule",
    citations: [],
    delegations: [],
    evidenceIds: [],
    notAssessed: [
        "FOUL_DECISION",
        "REFEREE_DECISION_CORRECTNESS",
        "VAR_CHECK_PERFORMED",
        "VAR_INTERVENTION_NECESSITY",
        "REVIEW_TIME_WINDOW",
        "IFAB_EDITION_ADOPTION"
    ],
    provenance: {
        origin: "VIDEO_CUE_AND_COMPETITION_RULES",
        evaluatorVersion: "competition-var-scope-v1",
        sourceSha256: "a".repeat(64),
        matchKey: "ui-only-match",
        sourceUrls: ["https://example.test/ui-only-source"],
        cueMethod: "broadcast-goal-glyphs-v1",
        cueStartMs: 0,
        cueEndMs: 1000,
        ruleDocumentSha256: "b".repeat(64)
    }
};

// 장면 보기 테스트
describe("SceneView", () => {
    it("automatic pushing rule label", () => {
        // 기본자료 시험용 분석 결과 준비
        const base = analysis(1);
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(
            <SceneView
                analysis={{
                    ...base,
                    resultPolicy: "COMPLETED_ONLY",
                    candidates: [
                        {
                            ...base.candidates[0]!,
                            automaticJudgment: automaticJudgment(),
                            signalScore: null
                        }
                    ]
                }}
            />
        );
        // 화면의 밀기 평가 장면 01 요소의 화면 표시 확인
        expect(screen.getByRole("button", { name: /밀기 평가 장면 01/ })).toBeInTheDocument();
        // 화면의 화면 변화 점수이며 파울 확률이 아님 요소의 화면에 표시되지 않음 확인
        expect(
            screen.queryByLabelText("화면 변화 점수이며 파울 확률이 아님")
        ).not.toBeInTheDocument();
    });
    afterEach(() => {
        // 테스트 문서 구조 정리
        cleanup();
    });

    it("button arrow scene step", () => {
        // 장면 캐러셀 렌더링
        render(<SceneView analysis={analysis()} />);
        // 화면 문구요소조회 결과의 화면 표시 확인
        expect(screen.getByText("01 / 03")).toBeInTheDocument();
        // 다음 장면 버튼 이동
        fireEvent.click(screen.getByRole("button", { name: "다음 장면" }));
        // 화면 문구요소조회 결과의 화면 표시 확인
        expect(screen.getByText("02 / 03")).toBeInTheDocument();
        // 키보드 다음 장면 이동
        fireEvent.keyDown(screen.getByLabelText("장면 캐러셀"), { key: "ArrowRight" });
        // 화면 문구요소조회 결과의 화면 표시 확인
        expect(screen.getByText("03 / 03")).toBeInTheDocument();
        // 화면의 다음 장면 요소의 비활성화 상태 확인
        expect(screen.getByRole("button", { name: "다음 장면" })).toBeDisabled();
    });

    it("single active video element", () => {
        // 선택 장면 미디어 렌더링
        const { container } = render(<SceneView analysis={analysis()} />);
        // 화면컨테이너 질의 전체 결과의 항목 수 1 확인
        expect(container.querySelectorAll("video")).toHaveLength(1);
    });

    it.each(["legacy", "diagnostic", "completed-only"] as const)(
        "completed scope initial selection (%s)",
        (mode) => {
            // 기본자료 시험용 분석 결과 준비
            const base = analysis(4);
            // 화면자료 시험 입력으로 기존 항목 및 기존 항목 및 기존 항목 및 후보목록 자료 생성
            const view: AnalysisView = {
                ...base,
                ...(mode === "completed-only" ? { resultPolicy: "COMPLETED_ONLY" as const } : {}),
                ...(mode === "diagnostic"
                    ? {
                          diagnostics: {
                              rawProposalCount: 4,
                              invalidOutputCount: 0,
                              recognizedEventCount: 3,
                              supportedEventTypes: ["CORNER_KICK", "GOAL_GRAPHIC"] as const,
                              reasons: []
                          }
                      }
                    : {}),
                candidates: base.candidates.map((candidate, index) =>
                    index === 0
                        ? {
                              ...candidate,
                              sceneEvent: {
                                  kind: "CORNER_KICK",
                                  status: "OBSERVED",
                                  method: "corner-geometry-motion-v1",
                                  startMs: 0,
                                  endMs: 2000,
                                  restartMs: 1000,
                                  evidenceTimestampsMs: [0, 1000]
                              },
                              filter: {
                                  status: "OBSERVED",
                                  situation: "CORNER_KICK",
                                  filterVersion: "pipeline-rules-v3",
                                  reasonCodes: [],
                                  missingFields: [],
                                  ruleReferences: [],
                                  evidenceIds: []
                              }
                          }
                        : index < 3
                          ? {
                                ...candidate,
                                signalScore: 0,
                                varScopeEvaluation: completedScope,
                                filter: {
                                    status: "UNDETERMINED",
                                    filterVersion: "pipeline-rules-v3",
                                    reasonCodes: ["CONTACT_UNOBSERVED"],
                                    missingFields: ["contact"],
                                    ruleReferences: [],
                                    evidenceIds: []
                                }
                            }
                          : candidate
                )
            };
            // 화면컨테이너 시험용 화면렌더링 결과 준비
            const { container, rerender } = render(<SceneView analysis={view} />);

            // 화면 문구요소조회 결과의 화면 표시 확인
            expect(screen.getByText("02 / 04")).toBeInTheDocument();
            // 화면의 득점 관련 장면 02 요소의 지정 속성 적용 확인
            expect(screen.getByRole("button", { name: /득점 관련 장면 02/ })).toHaveAttribute(
                "aria-current",
                "true"
            );
            // 화면컨테이너 요소조회 결과의 득점 관련 장면 02 문구 표시 확인
            expect(container.querySelector(".scene-caption")).toHaveTextContent(
                "득점 관련 장면 02"
            );
            // 화면컨테이너 질의 전체 결과의 항목 수 1 확인
            expect(container.querySelectorAll("video")).toHaveLength(1);
            // 영상조각 시험용 화면자료 후보목록 중 선택 항목 근거 조회 결과 준비
            const clip = view.candidates[1]!.evidence!.find((item) => item.kind === "CLIP")!;
            // 화면컨테이너 요소조회 결과의 지정 속성 적용 확인
            expect(container.querySelector("video")).toHaveAttribute(
                "src",
                `/api/analyses/${view.analysisId}/evidence/${clip.evidenceId}`
            );
            // 화면의 장면 캐러셀 요소에 사용자 키 이벤트 전달
            fireEvent.keyDown(screen.getByLabelText("장면 캐러셀"), { key: "ArrowLeft" });
            // 화면 문구요소조회 결과의 화면 표시 확인
            expect(screen.getByText("01 / 04")).toBeInTheDocument();
            // 화면의 다음 장면 요소에 사용자 클릭 이벤트 전달
            fireEvent.click(screen.getByRole("button", { name: "다음 장면" }));
            // 화면 문구요소조회 결과의 화면 표시 확인
            expect(screen.getByText("02 / 04")).toBeInTheDocument();
            // 화면의 후보 장면 04 요소에 사용자 클릭 이벤트 전달
            fireEvent.click(screen.getByRole("button", { name: /후보 장면 04/ }));
            // 갱신된 분석 자료로 장면 화면 다시 렌더링
            rerender(<SceneView analysis={{ ...view }} />);
            // 화면 문구요소조회 결과의 화면 표시 확인
            expect(screen.getByText("04 / 04")).toBeInTheDocument();
        }
    );

    it("goal frame fallback label", () => {
        // 기본자료 시험용 분석 결과 준비
        const base = analysis(1);
        // 후보 시험용 기본자료 후보목록 중 선택 항목 준비
        const candidate = base.candidates[0]!;
        // 화면자료 시험 입력으로 기존 항목 및 후보목록 자료 생성
        const view = {
            ...base,
            candidates: [
                {
                    ...candidate,
                    varScopeEvaluation: completedScope,
                    evidence: candidate.evidence!.filter((item) => item.kind === "FRAME")
                }
            ]
        };
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(<SceneView analysis={view} />);

        // 화면의 득점 관련 장면 01 핵심 프레임 요소의 화면 표시 확인
        expect(
            screen.getByRole("img", { name: "득점 관련 장면 01 핵심 프레임" })
        ).toBeInTheDocument();
    });

    it.each([null, "ifab-2026-27"])(
        "first recognized corner focus (%s)",
        (versionId) => {
            // 기본자료 시험용 분석 결과 준비
            const base = analysis();
            // 장면 사건 시험용 종류 코너킥 및 상태 관측완료 및 방법 코너킥 및 시작시각 1000 자료 준비
            const sceneEvent = {
                kind: "CORNER_KICK",
                status: "OBSERVED",
                method: "corner-geometry-motion-v1",
                startMs: 1000,
                endMs: 3000,
                restartMs: 2000,
                evidenceTimestampsMs: [1000, 2000, 2500]
            } as const;
            // 코너킥 시험 입력으로 기존 항목 및 장면 사건 자료 생성
            const corner = { ...base.candidates[1]!, sceneEvent };
            // 필터 시험용 파이프라인 필터 결과 준비
            const filter = pipelineFilter(
                { ...corner, category: "OTHER", evidenceIds: ["corner-frame"] },
                versionId ? ruleSet(versionId) : null
            );
            // 화면자료 시험 입력으로 기존 항목 및 후보목록 자료 생성
            const view = {
                ...base,
                candidates: [base.candidates[0]!, { ...corner, filter }, base.candidates[2]!]
            };
            // 화면컨테이너 시험용 화면렌더링 결과 준비
            const { container, rerender } = render(<SceneView analysis={view} />);
            // 화면 문구요소조회 결과의 화면 표시 확인
            expect(screen.getByText("02 / 03")).toBeInTheDocument();
            // 화면의 코너킥 장면 02 요소의 지정 속성 적용 확인
            expect(screen.getByRole("button", { name: /코너킥 장면 02/ })).toHaveAttribute(
                "aria-current",
                "true"
            );
            // 화면의 코너킥 장면 요소의 화면 표시 확인
            expect(screen.getByRole("heading", { name: "코너킥 장면" })).toBeInTheDocument();
            // 화면컨테이너 요소조회 결과의 코너킥 장면 02 문구 표시 확인
            expect(container.querySelector(".scene-caption")).toHaveTextContent("코너킥 장면 02");
            // 화면의 장면 캐러셀 요소에 사용자 키 이벤트 전달
            fireEvent.keyDown(screen.getByLabelText("장면 캐러셀"), { key: "ArrowLeft" });
            // 화면 문구요소조회 결과의 화면 표시 확인
            expect(screen.getByText("01 / 03")).toBeInTheDocument();
            // 화면의 다음 장면 요소에 사용자 클릭 이벤트 전달
            fireEvent.click(screen.getByRole("button", { name: "다음 장면" }));
            // 화면 문구요소조회 결과의 화면 표시 확인
            expect(screen.getByText("02 / 03")).toBeInTheDocument();
            // 화면의 후보 장면 03 요소에 사용자 클릭 이벤트 전달
            fireEvent.click(screen.getByRole("button", { name: /후보 장면 03/ }));
            // 갱신된 분석 자료로 장면 화면 다시 렌더링
            rerender(<SceneView analysis={{ ...view }} />);
            // 화면 문구요소조회 결과의 화면 표시 확인
            expect(screen.getByText("03 / 03")).toBeInTheDocument();
        }
    );

    it("corner frame fallback label", () => {
        // 기본자료 시험용 분석 결과 준비
        const base = analysis(1);
        // 코너킥 시험용 기본자료 후보목록 중 선택 항목 준비
        const corner = base.candidates[0]!;
        // 화면자료 시험 입력으로 기존 항목 및 후보목록 자료 생성
        const view = {
            ...base,
            candidates: [
                {
                    ...corner,
                    evidence: corner.evidence!.filter((item) => item.kind === "FRAME"),
                    sceneEvent: {
                        kind: "CORNER_KICK",
                        status: "OBSERVED",
                        method: "corner-geometry-motion-v1",
                        startMs: 0,
                        endMs: 2000,
                        restartMs: 1000,
                        evidenceTimestampsMs: [0, 1000]
                    } as const,
                    filter: {
                        status: "OBSERVED",
                        situation: "CORNER_KICK",
                        referenceOnly: true,
                        filterVersion: "pipeline-rules-v3",
                        reasonCodes: [],
                        missingFields: [],
                        ruleReferences: [],
                        evidenceIds: []
                    } as const
                }
            ]
        };
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(<SceneView analysis={view} />);
        // 화면의 코너킥 장면 01 핵심 프레임 요소의 화면 표시 확인
        expect(screen.getByRole("img", { name: "코너킥 장면 01 핵심 프레임" })).toBeInTheDocument();
    });

    it("scoped empty state copy", () => {
        // 시험자료 시험 입력으로 기존 항목 및 진단 자료 생성
        const scoped = {
            ...analysis(0),
            diagnostics: {
                rawProposalCount: 39,
                invalidOutputCount: 0,
                recognizedEventCount: 0,
                supportedEventTypes: ["CORNER_KICK"] as const,
                reasons: ["INCIDENT_UNCLASSIFIED"]
            }
        };
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(<SceneView analysis={scoped} />);
        // 화면의 인식된 코너킥 장면이 없습니다 요소의 화면 표시 확인
        expect(
            screen.getByRole("heading", { name: "인식된 코너킥 장면이 없습니다" })
        ).toBeInTheDocument();
        // 화면의 다른 사건이나 파울이 없다는 뜻은 아닙니다 요소의 화면 표시 확인
        expect(screen.getByText(/다른 사건이나 파울이 없다는 뜻은 아닙니다/)).toBeInTheDocument();
        // 화면의 탐지된 주요 장면이 없습니다 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByText("탐지된 주요 장면이 없습니다")).not.toBeInTheDocument();
    });

    it("no-result non-foul notice", () => {
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(
            <SceneView
                analysis={{
                    ...analysis(0),
                    resultPolicy: "COMPLETED_ONLY",
                    evaluatedCount: 0,
                    judgmentStatus: "NOT_EVALUATED"
                }}
            />
        );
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
        // 화면의 장면 캐러셀 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByRole("region", { name: "장면 캐러셀" })).not.toBeInTheDocument();
        // 화면의 인식 범위 규정 판단 근거 부족 조건 미확인 판단 보류 요소의 화면에 표시되지 않음 확인
        expect(
            screen.queryByText(/인식 범위|규정 판단 근거 부족|조건 미확인|판단 보류/)
        ).not.toBeInTheDocument();
    });

    it.each([
        { status: "FAILED" },
        { stage: "FAILED" },
        { failureCode: "VIDEO_PROCESSING_FAILED" }
    ])("processing failure vs empty %j", (failure) => {
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(
            <SceneView analysis={{ ...analysis(0), resultPolicy: "COMPLETED_ONLY", ...failure }} />
        );
        // 화면의 영상 처리를 완료하지 못했습니다 요소의 화면 표시 확인
        expect(
            screen.getByRole("heading", { name: "영상 처리를 완료하지 못했습니다" })
        ).toBeInTheDocument();
        // 화면의 처리 오류로 완료된 분석 결과를 제공할 수 없습니다 파울이 없다는 판정은 아닙니다 요소의 화면 표시 확인
        expect(
            screen.getByText(
                "처리 오류로 완료된 분석 결과를 제공할 수 없습니다. 파울이 없다는 판정은 아닙니다"
            )
        ).toBeInTheDocument();
        // 화면의 완료된 분석 결과가 없습니다 요소의 화면에 표시되지 않음 확인
        expect(
            screen.queryByRole("heading", { name: "완료된 분석 결과가 없습니다" })
        ).not.toBeInTheDocument();
    });

    it("unassigned policy processing failure", () => {
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(
            <SceneView
                analysis={{
                    ...analysis(0),
                    status: "FAILED",
                    stage: "FAILED",
                    failureCode: "WORKER_ERROR"
                }}
            />
        );
        // 화면의 영상 처리를 완료하지 못했습니다 요소의 화면 표시 확인
        expect(
            screen.getByRole("heading", { name: "영상 처리를 완료하지 못했습니다" })
        ).toBeInTheDocument();
        // 화면의 탐지된 주요 장면이 없습니다 요소의 화면에 표시되지 않음 확인
        expect(
            screen.queryByRole("heading", { name: "탐지된 주요 장면이 없습니다" })
        ).not.toBeInTheDocument();
    });

    it("scoped corner without video evidence", () => {
        // 기본자료 시험용 분석 결과 준비
        const base = analysis(2);
        // 시험자료 시험 입력으로 기존 항목 및 진단 및 후보목록 자료 생성
        const scoped = {
            ...base,
            diagnostics: {
                rawProposalCount: 39,
                invalidOutputCount: 0,
                recognizedEventCount: 2,
                supportedEventTypes: ["CORNER_KICK"] as const,
                reasons: ["INCIDENT_UNCLASSIFIED"]
            },
            candidates: base.candidates.map((candidate, index) => ({
                ...candidate,
                judgment: null,
                evidence: index === 0 ? [] : (candidate.evidence ?? []),
                sceneEvent: {
                    kind: "CORNER_KICK",
                    status: "OBSERVED",
                    method: "corner-geometry-motion-v1",
                    startMs: candidate.startMs,
                    endMs: candidate.endMs,
                    restartMs: candidate.anchorMs!,
                    evidenceTimestampsMs: [candidate.startMs, candidate.anchorMs!]
                } as const,
                filter:
                    index === 0
                        ? ({
                              filterVersion: "pipeline-rules-v3",
                              status: "UNDETERMINED",
                              reasonCodes: ["EVIDENCE_UNAVAILABLE"],
                              missingFields: ["evidence"],
                              ruleReferences: [],
                              evidenceIds: []
                          } as const)
                        : ({
                              filterVersion: "pipeline-rules-v3",
                              status: "OBSERVED",
                              situation: "CORNER_KICK",
                              reasonCodes: ["SITUATION_OBSERVED"],
                              missingFields: [],
                              ruleReferences: [],
                              evidenceIds: []
                          } as const)
            }))
        };
        // 화면컨테이너 시험용 화면렌더링 결과 준비
        const { container } = render(<SceneView analysis={scoped} />);
        // 화면 문구요소조회 결과의 화면 표시 확인
        expect(screen.getByText("01 / 02")).toBeInTheDocument();
        // 화면의 코너킥 장면 01 요소의 지정 속성 적용 확인
        expect(screen.getByRole("button", { name: /코너킥 장면 01/ })).toHaveAttribute(
            "aria-current",
            "true"
        );
        // 화면컨테이너 요소조회 결과의 영상 근거 제공 불가 문구 표시 확인
        expect(container.querySelector(".scene-media")).toHaveTextContent("영상 근거 제공 불가");
        // 화면의 영상 준비 중 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByText("영상 준비 중")).not.toBeInTheDocument();
        // 화면의 다음 장면 요소에 사용자 클릭 이벤트 전달
        fireEvent.click(screen.getByRole("button", { name: "다음 장면" }));
        // 화면 문구요소조회 결과의 화면 표시 확인
        expect(screen.getByText("02 / 02")).toBeInTheDocument();
        // 화면컨테이너 요소조회 결과의 화면 표시 확인
        expect(container.querySelector("video")).toBeInTheDocument();
        // 화면의 장면 캐러셀 요소에 사용자 키 이벤트 전달
        fireEvent.keyDown(screen.getByLabelText("장면 캐러셀"), { key: "ArrowLeft" });
        // 화면 문구요소조회 결과의 화면 표시 확인
        expect(screen.getByText("01 / 02")).toBeInTheDocument();
        // 화면컨테이너 요소조회 결과의 영상 근거 제공 불가 문구 표시 확인
        expect(container.querySelector(".scene-media")).toHaveTextContent("영상 근거 제공 불가");
    });

    it("triage review switcher playback navigation and guide shortcut", () => {
        // 완료 분석 결과와 미확정 경합 검토 후보 묶음 준비
        const base = analysis(2);
        const reviewScenes: readonly ReviewSceneView[] = [
            {
                id: "review-1",
                index: 1,
                kind: "DUEL_CONTACT" as ReviewSceneView["kind"],
                title: "근접 경합 후보",
                summary: "두 선수가 가까이 붙은 구간이며 실제 접촉이나 반칙 여부는 확정되지 않았습니다",
                startMs: 12000,
                endMs: 16000,
                recommendedTopics: ["FOUL_JUDGMENT", "RESTART_DECISION"],
                evidence: [
                    { evidenceId: "rev-frame-1", kind: "FRAME" },
                    { evidenceId: "rev-clip-1", kind: "CLIP" }
                ]
            },
            {
                id: "review-2",
                index: 2,
                kind: "CORNER_PATTERN",
                title: "코너킥 구간 후보",
                summary: "코너 부근 재개 패턴이 관찰된 미확정 구간입니다",
                startMs: 31000,
                endMs: 36000,
                recommendedTopics: ["CORNER_RESTART", "VAR_INTERVENTION"],
                evidence: [
                    { evidenceId: "rev-frame-2", kind: "FRAME" },
                    { evidenceId: "rev-clip-2", kind: "CLIP" }
                ]
            },
            {
                id: "review-3",
                index: 3,
                kind: "WHISTLE_STOP" as ReviewSceneView["kind"],
                title: "휘슬 중단 후보",
                summary: "휘슬 음향 신호가 포착된 미확정 검토 구간입니다",
                startMs: 50000,
                endMs: 54000,
                recommendedTopics: ["VAR_INTERVENTION"],
                evidence: [{ evidenceId: "rev-frame-3", kind: "FRAME" }]
            }
        ];
        const reviewAssist: ReviewAssistView = {
            editionNotice: DUAL_EDITION_NOTICE,
            matchedMatchKey: null,
            ruleGuides: reviewRuleGuides(),
            reviewScenes,
            precedents: officialPrecedents()
        };
        const { container } = render(<SceneView analysis={base} assist={reviewAssist} />);

        // 기본 탭은 확정 분석 장면으로 유지되어 기존 동작 보존 확인
        const completedTab = screen.getByRole("tab", { name: "확정 분석 장면 (2)" });
        const reviewTab = screen.getByRole("tab", { name: "경합·문제 후보 (3 · 미확정)" });
        expect(completedTab).toHaveAttribute("aria-selected", "true");
        expect(reviewTab).toHaveAttribute("aria-selected", "false");
        expect(screen.getByText("01 / 02")).toBeInTheDocument();

        // 경합 문제 후보 탭 전환 시 메인 재생기와 하단 목록이 미확정 후보로 교체됨 확인
        fireEvent.click(reviewTab);
        expect(reviewTab).toHaveAttribute("aria-selected", "true");
        expect(screen.getByText("01 / 03")).toBeInTheDocument();
        expect(container.querySelector("video")).toHaveAttribute(
            "src",
            `/api/analyses/${base.analysisId}/evidence/rev-clip-1`
        );
        expect(container.querySelector(".scene-caption")).toHaveTextContent("근접 경합 후보 01");

        // 우측 미확정 검토 후보 카드의 배지와 경계 문구 및 반칙 주장 부재 확인
        const reviewCard = screen.getByRole("region", { name: "미확정 검토 후보" });
        expect(reviewCard).toHaveTextContent("근접 경합 · 미확정");
        expect(reviewCard).toHaveTextContent(reviewScenes[0]!.summary);
        expect(reviewCard).toHaveTextContent(
            "자동으로 포착된 검토 후보이며 반칙 확정이나 VAR 개입 판정이 아닙니다"
        );
        expect(reviewCard).not.toHaveTextContent(/파울 가능성 있음|잡기 반칙 성립|밀기 반칙 성립/);

        // 하단 검토 후보 목록의 미확정 후보 배지 표시 확인
        const reviewRail = screen.getByRole("complementary", { name: "미확정 검토 후보 목록" });
        expect(within(reviewRail).getAllByText("미확정 후보")).toHaveLength(3);

        // 버튼 이동과 키보드 이동으로 검토 후보 클립과 프레임 대체 표시 전환 확인
        fireEvent.click(screen.getByRole("button", { name: "다음 장면" }));
        expect(screen.getByText("02 / 03")).toBeInTheDocument();
        expect(container.querySelector("video")).toHaveAttribute(
            "src",
            `/api/analyses/${base.analysisId}/evidence/rev-clip-2`
        );
        expect(screen.getByRole("region", { name: "미확정 검토 후보" })).toHaveTextContent(
            "코너킥 관찰 · 미확정"
        );

        fireEvent.keyDown(screen.getByLabelText("장면 캐러셀"), { key: "ArrowRight" });
        expect(screen.getByText("03 / 03")).toBeInTheDocument();
        expect(
            screen.getByRole("img", { name: "휘슬 중단 후보 03 핵심 프레임" })
        ).toBeInTheDocument();
        expect(screen.getByRole("region", { name: "미확정 검토 후보" })).toHaveTextContent(
            "휘슬 중단 · 미확정"
        );
        expect(screen.getByRole("button", { name: "다음 장면" })).toBeDisabled();

        fireEvent.keyDown(screen.getByLabelText("장면 캐러셀"), { key: "ArrowLeft" });
        expect(screen.getByText("02 / 03")).toBeInTheDocument();

        // 추천 규정 바로가기 버튼 클릭 시 우측 패널이 쉬운 규정 기준 해당 주제로 바로 전환됨 확인
        fireEvent.click(screen.getByRole("button", { name: "코너킥 기준 보기 →" }));
        expect(screen.getByRole("tab", { name: "쉬운 규정 기준" })).toHaveAttribute(
            "aria-selected",
            "true"
        );
        expect(screen.getByRole("button", { name: "코너킥" })).toHaveAttribute(
            "aria-pressed",
            "true"
        );

        // 확정 분석 장면 탭 복귀 시 기존 후보 재생과 설명 패널 복원 확인
        fireEvent.click(completedTab);
        expect(completedTab).toHaveAttribute("aria-selected", "true");
        expect(screen.getByText("01 / 02")).toBeInTheDocument();
        expect(screen.queryByRole("region", { name: "미확정 검토 후보" })).not.toBeInTheDocument();
    });

    it("four foul-type review triage cards show non-final disclaimer and guide jump", () => {
        // 네 가지 반칙 유형 검토 후보 묶음 준비
        const base = analysis(1);
        const reviewScenes: readonly ReviewSceneView[] = [
            {
                id: "hold-1",
                index: 1,
                kind: "HOLDING_REVIEW",
                title: "잡기 경합 검토 후보",
                summary:
                    "잡기 동작 가능성이 감지된 검토 후보 구간입니다. 자동 반칙 확정이 아니므로 규정 기준으로 직접 확인하세요",
                startMs: 10000,
                endMs: 13000,
                recommendedTopics: ["FOUL_JUDGMENT", "RESTART_DECISION"],
                evidence: [{ evidenceId: "hold-clip", kind: "CLIP" }]
            },
            {
                id: "push-2",
                index: 2,
                kind: "PUSHING_REVIEW",
                title: "밀기 경합 검토 후보",
                summary:
                    "밀기 동작 가능성이 감지된 검토 후보 구간입니다. 자동 반칙 확정이 아니므로 정상 속도와 규정 기준으로 직접 확인하세요",
                startMs: 20000,
                endMs: 23000,
                recommendedTopics: ["FOUL_JUDGMENT", "RESTART_DECISION"],
                evidence: [{ evidenceId: "push-clip", kind: "CLIP" }]
            },
            {
                id: "tackle-3",
                index: 3,
                kind: "TACKLE_REVIEW",
                title: "태클 경합 검토 후보",
                summary:
                    "태클 동작 가능성이 감지된 검토 후보 구간입니다. 자동 반칙 확정이 아니므로 공 접촉 순서와 위험성을 직접 확인하세요",
                startMs: 30000,
                endMs: 33000,
                recommendedTopics: ["FOUL_JUDGMENT", "VAR_INTERVENTION"],
                evidence: [{ evidenceId: "tackle-clip", kind: "CLIP" }]
            },
            {
                id: "handball-4",
                index: 4,
                kind: "HANDBALL_REVIEW",
                title: "핸드볼 검토 후보",
                summary:
                    "공과 팔의 근접 및 궤적 변화가 감지된 검토 후보 구간입니다. 자동 반칙 확정이 아니므로 고의성과 팔 위치를 직접 확인하세요",
                startMs: 40000,
                endMs: 43000,
                recommendedTopics: ["FOUL_JUDGMENT", "VAR_INTERVENTION"],
                evidence: [{ evidenceId: "handball-clip", kind: "CLIP" }]
            }
        ];
        const reviewAssist: ReviewAssistView = {
            editionNotice: DUAL_EDITION_NOTICE,
            matchedMatchKey: null,
            ruleGuides: reviewRuleGuides(),
            reviewScenes,
            precedents: officialPrecedents()
        };
        render(<SceneView analysis={base} assist={reviewAssist} />);

        // 검토 후보 탭 전환 확인
        fireEvent.click(screen.getByRole("tab", { name: "경합·문제 후보 (4 · 미확정)" }));
        const expectedBadges = [
            "잡기 검토 후보",
            "밀기 검토 후보",
            "태클 검토 후보",
            "핸드볼 검토 후보"
        ] as const;
        expectedBadges.forEach((badgeLabel, step) => {
            if (step > 0) {
                fireEvent.click(screen.getByRole("button", { name: "다음 장면" }));
            }
            const card = screen.getByRole("region", { name: "미확정 검토 후보" });
            // 유형별 검토 후보 배지와 반칙 확정 아님 명시 확인
            expect(within(card).getByText(badgeLabel)).toBeInTheDocument();
            expect(within(card).getByText("반칙 확정 아님")).toBeInTheDocument();
            // 완료 반칙 결론 문구 미노출 확인
            expect(card).not.toHaveTextContent(
                /잡기 반칙 성립|밀기 반칙 성립|태클 반칙 성립|핸드볼 반칙 성립/
            );
        });

        // 쉬운 규정 기준 바로가기 클릭 시 태클과 핸드볼 기준 표시 확인
        fireEvent.click(screen.getByRole("button", { name: "반칙 여부 기준 보기 →" }));
        expect(screen.getByRole("tab", { name: "쉬운 규정 기준" })).toHaveAttribute(
            "aria-selected",
            "true"
        );
        expect(screen.getByText(/태클 시 공 먼저 터치/)).toBeInTheDocument();
        expect(screen.getByText(/핸드볼 \(겨드랑이 아래 팔·손\)/)).toBeInTheDocument();
    });
});
