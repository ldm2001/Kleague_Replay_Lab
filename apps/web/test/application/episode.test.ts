import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
    INCIDENT_CONTEXT_KEYS,
    INCIDENT_OBSERVATION_KEYS,
    incidentRecordData,
    type IncidentMatch
} from "@replay/shared-types";
import { incidentEvaluation } from "../../src/application/use-cases/incidents/admission";
import {
    episodeRecord,
    type EpisodeClaim,
    type EpisodeInput,
    type EpisodeMedia
} from "../../src/application/use-cases/incidents/episode";

// 시험용 원본 영상과 근거 해시 정의
const SOURCE_SHA = "a".repeat(64);
const CLIP_SHA = "b".repeat(64);
const FRAME_SHA = "c".repeat(64);
const REPORT_SHA = "d".repeat(64);

// 시험용 관측 방법 정의
const SKILL_METHOD = { id: "episode-skill", version: "1" } as const;
const CONTEXT_METHOD = { id: "episode-context", version: "1" } as const;

// 시험용 검증 경기 정보 정의
const VERIFIED_MATCH: IncidentMatch = {
    matchId: "match-42",
    competition: "K League 1",
    season: "2025",
    matchDate: "2025-09-21",
    ifabVersionId: "ifab-2025-26",
    verification: "VERIFIED"
};

// 시험용 주장 생성
function claim(
    state: EpisodeClaim["state"] = "CONFIRMED",
    extra: Partial<EpisodeClaim> = {}
): EpisodeClaim {
    // 기본 모델 추정 주장과 추가 속성 결합 결과 반환
    return {
        state,
        origin: "MODEL_ESTIMATE",
        method: SKILL_METHOD,
        confidence: 0.9,
        ...extra
    };
}

// 시험용 기본 클립 근거 생성
function clip(startMs = 1000, endMs = 2000, evidenceIndex = 0): EpisodeMedia {
    // 지정 구간의 클립 근거 반환
    return {
        evidenceIndex,
        kind: "CLIP",
        startMs,
        endMs,
        contentSha256: CLIP_SHA
    };
}

// 시험용 기본 프레임 근거 생성
function frame(timestampMs = 1500, evidenceIndex = 1): EpisodeMedia {
    // 지정 시점의 프레임 근거 반환
    return {
        evidenceIndex,
        kind: "FRAME",
        startMs: timestampMs,
        endMs: timestampMs,
        contentSha256: FRAME_SHA
    };
}

// 시험용 공통 기본 필드 생성
function baseInput() {
    // 네 유형 시험이 공유하는 기본 에피소드 필드 반환
    return {
        sourceSha256: SOURCE_SHA,
        candidateId: "cand-1",
        segmentId: "seg-1",
        continuityId: "cont-1",
        startMs: 1000,
        endMs: 2000,
        actorTrackId: "track-1",
        media: [clip(900, 2100, 0), frame(1500, 1)]
    };
}

// 잡기 평가용 완전한 문맥과 관측 입력 생성
function holdingInput(): EpisodeInput {
    // 잡기 성립과 재개에 필요한 사실이 채워진 입력 반환
    return {
        ...baseInput(),
        actionType: "HOLDING_MOTION",
        targetTrackId: "track-2",
        playbackSpeed: "NORMAL",
        replayState: "LIVE",
        match: VERIFIED_MATCH,
        actorTeam: {
            teamId: "team-a",
            claim: claim("CONFIRMED", { origin: "EVENT_LINK", method: CONTEXT_METHOD })
        },
        targetTeam: {
            teamId: "team-b",
            claim: claim("CONFIRMED", { origin: "EVENT_LINK", method: CONTEXT_METHOD })
        },
        context: {
            actorIsPlayer: claim("CONFIRMED", { origin: "EVENT_LINK", method: CONTEXT_METHOD }),
            targetIsPlayer: claim("CONFIRMED", { origin: "EVENT_LINK", method: CONTEXT_METHOD }),
            opponents: claim("CONFIRMED", { origin: "EVENT_LINK", method: CONTEXT_METHOD }),
            ballInPlay: claim("CONFIRMED", {
                origin: "EVENT_LINK",
                method: CONTEXT_METHOD,
                temporal: true
            }),
            onField: claim("CONFIRMED", {
                origin: "EVENT_LINK",
                method: CONTEXT_METHOD,
                temporal: true
            }),
            insideOwnPenaltyArea: claim("REFUTED", {
                origin: "EVENT_LINK",
                method: CONTEXT_METHOD,
                temporal: true
            }),
            stoppedForThisAction: claim("CONFIRMED", {
                origin: "EVENT_LINK",
                method: CONTEXT_METHOD,
                temporal: true
            }),
            advantageApplied: claim("REFUTED", {
                origin: "EVENT_LINK",
                method: CONTEXT_METHOD,
                temporal: true
            }),
            otherActionInRestartSequence: claim("REFUTED", {
                origin: "EVENT_LINK",
                method: CONTEXT_METHOD,
                temporal: true
            })
        },
        observations: {
            actionObserved: claim("CONFIRMED"),
            directionObserved: claim("CONFIRMED"),
            bodyOrEquipmentContact: claim("CONFIRMED"),
            gripMaintained: claim("CONFIRMED", { temporal: true }),
            pulling: claim("UNKNOWN", { reasons: ["PULL_AMBIGUOUS"] }),
            movementImpeded: claim("CONFIRMED", { temporal: true })
        }
    };
}

