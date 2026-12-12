// 내용 해시 생성 함수 가져오기
import { createHash } from "node:crypto";
// 사건 키 목록과 사건 기록 형식 검사와 판례와 보정과 사건 자료형 가져오기
import {
    INCIDENT_CONTEXT_KEYS,
    INCIDENT_OBSERVATION_KEYS,
    incidentRecordData,
    type AgentCalibration,
    type AgentCaseFact,
    type AgentCaseInput,
    type IncidentAction,
    type IncidentAssertion,
    type IncidentContext,
    type IncidentEvidence,
    type IncidentRecordV1
} from "@replay/shared-types";
// 프레임 시점과 양수 길이 클립 근거 변환 가져오기
import { incidentMedia } from "../incidents/record";
// 카메라 움직임 미보정 사유와 실행 결과 자료형 가져오기
import { CAMERA, type AgentRun } from "./controller";
// 사실 칸 자료형 가져오기
import type { AgentSlot } from "./memory";
// 결합 시점 자료형 가져오기
import type { AgentView } from "./view";

// 주장 하나의 근거 식별자 상한 정의
const CAP = 128;

// 주장 하나의 사유 상한 정의
const REASONS = 32;

// 결정 근거 없음 사유 정의
const MISSING = "DECISIVE_EVIDENCE_MISSING";

// 판례 사실 주장 방법 정의
const ARCHIVE = { id: "archive-case", version: "1" } as const;

// 행위자와 대상 순서의 판례 역할 목록 정의
const ROLES = ["actor", "target"] as const;

// 잡기 동작 행위의 자료 구조 정의
type Holding = Extract<IncidentAction, { type: "HOLDING_MOTION" }>;

// 주장 상태와 근거와 사유의 자료 구조 정의
type Status = Pick<IncidentAssertion, "state" | "evidenceIds" | "reasons">;

// 사건 기록과 근거 경로 대응의 자료 구조 정의
export type AgentRecord = Readonly<{
    // 형식 검사를 통과한 사건 기록
    record: IncidentRecordV1;
    // 기록 근거 식별자별 영상 파일 경로 참조
    media: ReadonlyMap<string, string>;
}>;

// 시작 시각과 종료 시각과 식별자 부호 단위 순서 비교 계산
function order(x: IncidentEvidence, y: IncidentEvidence): number {
    // 시작 시각 차이 반환
    if (x.startMs !== y.startMs) return x.startMs - y.startMs;
    // 종료 시각 차이 반환
    if (x.endMs !== y.endMs) return x.endMs - y.endMs;
    // 같은 식별자의 동순위 반환
    if (x.id === y.id) return 0;
    // 식별자 부호 단위 비교 결과 반환
    return x.id < y.id ? -1 : 1;
}

// 지정 구간을 덮는 클립 확인
const clipSpan = (e: IncidentEvidence, a: number, b: number) =>
    e.kind === "CLIP" && e.startMs <= a && e.endMs >= b;

// 지정 구간 안 프레임 확인
const inside = (e: IncidentEvidence, a: number, b: number) =>
    e.kind === "FRAME" && a <= e.startMs && e.startMs <= b;

// 단계별 정렬 근거를 이은 중복 없는 앞 상한 식별자 목록 생성
function choice(stages: IncidentEvidence[][]): string[] {
    // 단계별 정렬 순서의 식별자 목록 생성
    const ids = stages.flatMap((stage) => [...stage].sort(order).map((e) => e.id));
    // 중복 제거 후 앞 상한 개수 식별자 목록 반환
    return [...new Set(ids)].slice(0, CAP);
}

// 판례 구간을 덮는 클립 또는 구간 안 프레임의 공통 근거 식별자 목록 생성
function basis(pool: IncidentEvidence[], input: AgentCaseInput): string[] {
    // 판례 구간을 덮는 클립 목록 생성
    const clips = pool.filter((e) => clipSpan(e, input.startMs, input.endMs));
    // 판례 구간 안 프레임 대체 목록 생성
    const frames = pool.filter((e) => inside(e, input.startMs, input.endMs));
    // 클립 우선의 근거 식별자 목록 반환
    return choice([clips.length > 0 ? clips : frames]);
}

// 판례 구간 클립과 결정 구간 클립과 결정 구간 프레임 순서의 근거 식별자 목록 생성
function proof(
    pool: IncidentEvidence[],
    input: AgentCaseInput,
    startMs: number,
    endMs: number
): string[] {
    // 판례 구간을 덮는 클립 확인 함수 정의
    const whole = (e: IncidentEvidence) => clipSpan(e, input.startMs, input.endMs);
    // 세 단계 근거의 상한 식별자 목록 반환
    return choice([
        pool.filter(whole),
        pool.filter((e) => clipSpan(e, startMs, endMs) && !whole(e)),
        pool.filter((e) => inside(e, startMs, endMs))
    ]);
}

