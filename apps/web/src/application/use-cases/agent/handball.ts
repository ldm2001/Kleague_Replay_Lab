// 핸드볼 관측 키 목록과 보정 형식 검사와 관련 자료형 가져오기
import {
    INCIDENT_OBSERVATION_KEYS,
    handballCalibrationData,
    type BallArmObservationV1,
    type HandballCalibration,
    type HandballFact,
    type HandballFactRule,
    type HandballSkill
} from "@replay/shared-types";
// 배포 핸드볼 보정 자료 가져오기
import rawCalibration from "./calibration-handball.json" with { type: "json" };
// 카메라 움직임 미보정 사유 가져오기
import { CAMERA } from "./controller";
// 사실 칸 자료형 가져오기
import type { AgentSlot } from "./memory";
// 핸드볼 기술 이름별 판단 함수 가져오기
import { HANDBALL_SKILLS } from "./skills/handball";
// 핸드볼 시점과 기억 자료형 가져오기
import type { BallArmView, HandballMemory } from "./skills/handball/keys";

// 단일 인물 공 관측 표본의 자료 구조 정의
type Sample = BallArmObservationV1;

// 핸드볼 시점 결합 결과의 자료 구조 정의
export type HandballBound = Readonly<{
    // 결합 시점 또는 결합 실패의 빈 값
    view: BallArmView | null;
    // 결합 실패 사유 목록
    reasons: readonly string[];
}>;

// 핸드볼 실행 이력 한 단계의 자료 구조 정의
export type HandballStep = Readonly<{
    // 우선순위 순서 1부터의 단계 번호
    step: number;
    // 핸드볼 사실 이름
    factKey: HandballFact;
    // 핸드볼 기술 이름
    skill: HandballSkill;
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
    // 단일 행위자 방향 표지 없음
    direction: null;
}>;

// 핸드볼 실행 결과의 자료 구조 정의
export type HandballRun = Readonly<{
    // 핸드볼 사실별 칸 기억
    memory: HandballMemory;
    // 우선순위 순서 실행 이력
    trace: readonly HandballStep[];
}>;

// 자동 감지한 핸드볼 연속 구간 후보의 자료 구조 정의
export type HandballEpisode = Readonly<{
    // 일반 후보 식별자
    candidateId: string;
    // 영상 구간 식별자
    segmentId: string;
    // 참여자 연속 구간 식별자
    continuityId: number;
    // 행위자 추적 식별자
    actorTrackId: string;
    // 연속 구간 시작 시각
    startMs: number;
    // 연속 구간 종료 시각
    endMs: number;
    // 구간 포함 관측 식별자 목록
    observationIds: readonly string[];
    // 기술 실행 결과
    run: HandballRun;
}>;

// 연속 구간의 자료 구조 정의
type Run = Readonly<{
    // 프레임 시각 순 구간 표본
    samples: readonly Sample[];
    // 첫 표본 프레임 시각
    startMs: number;
    // 마지막 표본 프레임 시각
    endMs: number;
}>;

// 조립 중인 연속 구간의 자료 구조 정의
type Open = { samples: Sample[]; startMs: number; endMs: number };

// 관측별 후보 대응 값의 자료 구조 정의
type Match = HandballEpisode | "CONFLICT";

// 자동 감지 핸드볼 동작 가설 사유 정의
const ACTION_REASON = "HANDBALL_EPISODE_DETECTED";

// 형식 검사를 통과한 핸드볼 보정 반환
export function handballCalibrationFile(v: unknown): HandballCalibration {
    // 형식 위반 핸드볼 보정 거절
    if (!handballCalibrationData(v)) throw new Error("HANDBALL_CALIBRATION_INVALID");
    // 검사한 핸드볼 보정 반환
    return v;
}

// 배포 핸드볼 보정 자료 공개
export const handballCalibration = handballCalibrationFile(rawCalibration);

// 핸드볼 관측 키 순서의 빈 칸 기억 생성
export function handballMemory(): HandballMemory {
    // 관측 키별 빈 칸 생성
    const slots = Object.fromEntries(
        INCIDENT_OBSERVATION_KEYS.HAND_ARM_BALL_CONTACT.map((fact) => [fact, null])
    ) as Record<HandballFact, null>;
    // 고정한 빈 칸 기억 반환
    return Object.freeze(slots);
}

