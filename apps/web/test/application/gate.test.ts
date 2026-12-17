// 검토 후보 공개 조건 테스트
import { describe, expect, it } from "vitest";
import { report, status } from "@replay/application";
import { publicAnalysis } from "../../src/application/use-cases/status/report";
import { mediaView } from "../../src/application/use-cases/status/view";
import { candidateSnapshot, mediaSnapshot } from "../fixtures/status";

// 현재시각 시험용 날짜 준비
const NOW = new Date("2026-08-30T00:00:00.000Z");
// 소유 세션 시험용 식별자 준비
const SESSION = "33333333-3333-4333-8333-333333333333";
// 분석 기록 시험용 식별자 준비
const ANALYSIS = "22222222-2222-4222-8222-222222222222";
// 검증된 경기 문맥에 연결되는 시험 영상 해시 준비
const SOURCE = "2242f5fc1b0e61e7b6ef9e184aab7ef4ff3dc13bfc9e03f9a16ab0e015b00857";
// 득점 장면과 잡기 장면이 함께 쓰는 관측 수치 준비
const METRIC = {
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
};
// 완료 득점 한 건과 미확정 잡기 한 건을 가진 자동 파이프라인 원자료 준비
const stored = {
    ...mediaSnapshot({
        status: "COMPLETED",
        pipelineVersion: "video-local-observers-av-v1",
        candidates: [
            candidateSnapshot({
                id: "cand-goal",
                index: 1,
                category: "GOAL_INCIDENT",
                startMs: 363000,
                endMs: 395000,
                anchorMs: 382000,
                signalScore: 0.9,
                cameraSufficiency: "HIGH",
                reasons: ["HOLDING_EPISODE_DETECTED", "GOAL_GRAPHIC"],
                whistleCount: 0,
                sceneMetric: METRIC,
                broadcastCue: {
                    kind: "GOAL_GRAPHIC",
                    method: "broadcast-goal-glyphs-v1",
                    startMs: 382000,
                    endMs: 386000,
                    evidenceTimestampsMs: [382000, 384000]
                }
            }),
            candidateSnapshot({
                id: "cand-hold",
                index: 2,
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
                sceneMetric: METRIC
            })
        ],
        evidence: [
            {
                evidenceId: "ev-goal",
                candidateIndex: 1,
                kind: "CLIP",
                objectKey: "evidence/goal.mp4",
                contentSha256: "a".repeat(64),
                startMs: 363000,
                endMs: 395000
            },
            {
                evidenceId: "ev-hold",
                candidateIndex: 2,
                kind: "CLIP",
                objectKey: "evidence/hold.mp4",
                contentSha256: "b".repeat(64),
                startMs: 376000,
                endMs: 384000
            }
        ]
    }),
    sourceSha256: SOURCE
};

// 규정 필터와 자동 평가 재검증을 거친 내부 화면 모델 구성
const internal = () => mediaView(stored).analysis!;

describe("review candidate gate", () => {
    it("open boundary publishes selected scene and goal cue", () => {
        // 닫힘 시험이 빈 입력 때문에 통과하지 않도록 같은 원자료의 선별 결과 확인
        const open = publicAnalysis(internal(), true);
        expect(open.candidates.map((item) => item.id)).toEqual(["cand-goal"]);
        expect(open.reviewAssist?.reviewScenes.map((item) => item.id)).toEqual(["cand-hold"]);
        expect(open.reviewAssist?.goalCues?.["cand-goal"]).toBeDefined();
    });

    it("default boundary withholds review scenes and goal cues", () => {
        // 운영 경로와 같은 기본 호출의 공개 응답 구성
        const closed = publicAnalysis(internal());
        // 미확정 검토 장면과 득점 단서가 공개 응답에 실리지 않음 확인
        expect(closed.reviewAssist?.reviewScenes).toEqual([]);
        expect(closed.reviewAssist).not.toHaveProperty("goalCues");
        expect(JSON.stringify(closed)).not.toContain("cand-hold");
        expect(closed).not.toHaveProperty("reviewPool");
    });

    it("closed boundary changes only review scenes and goal cues", () => {
        // 같은 내부 자료의 열림 응답과 닫힘 응답 구성
        const open = publicAnalysis(internal(), true);
        const closed = publicAnalysis(internal());
        // 규정 체크 기준과 공식 판례와 판본 안내와 경기 대응 키는 그대로 공개됨 확인
        const { reviewScenes: _scenes, goalCues: _cues, ...shared } = open.reviewAssist!;
        expect(closed.reviewAssist).toEqual({ ...shared, reviewScenes: [] });
        expect(shared.ruleGuides.length).toBeGreaterThan(0);
        // 완료된 규정 평가와 나머지 공개 항목은 달라지지 않음 확인
        const { reviewAssist: _open, ...openRest } = open;
        const { reviewAssist: _closed, ...closedRest } = closed;
        expect(closedRest).toEqual(openRest);
    });

    it("report use case withholds review scenes and goal cues", async () => {
        // 결과 조회 경로의 공개 응답 구성
        const output = await report({
            clock: { now: () => NOW },
            repository: { analysis: async () => stored }
        })({ anonymousSessionId: SESSION, analysisId: ANALYSIS });
        // 완료 득점은 공개되고 미확정 검토 장면과 득점 단서는 실리지 않음 확인
        expect(output).toMatchObject({
            candidates: [{ id: "cand-goal" }],
            reviewAssist: { reviewScenes: [] }
        });
        expect(output).not.toHaveProperty("reviewAssist.goalCues");
        expect(JSON.stringify(output)).not.toContain("cand-hold");
    });

    it("status use case withholds review scenes and goal cues", async () => {
        // 진행 조회 경로의 공개 응답 구성
        const output = await status({
            clock: { now: () => NOW },
            repository: { status: async () => stored }
        })({ anonymousSessionId: SESSION, videoAssetId: stored.videoAssetId });
        // 완료 득점은 공개되고 미확정 검토 장면과 득점 단서는 실리지 않음 확인
        expect(output).toMatchObject({
            analysis: { candidates: [{ id: "cand-goal" }], reviewAssist: { reviewScenes: [] } }
        });
        expect(output).not.toHaveProperty("analysis.reviewAssist.goalCues");
        expect(JSON.stringify(output)).not.toContain("cand-hold");
    });

    it("internal pool kept while closed", () => {
        // 공개 차단과 무관하게 내부 후보 풀이 이후 검증용으로 보존됨 확인
        expect(
            internal()
                .reviewPool?.map((item) => item.id)
                .sort()
        ).toEqual(["cand-goal", "cand-hold"]);
    });

    it("legacy history unchanged by open boundary", () => {
        // 버전 없는 과거 이력은 공개 조건과 무관하게 기존 조회 계약 그대로 반환됨 확인
        const legacy = mediaView(mediaSnapshot()).analysis!;
        expect(publicAnalysis(legacy, true)).toBe(legacy);
        expect(legacy).not.toHaveProperty("reviewAssist");
    });
});