// 판례 사실 상태와 공통 근거의 주장 상태 생성
function fact(state: AgentCaseFact["state"], ids: readonly string[]): Status {
    // 판례 미확인의 판례 사실 미확인 반환
    if (state === "UNKNOWN") return { state, evidenceIds: [], reasons: ["CASE_FACT_UNKNOWN"] };
    // 공통 근거 없음의 결정 근거 없음 반환
    if (ids.length === 0) return { state: "UNKNOWN", evidenceIds: [], reasons: [MISSING] };
    // 판례 상태와 공통 근거 반환
    return { state, evidenceIds: ids, reasons: [] };
}

// 사실 칸과 결정 구간 근거의 관측 주장 상태 생성
function estimate(
    slot: AgentSlot | null,
    pool: IncidentEvidence[],
    input: AgentCaseInput
): Status {
    // 빈 칸 거절
    if (slot === null) throw new Error("AGENT_RECORD_INVALID");
    // 미확인 칸의 앞 상한 개수 사유 반환
    if (slot.state === "UNKNOWN") {
        // 빈 근거와 앞 상한 개수 사유의 미확인 상태 반환
        return { state: "UNKNOWN", evidenceIds: [], reasons: slot.reasons.slice(0, REASONS) };
    }
    // 결정 구간 없는 결정 칸 거절
    if (slot.startMs === null || slot.endMs === null) throw new Error("AGENT_RECORD_INVALID");
    // 결정 구간의 단계별 근거 식별자 목록 생성
    const ids = proof(pool, input, slot.startMs, slot.endMs);
    // 결정 구간 근거 없음의 두 사유 미확인 반환
    if (ids.length === 0) {
        // 결정 근거 없음과 카메라 움직임 미보정 사유의 미확인 상태 반환
        return { state: "UNKNOWN", evidenceIds: [], reasons: [MISSING, CAMERA] };
    }
    // 칸 상태와 결정 구간 근거 반환
    return { state: slot.state, evidenceIds: ids, reasons: [] };
}

// 식별자와 출처와 방법과 주장 상태의 주장 생성
function assertion(
    id: string,
    origin: IncidentAssertion["origin"],
    method: IncidentAssertion["method"],
    status: Status
): IncidentAssertion {
    // 방법 복사와 빈 신뢰도의 주장 반환
    return {
        id,
        state: status.state,
        origin,
        method: { id: method.id, version: method.version },
        evidenceIds: [...status.evidenceIds],
        confidence: null,
        reasons: [...status.reasons]
    };
}

// 표본 순서의 중복 없는 기록 근거와 근거 경로 대응 생성
function catalog(view: AgentView, id: (name: string) => string) {
    // 근거 내용 키 집합 생성
    const seen = new Set<string>();
    // 기록 근거 묶음 생성
    const pool: IncidentEvidence[] = [];
    // 기록 근거 식별자별 영상 파일 경로 대응 생성
    const paths = new Map<string, string>();
    // 표본 순서의 표본 읽음
    for (const sample of view.samples) {
        // 표본별 프레임 시점과 양수 길이 클립 근거 읽음
        for (const e of incidentMedia(sample.evidence)) {
            // 종류와 경로와 해시와 구간의 내용 키 생성
            const key = JSON.stringify([e.kind, e.path, e.contentSha256, e.startMs, e.endMs]);
            // 앞서 기록한 내용 키 거절
            if (seen.has(key)) continue;
            // 내용 키 기록
            seen.add(key);
            // 관측 식별자와 근거 순번의 기록 근거 식별자 생성
            const name = id(`evidence:${sample.observationId}:${e.evidenceIndex}`);
            // 경로 없는 기록 근거 기록
            pool.push({
                id: name,
                segmentId: view.segmentId,
                kind: e.kind,
                startMs: e.startMs,
                endMs: e.endMs,
                contentSha256: e.contentSha256
            });
            // 기록 근거의 영상 파일 경로 기록
            paths.set(name, e.path);
        }
    }
    // 기록 근거 묶음과 근거 경로 대응 반환
    return { pool, paths };
}

// 판례 경기 네 필드의 판본 없는 미검증 경기 정보 생성
export function agentMatch(input: AgentCaseInput): IncidentRecordV1["match"] {
    // 판례 경기 네 필드 참조
    const { matchId, competition, season, matchDate } = input.match;
    // 판본 없음과 미검증 상태의 경기 정보 반환
    return {
        matchId,
        competition,
        season,
        matchDate,
        ifabVersionId: null,
        verification: "UNVERIFIED"
    };
}

