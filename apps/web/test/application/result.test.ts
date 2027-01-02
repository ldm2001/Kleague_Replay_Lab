// 결과 유스케이스 테스트
import { describe, expect, it } from "vitest";
import {
    report,
    type AnalysisResultCommand,
    type AnalysisResultStore,
    type AnalysisView
} from "@replay/application";
import { analysis as fixture } from "../fixtures/result";
import { competitionRules, ruleSet } from "@replay/rule-data";
import { scopeVerdict } from "@replay/rule-engine";
import { videoSource, type PublicIncidentEvaluation } from "@replay/shared-types";
import { automaticJudgment } from "../fixtures/automatic";
import {
    completedIncidents,
    publicAnalysis
} from "../../src/application/use-cases/status/report";
import { mediaView } from "../../src/application/use-cases/status/view";
import { mediaSnapshot } from "../fixtures/status";

// 세션 시험용 11111111 1111 4111 8111 111111111111 준비
const SESSION = "11111111-1111-4111-8111-111111111111";
// 분석 시험용 22222222 2222 4222 8222 222222222222 준비
const ANALYSIS = "22222222-2222-4222-8222-222222222222";
// 현재시각 시험용 날짜 준비
const NOW = new Date("2026-09-03T00:00:00.000Z");

// 후보 없는 과거 이력 분석의 결과 원자료 모형
const snapshot = mediaSnapshot({ status: "CANDIDATES_READY", limitations: [], candidates: [] });

// 결과 화면 모형
const view = {
    analysisId: ANALYSIS,
    mode: "VISUAL_CHANGE_BASELINE",
    judgmentStatus: "NOT_EVALUATED",
    status: "CANDIDATES_READY",
    stage: "SUCCEEDED",
    progressPercent: 100,
    failureCode: null,
    limitations: [],
    rule: null,
    evaluatedCount: 0,
    filterSummary: {
        checkedCount: 0,
        excludedCount: 0,
        undeterminedCount: 0,
        observedCount: 0,
        applicableCount: 0
    },
    candidates: [],
} satisfies AnalysisView;

class ResultDouble implements AnalysisResultStore {
    commands: AnalysisResultCommand[] = [];

    // 검증용 분석 구성
    async analysis(command: AnalysisResultCommand) {
        // 입력 조건 명령목록 추가 결과 처리 수행
        this.commands.push(command);
        // 결과 원자료 반환
        return snapshot;
    }
}

