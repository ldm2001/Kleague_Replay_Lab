// 규정 에이전트 판례 시점 결합 시험
import { describe, expect, it } from "vitest";
import { agentCaseData, interactionData } from "@replay/shared-types";
import { agentView } from "../../src/application/use-cases/agent/view";
import { agentCase, agentSample } from "../fixtures/agent";

// 원형과 다른 후보 식별자 정의
const OTHER = `candidate-${"d".repeat(64)}`;

describe("agent fixture", () => {
    it("builds a case that passes the case format check", () => {
        // 기본 시험 판례의 형식 검사 결과 참 확인
        expect(agentCaseData(agentCase())).toBe(true);
    });

    it("builds shifted samples that pass the interaction format check", () => {
        // 이동한 시각과 높이와 측정값 하나의 표본 생성
        const sample = agentSample({
            timestampMs: 1500,
            height: 1000,
            values: { aLeftWristToBTorso: 40 }
        });
        // 관측 형식 검사 결과 참 확인
        expect(interactionData(sample)).toBe(true);
        // 프레임과 관측 종료 시각 이동 확인
        expect([sample.frame.timestampMs, sample.endMs]).toEqual([1500, 1500]);
        // 지정 측정값의 측정 상태 확인
        expect(sample.measurements.aLeftWristToBTorso).toMatchObject({
            state: "MEASURED",
            value: 40,
            endMs: 1500
        });
        // 지정하지 않은 측정 키 열넷의 측정 불가 확인
        expect(
            Object.values(sample.measurements).filter(
                (m) => m.state === "UNKNOWN" && m.value === null
            )
        ).toHaveLength(14);
    });

    it("rejects a measurement key outside the interaction contract", () => {
        // 계약 밖 측정 키 거절 확인
        expect(() => agentSample({ timestampMs: 1000, values: { wrist: 1 } }))
            .toThrow("AGENT_SAMPLE_KEY_UNKNOWN");
    });
});

describe("agentView", () => {
    it("binds one sorted view with its bounds and actor side A", () => {
        // 시각 순서가 섞인 표본 생성
        const samples = [1200, 1000, 1100].map((timestampMs) => agentSample({ timestampMs }));
        // 기본 판례에 결합
        const { view, reasons } = agentView(samples, agentCase());
        // 실패 사유 없음 확인
        expect(reasons).toEqual([]);
        // 프레임 시각 순 정렬 확인
        expect(view?.samples.map((s) => s.frame.timestampMs)).toEqual([1000, 1100, 1200]);
        // 후보와 구간과 행위자 쪽과 시작과 종료 시각 확인
        expect(view).toMatchObject({
            candidateId: samples[0]?.candidateId,
            continuityId: 0,
            segmentId: "s1",
            actorSide: "A",
            startMs: 1000,
            endMs: 1200
        });
    });

    it("sets actor side B when the case actor is the second participant", () => {
        // 기본 판례 트랙 참조
        const { tracks } = agentCase();
        // 행위자와 대상 트랙을 바꾼 판례 생성
        const swapped = agentCase({ tracks: { actor: tracks.target, target: tracks.actor } });
        // 바꾼 판례에 결합
        const { view } = agentView([agentSample({ timestampMs: 1000 })], swapped);
        // 둘째 참여자 행위자 쪽 확인
        expect(view?.actorSide).toBe("B");
    });

    it("excludes other segments and pairs and out of window samples with inclusive bounds", () => {
        // 판례 범위 경계 시각의 표본 생성
        const kept = [agentSample({ timestampMs: 1000 }), agentSample({ timestampMs: 2000 })];
        // 다른 구간과 다른 트랙 쌍과 범위 밖 표본 생성
        const dropped = [
            agentSample({ timestampMs: 1500, segmentId: "s2" }),
            agentSample({ timestampMs: 1500, tracks: ["t1", "t3"] }),
            agentSample({ timestampMs: 999 }),
            agentSample({ timestampMs: 2001 })
        ];
        // 섞은 표본을 기본 판례에 결합
        const { view, reasons } = agentView([...dropped, ...kept], agentCase());
        // 실패 사유 없음 확인
        expect(reasons).toEqual([]);
        // 경계 시각 표본만 결합 확인
        expect(view?.samples).toEqual(kept);
    });

    it("reports BOUND_VIEW_MISSING when nothing binds", () => {
        // 빈 관측 목록 결합 결과 확인
        expect(agentView([], agentCase())).toEqual({
            view: null,
            reasons: ["BOUND_VIEW_MISSING"]
        });
        // 범위 밖 표본만의 결합 결과 확인
        expect(agentView([agentSample({ timestampMs: 2500 })], agentCase())).toEqual({
            view: null,
            reasons: ["BOUND_VIEW_MISSING"]
        });
    });

    it("reports BOUND_VIEW_AMBIGUOUS for two candidates", () => {
        // 후보 식별자가 다른 두 표본 생성
        const samples = [
            agentSample({ timestampMs: 1000 }),
            agentSample({ timestampMs: 1100, candidateId: OTHER })
        ];
        // 두 후보 묶음의 결합 모호 확인
        expect(agentView(samples, agentCase())).toEqual({
            view: null,
            reasons: ["BOUND_VIEW_AMBIGUOUS"]
        });
    });

    it("reports BOUND_VIEW_AMBIGUOUS for two continuity ids", () => {
        // 연속 구간 식별자가 다른 두 표본 생성
        const samples = [
            agentSample({ timestampMs: 1000 }),
            agentSample({ timestampMs: 1100, continuityId: 1 })
        ];
        // 두 연속 구간 묶음의 결합 모호 확인
        expect(agentView(samples, agentCase())).toEqual({
            view: null,
            reasons: ["BOUND_VIEW_AMBIGUOUS"]
        });
    });

    it("reports BOUND_VIEW_AMBIGUOUS for a duplicate frame time", () => {
        // 같은 시각의 두 표본 생성
        const samples = [agentSample({ timestampMs: 1000 }), agentSample({ timestampMs: 1000 })];
        // 같은 시각 중복의 결합 모호 확인
        expect(agentView(samples, agentCase())).toEqual({
            view: null,
            reasons: ["BOUND_VIEW_AMBIGUOUS"]
        });
    });
});
