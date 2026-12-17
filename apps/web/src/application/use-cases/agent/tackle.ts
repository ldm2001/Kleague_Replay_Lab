// 태클 관측 키 목록과 보정 형식 검사와 관련 자료형 가져오기
import {
    INCIDENT_OBSERVATION_KEYS,
    tackleCalibrationData,
    type InteractionObservationV1,
    type TackleCalibration,
    type TackleFact,
    type TackleFactRule,
    type TackleSkill
} from "@replay/shared-types";
// 배포 태클 보정 자료 가져오기
import rawCalibration from "./calibration-tackle.json" with { type: "json" };
// 카메라 움직임 미보정 사유와 시점 결합 자료형 가져오기
import { CAMERA, type AgentBound } from "./controller";
// 사실 칸 자료형 가져오기
import type { AgentSlot } from "./memory";
// 표본 측정 확인과 연속 구간 분리와 깊이 착시 확인 도구 가져오기
import { depthSeparated, measured, streaks, type Run } from "./skills/series";
// 태클 기술 이름별 판단 함수 가져오기
import { TACKLE_SKILLS } from "./skills/tackle";
// 태클 기억 자료형과 행위자 쪽 측정 키 대응과 미보정 확인 도구 가져오기
import { tackleSide, uncompensated, type TackleMemory } from "./skills/tackle/keys";
// 결합 시점 자료형 가져오기
import type { AgentView } from "./view";

// 관측 표본의 자료 구조 정의
type Sample = InteractionObservationV1;

// 태클 행위 방향 표지의 자료 구조 정의
export type TackleDirection = "A_TO_B" | "B_TO_A";

// 태클 실행 이력 한 단계의 자료 구조 정의
export type TackleStep = Readonly<{
    // 우선순위 순서 1부터의 단계 번호
    step: number;
    // 태클 사실 이름
    factKey: TackleFact;
    // 태클 기술 이름
    skill: TackleSkill;
    // 판단 상태
    state: "CONFIRMED" | "REFUTED" | "UNKNOWN";
    // 이력 사유 목록
    reasons: readonly string[];
    // 결정 구간 시작 시각
    startMs: number | null;
    // 결정 구간 종료 시각
    endMs: number | null;
    // 결정 구간 표본 프레임 시각 목록
    frames: readonly number[];
    // 판단에 쓴 측정값
    measure: number | null;
    // 행위자에서 대상 방향 표지
    direction: "ACTOR_TO_TARGET" | null;
}>;

// 태클 실행 결과의 자료 구조 정의
export type TackleRun = Readonly<{
    // 태클 사실별 칸 기억
    memory: TackleMemory;
    // 우선순위 순서 실행 이력
    trace: readonly TackleStep[];
}>;

// 자동 감지한 태클 연속 구간 후보의 자료 구조 정의
export type TackleEpisode = Readonly<{
    // 일반 후보 식별자
    candidateId: string;
    // 영상 구간 식별자
    segmentId: string;
    // 참여자 연속 구간 식별자
    continuityId: number;
    // 행위자 추적 식별자
    actorTrackId: string;
    // 대상 추적 식별자
    targetTrackId: string;
    // 감지한 행위 방향
    direction: TackleDirection;
    // 연속 구간 시작 시각
    startMs: number;
    // 연속 구간 종료 시각
    endMs: number;
    // 구간 포함 관측 식별자 목록
    observationIds: readonly string[];
    // 확정 방향의 기술 실행 결과
    run: TackleRun;
}>;

// 관측별 후보 대응 값의 자료 구조 정의
type Match = TackleEpisode | "CONFLICT";

// 자동 감지 태클 동작 가설 사유 정의
const ACTION_REASON = "TACKLE_EPISODE_DETECTED";

// 자동 감지 태클 방향 가설 사유 정의
const DIRECTION_REASON = "TACKLE_DIRECTION_DETECTED";

// 형식 검사를 통과한 태클 보정 반환
export function tackleCalibrationFile(v: unknown): TackleCalibration {
    // 형식 위반 태클 보정 거절
    if (!tackleCalibrationData(v)) throw new Error("TACKLE_CALIBRATION_INVALID");
    // 검사한 태클 보정 반환
    return v;
}