// 판례와 결합 시점과 실행 결과의 사건 기록과 근거 경로 대응 생성
export function agentRecord(args: Readonly<{
    input: AgentCaseInput;
    view: AgentView;
    run: AgentRun;
    match: IncidentRecordV1["match"];
    method: AgentCalibration["method"];
}>): AgentRecord {
    // 판례와 결합 시점과 실행 결과와 경기 정보와 보정 방법 참조
    const { input, view, run, match, method } = args;
    // 원본과 판례와 후보와 연속 구간의 기록 지문 계산
    const digest = createHash("sha256").update(JSON.stringify([
        "brain-agent-v1",
        input.sourceSha256,
        input.caseId,
        view.candidateId,
        String(view.continuityId)
    ])).digest("hex");
    // 기록 지문 접두의 항목 식별자 생성 함수 정의
    const id = (name: string) => `${digest}:${name}`;
    // 중복 없는 기록 근거 묶음과 근거 경로 대응 생성
    const { pool, paths } = catalog(view, id);
    // 맥락과 팀 공통 판례 근거 식별자 목록 생성
    const shared = basis(pool, input);
    // 판례 맥락 사실 아홉 종의 주장 생성
    const context = Object.fromEntries(
        INCIDENT_CONTEXT_KEYS.map((k) => [
            k,
            assertion(id(`context:${k}`), "EVENT_LINK", ARCHIVE, fact(input.facts[k].state, shared))
        ])
    ) as IncidentContext;
    // 잡기 관측 여섯 종의 모델 추정 주장 생성
    const observations = Object.fromEntries(
        INCIDENT_OBSERVATION_KEYS.HOLDING_MOTION.map((k) => [
            k,
            assertion(
                id(`observation:${k}`),
                "MODEL_ESTIMATE",
                method,
                estimate(run.memory[k], pool, input)
            )
        ])
    ) as Holding["observations"];
    // 행위자와 대상 순서의 판례 트랙 인물 생성
    const actors = ROLES.map((role, i) => {
        // 판례 트랙 참조
        const track = input.tracks[role];
        // 판례 팀 소속 참조
        const team = input.teams[role];
        // 공통 판례 근거의 팀 소속 주장 생성
        const assignment = assertion(
            id(`team:${i}`),
            "EVENT_LINK",
            ARCHIVE,
            fact(team.state, shared)
        );
        // 확인 주장에만 판례 팀 식별자를 둔 인물 반환
        return {
            id: id(`actor:${i}`),
            tracklets: [{
                segmentId: track.segmentId,
                continuityId: String(view.continuityId),
                trackId: track.trackId
            }],
            teamId: assignment.state === "CONFIRMED" ? team.teamId : null,
            teamAssignment: assignment
        };
    });
    // 주장이 참조한 근거 식별자 집합 생성
    const used = new Set([
        ...Object.values(context),
        ...Object.values(observations),
        ...actors.map((a) => a.teamAssignment)
    ].flatMap((a) => a.evidenceIds));
    // 참조된 근거만 묶음 순서로 남긴 기록 근거 생성
    const evidence = pool.filter((e) => used.has(e.id));
    // 판례 구간과 기록 근거를 덮는 최소 영상 구간의 사건 기록 생성
    const record: IncidentRecordV1 = {
        schemaVersion: "incident-record-v1",
        incidentId: id("incident"),
        sourceSha256: input.sourceSha256,
        match,
        segments: [{
            id: view.segmentId,
            shotId: view.segmentId,
            cameraId: null,
            startMs: Math.min(input.startMs, ...evidence.map((e) => e.startMs)),
            endMs: Math.max(input.endMs, ...evidence.map((e) => e.endMs)),
            playbackSpeed: "UNKNOWN",
            replayState: "UNKNOWN",
            matchClockMs: null
        }],
        evidence,
        actors,
        links: [],
        actions: [{
            id: id("action"),
            type: "HOLDING_MOTION",
            actorId: id("actor:0"),
            targetActorId: id("actor:1"),
            segmentId: view.segmentId,
            startMs: input.startMs,
            endMs: input.endMs,
            context,
            observations,
            measurements: []
        }],
        refereeDecisions: []
    };
    // 사건 기록 형식 검사 실패 거절
    if (!incidentRecordData(record)) throw new Error("AGENT_RECORD_INVALID");
    // 사건 기록과 참조 근거의 경로 대응 반환
    return { record, media: new Map([...paths].filter(([key]) => used.has(key))) };
}