// 빈 칸에만 한 번 기록한 새 핸드볼 기억 반환
export function handballMemoryFile(
    memory: HandballMemory,
    fact: HandballFact,
    slot: AgentSlot
): HandballMemory {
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

// 핸드볼 사실 규칙의 기술과 문턱 호출 결과 반환
function skillSlot<S extends HandballSkill>(
    entry: HandballFactRule<S>,
    view: BallArmView,
    memory: HandballMemory
): AgentSlot {
    // 핸드볼 기술 이름별 판단 함수 호출 결과 반환
    return HANDBALL_SKILLS[entry.skill](view, entry.rule, memory);
}

// 결합 결과와 선행 사실 칸과 기술의 핸드볼 사실 칸 판단 반환
function factSlot(
    fact: HandballFact,
    bound: HandballBound,
    calibration: HandballCalibration,
    memory: HandballMemory
): AgentSlot {
    // 핸드볼 사실 규칙 참조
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
    // 핸드볼 기술 판단 반환
    return skillSlot(entry, bound.view, memory);
}

// 결합 시점 전체 표본의 카메라 보정 좌표계 여부 확인
function compensated(view: BallArmView | null): boolean {
    // 결합 시점 없음과 빈 표본 목록의 미보정 반환
    if (view === null || view.samples.length === 0) return false;
    // 모든 표본의 카메라 보정 좌표계 일치 여부 반환
    return view.samples.every(
        (sample) => sample.coordinateSpace === "SOURCE_IMAGE_PIXELS_WITH_CAMERA_COMPENSATION"
    );
}

// 보정 우선순위 순서의 핸드볼 사실 칸 판단과 기억 기록과 실행 이력 반환
export function handballSession(
    bound: HandballBound,
    calibration: HandballCalibration = handballCalibration
): HandballRun {
    // 보정 우선순위 오름차순 핸드볼 사실 목록 생성
    const order = [...INCIDENT_OBSERVATION_KEYS.HAND_ARM_BALL_CONTACT].sort(
        (x, y) => calibration.facts[x].priority - calibration.facts[y].priority
    );
    // 결합 시점 카메라 보정 여부의 미보정 사유 목록 생성
    const camera = compensated(bound.view) ? [] : [CAMERA];
    // 사실별 판단과 기억 기록과 이력 추가 결과 반환
    return order.reduce<HandballRun>(
        (done, fact, index) => {
            // 핸드볼 사실 칸 판단 생성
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
                memory: handballMemoryFile(done.memory, fact, stored),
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
                        direction: null
                    }
                ]
            };
        },
        { memory: handballMemory(), trace: [] }
    );
}

// 후보와 단일 참여자 트랙과 구간과 연속 구간 묶음 키 생성
function actorKey(sample: Sample): string {
    // 묶음 기준 네 필드의 직렬화 문자열 반환
    return JSON.stringify([
        sample.candidateId,
        sample.participant.trackId,
        sample.participant.segmentId,
        sample.participant.continuityId
    ]);
}

