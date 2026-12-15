// 공통 검토 보조 계약과 개념 키 가져옴
import type {
    ConceptKey,
    OfficialPrecedent,
    ReviewGuideTopicId,
    RuleCitation,
    RuleGuideEdition,
    RuleGuideTopic
} from "@replay/shared-types";
// 정형화된 국제축구평의회 규정 판본 조회 기능 가져옴
import { KNOWN_RULE_VERSION_IDS, ruleSet } from "./catalog";

// 판본 미확정 시 병기 안내 문구 정의
export const DUAL_EDITION_NOTICE =
    "2025-26 · 2026-27 IFAB 규칙 기준을 함께 제공합니다 (경기 적용 판본은 별도 확정하지 않음)";

// 주제별 규정 체크 기준 명세 정의
type TopicSpec = Readonly<{
    // 주제 식별자
    id: ReviewGuideTopicId;
    // 사용자 질문 제목
    question: string;
    // 핵심 요약 설명
    summary: string;
    // 장면 확인 시 대조할 체크 항목 목록
    checkpoints: readonly string[];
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
        checkpoints: [
            "가벼운 어깨싸움 · 자연스러운 접촉 → 노파울, 그대로 진행",
            "밀기 · 태클 · 차징 (조심성 부족) → 반칙, 카드 없이 프리킥 또는 PK",
            "다칠 위험이 있는 거친 반칙 → 반칙 + 옐로카드 (경고)",
            "안전을 위협하는 심한 반칙 · 팔 가격 → 반칙 + 레드카드 (퇴장)",
            "유니폼 · 팔 잡기 → 실제로 상대 움직임을 막았을 때만 반칙 (스친 정도는 노파울)",
            "태클 시 공 먼저 터치 → 무조건 노파울 아님 (거칠거나 발바닥 노출이면 반칙·카드)",
            "핸드볼 (겨드랑이 아래 팔·손) → 고의 이동 · 부자연스러운 팔 확대 · 공격자 손 맞고 직후 득점 시 반칙",
            "확인 팁 → 접촉 세기는 슬로모션이 아니라 정상 속도로 봐야 정확함"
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
        checkpoints: [
            "수비수가 자기 페널티박스 안에서 반칙 → 페널티킥 (PK)",
            "페널티박스 밖에서 반칙 → 상대 팀에 직접 프리킥",
            "박스 밖에서 잡기 시작해 박스 안까지 계속 잡음 → 페널티킥 (PK)",
            "반칙 후에도 공격 팀 유리한 찬스 지속 → 어드밴티지로 계속 진행 (몇 초 내 찬스가 끊기면 원래 반칙 선언)",
            "공이 밖으로 나간 뒤(경기 중단 중) 충돌 → 프리킥·PK 없이 경고·퇴장만 가능"
        ],
        editionDifference:
            "2025-26과 2026-27 모두 프리킥·PK 기준은 같습니다 (2026-27에서 계속 잡기 조항 번호만 이동)",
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
        checkpoints: [
            "VAR 대상 4가지 → 득점·득점 취소 / 페널티킥 여부 / 다이렉트 레드카드 / 선수 오인",
            "일반 프리킥 · 스로인 · 단순 옐로카드 → VAR 대상 아님, 그대로 진행",
            "개입 문턱 → 애매한 몸싸움은 주심 원심 유지, 명백한 오심일 때만 개입",
            "시간 제한 → 경기가 이미 재개됐다면 VAR 불가 (폭력 행위 퇴장·선수 오인은 예외)"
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
        checkpoints: [
            "코너킥 직접 패스 → 다른 선수 맞기 전 바로 받아도 오프사이드 아님",
            "공 위치 → 코너 아크 안에 멈춘 공이 차여서 확실히 움직여야 정상 재개",
            "수비수 거리 → 공을 차기 전까지 수비수는 최소 9.15m 이상 떨어져 있어야 함"
        ],
        editionDifference:
            "코너킥 절차와 오프사이드 예외는 두 판본이 같고, 2026-27에서는 대회 선택 시 잘못 준 코너킥을 VAR로 정정할 수 있습니다",
        concepts: ["LAW_17_CORNER_PROCEDURE", "LAW_11_DIRECT_RESTART_OFFSIDE"]
    }
]);

// 판본 식별자에서 판본 표기 문자열 추출
const editionName = (versionId: string): string => versionId.replace(/^ifab-/, "");

