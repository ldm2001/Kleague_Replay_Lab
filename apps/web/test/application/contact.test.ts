// 접촉 지표 승격과 득점 겹침 규칙 테스트
import { describe, expect, it } from "vitest";
import type { CandidateSnapshot } from "@replay/application";
import { publicAnalysis } from "../../src/application/use-cases/status/report";
import { mediaView } from "../../src/application/use-cases/status/view";
import { candidateSnapshot, mediaSnapshot } from "../fixtures/status";

// 시험 후보에서 바꾸는 장면 지표 항목
type MetricChange = Partial<NonNullable<CandidateSnapshot["sceneMetric"]>>;

// 검증된 경기 문맥에 연결되는 시험 영상 해시 준비
const SOURCE = "2242f5fc1b0e61e7b6ef9e184aab7ef4ff3dc13bfc9e03f9a16ab0e015b00857";
// 그라운드 열점 후보의 사유 목록 준비
const HOTSPOT = ["PITCH_HOTSPOT", "PITCH_HOTSPOT_BALL_DUEL", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"];
// 동시 근접 표본이 없는 기존 장면 지표 준비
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
    closeContactFrames: 0,
    contactFallFrames: 0,
    contactMinPitchDistM: null,
    contactMaxTilt: null,
    contactMinMs: null,
    contactMaxMs: null,
    contactBoxMarginM: null
};
// 이월 행이 더해져 동시 근접 표본이 생긴 접촉 지표 준비
const CONTACT = {
    closeContactFrames: 3,
    contactFallFrames: 0,
    contactMinMs: 102000,
    contactMaxMs: 102400,
    minPitchDistM: 0.42
};
// 이월 행이 더해져도 동시 근접 표본이 없는 접촉 지표 준비
const EMPTY = {
    closeContactFrames: 0,
    contactFallFrames: 0,
    contactMinMs: null,
    contactMaxMs: null,
    minPitchDistM: null
};

// 기존 지표만으로는 움직임으로 구분되는 열점 후보 구성
const hotspot = (changes: Partial<CandidateSnapshot> = {}): CandidateSnapshot =>
    candidateSnapshot({
        id: "cand-hot",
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
        contactMetric: CONTACT,
        ...changes
    });

// 기존 지표만으로 근접 경합으로 구분되는 열점 후보 구성
const duel = (changes: Partial<CandidateSnapshot> = {}): CandidateSnapshot =>
    hotspot({
        id: "cand-duel",
        sceneMetric: {
            ...METRIC,
            closeContactFrames: 2,
            contactMinPitchDistM: 0.71,
            contactMinMs: 103000,
            contactMaxMs: 103200
        },
        ...changes
    });

// 나란히 달린 쌍에 잡기 표지만 붙고 막힘과 넘어짐과 휘슬이 모두 없는 열점 후보 구성
const held = (
    metric: MetricChange = {},
    changes: Partial<CandidateSnapshot> = {}
): CandidateSnapshot =>
    hotspot({
        id: "cand-hold",
        episodeReasons: [...HOTSPOT, "HOLDING_EPISODE_DETECTED"],
        contactMetric: EMPTY,
        sceneMetric: {
            ...METRIC,
            hypCount: 17,
            hypCloseFrames: 13,
            hypDurationMs: 1602,
            hypMinMs: 102000,
            hypMaxMs: 103602,
            hypMaxTilt: 18.2,
            hypSpeedRatio: 1.8,
            holdImpededFrames: 0,
            holdFallFrames: 0,
            holdWhistleMs: null,
            holdPitchDistM: 0.42,
            ...metric
        },
        ...changes
    });

// 득점 그래픽이 확인되어 평가가 완료되는 득점 후보 구성
const goal = (
    startMs: number,
    endMs: number,
    changes: Partial<CandidateSnapshot> = {}
): CandidateSnapshot =>
    candidateSnapshot({
        id: `cand-goal-${startMs}`,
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
        },
        ...changes
    });

// 저장 원자료를 변환한 내부 화면 모델 구성
const viewed = (candidates: readonly CandidateSnapshot[]) => {
    // 후보 순번과 재생 증거를 붙인 저장 원자료 준비
    const numbered = candidates.map((item, order) => ({ ...item, index: order + 1 }));
    const stored = {
        ...mediaSnapshot({
            status: "COMPLETED",
            pipelineVersion: "video-local-observers-av-v1",
            candidates: numbered,
            evidence: numbered.map((item) => ({
                evidenceId: `ev-${item.index}`,
                candidateIndex: item.index,
                kind: "CLIP" as const,
                objectKey: `evidence/${item.index}.mp4`,
                contentSha256: "a".repeat(64),
                startMs: item.startMs,
                endMs: item.endMs
            }))
        }),
        sourceSha256: SOURCE
    };
    return mediaView(stored).analysis!;
};