// 배포 태클 보정 자료 공개
export const tackleCalibration = tackleCalibrationFile(rawCalibration);

// 태클 관측 키 순서의 빈 칸 기억 생성
export function tackleMemory(): TackleMemory {
    // 관측 키별 빈 칸 생성
    const slots = Object.fromEntries(
        INCIDENT_OBSERVATION_KEYS.TACKLE_MOTION.map((fact) => [fact, null])
    ) as Record<TackleFact, null>;
    // 고정한 빈 칸 기억 반환
    return Object.freeze(slots);
}

// 빈 칸에만 한 번 기록한 새 태클 기억 반환
export function tackleMemoryFile(
    memory: TackleMemory,
    fact: TackleFact,
    slot: AgentSlot
): TackleMemory {
    // 이미 채운 칸의 두 번째 기록 거절
    if (memory[fact] !== null) throw new Error("AGENT_MEMORY_CONFLICT");
    // 기록한 칸을 담은 고정 기억 반환
    return Object.freeze({ ...memory, [fact]: slot });
}

// 사유 목록의 미확인 칸 생성
function pending(reasons: readonly string[]): AgentSlot {
    // 구간과 표본 시각 없는 미확인 칸 반환
    return {
        state: "UNKNOWN",
        reasons: [...reasons],
        startMs: null,
        endMs: null,
        frames: [],
        measure: null,
        direction: null
    };
}

// 태클 사실 규칙의 기술과 문턱 호출 결과 반환
function skillSlot<S extends TackleSkill>(
    entry: TackleFactRule<S>,
    view: AgentView,
    memory: TackleMemory
): AgentSlot {
    // 태클 기술 이름별 판단 함수 호출 결과 반환
    return TACKLE_SKILLS[entry.skill](view, entry.rule, memory);
}

// 결합 결과와 선행 사실 칸과 기술의 태클 사실 칸 판단 반환
function factSlot(
    fact: TackleFact,
    bound: AgentBound,
    calibration: TackleCalibration,
    memory: TackleMemory
): AgentSlot {
    // 태클 사실 규칙 참조
    const entry = calibration.facts[fact];
    // 결합 실패의 결합 사유 미확인 반환
    if (bound.view === null) return pending(bound.reasons);
    // 선행 사실 칸 목록 생성
    const needs = entry.requires.map((name) => memory[name]);
    // 선행 반박의 선행 반박 미확인 반환
    if (needs.some((slot) => slot?.state === "REFUTED")) return pending(["PREREQUISITE_REFUTED"]);
    // 선행 미확인의 선행 미확인 반환
    if (needs.some((slot) => slot?.state !== "CONFIRMED")) {
        // 선행 미확인 칸 반환
        return pending(["PREREQUISITE_UNKNOWN"]);
    }
    // 태클 기술 판단 반환
    return skillSlot(entry, bound.view, memory);
}

// 결합 시점 전체 표본의 태클 카메라 보정 측정 확인
function compensated(view: AgentView | null): boolean {
    // 결합 시점 없음과 빈 표본 목록의 미보정 반환
    if (view === null || view.samples.length === 0) return false;
    // 행위자 쪽 태클 측정 키 대응 참조
    const keys = tackleSide(view.actorSide);
    // 카메라 보정 의존 측정 키 목록 생성
    const motion = [keys.targetCompSpeed, keys.actorBallApproach, keys.ballSpeed, keys.ballTurn];
    // 비보정 좌표계 또는 카메라 사유 누락의 미보정 반환
    if (uncompensated(view.samples, motion)) return false;
    // 모든 표본의 대상 카메라 보정 속도 측정 여부 반환
    return view.samples.every((sample) => measured(sample, [keys.targetCompSpeed]));
}

