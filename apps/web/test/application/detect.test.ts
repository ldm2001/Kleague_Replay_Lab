// 자동 잡기 후보 감지와 카메라 보정 이동 방해와 배치 연계 시험
import { describe, expect, it, vi } from "vitest";
import {
    IMPEDED_REASON,
    interactionData,
    type InteractionObservationV1
} from "@replay/shared-types";
import type { AnalysisPayload } from "../../src/application/ports/repositories/job";
import { agentCalibration } from "../../src/application/use-cases/agent/calibration";
import { CAMERA } from "../../src/application/use-cases/agent/controller";
import { annotatedObservations, holdingEpisodes } from "../../src/application/use-cases/agent/detect";
import { incidentEvaluation } from "../../src/application/use-cases/incidents/admission";
import { incidentBatch } from "../../src/application/use-cases/incidents/batch";
import { agentPreset, agentSample } from "../fixtures/agent";

// 연속 구간 프레임 시각 목록 정의
const TIMES = [1000, 1100, 1200, 1300, 1400, 1500, 1600, 1700, 1800, 1900, 2000];

// 뚜렷한 접촉과 잡기 유지의 행위자 왼손목 거리 목록 정의
const ACTOR_CLOSE = [300, 150, 100, 30, 20, 20, 30, 30, 150, 300, 300];

// 원거리 대상 손목 거리 목록 정의
const TARGET_FAR = TIMES.map(() => 400);

// 접촉 구간 40도 감소의 팔꿈치 각도 목록 정의
const ELBOW_DROP = [170, 170, 170, 170, 160, 150, 140, 130, 130, 130, 130];

// 접촉 구간 4분의 3 감소의 대상 속도 목록 정의
const SPEED_DROP = [800, 800, 800, 200, 200, 200, 200, 200, 300, 300, 300];

// 잡기 궤적 생성 인자의 자료 구조 정의
type TrajectorySpec = Readonly<{
    // 프레임 시각 목록
    times?: readonly number[];
    // 행위자 방향
    direction: "A_TO_B" | "B_TO_A";
    // 첫째 참여자 왼손목 거리 목록
    aWrist?: readonly (number | null)[];
    // 둘째 참여자 왼손목 거리 목록
    bWrist?: readonly (number | null)[];
    // 행위자 왼팔꿈치 각도 목록
    elbow?: readonly (number | null)[];
    // 대상 화면 속도 목록
    rawSpeed?: readonly (number | null)[];
    // 대상 카메라 보정 속도 목록
    compensatedSpeed?: readonly (number | null)[];
    // 후보 식별자
    candidateId?: string;
    // 참여자 연속 구간 식별자
    continuityId?: number;
}>;

// 지정 방향과 측정값의 다중 프레임 상호작용 표본 목록 생성
function trajectory(spec: TrajectorySpec): InteractionObservationV1[] {
    // 프레임 시각 목록 참조
    const times = spec.times ?? TIMES;
    // 첫째 참여자 행위자 여부 참조
    const forward = spec.direction === "A_TO_B";
    // 첫째와 둘째 참여자 왼손목 거리 목록 참조
    const aList = spec.aWrist ?? (forward ? ACTOR_CLOSE : TARGET_FAR);
    const bList = spec.bWrist ?? (forward ? TARGET_FAR : ACTOR_CLOSE);
    // 행위자 팔꿈치와 대상 속도 목록 참조
    const elbowList = spec.elbow ?? ELBOW_DROP;
    const rawList = spec.rawSpeed ?? SPEED_DROP;
    // 시각별 표본 생성
    return times.map((timestampMs, i) => {
        // 첫째와 둘째 참여자 왼손목 거리 참조
        const a = aList[i] ?? null;
        const b = bList[i] ?? null;
        // 행위자 왼팔꿈치 각도와 대상 화면 속도 참조
        const elbow = elbowList[i] ?? null;
        const raw = rawList[i] ?? null;
        // 기본 표본 생성
        const sample = agentSample({
            timestampMs,
            height: 1000,
            ...(spec.candidateId ? { candidateId: spec.candidateId } : {}),
            ...(spec.continuityId !== undefined ? { continuityId: spec.continuityId } : {}),
            values: {
                aLeftWristToBTorso: a,
                aRightWristToBTorso: a === null ? null : a + 50,
                bLeftWristToATorso: b,
                bRightWristToATorso: b === null ? null : b + 50,
                aLeftElbowAngle: forward ? elbow : 170,
                aRightElbowAngle: 165,
                bLeftElbowAngle: forward ? 170 : elbow,
                bRightElbowAngle: 165,
                participantASpeed: forward ? 800 : raw,
                participantBSpeed: forward ? raw : 800
            }
        });
        // 카메라 보정 속도 지정 없음의 기본 표본 반환
        if (spec.compensatedSpeed === undefined) return sample;
        // 대상 보정 속도 키와 지정값 참조
        const key = forward ? "participantBCompensatedSpeed" : "participantACompensatedSpeed";
        const value = spec.compensatedSpeed[i] ?? null;
        // 카메라 보정 속도 측정을 포함한 사본 반환
        return {
            ...sample,
            measurements: {
                ...sample.measurements,
                [key]: {
                    state: value === null ? "UNKNOWN" : "MEASURED",
                    value,
                    unit: "px_per_s",
                    startMs: sample.startMs,
                    endMs: sample.endMs,
                    reasons: value === null ? [CAMERA] : []
                }
            }
        };
    });
}

