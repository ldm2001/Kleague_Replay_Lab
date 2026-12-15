// 핸드볼 보정과 일곱 기술과 세션 제어와 에피소드 감지 및 가설 보강 시험
import { createHash as digest } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
    BALL_ARM_UNITS,
    INCIDENT_OBSERVATION_KEYS,
    ballArmData,
    handballCalibrationData,
    type BallArmObservationV1,
    type HandballCalibration,
    type HandballFact
} from "@replay/shared-types";
import { CAMERA } from "../../src/application/use-cases/agent/controller";
import {
    annotatedHandballObservations,
    handballCalibration,
    handballCalibrationFile,
    handballEpisodes,
    handballMemory,
    handballMemoryFile,
    handballSession
} from "../../src/application/use-cases/agent/handball";
import { HANDBALL_SKILLS } from "../../src/application/use-cases/agent/skills/handball";
import { handAction } from "../../src/application/use-cases/agent/skills/handball/action";
import { handContact } from "../../src/application/use-cases/agent/skills/handball/contact";
import { handDirectGoal, handImmediateGoal } from "../../src/application/use-cases/agent/skills/handball/goal";
import type { BallArmView, HandballMemory } from "../../src/application/use-cases/agent/skills/handball/keys";
import { handMove } from "../../src/application/use-cases/agent/skills/handball/move";
import { handArmView, handBodyView } from "../../src/application/use-cases/agent/skills/handball/view";

// 핸드볼 관측 키 목록 정의
const HANDBALL_FACTS = [...INCIDENT_OBSERVATION_KEYS.HAND_ARM_BALL_CONTACT];

// 기본 프레임 시각 목록 정의
const TIMES = [1000, 1100, 1200, 1300, 1400];

// 핸드볼 표본 생성 인자의 자료 구조 정의
type SampleSpec = Readonly<{
    // 프레임 시각
    timestampMs: number;
    // 후보 식별자
    candidateId?: string;
    // 참여자 추적 식별자
    trackId?: string;
    // 참여자 연속 구간 식별자
    continuityId?: number;
    // 참여자 영상 구간 식별자
    segmentId?: string;
    // 공 추적 식별자
    ballTrackId?: string | null;
    // 좌표계 보정 여부
    coordinateSpace?: BallArmObservationV1["coordinateSpace"];
    // 측정값 덮어쓰기 대응
    values?: Readonly<Record<string, number | null>>;
    // 측정 불가 사유 덮어쓰기 대응
    reasons?: Readonly<Record<string, readonly string[]>>;
    // 득점 단서 연계 덮어쓰기
    goalCue?: BallArmObservationV1["goalCue"];
    // 기존 행위 가설 덮어쓰기
    actionType?: BallArmObservationV1["actionType"];
}>;