// 저장 원자료와 화면 모델 변환을 거친 공개 응답 구성
const published = (candidates: readonly CandidateSnapshot[], open?: boolean) => {
    const view = viewed(candidates);
    // 지정값이 없으면 운영 경로와 같은 기본 공개 범위 적용
    return open === undefined ? publicAnalysis(view) : publicAnalysis(view, open);
};

// 공개 응답의 검토 장면 목록 읽음
const scenes = (candidates: readonly CandidateSnapshot[], open?: boolean) =>
    published(candidates, open).reviewAssist!.reviewScenes;

// 검토 장면의 식별자와 구분 짝 읽음
const kinds = (candidates: readonly CandidateSnapshot[], open?: boolean) =>
    scenes(candidates, open).map((item) => [item.id, item.kind]);

describe("contact metric promotion", () => {
    it("raises a hotspot scene by two close frames", () => {
        // 접촉 지표가 없으면 움직임이고 두 표본 이상이면 근접 경합으로 승격 확인
        const single = { ...CONTACT, closeContactFrames: 1 };
        const pair = { ...CONTACT, closeContactFrames: 2 };
        expect(kinds([hotspot({ contactMetric: null })])).toEqual([["cand-hot", "MOTION_REVIEW"]]);
        expect(kinds([hotspot({ contactMetric: single })])).toEqual([
            ["cand-hot", "MOTION_REVIEW"]
        ]);
        expect(kinds([hotspot({ contactMetric: pair })])).toEqual([["cand-hot", "DUEL_CONTACT"]]);
    });

    it("raises a hotspot scene by two fall frames", () => {
        // 근접 표본이 하나여도 넘어짐 표본이 둘 이상이면 승격 확인
        const contact = { ...CONTACT, closeContactFrames: 1 };
        expect(
            kinds([hotspot({ contactMetric: { ...contact, contactFallFrames: 1 } })])
        ).toEqual([["cand-hot", "MOTION_REVIEW"]]);
        expect(
            kinds([hotspot({ contactMetric: { ...contact, contactFallFrames: 2 } })])
        ).toEqual([["cand-hot", "DUEL_CONTACT"]]);
    });

    it("raises a hotspot scene without a stored scene metric", () => {
        // 기존 행이 하나도 없는 열점 후보도 다섯 값만으로 같은 구분 적용 확인
        const bare = { reasons: ["PITCH_HOTSPOT_FALL"], sceneMetric: null };
        expect(kinds([hotspot({ ...bare, contactMetric: EMPTY })])).toEqual([
            ["cand-hot", "MOTION_REVIEW"]
        ]);
        expect(kinds([hotspot({ ...bare, contactMetric: CONTACT })])).toEqual([
            ["cand-hot", "DUEL_CONTACT"]
        ]);
        // 기존 행이 없으므로 관측 수 문구 비표시 확인
        expect(scenes([hotspot(bare)])[0]?.cues).not.toHaveProperty("frameCount");
    });

    it("keeps the stored far distance for an empty contact distance", () => {
        // 접촉 지표의 거리가 비면 기존 원거리 유지와 실측이 있으면 대체 확인
        const sceneMetric = { ...METRIC, minPitchDistM: 3.28 };
        expect(
            kinds([hotspot({ sceneMetric, contactMetric: { ...CONTACT, minPitchDistM: null } })])
        ).toEqual([["cand-hot", "MOTION_REVIEW"]]);
        expect(kinds([hotspot({ sceneMetric })])).toEqual([["cand-hot", "DUEL_CONTACT"]]);
    });

    it("leaves a motion candidate outside hotspots unchanged", () => {
        // 거리 대체만으로 근접 경합이 될 수 있는 일반 후보의 승격 차단 확인
        const candidate = hotspot({
            reasons: ["LOCAL_OBSERVER_EVIDENCE_REQUIRED"],
            sceneMetric: { ...METRIC, avgHeight: null, minPitchDistM: 3.28 }
        });
        expect(kinds([candidate])).toEqual([["cand-hot", "MOTION_REVIEW"]]);
    });

    it("reads the raised scene text from the five contact values", () => {
        // 승격 장면의 시각과 거리는 접촉 지표이고 나머지는 기존 지표인지 확인
        const [scene] = scenes([hotspot()]);
        expect(scene?.focusMs).toBe(102000);
        expect(scene?.cues).toMatchObject({
            startMs: 102000,
            endMs: 102400,
            durationMs: 400,
            pitchDistanceM: 0.4,
            frameCount: 7,
            ballNearby: true,
            boxMarginM: 9.2
        });
        // 이월 표본에서 읽지 않는 기울기와 넘어짐 문구 비표시 확인
        expect(scene?.cues).not.toHaveProperty("torsoTiltDeg");
        expect(scene?.cues).not.toHaveProperty("fallDetected");
    });

    it("keeps today's scene content with a different contact metric", () => {
        // 지금도 표시되는 장면은 접촉 지표 값과 관계없이 같은 내용 확인
        const [plain] = scenes([duel({ contactMetric: null })]);
        const [joined] = scenes([duel()]);
        expect(plain).toMatchObject({ kind: "DUEL_CONTACT", focusMs: 103000 });
        expect(joined).toEqual(plain);
    });

    it("adds no action label to an unproven tackle reason", () => {
        // 기존 지표가 태클 기준에 못 미치는 후보에 접촉 지표만으로 동작 표지가 생기지 않는지 확인
        const reasons = [...HOTSPOT, "TACKLE_EPISODE_DETECTED"];
        const [scene] = scenes([hotspot({ episodeReasons: reasons })]);
        expect(scene?.kind).toBe("DUEL_CONTACT");
        expect(scene?.cues).not.toHaveProperty("actions");
    });

    it("keeps an analysis without carried rows unchanged", () => {
        // 이월 행이 없으면 접촉 지표가 기존 값을 넘지 못해 결과가 같은지 확인
        const same = {
            closeContactFrames: 0,
            contactFallFrames: 0,
            contactMinMs: null,
            contactMaxMs: null,
            minPitchDistM: 0.71
        };
        expect(published([hotspot({ contactMetric: same }), duel()])).toEqual(
            published([hotspot({ contactMetric: null }), duel()])
        );
    });

    it("hides the contact metric in the public response", () => {
        // 완료 후보의 화면 모델에 접촉 지표가 실려도 공개 응답에서 제거되는지 확인
        const view = viewed([goal(200000, 220000), hotspot({ contactMetric: CONTACT })]);
        const output = publicAnalysis({
            ...view,
            candidates: view.candidates.map((item) => ({ ...item, contactMetric: CONTACT }))
        });
        expect(output.candidates).toHaveLength(1);
        expect(output.candidates[0]).not.toHaveProperty("contactMetric");
        expect(JSON.stringify(output)).not.toContain("closeContactFrames");
    });
});

