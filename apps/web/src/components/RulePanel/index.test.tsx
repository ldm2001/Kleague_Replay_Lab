// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import * as React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
    holdingVerdict,
    incidentDigest,
    incidentPublic,
    pipelineFilter,
    scopeVerdict
} from "@replay/rule-engine";
import { competitionRules, ruleSet } from "@replay/rule-data";
import {
    VAR_SCOPE_NOT_ASSESSED,
    videoSource,
    type IncidentAssertion,
    type PublicIncidentEvaluation
} from "@replay/shared-types";
import { analysis, candidate, judgment } from "../../../test/fixtures/result";
import { incidentAssertion, incidentFixture } from "../../../test/fixtures/incident";
import { IncidentCard, RulePanel, type IncidentPublicView } from "./index";
import { delegationNote, question, unassessed } from "./model";
import { automaticJudgment } from "../../../test/fixtures/automatic";

// 잡기 엔진 실제 출력을 만들기 위한 사건 기록과 승인 정보 구성
const holdingOutput = (
    options?: Readonly<{
        inside?: IncidentAssertion["state"];
        impeded?: IncidentAssertion["state"];
    }>
) => {
    // 2026-27 판본으로 맞춘 기본 잡기 사건 기록 생성
    const record = incidentFixture();
    record.match.ifabVersionId = "ifab-2026-27";
    const action = record.actions[0]!;
    if (options?.inside) {
        action.context.insideOwnPenaltyArea = incidentAssertion(
            "action-1.context.insideOwnPenaltyArea",
            options.inside
        );
    }
    if (options?.impeded && action.type === "HOLDING_MOTION") {
        action.observations.movementImpeded = incidentAssertion(
            "action-1.observations.movementImpeded",
            options.impeded
        );
    }
    // 사건 안 모든 사실 식별자를 승인 집합에 수집
    const factIds = new Set<string>([
        ...record.actors.map((actor) => actor.teamAssignment.id),
        ...Object.values(action.context).map((item) => item.id),
        ...Object.values(action.observations).map((item) => item.id)
    ]);
    // 증거 해시와 사건 해시를 결합한 서버 승인 정보 구성
    const admission = {
        incidentId: record.incidentId,
        sourceSha256: record.sourceSha256,
        recordSha256: incidentDigest(record),
        factIds,
        evidenceHashes: new Map(record.evidence.map((item) => [item.id, item.contentSha256]))
    };
    // 실제 잡기 규정 엔진 평가와 공개 필터 결과 반환
    return incidentPublic(
        holdingVerdict(record, action.id, {
            rules: ruleSet("ifab-2026-27")!,
            admission
        })
    );
};

