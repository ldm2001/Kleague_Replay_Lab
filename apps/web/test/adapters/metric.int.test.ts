import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { statusStore } from "@replay/adapters";
import { client } from "@replay/database";
import { CARRIED_REASON, IMPEDED_REASON } from "@replay/shared-types";

// 지표 계산에 쓰이는 쌍 관측 표본의 입력값 정의
type Sample = Readonly<{
    // 표본 시각 밀리초
    endMs: number;
    // 직전 표본 시각 밀리초
    startMs?: number;
    // 두 선수의 지면 발끝 거리 미터
    pitch?: number;
    // 경기장 좌표의 재투영 오차 픽셀
    error?: number;
    // 페널티박스 경계까지의 부호 거리 미터
    margin?: number;
    // 두 선수의 상자 간격 픽셀
    gap?: number;
    // 상체 기울기 각도
    tilt?: number;
    // 둘째 참여자의 상체 기울기 각도
    tiltB?: number;
    // 발과 공 거리 픽셀
    ball?: number;
    // 태클 가설 표지 여부
    tackle?: boolean;
    // 잡기 가설 표지 여부
    holding?: boolean;
    // 잡힌 상대의 막힘 사유 여부
    impeded?: boolean;
    // 잡는 행위의 방향
    direction?: "A_TO_B" | "B_TO_A";
    // 첫째와 둘째 참여자의 추적 식별자
    pair?: readonly [string, string];
    // 이월 표지 여부
    carried?: boolean;
    // 보관 기한 경과 여부
    expired?: boolean;
}>;

