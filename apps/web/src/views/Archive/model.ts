// 조항 묶음과 검색 대상 구성에 필요한 자료 형식과 함수 읽음
import type { RuleGuideCheckpoint } from "@replay/shared-types";
import { citationGroups } from "../../components/AssistPanel/guide";

// 조항 묶음 목록의 출처 요약 문자열 생성
export const provenanceText = (groups: ReturnType<typeof citationGroups>): string => {
    const hasVerbatim = groups.some((group) => group.kind === "verbatim");
    const hasSummary = groups.some((group) => group.kind === "summary");
    if (hasVerbatim && hasSummary) return "원문·요약";
    if (hasVerbatim) return "공식 원문";
    return "조항 요약";
};

// 체크포인트의 검색 대상 텍스트 결합
export const searchableText = (item: RuleGuideCheckpoint): string => {
    const groups = citationGroups(item.citations);
    const pieces = [item.condition, item.criterion];
    for (const group of groups) {
        if (group.topic) pieces.push(group.topic);
        if (group.translation) pieces.push(group.translation);
        if (group.summaryText) pieces.push(group.summaryText);
        if (group.quote) pieces.push(group.quote);
        for (const ref of group.refs) pieces.push(ref.label);
    }
    return pieces.join(" ").toLowerCase();
};

// 체크포인트 본문에 인라인 표시할 중복 없는 짧은 조항 태그 목록 구성
export const compactClauseTags = (groups: ReturnType<typeof citationGroups>): readonly string[] => {
    const labels: string[] = [];
    const seen = new Set<string>();
    for (const group of groups) {
        const firstCode = group.refs[0]?.label.replace(/^IFAB \d{4}-\d{2} · /, "") ?? "";
        const label = group.topic ? `${group.topic} · ${firstCode}` : firstCode;
        if (!label || seen.has(label)) continue;
        seen.add(label);
        labels.push(label);
    }
    return labels;
};