// 관측 목록의 단일 참여자별 프레임 시각 순 묶음 목록 생성
function actorGroups(observations: readonly Sample[]): readonly (readonly Sample[])[] {
    // 묶음 키별 표본 목록 보관 공간 생성
    const buckets = new Map<string, Sample[]>();
    // 관측별 묶음 키 배정
    for (const sample of observations) {
        // 관측 묶음 키 참조
        const key = actorKey(sample);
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

// 최대 간격 이내로 이어진 단일 참여자 연속 구간 목록 생성
function streaks(samples: readonly Sample[]): readonly Run[] {
    // 첫 표본의 연속 관측 최대 간격 참조
    const limit = samples[0]?.method.maxGapMs ?? null;
    // 연속 구간 목록 보관 공간 생성
    const found: Open[] = [];
    // 현재 열린 연속 구간 보관
    let open: Open | null = null;
    // 표본별 시간 간격 기준 연속 구간 분리
    for (const sample of samples) {
        // 표본 프레임 시각 참조
        const time = sample.frame.timestampMs;
        // 최대 간격 이내 연장과 새 구간 시작 분기
        if (open !== null && limit !== null && time - open.endMs <= limit) {
            // 기존 연속 구간에 표본 추가
            open.samples.push(sample);
            // 연속 구간 종료 시각 갱신
            open.endMs = time;
        } else {
            // 새 연속 구간 생성
            open = { samples: [sample], startMs: time, endMs: time };
            // 연속 구간 목록 추가
            found.push(open);
        }
    }
    // 연속 구간 목록 반환
    return found;
}

// 구간 표본의 중복 없는 프레임 시각 확인
function uniqueFrames(samples: readonly Sample[]): boolean {
    // 고유 프레임 시각 수와 표본 수 일치 여부 반환
    return new Set(samples.map((s) => s.frame.timestampMs)).size === samples.length;
}

// 연속 구간의 핸드볼 결합 시점 생성
function episodeView(episode: Run, first: Sample): BallArmView {
    // 단일 행위자 고정 결합 시점 반환
    return {
        candidateId: first.candidateId,
        continuityId: first.participant.continuityId,
        segmentId: first.participant.segmentId,
        actorTrackId: first.participant.trackId,
        samples: episode.samples,
        startMs: episode.startMs,
        endMs: episode.endMs
    };
}

// 실행 결과의 동작과 공 손팔 접촉 동시 확인 여부 확인
function confirmedRun(run: HandballRun): boolean {
    // 동작 관측과 공 손팔 접촉의 모두 확인 상태 반환
    return (
        run.memory.actionObserved?.state === "CONFIRMED" &&
        run.memory.ballHandArmContact?.state === "CONFIRMED"
    );
}

// 연속 구간의 확정 핸드볼 후보 반환
function episodeCandidate(
    episode: Run,
    calibration: HandballCalibration
): HandballEpisode | null {
    // 첫 표본 참조
    const first = episode.samples[0];
    // 빈 구간과 중복 시각 구간의 빈 값 반환
    if (first === undefined || !uniqueFrames(episode.samples)) return null;
    // 단일 행위자 핸드볼 기술 실행 결과 생성
    const run = handballSession({ view: episodeView(episode, first), reasons: [] }, calibration);
    // 동작과 공 손팔 접촉 동시 확인 미충족의 빈 값 반환
    if (!confirmedRun(run)) return null;
    // 확정 핸드볼 후보 반환
    return {
        candidateId: first.candidateId,
        segmentId: first.participant.segmentId,
        continuityId: first.participant.continuityId,
        actorTrackId: first.participant.trackId,
        startMs: episode.startMs,
        endMs: episode.endMs,
        observationIds: episode.samples.map((s) => s.observationId),
        run
    };
}

// 관측 목록의 연속 구간별 확정 핸드볼 후보 목록 반환
export function handballEpisodes(
    observations: readonly Sample[],
    calibration: HandballCalibration = handballCalibration
): readonly HandballEpisode[] {
    // 감지한 핸드볼 후보 목록 보관 공간 생성
    const found: HandballEpisode[] = [];
    // 단일 참여자별 연속 구간 검사
    for (const group of actorGroups(observations)) {
        // 최대 간격 이내 연속 구간별 핸드볼 후보 확인
        for (const episode of streaks(group)) {
            // 확정 핸드볼 후보 참조
            const hit = episodeCandidate(episode, calibration);
            // 확정 후보만 목록 추가
            if (hit !== null) found.push(hit);
        }
    }
    // 감지한 핸드볼 후보 목록 반환
    return found;
}

// 관측 식별자별 유일 감지 핸드볼 후보 대응 생성
function episodeIndex(episodes: readonly HandballEpisode[]): ReadonlyMap<string, Match> {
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

// 유일 감지 핸드볼 후보에 속한 미확인 관측에 가설을 보강한 사본 목록 반환
export function annotatedHandballObservations(
    observations: readonly Sample[],
    calibration: HandballCalibration = handballCalibration
): readonly Sample[] {
    // 감지한 핸드볼 후보의 관측 식별자별 대응 생성
    const matches = episodeIndex(handballEpisodes(observations, calibration));
    // 후보 없음의 원본 목록 반환
    if (matches.size === 0) return observations;
    // 보정 방법 사본 생성
    const method = { id: calibration.method.id, version: calibration.method.version };
    // 관측별 조건 충족 사본 보강과 미충족 원본 유지 반환
    return observations.map((obs) => {
        // 관측에 대응한 핸드볼 후보 참조
        const match = matches.get(obs.observationId);
        // 후보 없음과 충돌과 기존 가설 관측의 원본 유지 반환
        if (match === undefined || match === "CONFLICT" || obs.actionType.state !== "UNKNOWN") {
            // 원본 관측 반환
            return obs;
        }
        // 핸드볼 동작 가설을 보강한 관측 사본 반환
        return {
            ...obs,
            actionType: {
                state: "HYPOTHESIS",
                value: "HAND_ARM_BALL_CONTACT",
                reasons: [ACTION_REASON],
                method: { ...method },
                observationIds: [obs.observationId]
            }
        };
    });
}
