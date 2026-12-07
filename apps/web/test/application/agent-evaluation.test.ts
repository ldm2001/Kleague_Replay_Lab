// 규정 에이전트 진단 평가 생성 시험
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { KNOWN_RULE_VERSION_IDS } from "@replay/rule-data";
import {
    INCIDENT_OBSERVATION_KEYS,
    type AgentFact,
    type IncidentRecordV1,
    type InteractionObservationV1
} from "@replay/shared-types";
import type { AgentRun } from "../../src/application/use-cases/agent/controller";
import {
    agentEvaluation,
    type AgentMethods
} from "../../src/application/use-cases/agent/evaluation";
import {
    agentMemory,
    memoryWrite,
    type AgentSlot
} from "../../src/application/use-cases/agent/memory";
import { agentMatch, agentRecord } from "../../src/application/use-cases/agent/record";
import { agentView, type AgentView } from "../../src/application/use-cases/agent/view";
import { agentCase, agentPreset, agentSample } from "../fixtures/agent";

// 잡기 관측 키 목록 정의
const HOLDING = INCIDENT_OBSERVATION_KEYS.HOLDING_MOTION;

// 알려진 규정 판본 목록의 첫 판본 참조
const edition = KNOWN_RULE_VERSION_IDS[0];

// 규정 판본 목록 비어 있음 거절
if (edition === undefined) throw new Error("EDITION_MISSING");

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

// 시험 보정 방법과 여섯 관측 키의 서버 고정 검증 방법 목록 정의
const METHODS: AgentMethods = [{
    id: "brain-agent",
    version: agentPreset.method.version,
    validationReportSha256: "a".repeat(64),
    factKeys: HOLDING.map((k) => `observations.${k}`)
}];

// 관측 근거 항목의 자료 구조 정의
type Evidence = InteractionObservationV1["evidence"][number];

// 사실별 지정 칸의 자료 구조 정의
type Slots = Partial<Record<AgentFact, AgentSlot>>;

// 문자열 내용 해시 계산
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

// 지정 순번과 구간의 클립 근거 생성
function clip(evidenceIndex: number, startMs: number, endMs: number): Evidence {
    // 구간 이름의 클립 경로 정의
    const path = `clips/${startMs}-${endMs}.mp4`;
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

// 판례 구간 전체 클립 표본 하나의 결합 시점 생성
function bound(): AgentView {
    // 1000 시각 표본의 시점 결합 결과 참조
    const { view } = agentView(
        [{ ...agentSample({ timestampMs: 1000 }), evidence: [clip(0, 1000, 2000)] }],
        agentCase()
    );
    // 결합 실패 거절
    if (view === null) throw new Error("VIEW_MISSING");
    // 결합 시점 반환
    return view;
}

// 결정 구간의 결정 칸 생성
function decided(state: "CONFIRMED" | "REFUTED", startMs: number, endMs: number): AgentSlot {
    // 사유와 표본 시각과 측정값 없는 결정 칸 반환
    return { state, reasons: [], startMs, endMs, frames: [], measure: null, direction: null };
}

// 지정 칸과 나머지 선행 미확인 칸의 빈 이력 실행 결과 생성
function run(slots: Slots): AgentRun {
    // 잡기 관측 키 순서로 칸을 기록한 기억 생성
    const memory = HOLDING.reduce(
        (done, fact) => memoryWrite(done, fact, slots[fact] ?? PENDING),
        agentMemory()
    );
    // 빈 이력의 실행 결과 반환
    return { memory, trace: [] };
}

// 지정 칸과 경기 정보의 사건 기록 생성
function build(
    slots: Slots = {},
    match: IncidentRecordV1["match"] = agentMatch(agentCase())
): IncidentRecordV1 {
    // 기본 판례와 시험 보정 방법의 사건 기록 반환
    return agentRecord({
        input: agentCase(),
        view: bound(),
        run: run(slots),
        match,
        method: agentPreset.method
    }).record;
}

// 사건 기록 근거의 식별자별 내용 해시 대응 생성
const hashes = (record: IncidentRecordV1) =>
    new Map(record.evidence.map((e) => [e.id, e.contentSha256]));

// 사건 기록의 잡기 행위 참조
function motion(record: IncidentRecordV1) {
    // 첫 행위 참조
    const [first] = record.actions;
    // 잡기 행위 없음 거절
    if (first?.type !== "HOLDING_MOTION") throw new Error("HOLDING_ACTION_MISSING");
    // 잡기 행위 반환
    return first;
}

// 동작 확인과 접촉 반박의 결정 칸 정의
const DECIDED: Slots = {
    actionObserved: decided("CONFIRMED", 1000, 1100),
    bodyOrEquipmentContact: decided("REFUTED", 1000, 1100)
};

describe("agentEvaluation", () => {
    it("returns admission evaluations and reasons without a publicResults key", () => {
        // 선행 미확인 칸의 사건 기록 생성
        const record = build();
        // 시험 방법의 진단 평가 생성
        const result = agentEvaluation(record, hashes(record), METHODS);
        // 세 키 순서 확인
        expect(Object.keys(result)).toEqual(["admission", "evaluations", "reasons"]);
        // 공개 투영 키 없음 확인
        expect("publicResults" in result).toBe(false);
    });

    it("admits no fact under an empty method list", () => {
        // 동작 확인과 접촉 반박의 사건 기록 생성
        const record = build(DECIDED);
        // 빈 방법 목록의 승인 사실 없음 확인
        expect(agentEvaluation(record, hashes(record), []).admission.factIds.size).toBe(0);
    });

    it("admits the two decided observations under the matching method", () => {
        // 동작 확인과 접촉 반박의 사건 기록 생성
        const record = build(DECIDED);
        // 잡기 관측 주장 참조
        const { observations } = motion(record);
        // 두 결정 관측 주장만 승인 확인
        expect(agentEvaluation(record, hashes(record), METHODS).admission.factIds).toEqual(
            new Set([observations.actionObserved.id, observations.bodyOrEquipmentContact.id])
        );
    });

    it("reports RULE_CONTEXT_UNAVAILABLE with no evaluations without an edition", () => {
        // 판본 없는 미검증 경기의 사건 기록 생성
        const record = build(DECIDED);
        // 시험 방법의 진단 평가 생성
        const result = agentEvaluation(record, hashes(record), METHODS);
        // 규정 문맥 없음 사유 확인
        expect(result.reasons).toEqual(["RULE_CONTEXT_UNAVAILABLE"]);
        // 빈 평가 목록 확인
        expect(result.evaluations).toEqual([]);
    });

    it("evaluates one action under the edition of a VERIFIED match", () => {
        // 첫 판본의 검증 경기 정보 생성
        const match: IncidentRecordV1["match"] = {
            ...agentMatch(agentCase()),
            ifabVersionId: edition,
            verification: "VERIFIED"
        };
        // 검증 경기의 사건 기록 생성
        const record = build(DECIDED, match);
        // 시험 방법의 진단 평가 생성
        const result = agentEvaluation(record, hashes(record), METHODS);
        // 행위 하나의 평가 확인
        expect(result.evaluations).toHaveLength(1);
        // 경기 판본의 적용 판본 확인
        expect(result.evaluations[0]?.ruleVersionId).toBe(edition);
        // 보류 사유 없음 확인
        expect(result.reasons).toEqual([]);
    });
});