// 계약에 맞는 단일 인물 공 관측 표본 생성
function ballArmSample(spec: SampleSpec): BallArmObservationV1 {
    // 64자리 고유 관측 해시 문자열 생성
    const suffix = digest("sha256")
        .update(`${spec.candidateId ?? "cand"}:${spec.trackId ?? "track-1"}:${spec.segmentId ?? "seg-1"}:${spec.continuityId ?? 1}:${spec.timestampMs}`)
        .digest("hex");
    // 측정 항목별 상태 및 값 구성
    const measurements: BallArmObservationV1["measurements"] = {};
    for (const [key, unit] of Object.entries(BALL_ARM_UNITS)) {
        // 지정 측정값 참조
        const value = spec.values?.[key];
        // 실측 상태와 미확인 상태 분기 기록
        if (typeof value === "number") {
            measurements[key] = {
                state: "MEASURED",
                value,
                unit,
                startMs: spec.timestampMs,
                endMs: spec.timestampMs,
                reasons: []
            };
        } else {
            measurements[key] = {
                state: "UNKNOWN",
                value: null,
                unit,
                startMs: spec.timestampMs,
                endMs: spec.timestampMs,
                reasons: spec.reasons?.[key] ?? ["KEYPOINT_UNAVAILABLE"]
            };
        }
    }
    // 계약 준수 단일 인물 공 관측 표본 반환
    return {
        kind: "BALL_ARM_OBSERVATION",
        schemaVersion: "ball-arm-observation-v1",
        candidateId: spec.candidateId ?? `ballarm-${"a".repeat(64)}`,
        observationId: `observation-${suffix}`,
        sourceSha256: "b".repeat(64),
        startMs: spec.timestampMs,
        endMs: spec.timestampMs,
        participant: {
            trackId: spec.trackId ?? "track-1",
            continuityId: spec.continuityId ?? 1,
            segmentId: spec.segmentId ?? "seg-1",
            identityState: "TRACK_FRAGMENT_ONLY"
        },
        ball: {
            detectionId: 1,
            trackId: spec.ballTrackId === undefined ? "ball-1" : spec.ballTrackId,
            box: [100, 100, 120, 120],
            score: 0.9
        },
        coordinateSpace: spec.coordinateSpace ?? "SOURCE_IMAGE_PIXELS_WITH_CAMERA_COMPENSATION",
        frame: {
            decodedIndex: 0,
            streamIndex: 0,
            pts: spec.timestampMs,
            timeBase: { numerator: 1, denominator: 1000 },
            originPts: 0,
            originTimeBase: { numerator: 1, denominator: 1000 },
            timestampMs: spec.timestampMs,
            width: 1920,
            height: 1080,
            timestampSource: "DECODER_PTS"
        },
        measurements,
        actionType: spec.actionType ?? { state: "UNKNOWN", value: null, reasons: ["UNOBSERVED"] },
        contact: { state: "UNKNOWN", value: null, reasons: ["UNOBSERVED"] },
        goalCue: spec.goalCue ?? { linkedGoalCandidateId: null, deltaMs: null },
        method: {
            id: "ball-arm-image-measurements-v1",
            keypointScoreMinimum: 0.3,
            maxGapMs: 250
        },
        upstream: {
            artifactSha256: "c".repeat(64),
            lineNumber: 1,
            rowSha256: "d".repeat(64)
        },
        evidence: [],
        evidenceReasons: ["NO_EVIDENCE_BOUND"],
        recordLinks: []
    };
}

// 표본 목록의 핸드볼 결합 시점 생성
function viewOf(samples: readonly BallArmObservationV1[]): BallArmView {
    // 첫 표본과 마지막 표본 참조
    const first = samples[0]!;
    const last = samples[samples.length - 1]!;
    // 결합 시점 반환
    return {
        candidateId: first.candidateId,
        continuityId: first.participant.continuityId,
        segmentId: first.participant.segmentId,
        actorTrackId: first.participant.trackId,
        samples,
        startMs: first.frame.timestampMs,
        endMs: last.frame.timestampMs
    };
}

// 접촉 확인 상태가 기록된 핸드볼 기억 생성
function memoryWithContact(
    state: "CONFIRMED" | "REFUTED" | "UNKNOWN",
    startMs = 1100,
    endMs = 1200
): HandballMemory {
    // 접촉 칸 기록 기억 반환
    return handballMemoryFile(handballMemory(), "ballHandArmContact", {
        state,
        reasons: state === "UNKNOWN" ? ["BALL_DEFLECTION_UNOBSERVED"] : [],
        startMs: state === "UNKNOWN" ? null : startMs,
        endMs: state === "UNKNOWN" ? null : endMs,
        frames: state === "UNKNOWN" ? [] : [startMs, endMs],
        measure: state === "UNKNOWN" ? null : 0.1,
        direction: null
    });
}