// 보정 우선순위 순서의 태클 사실 칸 판단과 기억 기록과 실행 이력 반환
export function tackleSession(
    bound: AgentBound,
    calibration: TackleCalibration = tackleCalibration
): TackleRun {
    // 보정 우선순위 오름차순 태클 사실 목록 생성
    const order = [...INCIDENT_OBSERVATION_KEYS.TACKLE_MOTION].sort(
        (x, y) => calibration.facts[x].priority - calibration.facts[y].priority
    );
    // 결합 시점 카메라 보정 측정 여부의 미보정 사유 목록 생성
    const camera = compensated(bound.view) ? [] : [CAMERA];
    // 사실별 판단과 기억 기록과 이력 추가 결과 반환
    return order.reduce<TackleRun>(
        (done, fact, index) => {
            // 태클 사실 칸 판단 생성
            const slot = factSlot(fact, bound, calibration, done.memory);
            // 중복 없이 미보정 사유를 더한 사유 목록 생성
            const reasons =
                camera.length === 0 || slot.reasons.includes(CAMERA)
                    ? [...slot.reasons]
                    : [...slot.reasons, ...camera];
            // 미확인 칸 사유 보강과 결정 칸 그대로의 저장 칸 생성
            const stored = slot.state === "UNKNOWN" ? { ...slot, reasons } : slot;
            // 기록한 기억과 추가한 이력 반환
            return {
                memory: tackleMemoryFile(done.memory, fact, stored),
                trace: [
                    ...done.trace,
                    {
                        step: index + 1,
                        factKey: fact,
                        skill: calibration.facts[fact].skill,
                        state: stored.state,
                        reasons: stored.state === "UNKNOWN" ? reasons : [...camera],
                        startMs: stored.startMs,
                        endMs: stored.endMs,
                        frames: stored.frames,
                        measure: stored.measure,
                        direction: stored.direction
                    }
                ]
            };
        },
        { memory: tackleMemory(), trace: [] }
    );
}

// 후보와 참여자 쌍과 구간과 연속 구간 묶음 키 생성
function pairKey(sample: Sample): string {
    // 묶음 기준 다섯 필드의 직렬화 문자열 반환
    return JSON.stringify([
        sample.candidateId,
        sample.participantA.trackId,
        sample.participantB.trackId,
        sample.participantA.segmentId,
        sample.participantA.continuityId
    ]);
}

// 관측 목록의 참여자 쌍별 프레임 시각 순 묶음 목록 생성
function pairGroups(observations: readonly Sample[]): readonly (readonly Sample[])[] {
    // 묶음 키별 표본 목록 보관 공간 생성
    const buckets = new Map<string, Sample[]>();
    // 관측별 묶음 키 배정
    for (const sample of observations) {
        // 관측 묶음 키 참조
        const key = pairKey(sample);
        // 기존 표본 목록 참조
        const list = buckets.get(key);
        // 기존 목록 추가와 새 목록 등록 분기
        if (list !== undefined) {
            // 기존 묶음에 표본 추가
            list.push(sample);
        } else {
            // 새 묶음 생성과 등록
            buckets.set(key, [sample]);
        }
    }
    // 묶음별 프레임 시각 오름차순 정렬 목록 반환
    return [...buckets.values()].map((list) =>
        [...list].sort((x, y) => x.frame.timestampMs - y.frame.timestampMs)
    );
}

// 구간 표본의 중복 없는 프레임 시각 확인
function uniqueFrames(samples: readonly Sample[]): boolean {
    // 고유 프레임 시각 수와 표본 수 일치 여부 반환
    return new Set(samples.map((s) => s.frame.timestampMs)).size === samples.length;
}

// 연속 구간과 후보 행위자 쪽의 결합 시점 생성
function directionView(
    episode: Run,
    first: Sample,
    actorSide: AgentView["actorSide"]
): AgentView {
    // 후보 행위자 쪽 고정 결합 시점 반환
    return {
        candidateId: first.candidateId,
        continuityId: first.participantA.continuityId,
        segmentId: first.participantA.segmentId,
        actorSide,
        samples: episode.samples,
        startMs: episode.startMs,
        endMs: episode.endMs
    };
}

