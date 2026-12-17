// 밀기 보정과 네 기술과 세션 제어와 양방향 자동 감지와 가설 보강 시험
import { describe, expect, it } from "vitest";
import {
    INCIDENT_OBSERVATION_KEYS,
    interactionData,
    pushingCalibrationData,
    type InteractionObservationV1,
    type PushingCalibration,
    type PushingFact
} from "@replay/shared-types";
import { CAMERA } from "../../src/application/use-cases/agent/controller";
import type { AgentSlot } from "../../src/application/use-cases/agent/memory";
import {
    annotatedPushingObservations,
    pushingCalibration,
    pushingCalibrationFile,
    pushingEpisodes,
    pushingMemory,
    pushingMemoryFile,
    pushingSession
} from "../../src/application/use-cases/agent/pushing";
import { PUSHING_SKILL_MAP } from "../../src/application/use-cases/agent/skills/pushing";
import { pushAction } from "../../src/application/use-cases/agent/skills/pushing/action";
import { pushContact } from "../../src/application/use-cases/agent/skills/pushing/contact";
import { pushExtension } from "../../src/application/use-cases/agent/skills/pushing/extension";
import {
    increase,
    pushSide,
    recoil,
    type PushingMemory
} from "../../src/application/use-cases/agent/skills/pushing/keys";
import { pushMotion } from "../../src/application/use-cases/agent/skills/pushing/motion";
import { agentView, type AgentView } from "../../src/application/use-cases/agent/view";
import { agentCase, agentSample } from "../fixtures/agent";

// 밀기 관측 키 목록 정의
const PUSHING_FACTS = [...INCIDENT_OBSERVATION_KEYS.PUSHING_MOTION];

// 연속 구간 프레임 시각 목록 정의
const TIMES = [1000, 1100, 1200, 1300, 1400, 1500, 1600, 1700, 1800, 1900, 2000];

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

// 시험 고정 밀기 보정 정의
const PRESET: PushingCalibration = {
    schemaVersion: "pushing-calibration-v1",
    method: { id: "brain-agent", version: "1" },
    status: "UNCALIBRATED",
    reportSha256: null,
    facts: {
        actionObserved: {
            skill: "pushAction",
            priority: 1,
            requires: [],
            rule: { nearBelow: 0.15, farAbove: 0.3, minMs: 120, minCoverage: 0.6 }
        },
        bodyContact: {
            skill: "pushContact",
            priority: 2,
            requires: ["actionObserved"],
            rule: { confirmBelow: 0.04, confirmMinMs: 100, refuteAbove: 0.12, minCoverage: 0.6 }
        },
        extensionTowardOpponent: {
            skill: "pushExtension",
            priority: 3,
            requires: ["bodyContact"],
            rule: {
                confirmExtendDeg: 20,
                refuteExtendDeg: 5,
                confirmWristSpeed: 0.6,
                refuteWristSpeed: 0.1,
                minCoverage: 0.6
            }
        },
        opponentMotionChanged: {
            skill: "pushMotion",
            priority: 4,
            requires: ["bodyContact"],
            rule: {
                confirmRecoil: 0.5,
                refuteRecoil: 0.1,
                confirmLeanDeg: 12,
                refuteLeanDeg: 3,
                postWindowMs: 300,
                minCoverage: 0.6
            }
        }
    }
};

// 모든 시각 같은 값 목록 생성
const filled = <T>(value: T, times: readonly number[] = TIMES): T[] => times.map(() => value);

// 밀기 판본 3 표본 생성 인자의 자료 구조 정의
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

// 계약에 맞는 판본 3 밀기 관측 표본 생성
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