describe("handball calibration and numeric literal guard", () => {
    it("validates bundled calibration-handball.json", () => {
        expect(handballCalibrationData(handballCalibration)).toBe(true);
        expect(handballCalibration.schemaVersion).toBe("handball-calibration-v1");
        expect(handballCalibration.status).toBe("UNCALIBRATED");
        expect(handballCalibration.reportSha256).toBeNull();
        expect(Object.keys(HANDBALL_SKILLS)).toHaveLength(7);
    });

    it("rejects ordering and schema violations in handballCalibrationData", () => {
        const clone = (): Record<string, unknown> => JSON.parse(JSON.stringify(handballCalibration));
        const badAction = clone();
        ((badAction.facts as Record<string, Record<string, Record<string, number>>>).actionObserved!.rule!.nearBelow) = 1.5;
        expect(handballCalibrationData(badAction)).toBe(false);
        expect(() => handballCalibrationFile(badAction)).toThrow("HANDBALL_CALIBRATION_INVALID");

        const badContact = clone();
        ((badContact.facts as Record<string, Record<string, Record<string, number>>>).ballHandArmContact!.rule!.confirmArmDist) = 0.6;
        expect(handballCalibrationData(badContact)).toBe(false);

        const badMove = clone();
        ((badMove.facts as Record<string, Record<string, Record<string, number>>>).armMovesTowardBall!.rule!.refuteAwaySpeed) = 0.8;
        expect(handballCalibrationData(badMove)).toBe(false);

        const badView = clone();
        ((badView.facts as Record<string, Record<string, Record<string, number>>>).armPositionObserved!.rule!.refuteCoverage) = 0.7;
        expect(handballCalibrationData(badView)).toBe(false);

        const badPriority = clone();
        ((badPriority.facts as Record<string, Record<string, number>>).ballHandArmContact!.priority) = 1;
        expect(handballCalibrationData(badPriority)).toBe(false);
    });

    it("allows only 0 and 1 numeric literals in handball skill files", () => {
        const dir = resolve("apps/web/src/application/use-cases/agent/skills/handball");
        const names = ["keys.ts", "action.ts", "contact.ts", "move.ts", "view.ts", "goal.ts", "index.ts"];
        const found: string[] = [];
        for (const name of names) {
            const path = join(dir, name);
            expect(existsSync(path)).toBe(true);
            const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
            const visitor = (node: ts.Node): void => {
                if (ts.isNumericLiteral(node) && !["0", "1"].includes(node.getText(source))) {
                    found.push(`${name}:${node.getText(source)}`);
                }
                ts.forEachChild(node, visitor);
            };
            visitor(source);
        }
        expect(found).toEqual([]);
    });
});

describe("handAction skill", () => {
    const rule = handballCalibration.facts.actionObserved.rule;

    it("returns FRAME_RATE_INSUFFICIENT when frame gap exceeds maxFrameGapMs", () => {
        const samples = [1000, 1200, 1400].map((t) =>
            ballArmSample({
                timestampMs: t,
                values: { actorBoxHeight: 200, ballToLeftPlayableArmDistance: 40 }
            })
        );
        const slot = handAction(viewOf(samples), rule, handballMemory());
        expect(slot.state).toBe("UNKNOWN");
        expect(slot.reasons).toEqual(["FRAME_RATE_INSUFFICIENT"]);
        expect(slot.measure).toBe(200);
    });

    it("returns MEASUREMENT_COVERAGE_LOW when playable arm coverage is below minCoverage", () => {
        const samples = TIMES.map((t, index) =>
            ballArmSample({
                timestampMs: t,
                values: index === 0 ? { actorBoxHeight: 200, ballToLeftPlayableArmDistance: 20 } : {}
            })
        );
        const slot = handAction(viewOf(samples), rule, handballMemory());
        expect(slot.state).toBe("UNKNOWN");
        expect(slot.reasons).toEqual(["MEASUREMENT_COVERAGE_LOW"]);
    });

    it("confirms near playable arm and refutes far playable arm", () => {
        const nearSamples = TIMES.map((t) =>
            ballArmSample({
                timestampMs: t,
                values: { actorBoxHeight: 200, ballToRightPlayableArmDistance: 80 }
            })
        );
        const confirmedSlot = handAction(viewOf(nearSamples), rule, handballMemory());
        expect(confirmedSlot.state).toBe("CONFIRMED");
        expect(confirmedSlot.measure).toBeCloseTo(0.4);

        const farSamples = TIMES.map((t) =>
            ballArmSample({
                timestampMs: t,
                values: { actorBoxHeight: 200, ballToRightPlayableArmDistance: 300 }
            })
        );
        const refutedSlot = handAction(viewOf(farSamples), rule, handballMemory());
        expect(refutedSlot.state).toBe("REFUTED");
        expect(refutedSlot.measure).toBeCloseTo(1.5);

        const middleSamples = TIMES.map((t) =>
            ballArmSample({
                timestampMs: t,
                values: { actorBoxHeight: 200, ballToRightPlayableArmDistance: 180 }
            })
        );
        const betweenSlot = handAction(viewOf(middleSamples), rule, handballMemory());
        expect(betweenSlot.state).toBe("UNKNOWN");
        expect(betweenSlot.reasons).toEqual(["BETWEEN_THRESHOLDS"]);
    });
});

