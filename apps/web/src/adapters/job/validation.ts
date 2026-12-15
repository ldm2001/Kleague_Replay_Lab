// 저장소 질의 생성 기능 가져옴
import { sql } from "drizzle-orm";
// 결과 제출 명령과 영상 검증 결과 자료 계약 가져옴
import type { JobResult, JobResultCommand, ValidationPayload } from "@replay/application";
// 조회 시점과 보존 규칙이 정한 행 가시성 조건 가져옴
import { liveJob } from "../visibility";
// 저장소 연결 계약 가져옴
import type { DatabaseHandle } from "./connection";
// 작업 임대 보유 조건과 결과 사실 판정 가져옴
import { heldLease, outcome, type Facts } from "./lease";

// 영상 검증 저장 문장이 돌려준 작업 상태와 보유 및 원본 생존과 쓰기 사실 정의
type ValidationFacts = Facts & Readonly<{ live: boolean }>;

// 영상 검증 완료와 후속 분석 작업 생성을 현재 임대와 원본 생존 확인과 함께 한 문장으로 저장
export async function validation(
    client: DatabaseHandle,
    command: JobResultCommand,
    payload: ValidationPayload
): Promise<JobResult> {
    // 영상 검증 완료와 후속 분석 작업 생성을 한 묶음으로 저장하고 사실을 트랜잭션 안에서 판정
    return client.db.transaction(async (transaction): Promise<JobResult> => {
        // 검증 완료와 후속 분석 생성 문장 실행
        const rows = await transaction.execute(sql`
          with target as materialized (
            select job.id, job.status,
                   (
                     job.job_type = 'VALIDATE_VIDEO'
                     and job.video_asset_id is not null
                     and ${heldLease(command, command.now)}
                   ) as held,
                   ${liveJob(command.now)} as live
            from processing_jobs as job
            where job.id = ${command.jobId}
            for update
          ), leased as (
            select * from target
            where target.held
          ), accepted as (
            update processing_jobs as job
            set status = 'SUCCEEDED',
                stage = 'SUCCEEDED',
                progress_percent = 100,
                heartbeat_at = ${command.now},
                lease_owner = null,
                lease_token_hash = null,
                lease_until = null,
                failure_code = null,
                retryable = null,
                updated_at = ${command.now}
            from leased
            where job.id = leased.id and leased.live
            returning job.id, job.video_asset_id, job.job_revision, job.attempt
          ), asset as (
            update video_assets as video
            set status = 'VALID',
                duration_ms = ${payload.durationMs},
                width = ${payload.width},
                height = ${payload.height},
                state_version = video.state_version + 1,
                validation_error_code = null
            from accepted
            where video.id = accepted.video_asset_id
            returning accepted.id as job_id, accepted.job_revision, accepted.attempt,
                      video.id as video_asset_id, video.anonymous_session_id,
                      video.content_sha256, video.expires_at,
                      video.competition, video.season,
                      NULL::uuid as applied_rule_version_id
          ), new_analysis as (
            insert into analyses (
              anonymous_session_id, video_asset_id, status, retention_class,
              source_fingerprint, applied_rule_version_id,
              pipeline_version, media_policy_version,
              state_version, created_at, expires_at
            )
            select anonymous_session_id, video_asset_id, 'QUEUED', 'TEMPORARY',
                   content_sha256, applied_rule_version_id,
                   'video-baseline-v1', 'media-v1', 0,
                   ${command.now}, least(expires_at, ${command.now}::timestamptz + interval '24 hours')
            from asset
            on conflict (video_asset_id) do nothing
            returning id, video_asset_id
          ), analysis as (
            select id, video_asset_id from new_analysis
            union all
            select existing.id, existing.video_asset_id
            from analyses as existing
            join asset on asset.video_asset_id = existing.video_asset_id
            where not exists(select 1 from new_analysis)
          ), analysis_job as (
            insert into processing_jobs (
              analysis_id, job_type, status, payload_version, job_revision,
              attempt, max_attempts, next_attempt_at, created_at, updated_at
            )
            select id, 'ANALYZE_VIDEO', 'QUEUED', 1, 0, 0, 3,
                   ${command.now}, ${command.now}, ${command.now}
            from analysis
            on conflict (analysis_id, job_type, payload_version) do nothing
            returning id
          ), event as (
            insert into processing_job_events (
              job_id, job_revision, attempt, event_type, stage, progress_percent, created_at
            )
            select job_id, job_revision, attempt, 'SUCCEEDED', 'SUCCEEDED', 100, ${command.now}
            from asset
            returning job_id
          )
          select
            (select status from target) as status,
            exists(select 1 from target where target.held) as held,
            exists(select 1 from target where target.live) as live,
            (exists(select 1 from event) and exists(select 1 from analysis)) as written
        `);
        // 저장소 조회 목록에서 필요한 첫 번째 행 읽음
        const [row] = rows as unknown as Array<ValidationFacts>;
        // 결과 행과 원본 생존 사실이 비어 있으면 커밋된 쓰기를 가리지 않도록 예외로 되돌림
        if (!row || typeof row.live !== "boolean") {
            // 불완전한 검증 결과 사실을 예외로 차단
            throw new Error("Validation statement returned incomplete facts");
        }
        // 유효 임대를 보유했으나 원본이 보존 규칙을 벗어난 경우 쓰기 없음만 원본 거부로 반환
        if (row.held && !row.live) {
            // 비생존 원본에 쓰기가 남았으면 전체 트랜잭션을 되돌림
            if (row.written !== false) {
                throw new Error("Validation write occurred for unavailable source");
            }
            // 보존 규칙을 벗어난 원본의 검증 결과를 결과 계약의 원본 거부로 변환
            return { kind: "INVALID_RESULT", reason: "SOURCE" };
        }
        // 보유 여부와 쓰기 사실의 일치를 트랜잭션 안에서 검증해 접수 또는 거절 분류 반환
        return outcome(row);
    });
}
