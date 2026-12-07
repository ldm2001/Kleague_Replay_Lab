// 규정 에이전트 사건 기록 생성 시험
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
    INCIDENT_CONTEXT_KEYS,
    INCIDENT_OBSERVATION_KEYS,
    incidentRecordData,
    type AgentCaseInput,
    type AgentFact,
    type IncidentRecordV1,
    type InteractionObservationV1
} from "@replay/shared-types";
import type { AgentRun } from "../../src/application/use-cases/agent/controller";
import {
    agentMemory,
    memoryWrite,
    type AgentSlot
} from "../../src/application/use-cases/agent/memory";
import { agentMatch, agentRecord } from "../../src/application/use-cases/agent/record";
import type { AgentView } from "../../src/application/use-cases/agent/view";
import { incidentMedia } from "../../src/application/use-cases/incidents/record";
import { agentCase, agentPreset, agentSample } from "../fixtures/agent";

// 잡기 관측 키 목록 정의
const HOLDING = INCIDENT_OBSERVATION_KEYS.HOLDING_MOTION;

// 판례 사실 주장 방법 정의
const ARCHIVE = { id: "archive-case", version: "1" };

// 결정 근거 없음과 카메라 움직임 미보정 사유 목록 정의
const MISSING = ["DECISIVE_EVIDENCE_MISSING", "CAMERA_MOTION_UNCOMPENSATED"];

// 판례 사실 출처 정의
const SOURCE = { kind: "MATCH_RECORD", reference: "sheet-1" } as const;

// 확인 맥락 사실 정의
const KNOWN = { state: "CONFIRMED", source: SOURCE } as const;

// 반박 맥락 사실 정의
const DENIED = { state: "REFUTED", source: SOURCE } as const;

// 확인 팀 소속 정의
const TEAM = { teamId: "team-a", state: "CONFIRMED", source: SOURCE } as const;

// 선행 미확인 칸 정의
const PENDING: AgentSlot = {
    state: "UNKNOWN",
    reasons: ["PREREQUISITE_UNKNOWN", "CAMERA_MOTION_UNCOMPENSATED"],
    startMs: null,
    endMs: null,
    frames: [],
    measure: null,
    direction: null
};

// 관측 근거 항목의 자료 구조 정의
type Evidence = InteractionObservationV1["evidence"][number];

// 사실별 지정 칸의 자료 구조 정의
type Slots = Partial<Record<AgentFact, AgentSlot>>;

// 문자열 내용 해시 계산
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

// 판례와 시점의 기록 지문 계산
const digest = (input: AgentCaseInput, view: AgentView) =>
    sha(JSON.stringify([
        "brain-agent-v1",
        input.sourceSha256,
        input.caseId,
        view.candidateId,
        String(view.continuityId)
    ]));

// 지정 순번과 시각의 측정 구간 프레임 근거 생성
function frame(
    evidenceIndex: number,
    timestampMs: number,
    path = `frames/${timestampMs}.jpg`
): Evidence {
    // 직전 100 구간과 프레임 시각과 경로 해시의 프레임 근거 반환
    return {
        evidenceIndex,
        kind: "FRAME",
        path,
        timestampMs,
        startMs: Math.max(0, timestampMs - 100),
        endMs: timestampMs,
        contentSha256: sha(path),
        coversMeasurementWindow: false
    };
}

// 지정 순번과 구간의 클립 근거 생성
function clip(
    evidenceIndex: number,
    startMs: number,
    endMs: number,
    path = `clips/${startMs}-${endMs}.mp4`
): Evidence {
    // 지정 구간과 경로 해시의 클립 근거 반환
    return {
        evidenceIndex,
        kind: "CLIP",
        path,
        timestampMs: endMs,
        startMs,
        endMs,
        contentSha256: sha(path),
        coversMeasurementWindow: false
    };
}

// 지정 시각과 근거 목록의 관측 표본 생성
const shot = (timestampMs: number, evidence: Evidence[]): InteractionObservationV1 => ({
    ...agentSample({ timestampMs }),
    evidence
});

