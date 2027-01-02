import { describe, expect, it } from "vitest";
import { liveEvidence, revertedScores, scoreStates } from "@replay/rule-engine";
import type { Scoreboard } from "@replay/shared-types";

// 시작과 끝 시각을 담은 구간 반환
const span = (startMs: number, endMs: number) => ({ startMs, endMs });

// 칸과 시각과 되돌림 여부를 담은 점수 변화 반환
const change = (atMs: number, cell: "LEFT" | "RIGHT" = "LEFT", restores = false) => ({
    atMs, cell, restores,
});

// 정한 값으로 채운 관측 성립 점수판 반환
const board = (values: Partial<Extract<Scoreboard, { status: "OBSERVED" }>>): Scoreboard => ({
    method: "broadcast-scoreboard-v1", status: "OBSERVED",
    spans: [], changes: [], result: null, ...values,
});

// 득점 표시 목록의 상태와 근거 표지만 반환
const labels = (value: Scoreboard | null, goals: ReturnType<typeof span>[]) =>
    scoreStates(value, goals).map(({ state, basis }) => [state, basis]);

// 확인하지 못한 득점 표시의 상태와 근거 표지
const UNSEEN = ["NOT_OBSERVED", null];
// 두 득점 표시와 그 앞뒤로 이어지는 점수판 구간
const goals = [span(10_000, 10_400), span(40_000, 40_400)];
const spans = [span(0, 9800), span(13_000, 39_800), span(43_000, 60_000)];
// 마지막 점수판 숫자와 같은 결과 표시와 다른 결과 표시
const same = { startMs: 70_000, endMs: 74_000, sameAsLast: true };
const other = { ...same, sameAsLast: false };