describe("generic episode record bridge", () => {
    it("valid records across all four action types", () => {
        // 잡기 기록 검증
        const holding = episodeRecord({
            ...baseInput(),
            actionType: "HOLDING_MOTION",
            targetTrackId: "track-2",
            observations: {
                actionObserved: claim("CONFIRMED"),
                movementImpeded: claim("CONFIRMED", { temporal: true })
            }
        });
        expect(incidentRecordData(holding)).toBe(true);
        expect(holding.actors).toHaveLength(2);
        const holdingAction = holding.actions[0]!;
        if (holdingAction.type !== "HOLDING_MOTION") throw new Error("Expected holding action");
        expect(holdingAction.actorId).toBe(holding.actors[0]!.id);
        expect(holdingAction.targetActorId).toBe(holding.actors[1]!.id);
        expect(Object.keys(holdingAction.observations)).toEqual(
            INCIDENT_OBSERVATION_KEYS.HOLDING_MOTION
        );
        expect(holdingAction.observations.actionObserved.state).toBe("CONFIRMED");
        expect(holdingAction.observations.pulling).toMatchObject({
            state: "UNKNOWN",
            evidenceIds: [],
            reasons: ["OBSERVATION_NOT_PRODUCED"]
        });
        expect(holdingAction.context.ballInPlay).toMatchObject({
            state: "UNKNOWN",
            evidenceIds: [],
            reasons: ["CONTEXT_NOT_PRODUCED"]
        });

        // 밀기 기록 검증
        const pushing = episodeRecord({
            ...baseInput(),
            actionType: "PUSHING_MOTION",
            targetTrackId: "track-2",
            observations: {
                actionObserved: claim("CONFIRMED"),
                bodyContact: claim("CONFIRMED"),
                extensionTowardOpponent: claim("CONFIRMED", { temporal: true }),
                opponentMotionChanged: claim("REFUTED", { temporal: true })
            }
        });
        expect(incidentRecordData(pushing)).toBe(true);
        expect(pushing.actors).toHaveLength(2);
        expect(pushing.actions[0]!.type).toBe("PUSHING_MOTION");
        expect(Object.keys(pushing.actions[0]!.observations)).toEqual(
            INCIDENT_OBSERVATION_KEYS.PUSHING_MOTION
        );

        // 태클 기록 검증
        const tackle = episodeRecord({
            ...baseInput(),
            actionType: "TACKLE_MOTION",
            targetTrackId: "track-2",
            observations: {
                actionObserved: claim("CONFIRMED"),
                opponentContact: claim("CONFIRMED"),
                ballContact: claim("REFUTED"),
                legExtended: claim("CONFIRMED")
            }
        });
        expect(incidentRecordData(tackle)).toBe(true);
        expect(tackle.actors).toHaveLength(2);
        expect(tackle.actions[0]!.type).toBe("TACKLE_MOTION");
        expect(Object.keys(tackle.actions[0]!.observations)).toEqual(
            INCIDENT_OBSERVATION_KEYS.TACKLE_MOTION
        );

        // 단일 인물 핸드볼 기록 검증
        const handball = episodeRecord({
            ...baseInput(),
            actionType: "HAND_ARM_BALL_CONTACT",
            targetTrackId: null,
            observations: {
                actionObserved: claim("CONFIRMED"),
                ballHandArmContact: claim("CONFIRMED"),
                armMovesTowardBall: claim("CONFIRMED", { temporal: true })
            }
        });
        expect(incidentRecordData(handball)).toBe(true);
        expect(handball.actors).toHaveLength(1);
        expect(handball.actions[0]!.type).toBe("HAND_ARM_BALL_CONTACT");
        expect(handball.actions[0]!.actorId).toBe(handball.actors[0]!.id);
        expect(handball.actions[0]!.targetActorId).toBeNull();
        expect(Object.keys(handball.actions[0]!.observations)).toEqual(
            INCIDENT_OBSERVATION_KEYS.HAND_ARM_BALL_CONTACT
        );
    });

    it("deterministic digest identifiers and defaults", () => {
        // 동일 입력의 결정적 식별자 일치 확인
        const first = episodeRecord({
            ...baseInput(),
            actionType: "PUSHING_MOTION",
            targetTrackId: "track-2",
            observations: {}
        });
        const second = episodeRecord({
            ...baseInput(),
            actionType: "PUSHING_MOTION",
            targetTrackId: "track-2",
            observations: {}
        });
        expect(second).toEqual(first);
        expect(first.match).toEqual({
            matchId: null,
            competition: null,
            season: null,
            matchDate: null,
            ifabVersionId: null,
            verification: "UNVERIFIED"
        });
        expect(first.segments[0]).toMatchObject({
            playbackSpeed: "UNKNOWN",
            replayState: "UNKNOWN",
            startMs: 900,
            endMs: 2100
        });
        // 핵심 식별 필드 변경 시 다른 사건 식별자 생성 확인
        const shifted = episodeRecord({
            ...baseInput(),
            endMs: 2050,
            actionType: "PUSHING_MOTION",
            targetTrackId: "track-2",
            observations: {}
        });
        expect(shifted.incidentId).not.toBe(first.incidentId);
        expect(shifted.actions[0]!.id).not.toBe(first.actions[0]!.id);
    });

    it("missing temporal clip automatic downgrade", () => {
        // 프레임만 있는 입력에서 시간 근거 요구 주장의 자동 강등 확인
        const frameOnly = episodeRecord({
            ...baseInput(),
            actionType: "PUSHING_MOTION",
            targetTrackId: "track-2",
            media: [frame(1500, 1)],
            actorTeam: {
                teamId: "team-a",
                claim: claim("CONFIRMED", { temporal: true })
            },
            observations: {
                actionObserved: claim("CONFIRMED"),
                bodyContact: claim("CONFIRMED"),
                extensionTowardOpponent: claim("CONFIRMED", { temporal: true }),
                opponentMotionChanged: claim("REFUTED", { temporal: true })
            }
        });
        expect(incidentRecordData(frameOnly)).toBe(true);
        const action = frameOnly.actions[0]!;
        if (action.type !== "PUSHING_MOTION") throw new Error("Expected pushing action");
        // 프레임이 덮는 비시간 주장은 확인 유지
        expect(action.observations.actionObserved.state).toBe("CONFIRMED");
        expect(action.observations.actionObserved.evidenceIds).toHaveLength(1);
        // 시간 클립 없는 확인과 반박 주장은 미확인으로 강등
        expect(action.observations.extensionTowardOpponent).toMatchObject({
            state: "UNKNOWN",
            evidenceIds: [],
            confidence: null,
            reasons: ["EVIDENCE_COVERAGE_MISSING"]
        });
        expect(action.observations.opponentMotionChanged).toMatchObject({
            state: "UNKNOWN",
            evidenceIds: [],
            confidence: null,
            reasons: ["EVIDENCE_COVERAGE_MISSING"]
        });
        // 강등된 팀 배정의 팀 식별자 제거 일관성 확인
        expect(frameOnly.actors[0]!.teamId).toBeNull();
        expect(frameOnly.actors[0]!.teamAssignment).toMatchObject({
            state: "UNKNOWN",
            evidenceIds: [],
            reasons: ["EVIDENCE_COVERAGE_MISSING"]
        });

        // 구간 일부만 덮는 클립에서도 시간 근거 요구 주장 강등 확인
        const partialClip = episodeRecord({
            ...baseInput(),
            actionType: "HOLDING_MOTION",
            targetTrackId: "track-2",
            media: [clip(1200, 1800, 2)],
            observations: {
                gripMaintained: claim("CONFIRMED", { temporal: true })
            }
        });
        expect(incidentRecordData(partialClip)).toBe(true);
        const holdingAction = partialClip.actions[0]!;
        if (holdingAction.type !== "HOLDING_MOTION") throw new Error("Expected holding action");
        expect(holdingAction.observations.gripMaintained).toMatchObject({
            state: "UNKNOWN",
            evidenceIds: [],
            reasons: ["EVIDENCE_COVERAGE_MISSING"]
        });
    });

    it("invalid media span and actor track rejection", () => {
        // 유효 근거 없음과 길이 0 클립과 불일치 프레임 거절 확인
        expect(() =>
            episodeRecord({
                ...baseInput(),
                actionType: "PUSHING_MOTION",
                targetTrackId: "track-2",
                media: [
                    {
                        evidenceIndex: 0,
                        kind: "CLIP",
                        startMs: 1000,
                        endMs: 1000,
                        contentSha256: CLIP_SHA
                    },
                    {
                        evidenceIndex: 1,
                        kind: "FRAME",
                        startMs: 1000,
                        endMs: 1200,
                        contentSha256: FRAME_SHA
                    }
                ],
                observations: {}
            })
        ).toThrow("EPISODE_MEDIA_MISSING");

        // 구간 길이 0 거절 확인
        expect(() =>
            episodeRecord({
                ...baseInput(),
                startMs: 1500,
                endMs: 1500,
                actionType: "HAND_ARM_BALL_CONTACT",
                targetTrackId: null,
                media: [frame(1500, 0)],
                observations: {}
            })
        ).toThrow("EPISODE_MEDIA_MISSING");

        // 단일 인물 행위에 대상 추적 전달 거절 확인
        expect(() =>
            episodeRecord({
                ...baseInput(),
                actionType: "HAND_ARM_BALL_CONTACT",
                targetTrackId: "track-2",
                observations: {}
            })
        ).toThrow("EPISODE_RECORD_INVALID");

        // 쌍 행위에 대상 추적 누락과 동일 추적 전달 거절 확인
        expect(() =>
            episodeRecord({
                ...baseInput(),
                actionType: "TACKLE_MOTION",
                targetTrackId: null,
                observations: {}
            })
        ).toThrow("EPISODE_RECORD_INVALID");
        expect(() =>
            episodeRecord({
                ...baseInput(),
                actionType: "TACKLE_MOTION",
                targetTrackId: "track-1",
                observations: {}
            })
        ).toThrow("EPISODE_RECORD_INVALID");
    });

    it("measurements coverage and team identifier consistency", () => {
        // 프레임만 있는 입력에서 순간 측정 유지와 시간 측정 강등 확인
        const record = episodeRecord({
            ...baseInput(),
            actionType: "HOLDING_MOTION",
            targetTrackId: "track-2",
            media: [frame(1500, 1)],
            actorTeam: {
                teamId: null,
                claim: claim("CONFIRMED")
            },
            observations: {},
            measurements: [
                {
                    name: "gap",
                    quantity: "IMAGE_DISTANCE",
                    unit: "px",
                    value: 14.5,
                    state: "KNOWN",
                    method: SKILL_METHOD,
                    startMs: 1500,
                    endMs: 1500
                },
                {
                    name: "speed",
                    quantity: "IMAGE_SPEED",
                    unit: "px_per_s",
                    value: 120,
                    state: "KNOWN",
                    method: SKILL_METHOD,
                    startMs: 1000,
                    endMs: 2000
                }
            ]
        });
        expect(incidentRecordData(record)).toBe(true);
        // 팀 식별자 없는 확인 팀 배정의 미확인 보정 확인
        expect(record.actors[0]!.teamId).toBeNull();
        expect(record.actors[0]!.teamAssignment).toMatchObject({
            state: "UNKNOWN",
            reasons: ["TEAM_ID_MISSING"]
        });
        // 순간 측정 확정 유지와 시간 측정 강등 확인
        const measures = record.actions[0]!.measurements;
        expect(measures[0]).toMatchObject({ state: "KNOWN", value: 14.5 });
        expect(measures[1]).toMatchObject({
            state: "UNKNOWN",
            value: null,
            evidenceIds: [],
            reasons: ["EVIDENCE_COVERAGE_MISSING"]
        });
    });

    it("fail-closed incident evaluation with closed operating registry", () => {
        // 운영 승인 목록 봉쇄 상태에서 잡기 기록의 공개 차단 확인
        const record = episodeRecord(holdingInput());
        const hashes = new Map(record.evidence.map((item) => [item.id, item.contentSha256]));
        const result = incidentEvaluation(record, hashes);
        expect(result.admission.factIds.size).toBe(0);
        expect(result.publicResults).toEqual([]);
        expect(result.evaluations).toHaveLength(1);
        expect(result.evaluations[0]!.conclusions.offence.status).toBe("UNDETERMINED");
        expect(result.evaluations[0]!.factDiagnostics.length).toBeGreaterThan(0);
        for (const item of result.evaluations[0]!.factDiagnostics) {
            expect(item.state).toBe("UNKNOWN");
            expect(item.reasons).toEqual(["FACT_NOT_ADMITTED"]);
        }
    });

    it("holding completion with synthetic methods and verified match", () => {
        // 시험용 승인 방법과 검증 경기 정보로 잡기 성립과 재개 완료 확인
        const record = episodeRecord(holdingInput());
        const hashes = new Map(record.evidence.map((item) => [item.id, item.contentSha256]));
        const methods = [
            {
                id: SKILL_METHOD.id,
                version: SKILL_METHOD.version,
                validationReportSha256: REPORT_SHA,
                factKeys: INCIDENT_OBSERVATION_KEYS.HOLDING_MOTION.map(
                    (key) => `observations.${key}`
                )
            },
            {
                id: CONTEXT_METHOD.id,
                version: CONTEXT_METHOD.version,
                validationReportSha256: REPORT_SHA,
                factKeys: [
                    ...INCIDENT_CONTEXT_KEYS.map((key) => `context.${key}`),
                    "teamAssignment"
                ]
            }
        ];
        const result = incidentEvaluation(record, hashes, methods);
        expect(result.reasons).toEqual([]);
        expect(result.evaluations[0]!.conclusions.offence).toMatchObject({
            status: "COMPLETED",
            value: "HOLDING_OFFENCE"
        });
        expect(result.evaluations[0]!.conclusions.restart).toMatchObject({
            status: "COMPLETED",
            value: {
                type: "DIRECT_FREE_KICK",
                beneficiaryTeamId: "team-b"
            }
        });
        expect(result.publicResults).toHaveLength(1);
        expect(result.publicResults[0]!.conclusions.map((item) => item.question)).toEqual([
            "offence",
            "restart"
        ]);
        expect(JSON.stringify(result.publicResults)).not.toContain("factDiagnostics");
    });

    it("pushing label and prediction schemas match observation vocabulary", () => {
        // 밀기 정답과 예측 스키마의 판본과 사실 키 어휘 일치 확인
        const expected = INCIDENT_OBSERVATION_KEYS.PUSHING_MOTION.map(
            (key) => `observations.${key}`
        );
        const labels = JSON.parse(
            readFileSync(resolve("datasets/labeled-cases/pushing-labels.schema.json"), "utf8")
        );
        const predictions = JSON.parse(
            readFileSync(resolve("datasets/labeled-cases/pushing-predictions.schema.json"), "utf8")
        );
        expect(labels.properties.schemaVersion.const).toBe("pushing-labels-v2");
        expect(labels.$defs.fact.enum).toEqual(expected);
        expect(labels.$defs.case.required).toEqual(
            expect.arrayContaining(["referenceTimeMs", "actorBox", "targetBox"])
        );
        expect(predictions.properties.schemaVersion.const).toBe("pushing-predictions-v1");
        expect(predictions.$defs.fact.enum).toEqual(expected);
    });
});
