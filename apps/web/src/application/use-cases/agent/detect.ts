// 막힘 사유와 보정과 상호작용 관측 자료형 가져오기
import {
    IMPEDED_REASON,
    type AgentCalibration,
    type InteractionObservationV1
} from "@replay/shared-types";
// 배포 보정 자료 가져오기
import { agentCalibration } from "./calibration";
// 기술 실행 함수와 실행 결과 자료형 가져오기
import { agentSession, type AgentRun } from "./controller";
// 연속 구간 분리와 피치 깊이 착시 확인 도구 가져오기
import { depthSeparated, streaks, type Run } from "./skills/series";
// 결합 시점 자료형 가져오기
import type { AgentView } from "./view";

// 관측 표본의 자료 구조 정의
type Sample = InteractionObservationV1;

// 행위 방향 표지의 자료 구조 정의
export type HoldingDirection = "A_TO_B" | "B_TO_A";

// 자동 감지한 잡기 연속 구간 후보의 자료 구조 정의
export type HoldingEpisode = Readonly<{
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
    direction: HoldingDirection;
    // 연속 구간 시작 시각
    startMs: number;
    // 연속 구간 종료 시각
    endMs: number;
    // 구간 포함 관측 식별자 목록
    observationIds: readonly string[];
    // 확정 방향의 기술 실행 결과
    run: AgentRun;
}>;

// 관측별 후보 대응 값의 자료 구조 정의
type Match = HoldingEpisode | "CONFLICT";

// 자동 감지 잡기 동작 가설 사유 정의
const ACTION_REASON = "HOLDING_EPISODE_DETECTED";

// 자동 감지 잡기 방향 가설 사유 정의
const DIRECTION_REASON = "HOLDING_DIRECTION_DETECTED";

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

