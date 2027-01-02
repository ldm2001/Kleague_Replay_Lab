// 공통 검토 보조 계약과 개념 키 가져옴
import type {
    ConceptKey,
    OfficialPrecedent,
    ReviewGuideTopicId,
    RuleCitation,
    RuleGuideCheckpoint,
    RuleGuideEdition,
    RuleGuideTopic
} from "@replay/shared-types";
// 정형화된 국제축구평의회 규정 판본 조회 기능 가져옴
import { KNOWN_RULE_VERSION_IDS, ruleSet } from "./catalog";

// 판본 미확정 시 병기 안내 문구 정의
export const DUAL_EDITION_NOTICE =
    "2025-26 · 2026-27 IFAB 규칙 기준을 함께 제공합니다 (경기 적용 판본은 별도 확정하지 않음)";

// 체크 항목별 IFAB 개념 인용 명세 정의
type CheckpointSpec = Readonly<{
    // 확인할 상황 조건
    condition: string;
    // IFAB 규칙 기준 요약
    criterion: string;
    // 인용할 정형 개념 키 목록
    concepts: readonly ConceptKey[];
    // 세부 조항만 선별할 때 사용하는 저장 키 필터
    keys?: readonly string[];
}>;

// 주제별 규정 체크 기준 명세 정의
type TopicSpec = Readonly<{
    // 주제 식별자
    id: ReviewGuideTopicId;
    // 사용자 질문 제목
    question: string;
    // 핵심 요약 설명
    summary: string;
    // 장면 확인 시 대조할 체크 항목과 IFAB 인용 명세 목록
    items: readonly CheckpointSpec[];
    // 판본별 차이 안내
    editionDifference: string | null;
    // 정형 규정에서 추출할 개념 키 목록
    concepts: readonly ConceptKey[];
}>;

