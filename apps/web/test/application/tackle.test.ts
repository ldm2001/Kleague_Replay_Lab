// 태클 보정과 일곱 기술과 세션 제어와 양방향 자동 감지와 가설 보강 시험
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
    INCIDENT_OBSERVATION_KEYS,
    interactionData,
    tackleCalibrationData,
    type InteractionObservationV1,
    type TackleCalibration,
    type TackleFact
} from "@replay/shared-types";
import { CAMERA } from "../../src/application/use-cases/agent/controller";
import type { AgentSlot } from "../../src/application/use-cases/agent/memory";
import { TACKLE_SKILLS } from "../../src/application/use-cases/agent/skills/tackle";
import { tackleAction } from "../../src/application/use-cases/agent/skills/tackle/action";
import { tackleBall } from "../../src/application/use-cases/agent/skills/tackle/ball";
import { tackleChallenge } from "../../src/application/use-cases/agent/skills/tackle/challenge";
import { tackleContact } from "../../src/application/use-cases/agent/skills/tackle/contact";
import { tackleFoot } from "../../src/application/use-cases/agent/skills/tackle/foot";
import {
    frameGap,
    pairRatio,
    tackleSide,
    type TackleMemory
} from "../../src/application/use-cases/agent/skills/tackle/keys";
import { tackleLeg } from "../../src/application/use-cases/agent/skills/tackle/leg";
import { tackleOrder } from "../../src/application/use-cases/agent/skills/tackle/order";
import {
    annotatedTackleObservations,
    tackleCalibration,
    tackleCalibrationFile,
    tackleEpisodes,
    tackleMemory,
    tackleMemoryFile,
    tackleSession
} from "../../src/application/use-cases/agent/tackle";
import { agentView, type AgentView } from "../../src/application/use-cases/agent/view";
import { agentCase, agentSample } from "../fixtures/agent";

// 태클 관측 키 목록 정의
const TACKLE_FACTS = [...INCIDENT_OBSERVATION_KEYS.TACKLE_MOTION];

// 20fps 간격 50ms 연속 구간 프레임 시각 목록 정의
const TIMES = [1000, 1050, 1100, 1150, 1200, 1250, 1300, 1350, 1400, 1450, 1500];

// 판본 3 추가 측정 단위표 정의
const EXTRA_UNITS: Readonly<Record<string, "px" | "px_per_s" | "deg">> = {
    participantACompensatedDisplacement: "px",
    participantACompensatedSpeed: "px_per_s",
    participantBCompensatedDisplacement: "px",
    participantBCompensatedSpeed: "px_per_s",
    aBoxHeight: "px",
    bBoxHeight: "px",
    aLeftArmReach: "px",
    aRightArmReach: "px",
    bLeftArmReach: "px",
    bRightArmReach: "px",
    aTorsoTiltAngle: "deg",
    bTorsoTiltAngle: "deg",
    aCompensatedRadialSpeedTowardB: "px_per_s",
    bCompensatedRadialSpeedTowardA: "px_per_s",
    aLeftWristRadialSpeedTowardB: "px_per_s",
    aRightWristRadialSpeedTowardB: "px_per_s",
    bLeftWristRadialSpeedTowardA: "px_per_s",
    bRightWristRadialSpeedTowardA: "px_per_s",
    aLowerLimbToBGap: "px",
    bLowerLimbToAGap: "px",
    aLeftKneeAngle: "deg",
    aRightKneeAngle: "deg",
    bLeftKneeAngle: "deg",
    bRightKneeAngle: "deg",
    aMaxAnkleHeight: "px",
    bMaxAnkleHeight: "px",
    aFootToBallDistance: "px",
    bFootToBallDistance: "px",
    ballSpeed: "px_per_s",
    ballDirectionChange: "deg",
    aFootApproachSpeedToBall: "px_per_s",
    bFootApproachSpeedToBall: "px_per_s"
};

// 시험 고정 태클 보정 정의
const PRESET: TackleCalibration = {
    schemaVersion: "tackle-calibration-v1",
    method: { id: "brain-agent", version: "1" },
    status: "UNCALIBRATED",
    reportSha256: null,
    facts: {
        actionObserved: {
            skill: "tackleAction",
            priority: 1,
            requires: [],
            rule: {
                nearBelow: 0.18,
                farAbove: 0.35,
                slideMinDeg: 35,
                maxFrameGapMs: 100,
                minMs: 100,
                minCoverage: 0.6
            }
        },
        legExtended: {
            skill: "tackleLeg",
            priority: 2,
            requires: ["actionObserved"],
            rule: { confirmStraightDeg: 155, refuteBentDeg: 120, minCoverage: 0.6 }
        },
        footRaised: {
            skill: "tackleFoot",
            priority: 3,
            requires: ["actionObserved"],
            rule: { confirmRaisedRatio: 0.25, refuteLowRatio: 0.08, minCoverage: 0.6 }
        },
        challengingForBall: {
            skill: "tackleChallenge",
            priority: 4,
            requires: ["actionObserved"],
            rule: {
                ballNearRatio: 0.15,
                ballFarRatio: 0.35,
                confirmApproach: 0.4,
                refuteApproach: 0.05,
                minCoverage: 0.6
            }
        },
        ballContact: {
            skill: "tackleBall",
            priority: 5,
            requires: ["actionObserved"],
            rule: {
                confirmBallDist: 0.25,
                refuteBallDist: 0.6,
                confirmDeflectDeg: 25,
                confirmSpeedRatio: 0.35,
                minCoverage: 0.6
            }
        },
        opponentContact: {
            skill: "tackleContact",
            priority: 6,
            requires: ["actionObserved"],
            rule: {
                confirmLegDist: 0.2,
                refuteLegDist: 0.55,
                confirmSpeedDrop: 0.35,
                confirmFallDeg: 25,
                postWindowMs: 300,
                minCoverage: 0.6
            }
        },
        ballContactBeforeOpponent: {
            skill: "tackleOrder",
            priority: 7,
            requires: ["ballContact", "opponentContact"],
            rule: { orderMarginMs: 67 }
        }
    }
};

// 모든 시각 같은 값 목록 생성
const filled = <T>(value: T, times: readonly number[] = TIMES): T[] => times.map(() => value);

// 태클 판본 3 표본 생성 인자의 자료 구조 정의
type SampleOptions = Readonly<{
    // 프레임 시각
    timestampMs: number;
    // 프레임 높이
    height?: number;
    // 후보 식별자
    candidateId?: string;
    // 참여자 연속 구간 식별자
    continuityId?: number;
    // 참여자 영상 구간 식별자
    segmentId?: string;
    // 참여자 추적 식별자 쌍
    tracks?: readonly [string, string];
    // 판본 1 측정값 대응
    base?: Readonly<Record<string, number | null>>;
    // 판본 2와 3 측정값 대응
    extra?: Readonly<Record<string, number | null>>;
    // 측정 불가 사유 덮어쓰기 대응
    reasons?: Readonly<Record<string, readonly string[]>>;
}>;

// 계약에 맞는 판본 3 태클 관측 표본 생성
function v3Sample(spec: SampleOptions): InteractionObservationV1 {
    // 기본 판본 1 표본 생성
    const sample = agentSample({
        timestampMs: spec.timestampMs,
        height: spec.height ?? 1000,
        ...(spec.candidateId ? { candidateId: spec.candidateId } : {}),
        ...(spec.continuityId !== undefined ? { continuityId: spec.continuityId } : {}),
        ...(spec.segmentId ? { segmentId: spec.segmentId } : {}),
        ...(spec.tracks ? { tracks: spec.tracks } : {}),
        ...(spec.base ? { values: spec.base } : {})
    });
    // 판본 2와 3 측정 항목 생성
    const extras = Object.fromEntries(
        Object.entries(EXTRA_UNITS).map(([key, unit]) => {
            // 지정 측정값과 사유 참조
            const value = spec.extra?.[key] ?? null;
            const why = spec.reasons?.[key] ?? ["POSE_NOT_AVAILABLE"];
            // 측정 항목 반환
            return [
                key,
                {
                    state: value === null ? ("UNKNOWN" as const) : ("MEASURED" as const),
                    value,
                    unit,
                    startMs: sample.startMs,
                    endMs: sample.endMs,
                    reasons: value === null ? [...why] : []
                }
            ];
        })
    );
    // 판본 3 계약 표본 반환
    return {
        ...sample,
        schemaVersion: "interaction-observation-v3",
        coordinateSpace: "SOURCE_IMAGE_PIXELS_WITH_CAMERA_COMPENSATION",
        method: { ...sample.method, id: "interaction-image-measurements-v3" },
        measurements: { ...sample.measurements, ...extras }
    };
}