describe("holding automatic candidate detector", () => {
    it("A_TO_B holding trajectory detection and hypothesis annotation", () => {
        // 첫째 참여자 행위자 잡기 표본 목록 생성
        const samples = trajectory({ direction: "A_TO_B" });
        // 자동 잡기 후보 감지 결과 생성
        const episodes = holdingEpisodes(samples, agentPreset);
        // 후보 하나와 방향과 참여자 트랙과 여섯 기술 확인 검증
        expect(episodes).toHaveLength(1);
        const [episode] = episodes;
        expect(episode).toMatchObject({
            candidateId: samples[0]!.candidateId,
            segmentId: samples[0]!.participantA.segmentId,
            continuityId: samples[0]!.participantA.continuityId,
            actorTrackId: samples[0]!.participantA.trackId,
            targetTrackId: samples[0]!.participantB.trackId,
            direction: "A_TO_B",
            startMs: 1000,
            endMs: 2000,
            observationIds: samples.map((s) => s.observationId)
        });
        expect(Object.values(episode!.run.memory).map((slot) => slot?.state)).toEqual([
            "CONFIRMED",
            "CONFIRMED",
            "CONFIRMED",
            "CONFIRMED",
            "CONFIRMED",
            "CONFIRMED"
        ]);
        // 가설 보강 결과 생성과 원본 미변형 확인
        const annotated = annotatedObservations(samples, agentPreset);
        expect(samples.every((s) => s.actionType.state === "UNKNOWN")).toBe(true);
        expect(annotated).toHaveLength(samples.length);
        for (const obs of annotated) {
            expect(obs.actionType).toEqual({
                state: "HYPOTHESIS",
                value: "HOLDING_MOTION",
                reasons: ["HOLDING_EPISODE_DETECTED", IMPEDED_REASON],
                method: agentPreset.method,
                observationIds: [obs.observationId]
            });
            expect(obs.direction).toEqual({
                state: "HYPOTHESIS",
                value: "A_TO_B",
                reasons: ["HOLDING_DIRECTION_DETECTED"],
                method: agentPreset.method,
                observationIds: [obs.observationId]
            });
            expect(interactionData(obs)).toBe(true);
        }
    });

    it("B_TO_A holding trajectory detection and hypothesis annotation", () => {
        // 둘째 참여자 행위자 잡기 표본 목록 생성
        const samples = trajectory({ direction: "B_TO_A" });
        // 자동 잡기 후보 감지 결과 생성
        const episodes = holdingEpisodes(samples, agentPreset);
        // 후보 하나와 반대 방향과 행위자 트랙과 여섯 기술 확인 검증
        expect(episodes).toHaveLength(1);
        const [episode] = episodes;
        expect(episode).toMatchObject({
            actorTrackId: samples[0]!.participantB.trackId,
            targetTrackId: samples[0]!.participantA.trackId,
            direction: "B_TO_A",
            startMs: 1000,
            endMs: 2000
        });
        expect(Object.values(episode!.run.memory).map((slot) => slot?.state)).toEqual([
            "CONFIRMED",
            "CONFIRMED",
            "CONFIRMED",
            "CONFIRMED",
            "CONFIRMED",
            "CONFIRMED"
        ]);
        // 가설 보강의 반대 방향과 계약 적합성 확인
        const annotated = annotatedObservations(samples, agentPreset);
        expect(
            annotated.every(
                (obs) => obs.direction.state === "HYPOTHESIS" && obs.direction.value === "B_TO_A"
            )
        ).toBe(true);
        expect(annotated.every((obs) => interactionData(obs))).toBe(true);
    });

    it("symmetric and alternating ambiguous pair rejection", () => {
        // 두 손목 거리가 똑같이 가까운 대칭 표본 목록 생성
        const equal = trajectory({
            direction: "A_TO_B",
            aWrist: ACTOR_CLOSE,
            bWrist: ACTOR_CLOSE
        });
        // 두 손목이 번갈아 더 가까운 교대 표본 목록 생성
        const alternating = trajectory({
            direction: "A_TO_B",
            aWrist: [300, 150, 150, 20, 40, 20, 40, 20, 40, 150, 300],
            bWrist: [400, 400, 400, 40, 20, 40, 20, 40, 20, 400, 400]
        });
        // 양쪽 모두 후보 없음과 미확인 상태 유지 확인
        expect(holdingEpisodes(equal, agentPreset)).toEqual([]);
        expect(holdingEpisodes(alternating, agentPreset)).toEqual([]);
        expect(
            annotatedObservations(equal, agentPreset).every((s) => s.actionType.state === "UNKNOWN")
        ).toBe(true);
        expect(
            annotatedObservations(alternating, agentPreset).every(
                (s) => s.direction.state === "UNKNOWN"
            )
        ).toBe(true);
    });

    it("temporal gap split and duplicate frame rejection and existing hypothesis preservation", () => {
        // 시간 간격 초과로 분리된 잡기 구간과 원거리 구간 표본 목록 생성
        const holding = trajectory({ direction: "A_TO_B" });
        const apart = trajectory({
            direction: "A_TO_B",
            times: [5000, 5100, 5200, 5300, 5400],
            aWrist: [500, 500, 500, 500, 500],
            bWrist: [600, 600, 600, 600, 600]
        });
        // 역순 입력에서도 잡기 구간 하나만 감지 확인
        const combined = [...apart, ...holding.slice().reverse()];
        const episodes = holdingEpisodes(combined, agentPreset);
        expect(episodes).toHaveLength(1);
        expect(episodes[0]).toMatchObject({ startMs: 1000, endMs: 2000, direction: "A_TO_B" });
        // 잡기 구간만 보강되고 원거리 구간은 미확인 유지 확인
        const annotated = annotatedObservations(combined, agentPreset);
        expect(
            annotated.slice(0, apart.length).every((s) => s.actionType.state === "UNKNOWN")
        ).toBe(true);
        expect(
            annotated.slice(apart.length).every((s) => s.actionType.state === "HYPOTHESIS")
        ).toBe(true);
        // 중복 프레임 시각 구간 거절 확인
        const duplicated = [...holding, holding[0]!];
        expect(holdingEpisodes(duplicated, agentPreset)).toEqual([]);
        // 기존 가설을 가진 표본의 출처 유지 확인
        const preset = structuredClone(holding[0]!);
        preset.actionType = {
            state: "HYPOTHESIS",
            value: "HOLDING_MOTION",
            reasons: ["UPSTREAM_HYPOTHESIS"],
            method: { id: "upstream", version: "1" },
            observationIds: [preset.observationId]
        };
        const preserved = annotatedObservations([preset, ...holding.slice(1)], agentPreset);
        expect(preserved[0]!.actionType).toEqual(preset.actionType);
        expect(preserved[0]!.direction.state).toBe("UNKNOWN");
        expect(preserved[1]!.actionType.state).toBe("HYPOTHESIS");
    });

    it("camera-compensated speed preference in impeded skill via detector", () => {
        // 카메라 패닝 감속으로 원시 속도만 급감하고 보정 속도는 일정한 표본 생성
        const steadyPan = trajectory({
            direction: "A_TO_B",
            rawSpeed: [1200, 1200, 1200, 200, 200, 200, 200, 200, 300, 300, 300],
            compensatedSpeed: TIMES.map(() => 800)
        });
        const [panEpisode] = holdingEpisodes(steadyPan, agentPreset);
        // 순수 카메라 패닝 감속의 이동 방해 오탐 방지와 미보정 사유 생략 확인
        expect(panEpisode!.run.memory.movementImpeded?.state).toBe("REFUTED");
        expect(panEpisode!.run.trace.some((s) => s.reasons.includes(CAMERA))).toBe(false);
        // 정지 대상에서 카메라 패닝만 감속한 표본 생성
        const staticPan = trajectory({
            direction: "A_TO_B",
            rawSpeed: [800, 800, 800, 100, 100, 100, 100, 100, 200, 200, 200],
            compensatedSpeed: TIMES.map(() => 50)
        });
        const [staticEpisode] = holdingEpisodes(staticPan, agentPreset);
        // 느린 보정 기준 속도의 이동 방해 오탐 방지 확인
        expect(staticEpisode!.run.memory.movementImpeded?.state).toBe("UNKNOWN");
        expect(staticEpisode!.run.memory.movementImpeded?.reasons).toEqual(["BASELINE_TOO_SLOW"]);
        // 원시 속도는 일정하고 보정 속도가 실제로 감속한 표본 생성
        const realDrop = trajectory({
            direction: "A_TO_B",
            rawSpeed: TIMES.map(() => 800),
            compensatedSpeed: SPEED_DROP
        });
        const [dropEpisode] = holdingEpisodes(realDrop, agentPreset);
        // 실제 보정 감속의 이동 방해 확인과 미보정 사유 생략 확인
        expect(dropEpisode!.run.memory.movementImpeded).toMatchObject({
            state: "CONFIRMED",
            measure: 0.75
        });
        expect(dropEpisode!.run.trace.some((s) => s.reasons.includes(CAMERA))).toBe(false);
    });

    it("records the blocked opponent only after a confirmed slowdown", () => {
        // 상대의 보정 속도 목록을 받아 잡기 표지의 사유 목록을 중복 없이 읽음
        const reasons = (speed: readonly number[]) => [
            ...new Set(
                annotatedObservations(
                    trajectory({
                        direction: "A_TO_B",
                        rawSpeed: speed,
                        compensatedSpeed: speed
                    }),
                    agentPreset
                )
                    .filter((obs) => obs.actionType.value === "HOLDING_MOTION")
                    .map((obs) => obs.actionType.reasons.join())
            )
        ];
        // 실제 감속만 막힘 사유를 더하고 일정한 속도와 느린 기준 속도는 표지만 남기는지 확인
        expect(reasons(SPEED_DROP)).toEqual([`HOLDING_EPISODE_DETECTED,${IMPEDED_REASON}`]);
        expect(reasons(TIMES.map(() => 800))).toEqual(["HOLDING_EPISODE_DETECTED"]);
        expect(reasons(TIMES.map(() => 50))).toEqual(["HOLDING_EPISODE_DETECTED"]);
    });

    it("incidentBatch end-to-end converts holding episode without operating admission", async () => {
        // 공통 클립 해시 정의
        const clipHash = "c".repeat(64);
        // 기본 배포 보정 기준의 다중 프레임 잡기 표본과 검증 근거 생성
        const observations = trajectory({ direction: "A_TO_B" }).map((sample) => ({
            ...sample,
            evidence: [{
                evidenceIndex: 0,
                kind: "CLIP" as const,
                path: "clips/episode.mp4",
                timestampMs: sample.endMs,
                startMs: 900,
                endMs: 2100,
                contentSha256: clipHash,
                coversMeasurementWindow: true
            }]
        }));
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
                objectKey: `evidence/analysis/job/1/${clipHash}/episode.mp4`,
                contentSha256: clipHash,
                startMs: 900,
                endMs: 2100,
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
        // 기본 미검증 경기 문맥 배치 실행
        const unverified = await incidentBatch(
            archive,
            payload,
            { analysisId: "analysis", jobId: "job", jobRevision: 1 },
            storage
        );
        // 모든 표본의 가설 보강과 미승인 사건 기록 생성 확인
        expect(unverified.rows).toHaveLength(TIMES.length);
        for (const row of unverified.rows) {
            expect(row.observation.actionType).toMatchObject({
                state: "HYPOTHESIS",
                value: "HOLDING_MOTION",
                method: agentCalibration.method
            });
            expect(row.observation.direction).toMatchObject({
                state: "HYPOTHESIS",
                value: "A_TO_B",
                method: agentCalibration.method
            });
            expect(row.record).not.toBeNull();
            expect(row.link).not.toBeNull();
            expect(row.record!.match.verification).toBe("UNVERIFIED");
            const action = row.record!.actions[0]!;
            expect(action.type).toBe("HOLDING_MOTION");
            if (action.type !== "HOLDING_MOTION") throw new Error("UNEXPECTED_ACTION_TYPE");
            expect(action.observations.actionObserved.state).toBe("UNKNOWN");
            expect(action.observations.actionObserved.reasons).toEqual(["HYPOTHESIS_NOT_VERIFIED"]);
            expect(action.observations.directionObserved.state).toBe("UNKNOWN");
            expect(action.observations.directionObserved.reasons).toEqual([
                "HYPOTHESIS_NOT_VERIFIED"
            ]);
        }
        // 검증된 경기 문맥에서도 운영 승인 목록 봉쇄 유지 확인
        const verifiedMatch = await incidentBatch(
            archive,
            payload,
            {
                analysisId: "analysis",
                jobId: "job",
                jobRevision: 1,
                match: {
                    matchId: "match-1",
                    competition: "fixture",
                    season: "fixture",
                    matchDate: "2026-01-01",
                    ifabVersionId: "ifab-2025-26",
                    verification: "VERIFIED"
                }
            },
            storage
        );
        const record = verifiedMatch.rows[0]!.record!;
        const evaluated = incidentEvaluation(
            record,
            new Map(record.evidence.map((item) => [item.id, item.contentSha256]))
        );
        expect([...evaluated.admission.factIds]).toEqual([]);
        expect(evaluated.evaluations[0]!.conclusions.offence.status).toBe("UNDETERMINED");
        expect(evaluated.publicResults).toEqual([]);
    });

    it("rejects non-pulling contact and slow v3 dead-ball walking or celebration hugs", () => {
        // 팔꿈치 당기기 없는 단순 근접 표본의 잡기 오탐 차단 확인
        const noPull = trajectory({
            direction: "A_TO_B",
            elbow: TIMES.map(() => 170)
        });
        expect(holdingEpisodes(noPull, agentPreset)).toEqual([]);
        // 판본 3 실측 크기 대비 저속 걷기와 골 세리머니 포옹의 잡기 오탐 차단 확인
        const walkingHug = trajectory({
            direction: "A_TO_B",
            aWrist: [200, 120, 80, 12, 10, 10, 12, 12, 120, 200, 200],
            rawSpeed: TIMES.map(() => 40),
            compensatedSpeed: TIMES.map(() => 40)
        }).map((sample) => ({
            ...sample,
            measurements: {
                ...sample.measurements,
                boxGap: {
                    state: "MEASURED" as const,
                    value: 0,
                    unit: "px" as const,
                    startMs: sample.startMs,
                    endMs: sample.endMs,
                    reasons: []
                },
                aBoxHeight: {
                    state: "MEASURED" as const,
                    value: 130,
                    unit: "px" as const,
                    startMs: sample.startMs,
                    endMs: sample.endMs,
                    reasons: []
                },
                bBoxHeight: {
                    state: "MEASURED" as const,
                    value: 130,
                    unit: "px" as const,
                    startMs: sample.startMs,
                    endMs: sample.endMs,
                    reasons: []
                }
            }
        }));
        expect(holdingEpisodes(walkingHug, agentPreset)).toEqual([]);
    });
});
