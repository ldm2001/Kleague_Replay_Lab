import { createHash } from "node:crypto";
import {
    INCIDENT_CONTEXT_KEYS,
    INCIDENT_OBSERVATION_KEYS,
    incidentRecordData,
    type IncidentAction,
    type IncidentAssertion,
    type IncidentContext,
    type IncidentEvidence,
    type IncidentMatch,
    type IncidentMeasurement,
    type IncidentRecordV1
} from "@replay/shared-types";

// 주장 하나의 근거 식별자 상한 정의
const CAP = 128;

// 주장 하나의 사유 상한 정의
const REASONS = 32;

// 미생산 사실의 기본 관측 방법 정의
const METHOD = { id: "episode-record", version: "1" } as const;

// 경기 정보 미입력 시 기본 미검증 경기 정보 정의
const MATCH: IncidentMatch = {
    matchId: null,
    competition: null,
    season: null,
    matchDate: null,
    ifabVersionId: null,
    verification: "UNVERIFIED"
};

// 공통 에피소드 브리지가 지원하는 네 가지 행위 유형 정의
export type EpisodeActionType =
    | "HOLDING_MOTION"
    | "PUSHING_MOTION"
    | "TACKLE_MOTION"
    | "HAND_ARM_BALL_CONTACT";

// 허용 행위 유형 목록 정의
const ACTIONS: readonly EpisodeActionType[] = [
    "HOLDING_MOTION",
    "PUSHING_MOTION",
    "TACKLE_MOTION",
    "HAND_ARM_BALL_CONTACT"
];

// 개별 기술 또는 문맥 출력 주장의 자료 구조 정의
export interface EpisodeClaim {
    // 생산자 주장 상태
    state: "CONFIRMED" | "REFUTED" | "UNKNOWN" | "NOT_APPLICABLE";
    // 직접 측정과 모델 추정 및 사건 연결 출처
    origin: "IMAGE_MEASUREMENT" | "MODEL_ESTIMATE" | "EVENT_LINK";
    // 관측 또는 검사 방법
    method: { id: string; version: string };
    // 관측 신뢰도
    confidence?: number | null;
    // 확인 불가 또는 차단 사유 목록
    reasons?: readonly string[];
    // 전체 구간 클립 근거 요구 여부
    temporal?: boolean;
}

// 입력 영상 근거 항목의 자료 구조 정의
export interface EpisodeMedia {
    // 작업 근거 목록의 순번
    evidenceIndex: number;
    // 근거 종류
    kind: "FRAME" | "CLIP";
    // 원본 기준 시작 시각
    startMs: number;
    // 원본 기준 종료 시각
    endMs: number;
    // 근거 내용 해시
    contentSha256: string;
}

// 인물 팀 배정 입력의 자료 구조 정의
export interface EpisodeTeam {
    // 배정된 팀 식별자
    teamId: string | null;
    // 팀 배정 주장
    claim: EpisodeClaim;
}

// 화면 좌표 측정 입력의 자료 구조 정의
export interface EpisodeMeasurement {
    // 측정 항목 이름
    name: string;
    // 물리량 종류
    quantity: IncidentMeasurement["quantity"];
    // 측정 단위
    unit: IncidentMeasurement["unit"];
    // 측정 수치
    value: number | null;
    // 측정 확정 상태
    state: "KNOWN" | "UNKNOWN";
    // 측정 방법
    method: { id: string; version: string };
    // 측정 시작 시각
    startMs: number;
    // 측정 종료 시각
    endMs: number;
    // 측정 불가 사유 목록
    reasons?: readonly string[];
}

