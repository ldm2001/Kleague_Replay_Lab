// 밀기 관측 키 목록과 보정 형식 검사와 관련 자료형 가져오기
import {
    INCIDENT_OBSERVATION_KEYS,
    pushingCalibrationData,
    type InteractionObservationV1,
    type PushingCalibration,
    type PushingFact,
    type PushingFactRule,
    type PushingSkill
} from "@replay/shared-types";
// 배포 밀기 보정 자료 가져오기
import rawCalibration from "./calibration-pushing.json" with { type: "json" };
// 카메라 움직임 미보정 사유와 시점 결합 자료형 가져오기
import { CAMERA, type AgentBound } from "./controller";
// 사실 칸 자료형 가져오기
import type { AgentSlot } from "./memory";
// 밀기 기술 이름별 판단 함수 가져오기
import { PUSHING_SKILL_MAP } from "./skills/pushing";
// 밀기 기억 자료형과 행위자 쪽 측정 키와 원값과 반동 계산 도구 가져오기
import { pushSide, raw, recoil, type PushingMemory } from "./skills/pushing/keys";
// 표본 측정 확인과 연속 구간 분리와 중앙값과 범위와 깊이 착시 확인 도구 가져오기
import { depthSeparated, measured, median, streaks, windowed, type Run } from "./skills/series";
// 결합 시점 자료형 가져오기
import type { AgentView } from "./view";

// 관측 표본의 자료 구조 정의
type Sample = InteractionObservationV1;

// 밀기 행위 방향 표지의 자료 구조 정의
export type PushingDirection = "A_TO_B" | "B_TO_A";