// 태클 궤적 생성 인자의 자료 구조 정의
type TackleTrajectory = Readonly<{
    // 프레임 시각 목록
    times?: readonly number[];
    // 행위자 방향
    direction: "A_TO_B" | "B_TO_A";
    // 검출 상자 간격 목록
    boxGap?: readonly (number | null)[];
    // 행위자 하체 간격 목록
    actorLowerGap?: readonly (number | null)[];
    // 대상 하체 간격 목록
    targetLowerGap?: readonly (number | null)[];
    // 행위자 몸통 기울기 각도 목록
    actorTilt?: readonly (number | null)[];
    // 대상 몸통 기울기 각도 목록
    targetTilt?: readonly (number | null)[];
    // 행위자 왼쪽 무릎 각도 목록
    actorLeftKnee?: readonly (number | null)[];
    // 행위자 오른쪽 무릎 각도 목록
    actorRightKnee?: readonly (number | null)[];
    // 대상 왼쪽 무릎 각도 목록
    targetLeftKnee?: readonly (number | null)[];
    // 대상 오른쪽 무릎 각도 목록
    targetRightKnee?: readonly (number | null)[];
    // 행위자 최대 발목 높이 목록
    actorAnkleHeight?: readonly (number | null)[];
    // 대상 최대 발목 높이 목록
    targetAnkleHeight?: readonly (number | null)[];
    // 행위자 발과 공 거리 목록
    actorFootBall?: readonly (number | null)[];
    // 대상 발과 공 거리 목록
    targetFootBall?: readonly (number | null)[];
    // 행위자 공 방향 접근 속도 목록
    actorBallApproach?: readonly (number | null)[];
    // 대상 공 방향 접근 속도 목록
    targetBallApproach?: readonly (number | null)[];
    // 행위자 카메라 보정 속도 목록
    actorCompSpeed?: readonly (number | null)[];
    // 대상 카메라 보정 속도 목록
    targetCompSpeed?: readonly (number | null)[];
    // 공 속력 목록
    ballSpeed?: readonly (number | null)[];
    // 공 이동 방향 꺾임 각도 목록
    ballTurn?: readonly (number | null)[];
    // 행위자 상자 높이 목록
    actorHeight?: readonly (number | null)[];
    // 대상 상자 높이 목록
    targetHeight?: readonly (number | null)[];
    // 측정 불가 사유 덮어쓰기 대응
    reasons?: Readonly<Record<string, readonly string[]>>;
    // 후보 식별자
    candidateId?: string;
    // 참여자 연속 구간 식별자
    continuityId?: number;
}>;

// 뚜렷한 태클 장면 기본 상자 간격 목록 정의
const CLEAR_BOX_GAP = [420, 260, 150, 100, 60, 40, 60, 110, 220, 360, 440];

// 뚜렷한 태클 장면 기본 행위자 하체 간격 목록 정의로 1250ms에 30px 도달
const CLEAR_ACTOR_LOWER = [450, 320, 200, 140, 90, 30, 35, 100, 200, 320, 420];

// 뚜렷한 태클 장면 기본 대상 하체 간격 목록 정의
const CLEAR_TARGET_LOWER = filled(260);

// 뚜렷한 태클 장면 기본 행위자 슬라이딩 몸통 기울기 목록 정의
const CLEAR_ACTOR_TILT = [10, 20, 40, 50, 55, 55, 50, 40, 25, 15, 10];

// 뚜렷한 태클 장면 기본 대상 넘어짐 몸통 기울기 목록 정의로 1350ms에 42도 도달
const CLEAR_TARGET_TILT = [6, 6, 6, 6, 6, 8, 18, 42, 46, 38, 30];

// 뚜렷한 태클 장면 기본 행위자 뻗은 왼쪽 무릎 각도 목록 정의
const CLEAR_ACTOR_KNEE = [130, 145, 160, 168, 172, 170, 162, 148, 132, 120, 115];

// 뚜렷한 태클 장면 기본 행위자 높은 발목 상승 목록 정의
const CLEAR_ACTOR_ANKLE = [10, 15, 30, 55, 65, 60, 40, 20, 10, 10, 10];

// 뚜렷한 태클 장면 기본 행위자 발과 공 거리 목록 정의로 1150ms에 30px 도달
const CLEAR_FOOT_BALL = [320, 200, 110, 30, 80, 160, 260, 360, 440, 500, 560];

// 뚜렷한 태클 장면 기본 행위자 공 접근 속도 목록 정의
const CLEAR_APPROACH = [40, 120, 160, 180, 40, 0, 0, 0, 0, 0, 0];

// 뚜렷한 태클 장면 기본 대상 보정 속도 목록 정의로 1250ms 접촉 후 600에서 180으로 급감
const CLEAR_TARGET_SPEED = [600, 600, 600, 600, 600, 540, 300, 180, 180, 200, 220];

// 뚜렷한 태클 장면 기본 공 속력 목록 정의로 1150ms 공 접촉에 400에서 720으로 급증
const CLEAR_BALL_SPEED = [400, 400, 400, 720, 700, 680, 650, 620, 600, 580, 560];

// 뚜렷한 태클 장면 기본 공 방향 꺾임 각도 목록 정의로 1150ms에 48도 굴절
const CLEAR_BALL_TURN = [2, 3, 2, 48, 5, 3, 2, 2, 2, 2, 2];

