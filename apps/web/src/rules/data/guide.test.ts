import { describe, expect, it } from "vitest";
import { reviewRuleGuides } from "./guide";

// 판본 접두어를 뗀 공통 조항 키 생성
const baseKey = (ruleId: string): string => ruleId.replace(/^ifab-\d{4}-\d{2}-/, "");

describe("reviewRuleGuides", () => {
    it("accurately describes 2026-27 restart edition differences including Law 5.3", () => {
        // 프리킥 · PK 주제 조회
        const restart = reviewRuleGuides().find((topic) => topic.id === "RESTART_DECISION");
        expect(restart).toBeDefined();
        expect(restart!.editionDifference).toContain("Law 12.3");
        expect(restart!.editionDifference).toContain("12.4");
        expect(restart!.editionDifference).toContain("Law 5.3");
        expect(restart!.editionDifference).toContain("잘못된 재개");
    });

    it("never claims two editions are identical when cited texts differ", () => {
        // 모든 주제의 2025-26과 2026-27 조항 본문 비교
        for (const topic of reviewRuleGuides()) {
            const ed25 = topic.editions.find((e) => e.edition === "2025-26");
            const ed26 = topic.editions.find((e) => e.edition === "2026-27");
            if (!ed25 || !ed26) continue;
            const map25 = new Map(ed25.citations.map((c) => [baseKey(c.ruleId), c.quoteSnapshot]));
            const hasDiff = ed26.citations.some((c) => {
                const prev = map25.get(baseKey(c.ruleId));
                return prev === undefined || prev !== c.quoteSnapshot;
            });
            if (hasDiff) {
                expect(topic.editionDifference ?? "").not.toMatch(/모두.*같습니다/);
            }
        }
    });

    it("keeps 2025-26 and 2026-27 VAR 1.1 citations adjacent in the first VAR checkpoint", () => {
        // VAR 개입 첫 항목의 인용 순서 확인
        const varTopic = reviewRuleGuides().find((topic) => topic.id === "VAR_INTERVENTION");
        const first = varTopic?.items?.[0];
        expect(first).toBeDefined();
        const ids = first!.citations.map((c) => c.ruleId);
        const idx25 = ids.indexOf("ifab-2025-26-var-1-1-categories");
        const idx26 = ids.indexOf("ifab-2026-27-var-1-1-categories");
        expect(idx25).toBeGreaterThanOrEqual(0);
        expect(idx26).toBe(idx25 + 1);
    });
});
