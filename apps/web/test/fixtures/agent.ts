// 규정 에이전트 시험용 관측 표본과 판례와 고정 보정 생성
import { createHash } from "node:crypto";
import {
    INCIDENT_CONTEXT_KEYS,
    type AgentCalibration,
    type AgentCaseInput,
    type InteractionObservationV1
} from "@replay/shared-types";
import { interactionFixture } from "./interaction";

// 측정 불가 측정값의 생산자 사유 정의
const REASON = "POSE_NOT_AVAILABLE";

// 시험 관측 표본 지정값의 자료 구조 정의
export type SampleSpec = Readonly<{
    // 프레임 시각
    timestampMs: number;
    // 후보 식별자
    candidateId?: string;
    // 두 참여자 공통 연속 구간 식별자
    continuityId?: number;
    // 두 참여자 공통 영상 구간 식별자
    segmentId?: string;
    // 첫째와 둘째 참여자 트랙 식별자
    tracks?: readonly [string, string];
    // 프레임 높이
    height?: number;
    // 측정 키별 값이며 빈 값과 없는 키는 측정 불가
    values?: Readonly<Record<string, number | null>>;
}>;

// 파이썬 생산자 원형 관측 보관
let origin: InteractionObservationV1 | null = null;

// 파이썬 생산자 원형 관측의 첫 요청 시 한 번 생성과 반환
function template(): InteractionObservationV1 {
    // 첫 요청의 원형 관측 생성
    origin ??= interactionFixture();
    // 보관한 원형 관측 반환
    return origin;
}

// 지정 시각과 트랙과 측정값의 시험 관측 표본 생성
export function agentSample(spec: SampleSpec): InteractionObservationV1 {
    // 원형 관측 깊은 복제
    const sample = structuredClone(template());
    // 원형에 없는 지정 측정 키 목록 생성
    const stray = Object.keys(spec.values ?? {}).filter((k) => !(k in sample.measurements));
    // 측정 키 오기 거절
    if (stray.length > 0) throw new Error(`AGENT_SAMPLE_KEY_UNKNOWN ${stray.join(" ")}`);
    // 원형 프레임 대비 시각 이동량 계산
    const delta = spec.timestampMs - sample.frame.timestampMs;
    // 원본 시간 단위 참조
    const base = sample.frame.timeBase as Readonly<{ numerator: number; denominator: number }>;
    // 첫째와 둘째 트랙 식별자 참조
    const [a, b] = spec.tracks ?? [sample.participantA.trackId, sample.participantB.trackId];
    // 두 참여자 공통 연속 구간 참조
    const continuityId = spec.continuityId ?? sample.participantA.continuityId;
    // 두 참여자 공통 영상 구간 참조
    const segmentId = spec.segmentId ?? sample.participantA.segmentId;
    // 후보 식별자 재설정
    sample.candidateId = spec.candidateId ?? sample.candidateId;
    // 후보와 구간과 트랙과 시각의 관측 식별자 원천 목록 생성
    const seed = [sample.candidateId, continuityId, segmentId, a, b, spec.timestampMs];
    // 원천 목록 기반 관측 식별자 생성
    sample.observationId = `observation-${createHash("sha256")
        .update(JSON.stringify(seed))
        .digest("hex")}`;
    // 첫째 참여자 재설정
    sample.participantA = { ...sample.participantA, trackId: a, continuityId, segmentId };
    // 둘째 참여자 재설정
    sample.participantB = { ...sample.participantB, trackId: b, continuityId, segmentId };
    // 관측 시작 시각 이동
    sample.startMs += delta;
    // 관측 종료 시각 이동
    sample.endMs += delta;
    // 프레임 시각 이동
    sample.frame.timestampMs += delta;
    // 표시 시각의 같은 이동량 반영
    sample.frame.pts =
        (sample.frame.pts as number) + (delta * base.denominator) / (base.numerator * 1000);
    // 프레임 높이 재설정
    sample.frame.height = spec.height ?? sample.frame.height;
    // 측정 키 전체의 상태와 값과 시각 재설정
    for (const [key, m] of Object.entries(sample.measurements)) {
        // 지정 측정값 참조
        const value = spec.values?.[key] ?? null;
        // 지정값 유무별 측정 상태와 이동한 시각 기록
        sample.measurements[key] = {
            ...m,
            state: value === null ? "UNKNOWN" : "MEASURED",
            value,
            reasons: value === null ? [REASON] : [],
            startMs: m.startMs + delta,
            endMs: m.endMs + delta
        };
    }
    // 증거 시각 이동
    sample.evidence = sample.evidence.map((e) => ({
        ...e,
        timestampMs: e.timestampMs + delta,
        startMs: e.startMs + delta,
        endMs: e.endMs + delta
    }));
    // 재설정한 표본 반환
    return sample;
}