// 지정 방향과 측정값의 판본 3 태클 표본 목록 생성
function tackleTrajectory(spec: TackleTrajectory): InteractionObservationV1[] {
    // 프레임 시각 목록과 정방향 여부 참조
    const times = spec.times ?? TIMES;
    const forward = spec.direction === "A_TO_B";
    // 각 측정 시계열 기본값 적용
    const boxGaps = spec.boxGap ?? CLEAR_BOX_GAP;
    const actorLowers = spec.actorLowerGap ?? CLEAR_ACTOR_LOWER;
    const targetLowers = spec.targetLowerGap ?? CLEAR_TARGET_LOWER;
    const actorTilts = spec.actorTilt ?? CLEAR_ACTOR_TILT;
    const targetTilts = spec.targetTilt ?? CLEAR_TARGET_TILT;
    const actorLeftKnees = spec.actorLeftKnee ?? CLEAR_ACTOR_KNEE;
    const actorRightKnees = spec.actorRightKnee ?? filled(115, times);
    const targetLeftKnees = spec.targetLeftKnee ?? filled(105, times);
    const targetRightKnees = spec.targetRightKnee ?? filled(110, times);
    const actorAnkles = spec.actorAnkleHeight ?? CLEAR_ACTOR_ANKLE;
    const targetAnkles = spec.targetAnkleHeight ?? filled(10, times);
    const actorFootBalls = spec.actorFootBall ?? CLEAR_FOOT_BALL;
    const targetFootBalls = spec.targetFootBall ?? filled(300, times);
    const actorApproaches = spec.actorBallApproach ?? CLEAR_APPROACH;
    const targetApproaches = spec.targetBallApproach ?? filled(0, times);
    const actorSpeeds = spec.actorCompSpeed ?? filled(500, times);
    const targetSpeeds = spec.targetCompSpeed ?? CLEAR_TARGET_SPEED;
    const ballSpeeds = spec.ballSpeed ?? CLEAR_BALL_SPEED;
    const ballTurns = spec.ballTurn ?? CLEAR_BALL_TURN;
    const actorHeights = spec.actorHeight ?? filled(200, times);
    const targetHeights = spec.targetHeight ?? filled(200, times);
    // 시각별 판본 3 표본 생성
    return times.map((timestampMs, i) =>
        v3Sample({
            timestampMs,
            height: 1000,
            ...(spec.candidateId ? { candidateId: spec.candidateId } : {}),
            ...(spec.continuityId !== undefined ? { continuityId: spec.continuityId } : {}),
            ...(spec.reasons ? { reasons: spec.reasons } : {}),
            base: {
                boxGap: boxGaps[i] ?? null
            },
            extra: {
                aBoxHeight: (forward ? actorHeights[i] : targetHeights[i]) ?? null,
                bBoxHeight: (forward ? targetHeights[i] : actorHeights[i]) ?? null,
                aTorsoTiltAngle: (forward ? actorTilts[i] : targetTilts[i]) ?? null,
                bTorsoTiltAngle: (forward ? targetTilts[i] : actorTilts[i]) ?? null,
                aLowerLimbToBGap: (forward ? actorLowers[i] : targetLowers[i]) ?? null,
                bLowerLimbToAGap: (forward ? targetLowers[i] : actorLowers[i]) ?? null,
                aLeftKneeAngle: (forward ? actorLeftKnees[i] : targetLeftKnees[i]) ?? null,
                aRightKneeAngle: (forward ? actorRightKnees[i] : targetRightKnees[i]) ?? null,
                bLeftKneeAngle: (forward ? targetLeftKnees[i] : actorLeftKnees[i]) ?? null,
                bRightKneeAngle: (forward ? targetRightKnees[i] : actorRightKnees[i]) ?? null,
                aMaxAnkleHeight: (forward ? actorAnkles[i] : targetAnkles[i]) ?? null,
                bMaxAnkleHeight: (forward ? targetAnkles[i] : actorAnkles[i]) ?? null,
                aFootToBallDistance: (forward ? actorFootBalls[i] : targetFootBalls[i]) ?? null,
                bFootToBallDistance: (forward ? targetFootBalls[i] : actorFootBalls[i]) ?? null,
                aFootApproachSpeedToBall:
                    (forward ? actorApproaches[i] : targetApproaches[i]) ?? null,
                bFootApproachSpeedToBall:
                    (forward ? targetApproaches[i] : actorApproaches[i]) ?? null,
                participantACompensatedSpeed: (forward ? actorSpeeds[i] : targetSpeeds[i]) ?? null,
                participantBCompensatedSpeed: (forward ? targetSpeeds[i] : actorSpeeds[i]) ?? null,
                ballSpeed: ballSpeeds[i] ?? null,
                ballDirectionChange: ballTurns[i] ?? null
            }
        })
    );
}

// 표본 목록과 행위자 쪽의 결합 시점 생성
function viewOf(
    samples: readonly InteractionObservationV1[],
    actorSide: "A" | "B" = "A"
): AgentView {
    // 첫 표본과 마지막 표본 참조
    const first = samples[0]!;
    const last = samples.at(-1)!;
    // 결합 시점 반환
    return {
        candidateId: first.candidateId,
        continuityId: first.participantA.continuityId,
        segmentId: first.participantA.segmentId,
        actorSide,
        samples,
        startMs: first.frame.timestampMs,
        endMs: last.frame.timestampMs
    };
}

// 사유 하나와 측정값의 미확인 칸 생성
function pending(reason: string, measure: number | null = null): AgentSlot {
    // 미확인 칸 반환
    return {
        state: "UNKNOWN",
        reasons: [reason],
        startMs: null,
        endMs: null,
        frames: [],
        measure,
        direction: null
    };
}

// 공 접촉과 상대 접촉 칸을 지정 상태로 채운 태클 기억 생성
function contactMemory(
    ball: Partial<AgentSlot> | null,
    opp: Partial<AgentSlot> | null
): TackleMemory {
    // 빈 태클 기억 초기화
    let mem = tackleMemory();
    // 지정된 공 접촉 칸 기록
    if (ball !== null) {
        mem = tackleMemoryFile(mem, "ballContact", {
            state: ball.state ?? "CONFIRMED",
            reasons: ball.reasons ?? [],
            startMs: ball.startMs ?? null,
            endMs: ball.endMs ?? null,
            frames: ball.frames ?? [],
            measure: ball.measure ?? null,
            direction: null
        });
    }
    // 지정된 상대 접촉 칸 기록
    if (opp !== null) {
        mem = tackleMemoryFile(mem, "opponentContact", {
            state: opp.state ?? "CONFIRMED",
            reasons: opp.reasons ?? [],
            startMs: opp.startMs ?? null,
            endMs: opp.endMs ?? null,
            frames: opp.frames ?? [],
            measure: opp.measure ?? null,
            direction: null
        });
    }
    // 기록한 태클 기억 반환
    return mem;
}

describe("tackle calibration schema and invariants", () => {
    it("valid shipped calibration-tackle.json", () => {
        // 배포 태클 보정 형식 검사 통과 확인
        expect(tackleCalibrationData(tackleCalibration)).toBe(true);
        expect(tackleCalibration.schemaVersion).toBe("tackle-calibration-v1");
        expect(tackleCalibration.method).toEqual({ id: "brain-agent", version: "1" });
        expect(tackleCalibration.status).toBe("UNCALIBRATED");
        expect(tackleCalibration.reportSha256).toBeNull();
        expect(Object.keys(tackleCalibration.facts).sort()).toEqual([...TACKLE_FACTS].sort());
        expect(Object.keys(TACKLE_SKILLS).sort()).toEqual([
            "tackleAction",
            "tackleBall",
            "tackleChallenge",
            "tackleContact",
            "tackleFoot",
            "tackleLeg",
            "tackleOrder"
        ]);
        // 우선순위 1부터 7까지 엄격 DAG 순서 확인
        const ordered = [...TACKLE_FACTS].sort(
            (x, y) => tackleCalibration.facts[x].priority - tackleCalibration.facts[y].priority
        );
        expect(ordered).toEqual([
            "actionObserved",
            "legExtended",
            "footRaised",
            "challengingForBall",
            "ballContact",
            "opponentContact",
            "ballContactBeforeOpponent"
        ]);
    });

    it.each([
        [
            "action nearBelow >= farAbove",
            (c: TackleCalibration) => ({
                ...c,
                facts: {
                    ...c.facts,
                    actionObserved: {
                        ...c.facts.actionObserved,
                        rule: { ...c.facts.actionObserved.rule, nearBelow: 0.35, farAbove: 0.35 }
                    }
                }
            })
        ],
        [
            "leg refuteBentDeg >= confirmStraightDeg",
            (c: TackleCalibration) => ({
                ...c,
                facts: {
                    ...c.facts,
                    legExtended: {
                        ...c.facts.legExtended,
                        rule: {
                            ...c.facts.legExtended.rule,
                            refuteBentDeg: 155,
                            confirmStraightDeg: 155
                        }
                    }
                }
            })
        ],
        [
            "foot refuteLowRatio >= confirmRaisedRatio",
            (c: TackleCalibration) => ({
                ...c,
                facts: {
                    ...c.facts,
                    footRaised: {
                        ...c.facts.footRaised,
                        rule: {
                            ...c.facts.footRaised.rule,
                            refuteLowRatio: 0.25,
                            confirmRaisedRatio: 0.25
                        }
                    }
                }
            })
        ],
        [
            "challenge ballNearRatio >= ballFarRatio",
            (c: TackleCalibration) => ({
                ...c,
                facts: {
                    ...c.facts,
                    challengingForBall: {
                        ...c.facts.challengingForBall,
                        rule: {
                            ...c.facts.challengingForBall.rule,
                            ballNearRatio: 0.35,
                            ballFarRatio: 0.35
                        }
                    }
                }
            })
        ],
        [
            "challenge refuteApproach >= confirmApproach",
            (c: TackleCalibration) => ({
                ...c,
                facts: {
                    ...c.facts,
                    challengingForBall: {
                        ...c.facts.challengingForBall,
                        rule: {
                            ...c.facts.challengingForBall.rule,
                            refuteApproach: 0.4,
                            confirmApproach: 0.4
                        }
                    }
                }
            })
        ],
        [
            "ball confirmBallDist >= refuteBallDist",
            (c: TackleCalibration) => ({
                ...c,
                facts: {
                    ...c.facts,
                    ballContact: {
                        ...c.facts.ballContact,
                        rule: {
                            ...c.facts.ballContact.rule,
                            confirmBallDist: 0.6,
                            refuteBallDist: 0.6
                        }
                    }
                }
            })
        ],
        [
            "contact confirmLegDist >= refuteLegDist",
            (c: TackleCalibration) => ({
                ...c,
                facts: {
                    ...c.facts,
                    opponentContact: {
                        ...c.facts.opponentContact,
                        rule: {
                            ...c.facts.opponentContact.rule,
                            confirmLegDist: 0.55,
                            refuteLegDist: 0.55
                        }
                    }
                }
            })
        ],
        [
            "priority dependency violation",
            (c: TackleCalibration) => ({
                ...c,
                facts: {
                    ...c.facts,
                    ballContact: { ...c.facts.ballContact, priority: 7 },
                    ballContactBeforeOpponent: {
                        ...c.facts.ballContactBeforeOpponent,
                        priority: 5
                    }
                }
            })
        ]
    ])("rejects calibration invariant violation %s", (_name, mutate) => {
        // 문턱 또는 우선순위 위반 보정 생성
        const broken = mutate(PRESET);
        // 형식 검사 거절과 적재 예외 확인
        expect(tackleCalibrationData(broken)).toBe(false);
        expect(() => tackleCalibrationFile(broken)).toThrow("TACKLE_CALIBRATION_INVALID");
    });
});

