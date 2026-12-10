import { describe, expect, it } from "vitest";
import { duration, range, time } from "./model";

// 장면 시각과 길이 문구 시험
describe("scene time copy", () => {
    it("formats start and end times with the scene length", () => {
        // 1분 미만 장면의 시각과 길이 문구 확인
        expect(range(241000, 273000)).toBe("04:01 ~ 04:33 · 32초");
        // 음수 시각의 0초 보정 확인
        expect(time(-500)).toBe("00:00");
    });

    it("reads lengths of a minute or more as minutes and seconds", () => {
        // 분과 초가 함께 있는 길이 문구 확인
        expect(duration(72000)).toBe("1분 12초");
        // 남은 초가 없는 길이 문구 확인
        expect(duration(120000)).toBe("2분");
        // 음수 길이의 0초 보정 확인
        expect(duration(-1000)).toBe("0초");
    });
});
