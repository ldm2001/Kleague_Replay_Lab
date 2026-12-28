// 점수가 오르지 않은 득점의 공개 규칙 테스트
import { describe, expect, it } from "vitest";
import type { CandidateSnapshot } from "@replay/application";
import { scoreboardData, type Scoreboard } from "@replay/shared-types";
import { publicAnalysis } from "../../src/application/use-cases/status/report";
import { mediaView } from "../../src/application/use-cases/status/view";
import { scoreboard, unseenboard } from "../fixtures/scoreboard";
import { candidateSnapshot, mediaSnapshot } from "../fixtures/status";

// 시험 분석에 함께 저장하는 값 정의
type Stored = Readonly<{
    // 저장된 점수판 관측
    board?: unknown;
    // 등록된 원본 여부
    known?: boolean;
    // 증거를 연결하지 않을 후보 식별자 목록
    bare?: readonly string[];
    // 자동 처리 산출물의 처리 버전
    version?: string | null;
}>;

// 검증된 경기 문맥에 연결되는 시험 영상 해시 준비
const SOURCE = "2242f5fc1b0e61e7b6ef9e184aab7ef4ff3dc13bfc9e03f9a16ab0e015b00857";
// 그라운드 열점 후보의 사유 목록 준비
const HOTSPOT = ["PITCH_HOTSPOT", "PITCH_HOTSPOT_BALL_DUEL", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"];
// 동시 근접이 측정되어 근접 경합으로 구분되는 장면 지표 준비
const METRIC = {
    obsCount: 7,
    hypCount: 0,
    minMs: 101000,
    maxMs: 104000,
    minGap: 0,
    minWrist: 14,
    minElbow: 88,
    maxTilt: 23,
    maxSpeed: 230,
    minBallDist: 30.5,
    maxBallDeflect: null,
    avgHeight: 125.2,
    maxCompSpeed: 200,
    minWristRatio: 0.14,
    minPitchDistM: 0.71,
    minBoxMarginM: 9.2,
    closeContactFrames: 2,
    contactFallFrames: 0,
    contactMinPitchDistM: 0.71,
    contactMaxTilt: null,
    contactMinMs: 103000,
    contactMaxMs: 103200,
    contactBoxMarginM: null
};

// 근접 경합으로 구분되는 열점 후보 구성
const duel = (changes: Partial<CandidateSnapshot> = {}): CandidateSnapshot =>
    candidateSnapshot({
        id: "cand-duel",
        category: "FOUL_CANDIDATE",
        startMs: 100000,
        endMs: 106000,
        anchorMs: 105000,
        signalScore: 0.8,
        cameraSufficiency: "HIGH",
        reasons: HOTSPOT,
        whistleMs: null,
        whistleCount: 0,
        sceneMetric: METRIC,
        ...changes
    });

// 시작 시각에 맞춰 근접 시각을 옮긴 여섯 초 길이 경합 후보 구성
const bout = (startMs: number, changes: Partial<CandidateSnapshot> = {}): CandidateSnapshot =>
    duel({
        id: `cand-${startMs}`,
        startMs,
        endMs: startMs + 6000,
        anchorMs: startMs + 5000,
        sceneMetric: { ...METRIC, contactMinMs: startMs + 3000, contactMaxMs: startMs + 3200 },
        ...changes
    });

// 끝나기 삼 초 전부터 이 초 동안 득점 표시가 나온 후보 구성
const goal = (startMs: number, endMs: number, id = "cand-goal"): CandidateSnapshot =>
    candidateSnapshot({
        id,
        category: "GOAL_INCIDENT",
        startMs,
        endMs,
        anchorMs: endMs - 3000,
        signalScore: 0.9,
        cameraSufficiency: "HIGH",
        reasons: ["GOAL_GRAPHIC"],
        whistleCount: 0,
        broadcastCue: {
            kind: "GOAL_GRAPHIC",
            method: "broadcast-goal-glyphs-v1",
            startMs: endMs - 3000,
            endMs: endMs - 1000,
            evidenceTimestampsMs: [endMs - 3000, endMs - 2000]
        }
    });

// 득점 표시 직전까지 보이고 십사 초 뒤 돌아온 점수판 관측 구성
const board = (endMs: number, ...changes: readonly (readonly [number, boolean])[]): Scoreboard =>
    scoreboard({
        // 득점 표시를 사이에 둔 점수판 구간 두 개
        spans: [
            { startMs: 0, endMs: endMs - 3500 },
            { startMs: endMs + 13000, endMs: 900000 }
        ],
        // 점수 칸 위치를 확인하는 앞선 변화와 지정한 변화 목록
        changes: [
            { atMs: 20000, cell: "LEFT", restores: false },
            ...changes.map(([atMs, restores]) => ({ atMs, cell: "LEFT" as const, restores }))
        ]
    });

// 득점 표시 뒤 점수가 그대로인 점수판 관측 구성
const kept = (endMs: number): Scoreboard => board(endMs);

// 득점 표시 뒤 점수가 오른 점수판 관측 구성
const advanced = (endMs: number): Scoreboard => board(endMs, [endMs + 14000, false]);

// 득점 표시 뒤 점수가 올랐다가 되돌아간 점수판 관측 구성
const reverted = (endMs: number): Scoreboard =>
    board(endMs, [endMs + 14000, false], [endMs + 44000, true]);

// 저장 원자료를 변환한 내부 화면 모델 구성
const viewed = (candidates: readonly CandidateSnapshot[], stored: Stored = {}) => {
    // 후보 순번을 붙인 저장 원자료 준비
    const numbered = candidates.map((item, order) => ({ ...item, index: order + 1 }));
    const version = stored.version === undefined ? "video-local-observers-av-v1" : stored.version;
    return mediaView({
        ...mediaSnapshot({
            status: "COMPLETED",
            pipelineVersion: version,
            candidates: numbered,
            // 제외 목록에 없는 후보에만 재생 증거 연결
            evidence: numbered
                .filter((item) => !stored.bare?.includes(item.id))
                .map((item) => ({
                    evidenceId: `ev-${item.index}`,
                    candidateIndex: item.index,
                    kind: "CLIP" as const,
                    objectKey: `evidence/${item.index}.mp4`,
                    contentSha256: "a".repeat(64),
                    startMs: item.startMs,
                    endMs: item.endMs
                })),
            // 관측이 없는 저장 원자료는 필드 자체를 생략
            ...(stored.board === undefined
                ? {}
                : { scoreboard: stored.board as Scoreboard | null })
        }),
        sourceSha256: stored.known === false ? "0".repeat(64) : SOURCE
    }).analysis!;
};

// 저장 원자료와 화면 모델 변환을 거친 공개 응답 구성
const published = (
    candidates: readonly CandidateSnapshot[],
    stored: Stored = {},
    open?: boolean
) => {
    const view = viewed(candidates, stored);
    // 지정값이 없으면 운영 경로와 같은 기본 공개 범위 적용
    return open === undefined ? publicAnalysis(view) : publicAnalysis(view, open);
};

// 공개 응답의 검토 장면 목록 읽음
const scenes = (candidates: readonly CandidateSnapshot[], stored: Stored = {}, open?: boolean) =>
    published(candidates, stored, open).reviewAssist!.reviewScenes;

// 공개 응답의 검토 장면 식별자 목록 읽음
const ids = (candidates: readonly CandidateSnapshot[], stored: Stored = {}, open?: boolean) =>
    scenes(candidates, stored, open).map((item) => item.id);

describe("score cue publication", () => {
    // 완료된 득점 하나의 점수 표시 관측 읽음
    const cue = (value: unknown, open?: boolean) =>
        published([goal(70000, 90000)], { board: value }, open).candidates[0]!.scoreCue;

    it("uses valid boards in this file", () => {
        // 저장 전 검사를 통과하는 시험 관측인지 확인
        for (const value of [kept(90000), advanced(90000), reverted(90000), unseenboard()]) {
            expect(scoreboardData(value)).toBe(true);
        }
    });

    it("marks a completed goal whose score stayed", () => {
        const result = published([goal(70000, 90000)], { board: kept(90000) });
        // 완료된 득점 범위 평가를 유지한 채 점수 표시 관측 추가 확인
        expect(result.candidates[0]).toMatchObject({
            varScopeEvaluation: { topic: "GOAL_RELATED", status: "COMPLETED" },
            scoreCue: { state: "KEPT", basis: "SCORE_BUG", atMs: 103000 }
        });
        // 완료 장면은 검토 장면으로 중복 공개하지 않음 확인
        expect(result.reviewAssist!.reviewScenes).toEqual([]);
    });

    it("marks a completed goal whose score went back", () => {
        // 점수가 되돌아간 시각을 확인 시각으로 공개 확인
        expect(cue(reverted(90000))).toEqual({
            state: "REVERTED",
            basis: "SCORE_BUG",
            atMs: 134000
        });
    });

    it("reads the result graphic after the scene end", () => {
        // 점수판이 돌아오지 않고 결과 표시만 남은 마지막 득점 관측 준비
        const value = scoreboard({
            spans: [{ startMs: 0, endMs: 86500 }],
            changes: [{ atMs: 20000, cell: "LEFT", restores: false }],
            result: { startMs: 120000, endMs: 124000, sameAsLast: true }
        });
        // 장면이 끝난 뒤에 있는 결과 표시 시각 공개 확인
        expect(cue(value)).toEqual({ state: "KEPT", basis: "RESULT_GRAPHIC", atMs: 120000 });
    });

    it.each([
        ["raised score", advanced(90000)],
        ["unseen board", unseenboard()],
        ["empty column", null],
        ["missing column", undefined],
        ["broken value", { ...kept(90000), spans: [] }]
    ])("hides the score cue for a %s", (_name, value) => {
        const result = published([goal(70000, 90000)], { board: value });
        // 오른 점수와 관측되지 않은 점수의 표시 없음 확인
        expect(result.candidates).toHaveLength(1);
        expect(result.candidates[0]).not.toHaveProperty("scoreCue");
        expect(result.reviewAssist!.reviewScenes).toEqual([]);
    });

    it("keeps the cue on completed goals while scenes are closed", () => {
        // 검토 장면이 닫혀도 완료된 득점의 관측 유지 확인
        expect(cue(kept(90000), false)?.state).toBe("KEPT");
        expect(ids([goal(70000, 90000)], { board: kept(90000), known: false }, false)).toEqual([]);
    });

    it("hides the stored board in public responses", () => {
        const pool = [goal(70000, 90000), duel()];
        // 등록 여부와 무관하게 내부 관측 원자료 비공개 확인
        for (const known of [true, false]) {
            const text = JSON.stringify(published(pool, { board: kept(90000), known }));
            expect(text).not.toContain("broadcast-scoreboard-v1");
            expect(text).not.toContain("spans");
        }
        // 자동 처리 이전 이력에는 점수판 관측을 싣지 않음 확인
        const old = published(pool, { board: kept(90000), version: null });
        expect(JSON.stringify(old)).not.toContain("broadcast-scoreboard-v1");
        expect(JSON.stringify(old)).not.toContain("scoreCue");
    });
});

describe("goal review scene", () => {
    it("shows an uncompleted goal whose score stayed", () => {
        const result = published([goal(70000, 90000)], { board: kept(90000), known: false });
        // 규정 평가가 없는 득점을 검토 장면으로만 공개 확인
        expect(result.candidates).toEqual([]);
        expect(result.reviewAssist!.reviewScenes).toHaveLength(1);
        expect(result.reviewAssist!.reviewScenes[0]).toMatchObject({
            id: "cand-goal",
            kind: "GOAL_REVIEW",
            title: "득점 표시 뒤 점수 변화 없음",
            summary:
                "GOAL 표시가 나온 뒤 방송 점수 표시가 오르지 않은 구간입니다. 득점 취소 여부와 사유는 확인되지 않았으므로 영상을 보며 직접 확인하세요",
            startMs: 70000,
            endMs: 90000,
            scoreCue: { state: "KEPT", basis: "SCORE_BUG", atMs: 103000 }
        });
    });

    it("shows an uncompleted goal whose score went back", () => {
        // 되돌아간 점수에 맞는 장면 이름과 안내 확인
        expect(
            scenes([goal(70000, 90000)], { board: reverted(90000), known: false })[0]
        ).toMatchObject({
            kind: "GOAL_REVIEW",
            title: "득점 표시 뒤 점수 되돌아감",
            summary:
                "GOAL 표시 뒤 방송 점수 표시가 올랐다가 되돌아간 구간입니다. 득점 취소 여부와 사유는 확인되지 않았으므로 영상을 보며 직접 확인하세요",
            scoreCue: { state: "REVERTED", basis: "SCORE_BUG", atMs: 134000 }
        });
    });

    it.each([
        ["raised score", advanced(90000)],
        ["unseen board", unseenboard()],
        ["broken value", { ...kept(90000), spans: [] }]
    ])("keeps the scene list for a %s", (_name, value) => {
        const pool = [goal(70000, 90000), duel()];
        // 점수판 저장 전과 같은 장면 목록 유지 확인
        expect(scenes(pool, { board: value, known: false })).toEqual(
            scenes(pool, { known: false })
        );
    });

    it("splits by completion inside a registered video", () => {
        const view = viewed([goal(70000, 90000)], { board: kept(90000) });
        // 등록된 원본에서도 규정 평가가 없는 득점은 검토 장면으로 공개 확인
        const open = publicAnalysis({
            ...view,
            candidates: view.candidates.map((item) => ({ ...item, varScopeEvaluation: null }))
        });
        expect(open.candidates).toEqual([]);
        expect(open.reviewAssist!.reviewScenes.map((item) => item.kind)).toEqual(["GOAL_REVIEW"]);
    });

    it("ends the reading at a later goal without evidence", () => {
        const pool = [goal(70000, 90000), goal(110000, 130000, "cand-next")];
        // 두 번째 득점 표시 앞뒤로 보인 점수판과 그 뒤 점수 변화 준비
        const value = scoreboard({
            spans: [
                { startMs: 0, endMs: 86500 },
                { startMs: 103000, endMs: 126500 },
                { startMs: 143000, endMs: 900000 }
            ],
            changes: [
                { atMs: 20000, cell: "LEFT", restores: false },
                { atMs: 144000, cell: "LEFT", restores: false }
            ]
        });
        // 증거 없는 뒤 득점의 변화가 앞 득점의 점수로 읽히지 않음 확인
        for (const bare of [[], ["cand-next"]]) {
            const list = scenes(pool, { board: value, known: false, bare });
            expect(list.find((item) => item.id === "cand-goal")?.kind).toBe("GOAL_REVIEW");
            expect(list.find((item) => item.id === "cand-next")?.kind).not.toBe("GOAL_REVIEW");
        }
    });

    it("stays in a full list of scenes", () => {
        // 상한을 채우는 경합 열두 개와 점수가 그대로인 득점 준비
        const pool = Array.from({ length: 12 }, (_, order) => bout(200000 + order * 20000));
        const list = ids([...pool, goal(70000, 90000)], { board: kept(90000), known: false });
        // 득점 장면을 앞세우고 가장 뒤 경합 제외 확인
        expect(list).toHaveLength(12);
        expect(list[0]).toBe("cand-goal");
        expect(list).not.toContain("cand-420000");
    });
});

describe("goal exclusion without a score increase", () => {
    // 득점 시작 뒤에 판단된 여섯 초 길이 겹침 장면 준비
    const crossed = [duel(), goal(102500, 122500)];
    // 득점 표시가 끝난 뒤 십오 초 안에 시작한 장면 준비
    const replay = [duel(), goal(70000, 90000)];

    it("keeps a scene crossing the goal range", () => {
        // 점수가 오른 득점과 관측 없는 득점은 기존 제외 유지 확인
        expect(ids(crossed, { board: advanced(122500) })).toEqual([]);
        expect(ids(crossed)).toEqual([]);
        // 점수가 오르지 않은 득점과 겹친 장면 유지 확인
        expect(ids(crossed, { board: kept(122500) })).toEqual(["cand-duel"]);
        expect(ids(crossed, { board: reverted(122500) })).toEqual(["cand-duel"]);
    });

    it("keeps a scene after the goal graphic", () => {
        // 점수가 오른 득점과 관측 없는 득점은 기존 리플레이 제외 유지 확인
        expect(ids(replay, { board: advanced(90000) })).toEqual([]);
        expect(ids(replay)).toEqual([]);
        // 점수가 오르지 않은 득점 뒤에 이어지는 장면 유지 확인
        expect(ids(replay, { board: kept(90000) })).toEqual(["cand-duel"]);
        expect(ids(replay, { board: reverted(90000) })).toEqual(["cand-duel"]);
    });

    it("keeps the goal mark of a crossing scene", () => {
        // 제외 규칙에서 빠진 득점도 직전 전개 표시에는 계속 사용 확인
        expect(scenes(crossed, { board: kept(122500) })[0]?.cues?.nearGoal).toBe(true);
    });
});

describe("goal scene representative", () => {
    // 득점 구간에 통째로 들어가는 경합 장면 준비
    const inside = duel();
    // 여섯 초 가운데 절반만 득점 구간과 겹치는 경합 장면 준비
    const beside = bout(87000);

    it.each([
        ["completed", true],
        ["uncompleted", false]
    ])("merges a duel into a %s goal", (_name, known) => {
        const list = ids([inside, goal(90000, 110000)], { board: kept(110000), known });
        // 득점 장면과 같은 구간의 경합 중복 제외 확인
        expect(list).toEqual(known ? [] : ["cand-goal"]);
        // 일부만 겹치는 경합의 별도 장면 유지 확인
        expect(
            ids([beside, goal(90000, 110000)], { board: kept(110000), known })
        ).toContain("cand-87000");
    });

    it("keeps a whistled scene inside the goal", () => {
        const stopped = duel({
            reasons: ["WHISTLE_CUE"],
            whistleMs: 103000,
            whistleCount: 1,
            sceneMetric: null
        });
        // 휘슬 장면은 득점 장면에 합치지 않음 확인
        expect(
            scenes([stopped, goal(90000, 110000)], { board: kept(110000) }).map((item) => [
                item.id,
                item.kind
            ])
        ).toEqual([["cand-duel", "WHISTLE_STOP"]]);
    });
});

describe("live evidence order", () => {
    // 이십 초 간격으로 이어지는 경합 열세 개 준비
    const pool = Array.from({ length: 13 }, (_, order) => bout(200000 + order * 20000));
    // 첫 경합에만 점수판이 없는 관측 준비
    const late = scoreboard({
        spans: [{ startMs: 210000, endMs: 900000 }],
        changes: [{ atMs: 220000, cell: "LEFT", restores: false }]
    });

    it("drops a scene without the scoreboard first", () => {
        // 관측이 없으면 가장 뒤 장면 제외 유지 확인
        expect(ids(pool)).not.toContain("cand-440000");
        expect(ids(pool, { board: unseenboard() })).toEqual(ids(pool));
        // 관측이 있으면 점수판이 보이지 않은 장면을 먼저 제외 확인
        const list = ids(pool, { board: late });
        expect(list).toHaveLength(12);
        expect(list).not.toContain("cand-200000");
        expect(list).toContain("cand-440000");
    });

    it("keeps every scene under the limit", () => {
        // 상한 안에서는 점수판이 보이지 않은 장면도 그대로 유지 확인
        const short = pool.slice(0, 5);
        expect(scenes(short, { board: late })).toEqual(scenes(short));
    });

    it("keeps the scene kind order ahead of the scoreboard", () => {
        // 점수판이 보인 움직임 후보와 보이지 않은 경합의 순서 비교 준비
        const motion = bout(460000, { reasons: ["motion-spike"], sceneMetric: null });
        const list = ids([...pool.slice(0, 12), motion], { board: late });
        // 근거가 없는 경합도 움직임 후보보다 먼저 유지 확인
        expect(list).toContain("cand-200000");
        expect(list).not.toContain("cand-460000");
    });
});