describe("contact metric scene order", () => {
    // 서로 겹치지 않는 열두 개의 기존 근접 경합 후보 구성
    const today = Array.from({ length: 12 }, (_, order) =>
        duel({
            id: `cand-today-${order}`,
            startMs: 200000 + order * 10000,
            endMs: 206000 + order * 10000,
            anchorMs: 203000 + order * 10000
        })
    );
    // 관측 신호가 기존 후보보다 강한 승격 후보 구성
    const strong = hotspot({ sceneMetric: { ...METRIC, obsCount: 500 } });

    it("keeps today's twelve scenes ahead of a raised scene", () => {
        // 상한이 찬 화면에서 새 장면이 기존 장면을 밀어내지 않는지 확인
        const ids = scenes([strong, ...today]).map((item) => item.id);
        expect(ids).toEqual(today.map((item) => item.id));
    });

    it("puts a raised scene ahead of motion candidates", () => {
        // 남은 한 자리에 신호가 약한 승격 장면이 강한 움직임 후보보다 먼저 들어가는지 확인
        const motion = hotspot({
            id: "cand-motion",
            startMs: 80000,
            endMs: 86000,
            anchorMs: 83000,
            sceneMetric: { ...METRIC, obsCount: 900 },
            contactMetric: null
        });
        const ids = scenes([motion, hotspot(), ...today.slice(1)]).map((item) => item.id);
        expect(ids).toContain("cand-hot");
        expect(ids).not.toContain("cand-motion");
    });

    it("keeps today's scene over a stronger raised duplicate", () => {
        // 겹친 두 장면 가운데 신호가 강한 새 장면 대신 기존 장면 유지 확인
        const older = duel({ startMs: 100500, endMs: 106500 });
        expect(kinds([strong, older])).toEqual([["cand-duel", "DUEL_CONTACT"]]);
    });

    it("keeps the place of a removed duel for the named card", () => {
        // 득점 구간에 걸친 잡기 장면이 지워진 경합의 앞선 차례를 이어받는지 확인
        const named = held({ holdImpededFrames: 17 }, { whistleMs: 103000, whistleCount: 1 });
        const removed = duel({ startMs: 98500, endMs: 104500, anchorMs: 101000 });
        const shown = scenes([named, removed, goal(105000, 125000), ...today]);
        const ids = shown.map((item) => item.id);
        expect(ids).toContain("cand-hold");
        expect(ids).not.toContain("cand-duel");
    });
});