// 행위 유형별 에피소드 입력의 자료 구조 정의
type EpisodeActionInput<T extends EpisodeActionType> = {
    // 관찰 행위 유형
    actionType: T;
    // 원본 영상 내용 해시
    sourceSha256: string;
    // 후보 식별자
    candidateId: string;
    // 영상 구간 식별자
    segmentId: string;
    // 연속 추적 구간 식별자
    continuityId: string | number;
    // 행위 시작 시각
    startMs: number;
    // 행위 종료 시각
    endMs: number;
    // 행위 주체 추적 식별자
    actorTrackId: string;
    // 행위 대상 추적 식별자
    targetTrackId: string | null;
    // 행위 주체 팀 배정
    actorTeam?: EpisodeTeam;
    // 행위 대상 팀 배정
    targetTeam?: EpisodeTeam;
    // 영상 재생 속도
    playbackSpeed?: "NORMAL" | "SLOW" | "UNKNOWN";
    // 본방과 리플레이 구분
    replayState?: "LIVE" | "REPLAY" | "UNKNOWN";
    // 경기 정보
    match?: IncidentMatch;
    // 연결된 영상 근거 목록
    media: readonly EpisodeMedia[];
    // 행위 유형별 관측 주장 묶음
    observations: Partial<Record<typeof INCIDENT_OBSERVATION_KEYS[T][number], EpisodeClaim>>;
    // 경기 문맥 주장 묶음
    context?: Partial<Record<typeof INCIDENT_CONTEXT_KEYS[number], EpisodeClaim>>;
    // 화면 좌표 측정 목록
    measurements?: readonly EpisodeMeasurement[];
};

// 네 가지 행위 유형을 포괄하는 에피소드 입력 자료 구조 정의
export type EpisodeInput = { [T in EpisodeActionType]: EpisodeActionInput<T> }[EpisodeActionType];

// 유효 프레임과 양수 길이 클립만 남긴 영상 근거 목록 생성
function mediaPool(
    items: readonly EpisodeMedia[],
    segmentId: string,
    id: (name: string) => string
): IncidentEvidence[] {
    // 프레임 시점 일치와 클립 양수 길이 조건 확인
    return items
        .filter((e) =>
            e.kind === "FRAME" ? e.startMs === e.endMs : e.kind === "CLIP" && e.startMs < e.endMs
        )
        .map((e) => ({
            id: id(`evidence:${e.evidenceIndex}`),
            segmentId,
            kind: e.kind,
            startMs: e.startMs,
            endMs: e.endMs,
            contentSha256: e.contentSha256
        }));
}

// 관측 구간을 덮는 근거 식별자 목록 계산
function coverage(
    evidence: readonly IncidentEvidence[],
    startMs: number,
    endMs: number,
    temporal: boolean
): string[] {
    // 시간 변화 근거 요구 여부에 따른 유효 근거 선별
    const pool = temporal
        ? evidence.filter((e) => e.kind === "CLIP" && e.startMs <= startMs && e.endMs >= endMs)
        : evidence.filter((e) => e.endMs >= startMs && e.startMs <= endMs);
    // 근거 식별자 상한 적용 결과 반환
    return pool.slice(0, CAP).map((e) => e.id);
}

// 누락된 사실 키의 기본 미확인 주장 생성
function fallback(assertionId: string, reason: string): IncidentAssertion {
    // 미생산 기본 사유의 미확인 주장 반환
    return {
        id: assertionId,
        state: "UNKNOWN",
        origin: "MODEL_ESTIMATE",
        method: { id: METHOD.id, version: METHOD.version },
        evidenceIds: [],
        confidence: null,
        reasons: [reason]
    };
}