describe("handContact 3-layer anti-illusion guard", () => {
    const rule = handballCalibration.facts.ballHandArmContact.rule;

    it("NEVER confirms when closest arm shoulderSafeDist <= playableArmDist", () => {
        const samples = TIMES.map((t) =>
            ballArmSample({
                timestampMs: t,
                values: {
                    actorBoxHeight: 200,
                    ballToLeftPlayableArmDistance: 20,
                    ballToLeftShoulderSafeDistance: 15,
                    ballDirectionChange: 45,
                    ballSpeed: 400,
                    ballSpeedDelta: -200
                }
            })
        );
        const slot = handContact(viewOf(samples), rule, handballMemory());
        expect(slot.state).toBe("UNKNOWN");
        expect(slot.reasons).toEqual(["SHOULDER_BOUNDARY_AMBIGUOUS"]);
    });

    it("returns UNKNOWN BALL_DEFLECTION_UNOBSERVED on 2D overlap without deflection or deceleration", () => {
        const samples = TIMES.map((t) =>
            ballArmSample({
                timestampMs: t,
                values: {
                    actorBoxHeight: 200,
                    ballToLeftPlayableArmDistance: 16,
                    ballToLeftShoulderSafeDistance: 70,
                    ballDirectionChange: 3,
                    ballSpeed: 400,
                    ballSpeedDelta: -20
                }
            })
        );
        const slot = handContact(viewOf(samples), rule, handballMemory());
        expect(slot.state).toBe("UNKNOWN");
        expect(slot.reasons).toEqual(["BALL_DEFLECTION_UNOBSERVED"]);
    });

    it("confirms when arm is close past shoulder boundary with adjacent-frame deflection or deceleration", () => {
        const deflectSamples = TIMES.map((t) =>
            ballArmSample({
                timestampMs: t,
                values: {
                    actorBoxHeight: 200,
                    ballToLeftPlayableArmDistance: t === 1200 ? 20 : 120,
                    ballToLeftShoulderSafeDistance: t === 1200 ? 60 : 140,
                    ballDirectionChange: t === 1300 ? 28 : 2,
                    ballSpeed: 400,
                    ballSpeedDelta: 0
                }
            })
        );
        const deflectSlot = handContact(viewOf(deflectSamples), rule, handballMemory());
        expect(deflectSlot.state).toBe("CONFIRMED");
        expect(deflectSlot.startMs).toBe(1200);
        expect(deflectSlot.endMs).toBe(1200);
        expect(deflectSlot.measure).toBeCloseTo(0.1);

        const decelSamples = TIMES.map((t) =>
            ballArmSample({
                timestampMs: t,
                values: {
                    actorBoxHeight: 200,
                    ballToRightPlayableArmDistance: t === 1100 ? 24 : 140,
                    ballToRightShoulderSafeDistance: t === 1100 ? 75 : 160,
                    ballDirectionChange: 4,
                    ballSpeed: 300,
                    ballSpeedDelta: t === 1200 ? -120 : 0
                }
            })
        );
        const decelSlot = handContact(viewOf(decelSamples), rule, handballMemory());
        expect(decelSlot.state).toBe("CONFIRMED");
        expect(decelSlot.startMs).toBe(1100);
        expect(decelSlot.measure).toBeCloseTo(0.12);
    });

    it("refutes only when all measured frames are >= refuteArmDist with sufficient coverage", () => {
        const farOverhead = TIMES.map((t) =>
            ballArmSample({
                timestampMs: t,
                values: {
                    actorBoxHeight: 200,
                    ballToLeftPlayableArmDistance: 160,
                    ballToLeftShoulderSafeDistance: 110
                }
            })
        );
        const refutedSlot = handContact(viewOf(farOverhead), rule, handballMemory());
        expect(refutedSlot.state).toBe("REFUTED");
        expect(refutedSlot.measure).toBeCloseTo(0.8);

        const sparseFar = TIMES.map((t, index) =>
            ballArmSample({
                timestampMs: t,
                values: index === 0 ? { actorBoxHeight: 200, ballToLeftPlayableArmDistance: 160 } : {}
            })
        );
        const lowCov = handContact(viewOf(sparseFar), rule, handballMemory());
        expect(lowCov.state).toBe("UNKNOWN");
        expect(lowCov.reasons).toEqual(["MEASUREMENT_COVERAGE_LOW"]);
    });
});