describe("tackle helpers and keys", () => {
    it("maps actorSide A and B measurement keys symmetrically", () => {
        // A와 B 행위자 측정 키 대칭 확인
        const a = tackleSide("A");
        const b = tackleSide("B");
        expect(a.actorHeight).toBe("aBoxHeight");
        expect(a.targetHeight).toBe("bBoxHeight");
        expect(a.lowerGap).toBe("aLowerLimbToBGap");
        expect(a.targetCompSpeed).toBe("participantBCompensatedSpeed");
        expect(b.actorHeight).toBe("bBoxHeight");
        expect(b.targetHeight).toBe("aBoxHeight");
        expect(b.lowerGap).toBe("bLowerLimbToAGap");
        expect(b.targetCompSpeed).toBe("participantACompensatedSpeed");
        expect(a.ballSpeed).toBe("ballSpeed");
        expect(b.ballTurn).toBe("ballDirectionChange");
    });

    it("computes frameGap median and pairRatio normalized by max box height", () => {
        // 프레임 간격 중앙값과 상자 최대 높이 정규화 확인
        const samples = tackleTrajectory({ direction: "A_TO_B" });
        expect(frameGap(samples)).toBe(50);
        expect(frameGap(samples.slice(0, 1))).toBeNull();
        const s = v3Sample({
            timestampMs: 1000,
            extra: { aLowerLimbToBGap: 50, aBoxHeight: 200, bBoxHeight: 250 }
        });
        expect(pairRatio(s, "aLowerLimbToBGap", "aBoxHeight", "bBoxHeight")).toBe(0.2);
    });
});

describe("tackleAction skill", () => {
    // 태클 동작 문턱 참조
    const rule = PRESET.facts.actionObserved.rule;

    it("abstains with FRAME_RATE_INSUFFICIENT when median frame gap exceeds maxFrameGapMs", () => {
        // 5fps 간격 200ms 저프레임 표본 시점 생성
        const lowFps = viewOf(
            tackleTrajectory({
                direction: "A_TO_B",
                times: [1000, 1200, 1400, 1600, 1800],
                boxGap: [400, 100, 50, 50, 400],
                actorTilt: [10, 50, 55, 50, 10]
            })
        );
        expect(tackleAction(lowFps, rule, tackleMemory())).toEqual(
            pending("FRAME_RATE_INSUFFICIENT", 200)
        );
        // 단일 프레임 시점의 프레임률 부족 확인
        const single = viewOf(tackleTrajectory({ direction: "A_TO_B" }).slice(0, 1));
        expect(tackleAction(single, rule, tackleMemory())).toEqual(
            pending("FRAME_RATE_INSUFFICIENT")
        );
    });

    it("confirms sliding tackle with proximity streak and sliding torso tilt", () => {
        // 슬라이딩 태클 시점 생성
        const view = viewOf(tackleTrajectory({ direction: "A_TO_B" }));
        expect(tackleAction(view, rule, tackleMemory())).toEqual({
            state: "CONFIRMED",
            reasons: [],
            startMs: 1100,
            endMs: 1350,
            frames: [1100, 1150, 1200, 1250, 1300, 1350],
            measure: 0.03,
            direction: null
        });
    });

    it("confirms standing tackle via lower-limb approach even with upright torso", () => {
        // 직립 상체와 하체 간격 접근 감소의 스탠딩 태클 시점 생성
        const standing = viewOf(
            tackleTrajectory({
                direction: "A_TO_B",
                actorTilt: filled(8),
                boxGap: [400, 260, 140, 100, 80, 70, 90, 160, 280, 380, 420],
                actorLowerGap: [350, 240, 140, 80, 50, 40, 60, 150, 260, 350, 400]
            })
        );
        expect(tackleAction(standing, rule, tackleMemory()).state).toBe("CONFIRMED");
    });

    it("does not confirm close upright passage without sliding tilt or lower-limb approach", () => {
        // 상체가 곧고 하체 접근이 없는 단순 근접 통과 시점 생성
        const passage = viewOf(
            tackleTrajectory({
                direction: "A_TO_B",
                actorTilt: filled(8),
                boxGap: [400, 120, 100, 100, 100, 100, 120, 240, 350, 400, 400],
                actorLowerGap: filled(240)
            })
        );
        expect(tackleAction(passage, rule, tackleMemory())).toEqual(
            pending("BETWEEN_THRESHOLDS", 0.1)
        );
    });

    it("refutes when all boxGap ratios exceed farAbove with sufficient coverage", () => {
        // 전체 원거리 상자 간격 시점 생성
        const far = viewOf(
            tackleTrajectory({
                direction: "A_TO_B",
                boxGap: filled(450),
                actorLowerGap: filled(500)
            })
        );
        expect(tackleAction(far, rule, tackleMemory())).toEqual({
            state: "REFUTED",
            reasons: [],
            startMs: 1000,
            endMs: 1500,
            frames: TIMES,
            measure: 0.45,
            direction: null
        });
    });

    it("returns MEASUREMENT_COVERAGE_LOW when gap measurements are sparse", () => {
        // 상자와 하체 간격 모두 희소한 시점 생성
        const sparse = viewOf(
            tackleTrajectory({
                direction: "A_TO_B",
                boxGap: TIMES.map((t) => (t <= 1150 ? 60 : null)),
                actorLowerGap: filled(null)
            })
        );
        expect(tackleAction(sparse, rule, tackleMemory())).toEqual(
            pending("MEASUREMENT_COVERAGE_LOW")
        );
    });
});

describe("tackleLeg skill", () => {
    // 다리 신전 문턱 참조
    const rule = PRESET.facts.legExtended.rule;

    it("confirms when max actor knee angle reaches confirmStraightDeg", () => {
        // 뻗은 무릎 각도 시점 확인
        const view = viewOf(tackleTrajectory({ direction: "A_TO_B" }));
        expect(tackleLeg(view, rule, tackleMemory())).toEqual({
            state: "CONFIRMED",
            reasons: [],
            startMs: 1100,
            endMs: 1300,
            frames: [1100, 1150, 1200, 1250, 1300],
            measure: 172,
            direction: null
        });
        // 한쪽 무릎이 가려져도 다른 무릎 뻗음으로 확인
        const oneKnee = viewOf(
            tackleTrajectory({ direction: "A_TO_B", actorRightKnee: filled(null) })
        );
        expect(tackleLeg(oneKnee, rule, tackleMemory()).state).toBe("CONFIRMED");
    });

    it("refutes when both knees are measured and max angle is at or below refuteBentDeg", () => {
        // 양쪽 무릎 모두 굽힘 시점 생성
        const bent = viewOf(
            tackleTrajectory({
                direction: "A_TO_B",
                actorLeftKnee: filled(110),
                actorRightKnee: filled(118)
            })
        );
        expect(tackleLeg(bent, rule, tackleMemory())).toEqual({
            state: "REFUTED",
            reasons: [],
            startMs: 1000,
            endMs: 1500,
            frames: TIMES,
            measure: 118,
            direction: null
        });
    });

    it("returns UNKNOWN for between-thresholds or missing knee coverage", () => {
        // 중간 무릎 각도의 문턱 사이 확인
        const mid = viewOf(
            tackleTrajectory({
                direction: "A_TO_B",
                actorLeftKnee: filled(140),
                actorRightKnee: filled(115)
            })
        );
        expect(tackleLeg(mid, rule, tackleMemory())).toEqual(pending("BETWEEN_THRESHOLDS", 140));
        // 한쪽 무릎만 굽힘 관측되고 반대쪽 가려짐의 반박 유보 확인
        const occluded = viewOf(
            tackleTrajectory({
                direction: "A_TO_B",
                actorLeftKnee: filled(105),
                actorRightKnee: filled(null)
            })
        );
        expect(tackleLeg(occluded, rule, tackleMemory())).toEqual(
            pending("MEASUREMENT_COVERAGE_LOW")
        );
    });
});