// 근거 범위 확인과 미충족 강등을 반영한 주장 생성
function assertion(
    assertionId: string,
    claim: EpisodeClaim,
    evidence: readonly IncidentEvidence[],
    startMs: number,
    endMs: number
): IncidentAssertion {
    // 방법 복사본 생성
    const method = { id: claim.method.id, version: claim.method.version };
    // 확인 또는 반박 상태의 근거 범위 확인
    if (claim.state === "CONFIRMED" || claim.state === "REFUTED") {
        // 구간을 덮는 근거 식별자 목록 계산
        const ids = coverage(evidence, startMs, endMs, Boolean(claim.temporal));
        // 덮는 근거 누락 시 미확인 강등 반환
        if (ids.length === 0) {
            return {
                id: assertionId,
                state: "UNKNOWN",
                origin: claim.origin,
                method,
                evidenceIds: [],
                confidence: null,
                reasons: ["EVIDENCE_COVERAGE_MISSING"]
            };
        }
        // 근거가 충족된 확인 또는 반박 주장 반환
        return {
            id: assertionId,
            state: claim.state,
            origin: claim.origin,
            method,
            evidenceIds: ids,
            confidence: claim.confidence ?? null,
            reasons: []
        };
    }
    // 미확인 또는 비적용 상태의 사유 보정
    const reasons =
        claim.reasons && claim.reasons.length > 0
            ? claim.reasons.slice(0, REASONS)
            : [claim.state === "NOT_APPLICABLE" ? "CLAIM_NOT_APPLICABLE" : "CLAIM_UNDETERMINED"];
    // 미확인 또는 비적용 주장 반환
    return {
        id: assertionId,
        state: claim.state,
        origin: claim.origin,
        method,
        evidenceIds: [],
        confidence: claim.confidence ?? null,
        reasons
    };
}

// 인물 추적 조각과 팀 배정 일관성 구성
function actor(
    index: number,
    segmentId: string,
    continuityId: string,
    trackId: string,
    team: EpisodeTeam | undefined,
    evidence: readonly IncidentEvidence[],
    startMs: number,
    endMs: number,
    id: (name: string) => string
): IncidentRecordV1["actors"][number] {
    // 팀 배정 기본 주장 생성
    const base = team
        ? assertion(id(`team:${index}`), team.claim, evidence, startMs, endMs)
        : fallback(id(`team:${index}`), "TEAM_NOT_PRODUCED");
    // 확인된 팀 배정과 팀 식별자 유무의 일치 보정
    const assignment: IncidentAssertion =
        base.state === "CONFIRMED" && team?.teamId === null
            ? {
                  ...base,
                  state: "UNKNOWN",
                  evidenceIds: [],
                  confidence: null,
                  reasons: ["TEAM_ID_MISSING"]
              }
            : base;
    // 확인된 팀 배정에만 팀 식별자를 기록한 인물 반환
    return {
        id: id(`actor:${index}`),
        tracklets: [{ segmentId, continuityId, trackId }],
        teamId: assignment.state === "CONFIRMED" ? (team?.teamId ?? null) : null,
        teamAssignment: assignment
    };
}

// 측정 구간의 근거 범위를 확인한 화면 측정값 생성
function measurement(
    item: EpisodeMeasurement,
    evidence: readonly IncidentEvidence[],
    id: (name: string) => string
): IncidentMeasurement {
    // 방법 복사본 생성
    const method = { id: item.method.id, version: item.method.version };
    // 측정 구간을 덮는 근거 선별
    const proof =
        item.startMs <= item.endMs
            ? evidence.filter(
                  (e) =>
                      e.startMs <= item.startMs &&
                      e.endMs >= item.endMs &&
                      (item.startMs === item.endMs || e.kind === "CLIP")
              )
            : [];
    // 유한 수치 여부 확인
    const finite = typeof item.value === "number" && Number.isFinite(item.value);
    // 유효 수치와 덮는 근거가 모두 있을 때만 확정 유지
    if (item.state === "KNOWN" && finite && proof.length > 0) {
        return {
            id: id(`measurement:${item.name}`),
            state: "KNOWN",
            origin: "IMAGE_MEASUREMENT",
            method,
            evidenceIds: proof.slice(0, CAP).map((e) => e.id),
            confidence: null,
            reasons: [],
            quantity: item.quantity,
            unit: item.unit,
            value: item.value
        };
    }
    // 미확인 또는 근거 부족 사유 구성
    const reasons =
        item.state === "KNOWN"
            ? [proof.length === 0 ? "EVIDENCE_COVERAGE_MISSING" : "MEASUREMENT_VALUE_MISSING"]
            : item.reasons && item.reasons.length > 0
              ? item.reasons.slice(0, REASONS)
              : ["MEASUREMENT_UNKNOWN"];
    // 미확인 측정값 반환
    return {
        id: id(`measurement:${item.name}`),
        state: "UNKNOWN",
        origin: "IMAGE_MEASUREMENT",
        method,
        evidenceIds: [],
        confidence: null,
        reasons,
        quantity: item.quantity,
        unit: item.unit,
        value: null
    };
}