describe("goal overlap rule", () => {
    // 휘슬로 판단 시각이 정해지는 후보 구성
    const whistled = (whistleMs: number, changes: Partial<CandidateSnapshot> = {}) =>
        hotspot({ whistleMs, whistleCount: 1, contactMetric: null, ...changes });
    // 공개된 검토 장면의 식별자 목록 읽음
    const ids = (candidates: readonly CandidateSnapshot[], open?: boolean) =>
        scenes(candidates, open).map((item) => item.id);

    it("keeps a scene whistled before the goal range", () => {
        // 휘슬이 득점 구간보다 앞서고 접촉 근거가 없으면 휘슬 중단으로 유지하고 득점 직전 표지 제외 확인
        const [scene, ...rest] = scenes([whistled(103000), goal(105000, 125000)]);
        expect(rest).toEqual([]);
        expect(scene).toMatchObject({ id: "cand-hot", kind: "WHISTLE_STOP" });
        expect(scene?.cues).not.toHaveProperty("nearGoal");
    });

    it("keeps a scene first closed before the goal range", () => {
        // 휘슬이 없으면 첫 근접 시각이 앞선 후보 유지와 득점 직전 표지 유지 확인
        const [scene, ...rest] = scenes([hotspot(), goal(104000, 124000)]);
        expect(rest).toEqual([]);
        expect(scene).toMatchObject({ id: "cand-hot", cues: { nearGoal: true } });
    });

    it("drops a scene decided at or after the goal start", () => {
        // 판단 시각이 득점 구간 시작과 같거나 뒤인 후보 제외 확인
        expect(ids([whistled(104000), goal(104000, 124000)])).toEqual([]);
        expect(ids([whistled(105000), goal(104000, 124000)])).toEqual([]);
        const late = { ...CONTACT, contactMinMs: 104000, contactMaxMs: 104400 };
        expect(ids([hotspot({ contactMetric: late }), goal(104000, 124000)])).toEqual([]);
        // 시작보다 1밀리초 앞서면 유지 확인
        expect(ids([whistled(103999), goal(104000, 124000)])).toEqual(["cand-hot"]);
    });

    it("limits the shared range to half of the scene", () => {
        // 후보 6초 가운데 겹침 3초는 유지하고 3초를 넘으면 제외 확인
        expect(ids([whistled(101000), goal(103000, 123000)])).toEqual(["cand-hot"]);
        expect(ids([whistled(101000), goal(102999, 122999)])).toEqual([]);
    });

    it("drops a scene without a decision moment", () => {
        // 휘슬도 근접 표본도 없는 후보와 접촉 지표가 없는 후보 제외 확인
        expect(ids([hotspot({ contactMetric: EMPTY }), goal(105000, 125000)])).toEqual([]);
        expect(ids([hotspot({ contactMetric: null }), goal(105000, 125000)])).toEqual([]);
    });

    it("compares the moment with every crossed goal range", () => {
        // 겹친 모든 득점 구간보다 앞선 후보만 유지 확인
        const long = { startMs: 100000, endMs: 124000 };
        const goals = [goal(112000, 122000), goal(123000, 143000)];
        expect(ids([whistled(105000, long), ...goals])).toEqual(["cand-hot"]);
        expect(ids([whistled(122500, long), ...goals])).toEqual([]);
    });

    it("takes the whistle over an earlier contact", () => {
        // 근접이 앞서도 휘슬이 득점 구간 안이면 제외 확인
        const candidate = whistled(105000, { contactMetric: CONTACT });
        expect(ids([candidate, goal(104000, 124000)])).toEqual([]);
    });

    it("keeps a scene apart from goal ranges unchanged", () => {
        // 겹치지 않는 후보는 판단 시각이 없어도 그대로 표시 확인
        const candidate = hotspot({ contactMetric: null });
        expect(scenes([candidate, goal(106001, 126000)])).toEqual(scenes([candidate]));
    });

    it("reads the kept scene text from the five contact values", () => {
        // 지금 제외되던 근접 경합 후보를 유지할 때 시각과 거리를 접촉 지표에서 읽는지 확인
        const [scene] = scenes([duel(), goal(104000, 124000)]);
        expect(scene).toMatchObject({
            id: "cand-duel",
            kind: "DUEL_CONTACT",
            focusMs: 102000,
            cues: { startMs: 102000, endMs: 102400, frameCount: 7 }
        });
    });

    it("keeps a motion scene in the motion kind", () => {
        // 유지 조건만 채운 움직임 후보가 근접 경합으로 바뀌지 않는지 확인
        const single = { ...CONTACT, closeContactFrames: 1 };
        expect(kinds([hotspot({ contactMetric: single }), goal(104000, 124000)])).toEqual([
            ["cand-hot", "MOTION_REVIEW"]
        ]);
    });

    it("keeps today's twelve scenes ahead of a kept scene", () => {
        // 득점 구간과 겹쳐 새로 유지된 휘슬 장면이 기존 장면을 밀어내지 않는지 확인
        const today = Array.from({ length: 12 }, (_, order) =>
            duel({
                id: `cand-today-${order}`,
                startMs: 200000 + order * 10000,
                endMs: 206000 + order * 10000,
                anchorMs: 203000 + order * 10000
            })
        );
        expect(ids([whistled(103000), goal(105000, 125000), ...today])).toEqual(
            today.map((item) => item.id)
        );
    });

    it("keeps every crossed scene while goal play is open", () => {
        // 득점 전개 공개 상태에서는 겹친 후보를 모두 유지하고 기존 지표 내용 유지 확인
        const crossed = [
            hotspot({ contactMetric: null }),
            duel({ startMs: 110000, endMs: 116000, anchorMs: 113000 })
        ];
        const shown = scenes([...crossed, goal(104000, 124000)], true);
        expect(shown.map((item) => item.id)).toEqual(["cand-hot", "cand-duel"]);
        // 접촉 지표의 첫 근접 대신 기존 지표의 첫 근접 시각 유지 확인
        expect(shown[1]?.cues?.startMs).toBe(103000);
    });

    it("ignores a goal after the whistle for the goal mark", () => {
        // 짧은 꼬리 겹침은 제외하고 충분한 겹침이 있는 득점 중 휘슬 이전 득점만 직전 전개에서 제외 확인
        const mark = (whistleMs: number, startMs = 102000) =>
            scenes([whistled(whistleMs), goal(startMs, 124000)], true)[0]?.cues?.nearGoal;
        expect(mark(101999)).toBeUndefined();
        expect(mark(102000)).toBe(true);
        expect(mark(105000)).toBe(true);
        // 2초 꼬리 겹침만 있는 장면은 직전 전개 표지에서 제외 확인
        expect(mark(104000, 104000)).toBeUndefined();
    });

    it("drops a goal replay after the goal graphic", () => {
        // 득점 구간과 겹치지 않아도 그래픽 뒤 15초 안에 시작한 장면 제외 확인
        expect(ids([duel(), goal(70000, 90000)])).toEqual([]);
        expect(ids([hotspot({ contactMetric: null }), goal(70000, 90000)])).toEqual([]);
        // 그래픽 끝에서 15초가 되는 시각까지 제외하고 1밀리초 뒤부터 유지 확인
        expect(ids([duel(), goal(66000, 86000)])).toEqual([]);
        expect(ids([duel(), goal(65999, 85999)])).toEqual(["cand-duel"]);
    });

    it("keeps a whistled scene after the goal graphic", () => {
        // 득점 취소나 실제 중단일 수 있는 휘슬 장면 유지 확인
        expect(ids([whistled(103000), goal(70000, 90000)])).toEqual(["cand-hot"]);
        // 휘슬 시각 없이 휘슬 사유만 저장된 장면도 유지 확인
        const reasons = [...HOTSPOT, "WHISTLE_CUE"];
        expect(ids([duel({ reasons }), goal(70000, 90000)])).toEqual(["cand-duel"]);
    });

    it("keeps a goal replay while goal play is open", () => {
        // 득점 전개 공개 상태에서는 그래픽 뒤 장면도 그대로 유지 확인
        expect(ids([duel(), goal(70000, 90000)], true)).toEqual(["cand-duel"]);
    });
});

