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
import { reviewStory, sceneShortLabel } from "./guide";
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

        // 사건 우선 초기 선택으로 문제 장면 타임라인의 첫 반칙 경합 후보가 바로 선택됨 확인
        const timeline = screen.getByRole("complementary", { name: "경기 장면 타임라인" });
        const filters = screen.getByRole("group", { name: "장면 분류 필터" });
        expect(within(filters).getByRole("button", { name: /문제 장면.*5/ })).toHaveAttribute(
            "aria-pressed",
            "true"
        );
        expect(within(filters).getByRole("button", { name: /반칙·경합.*3/ })).toBeInTheDocument();
        expect(within(filters).getByRole("button", { name: /휘슬·중단.*2/ })).toBeInTheDocument();
        expect(screen.getByText("03 / 05")).toBeInTheDocument();
        expect(container.querySelector("video")).toHaveAttribute(
            "src",
            `/api/analyses/${base.analysisId}/evidence/rev-clip-1`
        );
        expect(container.querySelector(".scene-caption")).toHaveTextContent("근접 경합 후보 03");

        // 우측 미확정 검토 후보 카드의 배지와 3단 문제-규정-결론 설명 및 반칙 주장 부재 확인
        const reviewCard = screen.getByRole("region", { name: "미확정 검토 후보" });
        expect(reviewCard).toHaveTextContent("근접 경합 · 자동 확정 아님");
        expect(reviewCard).toHaveTextContent("왜 이 장면이 문제인가요");
        expect(reviewCard).toHaveTextContent("IFAB 규정에 이런 내용이 있습니다");
        expect(reviewCard).toHaveTextContent("그래서 이 장면은 이렇게 판단합니다");
        expect(reviewCard).toHaveTextContent(
            "자동 포착 검토 후보이며 VAR 개입 확정이 아닙니다 · 영상 근거와 규정을 함께 확인하세요"
        );
        expect(reviewCard).not.toHaveTextContent(/파울 가능성 있음|잡기 반칙 성립|밀기 반칙 성립/);
        // 별도 쉬운 규정 기준 탭으로 설명을 쪼개지 않고 카드 안에 통합 표시됨 확인
        expect(screen.queryByRole("tab", { name: "쉬운 규정 기준" })).not.toBeInTheDocument();

        // 좌측 통합 타임라인의 검토 후보 표기 확인
        expect(within(timeline).getAllByText("검토 후보")).toHaveLength(3);

        // 버튼 이동과 키보드 이동으로 시간순 다음 검토 후보 클립과 프레임 대체 표시 전환 확인
        fireEvent.click(screen.getByRole("button", { name: "다음 장면" }));
        expect(screen.getByText("04 / 05")).toBeInTheDocument();
        expect(container.querySelector("video")).toHaveAttribute(
            "src",
            `/api/analyses/${base.analysisId}/evidence/rev-clip-2`
        );
        expect(screen.getByRole("region", { name: "미확정 검토 후보" })).toHaveTextContent(
            "코너킥 관찰 · 자동 확정 아님"
        );
        expect(screen.getByRole("region", { name: "미확정 검토 후보" })).toHaveTextContent(
            "오프사이드 아님 · 정상 진행"
        );

        fireEvent.keyDown(screen.getByLabelText("장면 캐러셀"), { key: "ArrowRight" });
        expect(screen.getByText("05 / 05")).toBeInTheDocument();
        expect(
            screen.getByRole("img", { name: "휘슬 중단 후보 05 핵심 프레임" })
        ).toBeInTheDocument();
        expect(screen.getByRole("region", { name: "미확정 검토 후보" })).toHaveTextContent(
            "휘슬 포착 구간 · 자동 확정 아님"
        );
        expect(screen.getByRole("button", { name: "다음 장면" })).toBeDisabled();

        fireEvent.keyDown(screen.getByLabelText("장면 캐러셀"), { key: "ArrowLeft" });
        expect(screen.getByText("04 / 05")).toBeInTheDocument();

        // 첫 공개 후보 선택 시 기존 후보 재생과 설명 패널 복원 확인
        fireEvent.click(within(timeline).getByRole("button", { name: /후보 장면 01/ }));
        expect(screen.getByText("01 / 05")).toBeInTheDocument();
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

        // 사건 우선 규칙으로 첫 반칙 후보인 잡기 경합이 초기 선택됨 확인
        const expectedCards = [
            {
                badge: "잡기 검토 후보 · 자동 확정 아님",
                rule: "IFAB 제12조(Law 12.1 잡기) · 제14조(PK) · VAR 1항"
            },
            {
                badge: "밀기 검토 후보 · 자동 확정 아님",
                rule: "IFAB 제12조(Law 12.1 밀기) · 제14조 · VAR 3항"
            },
            {
                badge: "태클 검토 후보 · 자동 확정 아님",
                rule: "IFAB 제12조(Law 12.1 · 12.2) · VAR 3항"
            },
            {
                badge: "핸드볼 검토 후보 · 자동 확정 아님",
                rule: "IFAB 제12조(Law 12.1 핸드볼) · VAR 1항 · 3항"
            }
        ] as const;
        expectedCards.forEach(({ badge, rule }, step) => {
            if (step > 0) {
                fireEvent.click(screen.getByRole("button", { name: "다음 장면" }));
            }
            const card = screen.getByRole("region", { name: "미확정 검토 후보" });
            // 유형별 검토 후보 배지와 문제-규정-결론 설명 및 반칙 확정 아님 명시 확인
            expect(within(card).getByText(badge)).toBeInTheDocument();
            expect(within(card).getByText(rule)).toBeInTheDocument();
            expect(within(card).getByText("반칙 확정 아님")).toBeInTheDocument();
            // 완료 반칙 결론 문구 미노출 확인
            expect(card).not.toHaveTextContent(
                /잡기 반칙 성립|밀기 반칙 성립|태클 반칙 성립|핸드볼 반칙 성립/
            );
        });
    });

    it("problem-first foul scenes filter motion noise show whistle cue and control playback", () => {
        // 완료된 득점 범위 결과와 잡기·휘슬 후보 및 단순 변화 잡음 준비
        const base = analysis(1);
        const reviewScenes: readonly ReviewSceneView[] = [
            {
                id: "noise-motion",
                index: 1,
                kind: "MOTION_REVIEW",
                title: "주요 경합·변화 구간",
                summary: "단순 화면 변화 구간",
                startMs: 17000,
                endMs: 20000,
                recommendedTopics: ["FOUL_JUDGMENT"],
                evidence: [{ evidenceId: "noise-clip", kind: "CLIP" }]
            },
            {
                id: "hold-real",
                index: 2,
                kind: "HOLDING_REVIEW",
                title: "잡기 경합 검토 후보",
                summary: "잡기 후보",
                startMs: 344000,
                endMs: 350000,
                focusMs: 346500,
                whistleMs: 348700,
                recommendedTopics: ["FOUL_JUDGMENT", "RESTART_DECISION"],
                evidence: [{ evidenceId: "hold-real-clip", kind: "CLIP" }]
            }
        ];
        const reviewAssist: ReviewAssistView = {
            editionNotice: DUAL_EDITION_NOTICE,
            matchedMatchKey: null,
            ruleGuides: reviewRuleGuides(),
            reviewScenes,
            precedents: officialPrecedents()
        };
        const { container } = render(
            <SceneView
                analysis={{
                    ...base,
                    resultPolicy: "COMPLETED_ONLY",
                    evaluatedCount: 0,
                    completedScopeCount: 1,
                    candidates: [{ ...base.candidates[0]!, varScopeEvaluation: completedScope }]
                }}
                assist={reviewAssist}
            />
        );

        // 단순 화면 변화와 단순 정상 득점이 제외되고 문제 장면 목록에 반칙 후보가 바로 선택됨 확인
        expect(screen.queryByRole("button", { name: /득점 참고/ })).not.toBeInTheDocument();
        const timeline = screen.getByRole("complementary", { name: "경기 장면 타임라인" });
        expect(
            within(timeline).getByRole("button", { name: /잡기 경합 검토 후보 01/ })
        ).toHaveAttribute("aria-current", "true");
        const card = screen.getByRole("region", { name: "미확정 검토 후보" });
        expect(card).toHaveTextContent("05:46 무렵 상대를 붙잡는 동작이 포착된 장면");
        expect(card).toHaveTextContent("05:48 부근에서 주심 휘슬 소리가 함께 감지됐습니다");

        // 재생 속도 버튼과 핵심 순간 이동 조작이 영상 요소에 반영됨 확인
        const video = container.querySelector("video")!;
        Object.defineProperty(video, "duration", { value: 6, configurable: true });
        fireEvent.click(screen.getByRole("button", { name: "0.25x" }));
        expect(video.playbackRate).toBe(0.25);
        fireEvent.click(screen.getByRole("button", { name: "핵심 순간 (05:46)" }));
        expect(video.currentTime).toBeCloseTo(1.3, 1);
        fireEvent.click(screen.getByRole("button", { name: "1초 앞으로" }));
        expect(video.currentTime).toBeCloseTo(2.3, 1);
    });

    it("non-goal foul upload shows detected review scenes with non-foul notice", () => {
        // 완료 후보가 없지만 핸드볼 검토 후보가 포착된 비득점 영상 응답 준비
        const reviewAssist: ReviewAssistView = {
            editionNotice: DUAL_EDITION_NOTICE,
            matchedMatchKey: null,
            ruleGuides: reviewRuleGuides(),
            reviewScenes: [
                {
                    id: "handball-only",
                    index: 1,
                    kind: "HANDBALL_REVIEW",
                    title: "핸드볼 검토 후보",
                    summary: "핸드볼 후보",
                    startMs: 10000,
                    endMs: 14000,
                    focusMs: 12000,
                    recommendedTopics: ["FOUL_JUDGMENT", "VAR_INTERVENTION"],
                    evidence: [{ evidenceId: "hb-clip", kind: "CLIP" }]
                }
            ],
            precedents: officialPrecedents()
        };
        render(
            <SceneView
                analysis={{
                    ...analysis(0),
                    resultPolicy: "COMPLETED_ONLY",
                    evaluatedCount: 0,
                    judgmentStatus: "NOT_EVALUATED"
                }}
                assist={reviewAssist}
            />
        );
        expect(
            screen.getByText(/완료된 규정 평가는 없습니다 \(파울 없음 판정 아님\)/)
        ).toBeInTheDocument();
        expect(screen.getByRole("region", { name: "미확정 검토 후보" })).toHaveTextContent(
            "00:12 무렵 공이 팔 부근을 지난 장면"
        );
    });

    it("hides raw motion-spike graphics when no real foul duel or whistle scenes exist", () => {
        // 라인업·전환 같은 단순 화면 변화 후보만 있을 때 경합 후보 탭이 노출되지 않음 확인
        const base = analysis(1);
        const reviewAssist: ReviewAssistView = {
            editionNotice: DUAL_EDITION_NOTICE,
            matchedMatchKey: null,
            ruleGuides: reviewRuleGuides(),
            reviewScenes: [
                {
                    id: "lineup-graphic",
                    index: 1,
                    kind: "MOTION_REVIEW",
                    title: "주요 경합·변화 구간",
                    summary: "단순 화면 변화",
                    startMs: 17000,
                    endMs: 20000,
                    recommendedTopics: ["FOUL_JUDGMENT"],
                    evidence: [{ evidenceId: "lineup-clip", kind: "CLIP" }]
                }
            ],
            precedents: officialPrecedents()
        };
        render(
            <SceneView
                analysis={{
                    ...base,
                    resultPolicy: "COMPLETED_ONLY",
                    candidates: [{ ...base.candidates[0]!, varScopeEvaluation: completedScope }]
                }}
                assist={reviewAssist}
            />
        );
        expect(screen.queryByRole("tab", { name: /경합·문제 후보/ })).not.toBeInTheDocument();
        expect(screen.queryByRole("region", { name: "미확정 검토 후보" })).not.toBeInTheDocument();
    });

    it("renders genuinely unique per-scene headlines chips and narratives across same-kind clips", () => {
        // 같은 잡기 유형이지만 지속 시간과 휘슬과 득점 겹침이 다른 두 장면 준비
        const base = analysis(0);
        const reviewAssist: ReviewAssistView = {
            editionNotice: DUAL_EDITION_NOTICE,
            matchedMatchKey: null,
            ruleGuides: reviewRuleGuides(),
            reviewScenes: [
                {
                    id: "hold-whistle",
                    index: 1,
                    kind: "HOLDING_REVIEW",
                    title: "잡기 검토 후보",
                    summary: "잡기 후보 1",
                    startMs: 344000,
                    endMs: 353000,
                    focusMs: 345800,
                    whistleMs: 348700,
                    cues: {
                        startMs: 345800,
                        endMs: 350700,
                        durationMs: 4900,
                        frameCount: 34,
                        actionFrames: 28,
                        actions: ["HOLDING"],
                        bodyOverlap: true,
                        handClose: true,
                        armBent: true,
                        fastMotion: false,
                        whistleCount: 2,
                        whistleMs: 348700
                    },
                    recommendedTopics: ["FOUL_JUDGMENT", "RESTART_DECISION"],
                    evidence: [{ evidenceId: "clip-1", kind: "CLIP" }]
                },
                {
                    id: "hold-sprint-goal",
                    index: 2,
                    kind: "HOLDING_REVIEW",
                    title: "잡기 검토 후보",
                    summary: "잡기 후보 2",
                    startMs: 376000,
                    endMs: 384000,
                    focusMs: 377200,
                    cues: {
                        startMs: 377200,
                        endMs: 381700,
                        durationMs: 4500,
                        frameCount: 70,
                        actionFrames: 20,
                        actions: ["HOLDING"],
                        bodyOverlap: true,
                        handClose: true,
                        armBent: true,
                        fastMotion: true,
                        nearGoal: true
                    },
                    recommendedTopics: ["FOUL_JUDGMENT", "RESTART_DECISION"],
                    evidence: [{ evidenceId: "clip-2", kind: "CLIP" }]
                }
            ],
            precedents: officialPrecedents()
        };
        render(
            <SceneView
                analysis={{
                    ...base,
                    resultPolicy: "COMPLETED_ONLY",
                    evaluatedCount: 0,
                    judgmentStatus: "NOT_EVALUATED"
                }}
                assist={reviewAssist}
            />
        );

        // 첫 번째 장면은 4.9초와 28프레임과 휘슬 2회 기준의 고유 설명 표시
        const card = screen.getByRole("region", { name: "미확정 검토 후보" });
        const firstText = card.textContent ?? "";
        expect(card).toHaveTextContent("05:45~05:50 약 4.9초 밀착 잡기 동작 + 05:48 휘슬 포착");
        expect(card).toHaveTextContent("휘슬 2회 (05:48)");
        expect(card).toHaveTextContent("28프레임");

        // 두 번째 장면으로 전환하면 득점 직전과 고속 돌파와 직후 휘슬 없음으로 완전히 다른 설명 표시
        fireEvent.click(screen.getByRole("button", { name: /잡기 검토 후보 02/ }));
        const secondText = card.textContent ?? "";
        expect(secondText).not.toBe(firstText);
        expect(card).toHaveTextContent("06:17~06:21 득점 직전 빠른 돌파 중 상대를 붙잡는 동작 포착");
        expect(card).toHaveTextContent("득점 직전 전개");
        expect(card).toHaveTextContent("직후 휘슬 없음");
        expect(card).toHaveTextContent("공격자 잡기 반칙 → 득점 취소 (VAR)");
    });

    it("native controls with whistle jump and static readable IFAB outcomes avoid fake jump buttons", () => {
        // 휘슬과 지속 단서가 있는 잡기 후보 한 건 준비
        const base = analysis(0);
        const reviewAssist: ReviewAssistView = {
            editionNotice: DUAL_EDITION_NOTICE,
            matchedMatchKey: null,
            ruleGuides: reviewRuleGuides(),
            reviewScenes: [
                {
                    id: "hold-studio",
                    index: 1,
                    kind: "HOLDING_REVIEW",
                    title: "잡기 검토 후보",
                    summary: "잡기 후보",
                    startMs: 344000,
                    endMs: 353000,
                    focusMs: 345800,
                    whistleMs: 348700,
                    cues: {
                        startMs: 345800,
                        endMs: 350700,
                        durationMs: 4900,
                        frameCount: 34,
                        actionFrames: 28,
                        actions: ["HOLDING"],
                        bodyOverlap: true,
                        handClose: true,
                        armBent: true,
                        whistleCount: 2,
                        whistleMs: 348700
                    },
                    recommendedTopics: ["FOUL_JUDGMENT", "RESTART_DECISION"],
                    evidence: [{ evidenceId: "clip-studio", kind: "CLIP" }]
                }
            ],
            precedents: officialPrecedents()
        };
        const { container } = render(
            <SceneView
                analysis={{
                    ...base,
                    resultPolicy: "COMPLETED_ONLY",
                    evaluatedCount: 0,
                    judgmentStatus: "NOT_EVALUATED"
                }}
                assist={reviewAssist}
            />
        );
        const video = container.querySelector("video")!;
        expect(video).toHaveAttribute("controls");
        Object.defineProperty(video, "duration", { value: 9, configurable: true });

        // 휘슬 바로가기 버튼이 휘슬 직전 시점으로 이동하는지 확인
        fireEvent.click(screen.getByRole("button", { name: "휘슬 순간 (05:48)" }));
        expect(video.currentTime).toBeCloseTo(3.9, 1);

        // 우측 카드에 세 가지 IFAB 판단 분기가 클릭 없는 읽기 목록으로 바로 표시됨 확인
        const card = screen.getByRole("region", { name: "미확정 검토 후보" });
        expect(card).toHaveTextContent("노파울 · 그대로 진행");
        expect(card).toHaveTextContent("잡기 반칙 · 프리킥 / PK");
        expect(card).toHaveTextContent("경고 / 퇴장 · VAR 대상");
        expect(screen.queryByRole("button", { name: "노파울 진행" })).not.toBeInTheDocument();
    });

    it.each([
        { state: "KEPT", basis: "RESULT_GRAPHIC", name: "점수 변화 없음" },
        { state: "REVERTED", basis: "SCORE_BUG", name: "점수 되돌아감" }
    ] as const)("goal with a $state score stays in the problem list", ({ state, basis, name }) => {
        // 단순 득점 1건과 점수 관찰이 붙은 득점 1건 준비
        const base = analysis(1);
        const goal = { ...base.candidates[0]!, varScopeEvaluation: completedScope };
        // 완료된 결과만 공개하는 정책의 장면 화면 렌더링
        render(
            <SceneView
                analysis={{
                    ...base,
                    resultPolicy: "COMPLETED_ONLY",
                    candidates: [
                        {
                            ...goal,
                            id: "goal-plain",
                            startMs: 250000,
                            endMs: 266000,
                            anchorMs: 255000
                        },
                        {
                            ...goal,
                            id: "goal-score",
                            startMs: 679000,
                            endMs: 702400,
                            anchorMs: 690000,
                            scoreCue: { state, basis, atMs: 730730 }
                        }
                    ]
                }}
                assist={{
                    editionNotice: DUAL_EDITION_NOTICE,
                    matchedMatchKey: null,
                    ruleGuides: reviewRuleGuides(),
                    reviewScenes: [],
                    precedents: officialPrecedents()
                }}
            />
        );
        // 단순 득점은 빼고 점수 관찰 이름과 확인 시각이 있는 한 행만 표시 확인
        const rows = screen.getAllByRole("button", { name: /^득점 관련 장면/ });
        expect(rows).toHaveLength(1);
        expect(rows[0]).toHaveTextContent(name);
        expect(rows[0]).toHaveTextContent("점수 확인 12:10");
    });

    it("goal review scene opens first with the score observation", () => {
        // 시각이 앞선 코너킥 관찰과 뒤이은 득점 검토 장면 준비
        const base = analysis(1);
        render(
            <SceneView
                analysis={{ ...base, resultPolicy: "COMPLETED_ONLY", candidates: [] }}
                assist={{
                    editionNotice: DUAL_EDITION_NOTICE,
                    matchedMatchKey: null,
                    ruleGuides: reviewRuleGuides(),
                    reviewScenes: [
                        {
                            id: "corner",
                            index: 1,
                            kind: "CORNER_PATTERN",
                            title: "코너킥 관찰 장면",
                            summary: "코너킥 출발 패턴 관찰",
                            startMs: 100000,
                            endMs: 109000,
                            recommendedTopics: ["CORNER_RESTART"],
                            evidence: [{ evidenceId: "corner-clip", kind: "CLIP" }]
                        },
                        {
                            id: "goal-review",
                            index: 2,
                            kind: "GOAL_REVIEW",
                            title: "득점 표시 뒤 점수 변화 없음",
                            summary: "득점 표시 뒤 점수 관찰",
                            startMs: 679000,
                            endMs: 702400,
                            focusMs: 702035,
                            scoreCue: { state: "KEPT", basis: "SCORE_BUG", atMs: 730730 },
                            recommendedTopics: ["VAR_INTERVENTION", "RESTART_DECISION"],
                            evidence: [{ evidenceId: "goal-clip", kind: "CLIP" }]
                        }
                    ],
                    precedents: officialPrecedents()
                }}
            />
        );
        // 첫 선택 카드가 득점 검토 장면이며 관찰 범위와 확인 시각만 단정 확인
        const card = screen.getByRole("region", { name: "미확정 검토 후보" });
        expect(card).toHaveTextContent("점수 표시 관찰 · 득점 취소 확정 아님");
        expect(card).toHaveTextContent("GOAL 표시 뒤 점수 표시가 오르지 않은 장면");
        expect(card).toHaveTextContent("점수 변화 없음 (12:10)");
        expect(card).toHaveTextContent("12:10에 보인 점수판의 점수가 GOAL 표시 전과 같습니다");
        expect(card).toHaveTextContent("득점 취소나 그 사유의 판정이 아닙니다");
        // 목록 행의 짧은 이름과 확인 시각 표시 확인
        const row = screen.getByRole("button", { name: /^득점 표시 뒤 점수 변화 없음/ });
        expect(row).toHaveTextContent("점수 변화 없음");
        expect(row).toHaveTextContent("점수 확인 12:10");
    });

    it("excludes clean goals from default problem list and generates distinct IFAB explanations per duel scene", () => {
        // 단순 정상 득점 1건과 서로 다른 측정 특성의 경합 3건과 휘슬 중단 1건 준비
        const base = analysis(1);
        const goalCandidate = {
            ...base.candidates[0]!,
            id: "goal-clean",
            startMs: 250000,
            endMs: 266000,
            anchorMs: 255000,
            varScopeEvaluation: completedScope
        };
        const reviewAssist: ReviewAssistView = {
            editionNotice: DUAL_EDITION_NOTICE,
            matchedMatchKey: null,
            ruleGuides: reviewRuleGuides(),
            reviewScenes: [
                {
                    id: "fast-ball-fall",
                    index: 2,
                    kind: "DUEL_CONTACT",
                    title: "근접 경합 검토 구간",
                    summary: "고속 공 경합 낙상",
                    startMs: 157000,
                    endMs: 166000,
                    focusMs: 159000,
                    cues: {
                        startMs: 157200,
                        endMs: 165600,
                        durationMs: 8400,
                        frameCount: 32,
                        bodyOverlap: true,
                        torsoTiltDeg: 56,
                        fastMotion: true,
                        ballNearby: true,
                        fallDetected: true,
                        hotspotDuel: true
                    },
                    recommendedTopics: ["FOUL_JUDGMENT", "RESTART_DECISION"],
                    evidence: [{ evidenceId: "fast-clip", kind: "CLIP" }]
                },
                {
                    id: "off-ball-fall",
                    index: 3,
                    kind: "DUEL_CONTACT",
                    title: "근접 경합 검토 구간",
                    summary: "오프더볼 낙상",
                    startMs: 277000,
                    endMs: 289000,
                    focusMs: 285000,
                    cues: {
                        startMs: 278000,
                        endMs: 287000,
                        durationMs: 9000,
                        frameCount: 87,
                        bodyOverlap: true,
                        torsoTiltDeg: 38,
                        fastMotion: true,
                        ballNearby: false,
                        fallDetected: true,
                        hotspotDuel: true
                    },
                    recommendedTopics: ["FOUL_JUDGMENT", "RESTART_DECISION"],
                    evidence: [{ evidenceId: "offball-clip", kind: "CLIP" }]
                },
                {
                    id: "ball-deflect-clash",
                    index: 4,
                    kind: "DUEL_CONTACT",
                    title: "근접 경합 검토 구간",
                    summary: "공 굴절 충돌",
                    startMs: 563000,
                    endMs: 573000,
                    focusMs: 569000,
                    cues: {
                        startMs: 563600,
                        endMs: 569400,
                        durationMs: 5800,
                        frameCount: 31,
                        bodyOverlap: true,
                        torsoTiltDeg: 33,
                        ballNearby: true,
                        ballDeflectDeg: 54,
                        fallDetected: true,
                        hotspotDuel: true
                    },
                    recommendedTopics: ["FOUL_JUDGMENT", "RESTART_DECISION"],
                    evidence: [{ evidenceId: "deflect-clip", kind: "CLIP" }]
                },
                {
                    id: "whistle-late",
                    index: 5,
                    kind: "WHISTLE_STOP",
                    title: "휘슬·중단 전후 구간",
                    summary: "휘슬 포착 후보",
                    startMs: 344000,
                    endMs: 353000,
                    focusMs: 347000,
                    whistleMs: 348500,
                    cues: { whistleMs: 348500, whistleCount: 1 },
                    recommendedTopics: ["FOUL_JUDGMENT", "RESTART_DECISION"],
                    evidence: [{ evidenceId: "whistle-clip", kind: "CLIP" }]
                }
            ],
            precedents: officialPrecedents()
        };
        render(
            <SceneView
                analysis={{
                    ...base,
                    resultPolicy: "COMPLETED_ONLY",
                    evaluatedCount: 0,
                    completedScopeCount: 1,
                    candidates: [goalCandidate]
                }}
                assist={reviewAssist}
            />
        );

        // 기본 문제 장면 목록에 단순 정상 득점이 섞이지 않고 문제 4건만 시간순 표시 확인
        const timeline = screen.getByRole("complementary", { name: "경기 장면 타임라인" });
        const rows = within(timeline).getAllByRole("button").filter((btn) =>
            btn.getAttribute("aria-label")?.includes("부터")
        );
        expect(rows).toHaveLength(4);
        expect(rows.every((btn) => !btn.getAttribute("aria-label")?.includes("득점 관련"))).toBe(
            true
        );

        // 세 가지 경합 장면이 서로 다른 규정 조항과 설명을 생성하는지 확인
        const card = screen.getByRole("region", { name: "미확정 검토 후보" });
        const firstText = card.textContent ?? "";
        expect(card).toHaveTextContent("SPA / DOGSO");
        expect(card).toHaveTextContent("낙상·충돌 감지(2D)");

        fireEvent.click(rows[1]!);
        const secondText = card.textContent ?? "";
        expect(secondText).not.toBe(firstText);
        expect(card).toHaveTextContent("오프더볼 진로 방해");

        fireEvent.click(rows[3]!);
        const thirdText = card.textContent ?? "";
        expect(thirdText).not.toBe(secondText);
        expect(card).toHaveTextContent("공 54° 꺾임");

        // 단순 정상 득점은 필터 칩이나 타임라인에 노출되지 않음 확인
        expect(screen.queryByRole("button", { name: /득점 참고/ })).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /득점·VAR/ })).not.toBeInTheDocument();
    });

    it("withheld review scenes empty state avoids non-detection claims", () => {
        // 검토 후보와 득점 단서가 비공개인 응답에서 완료 득점 1건만 남는 화면 준비
        const base = analysis(1);
        const reviewAssist: ReviewAssistView = {
            editionNotice: DUAL_EDITION_NOTICE,
            matchedMatchKey: null,
            ruleGuides: reviewRuleGuides(),
            reviewScenes: [],
            precedents: officialPrecedents()
        };
        const { container } = render(
            <SceneView
                analysis={{
                    ...base,
                    resultPolicy: "COMPLETED_ONLY",
                    evaluatedCount: 0,
                    completedScopeCount: 1,
                    candidates: [{ ...base.candidates[0]!, varScopeEvaluation: completedScope }]
                }}
                assist={reviewAssist}
            />
        );
        // 비공개와 미포착 양쪽에서 모두 참인 중립 제목과 본문 표시 확인
        expect(
            screen.getByRole("heading", { name: "표시할 반칙·문제 장면이 없습니다" })
        ).toBeInTheDocument();
        expect(
            screen.getByText(
                "득점 장면을 제외하면 검증을 마쳐 표시할 수 있는 반칙·충돌·휘슬 장면이 없습니다. 파울이 없다는 판정은 아닙니다"
            )
        ).toBeInTheDocument();
        // 포착 여부와 득점의 정상 여부를 단정하는 문구가 남지 않음 확인
        expect(container).not.toHaveTextContent(/포착|정상 득점/);
    });

    it("displays calibrated FIFA penalty-box location badges and IFAB guidance for inside line and outside scenes", () => {
        const base = analysis(0);
        const reviewAssist: ReviewAssistView = {
            editionNotice: DUAL_EDITION_NOTICE,
            matchedMatchKey: null,
            ruleGuides: reviewRuleGuides(),
            reviewScenes: [
                {
                    id: "box-in",
                    index: 1,
                    kind: "PUSHING_REVIEW",
                    title: "밀기 검토 후보",
                    summary: "밀기 후보",
                    startMs: 280000,
                    endMs: 290000,
                    focusMs: 285500,
                    cues: {
                        startMs: 285000,
                        endMs: 286200,
                        durationMs: 1200,
                        frameCount: 12,
                        actionFrames: 6,
                        actions: ["PUSHING"],
                        pitchDistanceM: 0.9,
                        penaltyArea: "INSIDE_BOX"
                    },
                    recommendedTopics: ["FOUL_JUDGMENT", "RESTART_DECISION"],
                    evidence: [{ evidenceId: "clip-1", kind: "CLIP" }]
                },
                {
                    id: "box-out",
                    index: 2,
                    kind: "TACKLE_REVIEW",
                    title: "태클 검토 후보",
                    summary: "태클 후보",
                    startMs: 342000,
                    endMs: 352000,
                    focusMs: 346500,
                    cues: {
                        startMs: 346000,
                        endMs: 347000,
                        durationMs: 1000,
                        frameCount: 10,
                        actionFrames: 5,
                        actions: ["TACKLE"],
                        pitchDistanceM: 0.8,
                        penaltyArea: "OUTSIDE_BOX",
                        boxMarginM: 7.2
                    },
                    recommendedTopics: ["FOUL_JUDGMENT", "RESTART_DECISION"],
                    evidence: [{ evidenceId: "clip-2", kind: "CLIP" }]
                }
            ],
            precedents: []
        };
        render(
            <SceneView
                analysis={{
                    ...base,
                    resultPolicy: "COMPLETED_ONLY",
                    evaluatedCount: 0,
                    judgmentStatus: "NOT_EVALUATED"
                }}
                assist={reviewAssist}
            />
        );
        const card = screen.getByRole("region", { name: "미확정 검토 후보" });
        expect(card).toHaveTextContent("페널티박스 안 (PK 검토 위치)");
        expect(card).toHaveTextContent("지면 거리 약 0.9m");
        expect(screen.getByText(/박스 안\(PK\)/)).toBeInTheDocument();

        fireEvent.click(screen.getByRole("button", { name: /태클 검토 후보 02/ }));
        expect(card).toHaveTextContent("페널티박스 밖 (약 7.2m · 프리킥 위치)");
        expect(card).toHaveTextContent("지면 거리 약 0.8m");
    });

    it("narrates true chronology when whistle precedes close proximity in DUEL_CONTACT", () => {
        // 휘슬(09:30)이 근접 구간(09:32~09:35)보다 먼저 발생한 안양 사례 모형 준비
        const base = analysis(0);
        const reviewAssist: ReviewAssistView = {
            editionNotice: DUAL_EDITION_NOTICE,
            matchedMatchKey: null,
            ruleGuides: reviewRuleGuides(),
            reviewScenes: [
                {
                    id: "whistle-before-duel",
                    index: 1,
                    kind: "DUEL_CONTACT",
                    title: "근접 경합 검토 구간",
                    summary: "휘슬 뒤 근접 구간",
                    startMs: 568000,
                    endMs: 577000,
                    focusMs: 570000,
                    whistleMs: 570000,
                    cues: {
                        startMs: 572000,
                        endMs: 575000,
                        durationMs: 3000,
                        frameCount: 25,
                        bodyOverlap: true,
                        whistleMs: 570000,
                        whistleCount: 1
                    },
                    recommendedTopics: ["FOUL_JUDGMENT", "RESTART_DECISION"],
                    evidence: [{ evidenceId: "clip-anyang", kind: "CLIP" }]
                }
            ],
            precedents: []
        };
        render(
            <SceneView
                analysis={{
                    ...base,
                    resultPolicy: "COMPLETED_ONLY",
                    evaluatedCount: 0,
                    judgmentStatus: "NOT_EVALUATED"
                }}
                assist={reviewAssist}
            />
        );

        const card = screen.getByRole("region", { name: "미확정 검토 후보" });
        expect(card).toHaveTextContent("주심 휘슬 뒤 근접 구간 포착");
        expect(card).not.toHaveTextContent(/직전 .*경합 후/);
        expect(card).not.toHaveTextContent(/직후 09:30에 주심 휘슬/);
    });

    it("describes ball deflection and close cues neutrally without broken Korean grammar", () => {
        // 공 꺾임과 근접 단서가 함께 관측된 경합 장면 준비
        const base = analysis(0);
        const reviewAssist: ReviewAssistView = {
            editionNotice: DUAL_EDITION_NOTICE,
            matchedMatchKey: null,
            ruleGuides: reviewRuleGuides(),
            reviewScenes: [
                {
                    id: "deflect-no-fall",
                    index: 1,
                    kind: "DUEL_CONTACT",
                    title: "근접 경합 검토 구간",
                    summary: "공 꺾임 경합",
                    startMs: 563000,
                    endMs: 573000,
                    focusMs: 569000,
                    cues: {
                        startMs: 563600,
                        endMs: 569400,
                        durationMs: 5800,
                        frameCount: 31,
                        bodyOverlap: true,
                        ballNearby: true,
                        ballDeflectDeg: 54
                    },
                    recommendedTopics: ["FOUL_JUDGMENT", "RESTART_DECISION"],
                    evidence: [{ evidenceId: "clip-deflect", kind: "CLIP" }]
                }
            ],
            precedents: []
        };
        render(
            <SceneView
                analysis={{
                    ...base,
                    resultPolicy: "COMPLETED_ONLY",
                    evaluatedCount: 0,
                    judgmentStatus: "NOT_EVALUATED"
                }}
                assist={reviewAssist}
            />
        );

        const card = screen.getByRole("region", { name: "미확정 검토 후보" });
        expect(card).not.toHaveTextContent("접촉와");
        expect(card).not.toHaveTextContent("바뀐 직후");
        expect(card).toHaveTextContent(/꺾임과 근접 단서가 함께 관측/);
    });

    it("omits no-whistle assertions when audio evidence is absent or incomplete", () => {
        // 오디오가 보존되지 않은 영상 한계를 가진 분석과 휘슬 없는 잡기·고속 경합 장면 준비
        const base = analysis(0);
        const reviewAssist: ReviewAssistView = {
            editionNotice: DUAL_EDITION_NOTICE,
            matchedMatchKey: null,
            ruleGuides: reviewRuleGuides(),
            reviewScenes: [
                {
                    id: "silent-hold",
                    index: 1,
                    kind: "HOLDING_REVIEW",
                    title: "잡기 검토 후보",
                    summary: "잡기 후보",
                    startMs: 10000,
                    endMs: 16000,
                    focusMs: 12000,
                    cues: {
                        startMs: 11000,
                        endMs: 14000,
                        durationMs: 3000,
                        frameCount: 24,
                        actionFrames: 12,
                        actions: ["HOLDING"],
                        bodyOverlap: true,
                        handClose: true,
                        fastMotion: true
                    },
                    recommendedTopics: ["FOUL_JUDGMENT"],
                    evidence: [{ evidenceId: "clip-silent-1", kind: "CLIP" }]
                },
                {
                    id: "silent-fast-duel",
                    index: 2,
                    kind: "DUEL_CONTACT",
                    title: "근접 경합 후보",
                    summary: "고속 공 경합",
                    startMs: 30000,
                    endMs: 36000,
                    focusMs: 32000,
                    cues: {
                        startMs: 31000,
                        endMs: 34000,
                        durationMs: 3000,
                        frameCount: 20,
                        bodyOverlap: true,
                        ballNearby: true,
                        fastMotion: true
                    },
                    recommendedTopics: ["FOUL_JUDGMENT"],
                    evidence: [{ evidenceId: "clip-silent-2", kind: "CLIP" }]
                }
            ],
            precedents: []
        };
        render(
            <SceneView
                analysis={{
                    ...base,
                    resultPolicy: "COMPLETED_ONLY",
                    evaluatedCount: 0,
                    judgmentStatus: "NOT_EVALUATED",
                    limitations: ["audio_evidence_incomplete"]
                }}
                assist={reviewAssist}
            />
        );

        const card = screen.getByRole("region", { name: "미확정 검토 후보" });
        expect(card).not.toHaveTextContent(/직후 휘슬 없음|휘슬 없이 속행|직후 휘슬이 없어/);

        fireEvent.click(screen.getByRole("button", { name: "다음 장면" }));
        expect(card).not.toHaveTextContent(/직후 휘슬 없음|휘슬 없이 속행|직후 휘슬이 없어/);
    });

    it("ignores ArrowLeft and ArrowRight when focused inside video element", () => {
        // 재생기 포커스 중 좌우 화살표 키가 장면 전환에 가로채이지 않음 확인
        const { container } = render(<SceneView analysis={analysis()} />);
        expect(screen.getByText("01 / 03")).toBeInTheDocument();

        const video = container.querySelector("video")!;
        fireEvent.keyDown(video, { key: "ArrowRight" });
        expect(screen.getByText("01 / 03")).toBeInTheDocument();

        fireEvent.click(screen.getByRole("button", { name: "다음 장면" }));
        expect(screen.getByText("02 / 03")).toBeInTheDocument();

        const nextVideo = container.querySelector("video")!;
        fireEvent.keyDown(nextVideo, { key: "ArrowLeft" });
        expect(screen.getByText("02 / 03")).toBeInTheDocument();
    });

    it("avoids hardcoded competition article title on nearGoal duel contact guide", () => {
        const base = analysis(1);
        const reviewAssist: ReviewAssistView = {
            editionNotice: DUAL_EDITION_NOTICE,
            matchedMatchKey: null,
            ruleGuides: reviewRuleGuides(),
            reviewScenes: [
                {
                    id: "near-goal-duel",
                    index: 1,
                    kind: "DUEL_CONTACT",
                    title: "득점 직전 경합 후보",
                    summary: "문전 근접 장면",
                    startMs: 10000,
                    endMs: 16000,
                    focusMs: 12000,
                    cues: {
                        startMs: 11000,
                        endMs: 14000,
                        durationMs: 3000,
                        frameCount: 15,
                        bodyOverlap: true,
                        nearGoal: true
                    },
                    recommendedTopics: ["FOUL_JUDGMENT", "VAR_INTERVENTION"],
                    evidence: [{ evidenceId: "clip-near-goal", kind: "CLIP" }]
                }
            ],
            precedents: []
        };
        render(
            <SceneView
                analysis={{
                    ...base,
                    resultPolicy: "COMPLETED_ONLY",
                    evaluatedCount: 0,
                    judgmentStatus: "NOT_EVALUATED"
                }}
                assist={reviewAssist}
            />
        );
        const card = screen.getByRole("region", { name: "미확정 검토 후보" });
        expect(card).toHaveTextContent("득점 과정(APP) VAR 검토 범주");
        expect(card).not.toHaveTextContent("K리그 대회요강 제25조");
    });

    it("renders human-first editorial cards for VAR overlay and penalty origin scenes", () => {
        const base = analysis(2);
        const reviewAssist: ReviewAssistView = {
            editionNotice: DUAL_EDITION_NOTICE,
            matchedMatchKey: null,
            ruleGuides: reviewRuleGuides(),
            reviewScenes: [
                {
                    id: "var-origin",
                    index: 1,
                    kind: "WHISTLE_STOP",
                    title: "휘슬·중단 전후 구간",
                    summary: "VAR 자막 역추적",
                    startMs: 690_000,
                    endMs: 702_000,
                    focusMs: 698_000,
                    cues: { varOverlay: true },
                    recommendedTopics: ["VAR_INTERVENTION", "FOUL_JUDGMENT"],
                    evidence: [{ evidenceId: "clip-var", kind: "CLIP" }]
                },
                {
                    id: "pk-origin",
                    index: 2,
                    kind: "DUEL_CONTACT",
                    title: "근접 경합 검토 구간",
                    summary: "PK·중단 역추적",
                    startMs: 545_000,
                    endMs: 556_000,
                    focusMs: 551_000,
                    cues: { precedingPenalty: true },
                    recommendedTopics: ["FOUL_JUDGMENT", "VAR_INTERVENTION"],
                    evidence: [{ evidenceId: "clip-pk", kind: "CLIP" }]
                }
            ],
            precedents: []
        };
        render(
            <SceneView
                analysis={{
                    ...base,
                    resultPolicy: "COMPLETED_ONLY",
                    evaluatedCount: 0,
                    judgmentStatus: "NOT_EVALUATED"
                }}
                assist={reviewAssist}
            />
        );
        const card = screen.getByRole("region", { name: "미확정 검토 후보" });
        expect(card).toHaveTextContent("페널티킥·중단 직전 라이브 구간");
        fireEvent.click(screen.getByRole("button", { name: "다음 장면" }));
        expect(card).toHaveTextContent("VAR 판독으로 이어진 라이브 장면");
    });

    it("differentiates editorial replayedOrigin headlines and explanations using observed cues", () => {
        const boxWhistle = reviewStory({
            id: "rep-box-w",
            index: 1,
            kind: "DUEL_CONTACT",
            title: "근접 경합 검토 구간",
            summary: "리플레이 원장면",
            startMs: 404_000,
            endMs: 425_000,
            focusMs: 418_000,
            whistleMs: 409_000,
            cues: {
                replayedOrigin: true,
                penaltyArea: "INSIDE_BOX",
                pitchDistanceM: 0.4,
                whistleMs: 409_000,
                whistleCount: 1,
                startMs: 408_000,
                endMs: 419_000
            },
            recommendedTopics: ["FOUL_JUDGMENT"],
            evidence: [{ evidenceId: "c1", kind: "CLIP" }]
        });
        const outsideTilt = reviewStory({
            id: "rep-out",
            index: 2,
            kind: "DUEL_CONTACT",
            title: "근접 경합 검토 구간",
            summary: "리플레이 원장면",
            startMs: 150_000,
            endMs: 163_000,
            focusMs: 158_000,
            cues: {
                replayedOrigin: true,
                penaltyArea: "OUTSIDE_BOX",
                boxMarginM: 6.2,
                pitchDistanceM: 0.7,
                torsoTiltDeg: 36,
                startMs: 155_000,
                endMs: 159_000
            },
            recommendedTopics: ["FOUL_JUDGMENT"],
            evidence: [{ evidenceId: "c2", kind: "CLIP" }]
        });
        expect(boxWhistle.headline).not.toBe(outsideTilt.headline);
        expect(boxWhistle.why).not.toBe(outsideTilt.why);
        expect(boxWhistle.headline).toContain("페널티박스 안");
        expect(boxWhistle.headline).toContain("06:49");
        expect(outsideTilt.headline).toContain("박스 밖 약 6.2m");
        expect(outsideTilt.headline).toContain("충돌·넘어짐");
    });

    it("labels outside-box precedingPenalty scenes as long stoppage instead of PK", () => {
        const outsideStop = reviewStory({
            id: "stop-out",
            index: 1,
            kind: "WHISTLE_STOP",
            title: "휘슬·중단 전후 구간",
            summary: "장기 중단 역추적",
            startMs: 563_000,
            endMs: 574_000,
            focusMs: 569_000,
            cues: {
                precedingPenalty: true,
                penaltyArea: "OUTSIDE_BOX",
                boxMarginM: 30.3,
                pitchDistanceM: 2.3,
                startMs: 563_000,
                endMs: 569_000
            },
            recommendedTopics: ["FOUL_JUDGMENT"],
            evidence: [{ evidenceId: "c3", kind: "CLIP" }]
        });
        expect(outsideStop.shortKind).toBe("장기 중단 원인");
        expect(outsideStop.headline).toContain("장기 중단 직전 라이브 구간");
        expect(outsideStop.headline).not.toContain("페널티킥");
        expect(outsideStop.why).not.toContain("박스 안");
    });

    it("surfaces agreed crosscheck label, cue chip, and plain-language summary without asserting foul", () => {
        const scene = {
            id: "cc-offside",
            index: 1,
            kind: "WHISTLE_STOP" as const,
            title: "휘슬·중단 전후 구간",
            summary: "오프사이드 확인",
            startMs: 340_000,
            endMs: 352_000,
            focusMs: 346_000,
            cues: {
                crossCheck: {
                    verdict: "AGREE" as const,
                    sceneType: "OFFSIDE_FLAG" as const,
                    cues: ["ASSISTANT_FLAG" as const],
                    summary: "부심이 깃발을 들어 경기가 멈춘 장면"
                }
            },
            recommendedTopics: ["FOUL_JUDGMENT" as const],
            evidence: [{ evidenceId: "c-cc", kind: "CLIP" as const }]
        };
        const story = reviewStory(scene);
        expect(sceneShortLabel(scene)).toBe("오프사이드·깃발");
        expect(story.shortKind).toBe("오프사이드·깃발");
        expect(story.chips.some((chip) => chip.label === "부심 깃발")).toBe(true);
        expect(story.why).toContain("부심이 깃발을 들어 경기가 멈춘 장면");
        expect(story.boundary).toContain("확정");
    });

    it("renders tailored IFAB and VAR cards for all five new controversy scene types", () => {
        const cases = [
            ["FACE_STRIKE_OR_INJURY", "FACE_OR_HEAD_HIT", "안면 가격·부상", "VAR 3항"],
            ["HANDBALL_APPEAL", "HANDBALL_GESTURE", "핸드볼 의혹", "VAR 2항"],
            ["PENALTY_NON_CALL", "PENALTY_SIGNAL", "PK 미선언 의심", "VAR 2항"],
            ["CARD_SEVERITY_REVIEW", "YELLOW_CARD_ONLY", "경고·퇴장 논란", "DOGSO"],
            ["DELAY_OR_DISSENT_CARD", "YELLOW_CARD_ONLY", "경고·항의 중단", "VAR 비대상"]
        ] as const;
        for (const [sceneType, cue, shortKind, ruleText] of cases) {
            const story = reviewStory({
                id: `cc-${sceneType}`,
                index: 1,
                kind: "WHISTLE_STOP",
                title: "검토 구간",
                summary: "교차 대조",
                startMs: 420_000,
                endMs: 446_000,
                focusMs: 432_000,
                cues: {
                    crossCheck: {
                        verdict: "AGREE",
                        sceneType,
                        cues: [cue],
                        summary: `${shortKind} 관찰 요약`
                    }
                },
                recommendedTopics: ["FOUL_JUDGMENT"],
                evidence: [{ evidenceId: "c1", kind: "CLIP" }]
            });
            expect(story.shortKind).toBe(shortKind);
            expect(story.ruleTitle).toContain(ruleText);
            expect(story.why).toContain(`${shortKind} 관찰 요약`);
            expect(story.boundary).toContain("확정");
        }
    });

    it("ignores contradictory AGREE noise crossCheck in reviewStory chips and summary", () => {
        const story = reviewStory({
            id: "cc-agree-goal-noise",
            index: 1,
            kind: "DUEL_CONTACT",
            title: "근접 경합 검토 구간",
            summary: "충돌 구간",
            startMs: 1_462_000,
            endMs: 1_477_000,
            focusMs: 1_470_000,
            cues: {
                fallDetected: true,
                crossCheck: {
                    verdict: "AGREE",
                    sceneType: "GOAL_NORMAL",
                    cues: ["GOAL_CELEBRATION"],
                    summary: "골 성공 이후 득점 상황과 벤치 반응"
                }
            },
            recommendedTopics: ["FOUL_JUDGMENT"],
            evidence: [{ evidenceId: "c1", kind: "CLIP" }]
        });
        expect(story.chips.some((chip) => chip.label === "화면 대조 일치")).toBe(false);
        expect(story.why).not.toContain("골 성공 이후");
    });

    it("preserves GOAL_REVIEW badge, label, and score cue when crossCheck also agrees", () => {
        const scene = {
            id: "goal-rev-cc",
            index: 42,
            kind: "GOAL_REVIEW" as const,
            title: "GOAL 표시 뒤 점수 표시가 올랐다가 되돌아간 장면",
            summary: "점수 되돌아감",
            startMs: 496_996,
            endMs: 524_922,
            focusMs: 522_589,
            scoreCue: { state: "REVERTED" as const, basis: "SCORE_BUG" as const, atMs: 586_986 },
            cues: {
                crossCheck: {
                    verdict: "AGREE" as const,
                    sceneType: "HANDBALL_APPEAL" as const,
                    cues: ["HANDBALL_GESTURE" as const],
                    summary: "핸드볼 어필 장면"
                }
            },
            recommendedTopics: ["VAR_INTERVENTION" as const],
            evidence: [{ evidenceId: "c1", kind: "CLIP" as const }]
        };
        expect(sceneShortLabel(scene)).toBe("점수 되돌아감");
        const story = reviewStory(scene);
        expect(story.badge).toBe("점수 표시 관찰 · 득점 취소 확정 아님");
        expect(story.ruleTitle).toContain("VAR 프로토콜 1항");
    });
});