// 행위 유형별 관측 주장 묶음의 자료 구조 정의
type ObservationSet<T extends EpisodeActionType> = {
    [K in typeof INCIDENT_OBSERVATION_KEYS[T][number]]: IncidentAssertion;
};

// 행위 유형에 맞는 관측 주장 묶음 구성
function observationMap<T extends EpisodeActionType>(
    actionType: T,
    table: Partial<Record<string, EpisodeClaim>>,
    evidence: readonly IncidentEvidence[],
    startMs: number,
    endMs: number,
    id: (name: string) => string
): ObservationSet<T> {
    // 행위 유형의 필수 관측 키별 주장 생성
    return Object.fromEntries(
        INCIDENT_OBSERVATION_KEYS[actionType].map((key) => {
            const claim = table[key];
            return [
                key,
                claim
                    ? assertion(id(`observation:${key}`), claim, evidence, startMs, endMs)
                    : fallback(id(`observation:${key}`), "OBSERVATION_NOT_PRODUCED")
            ];
        })
    ) as ObservationSet<T>;
}

// 행위 유형에 맞는 사건 행위 구성
function actionEntry(
    input: EpisodeInput,
    actionId: string,
    actorId: string,
    targetActorId: string | null,
    context: IncidentContext,
    measurements: readonly IncidentMeasurement[],
    evidence: readonly IncidentEvidence[],
    id: (name: string) => string
): IncidentAction {
    // 공통 행위 기본 필드 구성
    const base = {
        id: actionId,
        actorId,
        targetActorId,
        segmentId: input.segmentId,
        startMs: input.startMs,
        endMs: input.endMs,
        context,
        measurements
    };
    // 행위 유형별 관측 묶음 결합 결과 반환
    switch (input.actionType) {
        case "HOLDING_MOTION":
            return {
                ...base,
                type: "HOLDING_MOTION",
                observations: observationMap(
                    "HOLDING_MOTION",
                    input.observations,
                    evidence,
                    input.startMs,
                    input.endMs,
                    id
                )
            };
        case "PUSHING_MOTION":
            return {
                ...base,
                type: "PUSHING_MOTION",
                observations: observationMap(
                    "PUSHING_MOTION",
                    input.observations,
                    evidence,
                    input.startMs,
                    input.endMs,
                    id
                )
            };
        case "TACKLE_MOTION":
            return {
                ...base,
                type: "TACKLE_MOTION",
                observations: observationMap(
                    "TACKLE_MOTION",
                    input.observations,
                    evidence,
                    input.startMs,
                    input.endMs,
                    id
                )
            };
        case "HAND_ARM_BALL_CONTACT":
            return {
                ...base,
                type: "HAND_ARM_BALL_CONTACT",
                observations: observationMap(
                    "HAND_ARM_BALL_CONTACT",
                    input.observations,
                    evidence,
                    input.startMs,
                    input.endMs,
                    id
                )
            };
    }
}