// 사람들이 실제로 확인하려는 네 가지 판정 질문 기준 목록
const TOPIC_SPECS: readonly TopicSpec[] = Object.freeze([
    {
        id: "FOUL_JUDGMENT",
        question: "반칙인가, 그냥 진행인가?",
        summary:
            "몸싸움이 있었다고 다 반칙은 아닙니다. 상대 움직임을 방해했는지, 얼마나 거칠었는지에 따라 노파울·프리킥·경고·퇴장이 갈립니다",
        items: [
            {
                condition: "가벼운 어깨싸움 · 자연스러운 접촉 (부주의·무모함·과도한 힘 미해당)",
                criterion: "노파울, 그대로 진행",
                concepts: ["LAW_12_DIRECT_FREE_KICK", "LAW_12_DISCIPLINE"]
            },
            {
                condition: "부주의(Careless)한 밀기 · 태클 · 차징",
                criterion: "반칙, 카드 없이 직접 프리킥 또는 PK",
                concepts: ["LAW_12_DIRECT_FREE_KICK", "LAW_12_DISCIPLINE"]
            },
            {
                condition: "무모함(Reckless) · 상대 위험을 무시한 거친 반칙",
                criterion: "반칙 + 옐로카드 (경고)",
                concepts: ["LAW_12_DISCIPLINE"]
            },
            {
                condition: "과도한 힘(Excessive force) · 안전을 위협하는 심한 반칙 · 가격",
                criterion: "반칙 + 레드카드 (퇴장)",
                concepts: ["LAW_12_DISCIPLINE", "LAW_12_DIRECT_FREE_KICK"]
            },
            {
                condition: "유니폼 · 팔 잡기 (Holding)",
                criterion: "실제로 상대 움직임을 방해했을 때만 직접 프리킥 반칙 (단순 접촉은 노파울)",
                concepts: ["LAW_12_HOLDING_DEFINITION", "LAW_12_HOLDING_OFFENCE"]
            },
            {
                condition: "태클 시 공 먼저 터치 · 위험한 플레이",
                criterion:
                    "무조건 노파울 아님 (무모·과도한 힘이면 직접 프리킥·카드, 비접촉 부상 위험은 간접 프리킥)",
                concepts: ["LAW_12_DISCIPLINE", "LAW_12_DANGEROUS_PLAY"]
            },
            {
                condition: "핸드볼 (겨드랑이 아래 팔·손)",
                criterion: "고의 접촉 · 부자연스러운 신체 확대 · 공격자 손·팔 직후 득점 시 반칙",
                concepts: ["LAW_12_HANDBALL", "LAW_12_HANDBALL_GOAL"]
            },
            {
                condition: "영상 확인 속도 (슬로모션 vs 정상 속도)",
                criterion: "접촉 위치는 슬로모션, 접촉 강도와 핸드볼 여부는 정상 속도로 판단",
                concepts: ["VAR_REVIEW_PROCESS"],
                keys: ["var-3-replay-speed"]
            }
        ],
        editionDifference: "2025-26과 2026-27 규칙 모두 반칙 성립과 카드 기준은 똑같습니다",
        concepts: [
            "LAW_12_DIRECT_FREE_KICK",
            "LAW_12_HOLDING_DEFINITION",
            "LAW_12_HOLDING_OFFENCE",
            "LAW_12_DISCIPLINE",
            "LAW_12_HANDBALL",
            "LAW_12_HANDBALL_GOAL",
            "LAW_12_DANGEROUS_PLAY"
        ]
    },
    {
        id: "RESTART_DECISION",
        question: "프리킥인가, 페널티킥(PK)인가?",
        summary:
            "경기가 진행 중일 때 나온 반칙만 프리킥이나 PK가 됩니다. 반칙 위치가 페널티박스 안인지 밖인지가 가장 중요합니다",
        items: [
            {
                condition: "수비수가 자기 페널티 지역 안에서 직접 프리킥 반칙",
                criterion: "페널티킥 (PK)",
                concepts: ["LAW_14_PENALTY"]
            },
            {
                condition: "페널티 지역 밖에서 반칙",
                criterion: "위반 선수의 상대 팀에 직접 프리킥",
                concepts: ["LAW_13_BENEFICIARY"]
            },
            {
                condition: "페널티 지역 밖에서 잡기 시작해 지역 안까지 계속 잡음",
                criterion: "페널티킥 (PK)",
                concepts: ["LAW_12_CONTINUING_HOLDING"]
            },
            {
                condition: "반칙 후에도 피해 팀이 유리한 이익을 유지",
                criterion: "어드밴티지로 계속 진행 (몇 초 내 이익이 실현되지 않으면 원래 반칙 처벌)",
                concepts: ["LAW_5_ADVANTAGE"]
            },
            {
                condition: "공이 인플레이가 아닌 상태(경기 중단 중)의 반칙",
                criterion: "프리킥·PK 부여 불가 (징계 조치만 별도 적용)",
                concepts: ["LAW_12_IN_PLAY"]
            }
        ],
        editionDifference:
            "2025-26과 2026-27의 프리킥·PK 기본 기준은 같으나, 2026-27에서는 계속 잡기 조항이 Law 12.3에서 12.4로 이동했고 Law 5.3 어드밴티지가 잘못된 재개 상황까지 확대되었습니다",
        concepts: [
            "LAW_12_IN_PLAY",
            "LAW_14_PENALTY",
            "LAW_12_CONTINUING_HOLDING",
            "LAW_13_BENEFICIARY",
            "LAW_5_ADVANTAGE"
        ]
    },
    {
        id: "VAR_INTERVENTION",
        question: "VAR을 봐야 하나, 그냥 넘어가나?",
        summary:
            "일반 프리킥이나 애매한 경합은 VAR을 보지 않습니다. 아래 4가지 중대한 상황이고 누가 봐도 명백한 오심일 때만 VAR이 개입합니다",
        items: [
            {
                condition: "VAR 검토 대상 4대 범주",
                criterion: "득점·득점 취소 / 페널티킥 여부 / 퇴장(2026-27 두 번째 경고 포함) / 선수 오인",
                concepts: ["VAR_REVIEWABLE_CATEGORIES"]
            },
            {
                condition: "일반 프리킥 · 스로인 · 단순 경고",
                criterion: "VAR 대상 아님, 주심 원심대로 진행",
                concepts: ["VAR_REVIEWABLE_CATEGORIES"],
                keys: ["var-1-1-categories", "var-2-reviewable-decisions"]
            },
            {
                condition: "VAR 개입 문턱과 원심 우선 원칙",
                criterion: "주심이 먼저 판정을 내려야 하며 명백하고 분명한 오류일 때만 번복",
                concepts: ["VAR_THRESHOLD", "VAR_TIME_WINDOW"],
                keys: ["var-1-3-clear-and-obvious", "var-1-2-original-decision-required"]
            },
            {
                condition: "경기 재개 후 검토 시한 제한",
                criterion: "경기가 중단 후 재개되면 VAR 검토 불가 (선수 오인·폭력 행위 등 퇴장 사안 예외)",
                concepts: ["VAR_TIME_WINDOW"],
                keys: ["var-1-10-restart-closes-window"]
            },
            {
                condition: "최종 판정 권한과 재생 속도 기준",
                criterion:
                    "최종 판정은 항상 주심이 내리며 사실 확인은 슬로모션 · 강도와 핸드볼은 정상 속도 사용",
                concepts: ["VAR_REVIEW_PROCESS"]
            }
        ],
        editionDifference:
            "2025-26은 다이렉트 퇴장만 VAR 대상이지만, 2026-27은 명백히 잘못된 두 번째 경고(경고 누적 퇴장)와 대회 선택 시 잘못 준 코너킥까지 VAR 범위를 넓혔습니다",
        concepts: [
            "VAR_REVIEWABLE_CATEGORIES",
            "VAR_THRESHOLD",
            "VAR_TIME_WINDOW",
            "VAR_REVIEW_PROCESS"
        ]
    },
    {
        id: "CORNER_RESTART",
        question: "코너킥은 오프사이드가 되나?",
        summary:
            "코너킥에서 바로 공을 받은 공격수는 절대 오프사이드가 아닙니다. 공이 코너 안에 멈춘 상태에서 차였는지만 확인하면 됩니다",
        items: [
            {
                condition: "코너킥에서 직접 공을 받은 경우",
                criterion: "오프사이드 반칙 성립 안 함 (골킥·스로인 동일)",
                concepts: ["LAW_11_DIRECT_RESTART_OFFSIDE"]
            },
            {
                condition: "코너킥 인플레이 절차와 수비수 거리",
                criterion:
                    "코너 구역의 정지된 공이 차여서 명확히 움직여야 인플레이 · 상대는 최소 9.15m 유지",
                concepts: ["LAW_17_CORNER_PROCEDURE"]
            },
            {
                condition: "잘못 부여된 코너킥의 VAR 검토 (2026-27 대회 선택 규정)",
                criterion: "재개를 지연하지 않고 즉시 정정할 수 있을 때만 적용 가능 (2025-26 미포함)",
                concepts: ["VAR_REVIEWABLE_CATEGORIES"],
                keys: ["var-2-e-corner-kick"]
            }
        ],
        editionDifference:
            "코너킥 절차와 오프사이드 예외는 두 판본이 같고, 2026-27에서는 대회 선택 시 잘못 준 코너킥을 VAR로 정정할 수 있습니다",
        concepts: ["LAW_17_CORNER_PROCEDURE", "LAW_11_DIRECT_RESTART_OFFSIDE"]
    }
]);