describe("tackleFoot skill", () => {
    // 발 들림 문턱 참조
    const rule = PRESET.facts.footRaised.rule;

    it("confirms when max actorAnkleHeight / actorHeight reaches confirmRaisedRatio", () => {
        // 발목 상승 비율 확인 문턱 이상 시점 확인
        const view = viewOf(tackleTrajectory({ direction: "A_TO_B" }));
        expect(tackleFoot(view, rule, tackleMemory())).toEqual({
            state: "CONFIRMED",
            reasons: [],
            startMs: 1150,
            endMs: 1250,
            frames: [1150, 1200, 1250],
            measure: 0.325,
            direction: null
        });
    });

    it("refutes when max ratio is at or below refuteLowRatio", () => {
        // 낮은 발목 비율 반박 문턱 이하 시점 확인
        const low = viewOf(
            tackleTrajectory({ direction: "A_TO_B", actorAnkleHeight: filled(12) })
        );
        expect(tackleFoot(low, rule, tackleMemory())).toEqual({
            state: "REFUTED",
            reasons: [],
            startMs: 1000,
            endMs: 1500,
            frames: TIMES,
            measure: 0.06,
            direction: null
        });
    });

    it("returns UNKNOWN for middle ankle ratio or missing actorHeight", () => {
        // 중간 발목 비율의 문턱 사이 확인
        const mid = viewOf(
            tackleTrajectory({ direction: "A_TO_B", actorAnkleHeight: filled(30) })
        );
        expect(tackleFoot(mid, rule, tackleMemory())).toEqual(pending("BETWEEN_THRESHOLDS", 0.15));
        // 행위자 상자 높이 누락의 측정 부족 확인
        const noHeight = viewOf(
            tackleTrajectory({ direction: "A_TO_B", actorHeight: filled(null) })
        );
        expect(tackleFoot(noHeight, rule, tackleMemory())).toEqual(
            pending("MEASUREMENT_COVERAGE_LOW")
        );
    });
});

describe("tackleChallenge skill", () => {
    // 공 경합 문턱 참조
    const rule = PRESET.facts.challengingForBall.rule;

    it("confirms when ball is within ballNearRatio and approach speed meets confirmApproach", () => {
        // 1100ms와 1150ms 공 근접과 접근 속도 동시 충족 확인
        const view = viewOf(tackleTrajectory({ direction: "A_TO_B" }));
        expect(tackleChallenge(view, rule, tackleMemory())).toEqual({
            state: "CONFIRMED",
            reasons: [],
            startMs: 1100,
            endMs: 1150,
            frames: [1100, 1150],
            measure: 0.9,
            direction: null
        });
    });

    it("refutes when ball stays at or above ballFarRatio or approach stays at or below refuteApproach", () => {
        // 공이 원거리 유지 시점 반박 확인
        const farBall = viewOf(
            tackleTrajectory({
                direction: "A_TO_B",
                actorFootBall: filled(420),
                actorBallApproach: filled(120)
            })
        );
        expect(tackleChallenge(farBall, rule, tackleMemory())).toEqual({
            state: "REFUTED",
            reasons: [],
            startMs: 1000,
            endMs: 1500,
            frames: TIMES,
            measure: 0.42,
            direction: null
        });
        // 공에서 멀어지는 음수 접근 속도 반박 확인
        const away = viewOf(
            tackleTrajectory({
                direction: "A_TO_B",
                actorFootBall: filled(100),
                actorBallApproach: filled(-40)
            })
        );
        expect(tackleChallenge(away, rule, tackleMemory())).toEqual({
            state: "REFUTED",
            reasons: [],
            startMs: 1000,
            endMs: 1500,
            frames: TIMES,
            measure: -0.2,
            direction: null
        });
    });

    it("returns BETWEEN_THRESHOLDS or CAMERA_MOTION_UNCOMPENSATED when incomplete", () => {
        // 공은 가까우나 접근 속도가 문턱 사이인 시점 확인
        const mid = viewOf(
            tackleTrajectory({
                direction: "A_TO_B",
                actorFootBall: filled(100),
                actorBallApproach: filled(40)
            })
        );
        expect(tackleChallenge(mid, rule, tackleMemory())).toEqual(
            pending("BETWEEN_THRESHOLDS", 0.1)
        );
        // 공 접근 속도 카메라 미보정 사유 구분 확인
        const uncomp = viewOf(
            tackleTrajectory({
                direction: "A_TO_B",
                actorFootBall: filled(100),
                actorBallApproach: filled(null),
                reasons: { aFootApproachSpeedToBall: [CAMERA] }
            })
        );
        expect(tackleChallenge(uncomp, rule, tackleMemory())).toEqual(pending(CAMERA));
    });
});