describe("tackle label evidence", () => {
    // 표지가 붙은 쌍은 느리고 다른 선수들은 빠른 태클 가설 후보 구성
    const labelled = (reason: string, changes: MetricChange = {}) =>
        duel({
            episodeReasons: [...HOTSPOT, reason],
            sceneMetric: {
                ...METRIC,
                maxTilt: 75,
                maxCompSpeed: 900,
                closeContactFrames: 2,
                contactMinPitchDistM: 0.71,
                contactMinMs: 103000,
                contactMaxMs: 103200,
                hypCount: 5,
                hypCloseFrames: 5,
                hypDurationMs: 400,
                hypMinMs: 102000,
                hypMaxMs: 102400,
                hypMaxTilt: 45,
                hypSpeedRatio: 0.8,
                ...changes
            }
        });
    // 태클 가설 후보의 공개 장면 읽음
    const tackle = (changes: MetricChange = {}) =>
        scenes([labelled("TACKLE_EPISODE_DETECTED", changes)])[0];

    it("names a tackle with the ball beside its own pair", () => {
        // 표지가 붙은 쌍의 발 근처에서 공이 측정된 장면만 태클 이름 유지 확인
        expect(tackle({ hypMinBallDist: 40 })).toMatchObject({
            kind: "TACKLE_REVIEW",
            cues: { actions: ["TACKLE"], ballNearby: true }
        });
    });

    it("drops the tackle name without the ball beside its own pair", () => {
        // 다른 선수 옆의 공과 큰 기울기만으로 태클 이름이 붙지 않는지 확인
        for (const hypMinBallDist of [91, 473, null]) {
            const scene = tackle({ hypMinBallDist });
            expect(scene?.kind).toBe("DUEL_CONTACT");
            expect(scene?.cues).not.toHaveProperty("actions");
        }
    });

    it("keeps today's tackle name without the pair's ball value", () => {
        // 쌍의 공 거리를 싣지 않은 이전 자료는 기존 기준 그대로 적용 확인
        expect(tackle()?.kind).toBe("TACKLE_REVIEW");
    });

    it("reads the speed text from the labelled pair", () => {
        // 다른 선수의 빠른 이동이 표지가 붙은 쌍의 고속 문구가 되지 않는지 확인
        expect(tackle({ hypMinBallDist: 40 })?.cues?.fastMotion).toBe(false);
        expect(tackle({ hypMinBallDist: 40, hypSpeedRatio: 1.5 })?.cues?.fastMotion).toBe(true);
    });

    it("reads the ball text from the labelled pair", () => {
        // 다른 선수 옆의 공이 잡기 장면의 공 근접 문구가 되지 않는지 확인
        const cues = (hypMinBallDist: number | null) =>
            scenes([
                labelled("HOLDING_EPISODE_DETECTED", { hypMinBallDist, holdImpededFrames: 5 })
            ])[0]?.cues;
        expect(cues(40)).toMatchObject({ actions: ["HOLDING"], ballNearby: true });
        expect(cues(900)).toMatchObject({ actions: ["HOLDING"], ballNearby: false });
        // 공이 측정되지 않았으면 멀다고도 가깝다고도 표시하지 않는지 확인
        expect(cues(null)).toMatchObject({ actions: ["HOLDING"] });
        expect(cues(null)).not.toHaveProperty("ballNearby");
    });
});