// 원형 참여자 트랙과 미확인 맥락의 시험 판례 생성
export function agentCase(overrides: Partial<AgentCaseInput> = {}): AgentCaseInput {
    // 원형 관측 참조
    const o = template();
    // 미확인 팀 소속 정의
    const team = { teamId: null, state: "UNKNOWN", source: null } as const;
    // 미확인 맥락 사실 아홉 종 생성
    const facts = Object.fromEntries(
        INCIDENT_CONTEXT_KEYS.map((k) => [k, { state: "UNKNOWN", source: null } as const])
    ) as AgentCaseInput["facts"];
    // 기본 판례와 덮어쓸 필드 결합 반환
    return {
        schemaVersion: "agent-case-input-v1",
        caseId: "case-1",
        sourceSha256: o.sourceSha256,
        artifactSha256: o.upstream.artifactSha256,
        match: {
            matchId: "match-1",
            competition: "competition-1",
            season: "season-1",
            matchDate: "2026-03-01"
        },
        eventId: "event-1",
        actorId: "actor-1",
        targetId: "target-1",
        tracks: {
            actor: { segmentId: o.participantA.segmentId, trackId: o.participantA.trackId },
            target: { segmentId: o.participantB.segmentId, trackId: o.participantB.trackId }
        },
        startMs: 1000,
        endMs: 2000,
        actionType: "HOLDING_MOTION",
        teams: { actor: team, target: team },
        facts,
        ...overrides
    };
}

// 배포 보정과 분리한 시험 고정 보정 정의
export const agentPreset: AgentCalibration = {
    schemaVersion: "agent-calibration-v1",
    method: { id: "brain-agent", version: "1" },
    status: "UNCALIBRATED",
    reportSha256: null,
    facts: {
        actionObserved: {
            skill: "action",
            priority: 1,
            requires: [],
            rule: { nearBelow: 0.2, farAbove: 0.4, minMs: 200, minCoverage: 0.5 }
        },
        bodyOrEquipmentContact: {
            skill: "contact",
            priority: 2,
            requires: ["actionObserved"],
            rule: { confirmBelow: 0.05, confirmMinMs: 200, refuteAbove: 0.1, minCoverage: 0.5 }
        },
        directionObserved: {
            skill: "direction",
            priority: 3,
            requires: ["bodyOrEquipmentContact"],
            rule: { majority: 0.75, minCoverage: 0.5 }
        },
        gripMaintained: {
            skill: "grip",
            priority: 4,
            requires: ["bodyOrEquipmentContact"],
            rule: { confirmMinMs: 400, refuteMaxMs: 200 }
        },
        pulling: {
            skill: "pulling",
            priority: 5,
            requires: ["bodyOrEquipmentContact"],
            rule: { confirmDeltaDeg: 20, refuteDeltaDeg: 5, minMs: 200, minCoverage: 0.5 }
        },
        movementImpeded: {
            skill: "impeded",
            priority: 6,
            requires: ["bodyOrEquipmentContact"],
            rule: { confirmDrop: 0.5, refuteDrop: 0.1, minBaseline: 0.5, minCoverage: 0.5 }
        }
    }
};

// 관측 근거 항목의 자료 구조 정의
type Evidence = InteractionObservationV1["evidence"][number];

// 시각별 행위자와 대상 왼손목 거리와 행위자 왼팔꿈치 각도와 대상 속도의 자료 구조 정의
type Scene = Readonly<{
    // 행위자 왼손목과 대상 몸통 거리
    actor: readonly number[];
    // 대상 왼손목과 행위자 몸통 거리
    target: readonly number[];
    // 행위자 왼팔꿈치 각도
    elbow: readonly number[];
    // 대상 화면 속도
    speed: readonly number[];
}>;