describe("tackleBall skill anti-illusion guard", () => {
    // 공 접촉 문턱 참조
    const rule = PRESET.facts.ballContact.rule;

    it("returns UNKNOWN BALL_DEFLECTION_UNOBSERVED on 2D ball overlap without kinematics change", () => {
        // 발과 공이 2D로 겹치나 공 방향과 속력이 일정한 착시 시점 생성
        const illusion = viewOf(
            tackleTrajectory({
                direction: "A_TO_B",
                actorFootBall: [200, 120, 40, 20, 40, 120, 200, 260, 320, 380, 420],
                ballSpeed: filled(400),
                ballTurn: filled(3)
            })
        );
        expect(tackleBall(illusion, rule, tackleMemory())).toEqual(
            pending("BALL_DEFLECTION_UNOBSERVED", 0.1)
        );
        // 발과 공 근접 상태에서 공 운동 측정이 모두 누락된 경우도 굴절 미관측 보류 확인
        const blind = viewOf(
            tackleTrajectory({
                direction: "A_TO_B",
                actorFootBall: [200, 120, 30, 80, 160, 240, 320, 380, 420, 460, 500],
                ballSpeed: filled(null),
                ballTurn: filled(null)
            })
        );
        expect(tackleBall(blind, rule, tackleMemory())).toEqual(
            pending("BALL_DEFLECTION_UNOBSERVED", 0.15)
        );
    });

    it("confirms at earliest close frame with same-frame or next-frame deflection or speed jump", () => {
        // 같은 프레임 1150ms에서 공 방향 꺾임과 속력 급변 동시 관측 확인
        const sameFrame = viewOf(tackleTrajectory({ direction: "A_TO_B" }));
        expect(tackleBall(sameFrame, rule, tackleMemory())).toEqual({
            state: "CONFIRMED",
            reasons: [],
            startMs: 1150,
            endMs: 1150,
            frames: [1150],
            measure: 0.15,
            direction: null
        });
        // 1150ms 근접 후 다음 프레임 1200ms 방향 꺾임 확인으로 1150ms 최초 시각 기록
        const nextDeflect = viewOf(
            tackleTrajectory({
                direction: "A_TO_B",
                ballSpeed: filled(400),
                ballTurn: [2, 2, 2, 4, 35, 2, 2, 2, 2, 2, 2]
            })
        );
        expect(tackleBall(nextDeflect, rule, tackleMemory())).toEqual({
            state: "CONFIRMED",
            reasons: [],
            startMs: 1150,
            endMs: 1150,
            frames: [1150],
            measure: 0.15,
            direction: null
        });
        // 방향 꺾임 미관측이나 1150ms 직전 대비 속력 급감으로 확인
        const speedOnly = viewOf(
            tackleTrajectory({
                direction: "A_TO_B",
                ballTurn: filled(null),
                ballSpeed: [400, 400, 400, 200, 200, 200, 200, 200, 200, 200, 200]
            })
        );
        expect(tackleBall(speedOnly, rule, tackleMemory())).toEqual({
            state: "CONFIRMED",
            reasons: [],
            startMs: 1150,
            endMs: 1150,
            frames: [1150],
            measure: 0.15,
            direction: null
        });
        // 1150ms 근접 후 다음 프레임 1200ms 속력 급증으로 1150ms 최초 시각 기록 확인
        const nextSpeed = viewOf(
            tackleTrajectory({
                direction: "A_TO_B",
                ballTurn: filled(2),
                ballSpeed: [400, 400, 400, 400, 620, 600, 580, 560, 540, 520, 500]
            })
        );
        expect(tackleBall(nextSpeed, rule, tackleMemory())).toEqual({
            state: "CONFIRMED",
            reasons: [],
            startMs: 1150,
            endMs: 1150,
            frames: [1150],
            measure: 0.15,
            direction: null
        });
        // 직전 공 속력 0에서의 0 나누기 방지와 굴절 미관측 보류 확인
        const zeroPrev = viewOf(
            tackleTrajectory({
                direction: "A_TO_B",
                ballTurn: filled(null),
                ballSpeed: [0, 0, 0, 10, 10, 10, 10, 10, 10, 10, 10]
            })
        );
        expect(tackleBall(zeroPrev, rule, tackleMemory())).toEqual(
            pending("BALL_DEFLECTION_UNOBSERVED", 0.15)
        );
    });

    it("refutes only when all measured frames stay at or above refuteBallDist with coverage", () => {
        // 모든 측정 프레임 원거리 반박 문턱 이상 반박 확인
        const far = viewOf(
            tackleTrajectory({
                direction: "A_TO_B",
                actorFootBall: filled(160),
                ballSpeed: filled(400),
                ballTurn: filled(2)
            })
        );
        expect(tackleBall(far, rule, tackleMemory())).toEqual({
            state: "REFUTED",
            reasons: [],
            startMs: 1000,
            endMs: 1500,
            frames: TIMES,
            measure: 0.8,
            direction: null
        });
        // 중간 거리 문턱 사이 확인
        const mid = viewOf(
            tackleTrajectory({
                direction: "A_TO_B",
                actorFootBall: filled(80),
                ballSpeed: filled(400),
                ballTurn: filled(2)
            })
        );
        expect(tackleBall(mid, rule, tackleMemory())).toEqual(pending("BETWEEN_THRESHOLDS", 0.4));
    });
});

describe("tackleContact skill", () => {
    // 상대 접촉 문턱 참조
    const rule = PRESET.facts.opponentContact.rule;

    it("confirms at earliest close lower-limb frame with target speed drop or torso fall", () => {
        // 1250ms 하체 근접 후 속도 급감과 기울기 증가 확인
        const view = viewOf(tackleTrajectory({ direction: "A_TO_B" }));
        expect(tackleContact(view, rule, tackleMemory())).toEqual({
            state: "CONFIRMED",
            reasons: [],
            startMs: 1250,
            endMs: 1250,
            frames: [1250],
            measure: 0.15,
            direction: null
        });
        // 속도 변화 없이 몸통 기울기 30도 증가만으로 확인
        const fallOnly = viewOf(
            tackleTrajectory({
                direction: "A_TO_B",
                targetCompSpeed: filled(500),
                targetTilt: [5, 5, 5, 5, 5, 8, 22, 38, 42, 35, 28]
            })
        );
        expect(tackleContact(fallOnly, rule, tackleMemory())).toEqual({
            state: "CONFIRMED",
            reasons: [],
            startMs: 1250,
            endMs: 1250,
            frames: [1250],
            measure: 0.15,
            direction: null
        });
        // 기울기 변화 없이 대상 보정 속도 50퍼센트 감소만으로 확인
        const dropOnly = viewOf(
            tackleTrajectory({
                direction: "A_TO_B",
                targetTilt: filled(6),
                targetCompSpeed: [600, 600, 600, 600, 600, 560, 280, 260, 260, 280, 300]
            })
        );
        expect(tackleContact(dropOnly, rule, tackleMemory())).toEqual({
            state: "CONFIRMED",
            reasons: [],
            startMs: 1250,
            endMs: 1250,
            frames: [1250],
            measure: 0.15,
            direction: null
        });
    });

    it("abstains on close lower limbs without reaction and refutes when all gaps >= refuteLegDist", () => {
        // 하체는 가까우나 대상 속도와 기울기 반응 없는 2D 겹침 보류 확인
        const noReaction = viewOf(
            tackleTrajectory({
                direction: "A_TO_B",
                targetCompSpeed: filled(600),
                targetTilt: filled(6)
            })
        );
        expect(tackleContact(noReaction, rule, tackleMemory())).toEqual(
            pending("BETWEEN_THRESHOLDS", 0.15)
        );
        // 하체 근접 상태에서 속도 카메라 미보정과 기울기 누락 시 카메라 미보정 반환 확인
        const noCam = viewOf(
            tackleTrajectory({
                direction: "A_TO_B",
                targetCompSpeed: filled(null),
                targetTilt: filled(null),
                reasons: { participantBCompensatedSpeed: [CAMERA] }
            })
        );
        expect(tackleContact(noCam, rule, tackleMemory())).toEqual(pending(CAMERA));
        // 모든 측정 프레임 원거리 반박 문턱 이상 반박 확인
        const far = viewOf(
            tackleTrajectory({ direction: "A_TO_B", actorLowerGap: filled(140) })
        );
        expect(tackleContact(far, rule, tackleMemory())).toEqual({
            state: "REFUTED",
            reasons: [],
            startMs: 1000,
            endMs: 1500,
            frames: TIMES,
            measure: 0.7,
            direction: null
        });
        // 접촉 후 300ms 창 바깥에서만 대상 기울기가 증가한 경우 미확인 유지 확인
        const lateReaction = viewOf(
            tackleTrajectory({
                direction: "A_TO_B",
                times: [1000, 1050, 1100, 1150, 1200, 1250, 1300, 1350, 1400, 1500, 1600],
                actorLowerGap: [300, 250, 30, 120, 200, 250, 260, 260, 260, 260, 260],
                targetCompSpeed: filled(600),
                targetTilt: [5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 45]
            })
        );
        expect(tackleContact(lateReaction, rule, tackleMemory())).toEqual(
            pending("BETWEEN_THRESHOLDS", 0.15)
        );
    });
});