// 양방향 모호 판별용 태클 동작과 다리 신전 또는 접촉 확인
function directionalRun(run: TackleRun): boolean {
    // 동작 관측 확인과 다리 신전 또는 상대 접촉 또는 공 접촉 확인 여부 반환
    return (
        run.memory.actionObserved?.state === "CONFIRMED" &&
        (run.memory.legExtended?.state === "CONFIRMED" ||
            run.memory.opponentContact?.state === "CONFIRMED" ||
            run.memory.ballContact?.state === "CONFIRMED")
    );
}

// 측정 상태 유한 원값 추출
function measureValue(sample: Sample, key: string): number | null {
    const entry = sample.measurements[key];
    return entry?.state === "MEASURED" &&
        typeof entry.value === "number" &&
        Number.isFinite(entry.value)
        ? entry.value
        : null;
}

// 단방향 확정 태클의 실제 접촉과 태클 자세와 활동성 및 피치 지면 거리 확인
function verifiedRun(
    episode: Run,
    run: TackleRun,
    actorSide: AgentView["actorSide"]
): boolean {
    // 피치 보정 지면 거리가 2미터 넘게 떨어진 2D 깊이 착시 차단
    if (depthSeparated(episode.samples)) return false;
    // 단순 직립 보행의 편 무릎 오탐 차단을 위한 접촉과 태클 자세 동시 확인
    const contact =
        run.memory.opponentContact?.state === "CONFIRMED" ||
        run.memory.ballContact?.state === "CONFIRMED";
    const intent =
        run.memory.footRaised?.state === "CONFIRMED" ||
        run.memory.challengingForBall?.state === "CONFIRMED";
    if (!contact || !intent) return false;
    // 공 경합 또는 공 접촉 확인 구간의 통과 반환
    if (
        run.memory.ballContact?.state === "CONFIRMED" ||
        run.memory.challengingForBall?.state === "CONFIRMED"
    ) {
        return true;
    }
    // 판본 3 실측 표본에서 저속 직립 보행 오탐 차단을 위한 기울기와 활동 속도 확인
    const heights = episode.samples.flatMap((sample) => {
        const a = measureValue(sample, "aBoxHeight");
        const b = measureValue(sample, "bBoxHeight");
        return a !== null && b !== null && a > 0 && b > 0 ? [{ sample, avg: (a + b) / 2 }] : [];
    });
    if (heights.length < Math.ceil(episode.samples.length * 0.6)) return true;
    const tiltKey = actorSide === "A" ? "aTorsoTiltAngle" : "bTorsoTiltAngle";
    const targetComp =
        actorSide === "A" ? "participantBCompensatedSpeed" : "participantACompensatedSpeed";
    const targetRaw = actorSide === "A" ? "participantBSpeed" : "participantASpeed";
    const tilts = heights.flatMap(({ sample }) => {
        const val = measureValue(sample, tiltKey);
        return val !== null ? [val] : [];
    });
    const peakTilt = tilts.length > 0 ? Math.max(...tilts) : 0;
    if (peakTilt >= 25) return true;
    const speedRatios = heights.flatMap(({ sample, avg }) => {
        const speed = measureValue(sample, targetComp) ?? measureValue(sample, targetRaw);
        return speed !== null ? [speed / avg] : [];
    });
    const peakRatio = speedRatios.length > 0 ? Math.max(...speedRatios) : 0;
    return peakRatio >= 0.75;
}