// 판본 식별자에서 판본 표기 문자열 추출
const editionName = (versionId: string): string => versionId.replace(/^ifab-/, "");

// 지정 개념과 선택 키에 해당하는 판본별 조항 인용 목록 수집
const versionCitations = (
    versionId: string,
    concepts: readonly ConceptKey[],
    keys?: readonly string[]
): RuleCitation[] => {
    // 정형 규정 판본 조회
    const rules = ruleSet(versionId);
    // 알 수 없는 판본은 빈 목록 반환
    if (!rules) return [];
    // 선택 키 필터 집합 생성
    const allow = keys ? new Set(keys.map((key) => `${versionId}-${key}`)) : null;
    // 중복 조항 식별자 방지 집합 생성
    const seen = new Set<string>();
    // 순서가 유지된 조항 인용 목록 생성
    const citations: RuleCitation[] = [];
    // 개념 키별로 관련 조항을 순서대로 수집
    for (const concept of concepts) {
        // 해당 개념에 연결된 인용 순회
        for (const item of rules.citations(concept)) {
            // 키 필터가 지정된 경우 일치 항목만 허용
            if (allow && !allow.has(item.ruleId)) continue;
            // 같은 조항 식별자의 중복 추가 차단
            if (seen.has(item.ruleId)) continue;
            // 확인한 조항 식별자 보존
            seen.add(item.ruleId);
            // 판본 인용 목록에 추가
            citations.push(item);
        }
    }
    // 수집한 판본 조항 목록 반환
    return citations;
};

