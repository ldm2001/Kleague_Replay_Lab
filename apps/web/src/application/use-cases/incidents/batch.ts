import { createHash } from "node:crypto";
import type { AnalysisEvidence, AnalysisPayload } from "../../ports/repositories/job";
import type { CompletionStorage } from "../../ports/storage/upload";
import type { IncidentArchive } from "./archive";
import { incidentDigest } from "@replay/rule-engine";
import {
    carriedRow,
    type IncidentMatch,
    type PrivateIncidentBatch,
    type PrivateIncidentRow
} from "@replay/shared-types";
import { agentCalibration } from "../agent/calibration";
import { annotatedObservations } from "../agent/detect";
import { annotatedPushingObservations, pushingCalibration } from "../agent/pushing";
import { annotatedTackleObservations, tackleCalibration } from "../agent/tackle";
import { incidentRecord } from "./record";
import { incidentReasons } from "./admission";

// 비공개 관측의 직렬화 내용에 결합된 저장 해시 반환
export const observationDigest = (value: unknown): string =>
    createHash("sha256").update(JSON.stringify(value)).digest("hex");

// 일반 관측의 모든 미디어 참조를 현재 작업의 실제 저장 파일과 대조
export async function incidentBatch(
    archive: IncidentArchive, payload: AnalysisPayload,
    context: {
        analysisId: string;
        jobId: string;
        jobRevision: number;
        phase1JobId?: string | null;
        reusableEvidence?: readonly AnalysisEvidence[];
        match?: IncidentMatch;
    },
    storage: CompletionStorage
): Promise<PrivateIncidentBatch> {
    const verified = new Set<number>();
    const rows: PrivateIncidentRow[] = [];
    // 넘어지는 동안 이어 붙인 행은 가설 판별에 넣지 않고 그대로 저장
    const direct = archive.observations.filter((row) => !carriedRow(row));
    const carried = archive.observations.filter(carriedRow);
    // 다중 표본 후보 궤적이 있을 때 잡기·밀기·태클 가설 보강 순차 적용
    const judged =
        direct.length > 1
            ? annotatedTackleObservations(
                  annotatedPushingObservations(
                      annotatedObservations(direct, agentCalibration),
                      pushingCalibration
                  ),
                  tackleCalibration
              )
            : direct;
    for (const observation of [...judged, ...carried]) {
        for (const reference of observation.evidence) {
            const entry = payload.evidence?.[reference.evidenceIndex];
            if (
                !entry
                || entry.kind !== reference.kind
                || entry.startMs !== reference.startMs
                || entry.endMs !== reference.endMs
                || entry.contentSha256 !== reference.contentSha256
                || (entry.kind === "FRAME"
                    && (entry.startMs !== entry.endMs || reference.timestampMs !== entry.startMs))
            ) {
                throw new Error("INCIDENT_EVIDENCE_REFERENCE_MISMATCH");
            }
            // 현재 작업 경로 또는 서버가 검증한 1단계 재사용 증거 경로만 허용
            const prefix = `evidence/${context.analysisId}/${context.jobId}/${context.jobRevision}/${entry.contentSha256}/`;
            const basename = reference.path.split("/").at(-1) ?? "";
            const currentPathOk =
                entry.objectKey.startsWith(prefix) &&
                entry.objectKey.slice(prefix.length) === basename;
            const phase1PathOk =
                !currentPathOk &&
                Boolean(context.phase1JobId) &&
                Boolean(context.reusableEvidence?.length) &&
                entry.objectKey.startsWith(
                    `evidence/${context.analysisId}/${context.phase1JobId!.toLowerCase()}/`
                ) &&
                entry.objectKey.endsWith(`/${entry.contentSha256}/${basename}`) &&
                context.reusableEvidence!.some(
                    (existing) =>
                        existing.objectKey === entry.objectKey &&
                        existing.contentSha256.toLowerCase() === entry.contentSha256.toLowerCase() &&
                        existing.candidateIndex === entry.candidateIndex &&
                        existing.kind === entry.kind &&
                        existing.startMs === entry.startMs &&
                        existing.endMs === entry.endMs
                );
            if (!currentPathOk && !phase1PathOk) {
                throw new Error("INCIDENT_EVIDENCE_PATH_MISMATCH");
            }
            if (!verified.has(reference.evidenceIndex)) {
                const actual = await storage.head(entry.objectKey, 50 * 1024 * 1024);
                if (!actual || Buffer.from(actual.contentSha256).toString("hex") !== reference.contentSha256) {
                    throw new Error("INCIDENT_EVIDENCE_HASH_MISMATCH");
                }
                verified.add(reference.evidenceIndex);
            }
        }
        // 실제 검증된 미디어가 연결된 후보만 사건 변환기에 전달
        const conversion = incidentRecord(observation);
        if (conversion.kind === "UNRESOLVED") {
            rows.push({ observation: conversion.observation, observationSha256: observationDigest(conversion.observation),
                record: null, recordSha256: null, link: null, reasons: [...conversion.reasons, "UPSTREAM_PROVENANCE_UNVERIFIED"] });
            continue;
        }
        const record = { ...conversion.record, ...(context.match ? { match: context.match } : {}) };
        // 사실 승인과 평가는 저장 경계가 검증된 증거로 한 번만 계산
        rows.push({ observation: conversion.observation, observationSha256: observationDigest(conversion.observation),
            record, recordSha256: incidentDigest(record), link: conversion.link,
            reasons: [...incidentReasons(record), "UPSTREAM_PROVENANCE_UNVERIFIED"] });
    }
    return { schemaVersion: "private-incidents-v1", sourceSha256: archive.sourceSha256,
        artifactSha256: archive.artifactSha256, truncated: archive.truncated, rows };
}