// 표본 목록의 첫 표본 후보와 구간 결합 시점 생성
function scene(samples: readonly InteractionObservationV1[]): AgentView {
    // 첫 표본 참조
    const first = samples[0];
    // 빈 표본 목록 거절
    if (first === undefined) throw new Error("SCENE_EMPTY");
    // 표본 프레임 시각 목록 생성
    const times = samples.map((s) => s.frame.timestampMs);
    // 첫 표본 후보와 연속 구간과 구간과 표본 시각 범위의 결합 시점 반환
    return {
        candidateId: first.candidateId,
        continuityId: first.participantA.continuityId,
        segmentId: first.participantA.segmentId,
        actorSide: "A",
        samples,
        startMs: Math.min(...times),
        endMs: Math.max(...times)
    };
}

// 결정 구간의 결정 칸 생성
function decided(state: "CONFIRMED" | "REFUTED", startMs: number, endMs: number): AgentSlot {
    // 사유와 표본 시각과 측정값 없는 결정 칸 반환
    return { state, reasons: [], startMs, endMs, frames: [], measure: null, direction: null };
}

// 지정 칸과 나머지 선행 미확인 칸의 빈 이력 실행 결과 생성
function run(slots: Slots, keys: readonly AgentFact[] = HOLDING): AgentRun {
    // 지정 사실 순서로 칸을 기록한 기억 생성
    const memory = keys.reduce(
        (done, fact) => memoryWrite(done, fact, slots[fact] ?? PENDING),
        agentMemory()
    );
    // 빈 이력의 실행 결과 반환
    return { memory, trace: [] };
}

// 지정 칸 실행 결과와 판례 경기와 시험 보정 방법의 사건 기록 생성
function build(
    input: AgentCaseInput,
    view: AgentView,
    slots: Slots = {},
    match: IncidentRecordV1["match"] = agentMatch(input)
) {
    // 사건 기록과 근거 경로 대응 반환
    return agentRecord({ input, view, run: run(slots), match, method: agentPreset.method });
}

// 판례와 시점 지문의 표본 근거 식별자 생성 함수 반환
function marks(input: AgentCaseInput, view: AgentView) {
    // 판례와 시점 지문 계산
    const key = digest(input, view);
    // 표본 관측 식별자와 근거 순번의 식별자 생성 함수 반환
    return (sample: InteractionObservationV1, index: number) =>
        `${key}:evidence:${sample.observationId}:${index}`;
}

// 사건 기록의 잡기 행위 참조
function motion(record: IncidentRecordV1) {
    // 첫 행위 참조
    const [first] = record.actions;
    // 잡기 행위 없음 거절
    if (first?.type !== "HOLDING_MOTION") throw new Error("HOLDING_ACTION_MISSING");
    // 잡기 행위 반환
    return first;
}

// 지정 맥락 사실만 바꾼 판례 생성
function facts(changes: Partial<AgentCaseInput["facts"]>): AgentCaseInput {
    // 기본 판례 맥락 사실과 바꿀 사실을 결합한 판례 반환
    return agentCase({ facts: { ...agentCase().facts, ...changes } });
}

describe("incidentMedia", () => {
    it("turns a frame into a point span and drops a zero length clip", () => {
        // 측정 구간이 프레임 시각을 감싸는 프레임 근거 생성
        const point = { ...frame(0, 1000), startMs: 800, endMs: 1200 };
        // 프레임과 길이 0 클립과 양수 길이 클립 생성
        const evidence = [point, clip(1, 1500, 1500), clip(2, 1000, 2000)];
        // 프레임 시각의 시점 구간과 그대로인 양수 길이 클립 확인
        expect(incidentMedia(evidence)).toEqual([
            { ...point, startMs: 1000, endMs: 1000 },
            clip(2, 1000, 2000)
        ]);
    });
});

describe("agentMatch", () => {
    it("copies the four case match fields with no edition and UNVERIFIED", () => {
        // 기본 시험 판례 생성
        const input = agentCase();
        // 네 필드 복사와 판본 없음과 미검증 확인
        expect(agentMatch(input)).toEqual({
            matchId: input.match.matchId,
            competition: input.match.competition,
            season: input.match.season,
            matchDate: input.match.matchDate,
            ifabVersionId: null,
            verification: "UNVERIFIED"
        });
    });
});