// 연속 구간의 양방향 검사로 유일하게 확정된 태클 후보 반환
function episodeCandidate(
    episode: Run,
    calibration: TackleCalibration
): TackleEpisode | null {
    // 첫 표본 참조
    const first = episode.samples[0];
    // 빈 구간과 중복 시각 구간의 빈 값 반환
    if (first === undefined || !uniqueFrames(episode.samples)) return null;
    // 첫째 참여자 행위자 방향 실행 결과 생성
    const runA = tackleSession(
        { view: directionView(episode, first, "A"), reasons: [] },
        calibration
    );
    // 둘째 참여자 행위자 방향 실행 결과 생성
    const runB = tackleSession(
        { view: directionView(episode, first, "B"), reasons: [] },
        calibration
    );
    // 양방향 태클 핵심 사실 확인 여부 계산
    const okA = directionalRun(runA);
    const okB = directionalRun(runB);
    // 양쪽 동시 경합 구간과 양쪽 미확인의 빈 값 반환
    if (okA === okB) return null;
    // 선택 방향의 실제 접촉과 태클 자세와 활동성 확인
    const actorSide: AgentView["actorSide"] = okA ? "A" : "B";
    const chosen = okA ? runA : runB;
    if (!verifiedRun(episode, chosen, actorSide)) return null;
    // 유일 확정 방향과 행위자와 대상 추적 식별자와 실행 결과 반환
    return {
        candidateId: first.candidateId,
        segmentId: first.participantA.segmentId,
        continuityId: first.participantA.continuityId,
        actorTrackId: okA ? first.participantA.trackId : first.participantB.trackId,
        targetTrackId: okA ? first.participantB.trackId : first.participantA.trackId,
        direction: okA ? "A_TO_B" : "B_TO_A",
        startMs: episode.startMs,
        endMs: episode.endMs,
        observationIds: episode.samples.map((s) => s.observationId),
        run: okA ? runA : runB
    };
}

// 관측 목록의 연속 구간별 유일 방향 태클 후보 목록 반환
export function tackleEpisodes(
    observations: readonly Sample[],
    calibration: TackleCalibration = tackleCalibration
): readonly TackleEpisode[] {
    // 감지한 태클 후보 목록 보관 공간 생성
    const found: TackleEpisode[] = [];
    // 참여자 쌍별 연속 구간 검사
    for (const group of pairGroups(observations)) {
        // 최대 간격 이내 연속 구간별 태클 후보 확인
        for (const episode of streaks(group, () => true)) {
            // 유일 방향 태클 후보 참조
            const hit = episodeCandidate(episode, calibration);
            // 확정 후보만 목록 추가
            if (hit !== null) found.push(hit);
        }
    }
    // 감지한 태클 후보 목록 반환
    return found;
}

// 관측 식별자별 유일 감지 태클 후보 대응 생성
function episodeIndex(episodes: readonly TackleEpisode[]): ReadonlyMap<string, Match> {
    // 관측 식별자별 대응 보관 공간 생성
    const index = new Map<string, Match>();
    // 후보별 포함 관측 식별자 등록
    for (const episode of episodes) {
        // 관측 식별자별 중복 여부 확인과 등록
        for (const id of episode.observationIds) {
            // 중복 관측 식별자의 충돌 표시와 최초 등록 분기
            index.set(id, index.has(id) ? "CONFLICT" : episode);
        }
    }
    // 관측 식별자별 대응 반환
    return index;
}

// 유일 감지 태클 후보에 속한 미확인 관측에 가설을 보강한 사본 목록 반환
export function annotatedTackleObservations(
    observations: readonly Sample[],
    calibration: TackleCalibration = tackleCalibration
): readonly Sample[] {
    // 감지한 태클 후보의 관측 식별자별 대응 생성
    const matches = episodeIndex(tackleEpisodes(observations, calibration));
    // 후보 없음의 원본 목록 반환
    if (matches.size === 0) return observations;
    // 보정 방법 사본 생성
    const method = { id: calibration.method.id, version: calibration.method.version };
    // 관측별 조건 충족 사본 보강과 미충족 원본 유지 반환
    return observations.map((obs) => {
        // 관측에 대응한 태클 후보 참조
        const match = matches.get(obs.observationId);
        // 후보 없음과 충돌과 기존 가설 관측의 원본 유지 반환
        if (
            match === undefined ||
            match === "CONFLICT" ||
            obs.actionType.state !== "UNKNOWN" ||
            obs.direction.state !== "UNKNOWN"
        ) {
            // 원본 관측 반환
            return obs;
        }
        // 태클 동작과 방향 가설을 보강한 관측 사본 반환
        return {
            ...obs,
            actionType: {
                state: "HYPOTHESIS",
                value: "TACKLE_MOTION",
                reasons: [ACTION_REASON],
                method: { ...method },
                observationIds: [obs.observationId]
            },
            direction: {
                state: "HYPOTHESIS",
                value: match.direction,
                reasons: [DIRECTION_REASON],
                method: { ...method },
                observationIds: [obs.observationId]
            }
        };
    });
}
