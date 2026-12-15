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
        });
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
        // 검토 보조 장면은 내부 점수나 과거 판정 없이 중립 정보와 증거만 포함하는지 확인
        expect(published.reviewAssist?.reviewScenes).toHaveLength(1);
        const scene = published.reviewAssist!.reviewScenes[0]!;
        expect(scene.kind).toBe("CORNER_PATTERN");
        expect(scene).not.toHaveProperty("signalScore");
        expect(scene).not.toHaveProperty("judgment");
        expect(scene).not.toHaveProperty("facts");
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
        });
        // 완료 결과 정책과 공개 후보 비어 있음 확인
        expect(published).toMatchObject({
            resultPolicy: "COMPLETED_ONLY",
            candidates: [],
            evaluatedCount: 0,
            judgmentStatus: "NOT_EVALUATED"
        });
        // 검토 보조 장면 여섯 건의 중립 구분과 제목 확인
        const scenes = published.reviewAssist!.reviewScenes;
        expect(scenes.map((item) => [item.kind, item.title])).toEqual([
            ["WHISTLE_STOP", "휘슬·중단 전후 구간"],
            ["DUEL_CONTACT", "근접 경합 검토 구간"],
            ["DUEL_CONTACT", "근접 경합 검토 구간"],
            ["DUEL_CONTACT", "근접 경합 검토 구간"],
            ["CORNER_PATTERN", "코너킥 관찰 장면"],
            ["MOTION_REVIEW", "주요 경합·변화 구간"]
        ]);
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
        });
        // 완료 후보 비어 있음과 검토 장면 최대 개수 유지 확인
        expect(published.candidates).toEqual([]);
        const scenes = published.reviewAssist!.reviewScenes;
        expect(scenes).toHaveLength(12);
        // 후반의 경합·휘슬·코너 구간이 일반 변화 구간보다 우선 선별되고 시각순 정렬됨 확인
        expect(scenes.map((item) => item.startMs)).toEqual([
            0, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 12000, 13000, 14000
        ]);
        expect(scenes.slice(9).map((item) => item.kind)).toEqual([
            "DUEL_CONTACT",
            "WHISTLE_STOP",
            "CORNER_PATTERN"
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
        });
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
});