// 밀기 실행 이력 한 단계의 자료 구조 정의
export type PushingStep = Readonly<{
    // 우선순위 순서 1부터의 단계 번호
    step: number;
    // 밀기 사실 이름
    factKey: PushingFact;
    // 밀기 기술 이름
    skill: PushingSkill;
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

// 밀기 실행 결과의 자료 구조 정의
export type PushingRun = Readonly<{
    // 밀기 사실별 칸 기억
    memory: PushingMemory;
    // 우선순위 순서 실행 이력
    trace: readonly PushingStep[];
}>;

// 자동 감지한 밀기 연속 구간 후보의 자료 구조 정의
export type PushingEpisode = Readonly<{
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
    direction: PushingDirection;
    // 연속 구간 시작 시각
    startMs: number;
    // 연속 구간 종료 시각
    endMs: number;
    // 구간 포함 관측 식별자 목록
    observationIds: readonly string[];
    // 확정 방향의 기술 실행 결과
    run: PushingRun;
}>;

// 관측별 후보 대응 값의 자료 구조 정의
type Match = PushingEpisode | "CONFLICT";

// 자동 감지 밀기 동작 가설 사유 정의
const ACTION_REASON = "PUSHING_EPISODE_DETECTED";

// 자동 감지 밀기 방향 가설 사유 정의
const DIRECTION_REASON = "PUSHING_DIRECTION_DETECTED";

// 형식 검사를 통과한 밀기 보정 반환
export function pushingCalibrationFile(v: unknown): PushingCalibration {
    // 형식 위반 밀기 보정 거절
    if (!pushingCalibrationData(v)) throw new Error("PUSHING_CALIBRATION_INVALID");
    // 검사한 밀기 보정 반환
    return v;
}

// 배포 밀기 보정 자료 공개
export const pushingCalibration = pushingCalibrationFile(rawCalibration);

// 밀기 관측 키 순서의 빈 칸 기억 생성
export function pushingMemory(): PushingMemory {
    // 관측 키별 빈 칸 생성
    const slots = Object.fromEntries(
        INCIDENT_OBSERVATION_KEYS.PUSHING_MOTION.map((fact) => [fact, null])
    ) as Record<PushingFact, null>;
    // 고정한 빈 칸 기억 반환
    return Object.freeze(slots);
}

// 빈 칸에만 한 번 기록한 새 밀기 기억 반환
export function pushingMemoryFile(
    memory: PushingMemory,
    fact: PushingFact,
    slot: AgentSlot
): PushingMemory {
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

// 밀기 사실 규칙의 기술과 문턱 호출 결과 반환
function skillSlot<S extends PushingSkill>(
    entry: PushingFactRule<S>,
    view: AgentView,
    memory: PushingMemory
): AgentSlot {
    // 밀기 기술 이름별 판단 함수 호출 결과 반환
    return PUSHING_SKILL_MAP[entry.skill](view, entry.rule, memory);
}

// 결합 결과와 선행 사실 칸과 기술의 밀기 사실 칸 판단 반환
function factSlot(
    fact: PushingFact,
    bound: AgentBound,
    calibration: PushingCalibration,
    memory: PushingMemory
): AgentSlot {
    // 밀기 사실 규칙 참조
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
    // 밀기 기술 판단 반환
    return skillSlot(entry, bound.view, memory);
}

// 결합 시점 전체 표본의 밀기 보정 방사 속도 측정 확인
function compensated(view: AgentView | null): boolean {
    // 결합 시점 없음과 빈 표본 목록의 미보정 반환
    if (view === null || view.samples.length === 0) return false;
    // 행위자 쪽 밀기 측정 키 대응 참조
    const keys = pushSide(view.actorSide);
    // 보정 방사 속도 키 목록 생성
    const radial = [...keys.actorWristRadial, keys.targetRadial];
    // 모든 표본의 보정 방사 속도 측정 여부 반환
    return view.samples.every((sample) => measured(sample, radial));
}

// 보정 우선순위 순서의 밀기 사실 칸 판단과 기억 기록과 실행 이력 반환
export function pushingSession(
    bound: AgentBound,
    calibration: PushingCalibration = pushingCalibration
): PushingRun {
    // 보정 우선순위 오름차순 밀기 사실 목록 생성
    const order = [...INCIDENT_OBSERVATION_KEYS.PUSHING_MOTION].sort(
        (x, y) => calibration.facts[x].priority - calibration.facts[y].priority
    );
    // 결합 시점 보정 방사 속도 측정 여부의 미보정 사유 목록 생성
    const camera = compensated(bound.view) ? [] : [CAMERA];
    // 사실별 판단과 기억 기록과 이력 추가 결과 반환
    return order.reduce<PushingRun>(
        (done, fact, index) => {
            // 밀기 사실 칸 판단 생성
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
                memory: pushingMemoryFile(done.memory, fact, stored),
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
        { memory: pushingMemory(), trace: [] }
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

// 양방향 모호 판별용 동작과 상대 방향 신전 동시 확인
function directionalRun(run: PushingRun): boolean {
    // 동작 관측과 상대 방향 신전의 모두 확인 상태 반환
    return (
        run.memory.actionObserved?.state === "CONFIRMED" &&
        run.memory.extensionTowardOpponent?.state === "CONFIRMED"
    );
}

// 가림 붕괴와 좌우 팔 뒤바뀜을 제외한 유효 팔꿈치 신전량과 최고 각도 계산
function cleanExtension(
    samples: readonly Sample[],
    key: string
): Readonly<{ gain: number; peak: number }> | null {
    // 앞선 유효 각도와 최솟값과 최대 증가량과 최고 각도 보관
    let prev: Readonly<{ angle: number; ts: number }> | null = null;
    let floor: number | null = null;
    let gain: number | null = null;
    let peak = 0;
    // 표본별 해부학 범위와 단일 프레임 급변을 거른 신전량 갱신
    for (const sample of samples) {
        const angle = raw(sample, key);
        if (angle === null || angle < 35 || angle > 180) continue;
        const ts = sample.frame.timestampMs;
        if (prev !== null && ts - prev.ts <= 150 && Math.abs(angle - prev.angle) > 75) continue;
        if (floor !== null) {
            const delta = angle - floor;
            if (gain === null || delta > gain) gain = delta;
        }
        floor = floor === null ? angle : Math.min(floor, angle);
        if (angle > peak) peak = angle;
        prev = { angle, ts };
    }
    // 유효 신전량 없음의 빈 값과 계산 결과 반환
    return gain === null ? null : { gain, peak };
}

// 판본 3 실측 영상의 선수 키 대비 접촉과 유효 신전과 추격·지터·깊이 착시 차단 확인
function plausiblePushing(
    episode: Run,
    run: PushingRun,
    actorSide: AgentView["actorSide"],
    calibration: PushingCalibration
): boolean {
    // 피치 보정 지면 거리가 2미터 넘게 떨어진 2D 깊이 착시 차단
    if (depthSeparated(episode.samples)) return false;
    // 선수 상자 높이 측정 표본 선별과 구판 합성 표본 유지
    const heights = episode.samples.flatMap((sample) => {
        const a = raw(sample, "aBoxHeight");
        const b = raw(sample, "bBoxHeight");
        return a !== null && b !== null && a > 0 && b > 0 ? [{ sample, avg: (a + b) / 2 }] : [];
    });
    if (heights.length < Math.ceil(episode.samples.length * 0.6)) return true;
    const touch = run.memory.bodyContact;
    if (!touch || touch.startMs === null || touch.endMs === null) return false;
    const keys = pushSide(actorSide);
    const contact = windowed(episode.samples, { startMs: touch.startMs, endMs: touch.endMs });
    // 선수 키 대비 손목 밀착과 상자 근접 프레임 수 확인
    const closeFrames = contact.filter((sample) => {
        const a = raw(sample, "aBoxHeight");
        const b = raw(sample, "bBoxHeight");
        const gap = raw(sample, keys.gap);
        if (a === null || b === null || a <= 0 || b <= 0 || gap === null) return false;
        const avg = (a + b) / 2;
        const wrists = keys.actorWrists.flatMap((key) => raw(sample, key) ?? []);
        return wrists.length > 0 && Math.min(...wrists) / avg <= 0.18 && gap / avg <= 0.12;
    }).length;
    if (closeFrames < 2) return false;
    // 가림 붕괴와 좌우 키포인트 뒤바뀜 없는 실제 팔 뻗음 확인
    const extendRule = calibration.facts.extensionTowardOpponent.rule;
    const extended = keys.actorElbows.some((key) => {
        const ext = cleanExtension(contact, key);
        return ext !== null && ext.gain >= extendRule.confirmExtendDeg && ext.peak >= 125;
    });
    if (!extended) return false;
    // 접촉 전 기준 구간 대비 이미 달아나는 추격과 기준 없는 1프레임 기울기 지터 차단
    const motionRule = calibration.facts.opponentMotionChanged.rule;
    const preSamples = episode.samples.filter((s) => s.frame.timestampMs < touch.startMs!);
    const baseSamples = windowed(episode.samples, {
        startMs: episode.startMs,
        endMs: touch.startMs
    });
    const postSamples = windowed(episode.samples, {
        startMs: touch.startMs,
        endMs: Math.min(episode.endMs, touch.endMs + motionRule.postWindowMs)
    });
    const baseRecoil = median(baseSamples.flatMap((s) => recoil(s, keys) ?? []));
    const postRecoils = postSamples.flatMap((s) => recoil(s, keys) ?? []);
    const baseTilt = median(baseSamples.flatMap((s) => raw(s, keys.targetTilt) ?? []));
    const postTilts = postSamples.flatMap((s) => raw(s, keys.targetTilt) ?? []);
    const recoilDelta =
        baseRecoil !== null && postRecoils.length > 0
            ? Math.max(...postRecoils) - baseRecoil
            : null;
    const tiltDelta =
        baseTilt !== null && postTilts.length > 0 ? Math.max(...postTilts) - baseTilt : null;
    if (
        baseRecoil !== null &&
        baseRecoil >= 0.8 &&
        (tiltDelta === null || tiltDelta < motionRule.confirmLeanDeg)
    ) {
        return false;
    }
    if (
        preSamples.length === 0 &&
        (recoilDelta === null || recoilDelta < motionRule.confirmRecoil)
    ) {
        return false;
    }
    return true;
}

// 단방향 확정 밀기의 실제 신체 접촉과 상대 움직임 변화와 실측 타당성 확인
function verifiedRun(
    episode: Run,
    run: PushingRun,
    actorSide: AgentView["actorSide"],
    calibration: PushingCalibration
): boolean {
    // 상대 움직임 변화 없는 단순 팔 흔들기 오탐 차단
    if (
        run.memory.bodyContact?.state !== "CONFIRMED" ||
        run.memory.opponentMotionChanged?.state !== "CONFIRMED"
    ) {
        return false;
    }
    // 판본 3 실측 표본의 선수 키 대비 접촉과 신전과 추격 오탐 차단 반환
    return plausiblePushing(episode, run, actorSide, calibration);
}

// 연속 구간의 양방향 검사로 유일하게 확정된 밀기 후보 반환
function episodeCandidate(
    episode: Run,
    calibration: PushingCalibration
): PushingEpisode | null {
    // 첫 표본 참조
    const first = episode.samples[0];
    // 빈 구간과 중복 시각 구간의 빈 값 반환
    if (first === undefined || !uniqueFrames(episode.samples)) return null;
    // 첫째 참여자 행위자 방향 실행 결과 생성
    const runA = pushingSession(
        { view: directionView(episode, first, "A"), reasons: [] },
        calibration
    );
    // 둘째 참여자 행위자 방향 실행 결과 생성
    const runB = pushingSession(
        { view: directionView(episode, first, "B"), reasons: [] },
        calibration
    );
    // 양방향 동작과 신전 동시 확인 여부 계산
    const okA = directionalRun(runA);
    const okB = directionalRun(runB);
    // 양쪽 동시 확인 모호 구간과 양쪽 미확인의 빈 값 반환
    if (okA === okB) return null;
    // 선택 방향의 실제 접촉과 상대 움직임 변화와 실측 타당성 확인
    const actorSide: AgentView["actorSide"] = okA ? "A" : "B";
    const chosen = okA ? runA : runB;
    if (!verifiedRun(episode, chosen, actorSide, calibration)) return null;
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

// 관측 목록의 연속 구간별 유일 방향 밀기 후보 목록 반환
export function pushingEpisodes(
    observations: readonly Sample[],
    calibration: PushingCalibration = pushingCalibration
): readonly PushingEpisode[] {
    // 감지한 밀기 후보 목록 보관 공간 생성
    const found: PushingEpisode[] = [];
    // 참여자 쌍별 연속 구간 검사
    for (const group of pairGroups(observations)) {
        // 최대 간격 이내 연속 구간별 밀기 후보 확인
        for (const episode of streaks(group, () => true)) {
            // 유일 방향 밀기 후보 참조
            const hit = episodeCandidate(episode, calibration);
            // 확정 후보만 목록 추가
            if (hit !== null) found.push(hit);
        }
    }
    // 감지한 밀기 후보 목록 반환
    return found;
}

// 관측 식별자별 유일 감지 밀기 후보 대응 생성
function episodeIndex(episodes: readonly PushingEpisode[]): ReadonlyMap<string, Match> {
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

// 유일 감지 밀기 후보에 속한 미확인 관측에 가설을 보강한 사본 목록 반환
export function annotatedPushingObservations(
    observations: readonly Sample[],
    calibration: PushingCalibration = pushingCalibration
): readonly Sample[] {
    // 감지한 밀기 후보의 관측 식별자별 대응 생성
    const matches = episodeIndex(pushingEpisodes(observations, calibration));
    // 후보 없음의 원본 목록 반환
    if (matches.size === 0) return observations;
    // 보정 방법 사본 생성
    const method = { id: calibration.method.id, version: calibration.method.version };
    // 관측별 조건 충족 사본 보강과 미충족 원본 유지 반환
    return observations.map((obs) => {
        // 관측에 대응한 밀기 후보 참조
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
        // 밀기 동작과 방향 가설을 보강한 관측 사본 반환
        return {
            ...obs,
            actionType: {
                state: "HYPOTHESIS",
                value: "PUSHING_MOTION",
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
