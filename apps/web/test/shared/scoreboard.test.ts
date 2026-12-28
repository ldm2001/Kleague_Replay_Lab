import { describe, expect, it } from "vitest";
import { scoreboardData } from "../../src/shared/scope";

// 두 구간과 칸별 변화와 결과 표시를 담은 관측 자료 생성
const observed = {
    method: "broadcast-scoreboard-v1",
    status: "OBSERVED",
    spans: [{ startMs: 1000, endMs: 5000 }, { startMs: 6000, endMs: 9000 }],
    changes: [
        { atMs: 2000, cell: "LEFT", restores: false },
        { atMs: 6000, cell: "LEFT", restores: true },
        { atMs: 6000, cell: "RIGHT", restores: false },
        { atMs: 9000, cell: "LEFT", restores: false },
    ],
    result: { startMs: 9500, endMs: 13500, sameAsLast: true },
    diagnostics: {
        samples: 100, seedSamples: 60, presentSamples: 64, hardPixels: 792, box: [2, 6, 43, 230],
    },
};
// 사유만 담은 미관측 자료 생성
const absent = {
    method: "broadcast-scoreboard-v1", status: "NOT_OBSERVED", reason: "NOT_SCANNED",
};

// 바꾼 변화 목록 하나를 담은 관측 자료 반환
const altered = (...changes: unknown[]) => ({ ...observed, changes });

// 진단 값 일부를 바꾼 관측 자료 반환
const checked = (values: object) => ({
    ...observed, diagnostics: { ...observed.diagnostics, ...values },
});

// 정한 수만큼 겹치지 않는 구간 목록 반환
const rows = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ startMs: index * 2, endMs: index * 2 + 1 }));

// 정한 수만큼 시각이 다른 변화 목록 반환
const steps = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
        atMs: 1000 + index, cell: "LEFT", restores: false,
    }));

describe("scoreboard contract", () => {
    it.each<[string, unknown]>([
        ["full observation", observed],
        ["no change and no result", { ...observed, changes: [], result: null }],
        ["no diagnostics", (({ diagnostics: _, ...rest }) => rest)(observed)],
        ["empty diagnostics box", checked({ box: null })],
        ["largest span count", { ...observed, spans: rows(512), changes: [], result: null }],
        ["largest change count", altered(...steps(64))],
        ...[
            "NOT_SCANNED", "UNSUPPORTED_FRAME", "CALIBRATION_FAILED", "NO_SPAN",
            "LAYOUT_UNVERIFIED", "CELL_UNSTABLE", "LIMIT_EXCEEDED",
        ].map((reason): [string, unknown] => [reason, { ...absent, reason }]),
        ["absence with diagnostics", { ...absent, diagnostics: observed.diagnostics }],
    ])("valid %s", (_, value) => {
        // 허용 형식의 수용 확인
        expect(scoreboardData(value)).toBe(true);
    });
    it.each<[string, unknown]>([
        ["empty value", null],
        ["list", [observed]],
        ["other method", { ...observed, method: "broadcast-scoreboard-v2" }],
        ["other status", { ...observed, status: "UNKNOWN" }],
        ["unknown key", { ...observed, team: "HOME" }],
        ["missing result key", (({ result: _, ...rest }) => rest)(observed)],
        ["reason on observation", { ...observed, reason: "NO_SPAN" }],
        ["empty spans", { ...observed, spans: [], changes: [] }],
        ["span list type", { ...observed, spans: {} }],
        ["too many spans", { ...observed, spans: rows(513), changes: [], result: null }],
        ["empty span", { ...observed, spans: [{ startMs: 1000, endMs: 1000 }], changes: [] }],
        ["negative span", { ...observed, spans: [{ startMs: -1, endMs: 5000 }], changes: [] }],
        ["fraction span", { ...observed, spans: [{ startMs: 0.5, endMs: 5000 }], changes: [] }],
        ["extra span key",
            { ...observed, spans: [{ startMs: 0, endMs: 5000, clock: "10:00" }], changes: [] }],
        ["touching spans", {
            ...observed, spans: [{ startMs: 0, endMs: 5000 }, { startMs: 5000, endMs: 9000 }],
        }],
        ["change list type", { ...observed, changes: null }],
        ["too many changes", altered(...steps(65))],
        ["change outside spans", altered({ atMs: 5500, cell: "LEFT", restores: false })],
        ["change cell", altered({ atMs: 2000, cell: "HOME", restores: false })],
        ["change flag", altered({ atMs: 2000, cell: "LEFT", restores: 0 })],
        ["extra change key", altered({ atMs: 2000, cell: "LEFT", restores: false, digit: 1 })],
        ["change order", altered(
            { atMs: 3000, cell: "LEFT", restores: false },
            { atMs: 2000, cell: "RIGHT", restores: false }
        )],
        ["cell order at one time", altered(
            { atMs: 2000, cell: "RIGHT", restores: false },
            { atMs: 2000, cell: "LEFT", restores: false }
        )],
        ["repeated change", altered(
            { atMs: 2000, cell: "LEFT", restores: false },
            { atMs: 2000, cell: "LEFT", restores: false }
        )],
        ["restoring first change", altered({ atMs: 2000, cell: "LEFT", restores: true })],
        ["restoring other cell", altered(
            { atMs: 2000, cell: "LEFT", restores: false },
            { atMs: 3000, cell: "RIGHT", restores: true }
        )],
        ["repeated restoring", altered(
            { atMs: 2000, cell: "LEFT", restores: false },
            { atMs: 3000, cell: "LEFT", restores: true },
            { atMs: 4000, cell: "LEFT", restores: true }
        )],
        ["result before last span",
            { ...observed, result: { startMs: 9000, endMs: 13500, sameAsLast: true } }],
        ["empty result time",
            { ...observed, result: { startMs: 9500, endMs: 9500, sameAsLast: true } }],
        ["result flag",
            { ...observed, result: { startMs: 9500, endMs: 13500, sameAsLast: null } }],
        ["extra result key",
            { ...observed, result: { startMs: 9500, endMs: 13500, sameAsLast: true, score: "4:1" } }],
        ["missing diagnostic", { ...observed, diagnostics: { samples: 1 } }],
        ["empty diagnostics", { ...observed, diagnostics: null }],
        ["extra diagnostic", checked({ clock: "10:00" })],
        ["negative diagnostic", checked({ samples: -1 })],
        ["short box", checked({ box: [2, 6, 43] })],
        ["reversed box", checked({ box: [43, 6, 2, 230] })],
        ["outside box", checked({ box: [2, 6, 50, 230] })],
        ["unknown reason", { ...absent, reason: "BLURRED" }],
        ["missing reason", { method: absent.method, status: absent.status }],
        ["spans on absence", { ...absent, spans: [] }],
    ])("invalid %s", (_, value) => {
        // 닫힌 형식을 벗어난 자료의 거절 확인
        expect(scoreboardData(value)).toBe(false);
    });
});