// 지정 개념 목록에 해당하는 판본별 조항 인용 수집
const editionCitations = (versionId: string, concepts: readonly ConceptKey[]): RuleGuideEdition | null => {
    // 정형 규정 판본 조회
    const rules = ruleSet(versionId);
    // 알 수 없는 판본은 제외
    if (!rules) return null;
    // 중복 조항 식별자 방지 집합 생성
    const seen = new Set<string>();
    // 순서가 유지된 조항 인용 목록 생성
    const citations: RuleCitation[] = [];
    // 개념 키별로 관련 조항을 순서대로 수집
    for (const concept of concepts) {
        // 해당 개념에 연결된 인용 순회
        for (const item of rules.citations(concept)) {
            // 같은 조항 식별자의 중복 추가 차단
            if (seen.has(item.ruleId)) continue;
            // 확인한 조항 식별자 보존
            seen.add(item.ruleId);
            // 판본 인용 목록에 추가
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
    TOPIC_SPECS.map((spec) =>
        Object.freeze({
            id: spec.id,
            question: spec.question,
            summary: spec.summary,
            checkpoints: Object.freeze([...spec.checkpoints]),
            editionDifference: spec.editionDifference,
            editions: Object.freeze(
                KNOWN_RULE_VERSION_IDS.map((versionId) => editionCitations(versionId, spec.concepts)).filter(
                    (entry): entry is RuleGuideEdition => entry !== null
                )
            )
        })
    )
);

// 대한축구협회 심판평가협의체 공식 브리핑에서 확인된 K리그 판례 목록
// 원문을 복제하지 않고 사실관계와 공식 결론 및 출처만 기록
const OFFICIAL_PRECEDENTS: readonly OfficialPrecedent[] = Object.freeze([
    Object.freeze({
        id: "kfa-2026-08-04-cheongju-suwon-arm",
        matchKey: "kleague2-2026-r20-cheongju-suwon",
        competition: "K리그2",
        season: "2026",
        round: 20,
        matchDate: "2026-08-01",
        matchLabel: "충북청주 vs 수원 (2:2)",
        category: "ARM_FOUL",
        categoryLabel: "팔 사용 반칙",
        title: "경합 과정 팔 가격 장면",
        sceneSummary: "공을 다투다 선수가 팔로 상대 얼굴·몸을 가격한 장면",
        onFieldAndVar: "반칙·카드 없이 그대로 진행",
        outcome: "INCORRECT",
        officialConclusion:
            "오심 인정 — 반칙과 징계가 나왔어야 할 장면 (대한축구협회 심판위원회 2026-08-04 발표)",
        announcedDate: "2026-08-04",
        relatedClauses: Object.freeze([
            "IFAB Law 12.1 · 팔 가격 · 위험한 반칙 기준",
            "K리그2 2026 대회요강 제25조 1항 · 퇴장 상황 VAR"
        ]),
        relatedTopics: Object.freeze([
            "FOUL_JUDGMENT",
            "RESTART_DECISION",
            "VAR_INTERVENTION"
        ] as const),
        sourceUrls: Object.freeze([
            "https://assist.kleague.com/newsDetail?seq=374174&tab=all",
            "https://www.xportsnews.com/article/2195475"
        ])
    }),
    Object.freeze({
        id: "kfa-2026-08-04-cheongju-suwon-handball",
        matchKey: "kleague2-2026-r20-cheongju-suwon",
        competition: "K리그2",
        season: "2026",
        round: 20,
        matchDate: "2026-08-01",
        matchLabel: "충북청주 vs 수원 (2:2)",
        category: "HANDBALL",
        categoryLabel: "핸드볼",
        title: "페널티박스 주변 핸드볼 논란",
        sceneSummary: "공이 선수 팔 근처를 지나가며 핸드볼·PK 논란이 나온 장면",
        onFieldAndVar: "핸드볼 아님, 그대로 진행",
        outcome: "CORRECT",
        officialConclusion:
            "정심 — 핸드볼 반칙에 해당하지 않아 그대로 진행이 맞음 (대한축구협회 심판위원회 2026-08-04 발표)",
        announcedDate: "2026-08-04",
        relatedClauses: Object.freeze([
            "IFAB Law 12.1 · 핸드볼 반칙 기준",
            "IFAB VAR 3 · 핸드볼은 정상 속도로 판단"
        ]),
        relatedTopics: Object.freeze(["FOUL_JUDGMENT", "VAR_INTERVENTION"] as const),
        sourceUrls: Object.freeze([
            "https://assist.kleague.com/newsDetail?seq=374174&tab=all",
            "https://www.xportsnews.com/article/2195475"
        ])
    }),
    Object.freeze({
        id: "kfa-2026-08-04-cheongju-suwon-pushing-goal",
        matchKey: "kleague2-2026-r20-cheongju-suwon",
        competition: "K리그2",
        season: "2026",
        round: 20,
        matchDate: "2026-08-01",
        matchLabel: "충북청주 vs 수원 (2:2)",
        category: "PUSHING_GOAL_CANCEL",
        categoryLabel: "득점 취소 · 푸싱",
        title: "후반 막판 밀기 반칙 · 득점 취소",
        sceneSummary: "득점 직전 공격수가 수비수를 민 장면으로 득점이 취소된 사례",
        onFieldAndVar: "공격자 밀기 반칙으로 득점 취소",
        outcome: "CORRECT",
        officialConclusion:
            "정심 — 공격자 밀기 반칙으로 득점을 취소한 판정이 맞음 (대한축구협회 심판위원회 2026-08-04 발표)",
        announcedDate: "2026-08-04",
        relatedClauses: Object.freeze([
            "IFAB Law 12.1 · 상대 밀기 반칙",
            "K리그2 2026 대회요강 제25조 1항 · 득점 상황 VAR"
        ]),
        relatedTopics: Object.freeze([
            "FOUL_JUDGMENT",
            "RESTART_DECISION",
            "VAR_INTERVENTION"
        ] as const),
        sourceUrls: Object.freeze([
            "https://assist.kleague.com/newsDetail?seq=374174&tab=all",
            "https://www.xportsnews.com/article/2195475"
        ])
    })
]);

// 질문별 IFAB 병기 체크 기준 목록 반환
export const reviewRuleGuides = (): readonly RuleGuideTopic[] => RULE_GUIDES;

// 확인된 K리그 공식 판례 목록 반환
export const officialPrecedents = (): readonly OfficialPrecedent[] => OFFICIAL_PRECEDENTS;
