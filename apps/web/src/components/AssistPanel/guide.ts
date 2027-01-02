// 화면 구성에 필요한 공유 자료 형식과 조항 표기 함수 가져옴
import type {
    ReviewGuideTopicId,
    RuleCitation,
    RuleGuideCheckpoint,
    RuleGuideTopic
} from "@replay/shared-types";
import { clause } from "../RulePanel/model";

// 체크포인트 배지의 시각적 강도 구분 정의
type Tone = "safe" | "warn" | "danger" | "info" | "neutral";

// 체크포인트 한 행의 배지 표기와 강도 정의
type Badge = Readonly<{ label: string; tone: Tone }>;

// 같은 인용 문구를 공유하는 판본별 조항 표기 묶음 정의
type CitationRef = Readonly<{ key: string; edition: string; label: string }>;

// 공식 원문 인용과 국문 요약을 명확히 구분한 조항 묶음 정의
type CitationGroup = Readonly<{
    id: string;
    baseKey: string;
    topic: string | null;
    kind: "verbatim" | "summary";
    quote: string;
    translation: string | null;
    summaryText: string | null;
    isEnglish: boolean;
    editionDiffNote: string | null;
    refs: readonly CitationRef[];
}>;

// 주제 메타 정보 형식 정의
type TopicMeta = Readonly<{
    slug: "foul" | "restart" | "var" | "corner";
    label: string;
    button: string;
    tags: readonly string[];
    hint: string;
    hasEditionChange: boolean;
}>;

// 반칙 여부 소그룹 정의
type CheckpointGroup = Readonly<{
    id: string;
    title: string;
    description: string;
    ordered: boolean;
    entries: readonly Readonly<{ item: RuleGuideCheckpoint; index: number }>[];
}>;

// 편집 요약 문구 접두어 패턴 정의
const SUMMARY_PREFIX = /^규정 요약:\s*/;

// 규정 질문별 탐색 메타 정보 정의
const TOPIC_META: Record<ReviewGuideTopicId, TopicMeta> = {
    FOUL_JUDGMENT: {
        slug: "foul",
        label: "반칙 여부",
        button: "반칙 여부 기준",
        tags: ["Law 12", "노파울·카드", "핸드볼·잡기·태클"],
        hint: "Law 12 · 노파울·카드 · 핸드볼·잡기·태클",
        hasEditionChange: false
    },
    RESTART_DECISION: {
        slug: "restart",
        label: "프리킥 · PK",
        button: "프리킥 · PK 기준",
        tags: ["Law 5·12·13·14", "박스 안팎", "어드밴티지"],
        hint: "Law 5·12·13·14 · 박스 안팎 · 어드밴티지",
        hasEditionChange: true
    },
    VAR_INTERVENTION: {
        slug: "var",
        label: "VAR 개입",
        button: "VAR 개입 기준",
        tags: ["VAR 4대 대상", "두 번째 경고", "개입 문턱"],
        hint: "VAR 4대 대상 · 두 번째 경고 · 개입 문턱",
        hasEditionChange: true
    },
    CORNER_RESTART: {
        slug: "corner",
        label: "코너킥",
        button: "코너킥 기준",
        tags: ["Law 11·17", "오프사이드 예외", "코너킥 VAR"],
        hint: "Law 11·17 · 오프사이드 예외 · 코너킥 VAR",
        hasEditionChange: true
    }
};

// 조항 식별자 끝 키별 짧은 한글 주제 보조 표기 정의
const CLAUSE_TOPICS: Readonly<Record<string, string>> = {
    "law-12-1-direct-free-kick": "직접 프리킥 반칙",
    "holding-definition": "잡기 반칙 정의",
    "law-12-1-holding": "잡기 반칙 성립",
    "law-12-1-discipline": "부주의 · 무모함 · 과도한 힘",
    "law-12-1-handball": "핸드볼 반칙 기준",
    "law-12-1-handball-goal": "핸드볼 득점 취소",
    "law-12-2-dangerous-play": "위험한 플레이",
    "law-12-in-play": "인플레이 조건",
    "law-14-penalty": "페널티킥 적용",
    "law-12-continuing-holding": "계속 잡기 위치",
    "law-13-1-beneficiary": "프리킥 수혜 팀",
    "law-5-3-advantage": "어드밴티지 적용",
    "law-5-3-multiple-offences": "복수 위반 처리",
    "var-1-1-categories": "VAR 4대 검토 범주",
    "var-2-reviewable-decisions": "검토 가능 판정",
    "var-2-c-red-cards": "퇴장 판정 검토 범위",
    "var-2-e-corner-kick": "잘못 준 코너킥 검토",
    "var-1-3-clear-and-obvious": "명백한 오류 문턱",
    "var-1-10-restart-closes-window": "재개 전 검토 시한",
    "var-1-2-original-decision-required": "원심 우선 원칙",
    "var-3-replay-speed": "슬로모션 · 정상 속도 기준",
    "var-1-5-final-decision-ofr": "최종 판정 · OFR",
    "law-17-1-corner-procedure": "코너킥 절차",
    "law-11-3-direct-restart-offside": "코너킥 오프사이드 예외"
};