describe("holding scene ground", () => {
    // 잡기 후보 한 건의 공개 장면 구분 읽음
    const kind = (metric: MetricChange = {}, changes: Partial<CandidateSnapshot> = {}) =>
        scenes([held(metric, changes)])[0]?.kind;

    it("hides a running pair without a block or a fall or a whistle", () => {
        // 나란히 달리며 패스한 쌍에 잡기 이름과 동작 문구가 붙지 않는지 확인
        expect(kind()).toBe("MOTION_REVIEW");
        expect(scenes([held()])[0]?.cues).not.toHaveProperty("actions");
    });

    it("shows a hold that blocked the opponent", () => {
        // 막힌 상대는 느려지므로 이동 속도 하한 없이 잡기 장면 유지 확인
        expect(kind({ holdImpededFrames: 17, hypSpeedRatio: 0.4 })).toBe("HOLDING_REVIEW");
        // 짧은 밀착은 막힘 기록이 있어도 잡기 장면에서 제외 확인
        expect(kind({ holdImpededFrames: 17, hypCloseFrames: 2 })).toBe("MOTION_REVIEW");
        expect(kind({ holdImpededFrames: 17, hypDurationMs: 299 })).toBe("MOTION_REVIEW");
    });

    it("shows a hold followed by two fall samples", () => {
        // 한 표본의 기울기는 자세 오차일 수 있어 두 표본부터 넘어짐으로 인정하는지 확인
        expect(kind({ holdFallFrames: 1 })).toBe("MOTION_REVIEW");
        expect(kind({ holdFallFrames: 2 })).toBe("HOLDING_REVIEW");
    });

    it("shows a hold followed by a whistle", () => {
        // 잡기 직후의 휘슬만 근거로 인정하고 후보 구간의 다른 휘슬은 제외 확인
        const early = { whistleMs: 101000, whistleCount: 1 };
        const after = { whistleMs: 104500, whistleCount: 1 };
        expect(kind({ holdWhistleMs: 104500 }, after)).toBe("HOLDING_REVIEW");
        expect(kind({ holdWhistleMs: null }, early)).toBe("WHISTLE_STOP");
        // 멈춰 선 쌍은 휘슬이 뒤따라도 잡기 장면에서 제외하고 휘슬 중단으로 분류 확인
        expect(kind({ holdWhistleMs: 104500, hypSpeedRatio: 0.28 }, after)).toBe("WHISTLE_STOP");
    });

    it("writes the whistle right after the hold on the card", () => {
        // 후보 구간의 앞선 휘슬 대신 잡기 직후 휘슬 시각 표시 확인
        const early = { whistleMs: 101000, whistleCount: 2 };
        expect(scenes([held({ holdWhistleMs: 104500 }, early)])[0]).toMatchObject({
            whistleMs: 104500,
            cues: { whistleMs: 104500, whistleCount: 1 }
        });
        // 막힘으로 올린 장면에 잡기 전 휘슬을 직후 휘슬로 표시하지 않는지 확인
        const [scene] = scenes([held({ holdImpededFrames: 17 }, early)]);
        expect(scene?.kind).toBe("HOLDING_REVIEW");
        expect(scene?.cues).not.toHaveProperty("whistleCount");
        expect(scene).not.toHaveProperty("whistleMs");
        expect(scene?.cues).not.toHaveProperty("whistleMs");
    });

    it("writes the fall of the held opponent on the card", () => {
        // 다른 쌍의 넘어짐 대신 잡힌 상대의 넘어짐만 문구로 표시하는지 확인
        const other = { closeContactFrames: 3, contactMaxTilt: 60 };
        const reasons = [...HOTSPOT, "PITCH_HOTSPOT_FALL"];
        const [scene] = scenes([held({ ...other, holdImpededFrames: 17 }, { reasons })]);
        expect(scene?.kind).toBe("HOLDING_REVIEW");
        expect(scene?.cues).not.toHaveProperty("fallDetected");
        expect(scenes([held({ holdFallFrames: 2 })])[0]?.cues?.fallDetected).toBe(true);
    });

    it("writes the distance of the held pair on the card", () => {
        // 다른 쌍의 지면 거리 대신 잡기 표지가 붙은 쌍의 지면 거리 표시 확인
        const [scene] = scenes([held({ holdImpededFrames: 17 })]);
        expect(scene).toMatchObject({ kind: "HOLDING_REVIEW", cues: { pitchDistanceM: 0.4 } });
    });

    it("writes the penalty area of the held pair on the card", () => {
        // 다른 쌍이 페널티박스 안에 있어도 잡기 쌍의 경계 거리만 표시 확인
        const inside = { holdImpededFrames: 17, minBoxMarginM: -3 };
        const [scene] = scenes([held({ ...inside, holdBoxMarginM: 12 })]);
        expect(scene?.cues).toMatchObject({ penaltyArea: "OUTSIDE_BOX", boxMarginM: 12 });
        // 잡기 쌍의 위치를 모르면 다른 쌍의 위치로 채우지 않는지 확인
        expect(scenes([held(inside)])[0]?.cues).not.toHaveProperty("penaltyArea");
    });
});