describe("analysis result", () => {
    it("public automatic judgment without diagnostics", async () => {
        // 기본자료 시험용 시험자료 결과 준비
        const base = fixture();
        // 자동평가 시험용 자동평가 판정 결과 준비
        const automatic = automaticJudgment();
        // 비공개 자동평가 시험 입력으로 기존 항목 및 결과 자료 생성
        const privateAutomatic = {
            ...automatic,
            result: {
                ...automatic.result,
                factSignatureInput: "private contactDetected",
                accounts: [{ privateObservation: true }]
            }
        };
        // 내부 시험 입력으로 기존 항목 및 후보목록 및 자동평가 요약 및 진단 자료 생성
        const internal: AnalysisView = {
            ...base,
            candidates: [
                { ...base.candidates[0]!, automaticJudgment: privateAutomatic },
                base.candidates[1]!
            ],
            automaticReviewSummary: {
                videoCoverage: "FULL",
                summaryTruncated: false,
                checkedCount: 2,
                completedCount: 1,
                blockedCount: 1
            },
            diagnostics: {
                rawProposalCount: 2,
                invalidOutputCount: 0,
                recognizedEventCount: 0,
                supportedEventTypes: [],
                reasons: []
            }
        };
        // 공개 정책 적용 결과를 출력에 저장
        const output = publicAnalysis(internal);
        // 출력의 결과정책 완료 및 평가완료 개수 1 및 완료 적용범위 개수 0 및 판정 상태 부분 자료의 필드 일치 확인
        expect(output).toMatchObject({
            resultPolicy: "COMPLETED_ONLY",
            evaluatedCount: 1,
            completedScopeCount: 0,
            judgmentStatus: "PARTIAL",
            candidates: [{ automaticJudgment: automatic, judgment: null, signalScore: null }]
        });
        // 출력의 자동평가 요약 항목 없음 확인
        expect(output).not.toHaveProperty("automaticReviewSummary");
        // 응답본문 직렬화 결과의 사실 서명 입력 미포함 확인
        expect(JSON.stringify(output)).not.toContain("factSignatureInput");
        // 응답본문 직렬화 결과의 접촉감지여부 미포함 확인
        expect(JSON.stringify(output)).not.toContain("contactDetected");
        // 6개 항목 목록의 각 사례 순회
        for (const changed of [
            { ...automatic, candidateIndex: 2 },
            { ...automatic, status: "BLOCKED" },
            { ...automatic, evidenceIds: [] },
            { ...automatic, producer: null },
            { ...automatic, result: { ...automatic.result, decision: "INCONCLUSIVE" } },
            { ...automatic, result: { ...automatic.result, restart: null } }
        ]) {
            // 공개 정책 적용 결과를 결과에 저장
            const result = publicAnalysis({
                ...internal,
                candidates: [{ ...base.candidates[0]!, automaticJudgment: changed }]
            } as AnalysisView);
            // 결과의 후보목록 및 평가완료 개수 0 자료의 필드 일치 확인
            expect(result).toMatchObject({ candidates: [], evaluatedCount: 0 });
        }
    });
    it("public competition-scope answer", async () => {
        // 기본자료 시험용 시험자료 결과 준비
        const base = fixture();
        // 후보 시험용 기본자료 후보목록 중 선택 항목 준비
        const candidate = base.candidates[0]!;
        // 단서 시험용 종류 지정 문자열 및 방법 방송 및 시작시각 1000 및 종료시각 1400 자료 준비
        const cue = {
            kind: "GOAL_GRAPHIC",
            method: "broadcast-goal-glyphs-v1",
            startMs: 1000,
            endMs: 1400,
            evidenceTimestampsMs: [1000, 1200, 1400]
        } as const;
        // 원본 시험용 영상 원본 결과 준비
        const source = videoSource(
            "2242f5fc1b0e61e7b6ef9e184aab7ef4ff3dc13bfc9e03f9a16ab0e015b00857"
        )!;
        // 적용범위 시험용 적용범위 판단 결과 준비
        const scope = scopeVerdict(
            {
                broadcastCue: cue,
                startMs: 0,
                endMs: 2000,
                source,
                evidence: candidate.evidence!.map((item) => ({ ...item, startMs: 0, endMs: 2000 }))
            },
            competitionRules("K리그2", "2026")
        )!;
        // 완료 시험 입력으로 기존 항목 및 방송 단서 및 비디오판독범위평가 및 판정 빈 값 자료 생성
        const completed = {
            ...candidate,
            broadcastCue: cue,
            varScopeEvaluation: scope,
            judgment: null
        };
        // 내부 시험 입력으로 기존 항목 및 후보목록 및 진단 자료 생성
        const internal: AnalysisView = {
            ...base,
            candidates: [completed, base.candidates[1]!],
            diagnostics: {
                rawProposalCount: 39,
                invalidOutputCount: 0,
                recognizedEventCount: 2,
                supportedEventTypes: ["GOAL_GRAPHIC"],
                reasons: []
            }
        };
        // 공개 정책 적용 결과를 값에 저장
        const value = publicAnalysis(internal);
        // 미평가 조건을 포함한 기대 결과 일치 확인
        expect(value).toMatchObject({
            resultPolicy: "COMPLETED_ONLY",
            completedScopeCount: 1,
            evaluatedCount: 0,
            judgmentStatus: "NOT_EVALUATED",
            candidates: [{ varScopeEvaluation: scope, judgment: null }]
        });
        // 값 후보목록의 항목 수 1 확인
        expect(value.candidates).toHaveLength(1);
        // 값의 규정 항목 존재 확인
        expect(value).toHaveProperty("rule", null);
        // 내부 후보목록의 항목 수 2 확인
        expect(internal.candidates).toHaveLength(2);
        // 위임 조항이 공개 응답에 그대로 전달됨 확인
        expect(value.candidates[0]?.varScopeEvaluation?.delegations).toEqual(scope.delegations);
        // 위임 조항이 없는 평가도 같은 근거로 공개됨 확인
        expect(
            publicAnalysis({
                ...internal,
                candidates: [{ ...completed, varScopeEvaluation: { ...scope, delegations: [] } }]
            } as AnalysisView)
        ).toMatchObject({ completedScopeCount: 1 });

        // 3개 항목 목록의 각 사례 순회
        for (const legacySource of ["MODEL", "USER", "CURATOR"] as const) {
            // 시험자료 시험용 기본자료 후보목록 조회 결과 판정 준비
            const old = base.candidates.find((item) => item.judgment)!.judgment!;
            // 시험자료 시험 입력으로 기존 항목 및 사실 및 사실 개정번호 식별자 및 판정 자료 생성
            const mixed = {
                ...completed,
                facts: old.facts,
                factRevisionId: old.factRevisionId,
                judgment: { ...old, source: legacySource },
                observation: {
                    model: "legacy-only",
                    category: "UNKNOWN",
                    contact: "UNKNOWN",
                    displacement: "uncertain",
                    camera: "LOW",
                    summary: "과거 관찰",
                    timestamps: [1000]
                }
            };
            // 공개 정책 적용 결과를 공개값에 저장
            const published = publicAnalysis({ ...internal, candidates: [mixed] } as AnalysisView);
            // 공개값 후보목록의 항목 수 1 확인
            expect(published.candidates).toHaveLength(1);
            // 공개값 후보목록 중 선택 항목 판정의 빈 값 확인
            expect(published.candidates[0]?.judgment).toBeNull();
            // 공개값 후보목록 중 선택 항목의 사실 항목 없음 확인
            expect(published.candidates[0]).not.toHaveProperty("facts");
            // 공개값 후보목록 중 선택 항목의 관측 항목 없음 확인
            expect(published.candidates[0]).not.toHaveProperty("observation");
            // 공개값 후보목록 중 선택 항목의 사실 개정번호 식별자 항목 없음 확인
            expect(published.candidates[0]).not.toHaveProperty("factRevisionId");
        }

        // 위임 조항 변조 사례의 평가 결과 생성
        const delegated = (delegations: unknown) => ({
            ...completed,
            varScopeEvaluation: { ...scope, delegations }
        });
        // 인용 변조 사례의 평가 결과 생성
        const cited = (citations: unknown) => ({
            ...completed,
            varScopeEvaluation: { ...scope, citations }
        });
        // 다른 시즌과 기관 및 규정 판본에 속한 조항 변형 목록 생성
        const foreign = (items: typeof scope.citations) => [
            items.map((item) => ({ ...item, edition: "2025" })),
            items.map((item) => ({ ...item, authority: "IFAB" })),
            items.map((item) => ({ ...item, ruleId: "kleague1-2026-var-ifab-fifa-reference" }))
        ];
        // 위임 조항 한 건과 인용 한 건 이상의 기록 확인
        expect(scope.delegations).toHaveLength(1);
        expect(scope.citations.length).toBeGreaterThan(0);
        // 12개 항목 목록의 각 사례 순회
        for (const changed of [
            { ...completed, broadcastCue: null },
            { ...completed, evidence: [] },
            { ...completed, varScopeEvaluation: { ...scope, status: "OBSERVED" } },
            delegated(undefined),
            ...foreign(scope.delegations).map(delegated),
            ...foreign(scope.citations).map(cited),
            {
                ...completed,
                varScopeEvaluation: {
                    ...scope,
                    provenance: { ...scope.provenance, origin: "MODEL" }
                }
            },
            {
                ...completed,
                varScopeEvaluation: {
                    ...scope,
                    provenance: { ...scope.provenance, cueStartMs: 999 }
                }
            }
        ]) {
            // 공개 정책 적용 결과를 결과에 저장
            const result = publicAnalysis({ ...internal, candidates: [changed] } as AnalysisView);
            // 결과의 후보목록 및 완료 적용범위 개수 0 자료의 필드 일치 확인
            expect(result).toMatchObject({ candidates: [], completedScopeCount: 0 });
        }
    });

    it("unfinished automatic result exclusion", async () => {
        // 내부 시험 입력으로 기존 항목 및 진단 및 필터 요약 자료 생성
        const internal: AnalysisView = {
            ...fixture(),
            diagnostics: {
                rawProposalCount: 39,
                invalidOutputCount: 0,
                recognizedEventCount: 2,
                supportedEventTypes: ["CORNER_KICK"],
                reasons: ["UNRECOGNIZED_PROPOSALS"]
            },
            filterSummary: {
                checkedCount: 41,
                excludedCount: 0,
                undeterminedCount: 39,
                observedCount: 2,
                applicableCount: 0
            }
        };
        // 원본 시험용 깊은복사 결과 준비
        const original = structuredClone(internal);
        // 공개 정책 적용 결과를 값에 저장
        const value = publicAnalysis(internal);
        // 미평가 조건을 포함한 기대 결과 일치 확인
        expect(value).toMatchObject({
            resultPolicy: "COMPLETED_ONLY",
            candidates: [],
            evaluatedCount: 0,
            mode: "VISUAL_CHANGE_BASELINE",
            judgmentStatus: "NOT_EVALUATED"
        });
        // 값의 진단 항목 없음 확인
        expect(value).not.toHaveProperty("diagnostics");
        // 값의 필터 요약 항목 없음 확인
        expect(value).not.toHaveProperty("filterSummary");
        // 내부의 원본 기준 구조 일치 확인
        expect(internal).toEqual(original);
    });

    it.each(["MODEL", "USER", "CURATOR"] as const)(
        "non-automatic %s judgment exclusion",
        async (source) => {
            // 시험자료 시험용 시험자료 결과 준비
            const previous = fixture();
            // 후보 시험용 시험자료 반환값 후보목록 조회 결과 준비
            const candidate = previous.candidates.find((item) => item.judgment)!;
            // 내부 시험 입력으로 기존 항목 및 모드 지정 문자열 및 판정 상태 평가완료 및 평가완료 개수 1 자료 생성
            const internal: AnalysisView = {
                ...previous,
                mode: "ADJUDICATED",
                judgmentStatus: "EVALUATED",
                evaluatedCount: 1,
                candidates: [{ ...candidate, judgment: { ...candidate.judgment!, source } }],
                diagnostics: {
                    rawProposalCount: 0,
                    invalidOutputCount: 0,
                    recognizedEventCount: 1,
                    supportedEventTypes: ["CORNER_KICK"],
                    reasons: []
                }
            };
            // 공개 정책 적용 결과를 값에 저장
            const value = publicAnalysis(internal);
            // 미평가 조건을 포함한 기대 결과 일치 확인
            expect(value).toMatchObject({
                resultPolicy: "COMPLETED_ONLY",
                candidates: [],
                evaluatedCount: 0,
                judgmentStatus: "NOT_EVALUATED"
            });
        }
    );

    it("missing analysis null", async () => {
        // 보고서 결과의 빈 값 확인
        expect(
            await report({ clock: { now: () => NOW }, repository: { analysis: async () => null } })(
                {
                    anonymousSessionId: SESSION,
                    analysisId: ANALYSIS
                }
            )
        ).toBeNull();
    });

    it("internal view pipeline reverification", async () => {
        // 원시 변화 후보만 가진 처리 산출 원자료 준비
        const stored = mediaSnapshot({ pipelineVersion: "video-baseline-v1" });
        // 보고서 결과를 값에 저장
        const value = await report({
            clock: { now: () => NOW },
            repository: { analysis: async () => stored }
        })({ anonymousSessionId: SESSION, analysisId: ANALYSIS });
        // 원시 변화 후보를 공개하지 않는 완료 결과 정책 확인
        expect(value).toMatchObject({
            resultPolicy: "COMPLETED_ONLY",
            candidates: [],
            evaluatedCount: 0,
            judgmentStatus: "NOT_EVALUATED"
        });
        // 값의 진단 항목 없음 확인
        expect(value).not.toHaveProperty("diagnostics");
    });

    it("session-owned analysis access", async () => {
        // 소유 분석 조회 실행
        const repository = new ResultDouble();
        // 보고서 결과를 값에 저장
        const value = await report({ clock: { now: () => NOW }, repository })({
            anonymousSessionId: SESSION,
            analysisId: ANALYSIS
        });

        // 값의 화면자료 기준 구조 일치 확인
        expect(value).toEqual(view);
        // 저장소 명령목록의 1개 항목 목록 기준 구조 일치 확인
        expect(repository.commands).toEqual([
            { anonymousSessionId: SESSION, analysisId: ANALYSIS, now: NOW.toISOString() }
        ]);
    });

    it("malformed id early rejection", async () => {
        // 잘못된 식별자 조회 실행
        const repository = new ResultDouble();
        // 입력 오류 내용을 포함한 기대 결과 일치 확인
        await expect(
            report({ clock: { now: () => NOW }, repository })({
                anonymousSessionId: SESSION,
                analysisId: "bad"
            })
        ).resolves.toEqual({ kind: "INVALID_INPUT" });
        // 저장소 명령목록의 항목 수 0 확인
        expect(repository.commands).toHaveLength(0);
    });

    it("separated reviewAssist IFAB guides scenes", () => {
        // 완료 평가와 미완료 후보가 섞인 내부 결과 준비
        const base = fixture();
        const source = videoSource(
            "2242f5fc1b0e61e7b6ef9e184aab7ef4ff3dc13bfc9e03f9a16ab0e015b00857"
        )!;
        const cue = {
            kind: "GOAL_GRAPHIC",
            method: "broadcast-goal-glyphs-v1",
            startMs: 1000,
            endMs: 1400,
            evidenceTimestampsMs: [1000, 1200, 1400]
        } as const;
        const scope = scopeVerdict(
            {
                broadcastCue: cue,
                startMs: 0,
                endMs: 2000,
                source,
                evidence: base.candidates[0]!.evidence!.map((item) => ({
                    ...item,
                    startMs: 0,
                    endMs: 2000
                }))
            },
            competitionRules("K리그2", "2026")
        )!;
        const completed = {
            ...base.candidates[0]!,
            broadcastCue: cue,
            varScopeEvaluation: scope,
            judgment: null
        };
        const unconfirmed = {
            ...base.candidates[1]!,
            signalScore: 0.91,
            sceneEvent: {
                kind: "CORNER_KICK" as const,
                status: "OBSERVED" as const,
                method: "corner-geometry-motion-v1" as const,
                startMs: base.candidates[1]!.startMs,
                endMs: base.candidates[1]!.endMs,
                restartMs: base.candidates[1]!.anchorMs!,
                evidenceTimestampsMs: [base.candidates[1]!.startMs]
            }
        };
        const published = publicAnalysis({
            ...base,
            candidates: [completed, unconfirmed],
            diagnostics: {
                rawProposalCount: 10,
                invalidOutputCount: 0,
                recognizedEventCount: 1,
                supportedEventTypes: ["CORNER_KICK", "GOAL_GRAPHIC"],
                reasons: []
            }
        }, true);
        // 완료 평가 후보 목록과 검토 보조 장면 목록의 분리 확인
        expect(published.candidates).toHaveLength(1);
        expect(published.reviewAssist).toBeDefined();
        expect(published.reviewAssist?.matchedMatchKey).toBe(source.matchKey);
        expect(published.reviewAssist?.ruleGuides.map((item) => item.id)).toEqual([
            "FOUL_JUDGMENT",
            "RESTART_DECISION",
            "VAR_INTERVENTION",
            "CORNER_RESTART"
        ]);
        // 각 규정 가이드가 2025-26과 2026-27 판본 조항을 함께 포함하는지 확인
        for (const guide of published.reviewAssist!.ruleGuides) {
            expect(guide.editions.map((entry) => entry.edition)).toEqual(["2025-26", "2026-27"]);
        }
        // 오표시가 잦은 코너킥 관찰 카드는 사용자 검토 장면에서 제외되고 내부 진단은 변경되지 않음 확인
        expect(published.reviewAssist?.reviewScenes).toEqual([]);
        expect(published.diagnostics).toBeUndefined();
    });

    it("neutral triage kinds without score leakage", () => {
        // 중립 분류 검증용 후보 여섯 건 준비
        const base = fixture(6);
        // 휘슬·근접 경합·분류 코드·코너킥·미관측 사유가 섞인 후보 목록 구성
        const candidates = [
            { ...base.candidates[0]!, signalScore: 0.93, reasons: ["AUDIO_WHISTLE"] },
            {
                ...base.candidates[1]!,
                signalScore: 0.88,
                reasons: ["LOCAL_OBSERVER_EVIDENCE_REQUIRED"]
            },
            { ...base.candidates[2]!, signalScore: 0.82, reasons: ["CLOSE_INTERACTION"] },
            {
                ...base.candidates[3]!,
                signalScore: 0.79,
                reasons: ["motion_spike"],
                category: "FOUL_CANDIDATE"
            },
            {
                ...base.candidates[4]!,
                signalScore: 0.74,
                reasons: ["motion_spike"],
                sceneEvent: {
                    kind: "CORNER_KICK" as const,
                    status: "OBSERVED" as const,
                    method: "corner-geometry-motion-v1" as const,
                    startMs: base.candidates[4]!.startMs,
                    endMs: base.candidates[4]!.endMs,
                    restartMs: base.candidates[4]!.anchorMs!,
                    evidenceTimestampsMs: [base.candidates[4]!.startMs]
                }
            },
            { ...base.candidates[5]!, signalScore: 0.65, reasons: ["WHISTLE_NOT_OBSERVED"] }
        ] as AnalysisView["candidates"];
        // 완료 평가가 없는 내부 분석 결과에 공개 정책 적용
        const published = publicAnalysis({
            ...base,
            candidates,
            diagnostics: {
                rawProposalCount: 5,
                invalidOutputCount: 0,
                recognizedEventCount: 1,
                supportedEventTypes: ["CORNER_KICK"],
                reasons: []
            }
        }, true);
        // 완료 결과 정책과 공개 후보 비어 있음 확인
        expect(published).toMatchObject({
            resultPolicy: "COMPLETED_ONLY",
            candidates: [],
            evaluatedCount: 0,
            judgmentStatus: "NOT_EVALUATED"
        });
        // 검토 보조 장면에서 코너킥 관찰을 제외한 다섯 건의 중립 구분과 제목 확인
        const scenes = published.reviewAssist!.reviewScenes;
        expect(scenes.map((item) => [item.kind, item.title])).toEqual([
            ["WHISTLE_STOP", "휘슬·중단 전후 구간"],
            ["DUEL_CONTACT", "근접 경합 검토 구간"],
            ["DUEL_CONTACT", "근접 경합 검토 구간"],
            ["DUEL_CONTACT", "근접 경합 검토 구간"],
            ["MOTION_REVIEW", "주요 경합·변화 구간"]
        ]);
        expect(published.diagnostics).toBeUndefined();
        // 휘슬과 근접 경합 장면의 중립 요약 및 추천 규정 주제 확인
        expect(scenes[0]?.summary).toBe(
            "휘슬 또는 경기 중단 단서가 포착된 구간입니다. 자동 반칙 판정이 아니므로 영상을 보며 직접 확인하세요"
        );
        expect(scenes[0]?.recommendedTopics).toEqual([
            "FOUL_JUDGMENT",
            "RESTART_DECISION",
            "VAR_INTERVENTION"
        ]);
        expect(scenes[1]?.summary).toBe(
            "선수 간 근접 경합이나 접촉 가능성이 포착된 구간입니다. 자동 반칙 판정이 아니므로 규정 기준으로 직접 확인하세요"
        );
        expect(scenes[1]?.recommendedTopics).toEqual([
            "FOUL_JUDGMENT",
            "RESTART_DECISION",
            "VAR_INTERVENTION"
        ]);
        // 검토 보조 장면과 전체 공개 응답의 내부 점수·사유 미노출 확인
        for (const item of scenes) {
            expect(item).not.toHaveProperty("signalScore");
            expect(item).not.toHaveProperty("reasons");
            expect(item).not.toHaveProperty("judgment");
            expect(item).not.toHaveProperty("facts");
            expect(item).not.toHaveProperty("category");
        }
        const serialized = JSON.stringify(published);
        expect(serialized).not.toContain("LOCAL_OBSERVER_EVIDENCE_REQUIRED");
        expect(serialized).not.toContain("AUDIO_WHISTLE");
        expect(serialized).not.toContain("0.93");
    });

    it("priority triage chronological ordering cap", () => {
        // 상한 초과 후보 열다섯 건 준비
        const base = fixture(15);
        // 후반 시각에 경합·휘슬·코너 관찰 후보를 배치한 목록 구성
        const candidates = base.candidates.map((item, index) => {
            if (index === 12) {
                return { ...item, reasons: ["LOCAL_OBSERVER_EVIDENCE_REQUIRED"] };
            }
            if (index === 13) {
                return { ...item, reasons: ["WHISTLE_CUE"] };
            }
            if (index === 14) {
                return {
                    ...item,
                    sceneEvent: {
                        kind: "CORNER_KICK" as const,
                        status: "OBSERVED" as const,
                        method: "corner-geometry-motion-v1" as const,
                        startMs: item.startMs,
                        endMs: item.endMs,
                        restartMs: item.anchorMs!,
                        evidenceTimestampsMs: [item.startMs]
                    }
                };
            }
            return { ...item, reasons: ["motion_spike"] };
        });
        // 공개 정책 적용 결과 생성
        const published = publicAnalysis({
            ...base,
            candidates,
            diagnostics: {
                rawProposalCount: 14,
                invalidOutputCount: 0,
                recognizedEventCount: 1,
                supportedEventTypes: ["CORNER_KICK"],
                reasons: []
            }
        }, true);
        // 완료 후보 비어 있음과 검토 장면 최대 개수 유지 확인
        expect(published.candidates).toEqual([]);
        const scenes = published.reviewAssist!.reviewScenes;
        expect(scenes).toHaveLength(12);
        // 후반의 경합·휘슬 구간이 일반 변화 구간보다 우선 선별되고 코너킥 관찰은 제외됨 확인
        expect(scenes.map((item) => item.startMs)).toEqual([
            0, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 12000, 13000
        ]);
        expect(scenes.slice(10).map((item) => item.kind)).toEqual([
            "DUEL_CONTACT",
            "WHISTLE_STOP"
        ]);
    });

    it("public incident evaluations strip diagnostics and reject malformed entries", () => {
        // 네 가지 반칙 유형의 완료 사건 평가와 비공개 진단 필드 오염 표본 준비
        const rules = ruleSet("ifab-2026-27")!;
        const base = fixture(4);
        const specs = [
            {
                evaluatorVersion: "holding-criteria-v2" as const,
                scope: "HOLDING_ONLY" as const,
                value: "HOLDING_OFFENCE" as const,
                citations: rules.citations("LAW_12_HOLDING_OFFENCE")
            },
            {
                evaluatorVersion: "pushing-criteria-v1" as const,
                scope: "PUSHING_ONLY" as const,
                value: "NO_PUSHING_OFFENCE" as const,
                citations: rules.citations("LAW_12_DIRECT_FREE_KICK")
            },
            {
                evaluatorVersion: "tackle-criteria-v1" as const,
                scope: "TACKLE_ONLY" as const,
                value: "TACKLE_OFFENCE" as const,
                citations: rules.citations("LAW_12_DANGEROUS_PLAY")
            },
            {
                evaluatorVersion: "handball-criteria-v1" as const,
                scope: "HANDBALL_ONLY" as const,
                value: "HANDBALL_OFFENCE" as const,
                citations: rules.citations("LAW_12_HANDBALL")
            }
        ];
        const taintedCandidates = base.candidates.map((item, idx) => {
            const spec = specs[idx]!;
            const tainted = {
                schemaVersion: "incident-evaluation-v1",
                evaluatorVersion: spec.evaluatorVersion,
                scope: spec.scope,
                incidentId: `inc-${idx + 1}`,
                actionId: `act-${idx + 1}`,
                ruleVersionId: "ifab-2026-27",
                sourceSha256: "a".repeat(64),
                recordSha256: "b".repeat(64),
                factDiagnostics: [{ factId: "secret-fact", state: "UNKNOWN", reasons: ["HIDDEN"] }],
                rawScore: 0.99,
                hypothesis: "UNVERIFIED_HYPOTHESIS",
                conclusions: [
                    {
                        question: "offence",
                        value: spec.value,
                        evidenceIds: [`ev-${idx + 1}`],
                        citations: spec.citations,
                        status: "COMPLETED",
                        factIds: ["internal-fact-id"],
                        privateScore: 0.87
                    }
                ],
                notAssessed: [
                    "risk",
                    "restart",
                    "disciplinary",
                    "originalDecisionComparison",
                    "varIntervention"
                ]
            } as unknown as PublicIncidentEvaluation;
            return {
                ...item,
                incidentEvaluations: [tainted]
            };
        });
        const published = publicAnalysis({
            ...base,
            resultPolicy: "COMPLETED_ONLY",
            candidates: taintedCandidates,
            diagnostics: {
                rawProposalCount: 4,
                invalidOutputCount: 0,
                recognizedEventCount: 0,
                supportedEventTypes: [],
                reasons: []
            }
        });
        // 네 후보의 완료 사건 평가 공개와 비공개 진단 제거 확인
        expect(published).toMatchObject({
            resultPolicy: "COMPLETED_ONLY",
            mode: "ADJUDICATED",
            judgmentStatus: "PARTIAL",
            evaluatedCount: 4,
            completedScopeCount: 0
        });
        expect(published.candidates).toHaveLength(4);
        const serialized = JSON.stringify(published);
        expect(serialized).not.toContain("factDiagnostics");
        expect(serialized).not.toContain("secret-fact");
        expect(serialized).not.toContain("rawScore");
        expect(serialized).not.toContain("UNVERIFIED_HYPOTHESIS");
        expect(serialized).not.toContain("internal-fact-id");
        expect(serialized).not.toContain("privateScore");
        expect(serialized).not.toContain("sourceSha256");
        expect(serialized).not.toContain("recordSha256");
        for (const item of published.candidates) {
            const evaluation = item.incidentEvaluations![0]!;
            expect(Object.keys(evaluation).sort()).toEqual([
                "actionId",
                "conclusions",
                "evaluatorVersion",
                "incidentId",
                "notAssessed",
                "ruleVersionId",
                "schemaVersion",
                "scope"
            ]);
            expect(Object.keys(evaluation.conclusions[0]!).sort()).toEqual([
                "citations",
                "evidenceIds",
                "question",
                "value"
            ]);
        }

        // 제외 후보와 비어 있거나 형식이 잘못된 사건 평가의 엄격한 차단 확인
        const valid = published.candidates[0]!.incidentEvaluations![0]!;
        const sample = base.candidates[0]!;
        expect(
            completedIncidents({
                ...sample,
                filter: {
                    filterVersion: "pipeline-rules-v3",
                    status: "EXCLUDED",
                    reasonCodes: ["INVALID_INTERVAL"],
                    missingFields: [],
                    ruleReferences: [],
                    evidenceIds: []
                },
                incidentEvaluations: [valid]
            })
        ).toEqual([]);
        const invalidEntries: readonly unknown[] = [
            { ...valid, schemaVersion: "incident-evaluation-v0" },
            { ...valid, evaluatorVersion: "unknown-v1" },
            { ...valid, scope: "OFFSIDE_ONLY" },
            { ...valid, conclusions: [] },
            { ...valid, conclusions: [{ ...valid.conclusions[0]!, question: "unknown" }] },
            { ...valid, conclusions: [{ ...valid.conclusions[0]!, value: null }] },
            { ...valid, conclusions: [{ ...valid.conclusions[0]!, evidenceIds: [] }] },
            { ...valid, conclusions: [{ ...valid.conclusions[0]!, citations: [] }] }
        ];
        for (const bad of invalidEntries) {
            const rejected = publicAnalysis({
                ...base,
                resultPolicy: "COMPLETED_ONLY",
                candidates: [
                    {
                        ...sample,
                        incidentEvaluations: [bad as PublicIncidentEvaluation]
                    }
                ]
            });
            expect(rejected).toMatchObject({
                candidates: [],
                evaluatedCount: 0,
                judgmentStatus: "NOT_EVALUATED"
            });
        }
    });

    it("four foul episode reasons map to dedicated review scene kinds without leakage", () => {
        // 잡기 밀기 태클 핸드볼 에피소드 감지 사유와 기존 중립 분류 후보 준비
        const base = fixture(6);
        const candidates = [
            {
                ...base.candidates[0]!,
                signalScore: 0.94,
                reasons: ["HOLDING_EPISODE_DETECTED"]
            },
            {
                ...base.candidates[1]!,
                signalScore: 0.91,
                reasons: ["motion_spike"],
                filter: {
                    filterVersion: "pipeline-rules-v3",
                    status: "UNDETERMINED",
                    reasonCodes: ["CONTACT_UNOBSERVED"],
                    reasons: ["PUSHING_EPISODE_DETECTED"],
                    missingFields: ["contact"],
                    ruleReferences: [],
                    evidenceIds: []
                }
            },
            {
                ...base.candidates[2]!,
                signalScore: 0.89,
                reasons: ["motion_spike"],
                category: "TACKLE_EPISODE_DETECTED"
            },
            {
                ...base.candidates[3]!,
                signalScore: 0.87,
                reasons: ["HANDBALL_EPISODE_DETECTED", "CLOSE_INTERACTION"]
            },
            {
                ...base.candidates[4]!,
                signalScore: 0.72,
                reasons: ["WHISTLE_CUE"]
            },
            {
                ...base.candidates[5]!,
                signalScore: 0.61,
                reasons: ["motion_spike"]
            }
        ] as unknown as AnalysisView["candidates"];
        const published = publicAnalysis({
            ...base,
            resultPolicy: "COMPLETED_ONLY",
            candidates,
            diagnostics: {
                rawProposalCount: 6,
                invalidOutputCount: 0,
                recognizedEventCount: 0,
                supportedEventTypes: [],
                reasons: []
            }
        }, true);
        // 완료 후보와 검토 보조 장면의 분리와 네 가지 반칙 유형 검토 구분 확인
        expect(published.candidates).toEqual([]);
        const scenes = published.reviewAssist!.reviewScenes;
        expect(scenes.map((item) => [item.kind, item.title])).toEqual([
            ["HOLDING_REVIEW", "잡기 경합 검토 후보"],
            ["PUSHING_REVIEW", "밀기 경합 검토 후보"],
            ["TACKLE_REVIEW", "태클 경합 검토 후보"],
            ["HANDBALL_REVIEW", "핸드볼 검토 후보"],
            ["WHISTLE_STOP", "휘슬·중단 전후 구간"],
            ["MOTION_REVIEW", "주요 경합·변화 구간"]
        ]);
        // 원시 에피소드 사유 코드와 내부 점수의 공개 응답 미노출 확인
        const serialized = JSON.stringify(published);
        expect(serialized).not.toContain("HOLDING_EPISODE_DETECTED");
        expect(serialized).not.toContain("PUSHING_EPISODE_DETECTED");
        expect(serialized).not.toContain("TACKLE_EPISODE_DETECTED");
        expect(serialized).not.toContain("HANDBALL_EPISODE_DETECTED");
        expect(serialized).not.toContain("0.94");
    });

    it("reviewPool preserves non-goal duel and episode candidates without leaking pool", () => {
        // 득점 후보와 미인식 경합·잡기 후보가 섞인 자동 파이프라인 스냅숏 구성
        const raw = {
            ...mediaSnapshot({
                status: "COMPLETED",
                pipelineVersion: "video-local-observers-av-v1",
            candidates: [
                {
                    id: "cand-goal",
                    index: 1,
                    category: "OTHER",
                    startMs: 10000,
                    endMs: 25000,
                    anchorMs: 18000,
                    signalScore: 0.9,
                    cameraSufficiency: "HIGH",
                    reasons: ["broadcast_goal_graphic"],
                    observation: null,
                    tracking: null,
                    sceneEvent: null,
                    broadcastCue: {
                        kind: "GOAL_GRAPHIC",
                        method: "broadcast-goal-glyphs-v1",
                        startMs: 12000,
                        endMs: 22000,
                        evidenceTimestampsMs: [12000, 15000, 22000]
                    },
                    shots: [],
                    factRevisionId: null,
                    factSource: null,
                    facts: null,
                    foulDecision: null,
                    severity: null,
                    restartType: null,
                    disciplinaryAction: null,
                    decisionMatch: null,
                    confidenceLevel: null,
                    inconclusiveReason: null,
                    varReviewable: null,
                    varCategory: null,
                    varWithinTimeWindow: null,
                    varThresholdMet: null,
                    varIntervention: null,
                    varNoInterventionReason: null,
                    varNotReviewableReason: null,
                    varWindowClosedReason: null,
                    varWindowException: null,
                    varReviewProcedure: null,
                    varExplanation: null,
                    citations: null
                },
                {
                    id: "cand-holding",
                    index: 2,
                    category: "OTHER",
                    startMs: 40000,
                    endMs: 48000,
                    anchorMs: 44000,
                    signalScore: 0.81,
                    cameraSufficiency: "MEDIUM",
                    reasons: ["LOCAL_OBSERVER_EVIDENCE_REQUIRED"],
                    episodeReasons: ["HOLDING_EPISODE_DETECTED"],
                    observation: null,
                    tracking: null,
                    sceneEvent: null,
                    broadcastCue: null,
                    shots: [],
                    factRevisionId: null,
                    factSource: null,
                    facts: null,
                    foulDecision: null,
                    severity: null,
                    restartType: null,
                    disciplinaryAction: null,
                    decisionMatch: null,
                    confidenceLevel: null,
                    inconclusiveReason: null,
                    varReviewable: null,
                    varCategory: null,
                    varWithinTimeWindow: null,
                    varThresholdMet: null,
                    varIntervention: null,
                    varNoInterventionReason: null,
                    varNotReviewableReason: null,
                    varWindowClosedReason: null,
                    varWindowException: null,
                    varReviewProcedure: null,
                    varExplanation: null,
                    citations: null
                },
                {
                    id: "cand-duel",
                    index: 3,
                    category: "OTHER",
                    startMs: 60000,
                    endMs: 66000,
                    anchorMs: 63000,
                    signalScore: 0.77,
                    cameraSufficiency: "MEDIUM",
                    reasons: ["LOCAL_OBSERVER_EVIDENCE_REQUIRED"],
                    observation: null,
                    tracking: null,
                    sceneEvent: null,
                    broadcastCue: null,
                    shots: [],
                    factRevisionId: null,
                    factSource: null,
                    facts: null,
                    foulDecision: null,
                    severity: null,
                    restartType: null,
                    disciplinaryAction: null,
                    decisionMatch: null,
                    confidenceLevel: null,
                    inconclusiveReason: null,
                    varReviewable: null,
                    varCategory: null,
                    varWithinTimeWindow: null,
                    varThresholdMet: null,
                    varIntervention: null,
                    varNoInterventionReason: null,
                    varNotReviewableReason: null,
                    varWindowClosedReason: null,
                    varWindowException: null,
                    varReviewProcedure: null,
                    varExplanation: null,
                    citations: null
                }
            ],
            evidence: [
                {
                    evidenceId: "ev-goal-clip",
                    candidateIndex: 1,
                    kind: "CLIP",
                    objectKey: "evidence/goal.mp4",
                    contentSha256: "a".repeat(64),
                    startMs: 10000,
                    endMs: 25000
                },
                {
                    evidenceId: "ev-hold-clip",
                    candidateIndex: 2,
                    kind: "CLIP",
                    objectKey: "evidence/hold.mp4",
                    contentSha256: "b".repeat(64),
                    startMs: 40000,
                    endMs: 48000
                },
                {
                    evidenceId: "ev-duel-clip",
                    candidateIndex: 3,
                    kind: "CLIP",
                    objectKey: "evidence/duel.mp4",
                    contentSha256: "c".repeat(64),
                    startMs: 60000,
                    endMs: 66000
                }
            ]
        }),
            sourceSha256: "2242f5fc1b0e61e7b6ef9e184aab7ef4ff3dc13bfc9e03f9a16ab0e015b00857"
        };
        // 내부 화면 모델 구성 뒤 공개 경계 적용
        const internal = mediaView(raw).analysis!;
        const published = publicAnalysis(internal, true);
        // 내부 reviewPool이 공개 응답에 남지 않고 미확정 검토 후보가 보존되는지 확인
        expect(published).not.toHaveProperty("reviewPool");
        expect(published.candidates.map((item) => item.id)).toEqual(["cand-goal"]);
        expect(
            published.reviewAssist!.reviewScenes.map((item) => [item.id, item.kind])
        ).toEqual([
            ["cand-holding", "HOLDING_REVIEW"],
            ["cand-duel", "DUEL_CONTACT"]
        ]);
    });

    it("propagates episode focusMs and whistleMs onto review scenes without leaking onto public candidates", () => {
        // 에피소드 핵심 시각과 휘슬 시각이 있는 비득점 후보 스냅숏 구성
        const raw = {
            ...mediaSnapshot({
                status: "COMPLETED",
                pipelineVersion: "video-local-observers-av-v1",
                candidates: [
                    {
                        id: "cand-hold-whistle",
                        index: 1,
                        category: "OTHER",
                        startMs: 344000,
                        endMs: 350000,
                        anchorMs: 347000,
                        signalScore: 0.85,
                        cameraSufficiency: "HIGH",
                        reasons: ["LOCAL_OBSERVER_EVIDENCE_REQUIRED"],
                        episodeReasons: ["HOLDING_EPISODE_DETECTED"],
                        episodeFocusMs: 345200,
                        whistleMs: 348700,
                        observation: null,
                        tracking: null,
                        sceneEvent: null,
                        broadcastCue: null,
                        shots: null,
                        factRevisionId: null,
                        factSource: null,
                        facts: null,
                        foulDecision: null,
                        severity: null,
                        restartType: null,
                        disciplinaryAction: null,
                        decisionMatch: null,
                        confidenceLevel: null,
                        inconclusiveReason: null,
                        varReviewable: null,
                        varCategory: null,
                        varWithinTimeWindow: null,
                        varThresholdMet: null,
                        varIntervention: null,
                        varNoInterventionReason: null,
                        varNotReviewableReason: null,
                        varWindowClosedReason: null,
                        varWindowException: null,
                        varReviewProcedure: null,
                        varExplanation: null,
                        citations: null
                    },
                    {
                        id: "cand-whistle-only",
                        index: 2,
                        category: "OTHER",
                        startMs: 620000,
                        endMs: 629000,
                        anchorMs: 624000,
                        signalScore: 0.4,
                        cameraSufficiency: "MEDIUM",
                        reasons: ["motion_spike"],
                        whistleMs: 627000,
                        observation: null,
                        tracking: null,
                        sceneEvent: null,
                        broadcastCue: null,
                        shots: null,
                        factRevisionId: null,
                        factSource: null,
                        facts: null,
                        foulDecision: null,
                        severity: null,
                        restartType: null,
                        disciplinaryAction: null,
                        decisionMatch: null,
                        confidenceLevel: null,
                        inconclusiveReason: null,
                        varReviewable: null,
                        varCategory: null,
                        varWithinTimeWindow: null,
                        varThresholdMet: null,
                        varIntervention: null,
                        varNoInterventionReason: null,
                        varNotReviewableReason: null,
                        varWindowClosedReason: null,
                        varWindowException: null,
                        varReviewProcedure: null,
                        varExplanation: null,
                        citations: null
                    }
                ],
                evidence: [
                    {
                        evidenceId: "ev-hw-clip",
                        candidateIndex: 1,
                        kind: "CLIP",
                        objectKey: "evidence/hw.mp4",
                        contentSha256: "a".repeat(64),
                        startMs: 344000,
                        endMs: 350000
                    },
                    {
                        evidenceId: "ev-wo-clip",
                        candidateIndex: 2,
                        kind: "CLIP",
                        objectKey: "evidence/wo.mp4",
                        contentSha256: "b".repeat(64),
                        startMs: 620000,
                        endMs: 629000
                    }
                ]
            }),
            sourceSha256: "2242f5fc1b0e61e7b6ef9e184aab7ef4ff3dc13bfc9e03f9a16ab0e015b00857"
        };
        const published = publicAnalysis(mediaView(raw).analysis!, true);
        expect(published.candidates).toEqual([]);
        expect(published.reviewAssist?.reviewScenes).toMatchObject([
            {
                id: "cand-hold-whistle",
                kind: "HOLDING_REVIEW",
                focusMs: 345200,
                whistleMs: 348700
            },
            {
                id: "cand-whistle-only",
                kind: "WHISTLE_STOP",
                focusMs: 625500,
                whistleMs: 627000
            }
        ]);
    });

    it("scene cues separate per-clip metrics and goal cues without leaking raw fields", () => {
        // 득점 후보와 서로 다른 관측 수치를 가진 잡기 후보 두 건의 스냅숏 준비
        const goalCue = {
            kind: "GOAL_GRAPHIC" as const,
            method: "broadcast-goal-glyphs-v1" as const,
            startMs: 382000,
            endMs: 386000,
            evidenceTimestampsMs: [382000, 384000]
        };
        const raw = {
            ...mediaSnapshot({
                status: "COMPLETED",
                pipelineVersion: "video-local-observers-av-v1",
                candidates: [
                    {
                        id: "cand-goal-2",
                        index: 1,
                        category: "GOAL_INCIDENT",
                        startMs: 363000,
                        endMs: 395000,
                        anchorMs: 382000,
                        signalScore: 0.9,
                        cameraSufficiency: "HIGH",
                        reasons: ["HOLDING_EPISODE_DETECTED", "GOAL_GRAPHIC"],
                        whistleCount: 0,
                        sceneMetric: {
                            obsCount: 70,
                            hypCount: 20,
                            minMs: 377200,
                            maxMs: 381700,
                            minGap: 0,
                            minWrist: 11.3,
                            minElbow: 20.6,
                            maxTilt: null,
                            maxSpeed: 256.9,
                            minBallDist: null,
                            maxBallDeflect: null
                        },
                        observation: null,
                        tracking: null,
                        sceneEvent: null,
                        broadcastCue: goalCue,
                        shots: null,
                        factRevisionId: null,
                        factSource: null,
                        facts: null,
                        foulDecision: null,
                        severity: null,
                        restartType: null,
                        disciplinaryAction: null,
                        decisionMatch: null,
                        confidenceLevel: null,
                        inconclusiveReason: null,
                        varReviewable: null,
                        varCategory: null,
                        varWithinTimeWindow: null,
                        varThresholdMet: null,
                        varIntervention: null,
                        varNoInterventionReason: null,
                        varNotReviewableReason: null,
                        varWindowClosedReason: null,
                        varWindowException: null,
                        varReviewProcedure: null,
                        varExplanation: null,
                        citations: null
                    },
                    {
                        id: "cand-hold-whistle",
                        index: 2,
                        category: "FOUL_CANDIDATE",
                        startMs: 344000,
                        endMs: 353000,
                        anchorMs: 348000,
                        signalScore: 0.88,
                        cameraSufficiency: "HIGH",
                        reasons: ["HOLDING_EPISODE_DETECTED"],
                        episodeFocusMs: 345800,
                        whistleMs: 348700,
                        whistleCount: 2,
                        sceneMetric: {
                            obsCount: 34,
                            hypCount: 28,
                            minMs: 345800,
                            maxMs: 350700,
                            minGap: 0,
                            minWrist: 12.7,
                            minElbow: 48.5,
                            maxTilt: null,
                            maxSpeed: 171.5,
                            minBallDist: null,
                            maxBallDeflect: null
                        },
                        observation: null,
                        tracking: null,
                        sceneEvent: null,
                        broadcastCue: null,
                        shots: null,
                        factRevisionId: null,
                        factSource: null,
                        facts: null,
                        foulDecision: null,
                        severity: null,
                        restartType: null,
                        disciplinaryAction: null,
                        decisionMatch: null,
                        confidenceLevel: null,
                        inconclusiveReason: null,
                        varReviewable: null,
                        varCategory: null,
                        varWithinTimeWindow: null,
                        varThresholdMet: null,
                        varIntervention: null,
                        varNoInterventionReason: null,
                        varNotReviewableReason: null,
                        varWindowClosedReason: null,
                        varWindowException: null,
                        varReviewProcedure: null,
                        varExplanation: null,
                        citations: null
                    },
                    {
                        id: "cand-hold-goal",
                        index: 3,
                        category: "FOUL_CANDIDATE",
                        startMs: 376000,
                        endMs: 384000,
                        anchorMs: 379000,
                        signalScore: 0.84,
                        cameraSufficiency: "HIGH",
                        reasons: ["HOLDING_EPISODE_DETECTED"],
                        episodeFocusMs: 377200,
                        whistleMs: null,
                        whistleCount: 0,
                        sceneMetric: {
                            obsCount: 70,
                            hypCount: 20,
                            minMs: 377200,
                            maxMs: 381700,
                            minGap: 0,
                            minWrist: 11.3,
                            minElbow: 20.6,
                            maxTilt: null,
                            maxSpeed: 256.9,
                            minBallDist: null,
                            maxBallDeflect: null
                        },
                        observation: null,
                        tracking: null,
                        sceneEvent: null,
                        broadcastCue: null,
                        shots: null,
                        factRevisionId: null,
                        factSource: null,
                        facts: null,
                        foulDecision: null,
                        severity: null,
                        restartType: null,
                        disciplinaryAction: null,
                        decisionMatch: null,
                        confidenceLevel: null,
                        inconclusiveReason: null,
                        varReviewable: null,
                        varCategory: null,
                        varWithinTimeWindow: null,
                        varThresholdMet: null,
                        varIntervention: null,
                        varNoInterventionReason: null,
                        varNotReviewableReason: null,
                        varWindowClosedReason: null,
                        varWindowException: null,
                        varReviewProcedure: null,
                        varExplanation: null,
                        citations: null
                    }
                ],
                evidence: [
                    {
                        evidenceId: "ev-g2",
                        candidateIndex: 1,
                        kind: "CLIP",
                        objectKey: "evidence/g2.mp4",
                        contentSha256: "a".repeat(64),
                        startMs: 363000,
                        endMs: 395000
                    },
                    {
                        evidenceId: "ev-h1",
                        candidateIndex: 2,
                        kind: "CLIP",
                        objectKey: "evidence/h1.mp4",
                        contentSha256: "b".repeat(64),
                        startMs: 344000,
                        endMs: 353000
                    },
                    {
                        evidenceId: "ev-h2",
                        candidateIndex: 3,
                        kind: "CLIP",
                        objectKey: "evidence/h2.mp4",
                        contentSha256: "c".repeat(64),
                        startMs: 376000,
                        endMs: 384000
                    }
                ]
            }),
            sourceSha256: "2242f5fc1b0e61e7b6ef9e184aab7ef4ff3dc13bfc9e03f9a16ab0e015b00857"
        };
        const published = publicAnalysis(mediaView(raw).analysis!, true);

        // 완료된 득점 후보에는 내부 측정 원자료가 노출되지 않음 확인
        expect(published.candidates).toHaveLength(1);
        expect(published.candidates[0]).not.toHaveProperty("sceneMetric");
        expect(published.candidates[0]).not.toHaveProperty("whistleCount");
        expect(published.candidates[0]).not.toHaveProperty("whistleMs");
        expect(published.candidates[0]).not.toHaveProperty("episodeFocusMs");

        // 득점 장면별 중립 단서가 goalCues에 연결됨 확인
        expect(published.reviewAssist?.goalCues?.["cand-goal-2"]).toMatchObject({
            durationMs: 4500,
            frameCount: 70,
            actionFrames: 20,
            actions: ["HOLDING"],
            bodyOverlap: true,
            handClose: true,
            armBent: true,
            fastMotion: true
        });

        // 같은 잡기 후보 두 건이 서로 다른 중립 단서를 갖고 확인 사실 속성은 없음을 확인
        const scenes = published.reviewAssist!.reviewScenes;
        expect(scenes).toHaveLength(2);
        expect(scenes[0]?.cues).toMatchObject({
            durationMs: 4900,
            actionFrames: 28,
            whistleCount: 2,
            whistleMs: 348700,
            fastMotion: false
        });
        expect(scenes[0]?.cues?.nearGoal).toBeUndefined();
        expect(scenes[1]?.cues).toMatchObject({
            durationMs: 4500,
            actionFrames: 20,
            fastMotion: true,
            nearGoal: true
        });
        for (const item of scenes) {
            expect(item).not.toHaveProperty("facts");
            expect(item).not.toHaveProperty("sceneMetric");
            expect(item).not.toHaveProperty("signalScore");
        }
        const serialized = JSON.stringify(published);
        expect(serialized).not.toContain("HOLDING_EPISODE_DETECTED");
        expect(serialized).not.toContain("0.88");
        expect(serialized).not.toContain("0.84");
    });

    it("filters v3 low-speed and non-contact stored foul false positives cleanly", () => {
        // 저장된 판본 3 오탐 네 건과 정상 활동 잡기 한 건의 정제 확인
        const base = fixture(5);
        const candidates = [
            {
                ...base.candidates[0]!,
                reasons: ["LOCAL_OBSERVER_EVIDENCE_REQUIRED", "HOLDING_EPISODE_DETECTED"],
                episodeFocusMs: base.candidates[0]!.startMs + 500,
                sceneMetric: {
                    obsCount: 27,
                    hypCount: 8,
                    minMs: base.candidates[0]!.startMs + 500,
                    maxMs: base.candidates[0]!.startMs + 2400,
                    minGap: 0,
                    minWrist: 17,
                    minElbow: 10,
                    maxTilt: 29,
                    maxSpeed: 158,
                    minBallDist: 200,
                    maxBallDeflect: null,
                    avgHeight: 117,
                    maxCompSpeed: 155,
                    minWristRatio: 0.145,
                    hypCloseFrames: 0,
                    hypSpeedRatio: 0.42,
                    hypDurationMs: 800
                }
            },
            {
                ...base.candidates[1]!,
                endMs: base.candidates[1]!.startMs + 8000,
                reasons: [
                    "LOCAL_OBSERVER_EVIDENCE_REQUIRED",
                    "HOLDING_EPISODE_DETECTED",
                    "AUDIO_WHISTLE"
                ],
                episodeFocusMs: base.candidates[1]!.startMs + 500,
                whistleMs: base.candidates[1]!.startMs + 4000,
                whistleCount: 2,
                sceneMetric: {
                    obsCount: 34,
                    hypCount: 28,
                    minMs: base.candidates[1]!.startMs + 500,
                    maxMs: base.candidates[1]!.startMs + 5000,
                    minGap: 0,
                    minWrist: 14,
                    minElbow: 48,
                    maxTilt: 16,
                    maxSpeed: 171,
                    minBallDist: 200,
                    maxBallDeflect: 164,
                    avgHeight: 129,
                    maxCompSpeed: 161,
                    minWristRatio: 0.107,
                    hypCloseFrames: 4,
                    hypSpeedRatio: 0.28,
                    hypDurationMs: 4500
                }
            },
            {
                ...base.candidates[2]!,
                reasons: ["LOCAL_OBSERVER_EVIDENCE_REQUIRED"],
                sceneMetric: {
                    obsCount: 10,
                    hypCount: 0,
                    minMs: base.candidates[2]!.startMs + 200,
                    maxMs: base.candidates[2]!.startMs + 1800,
                    minGap: 0,
                    minWrist: 10,
                    minElbow: 90,
                    maxTilt: 12,
                    maxSpeed: 152,
                    minBallDist: null,
                    maxBallDeflect: null,
                    avgHeight: 132,
                    maxCompSpeed: 120,
                    minWristRatio: 0.08,
                    hypCloseFrames: 0,
                    hypSpeedRatio: null,
                    hypDurationMs: null
                }
            },
            {
                ...base.candidates[3]!,
                reasons: ["LOCAL_OBSERVER_EVIDENCE_REQUIRED", "HOLDING_EPISODE_DETECTED"],
                episodeFocusMs: base.candidates[3]!.startMs + 400,
                sceneMetric: {
                    obsCount: 15,
                    hypCount: 10,
                    minMs: base.candidates[3]!.startMs + 400,
                    maxMs: base.candidates[3]!.startMs + 1500,
                    minGap: 0,
                    minWrist: 12,
                    minElbow: 40,
                    maxTilt: 24,
                    maxSpeed: 280,
                    minBallDist: 60,
                    maxBallDeflect: 35,
                    avgHeight: 130,
                    maxCompSpeed: 260,
                    minWristRatio: 0.09,
                    hypCloseFrames: 5,
                    hypSpeedRatio: 1.4,
                    hypDurationMs: 900,
                    holdImpededFrames: 10
                }
            }
        ];
        const published = publicAnalysis({
            ...base,
            candidates,
            diagnostics: {
                rawProposalCount: 4,
                invalidOutputCount: 0,
                recognizedEventCount: 0,
                supportedEventTypes: ["CORNER_KICK"],
                reasons: []
            }
        }, true);
        const scenes = published.reviewAssist!.reviewScenes;
        // 정지 벽과 무관 근접은 화면 변화로 강등되고 휘슬 걷기는 휘슬 중단으로 정상 잡기는 유지 확인
        expect(scenes.map((item) => item.kind)).toEqual([
            "MOTION_REVIEW",
            "WHISTLE_STOP",
            "MOTION_REVIEW",
            "HOLDING_REVIEW"
        ]);
        // 휘슬 중단 장면에서 거절된 잡기 가설과 원거리 공 꺾임 제거 확인
        expect(scenes[1]?.cues?.actions).toBeUndefined();
        expect(scenes[1]?.cues?.ballDeflectDeg).toBeUndefined();
        expect(scenes[1]?.focusMs).toBe(base.candidates[1]!.startMs + 2500);
        // 활동 속도와 밀착이 충분한 잡기 후보 유지 확인
        expect(scenes[3]?.cues?.actions).toEqual(["HOLDING"]);
        expect(scenes[3]?.cues?.ballDeflectDeg).toBe(35);
    });

    it("preserves pitch hotspot fall and ball duel candidates honestly while demoting plain v3 noise", () => {
        // 그라운드 히트맵 낙상 후보와 공 경합 후보와 일반 v3 근접 잡음 후보 준비
        const base = fixture(3);
        const candidates = [
            {
                ...base.candidates[0]!,
                reasons: ["PITCH_HOTSPOT", "PITCH_HOTSPOT_FALL", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"],
                sceneMetric: {
                    obsCount: 6,
                    hypCount: 0,
                    minMs: base.candidates[0]!.startMs + 200,
                    maxMs: base.candidates[0]!.startMs + 1400,
                    minGap: 0,
                    minWrist: 20,
                    minElbow: 85,
                    maxTilt: 32,
                    maxSpeed: 190,
                    minBallDist: 55,
                    maxBallDeflect: null,
                    avgHeight: 120,
                    maxCompSpeed: 170,
                    minWristRatio: 0.17,
                    hypCloseFrames: 0,
                    hypSpeedRatio: null,
                    hypDurationMs: null
                }
            },
            {
                ...base.candidates[1]!,
                reasons: [
                    "PITCH_HOTSPOT",
                    "PITCH_HOTSPOT_BALL_DUEL",
                    "LOCAL_OBSERVER_EVIDENCE_REQUIRED"
                ],
                sceneMetric: {
                    obsCount: 5,
                    hypCount: 0,
                    minMs: base.candidates[1]!.startMs + 100,
                    maxMs: base.candidates[1]!.startMs + 1000,
                    minGap: 1,
                    minWrist: 22,
                    minElbow: 90,
                    maxTilt: 16,
                    maxSpeed: 180,
                    minBallDist: 42,
                    maxBallDeflect: null,
                    avgHeight: 125,
                    maxCompSpeed: 160,
                    minWristRatio: 0.18,
                    hypCloseFrames: 0,
                    hypSpeedRatio: null,
                    hypDurationMs: null
                }
            },
            {
                ...base.candidates[2]!,
                reasons: ["LOCAL_OBSERVER_EVIDENCE_REQUIRED"],
                sceneMetric: {
                    obsCount: 8,
                    hypCount: 0,
                    minMs: base.candidates[2]!.startMs + 100,
                    maxMs: base.candidates[2]!.startMs + 1200,
                    minGap: 0,
                    minWrist: 14,
                    minElbow: 95,
                    maxTilt: 11,
                    maxSpeed: 140,
                    minBallDist: null,
                    maxBallDeflect: null,
                    avgHeight: 130,
                    maxCompSpeed: 110,
                    minWristRatio: 0.11,
                    hypCloseFrames: 0,
                    hypSpeedRatio: null,
                    hypDurationMs: null
                }
            }
        ];
        const published = publicAnalysis({
            ...base,
            candidates,
            diagnostics: {
                rawProposalCount: 3,
                invalidOutputCount: 0,
                recognizedEventCount: 0,
                supportedEventTypes: ["CORNER_KICK"],
                reasons: []
            }
        }, true);
        const scenes = published.reviewAssist!.reviewScenes;
        // 히트맵 낙상과 공 경합 후보는 근접 경합으로 보존되고 일반 근접 잡음은 화면 변화로 강등 확인
        expect(scenes.map((item) => item.kind)).toEqual([
            "DUEL_CONTACT",
            "DUEL_CONTACT",
            "MOTION_REVIEW"
        ]);
        expect(scenes[0]?.cues?.fallDetected).toBe(true);
        expect(scenes[1]?.cues?.hotspotDuel).toBe(true);
        expect(scenes[2]?.cues?.fallDetected).toBeUndefined();
    });

    it("rejects stored non-extended pushing false positive scopes action duration and drops post-goal corner replay", () => {
        // 밀착 팔 뻗음 없는 밀기 오탐과 정상 밀기 범위 한정과 득점 직후 리플레이 코너킥 제외 확인
        const base = fixture(4);
        const goalCue = {
            kind: "GOAL_GRAPHIC" as const,
            method: "broadcast-goal-glyphs-v1" as const,
            startMs: 533066,
            endMs: 533400,
            evidenceTimestampsMs: [533066, 533400]
        };
        const source = videoSource(
            "2242f5fc1b0e61e7b6ef9e184aab7ef4ff3dc13bfc9e03f9a16ab0e015b00857"
        )!;
        const goalCand = {
            ...base.candidates[2]!,
            id: "cand-goal-replay",
            startMs: 509008,
            endMs: 535400,
            anchorMs: 516502,
            broadcastCue: goalCue
        };
        const goalScope = scopeVerdict(
            {
                broadcastCue: goalCue,
                startMs: goalCand.startMs,
                endMs: goalCand.endMs,
                source,
                evidence: goalCand.evidence!.map((item) => ({
                    ...item,
                    startMs: goalCand.startMs,
                    endMs: goalCand.endMs
                }))
            },
            competitionRules("K리그2", "2026")
        )!;
        const candidates = [
            {
                ...base.candidates[0]!,
                startMs: 214316,
                endMs: 228826,
                anchorMs: 225225,
                reasons: [
                    "PITCH_HOTSPOT",
                    "PITCH_HOTSPOT_BALL_DUEL",
                    "PUSHING_EPISODE_DETECTED"
                ],
                episodeFocusMs: 217818,
                sceneMetric: {
                    obsCount: 64,
                    hypCount: 8,
                    minMs: 215816,
                    maxMs: 225826,
                    minGap: 0,
                    minWrist: 10.2,
                    minElbow: 3,
                    maxTilt: 42,
                    maxSpeed: 290,
                    minBallDist: 28,
                    maxBallDeflect: null,
                    avgHeight: 100.7,
                    maxCompSpeed: 260,
                    minWristRatio: 0.1,
                    hypCloseFrames: 3,
                    hypSpeedRatio: 1.5,
                    hypDurationMs: 2102,
                    hypMinMs: 217818,
                    hypMaxMs: 219920,
                    hypMaxTilt: 34.8,
                    hypPushExtFrames: 0,
                    hypDirCount: 2
                }
            },
            {
                ...base.candidates[1]!,
                startMs: 310000,
                endMs: 322000,
                anchorMs: 316000,
                reasons: ["LOCAL_OBSERVER_EVIDENCE_REQUIRED", "PUSHING_EPISODE_DETECTED"],
                episodeFocusMs: 314000,
                sceneMetric: {
                    obsCount: 40,
                    hypCount: 6,
                    minMs: 311000,
                    maxMs: 321000,
                    minGap: 0,
                    minWrist: 12,
                    minElbow: 95,
                    maxTilt: 48,
                    maxSpeed: 260,
                    minBallDist: 45,
                    maxBallDeflect: null,
                    avgHeight: 110,
                    maxCompSpeed: 230,
                    minWristRatio: 0.11,
                    hypCloseFrames: 3,
                    hypSpeedRatio: 1.2,
                    hypDurationMs: 600,
                    hypMinMs: 314000,
                    hypMaxMs: 314600,
                    hypMaxTilt: 24,
                    hypPushExtFrames: 2,
                    hypDirCount: 1
                }
            },
            { ...goalCand, varScopeEvaluation: goalScope, judgment: null },
            {
                ...base.candidates[3]!,
                startMs: 533334,
                endMs: 542334,
                anchorMs: 534334,
                reasons: ["corner_geometry_motion"],
                sceneEvent: {
                    kind: "CORNER_KICK" as const,
                    status: "OBSERVED" as const,
                    method: "corner-geometry-motion-v1" as const,
                    startMs: 533334,
                    endMs: 542334,
                    restartMs: 534334,
                    evidenceTimestampsMs: [533334, 534334]
                }
            }
        ];
        const published = publicAnalysis({
            ...base,
            candidates,
            diagnostics: {
                rawProposalCount: 2,
                invalidOutputCount: 0,
                recognizedEventCount: 2,
                supportedEventTypes: ["CORNER_KICK", "GOAL_GRAPHIC"],
                reasons: []
            }
        }, true);
        const scenes = published.reviewAssist!.reviewScenes;
        // 팔 뻗음 없는 밀기는 근접 경합으로 강등되고 정상 밀기는 가설 구간 길이만 사용하며 득점 리플레이 코너킥 제외 확인
        expect(scenes.map((item) => item.kind)).toEqual(["DUEL_CONTACT", "PUSHING_REVIEW"]);
        expect(scenes[0]?.focusMs).toBe(225225);
        expect(scenes[0]?.cues?.actions).toBeUndefined();
        expect(scenes[1]?.focusMs).toBe(314000);
        expect(scenes[1]?.cues?.durationMs).toBe(600);
        expect(scenes[1]?.cues?.torsoTiltDeg).toBe(24);
    });

    it("demotes separate-timestamp shooting leans and far-pitch duels while scoping true co-occurring contact", () => {
        // 슈팅 중 단독 기울기와 3.28m 원거리 쌍 강등 및 동시 근접 충돌과 휘슬 장면 보존 확인
        const base = fixture(4);
        const candidates = [
            {
                ...base.candidates[0]!,
                id: "cand-shoot-lean",
                startMs: 157157,
                endMs: 166964,
                anchorMs: 159000,
                reasons: [
                    "PITCH_HOTSPOT",
                    "PITCH_HOTSPOT_FALL",
                    "PITCH_HOTSPOT_BALL_DUEL",
                    "LOCAL_OBSERVER_EVIDENCE_REQUIRED"
                ],
                sceneMetric: {
                    obsCount: 31,
                    hypCount: 0,
                    minMs: 157257,
                    maxMs: 165666,
                    minGap: 0,
                    minWrist: 12,
                    minElbow: 90,
                    maxTilt: 56.2,
                    maxSpeed: 260,
                    minBallDist: 30,
                    maxBallDeflect: null,
                    avgHeight: 115,
                    maxCompSpeed: 210,
                    minWristRatio: 0.11,
                    minPitchDistM: 0.62,
                    minBoxMarginM: 20.9,
                    closeContactFrames: 0,
                    contactMinPitchDistM: null,
                    contactMaxTilt: 25.8,
                    contactMinMs: null,
                    contactMaxMs: null,
                    contactBoxMarginM: null
                }
            },
            {
                ...base.candidates[1]!,
                id: "cand-far-328",
                startMs: 596596,
                endMs: 602585,
                anchorMs: 599000,
                reasons: [
                    "PITCH_HOTSPOT",
                    "PITCH_HOTSPOT_FALL",
                    "PITCH_HOTSPOT_BALL_DUEL",
                    "LOCAL_OBSERVER_EVIDENCE_REQUIRED"
                ],
                sceneMetric: {
                    obsCount: 5,
                    hypCount: 0,
                    minMs: 598000,
                    maxMs: 600000,
                    minGap: 0,
                    minWrist: 18,
                    minElbow: 88,
                    maxTilt: 41.5,
                    maxSpeed: 210,
                    minBallDist: 45,
                    maxBallDeflect: null,
                    avgHeight: 112,
                    maxCompSpeed: 190,
                    minWristRatio: 0.16,
                    minPitchDistM: 3.28,
                    minBoxMarginM: 12.0,
                    closeContactFrames: 0,
                    contactMinPitchDistM: null,
                    contactMaxTilt: null,
                    contactMinMs: null,
                    contactMaxMs: null,
                    contactBoxMarginM: null
                }
            },
            {
                ...base.candidates[2]!,
                id: "cand-true-clash",
                startMs: 370372,
                endMs: 381864,
                anchorMs: 372000,
                reasons: [
                    "PITCH_HOTSPOT",
                    "PITCH_HOTSPOT_FALL",
                    "PITCH_HOTSPOT_BALL_DUEL",
                    "LOCAL_OBSERVER_EVIDENCE_REQUIRED"
                ],
                sceneMetric: {
                    obsCount: 121,
                    hypCount: 0,
                    minMs: 371000,
                    maxMs: 381000,
                    minGap: 0,
                    minWrist: 11,
                    minElbow: 75,
                    maxTilt: 52.0,
                    maxSpeed: 275,
                    minBallDist: 32,
                    maxBallDeflect: null,
                    avgHeight: 120,
                    maxCompSpeed: 240,
                    minWristRatio: 0.1,
                    minPitchDistM: 0.59,
                    minBoxMarginM: 4.0,
                    closeContactFrames: 3,
                    contactMinPitchDistM: 0.71,
                    contactMaxTilt: 35.5,
                    contactMinMs: 375100,
                    contactMaxMs: 376200,
                    contactBoxMarginM: -2.4
                }
            },
            {
                ...base.candidates[3]!,
                id: "cand-whistle",
                startMs: 343700,
                endMs: 352800,
                anchorMs: 348700,
                whistleMs: 348700,
                whistleCount: 2,
                reasons: ["WHISTLE_CUE", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"]
            }
        ];
        const published = publicAnalysis({
            ...base,
            candidates,
            diagnostics: {
                rawProposalCount: 4,
                invalidOutputCount: 0,
                recognizedEventCount: 0,
                supportedEventTypes: ["CORNER_KICK"],
                reasons: []
            }
        }, true);
        const byId = new Map(
            published.reviewAssist!.reviewScenes.map((item) => [item.id, item])
        );
        // 단독 기울기 슈팅과 3.28m 원거리 후보는 화면 변화로 강등 확인
        expect(byId.get("cand-shoot-lean")?.kind).toBe("MOTION_REVIEW");
        expect(byId.get("cand-far-328")?.kind).toBe("MOTION_REVIEW");
        // 동시 근접 충돌 후보는 근접 경합으로 유지되고 동시 프레임 수치와 시각만 반영 확인
        const clash = byId.get("cand-true-clash")!;
        expect(clash.kind).toBe("DUEL_CONTACT");
        expect(clash.focusMs).toBe(375100);
        expect(clash.cues?.durationMs).toBe(1100);
        expect(clash.cues?.pitchDistanceM).toBe(0.7);
        expect(clash.cues?.torsoTiltDeg).toBe(36);
        expect(clash.cues?.penaltyArea).toBe("INSIDE_BOX");
        expect(clash.cues?.fallDetected).toBe(true);
        // 주심 휘슬 후보는 휘슬 중단으로 보존 확인
        expect(byId.get("cand-whistle")?.kind).toBe("WHISTLE_STOP");
    });

    it("promotes a hotspot scene when a measured close contact is followed by a fall within one second", () => {
        // 근접 접촉 직후 넘어짐 실측 후보 승격과 접촉만 있는 후보 및 단일 프레임 후보 강등 유지 확인
        const base = fixture(3);
        const reasons = [
            "PITCH_HOTSPOT",
            "PITCH_HOTSPOT_BALL_DUEL",
            "LOCAL_OBSERVER_EVIDENCE_REQUIRED"
        ];
        const metric = {
            obsCount: 7,
            hypCount: 0,
            minMs: 83684,
            maxMs: 85185,
            minGap: 0,
            minWrist: 14,
            minElbow: 88,
            maxTilt: 23.0,
            maxSpeed: 230,
            minBallDist: 30.5,
            maxBallDeflect: null,
            avgHeight: 125.2,
            maxCompSpeed: 200,
            minWristRatio: 0.14,
            minPitchDistM: 0.71,
            minBoxMarginM: 9.2,
            closeContactFrames: 0,
            contactMinPitchDistM: null,
            contactMaxTilt: null,
            contactMinMs: null,
            contactMaxMs: null,
            contactBoxMarginM: null
        };
        const candidates = [
            {
                ...base.candidates[0]!,
                id: "cand-contact-fall",
                startMs: 82184,
                endMs: 86984,
                anchorMs: 84084,
                reasons,
                sceneMetric: { ...metric, contactFallFrames: 5 }
            },
            {
                ...base.candidates[1]!,
                id: "cand-contact-only",
                startMs: 221423,
                endMs: 228826,
                anchorMs: 224000,
                reasons,
                sceneMetric: { ...metric, contactFallFrames: 0 }
            },
            {
                ...base.candidates[2]!,
                id: "cand-contact-single",
                startMs: 342744,
                endMs: 353450,
                anchorMs: 345000,
                reasons,
                sceneMetric: { ...metric, contactFallFrames: 1 }
            }
        ];
        const published = publicAnalysis({
            ...base,
            candidates,
            diagnostics: {
                rawProposalCount: 3,
                invalidOutputCount: 0,
                recognizedEventCount: 0,
                supportedEventTypes: ["CORNER_KICK"],
                reasons: []
            }
        }, true);
        const byId = new Map(
            published.reviewAssist!.reviewScenes.map((item) => [item.id, item])
        );
        // 접촉 직후 넘어짐이 두 프레임 이상 실측된 후보만 근접 경합으로 승격 확인
        expect(byId.get("cand-contact-fall")?.kind).toBe("DUEL_CONTACT");
        // 넘어짐이 뒤따르지 않거나 한 프레임뿐인 후보는 화면 변화로 유지 확인
        expect(byId.get("cand-contact-only")?.kind).toBe("MOTION_REVIEW");
        expect(byId.get("cand-contact-single")?.kind).toBe("MOTION_REVIEW");
    });

    it("keeps a fall hotspot without any pair observation out of close duel scenes", () => {
        // 선수 쌍 관측이 전혀 없는 단독 넘어짐 후보의 근접 경합 승격 차단 확인
        const base = fixture(1);
        const candidates = [
            {
                ...base.candidates[0]!,
                id: "cand-lone-fall",
                startMs: 290091,
                endMs: 295278,
                anchorMs: 291300,
                reasons: [
                    "motion_spike",
                    "baseline_detector",
                    "PITCH_HOTSPOT",
                    "PITCH_HOTSPOT_FALL",
                    "PITCH_HOTSPOT_CLASH"
                ]
            }
        ];
        const published = publicAnalysis({
            ...base,
            candidates,
            diagnostics: {
                rawProposalCount: 1,
                invalidOutputCount: 0,
                recognizedEventCount: 0,
                supportedEventTypes: ["CORNER_KICK"],
                reasons: []
            }
        }, true);
        const scene = published.reviewAssist!.reviewScenes.find(
            (item) => item.id === "cand-lone-fall"
        );
        // 쌍 거리 실측이 없는 넘어짐은 근접 경합이 아닌 화면 변화로 분류 확인
        expect(scene?.kind).toBe("MOTION_REVIEW");
    });

    it("drops a short duel candidate fully contained in a kept duel scene", () => {
        // 유지된 근접 경합 장면 안에 완전히 들어간 짧은 후보의 중복 표시 차단과 장면 밖으로 이어지는 짧은 후보 유지 확인
        const base = fixture(3);
        const reasons = [
            "PITCH_HOTSPOT",
            "PITCH_HOTSPOT_BALL_DUEL",
            "LOCAL_OBSERVER_EVIDENCE_REQUIRED"
        ];
        const metric = {
            obsCount: 7,
            hypCount: 0,
            minMs: 347400,
            maxMs: 351300,
            minGap: 0,
            minWrist: 14,
            minElbow: 88,
            maxTilt: 23.0,
            maxSpeed: 230,
            minBallDist: 30.5,
            maxBallDeflect: null,
            avgHeight: 125.2,
            maxCompSpeed: 200,
            minWristRatio: 0.14,
            minPitchDistM: 0.71,
            minBoxMarginM: 9.2,
            closeContactFrames: 0,
            contactMinPitchDistM: null,
            contactMaxTilt: null,
            contactMinMs: null,
            contactMaxMs: null,
            contactBoxMarginM: null,
            contactFallFrames: 5
        };
        const candidates = [
            {
                ...base.candidates[0]!,
                id: "cand-wide",
                startMs: 342744,
                endMs: 353450,
                anchorMs: 348000,
                reasons,
                sceneMetric: { ...metric, obsCount: 20 }
            },
            {
                ...base.candidates[1]!,
                id: "cand-inner",
                startMs: 347349,
                endMs: 351334,
                anchorMs: 349000,
                reasons,
                sceneMetric: metric
            },
            {
                ...base.candidates[2]!,
                id: "cand-edge",
                startMs: 350950,
                endMs: 354450,
                anchorMs: 352500,
                reasons,
                sceneMetric: metric
            }
        ];
        const published = publicAnalysis({
            ...base,
            candidates,
            diagnostics: {
                rawProposalCount: 3,
                invalidOutputCount: 0,
                recognizedEventCount: 0,
                supportedEventTypes: ["CORNER_KICK"],
                reasons: []
            }
        }, true);
        const duel = published.reviewAssist!.reviewScenes
            .filter((item) => item.kind === "DUEL_CONTACT")
            .map((item) => item.id);
        // 4초보다 짧아도 유지된 장면에 완전히 포함된 후보는 제외하고 장면 밖 1초가 남는 후보는 유지 확인
        expect(duel).toEqual(["cand-wide", "cand-edge"]);
    });

    // 미등록 영상의 득점 그래픽만으로 리플레이 억제와 짧은 꼬리 겹침 제외 확인
    it("filters unregistered goal replays and ignores tiny tail overlaps for nearGoal", () => {
        const base = fixture(3);
        const goalCue = {
            kind: "GOAL_GRAPHIC" as const,
            method: "broadcast-goal-glyphs-v1" as const,
            startMs: 50_000,
            endMs: 50_400,
            evidenceTimestampsMs: [50_000, 50_400]
        };
        const candidates = [
            {
                ...base.candidates[0]!,
                id: "cand-unreg-goal",
                startMs: 30_000,
                endMs: 52_000,
                anchorMs: 49_000,
                broadcastCue: goalCue,
                reasons: ["broadcast_goal_graphic"]
            },
            {
                ...base.candidates[1]!,
                id: "cand-post-replay",
                startMs: 55_000,
                endMs: 63_000,
                anchorMs: 58_000,
                reasons: ["PITCH_HOTSPOT", "PITCH_HOTSPOT_FALL"]
            },
            {
                ...base.candidates[2]!,
                id: "cand-tail-overlap",
                startMs: 22_000,
                endMs: 32_000,
                anchorMs: 25_000,
                reasons: ["PITCH_HOTSPOT", "PITCH_HOTSPOT_BALL_DUEL"],
                sceneMetric: {
                    obsCount: 8,
                    hypCount: 0,
                    minMs: 23_000,
                    maxMs: 26_000,
                    minGap: 0,
                    minWrist: 12,
                    minElbow: 70,
                    maxTilt: 24,
                    maxSpeed: 210,
                    minBallDist: 20,
                    maxBallDeflect: null,
                    closeContactFrames: 3,
                    contactFallFrames: 0,
                    contactMinMs: 23_000,
                    contactMaxMs: 26_000
                }
            }
        ];
        const published = publicAnalysis(
            {
                ...base,
                candidates,
                diagnostics: {
                    rawProposalCount: 3,
                    invalidOutputCount: 0,
                    recognizedEventCount: 1,
                    supportedEventTypes: ["GOAL_GRAPHIC"],
                    reasons: []
                }
            },
            { scenes: true, goals: false }
        );
        const ids = published.reviewAssist!.reviewScenes.map((item) => item.id);
        expect(ids).not.toContain("cand-post-replay");
        const tail = published.reviewAssist!.reviewScenes.find(
            (item) => item.id === "cand-tail-overlap"
        );
        expect(tail?.cues?.nearGoal).toBeUndefined();
    });

    // 접촉·낙상 근거 없는 휘슬 동반 열점이 경합이 아닌 휘슬 중단으로 분류되는지 확인
    it("demotes zero-contact whistle hotspot to WHISTLE_STOP", () => {
        const base = fixture(1);
        const candidates = [
            {
                ...base.candidates[0]!,
                id: "cand-whistle-hotspot",
                startMs: 10_000,
                endMs: 18_000,
                anchorMs: 14_000,
                whistleMs: 15_000,
                whistleCount: 1,
                reasons: ["PITCH_HOTSPOT", "WHISTLE_CUE"],
                sceneMetric: {
                    obsCount: 4,
                    hypCount: 0,
                    minMs: 11_000,
                    maxMs: 13_000,
                    minGap: 8,
                    minWrist: 40,
                    minElbow: 140,
                    maxTilt: 10,
                    maxSpeed: 120,
                    minBallDist: 90,
                    maxBallDeflect: null,
                    closeContactFrames: 0,
                    contactFallFrames: 0
                }
            }
        ];
        const published = publicAnalysis(
            {
                ...base,
                candidates,
                diagnostics: {
                    rawProposalCount: 1,
                    invalidOutputCount: 0,
                    recognizedEventCount: 0,
                    supportedEventTypes: ["CORNER_KICK"],
                    reasons: []
                }
            },
            true
        );
        expect(published.reviewAssist!.reviewScenes.map((item) => item.kind)).toEqual([
            "WHISTLE_STOP"
        ]);
    });

    it("hides replay-skip, demotes restart kick, and prioritizes editorial backtracked scenes", () => {
        const base = fixture(4);
        const candidates = [
            {
                ...base.candidates[0]!,
                id: "cand-replay",
                startMs: 5_000,
                endMs: 11_000,
                anchorMs: 8_000,
                reasons: ["BROADCAST_REPLAY_SKIP", "PITCH_HOTSPOT_FALL"]
            },
            {
                ...base.candidates[1]!,
                id: "cand-restart-kick",
                startMs: 20_000,
                endMs: 26_000,
                anchorMs: 23_000,
                whistleMs: 23_000,
                reasons: ["WHISTLE_CUE", "RESTART_KICK_WHISTLE"]
            },
            {
                ...base.candidates[2]!,
                id: "cand-penalty-origin",
                startMs: 12_000,
                endMs: 19_000,
                anchorMs: 16_000,
                reasons: ["PENALTY_PRECEDING_PLAY", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"]
            },
            {
                ...base.candidates[3]!,
                id: "cand-var",
                startMs: 40_000,
                endMs: 50_000,
                anchorMs: 46_000,
                reasons: ["BROADCAST_VAR_OVERLAY", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"]
            }
        ];
        const published = publicAnalysis(
            {
                ...base,
                candidates,
                diagnostics: {
                    rawProposalCount: 4,
                    invalidOutputCount: 0,
                    recognizedEventCount: 0,
                    supportedEventTypes: ["CORNER_KICK"],
                    reasons: []
                }
            },
            true
        );
        const scenes = published.reviewAssist!.reviewScenes;
        expect(scenes.map((item) => item.id)).toEqual(["cand-penalty-origin", "cand-var"]);
        expect(scenes[0]?.cues?.precedingPenalty).toBe(true);
        expect(scenes[1]?.cues?.varOverlay).toBe(true);
    });

    it("prioritizes corroborated replays and unobserved fall hotspots over bare replays", () => {
        const base = fixture(4);
        const template = base.candidates[0]!;
        const bareReplays = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((idx) => ({
            ...template,
            id: `bare-${idx}`,
            index: idx,
            startMs: 10_000 + idx * 30_000,
            endMs: 18_000 + idx * 30_000,
            anchorMs: 14_000 + idx * 30_000,
            reasons: ["BROADCAST_REPLAY_ORIGIN", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"]
        }));
        const fallHotspot = {
            ...template,
            id: "fall-hotspot",
            index: 50,
            startMs: 450_000,
            endMs: 456_000,
            anchorMs: 452_000,
            reasons: [
                "PITCH_HOTSPOT",
                "PITCH_HOTSPOT_FALL",
                "PITCH_HOTSPOT_CLASH",
                "LOCAL_OBSERVER_EVIDENCE_REQUIRED"
            ]
        };
        const varOrigin = {
            ...template,
            id: "var-origin",
            index: 51,
            startMs: 700_000,
            endMs: 710_000,
            anchorMs: 705_000,
            reasons: ["BROADCAST_VAR_OVERLAY", "VAR_INCIDENT_ORIGIN", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"]
        };
        const varWait = {
            ...template,
            id: "var-wait",
            index: 52,
            startMs: 720_000,
            endMs: 730_000,
            anchorMs: 725_000,
            reasons: ["BROADCAST_VAR_OVERLAY", "VAR_WAIT_SCREEN", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"]
        };
        const published = publicAnalysis(
            {
                ...base,
                candidates: [...bareReplays, fallHotspot, varOrigin, varWait],
                diagnostics: {
                    rawProposalCount: 15,
                    invalidOutputCount: 0,
                    recognizedEventCount: 0,
                    supportedEventTypes: ["CORNER_KICK"],
                    reasons: []
                }
            },
            true
        );
        const ids = published.reviewAssist!.reviewScenes.map((item) => item.id);
        expect(ids).toContain("var-origin");
        expect(ids).toContain("fall-hotspot");
        expect(ids).not.toContain("var-wait");
        expect(ids.length).toBe(12);
    });

    it("deduplicates overlapping contact cards with stale pre-contact whistle and hides full-time stoppage", () => {
        const base = fixture(3);
        const template = base.candidates[0]!;
        const duelWithStaleWhistle = {
            ...template,
            id: "duel-stale",
            index: 32,
            startMs: 657_000,
            endMs: 669_000,
            anchorMs: 664_000,
            whistleMs: 657_500,
            reasons: [
                "PITCH_HOTSPOT",
                "PITCH_HOTSPOT_FALL",
                "PITCH_HOTSPOT_BALL_DUEL",
                "PITCH_HOTSPOT_CLASH",
                "AUDIO_WHISTLE"
            ],
            contactMetric: {
                closeContactFrames: 4,
                contactFallFrames: 6,
                contactMinMs: 666_000,
                contactMaxMs: 668_000,
                minPitchDistM: 0.5
            },
            sceneMetric: {
                obsCount: 30,
                hypCount: 0,
                minMs: 666_000,
                maxMs: 668_000,
                minGap: 0,
                minWrist: 10,
                minElbow: 45,
                maxTilt: 33,
                maxSpeed: 120,
                minBallDist: 50,
                maxBallDeflect: null,
                closeContactFrames: 4,
                contactFallFrames: 6,
                contactMinMs: 666_000,
                contactMaxMs: 668_000
            }
        };
        const replaySameContact = {
            ...template,
            id: "replay-same",
            index: 46,
            startMs: 665_000,
            endMs: 679_000,
            anchorMs: 675_000,
            reasons: ["BROADCAST_REPLAY_ORIGIN", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"],
            contactMetric: {
                closeContactFrames: 6,
                contactFallFrames: 17,
                contactMinMs: 666_000,
                contactMaxMs: 675_000,
                minPitchDistM: 0.2
            },
            sceneMetric: {
                obsCount: 99,
                hypCount: 0,
                minMs: 666_000,
                maxMs: 675_000,
                minGap: 0,
                minWrist: 10,
                minElbow: 45,
                maxTilt: 37,
                maxSpeed: 140,
                minBallDist: 40,
                maxBallDeflect: null,
                closeContactFrames: 6,
                contactFallFrames: 17,
                contactMinMs: 666_000,
                contactMaxMs: 675_000
            }
        };
        const fullTimeStop = {
            ...template,
            id: "ft-stop",
            index: 49,
            startMs: 818_000,
            endMs: 826_000,
            anchorMs: 822_000,
            whistleMs: 819_000,
            reasons: ["BROADCAST_STOP_PATTERN", "RESTART_KICK_WHISTLE", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"]
        };
        const published = publicAnalysis(
            {
                ...base,
                candidates: [duelWithStaleWhistle, replaySameContact, fullTimeStop],
                scoreSource: {
                    board: {
                        method: "broadcast-scoreboard-v1",
                        status: "OBSERVED",
                        spans: [],
                        changes: [],
                        result: { startMs: 827_000, endMs: 833_000, sameAsLast: true }
                    },
                    goals: []
                },
                diagnostics: {
                    rawProposalCount: 3,
                    invalidOutputCount: 0,
                    recognizedEventCount: 0,
                    supportedEventTypes: ["CORNER_KICK"],
                    reasons: []
                }
            },
            true
        );
        const ids = published.reviewAssist!.reviewScenes.map((item) => item.id);
        expect(ids).toEqual(["replay-same"]);
    });

    it("demotes empty bare editorial replays to MOTION_REVIEW while keeping corroborated replays", () => {
        const base = fixture(2);
        const template = base.candidates[0]!;
        const emptyBare = {
            ...template,
            id: "empty-bare",
            index: 1,
            startMs: 250_000,
            endMs: 257_000,
            anchorMs: 253_000,
            reasons: ["BROADCAST_REPLAY_ORIGIN", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"]
        };
        const corroborated = {
            ...template,
            id: "corrob-replay",
            index: 2,
            startMs: 400_000,
            endMs: 412_000,
            anchorMs: 406_000,
            whistleMs: 409_000,
            reasons: ["BROADCAST_REPLAY_ORIGIN", "WHISTLE_CUE", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"]
        };
        const published = publicAnalysis(
            {
                ...base,
                candidates: [emptyBare, corroborated],
                diagnostics: {
                    rawProposalCount: 2,
                    invalidOutputCount: 0,
                    recognizedEventCount: 0,
                    supportedEventTypes: ["CORNER_KICK"],
                    reasons: []
                }
            },
            true
        );
        const byId = new Map(
            published.reviewAssist!.reviewScenes.map((item) => [item.id, item.kind])
        );
        expect(byId.get("empty-bare")).toBe("MOTION_REVIEW");
        expect(byId.get("corrob-replay")).toBe("WHISTLE_STOP");
    });

    it("applies crosscheck filtering while protecting hard VAR facts and promoting agreed issues", () => {
        const base = fixture(5);
        const template = base.candidates[0]!;
        const ordinaryPass = {
            ...template,
            id: "cc-drop-pass",
            index: 1,
            startMs: 50_000,
            endMs: 58_000,
            anchorMs: 54_000,
            reasons: ["PITCH_HOTSPOT_BALL_DUEL", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"],
            observation: {
                schemaVersion: "scene-crosscheck-v1" as const,
                model: "gemini-3.5-flash-lite",
                verdict: "DISAGREE" as const,
                sceneType: "ORDINARY_PLAY" as const,
                cues: [],
                confidence: 0.9,
                summary: "평범한 중원 패스 장면",
                timestamps: [52_000, 56_000]
            }
        };
        const replayOnly = {
            ...template,
            id: "cc-drop-replay",
            index: 2,
            startMs: 90_000,
            endMs: 98_000,
            anchorMs: 94_000,
            reasons: ["BROADCAST_REPLAY_ORIGIN", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"],
            observation: {
                schemaVersion: "scene-crosscheck-v1" as const,
                model: "gemini-3.5-flash-lite",
                verdict: "DISAGREE" as const,
                sceneType: "REPLAY_ONLY" as const,
                cues: [],
                confidence: 0.85,
                summary: "리플레이 화면만 반복됨",
                timestamps: [92_000, 96_000]
            }
        };
        const hardVar = {
            ...template,
            id: "cc-keep-var",
            index: 3,
            startMs: 130_000,
            endMs: 140_000,
            anchorMs: 135_000,
            reasons: ["BROADCAST_VAR_OVERLAY", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"],
            observation: {
                schemaVersion: "scene-crosscheck-v1" as const,
                model: "gemini-3.5-flash-lite",
                verdict: "DISAGREE" as const,
                sceneType: "ORDINARY_PLAY" as const,
                cues: [],
                confidence: 0.95,
                summary: "라이브 화면 일부만 보임",
                timestamps: [132_000, 138_000]
            }
        };
        const agreedOffside = {
            ...template,
            id: "cc-promote-offside",
            index: 4,
            startMs: 180_000,
            endMs: 190_000,
            anchorMs: 185_000,
            reasons: [],
            observation: {
                schemaVersion: "scene-crosscheck-v1" as const,
                model: "gemini-3.5-flash-lite",
                verdict: "AGREE" as const,
                sceneType: "OFFSIDE_FLAG" as const,
                cues: ["ASSISTANT_FLAG" as const],
                confidence: 0.88,
                summary: "부심이 깃발을 들고 경기가 멈춤",
                timestamps: [182_000, 188_000]
            }
        };
        const softDemote = {
            ...template,
            id: "cc-demote-soft",
            index: 5,
            startMs: 220_000,
            endMs: 228_000,
            anchorMs: 224_000,
            whistleMs: 226_000,
            reasons: ["WHISTLE_CUE", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"],
            observation: {
                schemaVersion: "scene-crosscheck-v1" as const,
                model: "gemini-3.5-flash-lite",
                verdict: "DISAGREE" as const,
                sceneType: "ORDINARY_PLAY" as const,
                cues: [],
                confidence: 0.75,
                summary: "큰 충돌은 보이지 않음",
                timestamps: [222_000, 226_000]
            }
        };
        const published = publicAnalysis(
            {
                ...base,
                candidates: [ordinaryPass, replayOnly, hardVar, agreedOffside, softDemote],
                diagnostics: {
                    rawProposalCount: 5,
                    invalidOutputCount: 0,
                    recognizedEventCount: 0,
                    supportedEventTypes: ["CORNER_KICK"],
                    reasons: []
                }
            },
            true
        );
        const scenes = published.reviewAssist!.reviewScenes;
        const byId = new Map(scenes.map((item) => [item.id, item]));
        expect(byId.has("cc-drop-pass")).toBe(false);
        expect(byId.has("cc-drop-replay")).toBe(false);
        expect(byId.has("cc-keep-var")).toBe(true);
        expect(byId.get("cc-promote-offside")?.kind).toBe("WHISTLE_STOP");
        expect(byId.get("cc-promote-offside")?.cues?.crossCheck).toEqual({
            verdict: "AGREE",
            sceneType: "OFFSIDE_FLAG",
            cues: ["ASSISTANT_FLAG"],
            summary: "부심이 깃발을 들고 경기가 멈춤"
        });
        expect(byId.get("cc-demote-soft")?.kind).toBe("MOTION_REVIEW");
    });

    it("gates bare sweep candidates on second-pass AGREE and blocks celebration-only disallowed promotion", () => {
        const base = fixture(4);
        const template = base.candidates[0]!;
        const sweepAgreed = {
            ...template,
            id: "sweep-ok",
            index: 1,
            startMs: 40_000,
            endMs: 52_000,
            anchorMs: 46_000,
            reasons: ["SWEEP_CONTROVERSY_ORIGIN", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"],
            observation: {
                schemaVersion: "scene-crosscheck-v1" as const,
                model: "gemini-3.5-flash-lite",
                verdict: "AGREE" as const,
                sceneType: "HANDBALL_APPEAL" as const,
                cues: ["HANDBALL_GESTURE" as const],
                confidence: 0.88,
                summary: "박스 안 돌파 뒤 핸드볼 어필 제스처",
                timestamps: [44_000, 50_000]
            }
        };
        const sweepDisagreed = {
            ...template,
            id: "sweep-drop-disagree",
            index: 2,
            startMs: 80_000,
            endMs: 92_000,
            anchorMs: 86_000,
            reasons: ["SWEEP_CONTROVERSY_ORIGIN", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"],
            observation: {
                schemaVersion: "scene-crosscheck-v1" as const,
                model: "gemini-3.5-flash-lite",
                verdict: "UNCERTAIN" as const,
                sceneType: "UNCLEAR" as const,
                cues: [],
                confidence: 0.4,
                summary: "판단 불가",
                timestamps: [84_000]
            }
        };
        const sweepUnchecked = {
            ...template,
            id: "sweep-drop-null",
            index: 3,
            startMs: 120_000,
            endMs: 132_000,
            anchorMs: 126_000,
            reasons: ["SWEEP_CONTROVERSY_ORIGIN", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"]
        };
        const fakeDisallowed = {
            ...template,
            id: "goal-celebration-only",
            index: 4,
            startMs: 160_000,
            endMs: 172_000,
            anchorMs: 166_000,
            reasons: [],
            observation: {
                schemaVersion: "scene-crosscheck-v1" as const,
                model: "gemini-3.5-flash-lite",
                verdict: "AGREE" as const,
                sceneType: "GOAL_DISALLOWED_SUSPECT" as const,
                cues: ["GOAL_CELEBRATION" as const],
                confidence: 0.85,
                summary: "득점 후 세리머니 장면",
                timestamps: [164_000, 170_000]
            }
        };
        const published = publicAnalysis(
            {
                ...base,
                candidates: [sweepAgreed, sweepDisagreed, sweepUnchecked, fakeDisallowed],
                diagnostics: {
                    rawProposalCount: 4,
                    invalidOutputCount: 0,
                    recognizedEventCount: 0,
                    supportedEventTypes: ["CORNER_KICK"],
                    reasons: []
                }
            },
            true
        );
        const byId = new Map(published.reviewAssist!.reviewScenes.map((item) => [item.id, item]));
        expect(byId.has("sweep-ok")).toBe(true);
        expect(byId.get("sweep-ok")?.kind).toBe("DUEL_CONTACT");
        expect(byId.has("sweep-drop-disagree")).toBe(false);
        expect(byId.has("sweep-drop-null")).toBe(false);
        expect(byId.get("goal-celebration-only")?.kind).toBe("MOTION_REVIEW");
    });

    it("guards contradictory AGREE noise responses and merges bare aftermath continuations", () => {
        const base = fixture(6);
        const template = base.candidates[0]!;
        const weakNoise = {
            ...template,
            id: "cc-agree-goal-weak",
            index: 1,
            startMs: 858_000,
            endMs: 865_000,
            anchorMs: 861_000,
            reasons: ["PITCH_HOTSPOT", "PITCH_HOTSPOT_FALL", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"],
            observation: {
                schemaVersion: "scene-crosscheck-v1" as const,
                model: "gemini-3.5-flash-lite",
                verdict: "AGREE" as const,
                sceneType: "GOAL_NORMAL" as const,
                cues: ["GOAL_CELEBRATION" as const],
                confidence: 0.95,
                summary: "득점 후 세리머니 장면",
                timestamps: [860_000]
            }
        };
        const strongLocal = {
            ...template,
            id: "cc-agree-goal-strong",
            index: 2,
            startMs: 1_462_000,
            endMs: 1_477_000,
            anchorMs: 1_470_000,
            reasons: [
                "BROADCAST_REPLAY_ORIGIN",
                "PITCH_HOTSPOT",
                "PITCH_HOTSPOT_FALL",
                "SWEEP_CONTROVERSY_ORIGIN",
                "LOCAL_OBSERVER_EVIDENCE_REQUIRED"
            ],
            observation: {
                schemaVersion: "scene-crosscheck-v1" as const,
                model: "gemini-3.5-flash-lite",
                verdict: "AGREE" as const,
                sceneType: "GOAL_NORMAL" as const,
                cues: ["GOAL_CELEBRATION" as const],
                confidence: 0.92,
                summary: "골 성공 이후 득점 상황과 벤치 반응",
                timestamps: [1_465_000]
            }
        };
        const leadProtest = {
            ...template,
            id: "aftermath-lead",
            index: 3,
            startMs: 337_000,
            endMs: 349_400,
            anchorMs: 344_000,
            whistleMs: 345_000,
            reasons: ["BROADCAST_REPLAY_ORIGIN", "WHISTLE_CUE", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"],
            observation: {
                schemaVersion: "scene-crosscheck-v1" as const,
                model: "gemini-3.5-flash-lite",
                verdict: "AGREE" as const,
                sceneType: "GOAL_DISALLOWED_SUSPECT" as const,
                cues: ["PLAYER_PROTEST" as const, "REFEREE_WHISTLE_OR_STOP" as const],
                confidence: 0.9,
                summary: "경합 후 선수 항의",
                timestamps: [340_000]
            }
        };
        const tailOne = {
            ...template,
            id: "aftermath-tail-1",
            index: 4,
            startMs: 348_000,
            endMs: 363_847,
            anchorMs: 356_000,
            whistleMs: 362_200,
            reasons: ["SWEEP_CONTROVERSY_ORIGIN", "LOCAL_OBSERVER_EVIDENCE_REQUIRED", "AUDIO_WHISTLE"],
            observation: {
                schemaVersion: "scene-crosscheck-v1" as const,
                model: "gemini-3.5-flash-lite",
                verdict: "AGREE" as const,
                sceneType: "PROTEST_CONFRONTATION" as const,
                cues: ["PLAYER_PROTEST" as const],
                confidence: 0.92,
                summary: "주심 주변 항의",
                timestamps: [355_000]
            }
        };
        const tailTwo = {
            ...template,
            id: "aftermath-tail-2",
            index: 5,
            startMs: 363_864,
            endMs: 375_000,
            anchorMs: 369_000,
            whistleMs: 363_100,
            reasons: ["SWEEP_CONTROVERSY_ORIGIN", "LOCAL_OBSERVER_EVIDENCE_REQUIRED", "AUDIO_WHISTLE"],
            observation: {
                schemaVersion: "scene-crosscheck-v1" as const,
                model: "gemini-3.5-flash-lite",
                verdict: "AGREE" as const,
                sceneType: "PROTEST_CONFRONTATION" as const,
                cues: ["PLAYER_PROTEST" as const],
                confidence: 0.9,
                summary: "선수 진정 및 세트피스 준비",
                timestamps: [368_000]
            }
        };
        const separateStop = {
            ...template,
            id: "separate-stop-incident",
            index: 6,
            startMs: 375_500,
            endMs: 384_000,
            anchorMs: 379_000,
            reasons: ["BROADCAST_STOP_PATTERN", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"],
            observation: {
                schemaVersion: "scene-crosscheck-v1" as const,
                model: "gemini-3.5-flash-lite",
                verdict: "AGREE" as const,
                sceneType: "PROTEST_CONFRONTATION" as const,
                cues: ["PLAYER_PROTEST" as const],
                confidence: 0.9,
                summary: "별도 중단 장면",
                timestamps: [378_000]
            }
        };
        const published = publicAnalysis(
            {
                ...base,
                candidates: [weakNoise, strongLocal, leadProtest, tailOne, tailTwo, separateStop],
                diagnostics: {
                    rawProposalCount: 6,
                    invalidOutputCount: 0,
                    recognizedEventCount: 0,
                    supportedEventTypes: ["CORNER_KICK"],
                    reasons: []
                }
            },
            true
        );
        const byId = new Map(published.reviewAssist!.reviewScenes.map((item) => [item.id, item]));
        expect(byId.has("cc-agree-goal-weak")).toBe(false);
        expect(byId.has("cc-agree-goal-strong")).toBe(true);
        expect(byId.get("cc-agree-goal-strong")?.cues?.crossCheck).toBeUndefined();
        expect(byId.has("aftermath-lead")).toBe(true);
        expect(byId.has("aftermath-tail-1")).toBe(false);
        expect(byId.has("aftermath-tail-2")).toBe(false);
        expect(byId.has("separate-stop-incident")).toBe(true);
    });

    it("keeps corroborated editorial replay-origin with unobserved fall ahead of plain whistle stop", () => {
        const base = fixture(13);
        const template = base.candidates[0]!;
        const editorialFall = {
            ...template,
            id: "editorial-fall-keep",
            index: 1,
            startMs: 1_462_000,
            endMs: 1_477_000,
            anchorMs: 1_470_000,
            whistleMs: 1_476_800,
            reasons: [
                "BROADCAST_REPLAY_ORIGIN",
                "PITCH_HOTSPOT",
                "PITCH_HOTSPOT_FALL",
                "PITCH_HOTSPOT_CLASH",
                "LOCAL_OBSERVER_EVIDENCE_REQUIRED",
                "AUDIO_WHISTLE"
            ]
        };
        const plainWhistles = Array.from({ length: 12 }, (_, idx) => ({
            ...template,
            id: `plain-whistle-${idx}`,
            index: idx + 2,
            startMs: (idx + 1) * 50_000,
            endMs: (idx + 1) * 50_000 + 8_000,
            anchorMs: (idx + 1) * 50_000 + 4_000,
            whistleMs: (idx + 1) * 50_000 + 5_000,
            reasons: ["WHISTLE_CUE", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"]
        }));
        const published = publicAnalysis(
            {
                ...base,
                candidates: [editorialFall, ...plainWhistles],
                diagnostics: {
                    rawProposalCount: 13,
                    invalidOutputCount: 0,
                    recognizedEventCount: 0,
                    supportedEventTypes: ["CORNER_KICK"],
                    reasons: []
                }
            },
            true
        );
        const ids = published.reviewAssist!.reviewScenes.map((item) => item.id);
        expect(ids).toHaveLength(12);
        expect(ids).toContain("editorial-fall-keep");
    });

    it("inherits valid agreed crossCheck from absorbed card when lead has contradictory noise", () => {
        const base = fixture(2);
        const template = base.candidates[0]!;
        const leadContradictory = {
            ...template,
            id: "lead-43",
            index: 1,
            startMs: 1_462_000,
            endMs: 1_486_468,
            anchorMs: 1_474_000,
            reasons: [
                "BROADCAST_REPLAY_ORIGIN",
                "PITCH_HOTSPOT",
                "PITCH_HOTSPOT_FALL",
                "SWEEP_CONTROVERSY_ORIGIN",
                "LOCAL_OBSERVER_EVIDENCE_REQUIRED"
            ],
            observation: {
                schemaVersion: "scene-crosscheck-v1" as const,
                model: "gemini-3.5-flash-lite",
                verdict: "AGREE" as const,
                sceneType: "GOAL_NORMAL" as const,
                cues: ["GOAL_CELEBRATION" as const],
                confidence: 0.95,
                summary: "골 이후 선수들이 세리머니를 펼침",
                timestamps: [1_465_000]
            }
        };
        const absorbedCard = {
            ...template,
            id: "absorbed-50",
            index: 2,
            startMs: 1_477_976,
            endMs: 1_486_468,
            anchorMs: 1_482_000,
            reasons: ["BROADCAST_STOP_PATTERN", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"],
            observation: {
                schemaVersion: "scene-crosscheck-v1" as const,
                model: "gemini-3.5-flash-lite",
                verdict: "AGREE" as const,
                sceneType: "CARD_SEVERITY_REVIEW" as const,
                cues: ["REFEREE_WHISTLE_OR_STOP" as const, "CARD_SHOWN" as const],
                confidence: 0.95,
                summary: "주심이 휘슬을 불고 카드를 꺼내며 판정을 내리는 모습",
                timestamps: [1_480_000]
            }
        };
        const published = publicAnalysis(
            {
                ...base,
                candidates: [leadContradictory, absorbedCard],
                diagnostics: {
                    rawProposalCount: 2,
                    invalidOutputCount: 0,
                    recognizedEventCount: 0,
                    supportedEventTypes: ["CORNER_KICK"],
                    reasons: []
                }
            },
            true
        );
        const scenes = published.reviewAssist!.reviewScenes;
        expect(scenes).toHaveLength(1);
        expect(scenes[0]?.id).toBe("lead-43");
        expect(scenes[0]?.cues?.crossCheck?.sceneType).toBe("CARD_SEVERITY_REVIEW");
        expect(scenes[0]?.cues?.crossCheck?.summary).toContain("카드를 꺼내며");
    });

    it("demotes DISAGREE with issue sceneType and empty cues", () => {
        const base = fixture(1);
        const template = base.candidates[0]!;
        const candidate = {
            ...template,
            id: "disagree-empty",
            index: 1,
            startMs: 100_000,
            endMs: 112_000,
            anchorMs: 105_000,
            reasons: ["BROADCAST_REPLAY_ORIGIN", "PITCH_HOTSPOT_BALL_DUEL"],
            observation: {
                schemaVersion: "scene-crosscheck-v1" as const,
                model: "gemini-3.5-flash-lite",
                verdict: "DISAGREE" as const,
                sceneType: "PENALTY_NON_CALL" as const,
                cues: [] as const,
                confidence: 0.8,
                summary: "평이하게 진행되는 장면",
                timestamps: [104_000]
            }
        };
        const published = publicAnalysis(
            {
                ...base,
                candidates: [candidate],
                diagnostics: {
                    rawProposalCount: 1,
                    invalidOutputCount: 0,
                    recognizedEventCount: 0,
                    supportedEventTypes: ["CORNER_KICK"],
                    reasons: []
                }
            },
            true
        );
        expect(published.reviewAssist!.reviewScenes[0]?.kind).toBe("MOTION_REVIEW");
    });

    it("promotes 0.65 agreed sweep and routes contact controversies to DUEL_CONTACT", () => {
        const base = fixture(1);
        const template = base.candidates[0]!;
        const handballSweep = {
            ...template,
            id: "sweep-handball",
            index: 1,
            startMs: 200_000,
            endMs: 212_000,
            anchorMs: 205_000,
            reasons: ["SWEEP_CONTROVERSY_ORIGIN", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"],
            observation: {
                schemaVersion: "scene-crosscheck-v1" as const,
                model: "gemini-3.5-flash-lite",
                verdict: "AGREE" as const,
                sceneType: "HANDBALL_APPEAL" as const,
                cues: ["HANDBALL_GESTURE" as const],
                confidence: 0.65,
                summary: "선수가 핸드볼을 어필함",
                timestamps: [204_000]
            }
        };
        const published = publicAnalysis(
            {
                ...base,
                candidates: [handballSweep],
                diagnostics: {
                    rawProposalCount: 1,
                    invalidOutputCount: 0,
                    recognizedEventCount: 0,
                    supportedEventTypes: ["CORNER_KICK"],
                    reasons: []
                }
            },
            true
        );
        expect(published.reviewAssist!.reviewScenes).toHaveLength(1);
        expect(published.reviewAssist!.reviewScenes[0]?.kind).toBe("DUEL_CONTACT");
    });

    it("surfaces BROADCAST_SCORE_REVERT as GOAL_REVIEW without GOAL_GRAPHIC", () => {
        const base = fixture(1);
        const template = base.candidates[0]!;
        const revertCand = {
            ...template,
            id: "revert-cand",
            index: 1,
            startMs: 1_315_000,
            endMs: 1_334_000,
            anchorMs: 1_325_000,
            reasons: ["BROADCAST_SCORE_REVERT", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"]
        };
        const published = publicAnalysis(
            {
                ...base,
                candidates: [revertCand],
                scoreSource: {
                    board: {
                        method: "broadcast-scoreboard-v1",
                        status: "OBSERVED",
                        spans: [{ startMs: 1_250_000, endMs: 1_380_000 }],
                        changes: [
                            { atMs: 1_330_663, cell: "LEFT", restores: false },
                            { atMs: 1_371_704, cell: "LEFT", restores: true }
                        ],
                        result: null
                    },
                    goals: []
                },
                diagnostics: {
                    rawProposalCount: 1,
                    invalidOutputCount: 0,
                    recognizedEventCount: 0,
                    supportedEventTypes: ["CORNER_KICK"],
                    reasons: []
                }
            },
            true
        );
        const scene = published.reviewAssist!.reviewScenes[0];
        expect(scene?.kind).toBe("GOAL_REVIEW");
        expect(scene?.scoreCue).toEqual({
            state: "REVERTED",
            basis: "SCORE_BUG",
            atMs: 1_371_704
        });
    });

    it("uses isolated holding whistleMs for focusMs", () => {
        const base = fixture(1);
        const template = base.candidates[0]!;
        const holdingCand = {
            ...template,
            id: "holding-whistle",
            index: 1,
            startMs: 10_000,
            endMs: 25_000,
            anchorMs: 18_000,
            whistleMs: 11_000,
            reasons: ["HOLDING_EPISODE_DETECTED", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"],
            sceneMetric: {
                obsCount: 5,
                hypCount: 3,
                minMs: 14_000,
                maxMs: 16_000,
                minGap: null,
                minWrist: null,
                minElbow: null,
                maxTilt: null,
                maxSpeed: null,
                minBallDist: null,
                maxBallDeflect: null,
                hypMinMs: 14_000,
                hypMaxMs: 16_000,
                holdWhistleMs: 19_000
            }
        };
        const published = publicAnalysis(
            {
                ...base,
                candidates: [holdingCand],
                diagnostics: {
                    rawProposalCount: 1,
                    invalidOutputCount: 0,
                    recognizedEventCount: 0,
                    supportedEventTypes: ["CORNER_KICK"],
                    reasons: []
                }
            },
            true
        );
        const scene = published.reviewAssist!.reviewScenes[0];
        expect(scene?.kind).toBe("HOLDING_REVIEW");
        expect(scene?.focusMs).toBe(17_500);
    });
});