// 영문 IFAB 조항 인용문의 한국어 번역 사전 정의
const QUOTE_TRANSLATIONS: Readonly<Record<string, string>> = {
    "law-12-1-direct-free-kick":
        "선수가 주심이 보기에 부주의하거나 무모하거나 과도한 힘을 사용하여 상대에게 다음 위반 행위를 하면 직접 프리킥이 주어진다: 차징, 상대를 향해 점프, 차기 또는 차려는 시도, 밀기, 가격하거나 가격하려는 시도(박치기 포함), 태클 또는 도전, 걸기 또는 걸려는 시도. 신체 접촉이 수반된 위반은 직접 프리킥으로 처벌한다.",
    "law-12-1-discipline":
        "부주의함은 도전 시 주의나 배려가 부족하거나 조심성 없이 행동하는 경우이며 별도 징계 조치는 필요하지 않다. 무모함은 상대에 대한 위험이나 결과를 무시하고 행동하는 경우이며 반드시 경고해야 한다. 과도한 힘 사용은 필요한 힘의 정도를 넘어서거나 상대의 안전을 위협하는 경우이며 반드시 퇴장시켜야 한다.",
    "ifab-2025-26-var-1-1-categories":
        "비디오 판독 심판(VAR)은 경기 영상에 독립적으로 접근할 수 있는 경기 심판으로, 다음 항목과 관련해 '명백하고 분명한 오류' 또는 '심각하게 놓친 사건'이 발생한 경우에만 주심을 지원할 수 있다: a. 득점/노골 b. 페널티킥/노페널티킥 c. 다이렉트 퇴장(두 번째 경고 제외) d. 선수 오인(주심이 위반 팀의 다른 선수에게 경고 또는 퇴장을 준 경우).",
    "ifab-2026-27-var-1-1-categories":
        "비디오 판독 심판(VAR)은 경기 영상에 독립적으로 접근할 수 있는 경기 심판으로, 다음 항목과 관련해 '명백하고 분명한 오류' 또는 '심각하게 놓친 사건'이 발생한 경우에만 주심을 지원할 수 있다: a. 득점/노골 b. 페널티킥/노페널티킥 c. 퇴장(명백히 잘못된 두 번째 경고 포함) d. 선수 오인(주심이 다른 선수에게 경고 또는 퇴장을 준 경우).",
    "var-2-reviewable-decisions":
        "주심은 경기 결과에 중대한 영향을 미치는 네 가지 범주의 판정·사건에 한해서만 VAR의 지원을 받을 수 있다. 이 모든 상황에서 VAR는 주심이 최초 판정(경기를 계속 진행시키는 결정 포함)을 내린 이후이거나, 심판진이 심각한 사건을 보지 못하고 놓친 경우에만 사용한다.",
    "var-2-c-red-cards":
        "퇴장 대상: 명백한 득점 기회 저지(DOGSO, 특히 위반 위치와 다른 선수들의 위치), 심한 반칙 플레이(또는 무모한 도전), 폭력 행위·물기·침 뱉기, 공격적·모욕적·욕설에 해당하는 행동, 명백히 잘못된 두 번째 경고.",
    "var-2-e-corner-kick":
        "경기 재개를 지연하지 않고 즉시 판정을 바꿀 수 있는 경우의 명백히 잘못 부여된 코너킥(대회 선택 규정).",
    "var-1-10-restart-closes-window":
        "경기가 중단된 뒤 이미 재개됐다면 주심은 '리뷰'를 진행할 수 없다. 다만 선수 오인이거나 폭력 행위, 침 뱉기, 물기 또는 극도로 공격적·모욕적·욕설에 해당하는 퇴장성 위반 가능성이 있는 경우는 예외다.",
    "var-1-2-original-decision-required":
        "주심은 항상 판정을 내려야 한다. 즉 판정을 보류한 채 VAR를 통해 대신 결정하는 것은 허용되지 않으며, 반칙 의심 상황 후 경기를 계속 진행시킨 결정도 검토 대상이 될 수 있다.",
    "var-1-3-clear-and-obvious":
        "주심이 내린 최초 판정은 비디오 검토를 통해 그 판정이 '명백하고 분명한 오류'임이 분명히 드러나지 않는 한 번복되지 않는다.",
    "var-3-replay-speed":
        "VAR는 영상을 정상 속도 또는 슬로모션으로 '체크'할 수 있으나, 일반적으로 슬로모션은 위반·선수 위치, 신체 반칙과 핸드볼의 접촉 지점, 볼 인·아웃(득점/노골 포함) 같은 사실 확인에만 사용해야 하며, 반칙의 '강도'나 핸드볼 반칙 여부 판단에는 정상 속도를 사용해야 한다.",
    "var-1-5-final-decision-ofr":
        "최종 판정은 VAR가 전달한 정보를 바탕으로 하든 주심이 직접 '온필드 리뷰(OFR)'를 거치든 항상 주심이 내린다."
};