describe("repeated scene removal", () => {
    // 막힘이 확인된 잡기 표지 구간을 가진 후보 구성
    const hold = (id: string, range: readonly number[], span: readonly number[], count = 7) =>
        held(
            {
                holdImpededFrames: 17,
                obsCount: count,
                hypMinMs: span[0]!,
                hypMaxMs: span[1]!
            },
            { id, startMs: range[0]!, endMs: range[1]!, anchorMs: range[0]! + 1000 }
        );
    // 휘슬만 있는 중단 후보 구성
    const stop = (id: string, range: readonly number[], whistleMs: number) =>
        hotspot({
            id,
            startMs: range[0]!,
            endMs: range[1]!,
            anchorMs: range[0]! + 1000,
            reasons: ["LOCAL_OBSERVER_EVIDENCE_REQUIRED"],
            whistleMs,
            whistleCount: 1,
            contactMetric: null
        });

    it("shows one card for two candidates on the same hold", () => {
        // 넓은 구간과 그 안의 좁은 구간이 같은 잡기 관측을 담은 실제 사례 확인
        const wide = hold("cand-wide", [88490, 100281], [95679, 97281], 60);
        const narrow = hold("cand-narrow", [94594, 99597], [95679, 97281], 40);
        expect(kinds([wide, narrow])).toEqual([["cand-wide", "HOLDING_REVIEW"]]);
        expect(kinds([narrow, wide])).toEqual([["cand-wide", "HOLDING_REVIEW"]]);
    });

    it("keeps two holds at different moments", () => {
        // 재생 구간이 겹쳐도 잡기 순간이 다르면 두 장면 유지 확인
        const first = hold("cand-first", [100000, 106000], [101000, 101500]);
        const second = hold("cand-second", [100500, 106500], [104000, 104500]);
        expect(scenes([first, second]).map((item) => item.id)).toEqual([
            "cand-first",
            "cand-second"
        ]);
    });

    it("keeps the named card over an unnamed duel", () => {
        // 이름 없는 경합의 관측이 더 많아도 같은 순간의 잡기 이름 유지 확인
        const contact = { closeContactFrames: 2, contactMinMs: 103000, contactMaxMs: 103200 };
        const strong = duel({ sceneMetric: { ...METRIC, ...contact, obsCount: 90 } });
        const named = held({ holdImpededFrames: 17 });
        expect(kinds([strong, named])).toEqual([["cand-hold", "HOLDING_REVIEW"]]);
    });

    it("shows one card for two whistle stops at the same moment", () => {
        // 같은 휘슬을 담은 두 구간은 한 장만 남기고 다른 휘슬의 구간은 유지 확인
        const first = stop("cand-first", [100000, 106000], 103000);
        const inner = stop("cand-inner", [101000, 105000], 103000);
        const early = stop("cand-early", [60000, 66000], 63000);
        expect(kinds([first, inner, early])).toEqual([
            ["cand-early", "WHISTLE_STOP"],
            ["cand-first", "WHISTLE_STOP"]
        ]);
    });

    it("shows one card for a whistle stop inside a duel", () => {
        // 구분이 달라도 같은 구간이면 먼저 고른 경합만 남기고 조금 겹친 중단은 유지 확인
        const inner = stop("cand-inner", [101000, 105000], 103000);
        const apart = stop("cand-apart", [104000, 110000], 109000);
        expect(kinds([inner, duel(), apart])).toEqual([
            ["cand-duel", "DUEL_CONTACT"],
            ["cand-apart", "WHISTLE_STOP"]
        ]);
    });

    it("keeps a whistle the chosen card does not show", () => {
        // 대표 장면이 끝난 뒤의 휘슬을 담은 구간은 많이 겹쳐도 유지 확인
        const late = stop("cand-late", [102000, 110000], 109000);
        expect(kinds([duel(), late])).toEqual([
            ["cand-duel", "DUEL_CONTACT"],
            ["cand-late", "WHISTLE_STOP"]
        ]);
    });

    it("drops a whistle stop only when the hold card shows its whistle", () => {
        // 잡기 직후의 휘슬이 같으면 한 장만 남기고 잡기와 떨어진 휘슬은 따로 유지 확인
        const after = stop("cand-stop", [101000, 107000], 105000);
        const sound = { whistleMs: 105000, whistleCount: 1 };
        const linked = held({ holdWhistleMs: 105000 }, sound);
        expect(kinds([linked, after])).toEqual([["cand-hold", "HOLDING_REVIEW"]]);
        const span = { hypMinMs: 100200, hypMaxMs: 101800 };
        const distant = held({ holdImpededFrames: 17, ...span }, sound);
        expect(kinds([distant, after])).toEqual([
            ["cand-hold", "HOLDING_REVIEW"],
            ["cand-stop", "WHISTLE_STOP"]
        ]);
    });
});