describe("goal score states", () => {
    it.each<[string, Scoreboard | null]>([
        ["no scoreboard", null],
        ["absent scoreboard",
            { method: "broadcast-scoreboard-v1", status: "NOT_OBSERVED", reason: "NOT_SCANNED" }],
    ])("unseen goals with %s", (_, value) => {
        // 점수판 관측이 없는 분석의 모든 득점 보류 확인
        expect(labels(value, goals)).toEqual([UNSEEN, UNSEEN]);
    });
    it("advanced goal after one change", () => {
        // 득점마다 한 번씩 바뀐 점수의 오름 확인
        const value = board({ spans, changes: [change(13_500), change(44_000, "RIGHT")] });
        expect(labels(value, goals)).toEqual([["ADVANCED", "SCORE_BUG"], ["ADVANCED", "SCORE_BUG"]]);
    });
    it("reverted goal after a restored change", () => {
        // 올랐다가 같은 칸에서 되돌아간 점수 확인
        const value = board({ spans, changes: [change(13_500), change(20_000, "LEFT", true)] });
        expect(labels(value, goals)[0]).toEqual(["REVERTED", "SCORE_BUG"]);
    });
    it("kept score on the scoreboard", () => {
        // 다른 득점의 변화로 칸 위치가 확인된 영상에서 그대로인 점수 확인
        const value = board({ spans, changes: [change(13_500)] });
        expect(labels(value, goals)).toEqual([["ADVANCED", "SCORE_BUG"], ["KEPT", "SCORE_BUG"]]);
    });
    it("kept score on the result graphic", () => {
        // 마지막 득점 뒤 점수판 없이 결과 표시만 나온 영상의 그대로인 점수 확인
        const value = board({
            spans: spans.slice(0, 2), changes: [change(13_500)], result: same,
        });
        expect(labels(value, goals)[1]).toEqual(["KEPT", "RESULT_GRAPHIC"]);
    });
    it("unseen last goal with a different result", () => {
        // 결과 표시가 마지막 점수판과 다르면 점수판이 그대로여도 보류
        const value = board({ spans, changes: [change(13_500)], result: other });
        expect(labels(value, goals)).toEqual([["ADVANCED", "SCORE_BUG"], UNSEEN]);
    });
    it("result graphic beyond the last goal", () => {
        // 마지막이 아닌 득점에는 결과 표시를 쓰지 않는지 확인
        const value = board({
            spans: [spans[0]!, span(39_000, 39_800)], changes: [change(39_500)], result: same,
        });
        expect(labels(value, [...goals, span(50_000, 50_400)])[1]).toEqual(UNSEEN);
    });
    it.each([
        ["two raised cells", [change(13_500), change(20_000, "RIGHT")]],
        ["two raised steps", [change(13_500), change(20_000)]],
        ["restored change of the other cell",
            [change(5000, "RIGHT"), change(13_500), change(20_000, "RIGHT", true)]],
        ["restored change alone", [change(5000), change(13_500, "LEFT", true)]],
        ["restored change before a raise",
            [change(5000), change(13_500, "LEFT", true), change(20_000)]],
        ["three changes", [change(13_500), change(20_000, "LEFT", true), change(30_000)]],
    ])("unseen goal after %s", (_, changes) => {
        // 한 번의 오름이나 같은 칸의 되돌림이 아닌 변화의 보류 확인
        expect(labels(board({ spans, changes }), goals)[0]).toEqual(UNSEEN);
    });
    it.each([[2500, "KEPT"], [2501, "NOT_OBSERVED"], [0, "KEPT"], [-1, "KEPT"]])(
        "scoreboard gap of %i ms before the goal", (gap, state) => {
            // 득점 표시 직전 또는 겹쳐 이어진 점수판 간격 경계 확인
            const value = board({
                spans: [span(0, 9800), span(13_000, 40_000 - gap), span(43_000, 60_000)],
                changes: [change(13_500)],
            });
            expect(labels(value, goals)[1]?.[0]).toBe(state);
        }
    );
    it("unseen goal when scoreboard starts after goal graphic", () => {
        // 득점 표시가 시작한 뒤에만 나타난 점수판은 직전 인계 근거로 불인정
        const value = board({
            spans: [span(0, 9800), span(40_001, 60_000)],
            changes: [change(13_500)],
        });
        expect(labels(value, goals)[1]?.[0]).toBe("NOT_OBSERVED");
    });
    it.each([[2000, "KEPT"], [1999, "NOT_OBSERVED"]])(
        "scoreboard shown for %i ms after the goal", (length, state) => {
            // 그대로인 점수를 판단하는 점수판 노출 시간의 경계 확인
            const value = board({
                spans: [...spans.slice(0, 2), span(43_000, 43_000 + length)],
                changes: [change(13_500)],
            });
            expect(labels(value, goals)[1]?.[0]).toBe(state);
        }
    );
    it("range edges of a change", () => {
        // 득점 표시가 끝난 시각은 그 득점에 들고 다음 표시가 시작한 시각은 빠지는지 확인
        const wide = [span(0, 9800), span(10_200, 40_000), span(40_100, 60_000)];
        const value = board({ spans: wide, changes: [change(10_400), change(40_000, "RIGHT")] });
        expect(labels(value, goals)).toEqual([["ADVANCED", "SCORE_BUG"], ["KEPT", "SCORE_BUG"]]);
    });
    it("kept score without a proven cell", () => {
        // 변화도 결과 표시도 없으면 점수 칸 위치를 확인하지 못해 보류
        expect(labels(board({ spans }), goals)).toEqual([UNSEEN, UNSEEN]);
        // 결과 표시가 있으면 변화가 없어도 점수 칸 위치를 확인
        expect(labels(board({ spans, result: same }), goals)).toEqual([
            ["KEPT", "SCORE_BUG"], ["KEPT", "SCORE_BUG"],
        ]);
    });
    it.each<[string, Scoreboard]>([
        ["unexplained changes",
            board({ spans, changes: [change(44_000), change(45_000, "RIGHT")] })],
        ["no scoreboard before the goal", board({
            spans: [spans[0]!, span(13_000, 37_000), spans[2]!], changes: [change(44_000)],
        })],
        ["a different result", board({ spans, changes: [change(44_000)], result: other })],
    ])("lowered earlier kept score by %s", (_, value) => {
        // 뒤에서 설명되지 않은 점수 변화가 있으면 앞선 그대로인 점수를 보류
        expect(labels(value, goals)).toEqual([UNSEEN, UNSEEN]);
    });
    it("reverted goal before an unexplained change", () => {
        // 같은 구간에서 오름과 되돌림을 모두 본 득점은 낮추지 않는지 확인
        const value = board({
            spans,
            changes: [
                change(13_500), change(20_000, "LEFT", true),
                change(44_000), change(45_000, "RIGHT"),
            ],
        });
        expect(labels(value, goals)).toEqual([["REVERTED", "SCORE_BUG"], UNSEEN]);
    });
    it("later kept score after an unexplained change", () => {
        // 설명되지 않은 변화보다 뒤에 나온 그대로인 점수는 유지
        const value = board({ spans, changes: [change(13_500), change(20_000, "RIGHT")] });
        expect(labels(value, goals)).toEqual([UNSEEN, ["KEPT", "SCORE_BUG"]]);
    });
    it("late score taken by the next goal", () => {
        // 늦게 반영된 점수가 다음 득점의 오름으로 읽히는 현재 한계 고정
        const value = board({ spans, changes: [change(44_000)] });
        expect(labels(value, goals)).toEqual([["KEPT", "SCORE_BUG"], ["ADVANCED", "SCORE_BUG"]]);
    });
    it("restored score beyond the next goal", () => {
        // 다음 득점 표시 뒤에야 되돌아간 점수는 앞 득점의 취소로 읽지 못하는 한계 확인
        const value = board({ spans, changes: [change(13_500), change(44_000, "LEFT", true)] });
        expect(labels(value, goals)).toEqual([["ADVANCED", "SCORE_BUG"], UNSEEN]);
    });
    it.each<[string, Scoreboard, (number | null)[]]>([
        // 바뀐 점수가 처음 보인 시각과 다시 나온 점수판의 첫 시각
        ["the scoreboard", board({ spans, changes: [change(13_500)] }), [13_500, 43_000]],
        // 올랐던 점수가 되돌아간 시각
        ["a restored change",
            board({ spans, changes: [change(13_500), change(20_000, "LEFT", true)] }),
            [20_000, 43_000]],
        // 결과 표시가 처음 보인 시각
        ["the result graphic",
            board({ spans: spans.slice(0, 2), changes: [change(13_500)], result: same }),
            [13_500, 70_000]],
        // 득점 표시가 끝날 때 이미 보이던 점수판의 득점 표시 종료 시각
        ["a scoreboard already shown",
            board({ spans: [spans[0]!, span(13_000, 39_800), span(40_200, 60_000)],
                changes: [change(13_500)] }),
            [13_500, 40_400]],
        // 상태를 읽지 못한 득점의 시각 부재
        ["no evidence", board({ spans: spans.slice(0, 2), changes: [change(13_500)] }),
            [13_500, null]],
    ])("evidence time on %s", (_, value, times) => {
        // 상태를 눈으로 확인할 수 있는 원본 시각 확인
        expect(scoreStates(value, goals).map((item) => item.atMs)).toEqual(times);
    });
    it("no evidence time without a scoreboard", () => {
        // 점수판 관측이 없는 분석의 시각 부재 확인
        expect(scoreStates(null, goals).map((item) => item.atMs)).toEqual([null, null]);
    });
    it("no evidence time for a doubtful kept score", () => {
        // 칸 위치를 확인하지 못해 보류한 득점의 시각 부재 확인
        expect(scoreStates(board({ spans }), goals).map((item) => item.atMs)).toEqual([null, null]);
    });
    it("ordered unique goals", () => {
        // 같은 득점 표시를 하나로 세고 시작 순서로 정렬하는지 확인
        const value = board({ spans, changes: [change(13_500)] });
        expect(scoreStates(value, [goals[1]!, goals[0]!, { ...goals[1]! }])).toEqual([
            { ...goals[0], state: "ADVANCED", basis: "SCORE_BUG", atMs: 13_500 },
            { ...goals[1], state: "KEPT", basis: "SCORE_BUG", atMs: 43_000 },
        ]);
    });
    it("measured sample", () => {
        // 표본 영상에서 잰 구간과 변화와 결과 표시로 다섯 번째 득점만 그대로인 점수인지 확인
        const value = board({
            spans: [
                span(240_000, 260_927), span(264_598, 382_649), span(384_584, 532_532),
                span(534_601, 643_042), span(646_780, 701_501),
            ],
            changes: [
                change(264_664), change(386_653), change(534_667, "RIGHT"),
                change(646_846, "RIGHT"),
            ],
            result: { startMs: 730_730, endMs: 734_734, sameAsLast: true },
        });
        const cues = [
            span(261_061, 261_394), span(383_049, 383_383), span(533_066, 533_400),
            span(643_243, 643_576), span(702_035, 702_368),
        ];
        expect(labels(value, cues)).toEqual([
            ...Array(4).fill(["ADVANCED", "SCORE_BUG"]), ["KEPT", "RESULT_GRAPHIC"],
        ]);
    });
});