// 잡기 장면 프레임 시각 목록 정의
const TIMES = [1000, 1100, 1200, 1300, 1400, 1500, 1600, 1700, 1800, 1900, 2000];

// 실행 시험의 접촉과 잡기 유지와 당기기와 이동 방해가 뚜렷한 장면 정의
const CLEAR: Scene = {
    actor: [300, 150, 100, 30, 20, 20, 30, 40, 150, 300, 300],
    target: TIMES.map(() => 400),
    elbow: [170, 170, 170, 170, 160, 150, 140, 130, 130, 130, 130],
    speed: [800, 800, 800, 200, 200, 200, 200, 200, 300, 300, 300]
};

// 경로 문자열 내용 해시 계산
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

// 표본에 다음 순번의 지정 종류와 구간 근거 하나를 더한 사본 생성
function media(
    sample: InteractionObservationV1,
    kind: Evidence["kind"],
    startMs: number,
    endMs: number
): InteractionObservationV1 {
    // 종류와 구간 이름의 근거 경로 정의
    const path = `${kind.toLowerCase()}/${startMs}-${endMs}`;
    // 측정 시작 시각 최솟값 계산
    const earliest = Math.min(...Object.values(sample.measurements).map((m) => m.startMs));
    // 다음 순번과 경로 해시와 측정 구간 포함 여부의 근거 생성
    const item: Evidence = {
        evidenceIndex: sample.evidence.length,
        kind,
        path,
        timestampMs: sample.endMs,
        startMs,
        endMs,
        contentSha256: sha(path),
        coversMeasurementWindow: kind === "CLIP" && startMs <= earliest && endMs >= sample.endMs
    };
    // 근거를 더한 사본 반환
    return { ...sample, evidence: [...sample.evidence, item] };
}

// 표본에 지정 구간 클립 근거 하나를 더한 사본 생성
export const agentClip = (sample: InteractionObservationV1, startMs: number, endMs: number) =>
    media(sample, "CLIP", startMs, endMs);

// 이월 표지와 다른 후보 묶음을 가진 같은 쌍의 표본 생성
export function agentCarried(sample: InteractionObservationV1): InteractionObservationV1 {
    // Worker가 기록하는 표지 글자를 그대로 사용하여 두 영역의 계약을 함께 확인
    const reasons = [...sample.actionType.reasons, "CARRIED_PAIR_NOT_JUDGED"];
    return {
        ...sample,
        candidateId: `candidate-${sha(sample.candidateId)}`,
        observationId: `observation-${sha(sample.observationId)}`,
        actionType: { state: "UNKNOWN", value: null, reasons }
    };
}

// 표본에 종료 시각 프레임 근거 하나를 더한 사본 생성
export const agentFrame = (sample: InteractionObservationV1) =>
    media(sample, "FRAME", sample.endMs, sample.endMs);

// 뚜렷한 장면 기본값과 지정 값의 첫째 참여자 행위자 높이 1000 표본 목록 생성
export function agentHolding(scene: Partial<Scene> = {}): InteractionObservationV1[] {
    // 뚜렷한 장면 기본값에 지정 값을 덮은 네 측정 목록 참조
    const { actor, target, elbow, speed } = { ...CLEAR, ...scene };
    // 시각별 표본 반환
    return TIMES.map((timestampMs, i) => {
        // 행위자 왼손목 거리와 빈 위치의 유한하지 않은 값 참조
        const a = actor[i] ?? Number.NaN;
        // 대상 왼손목 거리와 빈 위치의 유한하지 않은 값 참조
        const b = target[i] ?? Number.NaN;
        // 오른쪽 50 차이 손목 넷과 오른쪽 165도 팔꿈치 둘과 대상 속도 측정값의 표본 반환
        return agentSample({
            timestampMs,
            height: 1000,
            values: {
                aLeftWristToBTorso: a,
                aRightWristToBTorso: a + 50,
                bLeftWristToATorso: b,
                bRightWristToATorso: b + 50,
                aLeftElbowAngle: elbow[i] ?? 170,
                aRightElbowAngle: 165,
                participantBSpeed: speed[i] ?? 800
            }
        });
    });
}