describe("agentRecord", () => {
    it("passes the incident contract with digest ids that ignore the match", () => {
        // 기본 판례 생성
        const input = agentCase();
        // 행동 구간 클립과 프레임 근거의 두 표본 결합 시점 생성
        const view = scene([
            shot(1000, [clip(0, 1000, 2000), frame(1, 1000)]),
            shot(1100, [frame(0, 1100)])
        ]);
        // 동작 확인 칸 정의
        const slots = { actionObserved: decided("CONFIRMED", 1000, 1100) };
        // 판례 경기의 사건 기록 생성
        const first = build(input, view, slots);
        // 경기 식별자와 판본이 다른 경기의 사건 기록 생성
        const second = build(input, view, slots, {
            ...agentMatch(input),
            matchId: "match-2",
            ifabVersionId: "edition-2"
        });
        // 사건 기록 계약 통과 확인
        expect(incidentRecordData(first.record)).toBe(true);
        // 시험 계산 지문의 사건 식별자 확인
        expect(first.record.incidentId).toBe(`${digest(input, view)}:incident`);
        // 세 근거 기록 확인
        expect(first.record.evidence).toHaveLength(3);
        // 두 기록의 경기 정보 차이 확인
        expect(second.record.match).not.toEqual(first.record.match);
        // 경기 정보 밖 식별자와 근거 동일 확인
        expect({ ...second.record, match: first.record.match }).toEqual(first.record);
        // 근거 경로 대응 동일 확인
        expect(second.media).toEqual(first.media);
    });

    it("keeps one item per shared clip from the earliest sample and moves paths to media", () => {
        // 같은 클립을 공유하고 뒤 표본에 참조 밖 프레임을 둔 두 표본 생성
        const [early, late] = [
            shot(1000, [clip(0, 1000, 2000), frame(1, 1000)]),
            shot(1100, [frame(0, 1100), clip(1, 1000, 2000), frame(2, 2500)])
        ];
        // 기본 판례 생성
        const input = agentCase();
        // 두 표본 결합 시점 생성
        const view = scene([early, late]);
        // 표본 근거 식별자 생성 함수 정의
        const mark = marks(input, view);
        // 동작 확인 칸의 사건 기록 생성
        const { record, media } = build(input, view, {
            actionObserved: decided("CONFIRMED", 1000, 1100)
        });
        // 앞 표본 클립 하나와 두 프레임의 묶음 순서 확인
        expect(record.evidence.map((e) => e.id)).toEqual([
            mark(early, 0),
            mark(early, 1),
            mark(late, 0)
        ]);
        // 프레임 항목의 시점 구간 확인
        expect(
            record.evidence.filter((e) => e.kind === "FRAME").map((e) => [e.startMs, e.endMs])
        ).toEqual([[1000, 1000], [1100, 1100]]);
        // 기록 근거의 경로 키 없음 확인
        expect(record.evidence.filter((e) => "path" in e)).toEqual([]);
        // 근거 경로 대응 키와 기록 근거 식별자 일치 확인
        expect([...media.keys()]).toEqual(record.evidence.map((e) => e.id));
        // 근거 경로 대응 값의 영상 파일 경로 확인
        expect([...media.values()]).toEqual([
            "clips/1000-2000.mp4",
            "frames/1000.jpg",
            "frames/1100.jpg"
        ]);
    });

    it("spans the segment over the case and all evidence with string continuity ids", () => {
        // 맥락 사실 하나를 확인한 판례 생성
        const input = facts({ actorIsPlayer: KNOWN });
        // 판례 구간 밖까지 덮는 클립의 연속 구간 7 결합 시점 생성
        const wide = { ...scene([shot(1000, [clip(0, 500, 2500)])]), continuityId: 7 };
        // 판례 구간 안 프레임만의 결합 시점 생성
        const inner = scene([shot(1500, [frame(0, 1500)])]);
        // 넓은 클립 시점의 사건 기록 생성
        const { record } = build(input, wide);
        // 근거를 덮는 영상 구간 확인
        expect(record.segments).toEqual([{
            id: "s1",
            shotId: "s1",
            cameraId: null,
            startMs: 500,
            endMs: 2500,
            playbackSpeed: "UNKNOWN",
            replayState: "UNKNOWN",
            matchClockMs: null
        }]);
        // 판례 구간을 덮는 영상 구간 확인
        expect(build(input, inner).record.segments[0]).toMatchObject({
            startMs: 1000,
            endMs: 2000
        });
        // 문자열 연속 구간 식별자의 트랙 조각 확인
        expect(record.actors.map((a) => a.tracklets)).toEqual([
            [{ segmentId: "s1", continuityId: "7", trackId: "t1" }],
            [{ segmentId: "s1", continuityId: "7", trackId: "t2" }]
        ]);
    });

    it("confirms a covered case team and marks an unknown team CASE_FACT_UNKNOWN", () => {
        // 행위자 팀만 확인한 판례 생성
        const input = agentCase({ teams: { actor: TEAM, target: agentCase().teams.target } });
        // 행동 구간 클립 표본 생성
        const sample = shot(1000, [clip(0, 1000, 2000)]);
        // 결합 시점 생성
        const view = scene([sample]);
        // 사건 기록 생성
        const { record } = build(input, view);
        // 행위자 팀 식별자와 판례 근거 확인 주장 확인
        expect(record.actors[0]).toEqual({
            id: `${digest(input, view)}:actor:0`,
            tracklets: [{ segmentId: "s1", continuityId: "0", trackId: "t1" }],
            teamId: "team-a",
            teamAssignment: {
                id: `${digest(input, view)}:team:0`,
                state: "CONFIRMED",
                origin: "EVENT_LINK",
                method: ARCHIVE,
                evidenceIds: [marks(input, view)(sample, 0)],
                confidence: null,
                reasons: []
            }
        });
        // 대상 팀의 빈 식별자와 판례 사실 미확인 주장 확인
        expect(record.actors[1]).toMatchObject({
            teamId: null,
            teamAssignment: { state: "UNKNOWN", evidenceIds: [], reasons: ["CASE_FACT_UNKNOWN"] }
        });
    });

    it("nulls a confirmed team without case evidence as DECISIVE_EVIDENCE_MISSING", () => {
        // 행위자 팀만 확인한 판례 생성
        const input = agentCase({ teams: { actor: TEAM, target: agentCase().teams.target } });
        // 판례 구간을 덮지 않는 클립 표본 결합 시점 생성
        const view = scene([shot(1000, [clip(0, 1200, 1500)])]);
        // 빈 팀 식별자와 결정 근거 없음 주장 확인
        expect(build(input, view).record.actors[0]).toMatchObject({
            teamId: null,
            teamAssignment: {
                state: "UNKNOWN",
                evidenceIds: [],
                reasons: ["DECISIVE_EVIDENCE_MISSING"]
            }
        });
    });

    it("carries case clips on known context facts and CASE_FACT_UNKNOWN on the rest", () => {
        // 확인과 반박 맥락 사실의 판례 생성
        const input = facts({ actorIsPlayer: KNOWN, opponents: DENIED });
        // 행동 구간 클립과 구간 안 프레임 표본 생성
        const sample = shot(1000, [clip(0, 1000, 2000), frame(1, 1000)]);
        // 결합 시점 생성
        const view = scene([sample]);
        // 잡기 행위 맥락 참조
        const { context } = motion(build(input, view).record);
        // 판례 클립 근거 식별자 목록 생성
        const ids = [marks(input, view)(sample, 0)];
        // 확인 맥락의 판례 클립 근거 주장 확인
        expect(context.actorIsPlayer).toEqual({
            id: `${digest(input, view)}:context:actorIsPlayer`,
            state: "CONFIRMED",
            origin: "EVENT_LINK",
            method: ARCHIVE,
            evidenceIds: ids,
            confidence: null,
            reasons: []
        });
        // 반박 맥락의 판례 클립 근거 주장 확인
        expect(context.opponents).toMatchObject({
            state: "REFUTED",
            evidenceIds: ids,
            reasons: []
        });
        // 나머지 일곱 맥락의 판례 사실 미확인 주장 확인
        expect(
            INCIDENT_CONTEXT_KEYS.filter((k) => k !== "actorIsPlayer" && k !== "opponents")
                .map((k) => [context[k].state, context[k].evidenceIds, context[k].reasons])
        ).toEqual(Array.from({ length: 7 }, () => ["UNKNOWN", [], ["CASE_FACT_UNKNOWN"]]));
    });

    it("marks a known context fact DECISIVE_EVIDENCE_MISSING without case evidence", () => {
        // 확인 맥락 사실의 판례 생성
        const input = facts({ actorIsPlayer: KNOWN });
        // 판례 구간을 덮지 않는 클립과 구간 밖 프레임 표본 결합 시점 생성
        const view = scene([shot(1000, [clip(0, 1200, 1500), frame(1, 2500)])]);
        // 결정 근거 없음 주장 확인
        expect(motion(build(input, view).record).context.actorIsPlayer).toMatchObject({
            state: "UNKNOWN",
            evidenceIds: [],
            reasons: ["DECISIVE_EVIDENCE_MISSING"]
        });
    });

    it("falls back to frames inside the case span when no clip covers it", () => {
        // 확인 맥락 사실의 판례 생성
        const input = facts({ actorIsPlayer: KNOWN });
        // 덮지 않는 클립과 구간 안팎 프레임의 두 표본 생성
        const [early, late] = [
            shot(1000, [clip(0, 1200, 1500), frame(1, 1000), frame(2, 2500)]),
            shot(1100, [frame(0, 1100)])
        ];
        // 두 표본 결합 시점 생성
        const view = scene([early, late]);
        // 표본 근거 식별자 생성 함수 정의
        const mark = marks(input, view);
        // 판례 구간 안 프레임 근거의 확인 주장 확인
        expect(motion(build(input, view).record).context.actorIsPlayer).toMatchObject({
            state: "CONFIRMED",
            evidenceIds: [mark(early, 1), mark(late, 0)],
            reasons: []
        });
    });

    it("gives the six observations the calibration method and MODEL_ESTIMATE origin", () => {
        // 기본 판례 생성
        const input = agentCase();
        // 행동 구간 클립 표본 결합 시점 생성
        const view = scene([shot(1000, [clip(0, 1000, 2000)])]);
        // 동작 확인 칸과 나머지 미확인 칸의 관측 주장 참조
        const { observations } = motion(
            build(input, view, { actionObserved: decided("CONFIRMED", 1000, 1100) }).record
        );
        // 잡기 관측 키 순서 확인
        expect(Object.keys(observations)).toEqual(HOLDING);
        // 여섯 관측의 모델 추정 출처와 보정 방법 확인
        expect(Object.values(observations).map((o) => [o.origin, o.method])).toEqual(
            HOLDING.map(() => ["MODEL_ESTIMATE", agentPreset.method])
        );
        // 확인 칸의 식별자와 상태와 빈 사유 확인
        expect(observations.actionObserved).toMatchObject({
            id: `${digest(input, view)}:observation:actionObserved`,
            state: "CONFIRMED",
            confidence: null,
            reasons: []
        });
        // 미확인 칸의 빈 근거와 칸 사유 확인
        expect(observations.pulling).toMatchObject({
            state: "UNKNOWN",
            evidenceIds: [],
            reasons: PENDING.reasons
        });
    });

    it("orders observation evidence as action clip then decision clips then frames", () => {
        // 기본 판례 생성
        const input = agentCase();
        // 섞인 순서의 결정 구간 클립과 행동 구간 클립과 프레임의 네 표본 생성
        const [a, b, c, d] = [
            shot(1000, [
                frame(0, 1000),
                clip(1, 1100, 1400),
                clip(2, 1100, 1300),
                clip(3, 1050, 1300),
                clip(4, 900, 2100)
            ]),
            shot(1100, [frame(0, 1100)]),
            shot(1200, [
                frame(2, 1200, "frames/1200-b.jpg"),
                frame(10, 1200, "frames/1200-a.jpg")
            ]),
            shot(1300, [frame(0, 1300)])
        ];
        // 네 표본 결합 시점 생성
        const view = scene([a, b, c, d]);
        // 표본 근거 식별자 생성 함수 정의
        const mark = marks(input, view);
        // 결정 구간 1100부터 1300까지의 동작 확인 칸 관측 주장 참조
        const { observations } = motion(
            build(input, view, { actionObserved: decided("CONFIRMED", 1100, 1300) }).record
        );
        // 행동 구간 클립과 시각 순 결정 구간 클립과 부호 단위 식별자 순 프레임 확인
        expect(observations.actionObserved.evidenceIds).toEqual([
            mark(a, 4),
            mark(a, 3),
            mark(a, 2),
            mark(a, 1),
            mark(b, 0),
            mark(c, 10),
            mark(c, 2),
            mark(d, 0)
        ]);
    });

    it("keeps both clips and the first 126 frames under the 128 cap", () => {
        // 0부터 20000까지의 판례 생성
        const input = agentCase({ startMs: 0, endMs: 20000 });
        // 결정 구간 클립과 행동 구간 클립을 더한 첫 프레임 표본 생성
        const head = shot(0, [frame(0, 0), clip(1, 0, 19900), clip(2, 0, 20000)]);
        // 100 간격의 나머지 프레임 표본 199개 생성
        const rest = Array.from({ length: 199 }, (_, i) =>
            shot((i + 1) * 100, [frame(0, (i + 1) * 100)])
        );
        // 표본 200개 결합 시점 생성
        const view = scene([head, ...rest]);
        // 표본 근거 식별자 생성 함수 정의
        const mark = marks(input, view);
        // 결정 구간 0부터 19900까지의 동작 확인 칸 사건 기록 생성
        const { record } = build(input, view, { actionObserved: decided("CONFIRMED", 0, 19900) });
        // 두 클립과 앞 프레임 126개 확인
        expect(motion(record).observations.actionObserved.evidenceIds).toEqual([
            mark(head, 2),
            mark(head, 1),
            mark(head, 0),
            ...rest.slice(0, 125).map((s) => mark(s, 0))
        ]);
        // 참조 근거 128개 기록 확인
        expect(record.evidence).toHaveLength(128);
    });

    it("keeps the first 32 of 40 unknown slot reasons with no evidence", () => {
        // 사유 40개 생성
        const reasons = Array.from({ length: 40 }, (_, i) => `REASON_${i}`);
        // 기본 판례 생성
        const input = agentCase();
        // 행동 구간 클립 표본 결합 시점 생성
        const view = scene([shot(1000, [clip(0, 1000, 2000)])]);
        // 사유 40개 당기기 미확인 칸의 관측 주장 참조
        const { observations } = motion(
            build(input, view, { pulling: { ...PENDING, reasons } }).record
        );
        // 앞 사유 32개와 빈 근거 확인
        expect(observations.pulling).toMatchObject({
            state: "UNKNOWN",
            evidenceIds: [],
            reasons: reasons.slice(0, 32)
        });
    });

    it("downgrades decided slots without evidence in their span to the two missing reasons", () => {
        // 기본 판례 생성
        const input = agentCase();
        // 판례 구간을 덮지 않는 클립과 결정 구간 밖 프레임 표본 결합 시점 생성
        const view = scene([shot(1000, [clip(0, 1000, 1400), frame(1, 1000)])]);
        // 근거 없는 결정 구간의 확인 칸과 반박 칸 관측 주장 참조
        const { observations } = motion(build(input, view, {
            actionObserved: decided("CONFIRMED", 1500, 1700),
            bodyOrEquipmentContact: decided("REFUTED", 1500, 1700)
        }).record);
        // 두 칸의 미확인과 빈 근거와 두 사유 확인
        expect(
            [observations.actionObserved, observations.bodyOrEquipmentContact]
                .map((o) => [o.state, o.evidenceIds, o.reasons])
        ).toEqual([["UNKNOWN", [], MISSING], ["UNKNOWN", [], MISSING]]);
    });

    it("throws AGENT_RECORD_INVALID for a null slot or a decided slot without a span", () => {
        // 기본 판례 생성
        const input = agentCase();
        // 행동 구간 클립 표본 결합 시점 생성
        const view = scene([shot(1000, [clip(0, 1000, 2000)])]);
        // 당기기 칸만 비운 실행 결과 생성
        const partial = run({}, HOLDING.filter((k) => k !== "pulling"));
        // 빈 칸 거절 확인
        expect(() => agentRecord({
            input,
            view,
            run: partial,
            match: agentMatch(input),
            method: agentPreset.method
        })).toThrow("AGENT_RECORD_INVALID");
        // 결정 구간 시작 없는 확인 칸 거절 확인
        expect(() =>
            build(input, view, { pulling: { ...decided("CONFIRMED", 1000, 1100), startMs: null } })
        ).toThrow("AGENT_RECORD_INVALID");
    });

    it("throws AGENT_RECORD_INVALID when the record fails the incident contract", () => {
        // 기본 판례 생성
        const input = agentCase();
        // 판례 트랙과 다른 구간의 결합 시점 생성
        const view = { ...scene([shot(1000, [clip(0, 1000, 2000)])]), segmentId: "s2" };
        // 트랙 조각 구간 불일치 거절 확인
        expect(() => build(input, view)).toThrow("AGENT_RECORD_INVALID");
    });
});
