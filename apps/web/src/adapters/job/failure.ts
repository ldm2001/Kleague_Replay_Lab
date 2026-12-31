// 저장소 질의 생성 기능 가져옴
import { sql } from "drizzle-orm";
// 결과 제출 명령과 작업자 실패 결과 자료 계약 가져옴
import type { JobFailurePayload, JobResult, JobResultCommand } from "@replay/application";
// 조회 시점과 보존 규칙이 정한 행 가시성 조건 가져옴
import { liveJob } from "../visibility";
// 저장소 연결 계약 가져옴
import type { DatabaseHandle } from "./connection";
// 작업 임대 보유 조건과 결과 사실 판정 가져옴
import { heldLease, outcome, type Facts } from "./lease";

// 남은 시도와 원본 보존을 확인해 작업자 실패를 재대기 또는 최종 실패 중 하나로 한 문장에 저장
export async function failure(
    client: DatabaseHandle,
    command: JobResultCommand,
    payload: JobFailurePayload
): Promise<JobResult> {
    // 재시도 요청이 없으면 시도가 남아도 최종 실패로 닫는 재선점 시각
    const retryAt = command.retryAt ?? null;
    // 남은 시도와 원본 보존을 확인해 재대기 또는 최종 실패 중 하나만 한 문장에 저장하고 사실을 판정
    return client.db.transaction(async (transaction): Promise<JobResult> => {
        // 재대기 또는 최종 실패 저장 문장 실행
        const rows = await transaction.execute(sql`
          with target as materialized (
            select job.id, job.status, job.attempt, job.max_attempts,
                   ${heldLease(command, command.now)} as held,
                   ${liveJob(command.now)} as live
            from processing_jobs as job
            where job.id = ${command.jobId}
            for update
          ), leased as (
            select target.id,
                   (
                     ${retryAt}::timestamptz is not null
                     and target.attempt < target.max_attempts
                     and target.live
                   ) as requeue
            from target
            where target.held
          ), requeued as (
            update processing_jobs as job
            set status = 'QUEUED',
                stage = 'QUEUED',
                progress_percent = 0,
                heartbeat_at = ${command.now},
                lease_owner = null,
                lease_token_hash = null,
                lease_until = null,
                next_attempt_at = ${retryAt},
                updated_at = ${command.now}
            from leased
            where job.id = leased.id and leased.requeue
            returning job.id, job.job_revision, job.attempt
          ), failed as (
            update processing_jobs as job
            set status = 'FAILED',
                stage = 'FAILED',
                progress_percent = 100,
                heartbeat_at = ${command.now},
                lease_owner = null,
                lease_token_hash = null,
                lease_until = null,
                failure_code = ${payload.failureCode},
                retryable = ${payload.retryable},
                updated_at = ${command.now}
            from leased
            where job.id = leased.id and not leased.requeue
            returning job.id, job.job_type, job.video_asset_id, job.analysis_id, job.job_revision, job.attempt
          ), asset as (
            update video_assets as video
            set status = 'REJECTED',
                state_version = video.state_version + 1,
                validation_error_code = ${payload.failureCode}
            from failed
            where video.id = failed.video_asset_id
              and failed.job_type = 'VALIDATE_VIDEO'
              and video.status = 'VALIDATING'
            returning video.id
          ), analysis as (
            update analyses as item
            set status = 'FAILED',
                failure_code = ${payload.failureCode},
                state_version = item.state_version + 1
            from failed
            where item.id = failed.analysis_id
              and failed.job_type = 'ANALYZE_VIDEO'
              and item.status not in ('CANDIDATES_READY', 'COMPLETED', 'FAILED')
            returning item.id
          ), enrichment_failure as (
            update analyses as item
            set failure_code = ${payload.failureCode},
                state_version = item.state_version + 1
            from failed
            where item.id = failed.analysis_id
              and failed.job_type = 'ENRICH_PERCEPTION'
              and item.status = 'CANDIDATES_READY'
            returning item.id
          ), failed_event as (
            insert into processing_job_events (
              job_id, job_revision, attempt, event_type, stage, progress_percent, message, created_at
            )
            select id, job_revision, attempt, 'FAILED', 'FAILED', 100,
                   ${payload.failureCode}, ${command.now}
            from failed
            returning job_id
          ), requeued_event as (
            insert into processing_job_events (
              job_id, job_revision, attempt, event_type, stage, progress_percent, message, created_at
            )
            select id, job_revision, attempt, 'REQUEUED', 'QUEUED', 0,
                   ${payload.failureCode}, ${command.now}
            from requeued
            returning job_id
          )
          select
            (select status from target) as status,
            exists(select 1 from target where target.held) as held,
            (exists(select 1 from failed_event) or exists(select 1 from requeued_event)) as written
        `);
        // 저장소 조회 목록에서 필요한 첫 번째 행 읽음
        const [row] = rows as unknown as Array<Facts>;
        // 보유 여부와 쓰기 사실의 일치를 트랜잭션 안에서 검증해 접수 또는 거절 분류 반환
        return outcome(row);
    });
}