// 동일 조항 키에서 판본별 내용 차이가 드러나는 짧은 비교 안내 정의
const EDITION_DIFF_NOTES: Readonly<Record<string, string>> = {
    "var-1-1-categories": "2026-27에서 퇴장 범주에 명백히 잘못된 두 번째 경고가 추가되었습니다",
    "law-5-3-advantage": "2026-27에서 잘못된 재개 상황에도 어드밴티지를 적용하도록 확대되었습니다"
};

// 자주 찾는 논란 상황 빠른 필터 키워드 목록 정의
export const QUICK_FILTERS: readonly string[] = [
    "핸드볼",
    "잡기",
    "태클",
    "PK",
    "두 번째 경고",
    "어드밴티지",
    "오프사이드"
];

// 규정 문서에 자주 나오는 핵심 용어 풀이 목록 정의
export const GLOSSARY_TERMS: readonly Readonly<{ term: string; meaning: string }>[] = [
    {
        term: "DOGSO",
        meaning: "명백한 득점 기회 저지 위반으로 위치·수비수 수·진행 방향을 함께 판단합니다"
    },
    {
        term: "OFR",
        meaning: "주심이 터치라인 모니터로 영상을 직접 확인하는 온필드 리뷰입니다"
    },
    {
        term: "인플레이",
        meaning: "경기가 중단되지 않고 공이 정상적으로 진행 중인 상태를 뜻합니다"
    },
    {
        term: "직접 · 간접 프리킥",
        meaning: "직접 프리킥은 바로 득점할 수 있고 간접 프리킥은 다른 선수가 한 번 더 터치해야 합니다"
    },
    {
        term: "명백하고 분명한 오류",
        meaning: "해석 차이가 아니라 영상상 누가 봐도 원심이 틀렸다고 드러나는 수준의 오류입니다"
    }
];

// 미등록 주제 식별자에 대비한 안전 메타 정보 조회
export const safeTopicMeta = (id: string): TopicMeta => {
    if (Object.hasOwn(TOPIC_META, id)) {
        return TOPIC_META[id as ReviewGuideTopicId];
    }
    return {
        slug: "foul",
        label: id,
        button: id,
        tags: [],
        hint: "",
        hasEditionChange: false
    };
};

// URL 쿼리 값으로 주제 식별자 복원
export const topicFromParam = (
    raw: string | null,
    guides: readonly RuleGuideTopic[]
): ReviewGuideTopicId | null => {
    if (!raw) return null;
    const lower = raw.toLowerCase();
    for (const guide of guides) {
        const meta = safeTopicMeta(guide.id);
        if (meta.slug === lower || guide.id.toLowerCase() === lower) {
            return guide.id;
        }
    }
    return null;
};

