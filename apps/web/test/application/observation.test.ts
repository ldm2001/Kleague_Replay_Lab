import { describe, expect, it } from "vitest";
import { crossCheckData, observationData } from "@replay/shared-types";
import { reviewFacts, reviewValues } from "../../src/components/FactPanel/model";
import { judgment } from "../fixtures/result";

describe("영상 관찰 계약", () => {
    it("미확인값의 임의 확정 차단", () => {
        // 선택하지 않은 불리언 조건은 거짓 값로 변환하지 않음
        expect(reviewFacts({}, ["shot"])).toBeNull();
        // 접촉이 미확인인 입력에서 규정 사실을 생성하지 않음 확인
        expect(
            reviewFacts({ ...reviewValues(judgment.facts), contact: "UNKNOWN" }, ["shot"])
        ).toBeNull();
        // 사실 결과의 빈 값 확인
        expect(reviewFacts(reviewValues(judgment.facts), [])).toBeNull();
    });
    it("모델 응답 형식 검증", () => {
        // 판정이나 빈 근거를 모델 관찰로 수용하지 않음
        const value = {
            model: "gemma3:12b",
            category: "UNKNOWN",
            contact: "UNKNOWN",
            displacement: "uncertain",
            camera: "LOW",
            summary: "접촉 확인 어려움",
            timestamps: [100, 200]
        };
        // 관측 자료 결과의 기대값 참 일치 확인
        expect(observationData(value)).toBe(true);
        // 관측 자료 결과의 기대값 거짓 일치 확인
        expect(observationData({ ...value, contact: "FOUL" })).toBe(false);
        // 관측 자료 결과의 기대값 거짓 일치 확인
        expect(observationData({ ...value, category: ["PUSHING"] })).toBe(false);
        // 관측 자료 결과의 기대값 거짓 일치 확인
        expect(observationData({ ...value, timestamps: [] })).toBe(false);
        // 관측 자료 결과의 기대값 거짓 일치 확인
        expect(observationData({ ...value, timestamps: [NaN] })).toBe(false);
    });
    it("사후 교차 대조 응답 형식 검증", () => {
        const value = {
            schemaVersion: "scene-crosscheck-v1",
            model: "gemini-3.5-flash-lite",
            verdict: "AGREE",
            sceneType: "OFFSIDE_FLAG",
            cues: ["ASSISTANT_FLAG"],
            confidence: 0.86,
            summary: "부심이 깃발을 들고 경기가 멈춘 장면",
            timestamps: [1200, 2400]
        };
        expect(crossCheckData(value)).toBe(true);
        expect(observationData(value)).toBe(true);
        expect(crossCheckData({ ...value, verdict: "FOUL" })).toBe(false);
        expect(crossCheckData({ ...value, sceneType: "INVALID" })).toBe(false);
        expect(crossCheckData({ ...value, cues: ["BAD_CUE"] })).toBe(false);
        expect(crossCheckData({ ...value, confidence: 1.5 })).toBe(false);
        expect(crossCheckData({ ...value, summary: "   " })).toBe(false);
        expect(crossCheckData({ ...value, timestamps: [] })).toBe(false);
        expect(
            crossCheckData({
                ...value,
                sceneType: "FACE_STRIKE_OR_INJURY",
                cues: ["FACE_OR_HEAD_HIT", "HANDBALL_GESTURE", "YELLOW_CARD_ONLY"]
            })
        ).toBe(true);
        expect(crossCheckData({ ...value, sceneType: "HANDBALL_APPEAL" })).toBe(true);
        expect(crossCheckData({ ...value, sceneType: "PENALTY_NON_CALL" })).toBe(true);
        expect(crossCheckData({ ...value, sceneType: "CARD_SEVERITY_REVIEW" })).toBe(true);
        expect(crossCheckData({ ...value, sceneType: "DELAY_OR_DISSENT_CARD" })).toBe(true);
    });
});
