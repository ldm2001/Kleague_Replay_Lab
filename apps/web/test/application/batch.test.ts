import { describe, expect, it, vi } from "vitest";
import { agentCarried, agentSample } from "../fixtures/agent";
import { interactionFixture } from "../fixtures/interaction";
import { incidentBatch } from "../../src/application/use-cases/incidents/batch";
import { incidentEvaluation } from "../../src/application/use-cases/incidents/admission";
import { interactionData } from "../../src/shared/interaction";
import type { AnalysisPayload } from "../../src/application/ports/repositories/job";

// 실제 관측과 해당 작업의 증거 객체 참조를 함께 구성
const fixture = () => {
    const observation = interactionFixture();
    observation.evidence = [{ evidenceIndex: 0, kind: "CLIP", path: "clips/clip.mp4", timestampMs: 100,
        startMs: 0, endMs: 100, contentSha256: "d".repeat(64), coversMeasurementWindow: true }];
    const context = { analysisId: "analysis", jobId: "job", jobRevision: 1 };
    const payload: AnalysisPayload = { kind: "ANALYZED", pipelineVersion: "video-local-observers-av-v1",
        limitations: [], shots: [], candidates: [], evidence: [{ candidateIndex: 0, kind: "CLIP",
            objectKey: `evidence/analysis/job/1/${"d".repeat(64)}/clip.mp4`, contentSha256: "d".repeat(64),
            startMs: 0, endMs: 100, width: null, height: null }] };
    const archive = { schemaVersion: "private-incidents-v1" as const, sourceSha256: "a".repeat(64),
        artifactSha256: "b".repeat(64), observations: [observation], truncated: false };
    const storage = { head: vi.fn(async () => ({ sizeBytes: 4, contentSha256: Buffer.from("d".repeat(64), "hex") })) };
    return { observation, context, payload, archive, storage };
};

// 관측 시각과 제출 시각을 별도로 정한 프레임 증거 생성
const frame = (startMs = 100, endMs = startMs) => {
    const f = fixture();
    f.observation.evidence = [{
        ...f.observation.evidence[0]!, kind: "FRAME", path: "frames/frame.jpg",
        startMs, endMs, coversMeasurementWindow: false
    }];
    f.payload = { ...f.payload, evidence: [{
        ...f.payload.evidence![0]!, kind: "FRAME",
        objectKey: `evidence/analysis/job/1/${"d".repeat(64)}/frame.jpg`, startMs, endMs
    }] };
    return f;
};

// 다중 표본 잡기 궤적과 검증된 클립 근거의 배치 입력 생성
const trajectory = () => {
    // 잡기 동작 연속 구간 표본 시각 목록 정의
    const times = [1000, 1100, 1200, 1300, 1400, 1500, 1600, 1700, 1800];
    // 공통 클립 해시 정의
    const clipHash = "d".repeat(64);
    // 다중 표본 원시 잡기 관측 목록 생성
    const observations = times.map((timestampMs, i) => {
        // 기본 표본 생성
        const sample = agentSample({
            timestampMs,
            height: 1000,
            values: {
                aLeftWristToBTorso: i >= 2 && i <= 6 ? 20 : 120,
                aRightWristToBTorso: i >= 2 && i <= 6 ? 70 : 170,
                bLeftWristToATorso: 400,
                bRightWristToATorso: 450,
                aLeftElbowAngle: 170 - i * 5,
                aRightElbowAngle: 165,
                participantBSpeed: i < 2 ? 800 : 200
            }
        });
        // 검증 대상 클립 근거 연결
        sample.evidence = [{
            evidenceIndex: 0,
            kind: "CLIP",
            path: "clips/holding.mp4",
            timestampMs,
            startMs: 900,
            endMs: 1900,
            contentSha256: clipHash,
            coversMeasurementWindow: true
        }];
        return sample;
    });
    // 분석 결과와 저장소와 보관 생성
    const payload: AnalysisPayload = {
        kind: "ANALYZED",
        pipelineVersion: "video-local-observers-av-v1",
        limitations: [],
        shots: [],
        candidates: [],
        evidence: [{
            candidateIndex: 0,
            kind: "CLIP",
            objectKey: `evidence/analysis/job/1/${clipHash}/holding.mp4`,
            contentSha256: clipHash,
            startMs: 900,
            endMs: 1900,
            width: null,
            height: null
        }]
    };
    const storage = {
        head: vi.fn(async () => ({ sizeBytes: 4, contentSha256: Buffer.from(clipHash, "hex") }))
    };
    const archive = {
        schemaVersion: "private-incidents-v1" as const,
        sourceSha256: observations[0]!.sourceSha256,
        artifactSha256: observations[0]!.upstream.artifactSha256,
        observations,
        truncated: false
    };
    const context = { analysisId: "analysis", jobId: "job", jobRevision: 1 };
    return { times, observations, payload, storage, archive, context };
};

