import { sql } from "drizzle-orm";
import { incidentPlan, type AnalysisEvidence, type VerifiedMatch } from "@replay/application";
import type { DatabaseClient } from "@replay/database";
import type { PrivateIncidentBatch } from "@replay/shared-types";
import { activeSession, CONSISTENT_READ, liveAnalysis, liveVideo } from "./visibility";

// 기존 결과 저장 트랜잭션만 전달받는 비공개 관측 저장 경계
export async function incidentRows(
    transaction: Pick<DatabaseClient["db"], "execute">,
    batch: PrivateIncidentBatch,
    context: {
        analysisId: string;
        jobId: string;
        jobRevision: number;
        sourceSha256: string;
        artifactSha256: string;
        now: string;
        expiresAt: string;
        evidence: readonly AnalysisEvidence[];
    }
) {
    // 등록된 경기와 적용 기간에 맞는 규정 문맥을 같은 트랜잭션의 공유 잠금으로 다시 읽는 조회
    const currentMatch = async (): Promise<VerifiedMatch | undefined> => {
        // 검증된 적용 규정과 경기 행 잠금 조회
        const rows = await transaction.execute(sql`
            select m.id as match_id, m.match_date::text as match_date, r.competition, r.season, r.ifab_edition
            from analyses a join matches m on m.id = a.match_id
            join competition_rule_versions r on r.id = a.applied_rule_version_id
            where a.id = ${context.analysisId} and r.verification_status = 'VERIFIED'
              and m.competition = r.competition and m.season = r.season
              and m.match_date >= r.effective_from and (r.effective_to is null or m.match_date <= r.effective_to)
              and nullif(trim(r.source_document), '') is not null
            for share of m, r
        `);
        // 조회된 첫 경기 문맥 읽음
        const [match] = rows as unknown as Array<{
            match_id: string;
            match_date: string;
            competition: string;
            season: string;
            ifab_edition: string;
        }>;
        // 조건에 맞는 검증 경기가 없으면 현재 검증 경기 없음 반환
        if (!match) return undefined;
        // 사건이 선언하는 경기 문맥과 대조할 현재 검증 경기 반환
        return {
            matchId: match.match_id,
            competition: match.competition,
            season: match.season,
            matchDate: match.match_date,
            ifabVersionId: `ifab-${match.ifab_edition}`
        };
    };
    // 모든 행의 검증과 서버 평가를 첫 쓰기 전에 완료한 저장 계획
    const plan = await incidentPlan(batch, context, currentMatch);
    if (plan.length === 0) return;
    // 비공개 관측과 유형별 사건의 다중 행 일괄 삽입 묶음 크기 지정
    const chunkSize = 200;
    const sourceHash = Buffer.from(context.sourceSha256, "hex");
    const artifactHash = Buffer.from(context.artifactSha256, "hex");
    // 검증을 마친 계획 행을 묶음 단위로 일괄 저장
    for (let offset = 0; offset < plan.length; offset += chunkSize) {
        const chunk = plan.slice(offset, offset + chunkSize);
        const observationValues = chunk.map((row) => sql`(
                ${context.analysisId}, ${context.jobId}, ${context.jobRevision},
                ${sourceHash}, ${artifactHash},
                ${batch.schemaVersion}, ${row.observation.observationId}, ${row.observation.candidateId},
                ${Buffer.from(row.observationSha256, "hex")}, ${JSON.stringify(row.observation)}::jsonb,
                ${JSON.stringify(row.reasons)}::jsonb, ${context.now}, ${context.expiresAt}
            )`);
        const inserted = await transaction.execute(sql`
            insert into analysis_incident_observations
                (analysis_id, job_id, job_revision, source_sha256, artifact_sha256, schema_version,
                 observation_id, candidate_id, content_sha256, observation, reasons, created_at, expires_at)
            values ${sql.join(observationValues, sql`, `)}
            returning id
        `);
        const savedIds = inserted as unknown as Array<{ id: string }>;
        if (savedIds.length !== chunk.length) {
            throw new Error("INCIDENT_ROW_NOT_SAVED");
        }
        // 유형별 사건이 있는 행만 모아 일괄 삽입
        const recordValues = chunk
            .map((row, index) => ({ row, saved: savedIds[index]! }))
            .filter((entry) => entry.row.record !== null)
            .map(({ row, saved }) => sql`(
                ${saved.id}, ${row.record!.value.incidentId},
                ${Buffer.from(row.record!.recordSha256, "hex")},
                ${JSON.stringify(row.record!.value)}::jsonb, ${JSON.stringify(row.record!.link)}::jsonb,
                ${JSON.stringify(row.record!.factIds)}::jsonb, ${JSON.stringify(row.record!.evaluations)}::jsonb
            )`);
        if (recordValues.length > 0) {
            await transaction.execute(sql`
                insert into analysis_incident_records
                    (observation_id, incident_id, content_sha256, record, lineage, admitted_fact_ids, evaluations)
                values ${sql.join(recordValues, sql`, `)}
            `);
        }
    }
}