// 조항 식별자에서 판본 접두어를 제외한 끝 키 추출
export const clauseBaseKey = (ruleId: string): string =>
    (ruleId.split(":").at(-1) ?? "").replace(/^ifab-\d{4}-\d{2}-/, "");

// 인용 식별자에 해당하는 짧은 한글 조항 주제 조회
export const clauseTopic = (ruleId: string): string | null => {
    const key = clauseBaseKey(ruleId);
    const topic = Object.hasOwn(CLAUSE_TOPICS, key) ? CLAUSE_TOPICS[key] : undefined;
    return topic ?? null;
};

// 상황과 기준 문구에 맞는 짧은 핵심 배지와 색상 선택
export const badge = (condition: string, criterion: string): Badge => {
    // 재생 속도·검토 절차·인플레이 조건은 중립 보조 배지 반환
    if (condition.includes("영상 확인 속도")) return { label: "재생 속도", tone: "neutral" };
    if (condition.includes("최종 판정 권한")) return { label: "검토 절차", tone: "neutral" };
    if (condition.includes("인플레이가 아닌")) return { label: "인플레이 조건", tone: "neutral" };
    // VAR 세부 기준 배지 우선 반환
    if (condition.includes("2026-27 대회 선택")) return { label: "2026-27 선택", tone: "info" };
    if (condition.includes("VAR 검토 대상")) return { label: "VAR 4대 대상", tone: "info" };
    if (condition.includes("VAR 개입 문턱")) return { label: "개입 문턱", tone: "info" };
    if (condition.includes("검토 시한")) return { label: "시간 제한", tone: "warn" };
    // VAR 제외는 노파울과 혼동되지 않도록 중립 배지 반환
    if (criterion.includes("VAR 대상 아님")) return { label: "VAR 제외", tone: "neutral" };
    // 안정·예외 기준 배지 반환
    if (criterion.startsWith("노파울")) return { label: "노파울", tone: "safe" };
    if (criterion.includes("오프사이드 반칙 성립 안 함")) {
        return { label: "오프사이드 아님", tone: "safe" };
    }
    // 제재 수위 배지 반환
    if (criterion.includes("레드카드")) return { label: "퇴장", tone: "danger" };
    if (criterion.includes("옐로카드")) return { label: "경고", tone: "warn" };
    // 반칙 유형과 재개 방식 배지 반환
    if (condition.includes("부주의")) return { label: "부주의 반칙", tone: "info" };
    if (condition.includes("잡기") && condition.includes("계속")) {
        return { label: "계속 잡기 · PK", tone: "info" };
    }
    if (condition.includes("잡기")) return { label: "잡기 반칙", tone: "info" };
    if (condition.includes("태클")) return { label: "태클 · 위험", tone: "warn" };
    if (condition.includes("핸드볼")) return { label: "핸드볼", tone: "info" };
    if (criterion.includes("페널티킥")) return { label: "PK", tone: "info" };
    if (criterion.includes("어드밴티지")) return { label: "어드밴티지", tone: "info" };
    if (criterion.includes("프리킥")) return { label: "프리킥", tone: "info" };
    if (condition.includes("코너킥 인플레이")) return { label: "재개 절차", tone: "info" };
    return { label: "기준", tone: "info" };
};

// 인용 식별자로 판본 전용 번역문 우선 조회 후 공통 키 번역문 반환
const quoteTranslation = (ruleId: string): string | null => {
    if (Object.hasOwn(QUOTE_TRANSLATIONS, ruleId)) return QUOTE_TRANSLATIONS[ruleId] ?? null;
    const key = clauseBaseKey(ruleId);
    return Object.hasOwn(QUOTE_TRANSLATIONS, key) ? (QUOTE_TRANSLATIONS[key] ?? null) : null;
};

// 조항 코드를 일관된 표기 형식으로 변환
export const citationCode = (item: RuleCitation): string =>
    `${clause(item).replace(/^IFAB /, "")}${item.sourcePage ? ` p.${item.sourcePage}` : ""}`;