describe("handMove skill", () => {
    const rule = handballCalibration.facts.armMovesTowardBall.rule;

    it("enforces ballHandArmContact prerequisite and camera compensation", () => {
        const samples = TIMES.map((t) =>
            ballArmSample({
                timestampMs: t,
                values: { actorBoxHeight: 200, leftArmTowardBallSpeed: 150 }
            })
        );
        const unknownPrior = handMove(viewOf(samples), rule, memoryWithContact("UNKNOWN"));
        expect(unknownPrior.state).toBe("UNKNOWN");
        expect(unknownPrior.reasons).toEqual(["PREREQUISITE_UNKNOWN"]);

        const refutedPrior = handMove(viewOf(samples), rule, memoryWithContact("REFUTED"));
        expect(refutedPrior.state).toBe("UNKNOWN");
        expect(refutedPrior.reasons).toEqual(["PREREQUISITE_REFUTED"]);

        const uncompensated = TIMES.map((t) =>
            ballArmSample({
                timestampMs: t,
                coordinateSpace: "SOURCE_IMAGE_PIXELS_UNCOMPENSATED",
                values: { actorBoxHeight: 200, leftArmTowardBallSpeed: 150 }
            })
        );
        const camSlot = handMove(viewOf(uncompensated), rule, memoryWithContact("CONFIRMED"));
        expect(camSlot.state).toBe("UNKNOWN");
        expect(camSlot.reasons).toEqual([CAMERA]);
    });

    it("confirms arm moving toward ball and refutes arm pulling away", () => {
        const toward = TIMES.map((t) =>
            ballArmSample({
                timestampMs: t,
                values: {
                    actorBoxHeight: 200,
                    ballToLeftPlayableArmDistance: 20,
                    leftArmTowardBallSpeed: 140
                }
            })
        );
        const confirmedSlot = handMove(viewOf(toward), rule, memoryWithContact("CONFIRMED"));
        expect(confirmedSlot.state).toBe("CONFIRMED");
        expect(confirmedSlot.measure).toBeCloseTo(0.7);

        const away = TIMES.map((t) =>
            ballArmSample({
                timestampMs: t,
                values: {
                    actorBoxHeight: 200,
                    ballToLeftPlayableArmDistance: 20,
                    leftArmTowardBallSpeed: -40
                }
            })
        );
        const refutedSlot = handMove(viewOf(away), rule, memoryWithContact("CONFIRMED"));
        expect(refutedSlot.state).toBe("REFUTED");
        expect(refutedSlot.measure).toBeCloseTo(-0.2);
    });
});

describe("handArmView and handBodyView observability skills", () => {
    const armRule = handballCalibration.facts.armPositionObserved.rule;
    const bodyRule = handballCalibration.facts.bodyMotionObserved.rule;

    it("judges arm position observability strictly from coverage", () => {
        const visible = TIMES.map((t, index) =>
            ballArmSample({
                timestampMs: t,
                values:
                    index < 4
                        ? { leftArmAbductionAngle: 65, leftWristAboveShoulder: 12 }
                        : {}
            })
        );
        expect(handArmView(viewOf(visible), armRule, handballMemory()).state).toBe("CONFIRMED");

        const occluded = TIMES.map((t, index) =>
            ballArmSample({
                timestampMs: t,
                values:
                    index === 0
                        ? { rightArmAbductionAngle: 15, rightWristAboveShoulder: -30 }
                        : {}
            })
        );
        expect(handArmView(viewOf(occluded), armRule, handballMemory()).state).toBe("REFUTED");

        const partial = TIMES.map((t, index) =>
            ballArmSample({
                timestampMs: t,
                values:
                    index < 2
                        ? { leftArmAbductionAngle: 45, leftWristAboveShoulder: 0 }
                        : {}
            })
        );
        const mid = handArmView(viewOf(partial), armRule, handballMemory());
        expect(mid.state).toBe("UNKNOWN");
        expect(mid.reasons).toEqual(["BETWEEN_THRESHOLDS"]);
    });

    it("judges body motion observability strictly from torsoTiltAngle and actorCompensatedSpeed coverage", () => {
        const visible = TIMES.map((t) =>
            ballArmSample({
                timestampMs: t,
                values: { torsoTiltAngle: 18, actorCompensatedSpeed: 220 }
            })
        );
        expect(handBodyView(viewOf(visible), bodyRule, handballMemory()).state).toBe("CONFIRMED");

        const missing = TIMES.map((t) =>
            ballArmSample({
                timestampMs: t,
                values: { torsoTiltAngle: 18 }
            })
        );
        expect(handBodyView(viewOf(missing), bodyRule, handballMemory()).state).toBe("REFUTED");
    });
});