// 분석 소유 범위와 현재 작업 판본 및 원본 보존 기한을 확인한 내부 조회
export async function incidentQuery(
    database: Pick<DatabaseClient, "db">,
    input: { analysisId: string; anonymousSessionId: string; after: string | null; limit: number },
    now: string
) {
    // 소유 확인과 목록 조회가 함께 쓰는 분석과 원본과 세션의 공개 가능 조건
    const owned = sql`analysis.id = ${input.analysisId} and session.id = ${input.anonymousSessionId}
        and analysis.status = 'COMPLETED' and video.status = 'VALID'
        and ${liveAnalysis(now)} and ${liveVideo(now)} and ${activeSession(now)}`;
    // 소유 확인과 목록 조회를 같은 읽기 스냅숏에서 실행
    return database.db.transaction(async (transaction) => {
        const owner = await transaction.execute(sql`
            select analysis.id from analyses as analysis
            join video_assets as video on video.id = analysis.video_asset_id
            join anonymous_sessions as session on session.id = analysis.anonymous_session_id
            where ${owned}
            limit 1
        `);
        if (!(owner as unknown as unknown[]).length) return null;
        const rows = await transaction.execute(sql`
            with paged as (
                select o.id, o.job_id, o.job_revision, o.observation, o.reasons
                from analysis_incident_observations o
                join analyses as analysis on analysis.id = o.analysis_id
                join video_assets as video on video.id = analysis.video_asset_id
                join anonymous_sessions as session on session.id = analysis.anonymous_session_id
                join processing_jobs j on j.id = o.job_id
                where ${owned} and j.status = 'SUCCEEDED'
                  and j.job_revision = o.job_revision and o.source_sha256 = analysis.source_fingerprint
                  and o.source_sha256 = video.content_sha256 and o.expires_at > ${now}
                  and (${input.after}::uuid is null or o.id > ${input.after}::uuid)
                order by o.id
                limit ${input.limit + 1}
            )
            select paged.id, paged.job_id, paged.job_revision, paged.observation, paged.reasons,
                r.record, r.lineage, r.admitted_fact_ids, r.evaluations
            from paged
            left join analysis_incident_records r on r.observation_id = paged.id
            order by paged.id, r.id
        `);
        const items = rows as unknown as Array<Record<string, unknown> & { id: string }>;
        // 고유 관측 식별자 순서를 보존해 1대N 레코드 경계 누락 방지
        const observationIds: string[] = [];
        for (const item of items) {
            if (observationIds.at(-1) !== item.id) observationIds.push(item.id);
        }
        const hasMore = observationIds.length > input.limit;
        const pageIds = new Set(observationIds.slice(0, input.limit));
        return {
            schemaVersion: "private-incidents-v1",
            rows: items.filter((item) => pageIds.has(item.id)),
            next: hasMore ? observationIds[input.limit - 1]! : null
        };
    }, CONSISTENT_READ);
}