describe("tackleOrder skill", () => {
    // 접촉 선후 문턱 참조
    const rule = PRESET.facts.ballContactBeforeOpponent.rule;
    // 공용 결합 시점 참조
    const view = viewOf(tackleTrajectory({ direction: "A_TO_B" }));

    it("confirms when ballMs + orderMarginMs < oppMs", () => {
        // 공 접촉 1150ms와 상대 접촉 1250ms의 100ms 선행 확인
        const mem = contactMemory(
            { state: "CONFIRMED", startMs: 1150, endMs: 1150 },
            { state: "CONFIRMED", startMs: 1250, endMs: 1250 }
        );
        expect(tackleOrder(view, rule, mem)).toEqual({
            state: "CONFIRMED",
            reasons: [],
            startMs: 1150,
            endMs: 1250,
            frames: [1150, 1250],
            measure: 100,
            direction: null
        });
    });

    it("refutes when oppMs + orderMarginMs < ballMs", () => {
        // 상대 접촉 1150ms와 공 접촉 1250ms의 상대 선접촉 반박 확인
        const mem = contactMemory(
            { state: "CONFIRMED", startMs: 1250, endMs: 1250 },
            { state: "CONFIRMED", startMs: 1150, endMs: 1150 }
        );
        expect(tackleOrder(view, rule, mem)).toEqual({
            state: "REFUTED",
            reasons: [],
            startMs: 1150,
            endMs: 1250,
            frames: [1150, 1250],
            measure: -100,
            direction: null
        });
    });

    it("abstains with CONTACT_ORDER_TOO_CLOSE when |ballMs - oppMs| <= orderMarginMs", () => {
        // 정확히 경계값 67ms 차이의 보류 확인
        const edgeBallFirst = contactMemory(
            { state: "CONFIRMED", startMs: 1150, endMs: 1150 },
            { state: "CONFIRMED", startMs: 1217, endMs: 1217 }
        );
        expect(tackleOrder(view, rule, edgeBallFirst)).toEqual(
            pending("CONTACT_ORDER_TOO_CLOSE", 67)
        );
        // 정확히 반대 경계값 -67ms 차이의 보류 확인
        const edgeOppFirst = contactMemory(
            { state: "CONFIRMED", startMs: 1217, endMs: 1217 },
            { state: "CONFIRMED", startMs: 1150, endMs: 1150 }
        );
        expect(tackleOrder(view, rule, edgeOppFirst)).toEqual(
            pending("CONTACT_ORDER_TOO_CLOSE", -67)
        );
        // 동시 시각 0ms 차이의 보류 확인
        const simultaneous = contactMemory(
            { state: "CONFIRMED", startMs: 1200, endMs: 1200 },
            { state: "CONFIRMED", startMs: 1200, endMs: 1200 }
        );
        expect(tackleOrder(view, rule, simultaneous)).toEqual(
            pending("CONTACT_ORDER_TOO_CLOSE", 0)
        );
    });

    it("propagates prerequisite refused and unknown states", () => {
        // 한쪽 반박의 선행 반박 확인
        const ballRefuted = contactMemory(
            { state: "REFUTED", startMs: 1000, endMs: 1500 },
            { state: "CONFIRMED", startMs: 1250, endMs: 1250 }
        );
        expect(tackleOrder(view, rule, ballRefuted)).toEqual(pending("PREREQUISITE_REFUTED"));
        // 한쪽 미확인의 선행 미확인 확인
        const oppUnknown = contactMemory(
            { state: "CONFIRMED", startMs: 1150, endMs: 1150 },
            { state: "UNKNOWN" }
        );
        expect(tackleOrder(view, rule, oppUnknown)).toEqual(pending("PREREQUISITE_UNKNOWN"));
    });
});

describe("tackleSession controller", () => {
    it("confirms all seven tackle facts in priority order with A and B symmetry", () => {
        // 정방향과 역방향 뚜렷한 태클 시점 생성
        const samplesA = tackleTrajectory({ direction: "A_TO_B" });
        const samplesB = tackleTrajectory({ direction: "B_TO_A" });
        const runA = tackleSession({ view: viewOf(samplesA, "A"), reasons: [] }, PRESET);
        const runB = tackleSession({ view: viewOf(samplesB, "B"), reasons: [] }, PRESET);
        // 일곱 사실 모두 확인과 우선순위 1부터 7까지 순서 확인
        expect(TACKLE_FACTS.map((k) => runA.memory[k]?.state)).toEqual([
            "CONFIRMED",
            "CONFIRMED",
            "CONFIRMED",
            "CONFIRMED",
            "CONFIRMED",
            "CONFIRMED",
            "CONFIRMED"
        ]);
        expect(runA.trace.map((s) => [s.step, s.factKey, s.skill])).toEqual([
            [1, "actionObserved", "tackleAction"],
            [2, "legExtended", "tackleLeg"],
            [3, "footRaised", "tackleFoot"],
            [4, "challengingForBall", "tackleChallenge"],
            [5, "ballContact", "tackleBall"],
            [6, "opponentContact", "tackleContact"],
            [7, "ballContactBeforeOpponent", "tackleOrder"]
        ]);
        expect(runA.trace.every((s) => s.reasons.length === 0)).toBe(true);
        // A와 B 행위자 대칭 결과 일치 확인
        expect(runB).toEqual(runA);
    });

    it("enforces prerequisite cascades when actionObserved or ballContact fails", () => {
        // 동작 반박 시점의 후속 사실 연쇄 전파 확인
        const noAction = tackleSession(
            {
                view: viewOf(
                    tackleTrajectory({
                        direction: "A_TO_B",
                        boxGap: filled(450),
                        actorLowerGap: filled(450)
                    }),
                    "A"
                ),
                reasons: []
            },
            PRESET
        );
        expect(noAction.memory.actionObserved?.state).toBe("REFUTED");
        expect(noAction.memory.legExtended?.reasons).toEqual(["PREREQUISITE_REFUTED"]);
        expect(noAction.memory.footRaised?.reasons).toEqual(["PREREQUISITE_REFUTED"]);
        expect(noAction.memory.challengingForBall?.reasons).toEqual(["PREREQUISITE_REFUTED"]);
        expect(noAction.memory.ballContact?.reasons).toEqual(["PREREQUISITE_REFUTED"]);
        expect(noAction.memory.opponentContact?.reasons).toEqual(["PREREQUISITE_REFUTED"]);
        expect(noAction.memory.ballContactBeforeOpponent?.reasons).toEqual([
            "PREREQUISITE_UNKNOWN"
        ]);
        // 공 접촉 2D 착시 보류 시 접촉 선후의 선행 미확인 전파 확인
        const illusion = tackleSession(
            {
                view: viewOf(
                    tackleTrajectory({
                        direction: "A_TO_B",
                        ballSpeed: filled(400),
                        ballTurn: filled(2)
                    }),
                    "A"
                ),
                reasons: []
            },
            PRESET
        );
        expect(illusion.memory.ballContact?.reasons).toEqual(["BALL_DEFLECTION_UNOBSERVED"]);
        expect(illusion.memory.opponentContact?.state).toBe("CONFIRMED");
        expect(illusion.memory.ballContactBeforeOpponent?.reasons).toEqual([
            "PREREQUISITE_UNKNOWN"
        ]);
    });

    it("propagates CAMERA_MOTION_UNCOMPENSATED without duplicates when camera compensation missing", () => {
        // 대상 보정 속도와 공 접근 속도 카메라 미보정 시점 생성
        const missingCam = tackleTrajectory({
            direction: "A_TO_B",
            targetCompSpeed: filled(null),
            actorBallApproach: filled(null),
            reasons: {
                participantBCompensatedSpeed: [CAMERA],
                aFootApproachSpeedToBall: [CAMERA]
            }
        });
        const run = tackleSession({ view: viewOf(missingCam, "A"), reasons: [] }, PRESET);
        expect(run.memory.actionObserved?.state).toBe("CONFIRMED");
        expect(run.trace[0]!.reasons).toEqual([CAMERA]);
        expect(run.memory.challengingForBall?.reasons).toEqual([CAMERA]);
        // 결합 실패 시점의 결합 사유와 미보정 사유 전파 확인
        const unbound = tackleSession({ view: null, reasons: ["BOUND_VIEW_MISSING"] }, PRESET);
        expect(
            TACKLE_FACTS.every(
                (fact: TackleFact) =>
                    unbound.memory[fact]?.state === "UNKNOWN" &&
                    unbound.memory[fact]?.reasons.join(",") === `BOUND_VIEW_MISSING,${CAMERA}`
            )
        ).toBe(true);
    });
});