describe("handDirectGoal and handImmediateGoal skills", () => {
    const directRule = handballCalibration.facts.directGoalByActor.rule;
    const immediateRule = handballCalibration.facts.immediateGoalByActor.rule;

    it("returns GOAL_LINK_UNOBSERVED without fabricating REFUTED when goalCue is null", () => {
        const samples = TIMES.map((t) => ballArmSample({ timestampMs: t }));
        const direct = handDirectGoal(viewOf(samples), directRule, memoryWithContact("CONFIRMED"));
        const immediate = handImmediateGoal(
            viewOf(samples),
            immediateRule,
            memoryWithContact("CONFIRMED")
        );
        expect(direct.state).toBe("UNKNOWN");
        expect(direct.reasons).toEqual(["GOAL_LINK_UNOBSERVED"]);
        expect(immediate.state).toBe("UNKNOWN");
        expect(immediate.reasons).toEqual(["GOAL_LINK_UNOBSERVED"]);
    });

    it("confirms uninterrupted direct goal and distinguishes post-contact immediate goal", () => {
        const directSamples = TIMES.map((t) =>
            ballArmSample({
                timestampMs: t,
                ballTrackId: "ball-1",
                goalCue:
                    t >= 1100
                        ? { linkedGoalCandidateId: "goal-1", deltaMs: 2500 - (t - 1100) }
                        : { linkedGoalCandidateId: null, deltaMs: null }
            })
        );
        const directOk = handDirectGoal(
            viewOf(directSamples),
            directRule,
            memoryWithContact("CONFIRMED", 1100, 1200)
        );
        const immediateOk = handImmediateGoal(
            viewOf(directSamples),
            immediateRule,
            memoryWithContact("CONFIRMED", 1100, 1200)
        );
        expect(directOk.state).toBe("CONFIRMED");
        expect(immediateOk.state).toBe("CONFIRMED");

        const postOnlySamples = TIMES.map((t) =>
            ballArmSample({
                timestampMs: t,
                goalCue:
                    t >= 1300
                        ? { linkedGoalCandidateId: "goal-2", deltaMs: 1800 }
                        : { linkedGoalCandidateId: null, deltaMs: null }
            })
        );
        const directUnverified = handDirectGoal(
            viewOf(postOnlySamples),
            directRule,
            memoryWithContact("CONFIRMED", 1100, 1200)
        );
        const immediateFromPost = handImmediateGoal(
            viewOf(postOnlySamples),
            immediateRule,
            memoryWithContact("CONFIRMED", 1100, 1200)
        );
        expect(directUnverified.state).toBe("UNKNOWN");
        expect(directUnverified.reasons).toEqual(["DIRECT_GOAL_UNVERIFIED"]);
        expect(immediateFromPost.state).toBe("CONFIRMED");

        const switchedBall = TIMES.map((t) =>
            ballArmSample({
                timestampMs: t,
                ballTrackId: t >= 1300 ? "ball-2" : "ball-1",
                goalCue:
                    t >= 1100
                        ? { linkedGoalCandidateId: "goal-1", deltaMs: 1200 }
                        : { linkedGoalCandidateId: null, deltaMs: null }
            })
        );
        const interrupted = handDirectGoal(
            viewOf(switchedBall),
            directRule,
            memoryWithContact("CONFIRMED", 1100, 1200)
        );
        expect(interrupted.state).toBe("UNKNOWN");
        expect(interrupted.reasons).toEqual(["DIRECT_GOAL_INTERRUPTED"]);
    });

    it("refutes explicitly out-of-window goal linkage and flags conflicting goal IDs", () => {
        const lateSamples = TIMES.map((t) =>
            ballArmSample({
                timestampMs: t,
                goalCue:
                    t === 1100
                        ? { linkedGoalCandidateId: "goal-late", deltaMs: 8000 }
                        : { linkedGoalCandidateId: null, deltaMs: null }
            })
        );
        expect(
            handDirectGoal(viewOf(lateSamples), directRule, memoryWithContact("CONFIRMED")).state
        ).toBe("REFUTED");
        expect(
            handImmediateGoal(viewOf(lateSamples), immediateRule, memoryWithContact("CONFIRMED")).state
        ).toBe("REFUTED");

        const conflicting = TIMES.map((t) =>
            ballArmSample({
                timestampMs: t,
                goalCue:
                    t === 1100
                        ? { linkedGoalCandidateId: "goal-a", deltaMs: 1000 }
                        : t === 1200
                          ? { linkedGoalCandidateId: "goal-b", deltaMs: 900 }
                          : { linkedGoalCandidateId: null, deltaMs: null }
            })
        );
        const conflictDirect = handDirectGoal(
            viewOf(conflicting),
            directRule,
            memoryWithContact("CONFIRMED")
        );
        expect(conflictDirect.state).toBe("UNKNOWN");
        expect(conflictDirect.reasons).toEqual(["GOAL_LINK_CONFLICT"]);
    });
});