// 득점 표시 단서와 클립 근거를 실제 엔진에 전달해 만든 완료된 범위 평가 생성
const completedScope = () => {
    // 원본 시험용 영상 원본 결과 준비
    const source = videoSource(
        "2242f5fc1b0e61e7b6ef9e184aab7ef4ff3dc13bfc9e03f9a16ab0e015b00857"
    )!;
    // 테스트용 득점 표시 단서를 실제 엔진에 전달한 화면 입력 모형이며 실제 영상 검출을 입증 범위 제외
    return scopeVerdict(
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
};

describe("RulePanel", () => {
    it("completed automatic pushing panel", () => {
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(
            <RulePanel
                analysis={analysis()}
                candidate={{ ...candidate(0), automaticJudgment: automaticJudgment() }}
            />
        );
        // 화면의 밀기 규정 평가 완료 요소의 화면 표시 확인
        expect(screen.getByRole("heading", { name: "밀기 규정 평가 완료" })).toBeInTheDocument();
        // 화면의 직접 프리킥 요소의 화면 표시 확인
        expect(screen.getByText("직접 프리킥")).toBeInTheDocument();
        // 화면의 다른 파울 유형과 원심의 정확성 요소의 화면 표시 확인
        expect(screen.getByText(/다른 파울 유형과 원심의 정확성/)).toBeInTheDocument();
        // 화면 역할요소검색 결과의 화면에 표시되지 않음 확인
        expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
        // 화면의 규정 판단 근거 부족 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByText("규정 판단 근거 부족")).not.toBeInTheDocument();
    });
    it("unknown contact missing facts notice", () => {
        // 시험자료 시험 입력으로 기존 항목 및 사유 자료 생성
        const unknown = {
            ...structuredClone(judgment),
            inconclusiveReason: "FACTS_UNDETERMINED" as const
        };
        // 시험자료 사실 추가 접촉감지여부 값을 빈 값 값으로 설정
        unknown.facts.push.contactDetected.value = null;
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(<RulePanel analysis={analysis()} candidate={candidate(1, unknown)} />);
        // 화면의 접촉 요소 요소의 미확인 문구 표시 확인
        expect(screen.getByText("접촉").nextElementSibling).toHaveTextContent("미확인");
        // 화면의 판단에 필요한 사실이 확인되지 않음 요소의 화면 표시 확인
        expect(screen.getByText("판단에 필요한 사실이 확인되지 않음")).toBeInTheDocument();
    });
    afterEach(() => {
        // 테스트 문서 구조 정리
        cleanup();
    });

    it("pending panel state", () => {
        // 사실 대기 후보 렌더링
        render(<RulePanel analysis={analysis()} candidate={candidate(0)} />);
        // 화면의 규정 판단 근거 부족 요소의 화면 표시 확인
        expect(screen.getByText("규정 판단 근거 부족")).toBeInTheDocument();
        // 화면의 확인하면 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByText(/확인하면/)).not.toBeInTheDocument();
        // 화면의 파울 가능성 있음 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByText("파울 가능성 있음")).not.toBeInTheDocument();
    });

    it("separate IFAB K League VAR sections", () => {
        // 판정이 있는 후보 렌더링
        render(<RulePanel analysis={analysis()} candidate={candidate(1, judgment)} />);
        // 화면의 확인된 사실 요소의 화면 표시 확인
        expect(screen.getByRole("region", { name: "확인된 사실" })).toBeInTheDocument();
        // 화면의 규정 요소의 화면 표시 확인
        expect(screen.getByRole("region", { name: "IFAB 규정" })).toBeInTheDocument();
        // 화면의 리그 대회요강 요소의 화면 표시 확인
        expect(screen.getByRole("region", { name: "K리그 대회요강" })).toBeInTheDocument();
        // 화면의 검토 요소의 화면 표시 확인
        expect(screen.getByRole("region", { name: "VAR 검토" })).toBeInTheDocument();
        // 화면의 관측 판정 비교 요소의 재개와 카드 비교 문구 표시 확인
        expect(screen.getByRole("region", { name: "관측 판정 비교" })).toHaveTextContent(
            "재개와 카드 비교"
        );
    });

    it("server filter over legacy judgments", () => {
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(
            <RulePanel
                analysis={analysis()}
                candidate={{
                    ...candidate(1, judgment),
                    filter: {
                        filterVersion: "pipeline-rules-v1",
                        status: "UNDETERMINED",
                        reasonCodes: ["RULE_CONTEXT_UNVERIFIED", "CONTACT_UNOBSERVED"],
                        missingFields: ["contact"],
                        ruleReferences: [],
                        evidenceIds: []
                    }
                }}
            />
        );
        // 화면의 규정 판단 근거 부족 요소의 화면 표시 확인
        expect(screen.getByText("규정 판단 근거 부족")).toBeInTheDocument();
        // 화면의 경기와 적용 규정 판본이 확인되지 않았습니다 요소의 화면 표시 확인
        expect(screen.getByText("경기와 적용 규정 판본이 확인되지 않았습니다")).toBeInTheDocument();
        // 화면의 파울 가능성 있음 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByText("파울 가능성 있음")).not.toBeInTheDocument();
        // 화면 역할요소검색 결과의 화면에 표시되지 않음 확인
        expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    });

    it("completed VAR scope priority", () => {
        // 완료된 득점 관련 범위 평가 준비
        const scope = completedScope();
        // 적용범위 상태의 기대값 완료 일치 확인
        expect(scope.status).toBe("COMPLETED");
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(
            <RulePanel
                analysis={analysis()}
                candidate={{
                    ...candidate(0, judgment),
                    varScopeEvaluation: scope,
                    filter: {
                        filterVersion: "pipeline-rules-v3",
                        status: "UNDETERMINED",
                        reasonCodes: ["RULE_CONTEXT_UNVERIFIED", "CONTACT_UNOBSERVED"],
                        missingFields: ["contact"],
                        ruleReferences: [],
                        evidenceIds: []
                    }
                }}
            />
        );

        // 화면의 득점 관련 검토 범위 요소의 화면 표시 확인
        expect(
            screen.getByRole("heading", { name: "득점 관련 VAR 검토 범위" })
        ).toBeInTheDocument();
        // 화면의 대회요강의 적용 범주에 해당 요소의 화면 표시 확인
        expect(screen.getByText("대회요강의 적용 범주에 해당")).toBeInTheDocument();
        // 화면 문구요소조회 결과의 화면 표시 확인
        expect(screen.getByText(scope.question)).toBeInTheDocument();
        // 화면 문구요소조회 결과의 화면 표시 확인
        expect(screen.getByText(scope.explanation)).toBeInTheDocument();
        // 화면의 범위 평가 결과 요소의 적용범위 문구 표시 확인
        expect(screen.getByRole("region", { name: "범위 평가 결과" })).toHaveTextContent(
            scope.explanation
        );
        // 화면의 대회요강 요소의 화면 표시 확인
        expect(
            screen.getByText(`${scope.competition} ${scope.season} · 대회요강`)
        ).toBeInTheDocument();
        // 화면의 분석 근거 요소의 중계의 표시 문구 표시 확인
        expect(screen.getByRole("region", { name: "분석 근거" })).toHaveTextContent(
            "중계의 GOAL 표시"
        );
        // 인용목록 시험용 화면의 리그 대회요강 요소 준비
        const citations = screen.getByRole("region", { name: "K리그 대회요강" });
        // 적용범위 인용목록의 각 사례 순회
        for (const citation of scope.citations) {
            // 범위 인용이 대회요강 제25조 1항 자료임을 확인
            expect(citation).toMatchObject({ authority: "KLEAGUE", law: "25", section: "1" });
            // 인용목록의 조와 항 번호 표기 확인
            expect(citations).toHaveTextContent("대회요강 제25조 1항");
            // 인용목록의 인용 인용스냅샷 문구 표시 확인
            expect(citations).toHaveTextContent(citation.quoteSnapshot);
            // 인용목록 요소조회 결과의 값 존재 확인
            expect(citations.querySelector(`a[href='${citation.sourceUrl}']`)).not.toBeNull();
        }
        // 화면의 제공된 대회요강의 적용 범주 분석이며 실제 득점 인정· 실시·원심 오류·개입 필요성을 뜻하지 않습니다 요소의 화면 표시 확인
        expect(
            screen.getByText(
                "제공된 대회요강의 적용 범주 분석이며 실제 득점 인정·VAR 실시·원심 오류·개입 필요성을 뜻하지 않습니다"
            )
        ).toBeInTheDocument();
        // 화면의 규정 판단 근거 부족 조건 미확인 파울 가능성 있음 규정 판본 미확인 요소의 화면에 표시되지 않음 확인
        expect(
            screen.queryByText(/규정 판단 근거 부족|조건 미확인|파울 가능성 있음|규정 판본 미확인/)
        ).not.toBeInTheDocument();
        // 화면의 규정 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByRole("region", { name: "IFAB 규정" })).not.toBeInTheDocument();
        // 화면의 확인된 사실 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByRole("region", { name: "확인된 사실" })).not.toBeInTheDocument();
        // 화면의 검토 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByRole("region", { name: "VAR 검토" })).not.toBeInTheDocument();
        // 화면 역할요소검색 결과의 화면에 표시되지 않음 확인
        expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
        // 화면 역할요소검색 결과의 화면에 표시되지 않음 확인
        expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    });

    it("goal scope scenes render distinct headlines and explanations from per-clip cues", () => {
        // 득점 직전 잡기 신호가 있는 골 장면과 접촉 없는 골 장면 준비
        const scope = completedScope();
        const goalTwoCandidate = {
            ...candidate(0),
            broadcastCue: {
                kind: "GOAL_GRAPHIC" as const,
                method: "broadcast-goal-glyphs-v1" as const,
                startMs: 382000,
                endMs: 386000,
                evidenceTimestampsMs: [382000]
            },
            varScopeEvaluation: scope
        };
        const { unmount } = render(
            <RulePanel
                analysis={analysis()}
                candidate={goalTwoCandidate}
                cues={{
                    startMs: 377200,
                    endMs: 381700,
                    durationMs: 4500,
                    frameCount: 70,
                    actionFrames: 20,
                    actions: ["HOLDING"],
                    bodyOverlap: true,
                    handClose: true,
                    armBent: true,
                    fastMotion: true
                }}
            />
        );
        const holdingGoal = screen.getByRole("region", { name: "범위 평가 결과" }).textContent ?? "";
        expect(holdingGoal).toContain("득점 직전 06:17~06:21 잡기 의심 동작(20프레임)이 포착된 골 장면");
        expect(holdingGoal).toContain("잡기 반칙 확인 → 득점 취소 (VAR)");
        unmount();

        // 경합과 휘슬이 없는 깔끔한 골 장면은 오프사이드와 핸드볼 중심 설명 표시
        const cleanGoalCandidate = {
            ...candidate(1),
            broadcastCue: {
                kind: "GOAL_GRAPHIC" as const,
                method: "broadcast-goal-glyphs-v1" as const,
                startMs: 702000,
                endMs: 706000,
                evidenceTimestampsMs: [702000]
            },
            varScopeEvaluation: scope
        };
        render(
            <RulePanel
                analysis={analysis()}
                candidate={cleanGoalCandidate}
            />
        );
        const cleanGoal = screen.getByRole("region", { name: "범위 평가 결과" }).textContent ?? "";
        expect(cleanGoal).not.toBe(holdingGoal);
        expect(cleanGoal).toContain("11:42 득점 장면 · 근접 경합·휘슬 미포착 (오프사이드·핸드볼 중심)");
        expect(cleanGoal).toContain("신체 접촉 반칙보다는 패스 순간 오프사이드");
    });

    it("separate unassessed questions", () => {
        // 완료된 득점 관련 범위 평가 준비
        const scope = completedScope();
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(
            <RulePanel
                analysis={analysis()}
                candidate={{ ...candidate(0, judgment), varScopeEvaluation: scope }}
            />
        );
        // 평가하지 않은 질문 구역 준비
        const region = screen.getByRole("region", { name: "평가하지 않은 질문" });
        // 질문별 항목 목록 준비
        const items = [...region.querySelectorAll(".unassessed > li")];
        // 항목 수와 평가하지 않은 질문 수의 일치 확인
        expect(items).toHaveLength(scope.notAssessed.length);
        // 질문별 항목 순회
        scope.notAssessed.forEach((code, index) => {
            // 질문 이름의 사전 일치 확인
            expect(items[index]).toHaveTextContent(unassessed[code].name);
            // 질문 사유의 사전 일치 확인
            expect(items[index]).toHaveTextContent(unassessed[code].reason);
            // 내부 코드 문자열의 화면 미노출 확인
            expect(region).not.toHaveTextContent(code);
        });
        // 질문별 항목 내용의 중복 없음 확인
        expect(new Set(items.map((item) => item.textContent)).size).toBe(items.length);
        // 사유 없이 두 질문을 합친 이전 고정 문장의 화면 미노출 확인
        expect(screen.queryByText(/검토 시한과 IFAB 판본 채택 여부/)).not.toBeInTheDocument();
    });

    it("edition delegation clause placement", () => {
        // 완료된 득점 관련 범위 평가 준비
        const scope = completedScope();
        // 대회요강 위임 조항의 한 건 연결 확인
        expect(scope.delegations).toHaveLength(1);
        // 위임 조항 준비
        const delegation = scope.delegations[0]!;
        // 위임 조항이 대회요강 제25조 자료임을 확인
        expect(delegation).toMatchObject({ authority: "KLEAGUE", law: "25" });
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(
            <RulePanel
                analysis={analysis()}
                candidate={{ ...candidate(0, judgment), varScopeEvaluation: scope }}
            />
        );
        // 조항 목록을 가진 질문 항목 선별
        const owners = [
            ...screen
                .getByRole("region", { name: "평가하지 않은 질문" })
                .querySelectorAll(".unassessed > li")
        ].filter((item) => item.querySelector(".citation-list") !== null);
        // 조항 목록을 가진 질문 항목 수 1 확인
        expect(owners).toHaveLength(1);
        // 조항 목록을 가진 항목의 판본 질문 일치 확인
        expect(owners[0]).toHaveTextContent(unassessed.IFAB_EDITION_ADOPTION.name);
        // 위임 조항 안내 문구의 화면 전체 한 번 표시 확인
        expect(screen.getAllByText(delegationNote)).toHaveLength(1);
        // 위임 조항 안내 문구의 판본 질문 항목 소속 확인
        expect(owners[0]).toContainElement(screen.getByText(delegationNote));
        // 위임 조항의 조항 번호 표시 확인
        expect(owners[0]).toHaveTextContent(`대회요강 제25조 ${delegation.section}항`);
        // 위임 조항의 원문 요약 표시 확인
        expect(owners[0]).toHaveTextContent(delegation.quoteSnapshot);
        // 위임 조항의 원문 링크 표시 확인
        expect(owners[0]!.querySelector(`a[href='${delegation.sourceUrl}']`)).not.toBeNull();
        // 범위 근거 구역에 위임 조항이 섞이지 않음 확인
        expect(screen.getByRole("region", { name: "K리그 대회요강" })).not.toHaveTextContent(
            delegation.quoteSnapshot
        );
    });

    it("absent delegation clause", () => {
        // 위임 조항이 없는 범위 평가 준비
        const scope = { ...completedScope(), delegations: [] };
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(
            <RulePanel
                analysis={analysis()}
                candidate={{ ...candidate(0, judgment), varScopeEvaluation: scope }}
            />
        );
        // 평가하지 않은 질문 구역 준비
        const region = screen.getByRole("region", { name: "평가하지 않은 질문" });
        // 조항 인용 목록과 빈 조항 안내의 화면 미노출 확인
        expect(region.querySelector(".citation-list")).toBeNull();
        expect(region.querySelector(".rule-empty")).toBeNull();
        // 판본을 지정하지 않은 위임 조항의 안내 문구 미노출 확인
        expect(region).not.toHaveTextContent(delegationNote);
        // 질문별 항목의 그대로 표시 확인
        expect(region.querySelectorAll(".unassessed > li")).toHaveLength(
            VAR_SCOPE_NOT_ASSESSED.length
        );
        // 판본 질문의 이름 표시 유지 확인
        expect(region).toHaveTextContent(unassessed.IFAB_EDITION_ADOPTION.name);
    });

    it("unknown unassessed question visibility", () => {
        // 알려지지 않은 질문 코드를 덧붙인 범위 평가 준비
        const known = completedScope();
        // 질문 코드 목록 확장
        const notAssessed = [
            ...known.notAssessed,
            "FUTURE_QUESTION"
        ] as unknown as typeof known.notAssessed;
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(
            <RulePanel
                analysis={analysis()}
                candidate={{
                    ...candidate(0, judgment),
                    varScopeEvaluation: { ...known, notAssessed }
                }}
            />
        );
        // 평가하지 않은 질문 구역 준비
        const region = screen.getByRole("region", { name: "평가하지 않은 질문" });
        // 알려진 질문과 알려지지 않은 질문의 항목 표시 확인
        expect(region.querySelectorAll(".unassessed > li")).toHaveLength(
            VAR_SCOPE_NOT_ASSESSED.length + 1
        );
        // 알려지지 않은 질문 코드의 화면 미노출 확인
        expect(region).not.toHaveTextContent("FUTURE_QUESTION");
        // 알려지지 않은 질문의 일반 항목 준비
        const general = question("FUTURE_QUESTION");
        // 알려지지 않은 질문의 일반 이름 표시 확인
        expect(region).toHaveTextContent(general.name);
        // 알려지지 않은 질문의 일반 사유 표시 확인
        expect(region).toHaveTextContent(general.reason);
    });

    it("unassessed questions beside automatic result", () => {
        // 완료된 득점 관련 범위 평가 준비
        const scope = completedScope();
        // 위임 조항 준비
        const delegation = scope.delegations[0]!;
        // 자동 규정 평가와 범위 평가가 함께 완료된 화면 렌더링
        render(
            <RulePanel
                analysis={analysis()}
                candidate={{
                    ...candidate(0),
                    automaticJudgment: automaticJudgment(),
                    varScopeEvaluation: scope
                }}
            />
        );
        // 자동 규정 평가 제목의 화면 표시 확인
        expect(screen.getByRole("heading", { name: "밀기 규정 평가 완료" })).toBeInTheDocument();
        // 범위 분석 안의 평가하지 않은 질문 구역 준비
        const region = within(
            screen.getByRole("region", { name: "완료된 VAR 범위 분석" })
        ).getByRole("region", { name: "평가하지 않은 질문" });
        // 범위 분석 제목 아래 단계의 질문 구역 제목 확인
        expect(
            within(region).getByRole("heading", { name: "평가하지 않은 질문", level: 4 })
        ).toBeInTheDocument();
        // 질문별 항목 목록 준비
        const items = [...region.querySelectorAll(".unassessed > li")];
        // 항목 수와 평가하지 않은 질문 수의 일치 확인
        expect(items).toHaveLength(scope.notAssessed.length);
        // 질문별 항목 순회
        scope.notAssessed.forEach((code, index) => {
            // 질문 이름의 사전 일치 확인
            expect(items[index]).toHaveTextContent(unassessed[code].name);
            // 질문 사유의 사전 일치 확인
            expect(items[index]).toHaveTextContent(unassessed[code].reason);
            // 내부 코드 문자열의 화면 미노출 확인
            expect(region).not.toHaveTextContent(code);
        });
        // 판본 질문 항목 준비
        const edition = items[scope.notAssessed.indexOf("IFAB_EDITION_ADOPTION")]!;
        // 위임 조항 안내 문구의 화면 전체 한 번 표시 확인
        expect(screen.getAllByText(delegationNote)).toHaveLength(1);
        // 위임 조항 안내 문구의 판본 질문 항목 소속 확인
        expect(edition).toContainElement(screen.getByText(delegationNote));
        // 위임 조항 원문 요약의 화면 전체 한 번 표시 확인
        expect(screen.getAllByText(delegation.quoteSnapshot)).toHaveLength(1);
        // 위임 조항 원문 요약의 판본 질문 항목 소속 확인
        expect(edition).toContainElement(screen.getByText(delegation.quoteSnapshot));
        // 범위 결론의 근거 인용 유지 확인
        expect(screen.getByText(scope.citations[0]!.quoteSnapshot)).toBeInTheDocument();
    });

    it("긴 인용을 접어서 핵심 조항을 먼저 표시", () => {
        // 핵심 세 건 이후 인용은 펼쳐보기로 제공
        const citations = Array.from({ length: 6 }, (_, index) => ({
            ...judgment.citations[0]!,
            ruleId: `ifab-${index}`,
            section: String(index + 1)
        }));
        // 화면컨테이너 시험용 화면렌더링 결과 준비
        const { container } = render(
            <RulePanel analysis={analysis()} candidate={candidate(1, { ...judgment, citations })} />
        );
        // 화면의 추가 조항 3개 요소의 화면 표시 확인
        expect(screen.getByText("추가 조항 3개")).toBeInTheDocument();
        // 화면컨테이너 요소조회 결과의 지정 속성 미적용 확인
        expect(container.querySelector(".citation-more")).not.toHaveAttribute("open");
        // 화면컨테이너 요소조회 결과의 항목 수 3 확인
        expect(
            container.querySelector("section[aria-label='IFAB 규정'] > .citation-list")?.children
        ).toHaveLength(3);
    });

    it.each([null, "ifab-2026-27"])(
        "observed corner conditions %s",
        (versionId) => {
            // 장면 사건 시험용 종류 코너킥 및 상태 관측완료 및 방법 코너킥 및 시작시각 0 자료 준비
            const sceneEvent = {
                kind: "CORNER_KICK",
                status: "OBSERVED",
                method: "corner-geometry-motion-v1",
                startMs: 0,
                endMs: 2000,
                restartMs: 1000,
                evidenceTimestampsMs: [0, 1000, 1500]
            } as const;
            // 장면 시험용 후보 결과 준비
            const scene = candidate(0, judgment);
            // 필터 시험용 파이프라인 필터 결과 준비
            const filter = pipelineFilter(
                { ...scene, sceneEvent, category: "OTHER", evidenceIds: ["corner-frame"] },
                versionId ? ruleSet(versionId) : null
            );
            // 현재 시험자료로 화면 컴포넌트 렌더링
            render(
                <RulePanel analysis={analysis()} candidate={{ ...scene, sceneEvent, filter }} />
            );
            // 화면의 코너킥 장면 요소의 화면 표시 확인
            expect(screen.getByRole("heading", { name: "코너킥 장면" })).toBeInTheDocument();
            // 화면의 코너킥 검토 조건 요소의 직접 공을 받은 경우 문구 표시 확인
            expect(screen.getByRole("region", { name: "코너킥 검토 조건" })).toHaveTextContent(
                "직접 공을 받은 경우"
            );
            // 화면의 조건 미확인 요소의 항목 수 4 확인
            expect(screen.getAllByText(/조건 미확인/)).toHaveLength(4);
            // 화면의 파울 가능성 있음 요소의 화면에 표시되지 않음 확인
            expect(screen.queryByText("파울 가능성 있음")).not.toBeInTheDocument();
            // 화면 역할요소검색 결과의 화면에 표시되지 않음 확인
            expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
            // 화면 역할요소검색 결과의 화면에 표시되지 않음 확인
            expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
            // 버전 식별자에 따른 처리 경로 분기
            if (versionId) {
                // 화면의 검증된 적용 판본 · 검토 규정 요소의 화면 표시 확인
                expect(screen.getByText("검증된 적용 판본 · 검토 규정")).toBeInTheDocument();
                // 화면의 검토 기준 조항 요소의 IFAB Law 17.1 문구 표시 확인
                expect(screen.getByRole("region", { name: "검토 기준 조항" })).toHaveTextContent(
                    "IFAB Law 17.1"
                );
                // 화면의 적용 판본 원문 보기 요소 중 선택 항목의 지정 속성 적용 확인
                expect(
                    screen.getAllByRole("link", { name: "적용 판본 원문 보기" })[0]
                ).toHaveAttribute("href", expect.stringContaining("202627"));
            } else {
                // 화면의 적용 판본 미확정 · 참고 규정 요소의 화면 표시 확인
                expect(screen.getByText("적용 판본 미확정 · 참고 규정")).toBeInTheDocument();
                // 화면의 검토 기준 조항 요소의 화면에 표시되지 않음 확인
                expect(
                    screen.queryByRole("region", { name: "검토 기준 조항" })
                ).not.toBeInTheDocument();
            }
        }
    );

    it("recognized corner without video evidence", () => {
        // 장면 사건 시험용 종류 코너킥 및 상태 관측완료 및 방법 코너킥 및 시작시각 0 자료 준비
        const sceneEvent = {
            kind: "CORNER_KICK",
            status: "OBSERVED",
            method: "corner-geometry-motion-v1",
            startMs: 0,
            endMs: 2000,
            restartMs: 1000,
            evidenceTimestampsMs: [0, 1000, 1500]
        } as const;
        // 장면 시험 입력으로 기존 항목 및 장면 사건 및 근거 자료 생성
        const scene = { ...candidate(0, judgment), sceneEvent, evidence: [] };
        // 필터 시험용 파이프라인 필터 결과 준비
        const filter = pipelineFilter({ ...scene, category: "OTHER", evidenceIds: [] }, null);
        // 결과 시험 입력으로 기존 항목 및 진단 자료 생성
        const result = {
            ...analysis(),
            diagnostics: {
                rawProposalCount: 1,
                invalidOutputCount: 0,
                recognizedEventCount: 1,
                supportedEventTypes: ["CORNER_KICK"] as const,
                reasons: ["EVIDENCE_UNAVAILABLE"]
            }
        };
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(<RulePanel analysis={result} candidate={{ ...scene, filter }} />);
        // 화면의 코너킥 장면 요소의 화면 표시 확인
        expect(screen.getByRole("heading", { name: "코너킥 장면" })).toBeInTheDocument();
        // 화면의 영상 근거 제공 불가 요소의 화면 표시 확인
        expect(screen.getByText("영상 근거 제공 불가")).toBeInTheDocument();
        // 화면의 이 장면의 영상 근거를 제공할 수 없습니다 요소의 화면 표시 확인
        expect(screen.getByText("이 장면의 영상 근거를 제공할 수 없습니다")).toBeInTheDocument();
        // 화면의 규정 조건의 충족 여부는 확인되지 않았습니다 요소의 화면 표시 확인
        expect(
            screen.getByText(/IFAB 규정 조건의 충족 여부는 확인되지 않았습니다/)
        ).toBeInTheDocument();
        // 화면의 경기와 적용 규정 판본이 확인되지 않았습니다 요소의 화면 표시 확인
        expect(screen.getByText("경기와 적용 규정 판본이 확인되지 않았습니다")).toBeInTheDocument();
        // 화면의 규정 판단 근거 부족 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByText("규정 판단 근거 부족")).not.toBeInTheDocument();
        // 화면의 판정 보류 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByText("판정 보류")).not.toBeInTheDocument();
        // 화면의 파울 가능성 있음 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByText("파울 가능성 있음")).not.toBeInTheDocument();
        // 화면의 파울 근거 없음 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByText("파울 근거 없음")).not.toBeInTheDocument();
        // 화면의 코너킥 검토 조건 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByRole("region", { name: "코너킥 검토 조건" })).not.toBeInTheDocument();
        // 결과가 미확정 상태로 유지됨 확인
        expect(filter.status).toBe("UNDETERMINED");
        // 근거 사용 불가 사유가 결과에 포함됨 확인
        expect(filter.reasonCodes).toContain("EVIDENCE_UNAVAILABLE");
    });

    it("corner law conditions without video", () => {
        // 장면 사건 시험용 종류 코너킥 및 상태 관측완료 및 방법 코너킥 및 시작시각 0 자료 준비
        const sceneEvent = {
            kind: "CORNER_KICK",
            status: "OBSERVED",
            method: "corner-geometry-motion-v1",
            startMs: 0,
            endMs: 2000,
            restartMs: 1000,
            evidenceTimestampsMs: [0, 1000, 1500]
        } as const;
        // 장면 시험 입력으로 기존 항목 및 장면 사건 및 근거 자료 생성
        const scene = { ...candidate(0), sceneEvent, evidence: [] };
        // 코너킥 필터 시험용 파이프라인 필터 결과 준비
        const cornerFilter = pipelineFilter(
            { ...scene, category: "OTHER", evidenceIds: ["corner-frame"] },
            ruleSet("ifab-2026-27")
        );
        // 필터 시험 입력으로 기존 항목 및 상태 및 사유코드목록 및 근거 식별자목록 자료 생성
        const filter = {
            ...cornerFilter,
            status: "UNDETERMINED" as const,
            reasonCodes: ["EVIDENCE_UNAVAILABLE"] as const,
            evidenceIds: []
        };
        // 결과 시험 입력으로 기존 항목 및 진단 자료 생성
        const result = {
            ...analysis(),
            diagnostics: {
                rawProposalCount: 1,
                invalidOutputCount: 0,
                recognizedEventCount: 1,
                supportedEventTypes: ["CORNER_KICK"] as const,
                reasons: ["EVIDENCE_UNAVAILABLE"]
            }
        };
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(<RulePanel analysis={result} candidate={{ ...scene, filter }} />);
        // 화면의 코너킥 검토 조건 요소의 직접 공을 받은 경우 문구 표시 확인
        expect(screen.getByRole("region", { name: "코너킥 검토 조건" })).toHaveTextContent(
            "직접 공을 받은 경우"
        );
        // 화면의 조건 미확인 요소의 항목 수 4 확인
        expect(screen.getAllByText(/조건 미확인/)).toHaveLength(4);
        // 화면의 검토 기준 조항 요소의 IFAB Law 17.1 문구 표시 확인
        expect(screen.getByRole("region", { name: "검토 기준 조항" })).toHaveTextContent(
            "IFAB Law 17.1"
        );
        // 각 규정 조건이 모두 미검증 상태로 보존됨 확인
        expect(filter.conditions?.every((condition) => condition.status === "UNVERIFIED")).toBe(
            true
        );
        // 결과가 미확정 상태로 유지됨 확인
        expect(filter.status).toBe("UNDETERMINED");
    });

    it("missing evidence without scene event", () => {
        // 장면 시험 입력으로 기존 항목 및 근거 자료 생성
        const scene = { ...candidate(0), evidence: [] };
        // 필터 시험용 파이프라인 필터 결과 준비
        const filter = pipelineFilter({ ...scene, category: "CORNER_KICK", evidenceIds: [] }, null);
        // 결과 시험 입력으로 기존 항목 및 진단 자료 생성
        const result = {
            ...analysis(),
            diagnostics: {
                rawProposalCount: 1,
                invalidOutputCount: 0,
                recognizedEventCount: 0,
                supportedEventTypes: ["CORNER_KICK"] as const,
                reasons: ["SCENE_EVENT_UNAVAILABLE"]
            }
        };
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(<RulePanel analysis={result} candidate={{ ...scene, filter }} />);
        // 화면의 규정 판단 근거 부족 요소의 화면 표시 확인
        expect(screen.getByRole("heading", { name: "규정 판단 근거 부족" })).toBeInTheDocument();
        // 화면의 세트피스의 시간대별 관찰 근거가 없습니다 요소의 화면 표시 확인
        expect(screen.getByText("세트피스의 시간대별 관찰 근거가 없습니다")).toBeInTheDocument();
        // 화면의 코너킥 장면 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByRole("heading", { name: "코너킥 장면" })).not.toBeInTheDocument();
    });

    it("legacy missing-evidence fallback", () => {
        // 장면 사건 시험용 종류 코너킥 및 상태 관측완료 및 방법 코너킥 및 시작시각 0 자료 준비
        const sceneEvent = {
            kind: "CORNER_KICK",
            status: "OBSERVED",
            method: "corner-geometry-motion-v1",
            startMs: 0,
            endMs: 2000,
            restartMs: 1000,
            evidenceTimestampsMs: [0, 1000, 1500]
        } as const;
        // 장면 시험 입력으로 기존 항목 및 장면 사건 및 근거 자료 생성
        const scene = { ...candidate(0), sceneEvent, evidence: [] };
        // 필터 시험용 파이프라인 필터 결과 준비
        const filter = pipelineFilter({ ...scene, category: "OTHER", evidenceIds: [] }, null);
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(<RulePanel analysis={analysis()} candidate={{ ...scene, filter }} />);
        // 화면의 규정 판단 근거 부족 요소의 화면 표시 확인
        expect(screen.getByRole("heading", { name: "규정 판단 근거 부족" })).toBeInTheDocument();
        // 화면의 이 장면의 영상 근거를 제공할 수 없습니다 요소의 화면 표시 확인
        expect(screen.getByText("이 장면의 영상 근거를 제공할 수 없습니다")).toBeInTheDocument();
        // 화면의 코너킥 장면 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByRole("heading", { name: "코너킥 장면" })).not.toBeInTheDocument();
        // 화면의 영상 근거 제공 불가 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByText("영상 근거 제공 불가")).not.toBeInTheDocument();
    });

    it.each([
        {
            state: "KEPT",
            basis: "RESULT_GRAPHIC",
            headline: "00:01 GOAL 표시 뒤 점수 표시가 오르지 않은 장면",
            chip: "점수 변화 없음 (00:30)",
            why: "00:30에 보인 경기 결과 표시의 점수가 GOAL 표시 전과 같습니다"
        },
        {
            state: "KEPT",
            basis: "SCORE_BUG",
            headline: "00:01 GOAL 표시 뒤 점수 표시가 오르지 않은 장면",
            chip: "점수 변화 없음 (00:30)",
            why: "00:30에 보인 점수판의 점수가 GOAL 표시 전과 같습니다"
        },
        {
            state: "REVERTED",
            basis: "SCORE_BUG",
            headline: "00:01 GOAL 표시 뒤 점수 표시가 올랐다가 되돌아간 장면",
            chip: "점수 되돌아감 (00:30)",
            why: "올랐던 점수판의 점수가 00:30에 GOAL 표시 전으로 되돌아갔습니다"
        }
    ] as const)("goal panel tells the $state score on $basis", (item) => {
        // 점수 관찰이 붙은 완료 득점 범위 후보의 규정 패널 렌더링
        render(
            <RulePanel
                analysis={analysis()}
                candidate={{
                    ...candidate(0),
                    varScopeEvaluation: completedScope(),
                    broadcastCue: {
                        kind: "GOAL_GRAPHIC",
                        method: "broadcast-goal-glyphs-v1",
                        startMs: 1000,
                        endMs: 1400,
                        evidenceTimestampsMs: [1000, 1200, 1400]
                    },
                    scoreCue: { state: item.state, basis: item.basis, atMs: 30000 }
                }}
            />
        );
        // 관찰 제목과 확인 시각과 근거 문장 표시 확인
        const panel = screen.getByRole("region", { name: "완료된 VAR 범위 분석" });
        expect(within(panel).getByRole("heading", { name: item.headline })).toBeInTheDocument();
        expect(panel).toHaveTextContent(item.chip);
        expect(panel).toHaveTextContent(item.why);
        // 취소 여부와 사유를 확인된 사실로 쓰지 않는 문장 표시 확인
        expect(panel).toHaveTextContent("득점 취소 여부와 사유는 확인되지 않았습니다");
    });

    it("completed candidate incident evaluations render incident cards", () => {
        // 잡기와 핸드볼 완료 사건 평가 준비
        const rules = ruleSet("ifab-2026-27")!;
        const evaluations: readonly PublicIncidentEvaluation[] = [
            {
                schemaVersion: "incident-evaluation-v1",
                evaluatorVersion: "holding-criteria-v2",
                scope: "HOLDING_ONLY",
                incidentId: "inc-hold",
                actionId: "act-1",
                ruleVersionId: "ifab-2026-27",
                conclusions: [
                    {
                        question: "offence",
                        value: "HOLDING_OFFENCE",
                        evidenceIds: ["ev-1"],
                        citations: rules.citations("LAW_12_HOLDING_OFFENCE")
                    }
                ],
                notAssessed: [
                    "risk",
                    "restart",
                    "disciplinary",
                    "originalDecisionComparison",
                    "varIntervention"
                ]
            },
            {
                schemaVersion: "incident-evaluation-v1",
                evaluatorVersion: "handball-criteria-v1",
                scope: "HANDBALL_ONLY",
                incidentId: "inc-hand",
                actionId: "act-2",
                ruleVersionId: "ifab-2026-27",
                conclusions: [
                    {
                        question: "offence",
                        value: "NO_HANDBALL_OFFENCE",
                        evidenceIds: ["ev-2"],
                        citations: rules.citations("LAW_12_HANDBALL")
                    }
                ],
                notAssessed: [
                    "risk",
                    "restart",
                    "disciplinary",
                    "originalDecisionComparison",
                    "varIntervention"
                ]
            }
        ];
        // 완료 사건 평가 목록을 가진 후보 렌더링
        render(
            <RulePanel
                analysis={analysis()}
                candidate={{ ...candidate(0), incidentEvaluations: evaluations }}
                scene="반칙 평가 장면 01 · 00:00 ~ 00:02"
            />
        );
        // 잡기와 핸드볼 사건 평가 카드가 각각 렌더링됨 확인
        expect(screen.getByRole("heading", { name: "잡기 반칙 평가" })).toBeInTheDocument();
        expect(screen.getByRole("heading", { name: "핸드볼 반칙 평가" })).toBeInTheDocument();
        expect(screen.getByText("잡기 반칙 성립")).toBeInTheDocument();
        expect(screen.getByText("핸드볼 반칙 아님")).toBeInTheDocument();
        expect(screen.queryByText("규정 판단 근거 부족")).not.toBeInTheDocument();
    });

    it("candidate incident evaluations alongside completed VAR scope", () => {
        // 태클 완료 사건 평가와 완료된 VAR 범위 평가를 함께 준비
        const rules = ruleSet("ifab-2026-27")!;
        const scope = completedScope();
        const tackle: PublicIncidentEvaluation = {
            schemaVersion: "incident-evaluation-v1",
            evaluatorVersion: "tackle-criteria-v1",
            scope: "TACKLE_ONLY",
            incidentId: "inc-tackle",
            actionId: "act-3",
            ruleVersionId: "ifab-2026-27",
            conclusions: [
                {
                    question: "offence",
                    value: "TACKLE_OFFENCE",
                    evidenceIds: ["ev-3"],
                    citations: rules.citations("LAW_12_DANGEROUS_PLAY")
                }
            ],
            notAssessed: [
                "risk",
                "restart",
                "disciplinary",
                "originalDecisionComparison",
                "varIntervention"
            ]
        };
        render(
            <RulePanel
                analysis={analysis()}
                candidate={{
                    ...candidate(0),
                    varScopeEvaluation: scope,
                    incidentEvaluations: [tackle]
                }}
            />
        );
        // 사건 평가 카드와 VAR 범위 분석 카드가 모두 유지됨 확인
        expect(screen.getByRole("heading", { name: "태클 반칙 평가" })).toBeInTheDocument();
        expect(screen.getByText("태클 반칙 성립")).toBeInTheDocument();
        expect(
            screen.getByRole("heading", { name: "득점 관련 VAR 검토 범위" })
        ).toBeInTheDocument();
    });

    it("renders dynamic scope citations instead of hardcoded article 25-1", () => {
        // 제28조 3항 인용이 담긴 완료 범위 평가 준비
        const baseScope = completedScope();
        const customScope = {
            ...baseScope,
            explanation: "대회요강 제28조 3항 적용 범주 설명",
            citations: [
                {
                    ...baseScope.citations[0]!,
                    ruleId: "kleague-28-3",
                    authority: "KLEAGUE" as const,
                    law: "28",
                    section: "3"
                }
            ]
        };
        const { unmount } = render(
            <RulePanel
                analysis={analysis()}
                candidate={{ ...candidate(0), varScopeEvaluation: customScope }}
            />
        );
        const panel = screen.getByRole("region", { name: "완료된 VAR 범위 분석" });
        expect(panel).toHaveTextContent("대회요강 제28조 3항");
        expect(panel).not.toHaveTextContent("제25조 1항");
        unmount();

        // 인용이 비어 있는 범위 평가에서도 하드코딩 조항 없이 깔끔히 폴백 확인
        render(
            <RulePanel
                analysis={analysis()}
                candidate={{
                    ...candidate(0),
                    varScopeEvaluation: {
                        ...baseScope,
                        explanation: "인용 없는 적용 범주 설명",
                        citations: []
                    }
                }}
            />
        );
        const emptyPanel = screen.getByRole("region", { name: "완료된 VAR 범위 분석" });
        expect(emptyPanel).not.toHaveTextContent("제25조 1항");
        expect(emptyPanel).toHaveTextContent(`${baseScope.competition} ${baseScope.season} 대회요강`);
    });
});

// 질문별 사건 평가 카드 테스트
describe("IncidentCard", () => {
    afterEach(() => {
        // 테스트 문서 구조 정리
        cleanup();
    });

    it("completed holding offence separates unassessed questions without no-card collapse", () => {
        // 재개 위치 사실이 미확인이라 반칙 성립만 완료된 실제 잡기 엔진 결과 준비
        const publicResult = holdingOutput({ inside: "UNKNOWN" });
        expect(publicResult.conclusions.map((item) => item.question)).toEqual(["offence"]);
        expect(publicResult.notAssessed).toEqual([
            "risk",
            "restart",
            "disciplinary",
            "originalDecisionComparison",
            "varIntervention"
        ]);

        // 실제 공개 결과로 질문별 평가 카드 렌더링
        render(<IncidentCard incident={publicResult} scene="경합 장면 01 · 00:12 ~ 00:16" />);

        // 완료된 질문 구역에 반칙 성립 카드만 근거 조항과 함께 표시됨 확인
        const completedRegion = screen.getByRole("region", { name: "완료된 질문별 평가" });
        const offenceCard = within(completedRegion).getByRole("article", { name: "반칙 성립" });
        expect(offenceCard).toHaveTextContent("잡기 반칙 성립");
        expect(offenceCard).toHaveTextContent("IFAB Law 12");
        expect(within(completedRegion).getAllByRole("article")).toHaveLength(1);
        expect(completedRegion).not.toHaveTextContent(/경기 재개|징계|위험성|원심 비교|VAR 개입/);

        // 평가하지 않은 다섯 질문이 별도 구역에 한글 이름과 경계 안내로 표시됨 확인
        const unassessedRegion = screen.getByRole("region", { name: "평가하지 않은 질문" });
        const unassessedItems = [...unassessedRegion.querySelectorAll(".unassessed > li")];
        expect(unassessedItems).toHaveLength(5);
        for (const label of ["위험성", "경기 재개", "징계", "원심 비교", "VAR 개입"]) {
            expect(unassessedRegion).toHaveTextContent(label);
        }
        expect(
            within(unassessedRegion).getAllByText(
                "이 질문은 이번 분석에서 평가하지 않았습니다 (반칙 없음이나 카드 없음을 뜻하지 않습니다)"
            )
        ).toHaveLength(5);

        // 미평가 징계나 미평가 질문이 카드 없음 또는 파울 근거 없음으로 오표시되지 않음 확인
        expect(screen.queryByText("카드 없음")).not.toBeInTheDocument();
        expect(screen.queryByText("파울 근거 없음")).not.toBeInTheDocument();
        expect(
            screen.queryByText(/HOLDING_OFFENCE|originalDecisionComparison|varIntervention/)
        ).not.toBeInTheDocument();
    });

    it.each([
        ["REFUTED", "직접 프리킥"],
        ["CONFIRMED", "페널티킥"]
    ] as const)(
        "completed offence and restart render separate cards while disciplinary stays unassessed (%s)",
        (insideState, expectedRestart) => {
            // 반칙 성립과 경기 재개가 모두 완료된 실제 잡기 엔진 결과 준비
            const publicResult = holdingOutput({ inside: insideState });
            expect(publicResult.conclusions.map((item) => item.question)).toEqual([
                "offence",
                "restart"
            ]);
            expect(publicResult.notAssessed).toContain("disciplinary");

            // 질문별 평가 카드 렌더링
            render(<IncidentCard incident={publicResult} />);

            // 완료된 질문 구역에 반칙 성립과 경기 재개가 각각 독립 카드로 표시됨 확인
            const completedRegion = screen.getByRole("region", { name: "완료된 질문별 평가" });
            expect(within(completedRegion).getAllByRole("article")).toHaveLength(2);
            const offenceCard = within(completedRegion).getByRole("article", { name: "반칙 성립" });
            const restartCard = within(completedRegion).getByRole("article", { name: "경기 재개" });
            expect(offenceCard).toHaveTextContent("잡기 반칙 성립");
            expect(offenceCard).toHaveTextContent("IFAB Law 12");
            expect(restartCard).toHaveTextContent(expectedRestart);
            expect(restartCard).toHaveTextContent("수혜 팀 · team-2");
            expect(restartCard).toHaveTextContent("IFAB Law 13");

            // 징계와 나머지 미지원 질문은 평가하지 않은 질문 구역에만 유지됨 확인
            const unassessedRegion = screen.getByRole("region", { name: "평가하지 않은 질문" });
            expect(unassessedRegion).toHaveTextContent("징계");
            expect(unassessedRegion).toHaveTextContent("위험성");
            expect(unassessedRegion).toHaveTextContent("원심 비교");
            expect(unassessedRegion).toHaveTextContent("VAR 개입");
            expect(unassessedRegion).not.toHaveTextContent("반칙 성립");
            expect(unassessedRegion).not.toHaveTextContent("경기 재개");
            expect(screen.queryByText("카드 없음")).not.toBeInTheDocument();
        }
    );

    it("completed non-holding offence and future offence types map cleanly", () => {
        // 잡기 아님이 완료된 실제 잡기 엔진 결과 준비
        const noHolding = holdingOutput({ impeded: "REFUTED" });
        const { unmount } = render(<IncidentCard incident={noHolding} />);
        expect(screen.getByRole("article", { name: "반칙 성립" })).toHaveTextContent(
            "잡기 반칙 아님"
        );
        expect(screen.getByRole("region", { name: "평가하지 않은 질문" })).toHaveTextContent(
            "경기 재개"
        );
        unmount();

        // 밀기 반칙과 징계 완료 결과도 질문별 독립 카드로 표시됨 확인
        const rules = ruleSet("ifab-2026-27")!;
        const futureView: IncidentPublicView = {
            schemaVersion: "incident-evaluation-v1",
            evaluatorVersion: "pushing-criteria-v1",
            scope: "PUSHING_ONLY",
            incidentId: "incident-2",
            actionId: "action-2",
            ruleVersionId: "ifab-2026-27",
            conclusions: [
                {
                    question: "offence",
                    value: "PUSHING_OFFENCE",
                    evidenceIds: ["e1"],
                    citations: rules.citations("LAW_12_DIRECT_FREE_KICK")
                },
                {
                    question: "disciplinary",
                    value: "CAUTION",
                    evidenceIds: ["e1"],
                    citations: rules.citations("LAW_12_DISCIPLINE")
                }
            ],
            notAssessed: ["risk", "restart", "originalDecisionComparison", "varIntervention"]
        };
        render(<IncidentCard incident={futureView} />);
        expect(screen.getByRole("heading", { name: "밀기 반칙 평가" })).toBeInTheDocument();
        expect(screen.getByRole("article", { name: "반칙 성립" })).toHaveTextContent(
            "밀기 반칙 성립"
        );
        expect(screen.getByRole("article", { name: "징계" })).toHaveTextContent("경고");
        expect(screen.getByRole("region", { name: "평가하지 않은 질문" })).toHaveTextContent(
            "경기 재개"
        );
    });

    it.each([
        [
            "HOLDING_ONLY",
            "holding-criteria-v2",
            "잡기 반칙 평가",
            "HOLDING_OFFENCE",
            "잡기 반칙 성립",
            "NO_HOLDING_OFFENCE",
            "잡기 반칙 아님",
            "LAW_12_HOLDING_OFFENCE"
        ],
        [
            "PUSHING_ONLY",
            "pushing-criteria-v1",
            "밀기 반칙 평가",
            "PUSHING_OFFENCE",
            "밀기 반칙 성립",
            "NO_PUSHING_OFFENCE",
            "밀기 반칙 아님",
            "LAW_12_DIRECT_FREE_KICK"
        ],
        [
            "TACKLE_ONLY",
            "tackle-criteria-v1",
            "태클 반칙 평가",
            "TACKLE_OFFENCE",
            "태클 반칙 성립",
            "NO_TACKLE_OFFENCE",
            "태클 반칙 아님",
            "LAW_12_DANGEROUS_PLAY"
        ],
        [
            "HANDBALL_ONLY",
            "handball-criteria-v1",
            "핸드볼 반칙 평가",
            "HANDBALL_OFFENCE",
            "핸드볼 반칙 성립",
            "NO_HANDBALL_OFFENCE",
            "핸드볼 반칙 아님",
            "LAW_12_HANDBALL"
        ]
    ] as const)(
        "all four foul scopes render offence and clear cards (%s)",
        (scope, evaluatorVersion, title, foulCode, foulText, clearCode, clearText, concept) => {
            // 해당 반칙 유형의 성립과 아님 공개 평가 준비
            const rules = ruleSet("ifab-2026-27")!;
            const citations = rules.citations(concept);
            const foulView: PublicIncidentEvaluation = {
                schemaVersion: "incident-evaluation-v1",
                evaluatorVersion,
                scope,
                incidentId: `inc-${scope}-1`,
                actionId: "act-1",
                ruleVersionId: "ifab-2026-27",
                conclusions: [
                    {
                        question: "offence",
                        value: foulCode,
                        evidenceIds: ["ev-1"],
                        citations
                    }
                ],
                notAssessed: [
                    "risk",
                    "restart",
                    "disciplinary",
                    "originalDecisionComparison",
                    "varIntervention"
                ]
            };
            const { unmount } = render(<IncidentCard incident={foulView} />);
            // 반칙 성립 제목과 문구 및 강조 클래스 확인
            expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
            const foulCard = screen.getByRole("article", { name: "반칙 성립" });
            expect(foulCard).toHaveTextContent(foulText);
            expect(foulCard.querySelector(".tone-foul")).not.toBeNull();
            unmount();

            // 반칙 아님 평가 렌더링 확인
            const clearView: PublicIncidentEvaluation = {
                ...foulView,
                incidentId: `inc-${scope}-2`,
                conclusions: [
                    {
                        question: "offence",
                        value: clearCode,
                        evidenceIds: ["ev-2"],
                        citations
                    }
                ]
            };
            render(<IncidentCard incident={clearView} />);
            expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
            const clearCard = screen.getByRole("article", { name: "반칙 성립" });
            expect(clearCard).toHaveTextContent(clearText);
            expect(clearCard.querySelector(".tone-clear")).not.toBeNull();
        }
    );
});
