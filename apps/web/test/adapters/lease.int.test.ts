import { createHash, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { jobStore } from "@replay/adapters";
import { client } from "@replay/database";
import {
    expiredLease,
    heldLease,
    openLease,
    validLease,
    type LeaseRow
} from "../../src/adapters/job/lease";

// 작업 임대 갱신과 마지막 시도 종료 검증
describe.skipIf(!process.env.DATABASE_URL)("작업 수명", () => {
    // 데이터베이스 시험용 입력 조건 준비
    const database = process.env.DATABASE_URL ? client() : null;
    // 데이터베이스 부정 조건에 따른 처리 경로 분기
    if (!database) return;
    // 저장소 시험용 작업 저장소 결과 준비
    const store = jobStore(database);
    // 세션목록 시험용 0개 항목 목록 준비
    const sessions: string[] = [];
    // 현재시각 시험용 2026 09 00 00 준비
    const now = "2026-09-05T00:00:00.000Z";
    // 임대 시험용 2026 09 01 00 준비
    const lease = "2026-09-05T00:01:00.000Z";
    // 해시 시험용 해시 결과 갱신 결과 해시 결과 준비
    const hash = createHash("sha256").update("lease-test").digest();
    // 새 작업자 임대에 저장할 기존 임대와 다른 토큰 해시 준비
    const successor = createHash("sha256").update("new-worker-lease").digest();

    // 새 작업자가 고정 시각에 다른 임대 해시로 작업 선점
    const jobLease = (jobType: "VALIDATE_VIDEO" | "ANALYZE_VIDEO") => store.lease({
        workerId: "new-worker",
        jobType,
        now,
        leaseUntil: lease,
        leaseTokenHash: successor
    });

    afterEach(async () => {
        // 세션목록 구간치환 결과의 각 사례 순회
        for (const session of sessions.splice(0)) {
            // 분석 삭제
            await database.sql`delete from analyses where anonymous_session_id = ${session}`;
            // 영상 자산 삭제
            await database.sql`delete from video_assets where anonymous_session_id = ${session}`;
            // 익명 세션 삭제
            await database.sql`delete from anonymous_sessions where id = ${session}`;
        }
    });
    afterAll(() => database.close());

    // 검증용 입력 모형 구성하며 임대 기한이 없으면 임대 없는 대기 작업으로 구성
    const fixture = async (
        kind: "VALIDATE_VIDEO" | "ANALYZE_VIDEO",
        until: string | null,
        attempt: number
    ) => {
        // 다른 작업과 분리된 세션 생성
        const [session, video, analysis, job] = Array.from({ length: 4 }, () => randomUUID());
        // 세션목록 추가 결과 처리 수행
        sessions.push(session!);
        // 익명 세션 삽입
        await database.sql`insert into anonymous_sessions (id, token_hash, created_at, expires_at) values (${session!}, ${Buffer.from(session!)}, ${now}, '2026-09-06')`;
        // 영상 자산 삽입
        await database.sql`insert into video_assets (id, anonymous_session_id, object_key, content_sha256, content_type, size_bytes, status, rights_confirmed_at, created_at, expires_at) values (${video!}, ${session!}, ${video!}, ${hash}, 'video/mp4', 100, ${kind === "ANALYZE_VIDEO" ? "VALID" : "VALIDATING"}, ${now}, ${now}, '2026-09-06')`;
        // 종류 비교 조건에 따른 처리 경로 분기
        if (kind === "ANALYZE_VIDEO") {
            // 분석 삽입
            await database.sql`insert into analyses (id, anonymous_session_id, video_asset_id, status, retention_class, created_at, expires_at) values (${analysis!}, ${session!}, ${video!}, 'QUEUED', 'TEMPORARY', ${now}, '2026-09-06')`;
        }
        // 임대 기한 유무로 처리 중 작업과 대기 작업 구분
        const leased = until !== null;
        // 영상 처리 작업 삽입
        await database.sql`
            insert into processing_jobs (
                id, video_asset_id, analysis_id, job_type, status, payload_version,
                job_revision, attempt, max_attempts, lease_owner, lease_token_hash,
                lease_until, stage, progress_percent, created_at, updated_at
            ) values (
                ${job!}, ${kind === "VALIDATE_VIDEO" ? video! : null},
                ${kind === "ANALYZE_VIDEO" ? analysis! : null}, ${kind},
                ${leased ? "PROCESSING" : "QUEUED"}, 1, 1, ${attempt}, 3,
                ${leased ? "review-worker" : null}, ${leased ? hash : null}, ${until},
                ${leased ? "BUILDING_EVIDENCE" : "QUEUED"}, ${leased ? 70 : 0}, ${now}, ${now}
            )
        `;
        // 세션 및 영상 및 분석 및 작업 자료 반환
        return { session: session!, video: video!, analysis: analysis!, job: job! };
    };
    // 보존 이탈 조건의 생성 시각
    const earlier = "2026-09-04T00:00:00.000Z";
    // 현재 시각보다 앞선 보존 기한
    const lapsed = "2026-09-04T12:00:00.000Z";
    // 시험자료로 만든 작업 대상 식별자 묶음
    type Target = Awaited<ReturnType<typeof fixture>>;
    // 작업 대상이나 소유 세션을 보존 규칙 밖으로 보내는 조건별 갱신 정의
    const lapses = {
        // 원본 영상 보존 기한 경과
        "원본 만료": (target: Target) => database.sql`
            update video_assets set created_at = ${earlier}, expires_at = ${lapsed}
            where id = ${target.video}
        `,
        // 원본 영상 객체 삭제
        "원본 삭제": (target: Target) => database.sql`
            update video_assets set object_deleted_at = ${now} where id = ${target.video}
        `,
        // 소유 세션 폐기
        "세션 폐기": (target: Target) => database.sql`
            update anonymous_sessions set revoked_at = ${now} where id = ${target.session}
        `,
        // 소유 세션 기한 경과
        "세션 만료": (target: Target) => database.sql`
            update anonymous_sessions set created_at = ${earlier}, expires_at = ${lapsed}
            where id = ${target.session}
        `,
        // 분석 보존 기한 경과
        "분석 만료": (target: Target) => database.sql`
            update analyses set created_at = ${earlier}, expires_at = ${lapsed}
            where id = ${target.analysis}
        `
    };

    it("늦은 진행 보고", async () => {
        // 시험자료 결과를 작업에 저장
        const { job } = await fixture("ANALYZE_VIDEO", lease, 1);
        // 요청 시험 입력으로 작업 식별자 및 작업자 식별자 작업자 및 작업 개정번호 1 및 임대 토큰 해시 자료 생성
        const request = {
            jobId: job,
            workerId: "review-worker",
            jobRevision: 1,
            leaseTokenHash: hash,
            stage: "SEGMENTING" as const,
            progressPercent: 10,
            now,
            leaseUntil: lease,
            message: "worker-heartbeat"
        };
        // 저장소 진행률 결과의 종류 지정 문자열 및 단계 근거 및 진행률 백분율 70 자료의 필드 일치 확인
        expect(await store.progress(request)).toMatchObject({
            kind: "UPDATED",
            stage: "BUILDING_EVIDENCE",
            progressPercent: 70
        });
        // 만료되거나 교체된 작업 임대 내용을 포함한 기대 결과 일치 확인
        expect(await store.progress({ ...request, workerId: "other" })).toEqual({
            kind: "STALE_LEASE"
        });
    });

    it.each(["VALIDATE_VIDEO", "ANALYZE_VIDEO"] as const)("마지막 시도 만료 %s", async (kind) => {
        // 시험자료 결과를 대상에 저장
        const target = await fixture(kind, "2026-09-04T23:59:00Z", 3);
        // 저장소 작업선점 결과 처리 수행
        await jobLease(kind);
        // 영상 처리 작업 조회
        const [job] =
            await database.sql`select status, failure_code, lease_owner from processing_jobs where id = ${target.job}`;
        // 처리 실패 내용을 포함한 기대 결과 일치 확인
        expect(job).toEqual({
            status: "FAILED",
            failure_code: "WORKER_TIMEOUT",
            lease_owner: null
        });
        // 작업 상태 이력 조회
        const events =
            await database.sql`select event_type from processing_job_events where job_id = ${target.job}`;
        // 처리 실패 내용을 포함한 기대 결과 일치 확인
        expect(events).toEqual([{ event_type: "FAILED" }]);
        // 종류 비교 조건에 따른 처리 경로 분기
        if (kind === "ANALYZE_VIDEO") {
            // 분석 조회
            const [analysis] =
                await database.sql`select status, state_version from analyses where id = ${target.analysis}`;
            // 처리 실패 내용을 포함한 기대 결과 일치 확인
            expect(analysis).toEqual({ status: "FAILED", state_version: 1 });
        } else {
            // 영상 자산 조회
            const [video] =
                await database.sql`select status, validation_error_code from video_assets where id = ${target.video}`;
            // 거부 내용을 포함한 기대 결과 일치 확인
            expect(video).toEqual({ status: "REJECTED", validation_error_code: "WORKER_TIMEOUT" });
        }
        // 다음 조회에서도 실패 로그를 중복 생성하지 않음
        await jobLease(kind);
        // 작업 처리 이력 조회 결과의 행 수가 1개임 확인
        expect(
            await database.sql`select id from processing_job_events where job_id = ${target.job}`
        ).toHaveLength(1);
    });

    it("유효한 마지막 Lease", async () => {
        // 시험자료 결과를 작업에 저장
        const { job } = await fixture("ANALYZE_VIDEO", lease, 3);
        // 저장소 작업선점 결과 처리 수행
        await jobLease("ANALYZE_VIDEO");
        // 영상 처리 작업 조회
        const [row] = await database.sql`select status from processing_jobs where id = ${job}`;
        // 행 상태의 기대값 지정 문자열 일치 확인
        expect(row?.status).toBe("PROCESSING");
    });

    it("만료 시도마다 종료 이력 하나", async () => {
        // 첫 시도의 임대가 현재 시각에 끝나는 분석 작업 준비
        const { job } = await fixture("ANALYZE_VIDEO", now, 1);
        // 새 작업자가 주어진 시각과 기한으로 분석 작업 선점
        const takeover = (at: string, until: string) => store.lease({
            workerId: "new-worker",
            jobType: "ANALYZE_VIDEO",
            now: at,
            leaseUntil: until,
            leaseTokenHash: successor
        });
        // 만료 시각과 같은 시각의 재선점이 다음 판본과 시도로 넘겨받음 확인
        expect(await takeover(now, lease)).toMatchObject({
            jobId: job,
            jobRevision: 2,
            attempt: 2
        });
        // 두 번째 시도의 임대 만료 뒤 마지막 시도로 넘겨받음 확인
        expect(
            await takeover("2026-09-05T00:02:00.000Z", "2026-09-05T00:03:00.000Z")
        ).toMatchObject({ jobId: job, jobRevision: 3, attempt: 3 });
        // 마지막 시도의 임대 만료 뒤에는 선점 없이 시간 초과로 종료 확인
        expect(
            await takeover("2026-09-05T00:04:00.000Z", "2026-09-05T00:05:00.000Z")
        ).toBeNull();
        // 작업 이력을 판본과 시각 순으로 조회
        const events = await database.sql`
            select event_type, job_revision, attempt, stage, progress_percent, message, created_at
            from processing_job_events where job_id = ${job}
            order by job_revision, created_at
        `;
        // 시도마다 선점 뒤 종료 이력 하나가 남고 만료 재선점의 종료는 직전 임대 기한에 기록됨 확인
        expect(
            events.map((event) => ({
                ...event,
                created_at: new Date(event.created_at).toISOString()
            }))
        ).toEqual([
            {
                event_type: "REQUEUED",
                job_revision: 1,
                attempt: 1,
                stage: "QUEUED",
                progress_percent: 0,
                message: "WORKER_TIMEOUT",
                created_at: now
            },
            {
                event_type: "CLAIMED",
                job_revision: 2,
                attempt: 2,
                stage: "SEGMENTING",
                progress_percent: 0,
                message: null,
                created_at: now
            },
            {
                event_type: "REQUEUED",
                job_revision: 2,
                attempt: 2,
                stage: "QUEUED",
                progress_percent: 0,
                message: "WORKER_TIMEOUT",
                created_at: lease
            },
            {
                event_type: "CLAIMED",
                job_revision: 3,
                attempt: 3,
                stage: "SEGMENTING",
                progress_percent: 0,
                message: null,
                created_at: "2026-09-05T00:02:00.000Z"
            },
            {
                event_type: "FAILED",
                job_revision: 3,
                attempt: 3,
                stage: "FAILED",
                progress_percent: 0,
                message: "WORKER_TIMEOUT",
                created_at: "2026-09-05T00:04:00.000Z"
            }
        ]);
    });

    it("잠긴 만료 작업 건너뜀과 해제 뒤 종료 이력 한 번", async () => {
        // 첫 시도의 임대가 만료된 분석 작업 준비
        const { job } = await fixture("ANALYZE_VIDEO", "2026-09-04T23:59:00.000Z", 1);
        // 다른 선점 트랜잭션처럼 작업 행을 잠근 채 실행한 선점 결과
        const skipped = await database.sql.begin(async (holder) => {
            // 작업 행 잠금
            await holder`select id from processing_jobs where id = ${job} for update`;
            // 잠긴 행을 건너뛴 선점 결과 반환
            return jobLease("ANALYZE_VIDEO");
        });
        // 잠긴 만료 작업을 넘겨받지 않음 확인
        expect(skipped).toBeNull();
        // 건너뛴 선점이 직전 시도 종료와 선점 이력을 남기지 않음 확인
        expect(
            await database.sql`select id from processing_job_events where job_id = ${job}`
        ).toHaveLength(0);
        // 잠금 해제 뒤 선점이 다음 판본과 시도로 넘겨받음 확인
        expect(await jobLease("ANALYZE_VIDEO")).toMatchObject({
            jobId: job,
            jobRevision: 2,
            attempt: 2
        });
        // 작업 이력을 판본과 시각 순으로 조회
        const events = await database.sql`
            select event_type, job_revision, attempt, message
            from processing_job_events where job_id = ${job}
            order by job_revision, created_at
        `;
        // 직전 시도의 시간 초과 재대기와 새 시도의 선점이 한 번씩 남음 확인
        expect(events).toEqual([
            { event_type: "REQUEUED", job_revision: 1, attempt: 1, message: "WORKER_TIMEOUT" },
            { event_type: "CLAIMED", job_revision: 2, attempt: 2, message: null }
        ]);
    });

    it.each([
        { kind: "VALIDATE_VIDEO", lapse: "원본 만료" },
        { kind: "VALIDATE_VIDEO", lapse: "원본 삭제" },
        { kind: "VALIDATE_VIDEO", lapse: "세션 폐기" },
        { kind: "VALIDATE_VIDEO", lapse: "세션 만료" },
        { kind: "ANALYZE_VIDEO", lapse: "분석 만료" },
        { kind: "ANALYZE_VIDEO", lapse: "원본 만료" },
        { kind: "ANALYZE_VIDEO", lapse: "원본 삭제" },
        { kind: "ANALYZE_VIDEO", lapse: "세션 폐기" },
        { kind: "ANALYZE_VIDEO", lapse: "세션 만료" }
    ] as const)("보존 이탈 대기 작업 종료 $kind $lapse", async ({ kind, lapse }) => {
        // 임대 없는 대기 작업 준비
        const target = await fixture(kind, null, 0);
        // 작업 대상이나 소유 세션을 보존 규칙 밖으로 보냄
        await lapses[lapse](target);
        // 저장소 작업선점 결과 처리 수행
        await jobLease(kind);
        // 영상 처리 작업 조회
        const [job] = await database.sql`
            select status, failure_code, retryable, lease_owner
            from processing_jobs where id = ${target.job}
        `;
        // 재시도 없는 원본 소멸 실패로 종료됨 확인
        expect(job).toEqual({
            status: "FAILED",
            failure_code: "SOURCE_UNAVAILABLE",
            retryable: false,
            lease_owner: null
        });
        // 종류 비교 조건에 따른 처리 경로 분기
        if (kind === "ANALYZE_VIDEO") {
            // 분석 조회
            const [analysis] = await database.sql`
                select status, failure_code from analyses where id = ${target.analysis}
            `;
            // 분석이 같은 사유로 실패함 확인
            expect(analysis).toEqual({ status: "FAILED", failure_code: "SOURCE_UNAVAILABLE" });
        } else {
            // 영상 자산 조회
            const [video] = await database.sql`
                select status, validation_error_code from video_assets where id = ${target.video}
            `;
            // 검증 영상이 같은 사유로 거부됨 확인
            expect(video).toEqual({
                status: "REJECTED",
                validation_error_code: "SOURCE_UNAVAILABLE"
            });
        }
        // 작업 상태 이력 조회
        const events = await database.sql`
            select event_type, job_revision, attempt, message
            from processing_job_events where job_id = ${target.job}
        `;
        // 선점되지 않은 작업 행의 판본과 시도 그대로 같은 사유의 실패 이력 한 건 확인
        expect(events).toEqual([
            { event_type: "FAILED", job_revision: 1, attempt: 0, message: "SOURCE_UNAVAILABLE" }
        ]);
        // 다시 선점해도 종료 이력을 중복 기록하지 않음
        await jobLease(kind);
        // 작업 처리 이력 조회 결과의 행 수가 1개임 확인
        expect(
            await database.sql`select id from processing_job_events where job_id = ${target.job}`
        ).toHaveLength(1);
    });

    it("먼저 생성된 보존 이탈 작업 대신 생존 작업 선점", async () => {
        // 선점 순서가 앞서도록 먼저 생성된 대기 작업 준비
        const dead = await fixture("ANALYZE_VIDEO", null, 0);
        // 대기 작업의 생성 시각을 앞당겨 선점 순서의 맨 앞에 둠
        await database.sql`
            update processing_jobs set created_at = ${earlier} where id = ${dead.job}
        `;
        // 먼저 생성된 작업의 분석 보존 기한 경과
        await lapses["분석 만료"](dead);
        // 보존 규칙 안의 대기 작업 준비
        const live = await fixture("ANALYZE_VIDEO", null, 0);
        // 저장소 작업선점 결과를 선점결과에 저장
        const claimed = await jobLease("ANALYZE_VIDEO");
        // 생존 작업만 선점됨 확인
        expect(claimed).toMatchObject({
            jobId: live.job,
            analysisId: live.analysis,
            attempt: 1
        });
        // 보존 이탈 작업 조회
        const [job] = await database.sql`
            select status, failure_code from processing_jobs where id = ${dead.job}
        `;
        // 보존 이탈 작업은 임대 없이 종료됨 확인
        expect(job).toEqual({ status: "FAILED", failure_code: "SOURCE_UNAVAILABLE" });
    });

    it.each(["VALIDATE_VIDEO", "ANALYZE_VIDEO"] as const)(
        "임대 중인 보존 이탈 작업 유지 %s",
        async (kind) => {
            // 임대가 유효한 처리 중 작업 준비
            const target = await fixture(kind, lease, 1);
            // 원본 영상 객체 삭제
            await lapses["원본 삭제"](target);
            // 저장소 작업선점 결과 처리 수행
            await jobLease(kind);
            // 영상 처리 작업 조회
            const [job] = await database.sql`
                select status, lease_owner from processing_jobs where id = ${target.job}
            `;
            // 작업자가 결과를 제출할 때까지 기존 임대 유지 확인
            expect(job).toEqual({ status: "PROCESSING", lease_owner: "review-worker" });
            // 작업 처리 이력이 추가되지 않음 확인
            expect(
                await database.sql`
                    select id from processing_job_events where job_id = ${target.job}
                `
            ).toHaveLength(0);
        }
    );

    it.each([
        { attempt: 1, code: "SOURCE_UNAVAILABLE" },
        { attempt: 3, code: "WORKER_TIMEOUT" }
    ] as const)("만료 임대 보존 이탈 작업 시도 $attempt 종료 $code", async ({ attempt, code }) => {
        // 임대가 만료된 처리 중 분석 작업 준비
        const target = await fixture("ANALYZE_VIDEO", "2026-09-04T23:59:00Z", attempt);
        // 소유 세션 폐기
        await lapses["세션 폐기"](target);
        // 저장소 작업선점 결과 처리 수행
        await jobLease("ANALYZE_VIDEO");
        // 영상 처리 작업 조회
        const [job] = await database.sql`
            select status, failure_code, lease_owner from processing_jobs where id = ${target.job}
        `;
        // 남은 시도가 있으면 원본 소멸 사유로 시도를 소진했으면 시간 초과 사유로 종료됨 확인
        expect(job).toEqual({ status: "FAILED", failure_code: code, lease_owner: null });
        // 작업 상태 이력 조회
        const events = await database.sql`
            select event_type, job_revision, attempt, message, created_at
            from processing_job_events where job_id = ${target.job}
        `;
        // 만료 시도의 판본과 시도로 같은 사유의 실패 이력 한 건이 임대 기한이 아닌 처리 시각에 남음 확인
        expect(
            events.map((event) => ({
                ...event,
                created_at: new Date(event.created_at).toISOString()
            }))
        ).toEqual([
            {
                event_type: "FAILED",
                job_revision: 1,
                attempt,
                message: code,
                created_at: now
            }
        ]);
    });

    it("재대기 중 보존 이탈 작업 종료 이력", async () => {
        // 시도가 남은 처리 중 분석 작업 준비
        const target = await fixture("ANALYZE_VIDEO", lease, 1);
        // 재시도 가능한 실패로 임대 기한까지 재대기 확인
        await expect(
            store.result({
                jobId: target.job,
                workerId: "review-worker",
                jobRevision: 1,
                leaseTokenHash: hash,
                now,
                retryAt: lease,
                payload: {
                    kind: "FAILED",
                    failureCode: "WORKER_TRANSIENT_ERROR",
                    retryable: true
                }
            })
        ).resolves.toEqual({ kind: "ACCEPTED" });
        // 재대기 중 소유 세션 폐기
        await lapses["세션 폐기"](target);
        // 재선점 시각 전의 선점이 넘겨받을 작업 없이 보존 이탈 작업을 닫음 확인
        expect(
            await store.lease({
                workerId: "new-worker",
                jobType: "ANALYZE_VIDEO",
                now: "2026-09-05T00:00:30.000Z",
                leaseUntil: "2026-09-05T00:01:30.000Z",
                leaseTokenHash: successor
            })
        ).toBeNull();
        // 작업 이력을 판본과 시각 순으로 조회
        const events = await database.sql`
            select event_type, job_revision, attempt, message
            from processing_job_events where job_id = ${target.job}
            order by job_revision, created_at
        `;
        // 재대기로 끝난 시도 뒤 같은 판본과 시도 값의 원본 소멸 실패가 작업 종료로 남음 확인
        expect(events).toEqual([
            {
                event_type: "REQUEUED",
                job_revision: 1,
                attempt: 1,
                message: "WORKER_TRANSIENT_ERROR"
            },
            { event_type: "FAILED", job_revision: 1, attempt: 1, message: "SOURCE_UNAVAILABLE" }
        ]);
    });

    it("보존 이탈 원본의 검증 결과 거부 후 실패 보고 접수", async () => {
        // 임대가 유효한 검증 작업 준비
        const target = await fixture("VALIDATE_VIDEO", lease, 1);
        // 원본 영상 보존 기한 경과
        await lapses["원본 만료"](target);
        // 현재 임대의 결과 제출 명령 구성
        const command = {
            jobId: target.job,
            workerId: "review-worker",
            jobRevision: 1,
            leaseTokenHash: hash,
            now
        };
        // 검증 결과가 예외 없이 원본 거부로 끝남 확인
        await expect(
            store.result({
                ...command,
                payload: { kind: "VALIDATED", durationMs: 90_000, width: 1920, height: 1080 }
            })
        ).resolves.toEqual({ kind: "INVALID_RESULT", reason: "SOURCE" });
        // 영상 자산 조회
        const [video] = await database.sql`
            select status from video_assets where id = ${target.video}
        `;
        // 검증 영상 상태가 바뀌지 않음 확인
        expect(video).toEqual({ status: "VALIDATING" });
        // 후속 분석이 생성되지 않음 확인
        expect(
            await database.sql`select id from analyses where video_asset_id = ${target.video}`
        ).toHaveLength(0);
        // 거부 이후 작업자의 실패 보고가 생존 조건과 무관하게 접수됨 확인
        await expect(
            store.result({
                ...command,
                payload: {
                    kind: "FAILED",
                    failureCode: "WORKER_RESULT_REJECTED",
                    retryable: false
                }
            })
        ).resolves.toEqual({ kind: "ACCEPTED" });
        // 영상 처리 작업 조회
        const [job] = await database.sql`
            select status, failure_code from processing_jobs where id = ${target.job}
        `;
        // 작업이 거부 사유로 종료됨 확인
        expect(job).toEqual({ status: "FAILED", failure_code: "WORKER_RESULT_REJECTED" });
    });

    it("보존 이탈 분석의 기준선 결과 거부", async () => {
        // 임대가 유효한 분석 작업 준비
        const target = await fixture("ANALYZE_VIDEO", lease, 1);
        // 분석 보존 기한 경과
        await lapses["분석 만료"](target);
        // 기준선 결과가 잠금 이후 생존 조건 검사에서 원본 거부로 끝남 확인
        await expect(
            store.result({
                jobId: target.job,
                workerId: "review-worker",
                jobRevision: 1,
                leaseTokenHash: hash,
                now,
                payload: {
                    kind: "ANALYZED",
                    pipelineVersion: "video-baseline-v1",
                    limitations: [],
                    shots: [],
                    candidates: []
                }
            })
        ).resolves.toEqual({ kind: "INVALID_RESULT", reason: "SOURCE" });
        // 분석 조회
        const [analysis] = await database.sql`
            select status, state_version, completed_at from analyses where id = ${target.analysis}
        `;
        // 분석 상태가 바뀌지 않음 확인
        expect(analysis).toEqual({ status: "QUEUED", state_version: 0, completed_at: null });
        // 영상 처리 작업 조회
        const [job] = await database.sql`
            select status from processing_jobs where id = ${target.job}
        `;
        // 작업은 실패 보고를 기다리며 처리 중 상태 유지 확인
        expect(job).toEqual({ status: "PROCESSING" });
    });

    it.each(["분석 만료", "원본 만료", "원본 삭제", "세션 폐기", "세션 만료"] as const)(
        "보존 이탈 분석의 사전 검사와 증거 접근 거부 %s",
        async (lapse) => {
            // 임대가 유효한 분석 작업 준비
            const target = await fixture("ANALYZE_VIDEO", lease, 1);
            // 현재 임대의 권한 확인 명령 구성
            const command = {
                jobId: target.job,
                workerId: "review-worker",
                jobRevision: 1,
                leaseTokenHash: hash,
                now
            };
            // 보존 규칙 안에서는 사전 검사가 승인됨 확인
            await expect(store.preflight(command)).resolves.toMatchObject({
                kind: "AUTHORIZED"
            });
            // 보존 규칙 안에서는 증거 접근이 승인됨 확인
            await expect(store.access(command)).resolves.toEqual({
                kind: "AUTHORIZED",
                analysisId: target.analysis
            });
            // 작업 대상이나 소유 세션을 보존 규칙 밖으로 보냄
            await lapses[lapse](target);
            // 무거운 파일 검사 전에 사전 검사가 원본 거부로 끝남 확인
            await expect(store.preflight(command)).resolves.toEqual({
                kind: "INVALID_RESULT",
                reason: "SOURCE"
            });
            // 고아 증거 객체를 막도록 증거 접근이 거부됨 확인
            await expect(store.access(command)).resolves.toEqual({ kind: "SOURCE_UNAVAILABLE" });
        }
    );

    it("SQL과 TS 임대 보유 대응 행렬과 여집합 및 마이크로초 경계", async () => {
        // 단일 세션과 검증 영상 준비
        const session = randomUUID();
        const video = randomUUID();
        sessions.push(session);
        await database.sql`
            insert into anonymous_sessions (id, token_hash, created_at, expires_at)
            values (${session}, ${Buffer.from(session)}, ${now}, '2026-09-06')
        `;
        await database.sql`
            insert into video_assets (
                id, anonymous_session_id, object_key, content_sha256, content_type,
                size_bytes, status, rights_confirmed_at, created_at, expires_at
            ) values (
                ${video}, ${session}, ${video}, ${hash}, 'video/mp4', 100,
                'VALIDATING', ${now}, ${now}, '2026-09-06'
            )
        `;
        // 상태 4 × 판본 2 × 소유자 2 × 토큰 2 × 기한 5 조합의 160행과 빈 임대 종료 행 및 마이크로초 행 삽입
        const statuses = ["QUEUED", "PROCESSING", "SUCCEEDED", "FAILED"] as const;
        const revisions = [1, 2] as const;
        const owners = ["review-worker", "other-worker"] as const;
        const tokens = [hash, successor] as const;
        const deadlines = [
            "2026-09-04T23:59:00.000Z",
            "2026-09-04T23:59:59.999Z",
            now,
            "2026-09-05T00:00:00.001Z",
            lease
        ] as const;
        let version = 1;
        for (const status of statuses) {
            for (const revision of revisions) {
                for (const owner of owners) {
                    for (const token of tokens) {
                        for (const deadline of deadlines) {
                            await database.sql`
                                insert into processing_jobs (
                                    id, video_asset_id, job_type, status, payload_version,
                                    job_revision, attempt, max_attempts, lease_owner,
                                    lease_token_hash, lease_until, stage, created_at, updated_at
                                ) values (
                                    ${randomUUID()}, ${video}, 'VALIDATE_VIDEO', ${status},
                                    ${version++}, ${revision}, 1, 3, ${owner}, ${token},
                                    ${deadline}, 'VALIDATING', ${now}, ${now}
                                )
                            `;
                        }
                    }
                }
            }
        }
        for (const status of ["QUEUED", "SUCCEEDED", "FAILED"] as const) {
            await database.sql`
                insert into processing_jobs (
                    id, video_asset_id, job_type, status, payload_version,
                    job_revision, attempt, max_attempts, stage, created_at, updated_at
                ) values (
                    ${randomUUID()}, ${video}, 'VALIDATE_VIDEO', ${status},
                    ${version++}, 1, 0, 3, 'QUEUED', ${now}, ${now}
                )
            `;
        }
        // 기준 시각보다 500마이크로초 뒤인 기한 행 삽입
        const microId = randomUUID();
        await database.sql`
            insert into processing_jobs (
                id, video_asset_id, job_type, status, payload_version,
                job_revision, attempt, max_attempts, lease_owner,
                lease_token_hash, lease_until, stage, created_at, updated_at
            ) values (
                ${microId}, ${video}, 'VALIDATE_VIDEO', 'PROCESSING',
                ${version++}, 1, 1, 3, 'review-worker', ${hash},
                '2026-09-05 00:00:00.000500+00'::timestamptz, 'VALIDATING', ${now}, ${now}
            )
        `;
        // 비교 기준 보유자 명령 값
        const holder = { jobRevision: 1, workerId: "review-worker", leaseTokenHash: hash };
        // SQL 조각 투영과 원본 행 열 함께 조회
        const rows = (await database.db.execute(sql`
            select job.id, job.status, job.job_revision, job.lease_owner,
                   job.lease_token_hash, job.lease_until,
                   ${heldLease(holder, now)} as sql_held,
                   ${openLease(now)} as sql_open,
                   ${expiredLease(now)} as sql_expired
            from processing_jobs as job
            where job.video_asset_id = ${video}
        `)) as unknown as Array<
            LeaseRow &
                Readonly<{
                    id: string;
                    sql_held: boolean;
                    sql_open: boolean | null;
                    sql_expired: boolean;
                }>
        >;

        expect(rows).toHaveLength(164);
        for (const row of rows) {
            // TS 임대 보유 판정 결과 계산
            const tsHeld = validLease(row, holder, now);
            if (row.id === microId) {
                // 마이크로초 행은 V8 절사로 TS가 더 엄격해 TS 보유면 반드시 SQL 보유
                if (tsHeld) expect(row.sql_held).toBe(true);
                expect(row.sql_held).toBe(true);
            } else {
                // 밀리초 정밀도 행 전체에서 SQL과 TS 판정 완전 일치 확인
                expect(tsHeld).toBe(row.sql_held);
            }
            // 처리 중 행에서 expiredLease와 openLease가 정확한 여집합임 확인
            if (row.status === "PROCESSING") {
                expect(row.sql_expired).toBe(!row.sql_open);
            } else {
                expect(row.sql_expired).toBe(false);
            }
        }
    });

    it("검증 부분 커밋 경합 롤백과 재제출 접수", async () => {
        // 임대가 유효한 검증 작업 준비
        const target = await fixture("VALIDATE_VIDEO", lease, 1);
        const externalAnalysis = randomUUID();
        let releaseHolder: (() => void) | undefined;
        let signalInserted: (() => void) | undefined;
        let holderPid = 0;
        const holderMayCommit = new Promise<void>((resolve) => {
            releaseHolder = resolve;
        });
        const holderInserted = new Promise<void>((resolve) => {
            signalInserted = resolve;
        });
        // 다른 트랜잭션이 같은 영상의 분석 행을 넣고 커밋을 보류
        const holder = database.sql.begin(async (tx) => {
            const [conn] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
            holderPid = conn!.pid;
            await tx`
                insert into analyses (
                    id, anonymous_session_id, video_asset_id, status,
                    retention_class, created_at, expires_at
                ) values (
                    ${externalAnalysis}, ${target.session}, ${target.video}, 'QUEUED',
                    'TEMPORARY', ${now}, '2026-09-06'
                )
            `;
            signalInserted?.();
            await holderMayCommit;
        });
        await holderInserted;

        // 검증 결과 제출 명령 구성
        const command = {
            jobId: target.job,
            workerId: "review-worker",
            jobRevision: 1,
            leaseTokenHash: hash,
            now,
            payload: { kind: "VALIDATED" as const, durationMs: 90_000, width: 1920, height: 1080 }
        };
        const submitting = store.result(command);
        // 잠금 대기를 확인한 뒤 보유 트랜잭션 커밋
        try {
            const deadline = Date.now() + 3000;
            let waiting = false;
            while (Date.now() < deadline) {
                const [row] = await database.sql<{ waiting: boolean }[]>`
                    select exists (
                        select 1 from pg_stat_activity
                        where datname = current_database()
                          and ${holderPid} = any(pg_blocking_pids(pid))
                    ) as waiting
                `;
                waiting = row!.waiting;
                if (waiting) break;
                await new Promise((resolve) => setTimeout(resolve, 20));
            }
            expect(waiting).toBe(true);
        } finally {
            releaseHolder?.();
            await holder;
        }

        // 부분 커밋 대신 예외로 롤백됨 확인
        await expect(submitting).rejects.toThrow();
        const [jobAfterRollback] = await database.sql`
            select status from processing_jobs where id = ${target.job}
        `;
        const [videoAfterRollback] = await database.sql`
            select status from video_assets where id = ${target.video}
        `;
        expect(jobAfterRollback).toEqual({ status: "PROCESSING" });
        expect(videoAfterRollback).toEqual({ status: "VALIDATING" });
        expect(
            await database.sql`select id from processing_job_events where job_id = ${target.job}`
        ).toHaveLength(0);
        expect(
            await database.sql`select id from processing_jobs where analysis_id = ${externalAnalysis}`
        ).toHaveLength(0);

        // 같은 본문 재제출은 커밋된 분석을 보고 정상 접수와 분석 작업 생성 확인
        await expect(store.result(command)).resolves.toEqual({ kind: "ACCEPTED" });
        const [analysisJob] = await database.sql`
            select job_type, status from processing_jobs where analysis_id = ${externalAnalysis}
        `;
        expect(analysisJob).toEqual({ job_type: "ANALYZE_VIDEO", status: "QUEUED" });
    });

    it("만료 조건 EXPLAIN에서 임대 색인 사용", async () => {
        // 순차 스캔을 끈 트랜잭션에서 expiredLease 조건의 계획 확인
        const plan = await database.db.transaction(async (tx) => {
            await tx.execute(sql`set local enable_seqscan = off`);
            const rows = (await tx.execute(sql`
                explain select job.id from processing_jobs as job
                where job.job_type = 'ANALYZE_VIDEO' and ${expiredLease(now)}
            `)) as unknown as Array<Readonly<{ "QUERY PLAN": string }>>;
            return rows.map((row) => row["QUERY PLAN"]).join("\n");
        });

        expect(plan).toContain("processing_jobs_lease_idx");
    });

    it("분석 저장의 다른 종류 작업과 부재 작업 거절 분류 통일", async () => {
        // 처리 중 검증 작업과 대기 검증 작업 준비
        const active = await fixture("VALIDATE_VIDEO", lease, 1);
        const queued = await fixture("VALIDATE_VIDEO", null, 0);
        const payload = {
            kind: "ANALYZED" as const,
            pipelineVersion: "video-baseline-v1" as const,
            limitations: [] as string[],
            shots: [],
            candidates: []
        };

        // 처리 중 다른 종류 작업은 STALE_LEASE 반환 확인
        await expect(
            store.result({
                jobId: active.job,
                workerId: "review-worker",
                jobRevision: 1,
                leaseTokenHash: hash,
                now,
                payload
            })
        ).resolves.toEqual({ kind: "STALE_LEASE" });
        // 대기 중 다른 종류 작업은 ALREADY_FINISHED 반환 확인
        await expect(
            store.result({
                jobId: queued.job,
                workerId: "review-worker",
                jobRevision: 1,
                leaseTokenHash: hash,
                now,
                payload
            })
        ).resolves.toEqual({ kind: "ALREADY_FINISHED" });
        // 존재하지 않는 작업 식별자만 NOT_FOUND 반환 확인
        await expect(
            store.result({
                jobId: randomUUID(),
                workerId: "review-worker",
                jobRevision: 1,
                leaseTokenHash: hash,
                now,
                payload
            })
        ).resolves.toEqual({ kind: "NOT_FOUND" });
    });
});