describe("private incident batch", () => {
    it("verified FRAME point preservation", async () => {
        const f = frame();
        const batch = await incidentBatch(f.archive, f.payload, f.context, f.storage);
        expect(batch.rows[0]!.observation.evidence[0]).toMatchObject({
            kind: "FRAME", timestampMs: 100, startMs: 100, endMs: 100
        });
        expect(batch.rows[0]!.record).toBeNull();
        expect(f.storage.head).toHaveBeenCalledOnce();
    });

    it.each([[0, 0], [101, 300], [0, 300]])(
        "new FRAME interval [%i %i] rejection",
        async (startMs, endMs) => {
            const f = frame(startMs, endMs);
            if (startMs === 0 && endMs === 300) expect(interactionData(f.observation)).toBe(true);
            await expect(incidentBatch(f.archive, f.payload, f.context, f.storage))
                .rejects.toThrow("INCIDENT_EVIDENCE_REFERENCE_MISMATCH");
            expect(f.storage.head).not.toHaveBeenCalled();
        }
    );

    it("wider reference FRAME mismatch", async () => {
        const f = frame(0, 300);
        f.payload = { ...f.payload, evidence: f.payload.evidence!.map((entry) => ({
            ...entry, startMs: 200, endMs: 200
        })) };
        expect(interactionData(f.observation)).toBe(true);
        await expect(incidentBatch(f.archive, f.payload, f.context, f.storage))
            .rejects.toThrow("INCIDENT_EVIDENCE_REFERENCE_MISMATCH");
        expect(f.storage.head).not.toHaveBeenCalled();
    });

    it("server rule context typed evaluation", async () => {
        const f = fixture();
        const provenance = { state: "HYPOTHESIS" as const, reasons: ["METHOD_UNVALIDATED"],
            method: { id: "fixture", version: "1" }, observationIds: [f.observation.observationId] };
        f.observation.actionType = { ...provenance, value: "HOLDING_MOTION" };
        f.observation.direction = { ...provenance, value: "A_TO_B" };
        const batch = await incidentBatch(f.archive, f.payload, { ...f.context, match: {
            matchId: "fixture-match", competition: "fixture", season: "fixture", matchDate: "2026-01-01",
            ifabVersionId: "ifab-2025-26", verification: "VERIFIED"
        } }, f.storage);
        const row = batch.rows[0]!;
        expect(row.record!.match.verification).toBe("VERIFIED");
        expect(row.reasons).toEqual(["UPSTREAM_PROVENANCE_UNVERIFIED"]);
        // 승인과 평가는 배치에 싣지 않고 저장 경계의 단일 계산으로만 생성
        expect(row).not.toHaveProperty("admittedFactIds");
        expect(row).not.toHaveProperty("evaluations");
        const evaluated = incidentEvaluation(row.record!, new Map(row.record!.evidence.map((item) => [item.id, item.contentSha256])));
        expect([...evaluated.admission.factIds]).toEqual([]);
        expect(evaluated.evaluations[0]!.conclusions.offence.status).toBe("UNDETERMINED");
        expect(evaluated.evaluations[0]!.conclusions.disciplinary.status).toBe("UNSUPPORTED");
    });

    it("missing rule context editionlessness", async () => {
        const f = fixture();
        const provenance = { state: "HYPOTHESIS" as const, reasons: ["METHOD_UNVALIDATED"],
            method: { id: "fixture", version: "1" }, observationIds: [f.observation.observationId] };
        f.observation.actionType = { ...provenance, value: "HOLDING_MOTION" };
        f.observation.direction = { ...provenance, value: "A_TO_B" };
        const batch = await incidentBatch(f.archive, f.payload, f.context, f.storage);
        expect(batch.rows[0]!.reasons).toEqual(["RULE_CONTEXT_UNAVAILABLE", "UPSTREAM_PROVENANCE_UNVERIFIED"]);
    });

    it("unknown type verified measurements", async () => {
        const f = fixture();
        const batch = await incidentBatch(f.archive, f.payload, f.context, f.storage);
        expect(batch.rows[0]!.record).toBeNull();
        expect(batch.rows[0]!.observation.measurements.centerDistance!.state).toBe("MEASURED");
        expect(batch.rows[0]).not.toHaveProperty("admittedFactIds");
        expect(f.storage.head).toHaveBeenCalledOnce();
    });

    it.each(["hash", "path", "interval", "missing"])("media %s mismatch rejection", async (kind) => {
        const f = fixture();
        if (kind === "hash") f.storage.head.mockResolvedValue({ sizeBytes: 4, contentSha256: Buffer.from("e".repeat(64), "hex") });
        if (kind === "path") f.context.jobRevision = 2;
        if (kind === "interval") f.payload = { ...f.payload, evidence: f.payload.evidence!.map((item) => ({ ...item, endMs: 101 })) };
        if (kind === "missing") f.payload = { ...f.payload, evidence: [] };
        await expect(incidentBatch(f.archive, f.payload, f.context, f.storage)).rejects.toThrow(/INCIDENT_EVIDENCE/);
    });

    it("multi-frame raw holding trajectory hypothesis generation without admission", async () => {
        const { times, payload, storage, archive, context } = trajectory();
        // 비공개 사건 배치 실행
        const batch = await incidentBatch(archive, payload, context, storage);
        // 모든 표본의 가설 보강과 사건 기록 생성 확인
        expect(batch.rows).toHaveLength(times.length);
        for (const row of batch.rows) {
            expect(row.observation.actionType.state).toBe("HYPOTHESIS");
            expect(row.observation.direction.value).toBe("A_TO_B");
            expect(row.record).not.toBeNull();
            expect(row.link).not.toBeNull();
            expect(row.record!.match.verification).toBe("UNVERIFIED");
            const action = row.record!.actions[0]!;
            expect(action.type).toBe("HOLDING_MOTION");
            expect(action.observations.actionObserved.state).toBe("UNKNOWN");
            expect(action.observations.actionObserved.reasons).toEqual(["HYPOTHESIS_NOT_VERIFIED"]);
        }
        // 운영 승인 목록 봉쇄로 승인 사실과 공개 결과 없음 확인
        const record = batch.rows[0]!.record!;
        const evaluated = incidentEvaluation(
            record,
            new Map(record.evidence.map((item) => [item.id, item.contentSha256]))
        );
        expect([...evaluated.admission.factIds]).toEqual([]);
        expect(evaluated.publicResults).toEqual([]);
        expect(storage.head).toHaveBeenCalledOnce();
    });

    it("carried rows stored without judgement or influence", async () => {
        const f = trajectory();
        const plain = await incidentBatch(f.archive, f.payload, f.context, f.storage);
        // 같은 궤적을 그대로 따라가는 이월 행을 Worker처럼 뒤에 추가
        const carried = f.observations.map(agentCarried);
        const archive = { ...f.archive, observations: [...f.observations, ...carried] };
        const batch = await incidentBatch(archive, f.payload, f.context, f.storage);
        // 표지 없는 행은 이월 행이 없을 때와 완전히 같은 결과
        expect(batch.rows.slice(0, f.times.length)).toEqual(plain.rows);
        // 표지 있는 행은 고치지 않고 가설과 사건 기록 없이 저장
        const rest = batch.rows.slice(f.times.length);
        expect(rest.map((row) => row.observation)).toEqual(carried);
        expect(rest.map((row) => row.record)).toEqual(carried.map(() => null));
    });

    it("single unflagged row left unjudged beside carried rows", async () => {
        const f = trajectory();
        const [first, ...others] = f.observations;
        // 같은 후보 묶음 안에 표지 없는 행 하나와 이월 행 여덟 개 배치
        const { candidateId } = first!;
        const carried = others.map((row) => ({ ...agentCarried(row), candidateId }));
        const observations = [first!, ...carried];
        const archive = { ...f.archive, observations };
        const batch = await incidentBatch(archive, f.payload, f.context, f.storage);
        expect(batch.rows.map((row) => row.observation)).toEqual(observations);
    });
});