describe("live screen evidence", () => {
    // 득점 표시 뒤에 바로 돌아온 구간과 5초를 넘겨 돌아온 구간을 담은 점수판
    const value = board({ spans: [span(0, 9800), span(15_400, 20_000), span(30_000, 40_000)] });
    it.each([
        ["whole overlap", span(1000, 5000), "LIVE"],
        ["half overlap", span(8800, 10_800), "LIVE"],
        ["under half overlap", span(8800, 10_801), "PARTIAL"],
        ["no overlap", span(21_000, 25_000), "NONE"],
        ["touching edge", span(20_000, 25_000), "NONE"],
        ["span after protected edge", span(16_000, 18_000), "LIVE"],
        ["moment inside", span(5000, 5000), "LIVE"],
        ["moment outside", span(25_000, 25_000), "NONE"],
        ["two partial overlaps", span(8800, 31_000), "PARTIAL"],
    ])("%s", (_, target, expected) => {
        // 후보 구간과 본방 표시 구간의 겹침에 따른 근거 표지 확인
        expect(liveEvidence(value, [goals[0]!], target)).toBe(expected);
    });
    it("span after the protected time", () => {
        // 득점 표시 끝에서 5초를 넘겨 시작한 구간의 본방 인정 확인
        const late = board({ spans: [span(15_401, 20_000)] });
        expect(liveEvidence(late, [goals[0]!], span(16_000, 18_000))).toBe("LIVE");
        // 득점 표시 직후 5초 보호 구간만 제외하고 뒤이은 본방 구간은 보존
        const early = board({ spans: [span(10_400, 45_000)] });
        expect(liveEvidence(early, [goals[0]!], span(11_000, 15_400))).toBe("NONE");
        expect(liveEvidence(early, [goals[0]!], span(16_000, 40_000))).toBe("LIVE");
    });
    it("absent scoreboard", () => {
        // 점수판 관측이 없는 분석의 근거 보류 확인
        expect(liveEvidence(null, [], span(0, 1000))).toBe("NOT_OBSERVED");
        expect(liveEvidence(
            { method: "broadcast-scoreboard-v1", status: "NOT_OBSERVED", reason: "NO_SPAN" },
            [], span(0, 1000)
        )).toBe("NOT_OBSERVED");
    });
    it("kleague1 1402ms handover gap and revertedScores helper", () => {
        // K리그1 전환 공백(1,402ms) 뒤 되돌림·상승 판정 확인
        const kl1 = board({
            spans: [
                span(502_502, 521_187),
                span(525_125, 535_602),
                span(586_986, 653_786),
                span(1_072_271, 1_102_768),
                span(1_106_572, 1_129_328),
            ],
            changes: [
                change(525_325, "RIGHT", false),
                change(586_986, "RIGHT", true),
                change(1_106_906, "RIGHT", false),
                change(1_330_663, "LEFT", false),
                change(1_371_704, "LEFT", true),
            ],
        });
        const cues = [span(522_589, 522_922), span(1_104_170, 1_104_503)];
        expect(labels(kl1, cues)[0]).toEqual(["REVERTED", "SCORE_BUG"]);
        // 득점 표시로 이미 연결된 되돌림은 제외하고 미연결 되돌림만 반환
        expect(revertedScores(kl1, cues)).toEqual([
            { raisedAtMs: 1_330_663, revertedAtMs: 1_371_704, cell: "LEFT" },
        ]);
        expect(revertedScores(null, cues)).toEqual([]);
    });
});
