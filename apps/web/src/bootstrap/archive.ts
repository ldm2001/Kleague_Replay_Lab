// 정형 규정 기준 조회 기능 가져옴
import { DUAL_EDITION_NOTICE, reviewRuleGuides } from "@replay/rule-data";
// 검토 보조 묶음 형식 가져옴
import type { ReviewAssistView } from "@replay/shared-types";

// 독립 IFAB 규정 아카이브 화면에 전달할 자료 조립
export const archiveAssist = (): ReviewAssistView => ({
    editionNotice: DUAL_EDITION_NOTICE,
    matchedMatchKey: null,
    ruleGuides: reviewRuleGuides(),
    reviewScenes: [],
    precedents: []
});