// 실행 결과의 동작과 접촉과 방향과 잡기 유지와 당기기 동시 확인 여부 확인
function confirmedRun(run: AgentRun): boolean {
    // 짧은 스침 오탐을 막기 위한 유지와 당기기 동시 확인
    return (
        run.memory.actionObserved?.state === "CONFIRMED" &&
        run.memory.bodyOrEquipmentContact?.state === "CONFIRMED" &&
        run.memory.directionObserved?.state === "CONFIRMED" &&
        run.memory.gripMaintained?.state === "CONFIRMED" &&
        run.memory.pulling?.state === "CONFIRMED"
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

// 수열 중앙값 계산
function medianValue(values: readonly number[]): number {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

// 판본 3 실측 영상의 선수 키 대비 근접과 활동 속도 및 피치 지면 거리 확인
function plausibleHolding(
    episode: Run,
    run: AgentRun,
    actorSide: AgentView["actorSide"]
): boolean {
    // 피치 보정 지면 거리가 2미터 넘게 떨어진 2D 깊이 착시 차단
    if (depthSeparated(episode.samples)) return false;
    // 선수 상자 높이 측정 표본 선별과 구판 합성 표본 유지
    const heights = episode.samples.flatMap((sample) => {
        const a = measureValue(sample, "aBoxHeight");
        const b = measureValue(sample, "bBoxHeight");
        return a !== null && b !== null && a > 0 && b > 0 ? [{ sample, avg: (a + b) / 2 }] : [];
    });
    if (heights.length < Math.ceil(episode.samples.length * 0.6)) {
        return true;
    }
    const actorWrists =
        actorSide === "A"
            ? ["aLeftWristToBTorso", "aRightWristToBTorso"]
            : ["bLeftWristToATorso", "bRightWristToATorso"];
    // 선수 키 대비 손목 밀착과 상자 겹침 프레임 수 확인
    const closeFrames = heights.filter(({ sample, avg }) => {
        const gap = measureValue(sample, "boxGap");
        const wrists = actorWrists.flatMap((key) => {
            const val = measureValue(sample, key);
            return val !== null ? [val] : [];
        });
        if (gap === null || wrists.length === 0) return false;
        return Math.min(...wrists) / avg <= 0.16 && gap / avg <= 0.05;
    }).length;
    if (closeFrames < 3) {
        return false;
    }
    // 이동 방해 확인과 반박 결과 우선 반영
    const impeded = run.memory.movementImpeded?.state;
    if (impeded === "CONFIRMED") return true;
    if (impeded === "REFUTED") return false;
    // 정지 벽과 데드볼 걷기와 골 세리머니 차단을 위한 대상 중앙 활동 속도 확인
    const targetComp =
        actorSide === "A" ? "participantBCompensatedSpeed" : "participantACompensatedSpeed";
    const targetRaw = actorSide === "A" ? "participantBSpeed" : "participantASpeed";
    const speedRatios = heights.flatMap(({ sample, avg }) => {
        const speed = measureValue(sample, targetComp) ?? measureValue(sample, targetRaw);
        return speed !== null ? [speed / avg] : [];
    });
    return medianValue(speedRatios) >= 0.7;
}

// 연속 구간의 양방향 검사로 유일하게 확정된 잡기 후보 반환
function episodeCandidate(episode: Run, calibration: AgentCalibration): HoldingEpisode | null {
    // 첫 표본 참조
    const first = episode.samples[0];
    // 빈 구간과 중복 시각 구간의 빈 값 반환
    if (first === undefined || !uniqueFrames(episode.samples)) return null;
    // 첫째 참여자 행위자 방향 실행 결과 생성
    const runA = agentSession(
        { view: directionView(episode, first, "A"), reasons: [] },
        calibration
    );
    // 둘째 참여자 행위자 방향 실행 결과 생성
    const runB = agentSession(
        { view: directionView(episode, first, "B"), reasons: [] },
        calibration
    );
    // 양방향 동작과 유지와 당기기 및 실측 활동 속도 확인 여부 계산
    const okA = confirmedRun(runA) && plausibleHolding(episode, runA, "A");
    const okB = confirmedRun(runB) && plausibleHolding(episode, runB, "B");
    // 양쪽 모두 확인과 양쪽 모두 미확인의 빈 값 반환
    if (okA === okB) return null;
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

// 관측 목록의 연속 구간별 유일 방향 잡기 후보 목록 반환
export function holdingEpisodes(
    observations: readonly Sample[],
    calibration: AgentCalibration = agentCalibration
): readonly HoldingEpisode[] {
    // 감지한 잡기 후보 목록 보관 공간 생성
    const found: HoldingEpisode[] = [];
    // 참여자 쌍별 연속 구간 검사
    for (const group of pairGroups(observations)) {
        // 최대 간격 이내 연속 구간별 잡기 후보 확인
        for (const episode of streaks(group, () => true)) {
            // 유일 방향 잡기 후보 참조
            const hit = episodeCandidate(episode, calibration);
            // 확정 후보만 목록 추가
            if (hit !== null) found.push(hit);
        }
    }
    // 감지한 잡기 후보 목록 반환
    return found;
}

// 관측 식별자별 유일 감지 잡기 후보 대응 생성
function episodeIndex(episodes: readonly HoldingEpisode[]): ReadonlyMap<string, Match> {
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

// 유일 감지 잡기 후보에 속한 미확인 관측에 가설을 보강한 사본 목록 반환
export function annotatedObservations(
    observations: readonly Sample[],
    calibration: AgentCalibration = agentCalibration
): readonly Sample[] {
    // 감지한 잡기 후보의 관측 식별자별 대응 생성
    const matches = episodeIndex(holdingEpisodes(observations, calibration));
    // 후보 없음의 원본 목록 반환
    if (matches.size === 0) return observations;
    // 보정 방법 사본 생성
    const method = { id: calibration.method.id, version: calibration.method.version };
    // 관측별 조건 충족 사본 보강과 미충족 원본 유지 반환
    return observations.map((obs) => {
        // 관측에 대응한 잡기 후보 참조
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
        // 잡힌 상대의 감속이 확인된 구간인지 확인
        const blocked = match.run.memory.movementImpeded?.state === "CONFIRMED";
        // 잡기 동작과 방향 가설을 보강한 관측 사본 반환
        return {
            ...obs,
            actionType: {
                state: "HYPOTHESIS",
                value: "HOLDING_MOTION",
                reasons: blocked ? [ACTION_REASON, IMPEDED_REASON] : [ACTION_REASON],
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