// 네 가지 행위 유형의 에피소드 입력을 검증된 사건 기록으로 변환
export function episodeRecord(input: EpisodeInput): IncidentRecordV1 {
    // 지원 행위 유형 확인
    if (!ACTIONS.includes(input.actionType)) {
        throw new Error("EPISODE_RECORD_INVALID");
    }
    // 단일 인물 행위와 쌍 행위의 대상 추적 식별자 규칙 확인
    const single = input.actionType === "HAND_ARM_BALL_CONTACT";
    if (
        single
            ? input.targetTrackId !== null
            : input.targetTrackId === null || input.targetTrackId === input.actorTrackId
    ) {
        throw new Error("EPISODE_RECORD_INVALID");
    }
    // 에피소드 핵심 식별 정보에 결합된 결정적 지문 계산
    const digest = createHash("sha256")
        .update(
            JSON.stringify([
                "episode-record-v1",
                input.sourceSha256,
                input.candidateId,
                input.actionType,
                input.actorTrackId,
                input.targetTrackId,
                input.startMs,
                input.endMs
            ])
        )
        .digest("hex");
    // 기록 지문 접두의 항목 식별자 함수 정의
    const id = (name: string) => `${digest}:${name}`;
    // 유효 프레임과 양수 길이 클립 근거 선별
    const evidence = mediaPool(input.media, input.segmentId, id);
    if (evidence.length === 0) {
        throw new Error("EPISODE_MEDIA_MISSING");
    }
    // 행위와 근거를 포함하는 최소 영상 구간 경계 계산
    const segStartMs = Math.min(input.startMs, ...evidence.map((e) => e.startMs));
    const segEndMs = Math.max(input.endMs, ...evidence.map((e) => e.endMs));
    if (segEndMs <= segStartMs) {
        throw new Error("EPISODE_MEDIA_MISSING");
    }
    // 단일 또는 쌍 행위에 맞는 인물 목록 구성
    const continuity = String(input.continuityId);
    const primary = actor(
        0,
        input.segmentId,
        continuity,
        input.actorTrackId,
        input.actorTeam,
        evidence,
        input.startMs,
        input.endMs,
        id
    );
    const actors = single
        ? [primary]
        : [
              primary,
              actor(
                  1,
                  input.segmentId,
                  continuity,
                  input.targetTrackId!,
                  input.targetTeam,
                  evidence,
                  input.startMs,
                  input.endMs,
                  id
              )
          ];
    // 경기 문맥 아홉 항목의 주장 구성
    const context = Object.fromEntries(
        INCIDENT_CONTEXT_KEYS.map((key) => {
            const claim = input.context?.[key];
            return [
                key,
                claim
                    ? assertion(id(`context:${key}`), claim, evidence, input.startMs, input.endMs)
                    : fallback(id(`context:${key}`), "CONTEXT_NOT_PRODUCED")
            ];
        })
    ) as IncidentContext;
    // 화면 좌표 측정값 목록 구성
    const measurements = (input.measurements ?? []).map((item) => measurement(item, evidence, id));
    // 유형별 행위 기록 구성
    const action = actionEntry(
        input,
        id("action"),
        actors[0]!.id,
        actors[1]?.id ?? null,
        context,
        measurements,
        evidence,
        id
    );
    // 사건 기록 전체 구조 구성
    const record: IncidentRecordV1 = {
        schemaVersion: "incident-record-v1",
        incidentId: id("incident"),
        sourceSha256: input.sourceSha256,
        match: input.match ? { ...input.match } : { ...MATCH },
        segments: [
            {
                id: input.segmentId,
                shotId: input.segmentId,
                cameraId: null,
                startMs: segStartMs,
                endMs: segEndMs,
                playbackSpeed: input.playbackSpeed ?? "UNKNOWN",
                replayState: input.replayState ?? "UNKNOWN",
                matchClockMs: null
            }
        ],
        evidence,
        actors,
        links: [],
        actions: [action],
        refereeDecisions: []
    };
    // 사건 기록 구조 계약 검증
    if (!incidentRecordData(record)) {
        throw new Error("EPISODE_RECORD_INVALID");
    }
    // 검증을 통과한 사건 기록 반환
    return record;
}