// 밀기 궤적 생성 인자의 자료 구조 정의
type PushTrajectory = Readonly<{
    // 프레임 시각 목록
    times?: readonly number[];
    // 행위자 방향
    direction: "A_TO_B" | "B_TO_A";
    // 상자 간격 목록
    boxGap?: readonly (number | null)[];
    // 행위자 왼손목 거리 목록
    actorWrist?: readonly (number | null)[];
    // 대상 왼손목 거리 목록
    targetWrist?: readonly (number | null)[];
    // 행위자 왼팔꿈치 각도 목록
    actorElbow?: readonly (number | null)[];
    // 대상 왼팔꿈치 각도 목록
    targetElbow?: readonly (number | null)[];
    // 행위자 왼손목 대상 방향 속도 목록
    actorWristRadial?: readonly (number | null)[];
    // 대상 왼손목 행위자 방향 속도 목록
    targetWristRadial?: readonly (number | null)[];
    // 대상의 행위자 방향 보정 방사 속도 목록
    targetRadial?: readonly (number | null)[];
    // 행위자의 대상 방향 보정 방사 속도 목록
    actorRadial?: readonly (number | null)[];
    // 대상 몸통 기울기 각도 목록
    targetTilt?: readonly (number | null)[];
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

// 뚜렷한 밀기 장면 기본 상자 간격 목록 정의
const CLEAR_GAP = [400, 120, 80, 20, 10, 10, 20, 80, 200, 350, 400];

// 뚜렷한 밀기 장면 기본 행위자 손목 거리 목록 정의
const CLEAR_ACTOR_WRIST = [350, 180, 90, 30, 20, 20, 35, 140, 260, 350, 400];

// 뚜렷한 밀기 장면 기본 대상 손목 거리 목록 정의
const CLEAR_TARGET_WRIST = filled(350);

// 뚜렷한 밀기 장면 기본 행위자 팔꿈치 신전 각도 목록 정의
const CLEAR_ELBOW_EXTEND = [95, 95, 95, 95, 110, 128, 145, 145, 140, 135, 130];

// 뚜렷한 밀기 장면 기본 행위자 손목 방사 속도 목록 정의
const CLEAR_WRIST_RADIAL = [0, 20, 40, 120, 180, 160, 80, 0, 0, 0, 0];

// 뚜렷한 밀기 장면 기본 대상 방사 속도 목록 정의로 음수가 행위자 반대 방향 반동
const CLEAR_TARGET_RADIAL = [0, 0, 0, 0, -40, -140, -220, -180, -80, 0, 0];

// 뚜렷한 밀기 장면 기본 대상 몸통 기울기 목록 정의
const CLEAR_TARGET_TILT = [5, 5, 5, 5, 8, 16, 22, 20, 12, 8, 6];

// 지정 방향과 측정값의 판본 3 밀기 표본 목록 생성
function pushTrajectory(spec: PushTrajectory): InteractionObservationV1[] {
    // 프레임 시각 목록과 정방향 여부 참조
    const times = spec.times ?? TIMES;
    const forward = spec.direction === "A_TO_B";
    // 각 측정 시계열 기본값 적용
    const gaps = spec.boxGap ?? CLEAR_GAP;
    const actorWrists = spec.actorWrist ?? CLEAR_ACTOR_WRIST;
    const targetWrists = spec.targetWrist ?? CLEAR_TARGET_WRIST;
    const actorElbows = spec.actorElbow ?? CLEAR_ELBOW_EXTEND;
    const targetElbows = spec.targetElbow ?? filled(120, times);
    const actorRadials = spec.actorWristRadial ?? CLEAR_WRIST_RADIAL;
    const targetWristRadials = spec.targetWristRadial ?? filled(0, times);
    const targetRadials = spec.targetRadial ?? CLEAR_TARGET_RADIAL;
    const actorBodyRadials = spec.actorRadial ?? filled(0, times);
    const targetTilts = spec.targetTilt ?? CLEAR_TARGET_TILT;
    const actorHeights = spec.actorHeight ?? filled(200, times);
    const targetHeights = spec.targetHeight ?? filled(200, times);
    // 시각별 판본 3 표본 생성
    return times.map((timestampMs, i) => {
        // 행위자와 대상 측정값 참조
        const aw = actorWrists[i] ?? null;
        const tw = targetWrists[i] ?? null;
        const ae = actorElbows[i] ?? null;
        const te = targetElbows[i] ?? null;
        const awr = actorRadials[i] ?? null;
        const twr = targetWristRadials[i] ?? null;
        const tr = targetRadials[i] ?? null;
        const ar = actorBodyRadials[i] ?? null;
        const tt = targetTilts[i] ?? null;
        const ah = actorHeights[i] ?? null;
        const th = targetHeights[i] ?? null;
        // 방향별 참여자 A와 B 측정 키 배정
        return v3Sample({
            timestampMs,
            height: 1000,
            ...(spec.candidateId ? { candidateId: spec.candidateId } : {}),
            ...(spec.continuityId !== undefined ? { continuityId: spec.continuityId } : {}),
            ...(spec.reasons ? { reasons: spec.reasons } : {}),
            base: {
                boxGap: gaps[i] ?? null,
                aLeftWristToBTorso: forward ? aw : tw,
                aRightWristToBTorso: forward
                    ? aw === null
                        ? null
                        : aw + 20
                    : tw === null
                      ? null
                      : tw + 20,
                bLeftWristToATorso: forward ? tw : aw,
                bRightWristToATorso: forward
                    ? tw === null
                        ? null
                        : tw + 20
                    : aw === null
                      ? null
                      : aw + 20,
                aLeftElbowAngle: forward ? ae : te,
                aRightElbowAngle: forward ? (ae === null ? null : 110) : 110,
                bLeftElbowAngle: forward ? te : ae,
                bRightElbowAngle: forward ? 110 : ae === null ? null : 110
            },
            extra: {
                aBoxHeight: forward ? ah : th,
                bBoxHeight: forward ? th : ah,
                aTorsoTiltAngle: forward ? 5 : tt,
                bTorsoTiltAngle: forward ? tt : 5,
                aCompensatedRadialSpeedTowardB: forward ? ar : tr,
                bCompensatedRadialSpeedTowardA: forward ? tr : ar,
                aLeftWristRadialSpeedTowardB: forward ? awr : twr,
                aRightWristRadialSpeedTowardB: forward
                    ? awr === null
                        ? null
                        : 0
                    : twr === null
                      ? null
                      : 0,
                bLeftWristRadialSpeedTowardA: forward ? twr : awr,
                bRightWristRadialSpeedTowardA: forward
                    ? twr === null
                        ? null
                        : 0
                    : awr === null
                      ? null
                      : 0
            }
        });
    });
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

// 지정 상태와 구간의 신체 접촉 칸만 기록한 밀기 기억 생성
function touched(
    startMs: number | null,
    endMs: number | null,
    state: AgentSlot["state"] = "CONFIRMED"
): PushingMemory {
    // 접촉 칸 기록 기억 반환
    return pushingMemoryFile(pushingMemory(), "bodyContact", {
        state,
        reasons: [],
        startMs,
        endMs,
        frames: [],
        measure: null,
        direction: null
    });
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

describe("pushing calibration schema and invariants", () => {
    it("valid shipped calibration-pushing.json", () => {
        // 배포 밀기 보정 형식 검사 통과 확인
        expect(pushingCalibrationData(pushingCalibration)).toBe(true);
        expect(pushingCalibration.schemaVersion).toBe("pushing-calibration-v1");
        expect(pushingCalibration.method).toEqual({ id: "brain-agent", version: "1" });
        expect(pushingCalibration.status).toBe("UNCALIBRATED");
        expect(pushingCalibration.reportSha256).toBeNull();
        expect(Object.keys(pushingCalibration.facts).sort()).toEqual([...PUSHING_FACTS].sort());
        expect(Object.keys(PUSHING_SKILL_MAP).sort()).toEqual([
            "pushAction",
            "pushContact",
            "pushExtension",
            "pushMotion"
        ]);
    });

    it.each([
        [
            "contact confirmBelow >= refuteAbove",
            (c: PushingCalibration) => ({
                ...c,
                facts: {
                    ...c.facts,
                    bodyContact: {
                        ...c.facts.bodyContact,
                        rule: { ...c.facts.bodyContact.rule, confirmBelow: 0.12, refuteAbove: 0.12 }
                    }
                }
            })
        ],
        [
            "contact refuteAbove >= action nearBelow",
            (c: PushingCalibration) => ({
                ...c,
                facts: {
                    ...c.facts,
                    bodyContact: {
                        ...c.facts.bodyContact,
                        rule: { ...c.facts.bodyContact.rule, refuteAbove: 0.15 }
                    }
                }
            })
        ],
        [
            "action nearBelow >= farAbove",
            (c: PushingCalibration) => ({
                ...c,
                facts: {
                    ...c.facts,
                    actionObserved: {
                        ...c.facts.actionObserved,
                        rule: { ...c.facts.actionObserved.rule, nearBelow: 0.3, farAbove: 0.3 }
                    }
                }
            })
        ],
        [
            "extension refuteExtendDeg >= confirmExtendDeg",
            (c: PushingCalibration) => ({
                ...c,
                facts: {
                    ...c.facts,
                    extensionTowardOpponent: {
                        ...c.facts.extensionTowardOpponent,
                        rule: {
                            ...c.facts.extensionTowardOpponent.rule,
                            refuteExtendDeg: 20,
                            confirmExtendDeg: 20
                        }
                    }
                }
            })
        ],
        [
            "extension refuteWristSpeed >= confirmWristSpeed",
            (c: PushingCalibration) => ({
                ...c,
                facts: {
                    ...c.facts,
                    extensionTowardOpponent: {
                        ...c.facts.extensionTowardOpponent,
                        rule: {
                            ...c.facts.extensionTowardOpponent.rule,
                            refuteWristSpeed: 0.6,
                            confirmWristSpeed: 0.6
                        }
                    }
                }
            })
        ],
        [
            "motion refuteRecoil >= confirmRecoil",
            (c: PushingCalibration) => ({
                ...c,
                facts: {
                    ...c.facts,
                    opponentMotionChanged: {
                        ...c.facts.opponentMotionChanged,
                        rule: {
                            ...c.facts.opponentMotionChanged.rule,
                            refuteRecoil: 0.5,
                            confirmRecoil: 0.5
                        }
                    }
                }
            })
        ],
        [
            "motion refuteLeanDeg >= confirmLeanDeg",
            (c: PushingCalibration) => ({
                ...c,
                facts: {
                    ...c.facts,
                    opponentMotionChanged: {
                        ...c.facts.opponentMotionChanged,
                        rule: {
                            ...c.facts.opponentMotionChanged.rule,
                            refuteLeanDeg: 12,
                            confirmLeanDeg: 12
                        }
                    }
                }
            })
        ],
        [
            "priority dependency violation",
            (c: PushingCalibration) => ({
                ...c,
                facts: {
                    ...c.facts,
                    actionObserved: { ...c.facts.actionObserved, priority: 2 },
                    bodyContact: { ...c.facts.bodyContact, priority: 1 }
                }
            })
        ]
    ])("rejects calibration invariant violation %s", (_name, mutate) => {
        // 문턱 또는 우선순위 위반 보정 생성
        const broken = mutate(PRESET);
        // 형식 검사 거절과 적재 예외 확인
        expect(pushingCalibrationData(broken)).toBe(false);
        expect(() => pushingCalibrationFile(broken)).toThrow("PUSHING_CALIBRATION_INVALID");
    });
});

describe("pushing helpers and keys", () => {
    it("increase computes maximum later minus earlier", () => {
        // 팔꿈치 신전 증가량 계산 확인
        expect(increase([90, 110, 100, 150])).toBe(60);
        expect(increase([140, 100, 150])).toBe(50);
        expect(increase([150, 140])).toBe(-10);
        expect(increase([100])).toBeNull();
        expect(increase([])).toBeNull();
    });

    it("recoil negates targetRadial toward actor and avoids negative zero", () => {
        // 첫째 참여자 행위자에서 대상 B가 A 반대 방향으로 멀어지는 음수 방사 속도 표본 생성
        const away = v3Sample({
            timestampMs: 1000,
            extra: { bCompensatedRadialSpeedTowardA: -200, bBoxHeight: 200 }
        });
        expect(recoil(away, pushSide("A"))).toBe(1);
        // 대상 B가 A 쪽으로 접근하는 양수 방사 속도의 음수 반동 확인
        const toward = v3Sample({
            timestampMs: 1000,
            extra: { bCompensatedRadialSpeedTowardA: 100, bBoxHeight: 200 }
        });
        expect(recoil(toward, pushSide("A"))).toBe(-0.5);
        // 정지 대상의 양의 영 반동 확인
        const still = v3Sample({
            timestampMs: 1000,
            extra: { bCompensatedRadialSpeedTowardA: 0, bBoxHeight: 200 }
        });
        expect(Object.is(recoil(still, pushSide("A")), 0)).toBe(true);
        // 둘째 참여자 행위자 대칭 확인
        const awayB = v3Sample({
            timestampMs: 1000,
            extra: { aCompensatedRadialSpeedTowardB: -150, aBoxHeight: 300 }
        });
        expect(recoil(awayB, pushSide("B"))).toBe(0.5);
    });
});

describe("pushAction skill", () => {
    // 동작 관측 문턱 참조
    const rule = PRESET.facts.actionObserved.rule;

    it("confirms proximity streak on boxGap / frame.height", () => {
        // 근접 상자 간격 궤적 시점 생성
        const view = viewOf(pushTrajectory({ direction: "A_TO_B" }));
        // 최장 근접 구간과 최소 간격 확인
        expect(pushAction(view, rule, pushingMemory())).toEqual({
            state: "CONFIRMED",
            reasons: [],
            startMs: 1100,
            endMs: 1700,
            frames: [1100, 1200, 1300, 1400, 1500, 1600, 1700],
            measure: 0.01,
            direction: null
        });
    });

    it("refutes when all measured boxGaps exceed farAbove", () => {
        // 모든 측정 상자 간격이 원거리 문턱 초과인 시점 생성
        const view = viewOf(pushTrajectory({ direction: "A_TO_B", boxGap: filled(400) }));
        // 시점 범위 반박 확인
        expect(pushAction(view, rule, pushingMemory())).toEqual({
            state: "REFUTED",
            reasons: [],
            startMs: 1000,
            endMs: 2000,
            frames: TIMES,
            measure: 0.4,
            direction: null
        });
    });

    it("returns unknown for short streak or middle gap or low coverage", () => {
        // 120ms 미만 짧은 근접 구간의 문턱 사이 확인
        const short = viewOf(
            pushTrajectory({
                direction: "A_TO_B",
                boxGap: [400, 400, 50, 50, 400, 400, 400, 400, 400, 400, 400]
            })
        );
        expect(pushAction(short, rule, pushingMemory())).toEqual(pending("BETWEEN_THRESHOLDS", 0.05));
        // 근접과 원거리 사이 간격의 문턱 사이 확인
        const mid = viewOf(pushTrajectory({ direction: "A_TO_B", boxGap: filled(220) }));
        expect(pushAction(mid, rule, pushingMemory())).toEqual(pending("BETWEEN_THRESHOLDS", 0.22));
        // 측정 비율 부족의 측정 부족 확인
        const sparse = viewOf(
            pushTrajectory({
                direction: "A_TO_B",
                boxGap: TIMES.map((t) => (t <= 1400 ? 20 : null))
            })
        );
        expect(pushAction(sparse, rule, pushingMemory())).toEqual(pending("MEASUREMENT_COVERAGE_LOW"));
    });
});

describe("pushContact skill", () => {
    // 접촉 문턱 참조
    const rule = PRESET.facts.bodyContact.rule;

    it("confirms actorWrists streak at or below confirmBelow", () => {
        // 경계값 0.04 포함 접촉 구간 시점 생성
        const view = viewOf(
            pushTrajectory({
                direction: "A_TO_B",
                actorWrist: [300, 200, 150, 40, 20, 40, 150, 300, 300, 300, 300]
            })
        );
        // 최장 접촉 구간 확인
        expect(pushContact(view, rule, pushingMemory())).toEqual({
            state: "CONFIRMED",
            reasons: [],
            startMs: 1300,
            endMs: 1500,
            frames: [1300, 1400, 1500],
            measure: 0.02,
            direction: null
        });
    });

    it("refutes when all measured actorWrists are at or above refuteAbove", () => {
        // 경계값 0.12 이상 원거리 손목 시점 생성
        const view = viewOf(pushTrajectory({ direction: "A_TO_B", actorWrist: filled(120) }));
        // 반박 칸 확인
        expect(pushContact(view, rule, pushingMemory())).toEqual({
            state: "REFUTED",
            reasons: [],
            startMs: 1000,
            endMs: 2000,
            frames: TIMES,
            measure: 0.12,
            direction: null
        });
    });

    it("returns unknown for short streak or middle distance or low coverage", () => {
        // 단일 표본 접촉의 문턱 사이 확인
        const brief = viewOf(
            pushTrajectory({
                direction: "A_TO_B",
                actorWrist: [300, 300, 300, 20, 300, 300, 300, 300, 300, 300, 300]
            })
        );
        expect(pushContact(brief, rule, pushingMemory())).toEqual(pending("BETWEEN_THRESHOLDS", 0.02));
        // 중간 거리 손목의 문턱 사이 확인
        const mid = viewOf(pushTrajectory({ direction: "A_TO_B", actorWrist: filled(80) }));
        expect(pushContact(mid, rule, pushingMemory())).toEqual(pending("BETWEEN_THRESHOLDS", 0.08));
        // 측정 비율 부족의 측정 부족 확인
        const sparse = viewOf(
            pushTrajectory({
                direction: "A_TO_B",
                actorWrist: TIMES.map((t) => (t <= 1400 ? 20 : null))
            })
        );
        expect(pushContact(sparse, rule, pushingMemory())).toEqual(
            pending("MEASUREMENT_COVERAGE_LOW")
        );
    });
});

describe("pushExtension skill", () => {
    // 신전 문턱 참조
    const rule = PRESET.facts.extensionTowardOpponent.rule;

    it("propagates bodyContact prerequisite states", () => {
        // 기본 시점 생성
        const view = viewOf(pushTrajectory({ direction: "A_TO_B" }));
        // 선행 접촉 없음과 미확인과 반박 확인
        expect(pushExtension(view, rule, pushingMemory())).toEqual(pending("PREREQUISITE_UNKNOWN"));
        expect(pushExtension(view, rule, touched(null, null, "UNKNOWN"))).toEqual(
            pending("PREREQUISITE_UNKNOWN")
        );
        expect(pushExtension(view, rule, touched(1000, 2000, "REFUTED"))).toEqual(
            pending("PREREQUISITE_REFUTED")
        );
    });

    it("confirms when elbow extension and scaled wrist radial speed both meet thresholds", () => {
        // 뚜렷한 밀기 시점 생성
        const view = viewOf(pushTrajectory({ direction: "A_TO_B" }));
        // 접촉 구간 1300~1600 안 팔꿈치 50도 신전과 손목 속도 0.9 확인
        expect(pushExtension(view, rule, touched(1300, 1600))).toEqual({
            state: "CONFIRMED",
            reasons: [],
            startMs: 1300,
            endMs: 1600,
            frames: [1300, 1400, 1500, 1600],
            measure: 50,
            direction: "ACTOR_TO_TARGET"
        });
    });

    it("refutes only when both elbow extension and wrist radial speed are at or below refute", () => {
        // 팔꿈치 변화 2도와 손목 후퇴 속도의 시점 생성
        const view = viewOf(
            pushTrajectory({
                direction: "A_TO_B",
                actorElbow: [120, 120, 120, 120, 121, 122, 121, 120, 120, 120, 120],
                actorWristRadial: filled(-40)
            })
        );
        // 반박 칸 확인
        expect(pushExtension(view, rule, touched(1300, 1600))).toEqual({
            state: "REFUTED",
            reasons: [],
            startMs: 1000,
            endMs: 2000,
            frames: TIMES,
            measure: 2,
            direction: null
        });
    });

    it("returns BETWEEN_THRESHOLDS when only one of extension or wrist speed is high", () => {
        // 팔꿈치는 크게 펴졌으나 상대 방향 손목 속도가 부족한 시점 생성
        const extendOnly = viewOf(
            pushTrajectory({
                direction: "A_TO_B",
                actorWristRadial: filled(0)
            })
        );
        expect(pushExtension(extendOnly, rule, touched(1300, 1600))).toEqual(
            pending("BETWEEN_THRESHOLDS", 50)
        );
        // 손목 속도는 빠르나 팔꿈치 신전이 없는 시점 생성
        const speedOnly = viewOf(
            pushTrajectory({
                direction: "A_TO_B",
                actorElbow: filled(120)
            })
        );
        expect(pushExtension(speedOnly, rule, touched(1300, 1600))).toEqual(
            pending("BETWEEN_THRESHOLDS", 0)
        );
    });

    it("distinguishes missing camera compensation from low pose coverage", () => {
        // 판본 1 비보정 표본 시점 생성
        const uncompV1 = viewOf(
            TIMES.map((timestampMs, i) =>
                agentSample({
                    timestampMs,
                    height: 1000,
                    values: {
                        aLeftElbowAngle: CLEAR_ELBOW_EXTEND[i]!,
                        aRightElbowAngle: 110
                    }
                })
            )
        );
        expect(pushExtension(uncompV1, rule, touched(1300, 1600))).toEqual(pending(CAMERA));
        // 판본 3 방사 속도 카메라 미보정 사유 시점 생성
        const uncompV3 = viewOf(
            pushTrajectory({
                direction: "A_TO_B",
                actorWristRadial: filled(null),
                reasons: {
                    aLeftWristRadialSpeedTowardB: [CAMERA],
                    aRightWristRadialSpeedTowardB: [CAMERA]
                }
            })
        );
        expect(pushExtension(uncompV3, rule, touched(1300, 1600))).toEqual(pending(CAMERA));
        // 자세 가림으로 팔꿈치가 누락된 판본 3 시점 생성
        const lowPose = viewOf(
            pushTrajectory({
                direction: "A_TO_B",
                actorElbow: filled(null)
            })
        );
        expect(pushExtension(lowPose, rule, touched(1300, 1600))).toEqual(
            pending("MEASUREMENT_COVERAGE_LOW")
        );
        // 행위자 상자 높이 누락 시점 생성
        const noHeight = viewOf(
            pushTrajectory({
                direction: "A_TO_B",
                actorHeight: filled(null)
            })
        );
        expect(pushExtension(noHeight, rule, touched(1300, 1600))).toEqual(
            pending("MEASUREMENT_COVERAGE_LOW")
        );
    });
});

describe("pushMotion skill", () => {
    // 상대 움직임 변화 문턱 참조
    const rule = PRESET.facts.opponentMotionChanged.rule;

    it("propagates bodyContact prerequisite states", () => {
        // 기본 시점 생성
        const view = viewOf(pushTrajectory({ direction: "A_TO_B" }));
        // 선행 접촉 없음과 반박 확인
        expect(pushMotion(view, rule, pushingMemory())).toEqual(pending("PREREQUISITE_UNKNOWN"));
        expect(pushMotion(view, rule, touched(1000, 2000, "REFUTED"))).toEqual(
            pending("PREREQUISITE_REFUTED")
        );
    });

    it("confirms via negative targetRadial recoil even with flat torso tilt", () => {
        // 몸통 기울기는 일정하고 대상 B가 A 반대 방향으로 밀린 시점 생성
        const view = viewOf(
            pushTrajectory({
                direction: "A_TO_B",
                targetTilt: filled(5),
                targetRadial: [0, 0, 0, 0, -40, -140, -220, -120, -60, 0, 0]
            })
        );
        // 접촉 후 구간 1300~1900 안 반동 변화량 1.1 확인
        expect(pushMotion(view, rule, touched(1300, 1600))).toEqual({
            state: "CONFIRMED",
            reasons: [],
            startMs: 1300,
            endMs: 1900,
            frames: [1300, 1400, 1500, 1600, 1700, 1800, 1900],
            measure: 1.1,
            direction: null
        });
    });

    it("confirms via torso tilt jump in postWindowMs even with flat recoil", () => {
        // 반동은 없고 접촉 직후 1800ms에서 몸통 기울기가 20도로 증가한 시점 생성
        const view = viewOf(
            pushTrajectory({
                direction: "A_TO_B",
                targetRadial: filled(0),
                targetTilt: [5, 5, 5, 5, 6, 7, 8, 12, 20, 8, 6]
            })
        );
        // 접촉 후 구간 1300~1900 안 기울기 변화량 15도 확인
        expect(pushMotion(view, rule, touched(1300, 1600))).toEqual({
            state: "CONFIRMED",
            reasons: [],
            startMs: 1300,
            endMs: 1900,
            frames: [1300, 1400, 1500, 1600, 1700, 1800, 1900],
            measure: 15,
            direction: null
        });
    });

    it("refutes when target moves toward actor and tilt stays flat", () => {
        // 대상이 오히려 행위자 쪽으로 접근하는 양수 방사 속도와 일정한 기울기 시점 생성
        const view = viewOf(
            pushTrajectory({
                direction: "A_TO_B",
                targetRadial: [0, 0, 0, 0, 100, 150, 120, 80, 40, 0, 0],
                targetTilt: filled(6)
            })
        );
        // 반동 변화량 0과 기울기 변화량 0의 반박 확인
        expect(pushMotion(view, rule, touched(1300, 1600))).toEqual({
            state: "REFUTED",
            reasons: [],
            startMs: 1000,
            endMs: 2000,
            frames: TIMES,
            measure: 0,
            direction: null
        });
    });

    it("returns BETWEEN_THRESHOLDS when either channel sits between refute and confirm", () => {
        // 반동 변화량 0.3과 평탄한 기울기 시점 생성
        const midRecoil = viewOf(
            pushTrajectory({
                direction: "A_TO_B",
                targetRadial: [0, 0, 0, 0, -20, -60, -40, 0, 0, 0, 0],
                targetTilt: filled(5)
            })
        );
        expect(pushMotion(midRecoil, rule, touched(1300, 1600))).toEqual(
            pending("BETWEEN_THRESHOLDS", 0.3)
        );
        // 평탄한 반동과 기울기 변화량 7도 시점 생성
        const midTilt = viewOf(
            pushTrajectory({
                direction: "A_TO_B",
                targetRadial: filled(0),
                targetTilt: [5, 5, 5, 5, 8, 12, 10, 8, 6, 5, 5]
            })
        );
        expect(pushMotion(midTilt, rule, touched(1300, 1600))).toEqual(
            pending("BETWEEN_THRESHOLDS", 0)
        );
    });

    it("returns CAMERA_MOTION_UNCOMPENSATED or MEASUREMENT_COVERAGE_LOW on missing data", () => {
        // 방사 속도 카메라 미보정과 평탄한 기울기의 미보정 사유 확인
        const uncomp = viewOf(
            pushTrajectory({
                direction: "A_TO_B",
                targetRadial: filled(null),
                targetTilt: filled(5),
                reasons: { bCompensatedRadialSpeedTowardA: [CAMERA] }
            })
        );
        expect(pushMotion(uncomp, rule, touched(1300, 1600))).toEqual(pending(CAMERA));
        // 평탄한 반동과 기울기 누락의 측정 부족 확인
        const noTilt = viewOf(
            pushTrajectory({
                direction: "A_TO_B",
                targetRadial: filled(0),
                targetTilt: filled(null)
            })
        );
        expect(pushMotion(noTilt, rule, touched(1300, 1600))).toEqual(
            pending("MEASUREMENT_COVERAGE_LOW")
        );
        // 대상 상자 높이 누락과 평탄한 기울기의 측정 부족 확인
        const noHeight = viewOf(
            pushTrajectory({
                direction: "A_TO_B",
                targetHeight: filled(null),
                targetTilt: filled(5)
            })
        );
        expect(pushMotion(noHeight, rule, touched(1300, 1600))).toEqual(
            pending("MEASUREMENT_COVERAGE_LOW")
        );
    });
});

describe("pushingSession controller", () => {
    it("confirms all four pushing facts in priority order with A and B symmetry", () => {
        // 정방향과 역방향 뚜렷한 밀기 시점 생성
        const samplesA = pushTrajectory({ direction: "A_TO_B" });
        const samplesB = pushTrajectory({ direction: "B_TO_A" });
        const runA = pushingSession({ view: viewOf(samplesA, "A"), reasons: [] }, PRESET);
        const runB = pushingSession({ view: viewOf(samplesB, "B"), reasons: [] }, PRESET);
        // 네 사실 모두 확인과 보정 완료 이력 사유 비어 있음 확인
        expect(PUSHING_FACTS.map((k) => runA.memory[k]?.state)).toEqual([
            "CONFIRMED",
            "CONFIRMED",
            "CONFIRMED",
            "CONFIRMED"
        ]);
        expect(runA.trace.map((s) => [s.step, s.factKey, s.skill])).toEqual([
            [1, "actionObserved", "pushAction"],
            [2, "bodyContact", "pushContact"],
            [3, "extensionTowardOpponent", "pushExtension"],
            [4, "opponentMotionChanged", "pushMotion"]
        ]);
        expect(runA.trace.every((s) => s.reasons.length === 0)).toBe(true);
        // A와 B 행위자 대칭 결과 일치 확인
        expect(runB).toEqual(runA);
    });

    it("enforces prerequisite cascades and custom priority ordering", () => {
        // 동작 반박 장면 실행 결과 생성
        const noAction = pushingSession(
            {
                view: viewOf(pushTrajectory({ direction: "A_TO_B", boxGap: filled(500) }), "A"),
                reasons: []
            },
            PRESET
        );
        expect(noAction.memory.actionObserved?.state).toBe("REFUTED");
        expect(noAction.memory.bodyContact?.reasons).toEqual(["PREREQUISITE_REFUTED"]);
        expect(noAction.memory.extensionTowardOpponent?.reasons).toEqual(["PREREQUISITE_UNKNOWN"]);
        expect(noAction.memory.opponentMotionChanged?.reasons).toEqual(["PREREQUISITE_UNKNOWN"]);
        // 접촉 반박 장면 실행 결과 생성
        const noContact = pushingSession(
            {
                view: viewOf(pushTrajectory({ direction: "A_TO_B", actorWrist: filled(200) }), "A"),
                reasons: []
            },
            PRESET
        );
        expect(noContact.memory.actionObserved?.state).toBe("CONFIRMED");
        expect(noContact.memory.bodyContact?.state).toBe("REFUTED");
        expect(noContact.memory.extensionTowardOpponent?.reasons).toEqual(["PREREQUISITE_REFUTED"]);
        expect(noContact.memory.opponentMotionChanged?.reasons).toEqual(["PREREQUISITE_REFUTED"]);
        // 신전과 움직임 변화 우선순위 교체 실행 순서 확인
        const swapped: PushingCalibration = {
            ...PRESET,
            facts: {
                ...PRESET.facts,
                extensionTowardOpponent: { ...PRESET.facts.extensionTowardOpponent, priority: 4 },
                opponentMotionChanged: { ...PRESET.facts.opponentMotionChanged, priority: 3 }
            }
        };
        expect(pushingCalibrationData(swapped)).toBe(true);
        const reordered = pushingSession(
            { view: viewOf(pushTrajectory({ direction: "A_TO_B" }), "A"), reasons: [] },
            swapped
        );
        expect(reordered.trace.map((s) => [s.step, s.factKey])).toEqual([
            [1, "actionObserved"],
            [2, "bodyContact"],
            [3, "opponentMotionChanged"],
            [4, "extensionTowardOpponent"]
        ]);
    });

    it("propagates CAMERA_MOTION_UNCOMPENSATED without duplicates when radial measurements missing", () => {
        // 방사 속도 누락 시점 실행 결과 생성
        const missingRadial = pushTrajectory({
            direction: "A_TO_B",
            actorWristRadial: filled(null),
            targetRadial: filled(null),
            targetTilt: filled(5),
            reasons: {
                aLeftWristRadialSpeedTowardB: [CAMERA],
                aRightWristRadialSpeedTowardB: [CAMERA],
                bCompensatedRadialSpeedTowardA: [CAMERA]
            }
        });
        const run = pushingSession({ view: viewOf(missingRadial, "A"), reasons: [] }, PRESET);
        // 동작과 접촉은 확인되되 이력에 미보정 사유 전파 확인
        expect(run.memory.actionObserved?.state).toBe("CONFIRMED");
        expect(run.memory.bodyContact?.state).toBe("CONFIRMED");
        expect(run.trace[0]!.reasons).toEqual([CAMERA]);
        expect(run.trace[1]!.reasons).toEqual([CAMERA]);
        // 신전과 움직임 변화는 미보정 사유 중복 없이 하나만 기록 확인
        expect(run.memory.extensionTowardOpponent?.reasons).toEqual([CAMERA]);
        expect(run.memory.opponentMotionChanged?.reasons).toEqual([CAMERA]);
        // 결합 실패 시점의 결합 사유와 미보정 사유 전파 확인
        const unbound = pushingSession({ view: null, reasons: ["BOUND_VIEW_MISSING"] }, PRESET);
        expect(
            PUSHING_FACTS.every(
                (fact: PushingFact) =>
                    unbound.memory[fact]?.state === "UNKNOWN" &&
                    unbound.memory[fact]?.reasons.join(",") === `BOUND_VIEW_MISSING,${CAMERA}`
            )
        ).toBe(true);
    });
});

describe("pushingEpisodes and annotatedPushingObservations", () => {
    it("detects unique A_TO_B pushing episode and annotates valid hypotheses without VERIFIED", () => {
        // 첫째 참여자 행위자 밀기 표본 생성
        const samples = pushTrajectory({ direction: "A_TO_B" });
        // 자동 밀기 후보 감지 결과 확인
        const episodes = pushingEpisodes(samples, PRESET);
        expect(episodes).toHaveLength(1);
        expect(episodes[0]).toMatchObject({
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
        // 가설 보강 결과와 원본 미변형과 계약 통과와 검증 완료 승격 금지 확인
        const annotated = annotatedPushingObservations(samples, PRESET);
        expect(samples.every((s) => s.actionType.state === "UNKNOWN")).toBe(true);
        expect(annotated).toHaveLength(samples.length);
        for (const obs of annotated) {
            expect(obs.actionType).toEqual({
                state: "HYPOTHESIS",
                value: "PUSHING_MOTION",
                reasons: ["PUSHING_EPISODE_DETECTED"],
                method: PRESET.method,
                observationIds: [obs.observationId]
            });
            expect(obs.direction).toEqual({
                state: "HYPOTHESIS",
                value: "A_TO_B",
                reasons: ["PUSHING_DIRECTION_DETECTED"],
                method: PRESET.method,
                observationIds: [obs.observationId]
            });
            expect(obs.actionType.state).not.toBe("VERIFIED");
            expect(obs.direction.state).not.toBe("VERIFIED");
            expect(obs.contact.state).toBe("UNKNOWN");
            expect(obs.movementImpeded.state).toBe("UNKNOWN");
            expect(interactionData(obs)).toBe(true);
        }
    });

    it("detects unique B_TO_A pushing episode and annotates B_TO_A direction", () => {
        // 둘째 참여자 행위자 밀기 표본 생성
        const samples = pushTrajectory({ direction: "B_TO_A" });
        // 반대 방향 유일 후보 감지 확인
        const episodes = pushingEpisodes(samples, PRESET);
        expect(episodes).toHaveLength(1);
        expect(episodes[0]).toMatchObject({
            actorTrackId: samples[0]!.participantB.trackId,
            targetTrackId: samples[0]!.participantA.trackId,
            direction: "B_TO_A",
            startMs: 1000,
            endMs: 2000
        });
        const annotated = annotatedPushingObservations(samples, PRESET);
        expect(
            annotated.every(
                (obs) =>
                    obs.actionType.state === "HYPOTHESIS" &&
                    obs.actionType.value === "PUSHING_MOTION" &&
                    obs.direction.state === "HYPOTHESIS" &&
                    obs.direction.value === "B_TO_A" &&
                    interactionData(obs)
            )
        ).toBe(true);
    });

    it("rejects mutual simultaneous push as ambiguous", () => {
        // 두 참여자가 동시에 팔을 뻗어 미는 대칭 표본 생성
        const mutual = pushTrajectory({
            direction: "A_TO_B",
            actorWrist: CLEAR_ACTOR_WRIST,
            targetWrist: CLEAR_ACTOR_WRIST,
            actorElbow: CLEAR_ELBOW_EXTEND,
            targetElbow: CLEAR_ELBOW_EXTEND,
            actorWristRadial: CLEAR_WRIST_RADIAL,
            targetWristRadial: CLEAR_WRIST_RADIAL
        });
        // 양방향 모두 신전 확인으로 모호 거절 확인
        expect(pushingEpisodes(mutual, PRESET)).toEqual([]);
        expect(
            annotatedPushingObservations(mutual, PRESET).every(
                (obs) => obs.actionType.state === "UNKNOWN" && obs.direction.state === "UNKNOWN"
            )
        ).toBe(true);
    });

    it("splits temporal gaps rejects duplicate frames and preserves existing hypotheses", () => {
        // 시간 간격 초과로 분리된 밀기 구간과 원거리 구간 생성
        const pushing = pushTrajectory({ direction: "A_TO_B" });
        const apart = pushTrajectory({
            direction: "A_TO_B",
            times: [5000, 5100, 5200, 5300, 5400],
            boxGap: [500, 500, 500, 500, 500],
            actorWrist: [400, 400, 400, 400, 400]
        });
        // 역순 입력에서도 밀기 구간 하나만 감지 확인
        const combined = [...apart, ...pushing.slice().reverse()];
        const episodes = pushingEpisodes(combined, PRESET);
        expect(episodes).toHaveLength(1);
        expect(episodes[0]).toMatchObject({ startMs: 1000, endMs: 2000, direction: "A_TO_B" });
        // 중복 시각 표본 포함 구간 거절 확인
        expect(pushingEpisodes([...pushing, pushing[0]!], PRESET)).toEqual([]);
        // 기존 가설을 가진 표본 보존과 나머지 보강 확인
        const preset = structuredClone(pushing[0]!);
        preset.actionType = {
            state: "HYPOTHESIS",
            value: "HOLDING_MOTION",
            reasons: ["UPSTREAM_HYPOTHESIS"],
            method: { id: "upstream", version: "1" },
            observationIds: [preset.observationId]
        };
        const preserved = annotatedPushingObservations([preset, ...pushing.slice(1)], PRESET);
        expect(preserved[0]!.actionType).toEqual(preset.actionType);
        expect(preserved[0]!.direction.state).toBe("UNKNOWN");
        expect(preserved[1]!.actionType).toMatchObject({
            state: "HYPOTHESIS",
            value: "PUSHING_MOTION"
        });
    });

    it("works with agentView binding on v3 samples", () => {
        // 기본 판례 시점 결합과 세션 연계 동작 확인
        const samples = pushTrajectory({ direction: "A_TO_B" });
        const bound = agentView(samples, agentCase());
        expect(bound.view).not.toBeNull();
        const run = pushingSession(bound, pushingCalibration);
        expect(run.memory.actionObserved?.state).toBe("CONFIRMED");
        expect(run.memory.extensionTowardOpponent?.state).toBe("CONFIRMED");
    });

    it("rejects arm extension without opponent motion change false positive", () => {
        // 상대 이동 변화 없는 단순 팔 흔들기 표본의 밀기 오탐 차단 확인
        const wave = pushTrajectory({
            direction: "A_TO_B",
            targetRadial: TIMES.map(() => 0),
            targetTilt: TIMES.map(() => 4)
        });
        expect(pushingEpisodes(wave, PRESET)).toEqual([]);
    });

    it("rejects 2D depth-crossing chase occlusion collapse and far-wrist arm swap false positives", () => {
        // 1080p 실측 추격 교차와 가림 팔꿈치 붕괴 오탐 차단 확인
        const chase = [217818, 217918, 218018, 218118, 218218].map((timestampMs, i) =>
            v3Sample({
                timestampMs,
                height: 1080,
                base: {
                    boxGap: 0,
                    aLeftWristToBTorso: [10.2, 14.2, 25.4, 28.5, 13.4][i]!,
                    aRightWristToBTorso: [18.0, 22.0, 31.0, 34.0, 19.0][i]!,
                    bLeftWristToATorso: [32.0, 41.9, 41.3, 39.6, 45.0][i]!,
                    bRightWristToATorso: [40.0, 48.0, 46.0, 45.0, 50.0][i]!,
                    aLeftElbowAngle: [119, 93, 26, 12, 121][i]!,
                    aRightElbowAngle: [91, 90, 53, 3, 100][i]!,
                    bLeftElbowAngle: [167, 167, 157, 118, 115][i]!,
                    bRightElbowAngle: [152, 77, 120, 145, 121][i]!
                },
                extra: {
                    aBoxHeight: [95.9, 89.8, 100.6, 102.3, 102.6][i]!,
                    bBoxHeight: [102.2, 100.0, 94.0, 97.1, 89.5][i]!,
                    aTorsoTiltAngle: [1.6, 5.9, 8.1, 5.4, 5.4][i]!,
                    bTorsoTiltAngle: [27.2, 32.4, 23.7, 26.9, 30.9][i]!,
                    aCompensatedRadialSpeedTowardB: [null, 78.6, 115.1, 227.4, 246.1][i]!,
                    bCompensatedRadialSpeedTowardA: [null, -118.2, -43.8, -160.7, -192.7][i]!,
                    aLeftWristRadialSpeedTowardB: [null, 87.4, -33.7, 127.5, 132.8][i]!,
                    aRightWristRadialSpeedTowardB: [null, 40.0, 0, 80.0, 90.0][i]!,
                    bLeftWristRadialSpeedTowardA: [null, -46.5, -175.2, -178.7, -215.2][i]!,
                    bRightWristRadialSpeedTowardA: [null, -30.0, -90.0, -100.0, -120.0][i]!
                }
            })
        );
        expect(pushingEpisodes(chase, PRESET)).toEqual([]);
        // 원거리 손목과 좌우 팔 뒤바뀜과 기준 없는 기울기 지터 오탐 차단 확인
        const swap = [219720, 219820, 219920].map((timestampMs, i) =>
            v3Sample({
                timestampMs,
                height: 1080,
                base: {
                    boxGap: 0,
                    aLeftWristToBTorso: [82.0, 27.6, 60.0][i]!,
                    aRightWristToBTorso: [90.0, 45.0, 72.0][i]!,
                    bLeftWristToATorso: [27.5, 36.7, 39.8][i]!,
                    bRightWristToATorso: [38.0, 42.0, 44.0][i]!,
                    aLeftElbowAngle: [176, 180, 174][i]!,
                    aRightElbowAngle: [176, 171, 172][i]!,
                    bLeftElbowAngle: [172, 89, 170][i]!,
                    bRightElbowAngle: [88, 177, 91][i]!
                },
                extra: {
                    aBoxHeight: [75.4, 82.9, 93.8][i]!,
                    bBoxHeight: [91.0, 96.4, 92.2][i]!,
                    aTorsoTiltAngle: [0.6, 12.9, 18.5][i]!,
                    bTorsoTiltAngle: [34.8, 34.4, 32.0][i]!,
                    aCompensatedRadialSpeedTowardB: [null, -66.9, -221.9][i]!,
                    bCompensatedRadialSpeedTowardA: [null, 154.9, 144.5][i]!,
                    aLeftWristRadialSpeedTowardB: [null, -53.4, -80.0][i]!,
                    aRightWristRadialSpeedTowardB: [null, -20.0, -40.0][i]!,
                    bLeftWristRadialSpeedTowardA: [null, 199.1, 166.5][i]!,
                    bRightWristRadialSpeedTowardA: [null, 120.0, 110.0][i]!
                }
            })
        );
        expect(pushingEpisodes(swap, PRESET)).toEqual([]);
    });

    it("rejects 2D pushing episodes separated by more than 2.2m on calibrated pitch while keeping close duels", () => {
        // 피치 보정 지면 거리 측정 추가 도우미
        const withPitch = (
            samples: readonly InteractionObservationV1[],
            distM: number,
            reprojPx: number
        ): InteractionObservationV1[] =>
            samples.map((sample) => ({
                ...sample,
                measurements: {
                    ...sample.measurements,
                    pitchFootDistanceM: {
                        state: "MEASURED",
                        value: distM,
                        unit: "m",
                        startMs: sample.endMs,
                        endMs: sample.endMs,
                        reasons: []
                    },
                    pitchReprojErrorPx: {
                        state: "MEASURED",
                        value: reprojPx,
                        unit: "px",
                        startMs: sample.endMs,
                        endMs: sample.endMs,
                        reasons: []
                    }
                }
            }));
        const clear = pushTrajectory({ direction: "A_TO_B" });
        // 실제 지면 거리 0.8m 근접 밀기는 정상 유지
        expect(pushingEpisodes(withPitch(clear, 0.8, 2.5), PRESET)).toHaveLength(1);
        // 신뢰 재투영 오차(2.5px)에서 지면 거리 7.4m는 2D 깊이 착시로 즉시 차단
        expect(pushingEpisodes(withPitch(clear, 7.4, 2.5), PRESET)).toEqual([]);
        // 재투영 오차가 10px 초과로 신뢰 불가이면 기존 2D 판별로 안전 폴백
        expect(pushingEpisodes(withPitch(clear, 7.4, 15.0), PRESET)).toHaveLength(1);
    });
});
