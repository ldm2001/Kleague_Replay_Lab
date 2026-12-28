import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { JobStore, Sha256, StatusStore } from "@replay/adapters";
import { client } from "@replay/database";
import { result, type AnalysisPayload } from "@replay/application";
import type { Scoreboard } from "@replay/shared-types";
import {
    PERCEPTION_ANALYSIS_ID,
    PERCEPTION_JOB_ID,
    perceptionPayload
} from "../fixtures/perception";
import { scoreboard, unseenboard } from "../fixtures/scoreboard";

// 시험용 데이터베이스 주소 읽음
const databaseUrl = process.env.DATABASE_URL;
// 모든 시험이 공유하는 현재 시각
const NOW = "2030-01-01T12:00:00.000Z";
// 모든 시험이 공유하는 만료 시각
const EXPIRES = "2030-01-02T12:00:00.000Z";

// 영상 단서 단계와 관측 단계의 처리 절차 이름 정의
type Stage = "video-cues-fast-v1" | "video-local-observers-v1";

describe.skipIf(!databaseUrl)("scoreboard storage", () => {
    if (!databaseUrl) return;
    const database = client(databaseUrl);
    // 시험 뒤 지울 익명 세션 식별자 목록
    const sessions: string[] = [];

    afterEach(async () => {
        // 시험에서 만든 분석과 원본과 세션을 참조 순서대로 삭제
        for (const session of sessions.splice(0)) {
            const mine = database.sql`select id from analyses where anonymous_session_id = ${session}`;
            for (const { id } of await mine) {
                await database.sql`delete from analysis_perception_runs where analysis_id = ${id}`;
                await database.sql`delete from evidence_assets where analysis_id = ${id}`;
                await database.sql`delete from incident_candidates where analysis_id = ${id}`;
                await database.sql`delete from shots where analysis_id = ${id}`;
                await database.sql`delete from processing_job_events where job_id in
                    (select id from processing_jobs where analysis_id = ${id})`;
                await database.sql`delete from processing_jobs where analysis_id = ${id}`;
                await database.sql`delete from analyses where id = ${id}`;
            }
            await database.sql`delete from video_assets where anonymous_session_id = ${session}`;
            await database.sql`delete from anonymous_sessions where id = ${session}`;
        }
    });
    afterAll(async () => {
        await database.close();
    });

    // 임대 중인 첫 분석 작업 하나와 원본 기록 생성
    const analysisJob = async () => {
        const session = randomUUID(), video = randomUUID();
        const analysis = randomUUID(), job = randomUUID();
        const source = randomBytes(32);
        const token = randomBytes(32).toString("hex");
        const hasher = new Sha256();
        const tokenHash = Buffer.from(await hasher.sha256(token));
        sessions.push(session);
        await database.sql`insert into anonymous_sessions(id, token_hash, created_at, expires_at)
            values (${session}, ${randomBytes(32)}, ${NOW}, ${EXPIRES})`;
        await database.sql`insert into video_assets(
                id, anonymous_session_id, object_key, content_sha256, content_type,
                size_bytes, status, rights_confirmed_at, created_at, expires_at)
            values (${video}, ${session}, ${`tests/${video}.mp4`}, ${source}, 'video/mp4',
                100, 'VALID', ${NOW}, ${NOW}, ${EXPIRES})`;
        await database.sql`insert into analyses(
                id, anonymous_session_id, video_asset_id, status, retention_class,
                source_fingerprint, pipeline_version, media_policy_version, created_at, expires_at)
            values (${analysis}, ${session}, ${video}, 'QUEUED', 'TEMPORARY',
                ${source}, 'video-cues-fast-v1', 'media-v1', ${NOW}, ${EXPIRES})`;
        await database.sql`insert into processing_jobs(
                id, analysis_id, job_type, status, payload_version, job_revision, attempt,
                max_attempts, lease_owner, lease_token_hash, lease_until, created_at, updated_at)
            values (${job}, ${analysis}, 'ANALYZE_VIDEO', 'PROCESSING', 1, 2, 1,
                3, 'worker-1', ${tokenHash}, ${EXPIRES}, ${NOW}, ${NOW})`;
        return { session, video, analysis, job, source: source.toString("hex"), token, tokenHash };
    };
    type Setup = Awaited<ReturnType<typeof analysisJob>>;

    // 처리 단계와 점수판 관측을 담은 결과 전송 자료 생성
    const payload = (
        setup: Setup, stage: Stage, board?: Scoreboard, job: string = setup.job
    ): AnalysisPayload => {
        // 고정 식별자를 현재 분석과 작업의 저장 경로로 교체
        const path = (key: string, owner: string) =>
            key.replace(PERCEPTION_ANALYSIS_ID, setup.analysis).replace(PERCEPTION_JOB_ID, owner);
        const base = structuredClone(perceptionPayload());
        const { perception, ...rest } = base;
        const cues = {
            ...rest,
            pipelineVersion: stage,
            // 두 단계가 함께 쓰는 증거는 첫 작업의 저장 경로를 유지
            evidence: base.evidence!.map((item) => ({
                ...item, objectKey: path(item.objectKey, setup.job)
            })),
            ...(board ? { scoreboard: board } : {})
        };
        if (stage === "video-cues-fast-v1") return cues;
        return {
            ...cues,
            perception: {
                ...perception!,
                sourceSha256: setup.source,
                artifact: {
                    ...perception!.artifact,
                    objectKey: path(perception!.artifact.objectKey, job)
                }
            }
        };
    };

    // 저장 파일 확인을 거쳐 작업 결과 하나 제출
    const submission = async (setup: Setup, body: AnalysisPayload, job: string = setup.job) => {
        // 제출한 증거와 관측 산출물의 저장 상태 구성
        const heads = new Map([
            ...body.evidence!.map((item) => [item.objectKey, item.contentSha256, 2_048] as const),
            ...(body.perception
                ? [[
                    body.perception.artifact.objectKey,
                    body.perception.artifact.contentSha256,
                    body.perception.artifact.sizeBytes
                ] as const]
                : [])
        ].map(([key, hash, sizeBytes]) => [
            key, { sizeBytes, contentSha256: Uint8Array.from(Buffer.from(hash, "hex")) }
        ]));
        return result({
            clock: { now: () => new Date(NOW) },
            hasher: new Sha256(),
            repository: new JobStore(database, () => new Date(NOW)),
            storage: { head: async (key: string) => heads.get(key) ?? null }
        })({
            jobId: job, workerId: "worker-1", jobRevision: 2, leaseToken: setup.token, payload: body
        });
    };

    // 첫 단계가 등록한 보강 작업을 임대 상태로 바꾸고 식별자 반환
    const enrichment = async (setup: Setup): Promise<string> => {
        const [row] = await database.sql<{ id: string }[]>`
            update processing_jobs
            set status = 'PROCESSING', job_revision = 2, attempt = 1, lease_owner = 'worker-1',
                lease_token_hash = ${setup.tokenHash}, lease_until = ${EXPIRES}
            where analysis_id = ${setup.analysis} and job_type = 'ENRICH_PERCEPTION'
            returning id`;
        return row!.id;
    };

    // 분석에 저장된 점수판 관측 조회
    const stored = async (setup: Setup): Promise<unknown> => {
        const [row] = await database.sql<{ scoreboard: unknown }[]>`
            select scoreboard from analyses where id = ${setup.analysis}`;
        return row?.scoreboard;
    };

    // 소유자의 상태 조회로 읽은 점수판 관측 반환
    const viewed = async (setup: Setup): Promise<unknown> => {
        const snapshot = await new StatusStore(database).status({
            anonymousSessionId: setup.session, videoAssetId: setup.video, now: NOW
        });
        return snapshot?.analysis?.scoreboard;
    };

    it.each<[string, Stage, Scoreboard]>([
        ["fast stage observation", "video-cues-fast-v1", scoreboard()],
        ["fast stage absence", "video-cues-fast-v1", unseenboard()],
        ["single stage observation", "video-local-observers-v1", scoreboard()]
    ])("%s storage", async (_, stage, board) => {
        const setup = await analysisJob();
        expect(await submission(setup, payload(setup, stage, board))).toEqual({ kind: "ACCEPTED" });
        // 저장 값과 상태 조회 값이 제출한 관측과 같은지 확인
        expect(await stored(setup)).toEqual(board);
        expect(await viewed(setup)).toEqual(board);
    });

    it("enrichment without scoreboard change", async () => {
        const setup = await analysisJob();
        await submission(setup, payload(setup, "video-cues-fast-v1", scoreboard()));
        const job = await enrichment(setup);
        const body = payload(setup, "video-local-observers-v1", undefined, job);
        expect(await submission(setup, body, job)).toEqual({ kind: "ACCEPTED" });
        // 보강 완료 뒤에도 첫 단계의 점수판 관측 유지 확인
        expect(await stored(setup)).toEqual(scoreboard());
        expect(await viewed(setup)).toEqual(scoreboard());
    });

    it("enrichment scoreboard rejection", async () => {
        const setup = await analysisJob();
        await submission(setup, payload(setup, "video-cues-fast-v1", scoreboard()));
        const job = await enrichment(setup);
        const body = payload(setup, "video-local-observers-v1", unseenboard(), job);
        expect(await submission(setup, body, job)).toEqual({
            kind: "INVALID_RESULT", reason: "CONTEXT"
        });
        // 거부한 관측이 첫 단계의 값을 바꾸지 않았는지 확인
        expect(await stored(setup)).toEqual(scoreboard());
    });

    it("earlier first stage without scoreboard", async () => {
        const setup = await analysisJob();
        expect(await submission(setup, payload(setup, "video-cues-fast-v1"))).toEqual({
            kind: "ACCEPTED"
        });
        const job = await enrichment(setup);
        const body = payload(setup, "video-local-observers-v1", undefined, job);
        expect(await submission(setup, body, job)).toEqual({ kind: "ACCEPTED" });
        // 관측 없이 저장된 분석의 빈 값 조회 확인
        expect(await stored(setup)).toBeNull();
        expect(await viewed(setup)).toBeNull();
    });
});