// 인용 목록을 동일 문구 단위로 묶어 공식 원문과 요약 구분 구성
export const citationGroups = (citations: readonly RuleCitation[]): readonly CitationGroup[] => {
    const groups: Array<{
        baseKey: string;
        topic: string | null;
        kind: "verbatim" | "summary";
        quote: string;
        translation: string | null;
        summaryText: string | null;
        isEnglish: boolean;
        refs: CitationRef[];
    }> = [];
    const byKey = new Map<string, (typeof groups)[number]>();
    for (const item of citations) {
        const ref: CitationRef = {
            key: item.ruleId,
            edition: item.edition,
            label: `IFAB ${item.edition} · ${citationCode(item)}`
        };
        const isSummary = SUMMARY_PREFIX.test(item.quoteSnapshot);
        const dedupeKey = `${isSummary ? "S" : "V"}:${item.quoteSnapshot}`;
        const existing = byKey.get(dedupeKey);
        if (existing) {
            existing.refs.push(ref);
            continue;
        }
        const cleaned = isSummary ? item.quoteSnapshot.replace(SUMMARY_PREFIX, "").trim() : "";
        const created = {
            baseKey: clauseBaseKey(item.ruleId),
            topic: clauseTopic(item.ruleId),
            kind: isSummary ? ("summary" as const) : ("verbatim" as const),
            quote: isSummary ? "" : item.quoteSnapshot,
            translation: isSummary ? null : quoteTranslation(item.ruleId),
            summaryText: isSummary ? cleaned : null,
            isEnglish: !isSummary && /^[A-Za-z0-9'"(\s]/.test(item.quoteSnapshot),
            refs: [ref]
        };
        byKey.set(dedupeKey, created);
        groups.push(created);
    }
    // 같은 조항 키가 판본별로 나뉘어 두 번 이상 등장할 때만 변경점 안내 부착
    const countByBase = new Map<string, number>();
    for (const group of groups) {
        countByBase.set(group.baseKey, (countByBase.get(group.baseKey) ?? 0) + 1);
    }
    const seenDiff = new Set<string>();
    return groups.map((group) => {
        const hasMultiple = (countByBase.get(group.baseKey) ?? 0) > 1;
        let diffNote: string | null = null;
        if (hasMultiple && !seenDiff.has(group.baseKey) && Object.hasOwn(EDITION_DIFF_NOTES, group.baseKey)) {
            diffNote = EDITION_DIFF_NOTES[group.baseKey] ?? null;
            seenDiff.add(group.baseKey);
        }
        return {
            id: group.refs.map((ref) => ref.key).join("+"),
            baseKey: group.baseKey,
            topic: group.topic,
            kind: group.kind,
            quote: group.quote,
            translation: group.translation,
            summaryText: group.summaryText,
            isEnglish: group.isEnglish,
            editionDiffNote: diffNote,
            refs: group.refs
        };
    });
};

// 조항 항목이 없을 때 기존 문자열 체크리스트에서 보조 항목 생성
export const fallbackItems = (checkpoints: readonly string[]): readonly RuleGuideCheckpoint[] =>
    checkpoints.map((point) => {
        const parts = point.split(" → ");
        return {
            condition: parts[0] ?? point,
            criterion: parts.length > 1 ? parts.slice(1).join(" → ") : point,
            citations: []
        };
    });

// 주제와 항목 순번으로 안정된 앵커 식별자 생성
export const checkpointAnchorId = (topicId: ReviewGuideTopicId, index: number): string =>
    `cp-${safeTopicMeta(topicId).slug}-${index + 1}`;

// 반칙 여부 8개 항목을 인지하기 쉬운 3개 소그룹으로 분리
export const foulSections = (items: readonly RuleGuideCheckpoint[]): readonly CheckpointGroup[] => {
    const wrapped = items.map((item, index) => ({ item, index }));
    const groups: CheckpointGroup[] = [
        {
            id: "foul-severity",
            title: "제재 수위 4단계",
            description: "접촉의 강도와 상대 안전 위협 정도에 따른 단계별 판정 기준",
            ordered: true,
            entries: wrapped.slice(0, 4)
        },
        {
            id: "foul-types",
            title: "주요 반칙 유형",
            description: "논란이 자주 생기는 잡기 · 태클 · 핸드볼의 성립 기준",
            ordered: false,
            entries: wrapped.slice(4, 7)
        },
        {
            id: "foul-video",
            title: "영상 확인 기준",
            description: "장면을 돌려볼 때 슬로모션과 정상 속도를 구분하는 방법",
            ordered: false,
            entries: wrapped.slice(7)
        }
    ];
    return groups.filter((group) => group.entries.length > 0);
};
