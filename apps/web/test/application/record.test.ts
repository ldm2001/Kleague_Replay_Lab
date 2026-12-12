import { execFileSync } from "node:child_process";
import { delimiter, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { python } from "../../../../scripts/python.mjs";
import { incidentRecord } from "../../src/application/use-cases/incidents/record";
import { incidentRecordData } from "../../src/shared/schema";
import { interactionData, incidentLineage } from "../../src/shared/interaction";

// 실제 Worker 생산자의 측정 관측 읽음
const raw = JSON.parse(execFileSync(python(), ["-c", `
import json
from fixtures.interaction import frame
from replay_video.domain.interactions import InteractionObservations
engine = InteractionObservations('a'*64)
engine.update(frame(), 's1')
row = engine.update(frame(200, shift=10), 's1')[0]
row['upstream'] = {'artifactSha256':'b'*64,'lineNumber':3,'rowSha256':'c'*64}
print(json.dumps(row))
`], {
    env: {
        ...process.env,
        PYTHONPATH: ["apps/video-worker/src", "apps/video-worker/tests"]
            .map((path) => resolve(path)).join(delimiter)
    },
    encoding: "utf8"
}));

// 독립 가설과 실제 영상 참조가 있는 시험 관측 생성
function fixture() {
    const row = structuredClone(raw);
    for (const [key, value] of [["actionType", "HOLDING_MOTION"], ["direction", "A_TO_B"]]) {
        row[key!] = {
            state: "HYPOTHESIS",
            value,
            reasons: ["METHOD_UNVALIDATED"],
            method: { id: `independent-${key}`, version: "1" },
            observationIds: [row.observationId]
        };
    }
    row.evidence = [{
        evidenceIndex: 7,
        kind: "CLIP",
        path: "evidence/clip.mp4",
        timestampMs: 200,
        startMs: 0,
        endMs: 300,
        contentSha256: "d".repeat(64),
        coversMeasurementWindow: true
    }];
    expect(interactionData(row)).toBe(true);
    return row;
}

// 생성 결과의 자료형과 출처 연결 확인
function generated(row = fixture()) {
    const result = incidentRecord(row);
    expect(result.kind).toBe("GENERATED");
    if (result.kind !== "GENERATED") throw new Error("Expected generated record");
    expect(incidentRecordData(result.record)).toBe(true);
    expect(incidentLineage(row, result.record, result.link.actionId)).toEqual(result.link);
    return result;
}

describe("interaction incident adapter", () => {
    it("out-of-range FRAME rejection", () => {
        const row = fixture();
        row.evidence[0] = {
            ...row.evidence[0], kind: "FRAME", path: "evidence/frame.jpg",
            startMs: 0, endMs: 0, coversMeasurementWindow: false
        };
        expect(() => incidentRecord(row)).toThrow("Invalid interaction observation contract");
    });

    it.each(["actionType", "direction"])("unknown %s non-inference", (key) => {
        const row = fixture();
        row[key] = { state: "UNKNOWN", value: null, reasons: ["NO_HYPOTHESIS"] };
        expect(incidentRecord(row)).toMatchObject({ kind: "UNRESOLVED", observation: row });
    });

    it("unsupported action hypothesis", () => {
        const row = fixture();
        row.actionType.value = "PUSHING_MOTION";
        expect(incidentRecord(row)).toMatchObject({ kind: "UNRESOLVED", observation: row });
    });

    it("media requirement without artifact fallback", () => {
        const row = fixture();
        row.evidence = [];
        expect(incidentRecord(row).kind).toBe("UNRESOLVED");
    });

    it.each([null, {}, { ...raw, participantB: { ...raw.participantB, segmentId: "s2" } }])(
        "malformed cross-segment input rejection",
        (row) => expect(() => incidentRecord(row)).toThrow(/interaction/i)
    );

    it("neutral actors reverse direction", () => {
        const row = fixture();
        row.direction.value = "B_TO_A";
        const { record } = generated(row);
        const action = record.actions[0]!;
        expect(record.actors[0]!.tracklets[0]!.trackId).toBe(row.participantA.trackId);
        expect(action.actorId).toBe(record.actors[1]!.id);
        expect(action.targetActorId).toBe(record.actors[0]!.id);
    });

    it("unapproved direction fact link", () => {
        const { record } = generated();
        const action = record.actions[0]!;
        if (action.type !== "HOLDING_MOTION") throw new Error("Expected holding action");
        expect(action.observations.directionObserved).toMatchObject({
            state: "UNKNOWN",
            origin: "MODEL_ESTIMATE",
            method: { id: "independent-direction", version: "1" },
            evidenceIds: [record.evidence[0]!.id],
            reasons: ["HYPOTHESIS_NOT_VERIFIED"]
        });
        expect(action.observations.actionObserved.method.id).toBe("independent-actionType");
        expect(action.observations.movementImpeded).toMatchObject({
            method: { id: "interaction-holding-adapter", version: "1" },
            evidenceIds: []
        });
    });

    it("covered measurements unapproved facts", () => {
        const row = fixture();
        const before = JSON.stringify(row);
        const { record, observation } = generated(row);
        expect(JSON.stringify(row)).toBe(before);
        expect(observation).toEqual(row);
        expect(record.match).toEqual({
            matchId: null, competition: null, season: null, matchDate: null,
            ifabVersionId: null, verification: "UNVERIFIED"
        });
        expect(record.links).toEqual([]);
        expect(record.refereeDecisions).toEqual([]);
        expect(record.segments[0]).toMatchObject({
            startMs: 0, endMs: 300, playbackSpeed: "UNKNOWN", replayState: "UNKNOWN"
        });
        const action = record.actions[0]!;
        for (const claim of [...Object.values(action.context), ...Object.values(action.observations)]) {
            expect(claim.state).toBe("UNKNOWN");
            expect(claim.reasons.length).toBeGreaterThan(0);
        }
        for (const actor of record.actors) {
            expect(actor.teamId).toBeNull();
            expect(actor.teamAssignment.state).toBe("UNKNOWN");
        }
        const measured = row.measurements as Record<string, { value: number | null; state: string }>;
        for (const [name, measure] of Object.entries(measured)) {
            const typed = action.measurements.find((m) => m.id.endsWith(`:${name}`))!;
            expect(typed).toBeDefined();
            expect(typed.value).toBe(measure.value);
            expect(typed.origin).toBe("IMAGE_MEASUREMENT");
            expect(typed.method.id).toBe(row.method.id);
            if (measure.state === "MEASURED") {
                expect(typed.state).toBe("KNOWN");
                expect(typed.evidenceIds).toEqual([record.evidence[0]!.id]);
            }
        }
        expect(record.evidence[0]!.contentSha256).toBe("d".repeat(64));
    });

    it("frame-only temporal measurements unknown", () => {
        const row = fixture();
        row.evidence[0] = {
            ...row.evidence[0], kind: "FRAME", path: "evidence/frame.jpg",
            startMs: 200, endMs: 200, coversMeasurementWindow: false
        };
        const { record, observation } = generated(row);
        const values = record.actions[0]!.measurements;
        expect(values.find((m) => m.id.endsWith(":centerDistance"))!.state).toBe("KNOWN");
        expect(values.find((m) => m.id.endsWith(":participantASpeed"))).toMatchObject({
            state: "UNKNOWN", value: null, evidenceIds: []
        });
        expect(observation.measurements.participantASpeed!.state).toBe("MEASURED");
    });

    it("point frame evidence mapping", () => {
        const row = fixture();
        row.evidence[0] = {
            ...row.evidence[0], kind: "FRAME", path: "evidence/frame.jpg",
            coversMeasurementWindow: false
        };
        const { record } = generated(row);
        expect(record.evidence[0]).toMatchObject({ kind: "FRAME", startMs: 200, endMs: 200 });
        expect(record.segments[0]).toMatchObject({ startMs: row.startMs, endMs: row.endMs });
        const values = record.actions[0]!.measurements;
        expect(values.find((m) => m.id.endsWith(":centerDistance"))!.state).toBe("KNOWN");
        expect(values.find((m) => m.id.endsWith(":participantASpeed"))).toMatchObject({
            state: "UNKNOWN", value: null, evidenceIds: []
        });
    });

    it("partial clip window coverage", () => {
        const row = fixture();
        row.evidence[0].startMs = 100;
        row.evidence[0].coversMeasurementWindow = false;
        const { record } = generated(row);
        const values = record.actions[0]!.measurements;
        expect(values.find((m) => m.id.endsWith(":centerDistance"))!.state).toBe("KNOWN");
        expect(values.find((m) => m.id.endsWith(":participantASpeed"))).toMatchObject({
            state: "UNKNOWN", value: null, evidenceIds: [],
            reasons: ["MEASUREMENT_WINDOW_EVIDENCE_MISSING"]
        });
    });

    it("single frame zero segment duration", () => {
        const row = fixture();
        row.startMs = row.endMs;
        for (const measure of Object.values(row.measurements) as { startMs: number }[]) {
            measure.startMs = row.endMs;
        }
        row.evidence[0] = {
            ...row.evidence[0], kind: "FRAME", path: "evidence/frame.jpg",
            startMs: 200, endMs: 200, coversMeasurementWindow: false
        };
        expect(interactionData(row)).toBe(true);
        expect(incidentRecord(row)).toMatchObject({
            kind: "UNRESOLVED", reasons: ["SEGMENT_SPAN_UNKNOWN"]
        });
    });

    it("missing measurements unknown", () => {
        const row = fixture();
        row.measurements.aLeftElbowAngle = {
            ...row.measurements.aLeftElbowAngle, state: "UNKNOWN", value: null,
            reasons: ["KEYPOINT_MISSING"]
        };
        const { record } = generated(row);
        expect(record.actions[0]!.measurements.find((m) => m.id.endsWith(":aLeftElbowAngle")))
            .toMatchObject({ state: "UNKNOWN", value: null, reasons: ["KEYPOINT_MISSING"] });
    });

    it("deterministic bound identifiers", () => {
        const row = fixture();
        const first = generated(row);
        expect(generated(structuredClone(row))).toEqual(first);
        for (const field of ["sourceSha256", "candidateId", "observationId"]) {
            const next = fixture();
            next[field] = field === "sourceSha256" ? "e".repeat(64)
                : `${field === "candidateId" ? "candidate" : "observation"}-${"e".repeat(64)}`;
            if (field === "observationId") {
                next.actionType.observationIds = [next.observationId];
                next.direction.observationIds = [next.observationId];
            }
            const later = generated(next);
            expect(later.record.incidentId).not.toBe(first.record.incidentId);
            expect(later.link.actionId).not.toBe(first.link.actionId);
        }
    });
});