// 판본 접두어를 제거한 조항 공통 식별자 추출
const citationBaseKey = (ruleId: string): string =>
    ruleId.replace(/^ifab-\d{4}-\d{2}-/, "");

// 체크 항목에 연결할 모든 IFAB 판본 조항 인용을 개념 단위로 묶어 수집
const checkpointCitations = (spec: CheckpointSpec): readonly RuleCitation[] => {
    // 중복 조항 식별자 방지 집합 생성
    const seen = new Set<string>();
    // 같은 조항 키의 판본들을 바로 옆에 묶어 둘 목록 생성
    const groups = new Map<string, RuleCitation[]>();
    const order: string[] = [];
    // 지원하는 모든 IFAB 판본에서 개념별 조항 수집
    for (const versionId of KNOWN_RULE_VERSION_IDS) {
        for (const item of versionCitations(versionId, spec.concepts, spec.keys)) {
            if (seen.has(item.ruleId)) continue;
            seen.add(item.ruleId);
            const baseKey = citationBaseKey(item.ruleId);
            const list = groups.get(baseKey);
            if (list) {
                list.push(item);
                continue;
            }
            groups.set(baseKey, [item]);
            order.push(baseKey);
        }
    }
    // 동일 조항의 판본들이 인접하도록 평탄화해 불변 목록 반환
    const citations: RuleCitation[] = [];
    for (const baseKey of order) {
        citations.push(...(groups.get(baseKey) ?? []));
    }
    return Object.freeze(citations);
};

// 지정 주제와 체크 항목 전체를 포함한 판본별 조항 인용 수집
const editionCitations = (versionId: string, spec: TopicSpec): RuleGuideEdition | null => {
    // 알 수 없는 판본은 제외
    if (!ruleSet(versionId)) return null;
    // 중복 조항 식별자 방지 집합 생성
    const seen = new Set<string>();
    // 순서가 유지된 조항 인용 목록 생성
    const citations: RuleCitation[] = [];
    // 주제 기본 개념 조항 수집
    for (const item of versionCitations(versionId, spec.concepts)) {
        if (seen.has(item.ruleId)) continue;
        seen.add(item.ruleId);
        citations.push(item);
    }
    // 개별 체크 항목이 추가 참조하는 조항 수집
    for (const checkpoint of spec.items) {
        for (const item of versionCitations(versionId, checkpoint.concepts, checkpoint.keys)) {
            if (seen.has(item.ruleId)) continue;
            seen.add(item.ruleId);
            citations.push(item);
        }
    }
    // 판본 식별자와 사람이 읽는 표기 및 조항 목록 반환
    return Object.freeze({
        versionId,
        edition: editionName(versionId),
        citations: Object.freeze(citations)
    });
};

// 정형 IFAB 2025-26과 2026-27 데이터에서 조립한 질문별 체크 기준 목록
const RULE_GUIDES: readonly RuleGuideTopic[] = Object.freeze(
    TOPIC_SPECS.map((spec) => {
        const items: readonly RuleGuideCheckpoint[] = Object.freeze(
            spec.items.map((item) =>
                Object.freeze({
                    condition: item.condition,
                    criterion: item.criterion,
                    citations: checkpointCitations(item)
                })
            )
        );
        return Object.freeze({
            id: spec.id,
            question: spec.question,
            summary: spec.summary,
            checkpoints: Object.freeze(spec.items.map((item) => `${item.condition} → ${item.criterion}`)),
            items,
            editionDifference: spec.editionDifference,
            editions: Object.freeze(
                KNOWN_RULE_VERSION_IDS.map((versionId) => editionCitations(versionId, spec)).filter(
                    (entry): entry is RuleGuideEdition => entry !== null
                )
            )
        });
    })
);

// 공식 판례는 업데이트와 정확성 우려로 운영 화면에서 비움
const OFFICIAL_PRECEDENTS: readonly OfficialPrecedent[] = Object.freeze([]);

// 질문별 IFAB 병기 체크 기준 목록 반환
export const reviewRuleGuides = (): readonly RuleGuideTopic[] => RULE_GUIDES;

// 호환용 빈 공식 판례 목록 반환
export const officialPrecedents = (): readonly OfficialPrecedent[] => OFFICIAL_PRECEDENTS;