describe("tackleEpisodes and annotatedTackleObservations", () => {
    it("detects unique A_TO_B tackle episode and annotates valid HYPOTHESIS observations", () => {
        // 첫째 참여자 행위자 태클 표본 생성
        const samples = tackleTrajectory({ direction: "A_TO_B" });
        const episodes = tackleEpisodes(samples, PRESET);
        expect(episodes).toHaveLength(1);
        expect(episodes[0]).toMatchObject({
            candidateId: samples[0]!.candidateId,
            segmentId: samples[0]!.participantA.segmentId,
            continuityId: samples[0]!.participantA.continuityId,
            actorTrackId: samples[0]!.participantA.trackId,
            targetTrackId: samples[0]!.participantB.trackId,
            direction: "A_TO_B",
            startMs: 1000,
            endMs: 1500,
            observationIds: samples.map((s) => s.observationId)
        });
        // 가설 보강과 원본 미변형과 계약 통과 확인
        const annotated = annotatedTackleObservations(samples, PRESET);
        expect(samples.every((s) => s.actionType.state === "UNKNOWN")).toBe(true);
        expect(annotated).toHaveLength(samples.length);
        for (const obs of annotated) {
            expect(obs.actionType).toEqual({
                state: "HYPOTHESIS",
                value: "TACKLE_MOTION",
                reasons: ["TACKLE_EPISODE_DETECTED"],
                method: PRESET.method,
                observationIds: [obs.observationId]
            });
            expect(obs.direction).toEqual({
                state: "HYPOTHESIS",
                value: "A_TO_B",
                reasons: ["TACKLE_DIRECTION_DETECTED"],
                method: PRESET.method,
                observationIds: [obs.observationId]
            });
            expect(obs.contact.state).toBe("UNKNOWN");
            expect(obs.movementImpeded.state).toBe("UNKNOWN");
            expect(interactionData(obs)).toBe(true);
        }
    });

    it("detects unique B_TO_A tackle episode and annotates B_TO_A direction", () => {
        // 둘째 참여자 행위자 태클 표본 생성
        const samples = tackleTrajectory({ direction: "B_TO_A" });
        const episodes = tackleEpisodes(samples, PRESET);
        expect(episodes).toHaveLength(1);
        expect(episodes[0]).toMatchObject({
            actorTrackId: samples[0]!.participantB.trackId,
            targetTrackId: samples[0]!.participantA.trackId,
            direction: "B_TO_A",
            startMs: 1000,
            endMs: 1500
        });
        const annotated = annotatedTackleObservations(samples, PRESET);
        expect(
            annotated.every(
                (obs) =>
                    obs.actionType.state === "HYPOTHESIS" &&
                    obs.actionType.value === "TACKLE_MOTION" &&
                    obs.direction.state === "HYPOTHESIS" &&
                    obs.direction.value === "B_TO_A" &&
                    interactionData(obs)
            )
        ).toBe(true);
    });

    it("rejects mutual 50-50 simultaneous tackle as ambiguous", () => {
        // 양쪽 모두 슬라이딩하며 다리를 뻗어 경합하는 대칭 태클 생성
        const mutual = tackleTrajectory({
            direction: "A_TO_B",
            actorLowerGap: CLEAR_ACTOR_LOWER,
            targetLowerGap: CLEAR_ACTOR_LOWER,
            actorTilt: CLEAR_ACTOR_TILT,
            targetTilt: CLEAR_ACTOR_TILT,
            actorLeftKnee: CLEAR_ACTOR_KNEE,
            targetLeftKnee: CLEAR_ACTOR_KNEE
        });
        expect(tackleEpisodes(mutual, PRESET)).toEqual([]);
        expect(
            annotatedTackleObservations(mutual, PRESET).every(
                (obs) => obs.actionType.state === "UNKNOWN" && obs.direction.state === "UNKNOWN"
            )
        ).toBe(true);
    });

    it("splits temporal gaps rejects duplicate frames preserves hypotheses and binds with agentView", () => {
        // 시간 간격 초과로 분리된 태클 구간과 원거리 구간 생성
        const tackle = tackleTrajectory({ direction: "A_TO_B" });
        const apart = tackleTrajectory({
            direction: "A_TO_B",
            times: [5000, 5050, 5100, 5150, 5200],
            boxGap: [450, 450, 450, 450, 450],
            actorLowerGap: [450, 450, 450, 450, 450]
        });
        // 역순 입력에서도 태클 구간 하나만 감지 확인
        const episodes = tackleEpisodes([...apart, ...tackle.slice().reverse()], PRESET);
        expect(episodes).toHaveLength(1);
        expect(episodes[0]).toMatchObject({ startMs: 1000, endMs: 1500, direction: "A_TO_B" });
        // 중복 시각 표본 포함 구간 거절 확인
        expect(tackleEpisodes([...tackle, tackle[0]!], PRESET)).toEqual([]);
        // 기존 가설을 가진 표본 보존과 나머지 보강 확인
        const preset = structuredClone(tackle[0]!);
        preset.actionType = {
            state: "HYPOTHESIS",
            value: "HOLDING_MOTION",
            reasons: ["UPSTREAM_HYPOTHESIS"],
            method: { id: "upstream", version: "1" },
            observationIds: [preset.observationId]
        };
        const preserved = annotatedTackleObservations([preset, ...tackle.slice(1)], PRESET);
        expect(preserved[0]!.actionType).toEqual(preset.actionType);
        expect(preserved[0]!.direction.state).toBe("UNKNOWN");
        expect(preserved[1]!.actionType).toMatchObject({
            state: "HYPOTHESIS",
            value: "TACKLE_MOTION"
        });
        // 기본 판례 시점 결합과 세션 연계 동작 확인
        const bound = agentView(tackle, agentCase({ startMs: 1000, endMs: 1500 }));
        expect(bound.view).not.toBeNull();
        const run = tackleSession(bound, tackleCalibration);
        expect(run.memory.actionObserved?.state).toBe("CONFIRMED");
        expect(run.memory.ballContactBeforeOpponent?.state).toBe("CONFIRMED");
        // 같은 사실 칸 중복 기록 거절 확인
        expect(() => tackleMemoryFile(run.memory, "actionObserved", pending("DUP"))).toThrow(
            "AGENT_MEMORY_CONFLICT"
        );
        // 다리 굽힘과 공 미접촉 상태에서도 동작과 상대 접촉만으로 유일 태클 후보 감지 확인
        const contactOnly = tackleTrajectory({
            direction: "A_TO_B",
            actorLeftKnee: filled(110),
            actorRightKnee: filled(110),
            actorFootBall: filled(400),
            ballTurn: filled(2),
            ballSpeed: filled(400)
        });
        expect(tackleEpisodes(contactOnly, PRESET)).toHaveLength(1);
        // 다리 굽힘과 상대 미접촉 상태에서도 동작과 공 접촉만으로 유일 태클 후보 감지 확인
        const ballOnly = tackleTrajectory({
            direction: "A_TO_B",
            actorLeftKnee: filled(110),
            actorRightKnee: filled(110),
            targetCompSpeed: filled(600),
            targetTilt: filled(6)
        });
        expect(tackleEpisodes(ballOnly, PRESET)).toHaveLength(1);
        // 공 경합과 슬라이딩 없는 직립 저속 보행의 편 무릎 태클 오탐 차단 확인
        const uprightWalk = tackleTrajectory({
            direction: "A_TO_B",
            actorTilt: filled(8),
            actorAnkleHeight: filled(5),
            actorFootBall: filled(400),
            actorBallApproach: filled(0),
            ballTurn: filled(0),
            ballSpeed: filled(0),
            targetCompSpeed: filled(40),
            targetTilt: filled(6)
        });
        expect(tackleEpisodes(uprightWalk, PRESET)).toEqual([]);
    });
});

describe("tackle skill source 0 and 1 numeric literal cleanliness", () => {
    it("contains only numeric literals 0 and 1 across all tackle skill files", () => {
        // 태클 기술 폴더 전체 파일 목록 정의
        const names = [
            "action.ts",
            "leg.ts",
            "foot.ts",
            "challenge.ts",
            "ball.ts",
            "contact.ts",
            "order.ts",
            "keys.ts",
            "index.ts"
        ];
        // 허용 밖 숫자 문자 위치 수집
        const found: string[] = [];
        for (const name of names) {
            // 파일 경로와 구문 트리 생성
            const file = resolve("apps/web/src/application/use-cases/agent/skills/tackle", name);
            const source = ts.createSourceFile(
                file,
                readFileSync(file, "utf8"),
                ts.ScriptTarget.Latest,
                true
            );
            // 노드 순회로 0과 1 외 숫자 문자 탐지
            const visitor = (node: ts.Node): void => {
                if (ts.isNumericLiteral(node) && !["0", "1"].includes(node.getText(source))) {
                    const line =
                        source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
                    found.push(`${name}:${line} ${node.getText(source)}`);
                }
                ts.forEachChild(node, visitor);
            };
            visitor(source);
        }
        // 허용 밖 숫자 문자 없음 확인
        expect(found).toEqual([]);
    });
});