describe("handballSession handballEpisodes and annotatedHandballObservations", () => {
    it("runs all 7 facts in priority order and annotates confirmed episodes with valid ballArmData", () => {
        const confirmedClip = TIMES.map((t) =>
            ballArmSample({
                timestampMs: t,
                values: {
                    actorBoxHeight: 200,
                    ballToLeftPlayableArmDistance: t === 1200 ? 18 : 90,
                    ballToLeftShoulderSafeDistance: t === 1200 ? 68 : 130,
                    ballDirectionChange: t === 1200 ? 35 : 2,
                    ballSpeed: 350,
                    ballSpeedDelta: t === 1200 ? -150 : 0,
                    leftArmTowardBallSpeed: 130,
                    leftArmAbductionAngle: 75,
                    leftWristAboveShoulder: 20,
                    torsoTiltAngle: 12,
                    actorCompensatedSpeed: 180
                },
                goalCue:
                    t >= 1200
                        ? { linkedGoalCandidateId: "goal-1", deltaMs: 1500 - (t - 1200) }
                        : { linkedGoalCandidateId: null, deltaMs: null }
            })
        );
        for (const sample of confirmedClip) expect(ballArmData(sample)).toBe(true);

        const session = handballSession({ view: viewOf(confirmedClip), reasons: [] });
        expect(session.trace.map((step) => step.factKey)).toEqual(HANDBALL_FACTS);
        expect(session.trace.map((step) => step.step)).toEqual([1, 2, 3, 4, 5, 6, 7]);
        for (const fact of HANDBALL_FACTS) {
            expect(session.memory[fact as HandballFact]?.state).toBe("CONFIRMED");
        }

        const illusionClip = TIMES.map((t) =>
            ballArmSample({
                timestampMs: t,
                trackId: "track-2",
                values: {
                    actorBoxHeight: 200,
                    ballToLeftPlayableArmDistance: 18,
                    ballToLeftShoulderSafeDistance: 70,
                    ballDirectionChange: 2,
                    ballSpeed: 350,
                    ballSpeedDelta: 0
                }
            })
        );
        const mixed = [...confirmedClip, ...illusionClip];
        const episodes = handballEpisodes(mixed);
        expect(episodes).toHaveLength(1);
        expect(episodes[0]!.actorTrackId).toBe("track-1");
        expect(episodes[0]!.observationIds).toHaveLength(TIMES.length);

        const annotated = annotatedHandballObservations(mixed);
        expect(annotated).toHaveLength(mixed.length);
        for (const obs of annotated) {
            expect(ballArmData(obs)).toBe(true);
            expect(obs.contact.state).toBe("UNKNOWN");
            if (obs.participant.trackId === "track-1") {
                expect(obs.actionType.state).toBe("HYPOTHESIS");
                if (obs.actionType.state === "HYPOTHESIS") {
                    expect(obs.actionType.value).toBe("HAND_ARM_BALL_CONTACT");
                    expect(obs.actionType.observationIds).toEqual([obs.observationId]);
                }
            } else {
                expect(obs.actionType.state).toBe("UNKNOWN");
            }
        }
    });

    it("rejects duplicate memory writes and propagates bound failure reasons", () => {
        const once = memoryWithContact("CONFIRMED");
        expect(() => handballMemoryFile(once, "ballHandArmContact", once.ballHandArmContact!)).toThrow(
            "AGENT_MEMORY_CONFLICT"
        );
        const missing = handballSession({ view: null, reasons: ["BOUND_VIEW_MISSING"] });
        for (const step of missing.trace) {
            expect(step.state).toBe("UNKNOWN");
            expect(step.reasons).toContain("BOUND_VIEW_MISSING");
        }
    });
});
