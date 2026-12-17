import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { Readable } from "node:stream";
import { execFileSync } from "node:child_process";
import { delimiter, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { python } from "../../../../scripts/python.mjs";
import { incidentArchive } from "../../src/application/use-cases/incidents/archive";

// 실제 파이썬 생산자로 구조가 유효한 관측 생성
const observation = () => JSON.parse(execFileSync(python(), ["-c", `
import json
from fixtures.interaction import frame
from replay_video.domain.interactions import InteractionObservations
row = InteractionObservations('a'*64).update(frame(), 's1')[0]
row['upstream'] = {'artifactSha256':'b'*64,'lineNumber':2,'rowSha256':'c'*64}
print(json.dumps(row))
`], {
    env: { ...process.env, PYTHONPATH: ["apps/video-worker/src", "apps/video-worker/tests"].map((path) => resolve(path)).join(delimiter) },
    encoding: "utf8"
}));

// 실제 파이썬 생산자로 구조가 유효한 판본 2 관측 생성
const observationV2 = (ms = 100) => JSON.parse(execFileSync(python(), ["-c", `
import json, sys
from fixtures.interaction import frame
from replay_video.domain.interactions import InteractionObservations
ms = int(sys.argv[1])
engine = InteractionObservations('a'*64, compensated=True)
engine.update(frame(0), 's1')
second = frame(ms, shift=20)
second['camera'] = {'state': 'MEASURED', 'fromTimestampMs': 0, 'affine': [1.0, 0.0, 20.0, 0.0, 1.0, 0.0]}
row = engine.update(second, 's1')[0]
row['upstream'] = {'artifactSha256':'b'*64,'lineNumber':3,'rowSha256':'c'*64}
print(json.dumps(row))
`, String(ms)], {
    env: { ...process.env, PYTHONPATH: ["apps/video-worker/src", "apps/video-worker/tests"].map((path) => resolve(path)).join(delimiter) },
    encoding: "utf8"
}));

// 실제 파이썬 생산자로 구조가 유효한 판본 3 관측 생성
const observationV3 = (ms = 100) => JSON.parse(execFileSync(python(), ["-c", `
import json, sys
from fixtures.interaction import frame
from replay_video.domain.interactions import InteractionObservations
ms = int(sys.argv[1])
engine = InteractionObservations('a'*64, compensated=True, rich=True)
engine.update(frame(0), 's1')
second = frame(ms, shift=20)
second['camera'] = {'state': 'MEASURED', 'fromTimestampMs': 0, 'affine': [1.0, 0.0, 20.0, 0.0, 1.0, 0.0]}
row = engine.update(second, 's1')[0]
row['upstream'] = {'artifactSha256':'b'*64,'lineNumber':3,'rowSha256':'c'*64}
print(json.dumps(row))
`, String(ms)], {
    env: { ...process.env, PYTHONPATH: ["apps/video-worker/src", "apps/video-worker/tests"].map((path) => resolve(path)).join(delimiter) },
    encoding: "utf8"
}));

// 비공개 산출물의 실제 압축 바이트와 검증 문맥 구성
const fixture = (rows: unknown[]) => {
    const body = gzipSync(rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
    return {
        body,
        context: {
            sourceSha256: "a".repeat(64),
            artifactSha256: createHash("sha256").update(body).digest("hex"),
            artifactSizeBytes: body.length,
            durationMs: 1000
        }
    };
};

// 임의 바이트 경계의 실제 스트림 입력 구성
async function* chunks(body: Buffer) {
    for (let index = 0; index < body.length; index += 31) yield body.subarray(index, index + 31);
}

describe("private incident archive", () => {
    it("out-of-interval FRAME timestamp rejection", async () => {
        const row = observation();
        row.evidence = [{
            evidenceIndex: 0, kind: "FRAME", path: "frames/frame.jpg",
            timestampMs: row.endMs, startMs: row.endMs + 1, endMs: row.endMs + 2,
            contentSha256: "d".repeat(64), coversMeasurementWindow: false
        }];
        const data = fixture([
            { kind: "HEADER", sourceSha256: row.sourceSha256 },
            {
                kind: "INTERACTION_OBSERVATION_HEADER",
                schemaVersion: "interaction-observation-v1", sourceSha256: row.sourceSha256
            },
            row,
            {
                kind: "INTERACTION_OBSERVATION_SUMMARY",
                sourceSha256: row.sourceSha256, observationCount: 1
            }
        ]);
        await expect(incidentArchive(Readable.from([data.body]), data.context))
            .rejects.toThrow("INCIDENT_ARCHIVE_OBSERVATION_INVALID");
    });

    it.each(["truncated", "utf8", "line"])("invalid archive content %s", async (kind) => {
        const data = fixture([{ kind: "HEADER", sourceSha256: "a".repeat(64) }]);
        if (kind === "truncated") data.body = data.body.subarray(0, data.body.length - 4);
        if (kind === "utf8") data.body = gzipSync(Buffer.from([0xff, 0x0a]));
        if (kind === "line") data.body = gzipSync(JSON.stringify({ kind: "HEADER", padding: "x".repeat(8 * 1024 * 1024) }));
        data.context.artifactSizeBytes = data.body.length;
        data.context.artifactSha256 = createHash("sha256").update(data.body).digest("hex");
        await expect(incidentArchive(chunks(data.body), data.context)).rejects.toThrow();
    });

    it("oversized stream disposal", async () => {
        const data = fixture([{ kind: "HEADER", sourceSha256: "a".repeat(64) }]);
        let closed = false;
        async function* stream() {
            try { yield data.body; } finally { closed = true; }
        }
        await expect(incidentArchive(stream(), { ...data.context, artifactSizeBytes: 1 })).rejects.toThrow();
        expect(closed).toBe(true);
    });

    it("raw measurement retention", async () => {
        const row = observation();
        const data = fixture([
            { kind: "HEADER", sourceSha256: row.sourceSha256 },
            { kind: "INTERACTION_OBSERVATION_HEADER", schemaVersion: "interaction-observation-v1", sourceSha256: row.sourceSha256 },
            row,
            { kind: "INTERACTION_OBSERVATION_SUMMARY", sourceSha256: row.sourceSha256, observationCount: 1 }
        ]);
        const result = await incidentArchive(chunks(data.body), data.context);
        expect(result.observations).toEqual([row]);
        expect(result.observations[0]!.actionType.state).toBe("UNKNOWN");
    });

    it("legacy archive compatibility", async () => {
        const data = fixture([{ kind: "HEADER", sourceSha256: "a".repeat(64) }]);
        expect((await incidentArchive(chunks(data.body), data.context)).observations).toEqual([]);
    });

    it.each(["hash", "source", "summary", "duplicate", "schema"])("invalid %s rejection", async (kind) => {
        const row = observation();
        const rows: any[] = [
            { kind: "HEADER", sourceSha256: row.sourceSha256 },
            { kind: "INTERACTION_OBSERVATION_HEADER", schemaVersion: "interaction-observation-v1", sourceSha256: row.sourceSha256 },
            row,
            { kind: "INTERACTION_OBSERVATION_SUMMARY", sourceSha256: row.sourceSha256, observationCount: 1 }
        ];
        if (kind === "source") row.sourceSha256 = "d".repeat(64);
        if (kind === "summary") rows.pop();
        if (kind === "duplicate") rows.splice(3, 0, row);
        if (kind === "schema") rows[1].schemaVersion = "unknown";
        const data = fixture(rows);
        if (kind === "hash") data.context.artifactSha256 = "e".repeat(64);
        await expect(incidentArchive(chunks(data.body), data.context)).rejects.toThrow();
    });

    it.each([
        ["truncated", "INCIDENT_ARCHIVE_COMPRESSION_INVALID"],
        ["utf8", "INCIDENT_ARCHIVE_ROW_INVALID"],
        ["json", "INCIDENT_ARCHIVE_ROW_INVALID"],
        ["line", "INCIDENT_ARCHIVE_LINE_LIMIT"]
    ])("stable archive code %s", async (kind, code) => {
        const data = fixture([{ kind: "HEADER", sourceSha256: "a".repeat(64) }]);
        if (kind === "truncated") data.body = data.body.subarray(0, data.body.length - 4);
        if (kind === "utf8") data.body = gzipSync(Buffer.from([0xff, 0x0a]));
        if (kind === "json") data.body = gzipSync("{\n");
        if (kind === "line") data.body = gzipSync(JSON.stringify({ kind: "HEADER", padding: "x".repeat(8 * 1024 * 1024) }));
        data.context.artifactSizeBytes = data.body.length;
        data.context.artifactSha256 = createHash("sha256").update(data.body).digest("hex");
        await expect(incidentArchive(chunks(data.body), data.context)).rejects.toThrow(code);
    });

    it("storage error pass-through", async () => {
        const failure = new Error("socket reset");
        const data = fixture([{ kind: "HEADER", sourceSha256: "a".repeat(64) }]);
        const body: AsyncIterable<Uint8Array> = { [Symbol.asyncIterator]: () => ({ next: async () => { throw failure; } }) };
        await expect(incidentArchive(body, data.context)).rejects.toBe(failure);
    });

    it.each([
        [{ truncated: true, omittedObservationCount: 4 }, true],
        [{}, false]
    ])("producer truncation marker %j", async (marker, expected) => {
        const row = observation();
        const data = fixture([
            { kind: "HEADER", sourceSha256: row.sourceSha256 },
            { kind: "INTERACTION_OBSERVATION_HEADER", schemaVersion: "interaction-observation-v1", sourceSha256: row.sourceSha256 },
            row,
            { kind: "INTERACTION_OBSERVATION_SUMMARY", sourceSha256: row.sourceSha256, observationCount: 1, ...marker }
        ]);
        expect((await incidentArchive(chunks(data.body), data.context)).truncated).toBe(expected);
    });

    it("non-boolean truncation marker rejection", async () => {
        const row = observation();
        const data = fixture([
            { kind: "HEADER", sourceSha256: row.sourceSha256 },
            { kind: "INTERACTION_OBSERVATION_HEADER", schemaVersion: "interaction-observation-v1", sourceSha256: row.sourceSha256 },
            row,
            { kind: "INTERACTION_OBSERVATION_SUMMARY", sourceSha256: row.sourceSha256, observationCount: 1, truncated: "yes" }
        ]);
        await expect(incidentArchive(chunks(data.body), data.context)).rejects.toThrow("INCIDENT_ARCHIVE_SUMMARY_INVALID");
    });

    it("v2 camera-compensated archive retention", async () => {
        const row = observationV2();
        const data = fixture([
            { kind: "HEADER", sourceSha256: row.sourceSha256 },
            {
                kind: "INTERACTION_OBSERVATION_HEADER",
                schemaVersion: "interaction-observation-v2",
                sourceSha256: row.sourceSha256
            },
            row,
            {
                kind: "INTERACTION_OBSERVATION_SUMMARY",
                sourceSha256: row.sourceSha256,
                observationCount: 1
            }
        ]);
        const result = await incidentArchive(chunks(data.body), data.context);
        expect(result.observations).toEqual([row]);
        expect(result.observations[0]!.schemaVersion).toBe("interaction-observation-v2");
    });

    it("v3 rich camera-compensated archive retention", async () => {
        const row = observationV3();
        const data = fixture([
            { kind: "HEADER", sourceSha256: row.sourceSha256 },
            {
                kind: "INTERACTION_OBSERVATION_HEADER",
                schemaVersion: "interaction-observation-v3",
                sourceSha256: row.sourceSha256
            },
            row,
            {
                kind: "INTERACTION_OBSERVATION_SUMMARY",
                sourceSha256: row.sourceSha256,
                observationCount: 1
            }
        ]);
        const result = await incidentArchive(chunks(data.body), data.context);
        expect(result.observations).toEqual([row]);
        expect(result.observations[0]!.schemaVersion).toBe("interaction-observation-v3");
    });

    it.each([
        ["v1_header_v2_row", "interaction-observation-v1", "INCIDENT_ARCHIVE_OBSERVATION_INVALID"],
        ["v2_header_v1_row", "interaction-observation-v2", "INCIDENT_ARCHIVE_OBSERVATION_INVALID"],
        ["v2_header_mixed_rows", "interaction-observation-v2", "INCIDENT_ARCHIVE_OBSERVATION_INVALID"],
        ["v2_header_mismatched_space", "interaction-observation-v2", "INCIDENT_ARCHIVE_OBSERVATION_INVALID"],
        ["duplicate_v1_v2_headers", "interaction-observation-v1", "INCIDENT_ARCHIVE_EXTENSION_INVALID"]
    ])("cross-version archive rejection %s", async (kind, headerVersion, code) => {
        const v1 = observation();
        const v2 = observationV2();
        const rows: Record<string, unknown>[] = [
            { kind: "HEADER", sourceSha256: v1.sourceSha256 },
            {
                kind: "INTERACTION_OBSERVATION_HEADER",
                schemaVersion: headerVersion,
                sourceSha256: v1.sourceSha256
            }
        ];
        if (kind === "v1_header_v2_row") {
            rows.push(v2);
        }
        if (kind === "v2_header_v1_row") {
            rows.push(v1);
        }
        if (kind === "v2_header_mixed_rows") {
            rows.push(v2, v1);
        }
        if (kind === "v2_header_mismatched_space") {
            rows.push({ ...v2, coordinateSpace: "SOURCE_IMAGE_PIXELS_UNCOMPENSATED" });
        }
        if (kind === "duplicate_v1_v2_headers") {
            rows.push({
                kind: "INTERACTION_OBSERVATION_HEADER",
                schemaVersion: "interaction-observation-v2",
                sourceSha256: v1.sourceSha256
            });
        }
        rows.push({
            kind: "INTERACTION_OBSERVATION_SUMMARY",
            sourceSha256: v1.sourceSha256,
            observationCount: kind === "v2_header_mixed_rows" ? 2 : 1
        });
        const data = fixture(rows);
        await expect(incidentArchive(chunks(data.body), data.context)).rejects.toThrow(code);
    });
});