// 별도 시험 데이터베이스에서 이월 행과 기존 장면 지표의 분리 및 접촉 지표 집계 확인
describe.skipIf(!process.env.DATABASE_URL)("장면 지표와 접촉 지표", () => {
    // 데이터베이스 시험용 연결 준비
    const database = process.env.DATABASE_URL ? client() : null;
    // 연결이 없으면 시험 구성 중단
    if (!database) return;
    // 상태 조회 저장소 준비
    const status = statusStore(database);
    // 현재 시각과 만료 시각 준비
    const now = "2026-12-22T00:00:00.000Z";
    const expires = "2026-12-23T00:00:00.000Z";
    // 이미 지난 생성 시각과 만료 시각 준비
    const oldStart = "2026-12-20T00:00:00.000Z";
    const oldEnd = "2026-12-21T00:00:00.000Z";
    // 내용 해시 계산
    const hash = (value: string) => createHash("sha256").update(value).digest();
    // 시험별 세션과 영상과 분석 및 작업 식별자 보관 변수 생성
    let session: string;
    let video: string;
    let analysis: string;
    let job: string;

    beforeEach(async () => {
        // 1초부터 5초까지의 후보 한 건을 가진 분석 생성
        session = randomUUID();
        video = randomUUID();
        analysis = randomUUID();
        job = randomUUID();
        await database.sql`insert into anonymous_sessions (id, token_hash, created_at, expires_at) values (${session}, ${hash(session)}, ${now}, ${expires})`;
        await database.sql`insert into video_assets (id, anonymous_session_id, object_key, content_sha256, content_type, size_bytes, status, rights_confirmed_at, created_at, expires_at) values (${video}, ${session}, ${video}, ${hash(video)}, 'video/mp4', 100, 'VALID', ${now}, ${now}, ${expires})`;
        await database.sql`insert into analyses (id, anonymous_session_id, video_asset_id, source_fingerprint, status, retention_class, created_at, expires_at) values (${analysis}, ${session}, ${video}, ${hash(video)}, 'CANDIDATES_READY', 'TEMPORARY', ${now}, ${expires})`;
        await database.sql`
          insert into processing_jobs (
            id, analysis_id, job_type, status, payload_version, job_revision, attempt, max_attempts,
            stage, progress_percent, created_at, updated_at
          ) values (
            ${job}, ${analysis}, 'ANALYZE_VIDEO', 'SUCCEEDED'::job_status, 1, 1, 0, 3,
            'SUCCEEDED'::job_stage, 100, ${now}, ${now}
          )`;
        await database.sql`
          insert into incident_candidates (
            id, analysis_id, candidate_index, review_scenario, start_ms, end_ms, anchor_ms,
            detection_confidence, camera_sufficiency, reasons, shot_indices, review_status
          ) values (
            ${randomUUID()}, ${analysis}, 1, 'PENALTY_NOT_GIVEN', 1000, 5000, 3000,
            .8, 'HIGH', '[]'::jsonb, '[0]'::jsonb, 'UNREVIEWED'
          )`;
    });
    afterEach(async () => {
        // 시험 자료 삭제
        await database.sql`delete from analyses where anonymous_session_id = ${session}`;
        await database.sql`delete from video_assets where anonymous_session_id = ${session}`;
        await database.sql`delete from anonymous_sessions where id = ${session}`;
    });
    afterAll(() => database.close());

    // 측정값 한 칸 생성
    const reading = (value: number | undefined) =>
        value === undefined ? { state: "UNKNOWN", value: null } : { state: "MEASURED", value };

    // 표본의 행동 표지 생성
    const action = (sample: Sample) => {
        // 태클 가설 표지 반환
        if (sample.tackle) {
            return {
                state: "HYPOTHESIS",
                value: "TACKLE_MOTION",
                reasons: ["TACKLE_EPISODE_DETECTED"]
            };
        }
        // 잡기 가설 표지와 막힘 사유 반환
        if (sample.holding) {
            const reasons = ["HOLDING_EPISODE_DETECTED"];
            return {
                state: "HYPOTHESIS",
                value: "HOLDING_MOTION",
                reasons: sample.impeded ? [...reasons, IMPEDED_REASON] : reasons
            };
        }
        // 이월 여부만 담은 미확인 표지 반환
        return {
            state: "UNKNOWN",
            value: null,
            reasons: sample.carried ? [CARRIED_REASON] : []
        };
    };

    // 쌍 관측 행 저장
    const rowsWith = async (
        options: Readonly<{ jobId?: string; jobRevision?: number; sourceSha256?: Buffer }>,
        ...samples: readonly Sample[]
    ) => {
        const targetJob = options.jobId ?? job;
        const targetRevision = options.jobRevision ?? 1;
        const targetSource = options.sourceSha256 ?? hash(video);
        for (const sample of samples) {
            const observation = {
                startMs: sample.startMs ?? sample.endMs,
                endMs: sample.endMs,
                participantA: { trackId: sample.pair?.[0] ?? "person-a" },
                participantB: { trackId: sample.pair?.[1] ?? "person-b" },
                direction: sample.holding
                    ? { state: "HYPOTHESIS", value: sample.direction ?? "A_TO_B" }
                    : { state: "UNKNOWN", value: null },
                measurements: {
                    pitchFootDistanceM: reading(sample.pitch),
                    pitchReprojErrorPx: reading(
                        sample.pitch === undefined ? undefined : (sample.error ?? 3)
                    ),
                    penaltyBoxMarginM: reading(sample.margin),
                    boxGap: reading(sample.gap),
                    aTorsoTiltAngle: reading(sample.tilt),
                    bTorsoTiltAngle: reading(sample.tiltB),
                    aFootToBallDistance: reading(sample.ball)
                },
                actionType: action(sample)
            };
            await database.sql`
              insert into analysis_incident_observations (
                analysis_id, job_id, job_revision, source_sha256, artifact_sha256, schema_version,
                observation_id, candidate_id, content_sha256, observation, reasons, created_at, expires_at
              ) values (
                ${analysis}, ${targetJob}, ${targetRevision}, ${targetSource}, ${hash("artifact")}, 'private-incidents-v1',
                ${randomUUID()}, 'candidate', ${hash("content")}, ${JSON.stringify(observation)}::jsonb,
                '[]'::jsonb, ${sample.expired ? oldStart : now}, ${sample.expired ? oldEnd : expires}
              )`;
        }
    };

    // 기본 완료 작업에 쌍 관측 행 저장
    const rows = async (...samples: readonly Sample[]) => rowsWith({}, ...samples);

    // 소리 신호 목록을 담은 인식 실행 기록 저장
    const sounds = async (...cues: readonly { startMs: number; kind?: string }[]) => {
        // 저장 규칙에 맞춘 산출물 경로와 요약 구성
        const artifact = hash("sounds");
        const key = `perception/${analysis}/${job}/1/${artifact.toString("hex")}.jsonl.gz`;
        const summary = { incidents: [], admission: {}, audio: { cues } };
        await database.sql`
          insert into analysis_perception_runs (
            analysis_id, job_id, job_revision, schema_version, pipeline_version, source_sha256,
            artifact_object_key, artifact_sha256, artifact_size_bytes, model_provenance, summary,
            created_at, expires_at
          ) values (
            ${analysis}, ${job}, 1, 'perception-run-v2', 'video-local-observers-av-v1',
            ${hash(video)}, ${key}, ${artifact}, 100, '[{}, {}, {}]'::jsonb,
            ${JSON.stringify(summary)}::jsonb, ${now}, ${expires}
          )`;
    };

    // 저장된 후보의 장면 지표와 접촉 지표 조회
    const metrics = async () => {
        const media = await status.analysis({
            anonymousSessionId: session,
            analysisId: analysis,
            now
        });
        const [candidate] = media?.analysis?.candidates ?? [];
        return {
            scene: candidate?.sceneMetric ?? null,
            contact: candidate?.contactMetric ?? null
        };
    };

    it("동작 표지의 공 거리는 표지가 붙은 행에서만 집계", async () => {
        // 표지가 없는 쌍 옆의 공과 공이 측정되지 않은 표지 행 저장
        await rows({ endMs: 2000, pitch: 0.9, ball: 30 }, { endMs: 2100, pitch: 0.9, tackle: true });
        expect((await metrics()).scene).toMatchObject({
            hypCount: 1,
            minBallDist: 30,
            hypMinBallDist: null
        });
        // 표지가 붙은 행에서 측정된 거리만 반영 확인
        await rows({ endMs: 2200, pitch: 0.9, ball: 506, tackle: true });
        expect((await metrics()).scene).toMatchObject({
            hypCount: 2,
            minBallDist: 30,
            hypMinBallDist: 506
        });
    });

    it("잡기 표지만 붙은 근접 행은 접촉으로 세지 않음", async () => {
        // 나란히 달려 가깝지만 다른 충격 단서가 없는 잡기 표지 행 저장
        await rows({ endMs: 2000, pitch: 0.9, tilt: 10, holding: true });
        const label = await metrics();
        expect(label.scene).toMatchObject({ hypCount: 1, closeContactFrames: 0 });
        expect(label.contact).toMatchObject({ closeContactFrames: 0 });
        // 큰 기울기가 함께 잰 잡기 행과 태클 표지 행은 접촉으로 집계 확인
        await rows(
            { endMs: 2100, pitch: 0.9, tilt: 40, holding: true },
            { endMs: 2200, pitch: 0.9, tilt: 10, tackle: true }
        );
        const contact = await metrics();
        expect(contact.scene).toMatchObject({ closeContactFrames: 2 });
        expect(contact.contact).toMatchObject({ closeContactFrames: 2 });
    });

    it("막힘 사유가 붙은 잡기 행과 그 쌍의 지면 거리 집계", async () => {
        // 잡기 표지가 없는 후보는 근거 없음으로 기록 확인
        await rows({ endMs: 2000, pitch: 0.4, margin: -3 });
        expect((await metrics()).scene).toMatchObject({
            holdImpededFrames: 0,
            holdFallFrames: 0,
            holdWhistleMs: null,
            holdPitchDistM: null,
            holdBoxMarginM: null
        });
        // 더 가까운 다른 쌍 대신 잡기 쌍의 거리와 위치와 막힘 행만 집계 확인
        await rows(
            { endMs: 2100, pitch: 0.9, margin: 12, holding: true },
            { endMs: 2200, pitch: 0.8, margin: 11, holding: true, impeded: true },
            { endMs: 2300, pitch: 1.1, margin: 10, holding: true },
            { endMs: 2400, pitch: 0.1, margin: 1, error: 11, holding: true }
        );
        expect((await metrics()).scene).toMatchObject({
            minPitchDistM: 0.4,
            holdImpededFrames: 1,
            holdPitchDistM: 0.8,
            holdBoxMarginM: 11
        });
    });

    it("잡힌 상대가 1초 안에 넘어진 표본 시각만 집계", async () => {
        // 잡는 선수와 잡힌 상대와 옆 선수의 이름 준비
        const [holder, held, other] = ["holder", "held", "other"];
        // 잡기 전후 시각과 다른 선수와 작은 기울기는 넘어짐에서 제외 확인
        await rows(
            { endMs: 2000, holding: true, pair: [holder, held] },
            { endMs: 1900, tilt: 60, pair: [held, other] },
            { endMs: 3001, tilt: 60, pair: [held, other] },
            { endMs: 2400, tilt: 31.9, pair: [held, other] },
            { endMs: 2700, tilt: 60, pair: [holder, other] },
            { endMs: 2800, tilt: 60, pair: [other, held] }
        );
        expect((await metrics()).scene).toMatchObject({ holdFallFrames: 0 });
        // 한 시각에 여러 쌍으로 기록된 같은 선수의 넘어짐은 한 번만 집계 확인
        await rows(
            { endMs: 2300, tilt: 40, pair: [held, other] },
            { endMs: 2300, tiltB: 40, pair: [holder, held] }
        );
        expect((await metrics()).scene).toMatchObject({ holdFallFrames: 1 });
        // 쌍이 끊겨 이어 붙인 행의 넘어짐도 집계 확인
        await rows({ endMs: 3000, tiltB: 32, pair: [other, held], carried: true });
        expect((await metrics()).scene).toMatchObject({ holdFallFrames: 2 });
    });

    it("반대 방향의 잡기는 첫째 참여자의 넘어짐을 집계", async () => {
        // 둘째 참여자가 잡은 행과 두 참여자의 넘어짐 저장
        await rows(
            { endMs: 2000, holding: true, direction: "B_TO_A" },
            { endMs: 2300, tilt: 40 },
            { endMs: 2500, tiltB: 40 }
        );
        expect((await metrics()).scene).toMatchObject({ holdFallFrames: 1 });
    });

    it("잡기 표본부터 3초 안의 첫 휘슬 시각만 기록", async () => {
        // 잡기 전 휘슬과 3초 뒤 휘슬과 휘슬이 아닌 소리는 제외 확인
        await sounds({ startMs: 1900 }, { startMs: 2100, kind: "SPEECH" }, { startMs: 5300 });
        await rows({ endMs: 2000, startMs: 1500, holding: true });
        expect((await metrics()).scene).toMatchObject({ holdWhistleMs: null });
        // 이어진 잡기 표본에서 3초 안에 든 휘슬 시각 기록 확인
        await rows({ endMs: 2400, startMs: 1500, holding: true });
        expect((await metrics()).scene).toMatchObject({ holdWhistleMs: 5300 });
    });

    it("이월 행이 더해져도 기존 장면 지표는 같은 값 유지", async () => {
        // 넘어짐이 뒤따르지 않은 직접 관측 근접 행 저장
        await rows({ endMs: 2000, pitch: 0.9, tilt: 10 });
        const before = await metrics();
        expect(before.scene).toMatchObject({
            obsCount: 1,
            maxTilt: 10,
            minPitchDistM: 0.9,
            closeContactFrames: 0,
            contactFallFrames: 0
        });
        // 더 가깝고 더 기운 이월 행과 근접 뒤 넘어짐에 해당하는 이월 행 추가
        await rows(
            { endMs: 2400, pitch: 2, tilt: 60, carried: true },
            { endMs: 2600, pitch: 0.4, tilt: 80, carried: true }
        );
        const after = await metrics();
        expect(after.scene).toEqual(before.scene);
        // 접촉 지표는 이월 행까지 집계
        expect(before.contact).toEqual({
            closeContactFrames: 0,
            contactFallFrames: 0,
            contactMinMs: null,
            contactMaxMs: null,
            minPitchDistM: 0.9
        });
        expect(after.contact).toEqual({
            closeContactFrames: 1,
            contactFallFrames: 2,
            contactMinMs: 2600,
            contactMaxMs: 2600,
            minPitchDistM: 0.4
        });
    });

    it("점 네 개로만 맞춰 오차가 0인 좌표의 행은 접촉 지표에서 제외", async () => {
        // 오차를 검증할 점이 없는 이월 행과 오차가 남은 이월 행 저장
        await rows(
            { endMs: 2000, pitch: 0.2, error: 0, gap: 0, tilt: 60, carried: true },
            { endMs: 2200, pitch: 1.1, tilt: 45, carried: true },
            { endMs: 2400, pitch: 0.3, error: 0, gap: 0, tilt: 70, carried: true }
        );
        expect((await metrics()).contact).toEqual({
            closeContactFrames: 1,
            contactFallFrames: 1,
            contactMinMs: 2200,
            contactMaxMs: 2200,
            minPitchDistM: 1.1
        });
    });

    it("오차가 0인 직접 관측 행은 기존 장면 지표에만 지금처럼 집계", async () => {
        await rows({ endMs: 2000, pitch: 0.9, error: 0, tilt: 40 });
        const { scene, contact } = await metrics();
        expect(scene).toMatchObject({
            obsCount: 1,
            minPitchDistM: 0.9,
            closeContactFrames: 1,
            contactFallFrames: 1
        });
        expect(contact).toBeNull();
    });

    it("이월 행만 있는 후보는 기존 지표 없이 접촉 지표만 보유", async () => {
        await rows(
            { endMs: 3000, pitch: 0.6, tilt: 45, carried: true },
            { endMs: 3200, gap: 1, tilt: 50, carried: true }
        );
        const { scene, contact } = await metrics();
        expect(scene).toBeNull();
        // 지면 거리가 없는 행은 상자 간격으로 근접 판별
        expect(contact).toEqual({
            closeContactFrames: 2,
            contactFallFrames: 1,
            contactMinMs: 3000,
            contactMaxMs: 3200,
            minPitchDistM: 0.6
        });
    });

    it("관측 행이 없는 후보는 두 지표 모두 미보유", async () => {
        expect(await metrics()).toEqual({ scene: null, contact: null });
    });

    it("접촉 지표는 표본 시각이 후보 범위 안인 행만 집계", async () => {
        // 시작 시각만 범위 안인 행과 범위 앞뒤 끝 시각의 행 및 기한이 지난 행 저장
        await rows(
            { startMs: 700, endMs: 1000, pitch: 0.8, tilt: 40 },
            { startMs: 4900, endMs: 5000, pitch: 0.7, tilt: 40 },
            { startMs: 4800, endMs: 5200, pitch: 0.3, tilt: 40 },
            { endMs: 3000, pitch: 0.1, tilt: 40, expired: true }
        );
        const { scene, contact } = await metrics();
        // 기존 지표는 지금과 같이 구간이 걸친 행까지 집계
        expect(scene).toMatchObject({
            obsCount: 3,
            closeContactFrames: 3,
            minPitchDistM: 0.3
        });
        expect(contact).toEqual({
            closeContactFrames: 2,
            contactFallFrames: 2,
            contactMinMs: 1000,
            contactMaxMs: 5000,
            minPitchDistM: 0.7
        });
    });

    it("접촉 뒤 넘어짐도 표본 시각이 후보 범위 안인 행만 인정", async () => {
        // 후보 끝을 넘긴 시각에 기울기가 관측된 넘어짐 행 저장
        await rows(
            { endMs: 4800, pitch: 0.9, tilt: 10 },
            { startMs: 4900, endMs: 5300, pitch: 1.5, tilt: 50 }
        );
        const { scene, contact } = await metrics();
        expect(scene?.contactFallFrames).toBe(1);
        expect(contact?.contactFallFrames).toBe(0);
    });

    it("다중 리비전과 작업 유형에서 최신 ENRICH_PERCEPTION 관측만 집계", async () => {
        const enrichJob = randomUUID();
        await database.sql`
          insert into processing_jobs (
            id, analysis_id, job_type, status, payload_version, job_revision, attempt, max_attempts,
            stage, progress_percent, created_at, updated_at
          ) values (
            ${enrichJob}, ${analysis}, 'ENRICH_PERCEPTION', 'SUCCEEDED'::job_status, 1, 2, 0, 3,
            'SUCCEEDED'::job_stage, 100, ${now}, ${now}
          )`;
        await rows({ endMs: 2000, pitch: 0.3, tilt: 50 });
        await rowsWith(
            { jobId: enrichJob, jobRevision: 2 },
            { endMs: 2100, pitch: 1.2, tilt: 15 }
        );
        const { scene, contact } = await metrics();
        expect(scene).toMatchObject({ obsCount: 1, minPitchDistM: 1.2, maxTilt: 15 });
        expect(contact).toMatchObject({ closeContactFrames: 0, contactFallFrames: 0 });
    });

    it("미완료 작업과 원본 해시 불일치 관측은 지표에서 제외", async () => {
        const queuedJob = randomUUID();
        await database.sql`
          insert into processing_jobs (
            id, analysis_id, job_type, status, payload_version, job_revision, attempt, max_attempts,
            stage, progress_percent, created_at, updated_at
          ) values (
            ${queuedJob}, ${analysis}, 'ENRICH_PERCEPTION', 'QUEUED'::job_status, 1, 2, 0, 3,
            'QUEUED'::job_stage, 0, ${now}, ${now}
          )`;
        await rowsWith({ jobId: queuedJob, jobRevision: 2 }, { endMs: 2000, pitch: 0.4, tilt: 45 });
        await rowsWith({ sourceSha256: hash("other-video") }, { endMs: 2200, pitch: 0.5, tilt: 45 });
        expect(await metrics()).toEqual({ scene: null, contact: null });
    });
});
