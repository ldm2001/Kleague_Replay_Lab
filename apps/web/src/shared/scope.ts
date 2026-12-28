// 규정 인용 자료형 가져오기
import type { RuleCitation } from "./citation";
// 대회요강 자료형 가져오기
import type { CompetitionScopeCategory } from "./competition";

// 방송 화면에서 관측한 단서의 자료 구조 정의
export type BroadcastCue = Readonly<{
    // 결과 종류
    kind: "GOAL_GRAPHIC";
    // 관측 또는 검사 방법
    method: "broadcast-goal-glyphs-v1";
    // 원본 기준 시작 시각
    startMs: number;
    // 원본 기준 종료 시각
    endMs: number;
    // 근거가 되는 원본 시각 목록
    evidenceTimestampsMs: readonly number[];
}>;

// 점수판 미관측 사유 목록 정의
export const SCOREBOARD_REASONS = Object.freeze([
    // 점수판 스캔 자체가 없던 처리
    "NOT_SCANNED",
    // 점수판 자리를 읽을 수 없는 화면 규격
    "UNSUPPORTED_FRAME",
    // 점수판 테두리를 찾지 못한 영상
    "CALIBRATION_FAILED",
    // 점수판이 이어서 보인 구간 부재
    "NO_SPAN",
    // 지원 방송 배치 확인 근거 부재
    "LAYOUT_UNVERIFIED",
    // 점수 칸이 읽히지 않아 변화 유무를 말할 수 없는 영상
    "CELL_UNSTABLE",
    // 표본이나 구간이나 변화 수의 상한 초과
    "LIMIT_EXCEEDED",
] as const);

// 점수판이 이어서 보인 구간의 자료 구조 정의
export type ScoreboardSpan = Readonly<{
    // 원본 기준 시작 시각
    startMs: number;
    // 원본 기준 종료 시각
    endMs: number;
}>;

// 점수 칸의 숫자 모양이 바뀐 시각의 자료 구조 정의
export type ScoreboardChange = Readonly<{
    // 새 모양이 처음 보인 시각
    atMs: number;
    // 화면 왼쪽 또는 오른쪽 점수 칸
    cell: "LEFT" | "RIGHT";
    // 바로 전 변화 이전 모양으로 되돌아간 변화 여부
    restores: boolean;
}>;

// 점수판이 사라진 뒤 화면 가운데에 나온 결과 표시의 자료 구조 정의
export type ScoreboardResult = Readonly<{
    // 원본 기준 시작 시각
    startMs: number;
    // 원본 기준 종료 시각
    endMs: number;
    // 마지막 점수판 숫자와 같은 모양인지 여부
    sameAsLast: boolean;
}>;

// 점수판 판독의 진단 자료 구조 정의
export type ScoreboardDiagnostics = Readonly<{
    // 읽은 표본 수
    samples: number;
    // 테두리 템플릿을 만든 표본 수
    seedSamples: number;
    // 점수판이 보인 표본 수
    presentSamples: number;
    // 굳은 테두리 화소 수
    hardPixels: number;
    // 굳은 테두리를 둘러싼 위와 왼쪽과 아래와 오른쪽 위치
    box: readonly [number, number, number, number] | null;
}>;

// 숫자를 읽지 않고 표시 구간과 변화만 담은 점수판 관측의 자료 구조 정의
export type Scoreboard =
    | Readonly<{
          // 관측 방법
          method: "broadcast-scoreboard-v1";
          // 관측 성립 상태
          status: "OBSERVED";
          // 점수판이 보인 구간 목록
          spans: readonly ScoreboardSpan[];
          // 점수 칸 변화 목록
          changes: readonly ScoreboardChange[];
          // 마지막 점수판 뒤의 결과 표시
          result: ScoreboardResult | null;
          // 판독 진단
          diagnostics?: ScoreboardDiagnostics;
      }>
    | Readonly<{
          // 관측 방법
          method: "broadcast-scoreboard-v1";
          // 미관측 상태
          status: "NOT_OBSERVED";
          // 미관측 사유
          reason: (typeof SCOREBOARD_REASONS)[number];
          // 판독 진단
          diagnostics?: ScoreboardDiagnostics;
      }>;

// 득점 표시 뒤 오르지 않은 점수의 공개 관측 자료 구조 정의
export type ScoreCue = Readonly<{
    // 그대로이거나 올랐다가 되돌아간 점수 표시 상태
    state: "KEPT" | "REVERTED";
    // 상태를 읽은 점수판 또는 결과 표시
    basis: "SCORE_BUG" | "RESULT_GRAPHIC";
    // 상태를 눈으로 확인할 수 있는 원본 시각
    atMs: number;
}>;

// 범위 평가에 연결한 원본 문맥의 자료 구조 정의
export type ScopeSourceContext = Readonly<{
    // 원본 영상의 내용 해시
    sourceSha256: string;
    // 원본과 경기를 연결하는 키
    matchKey: string;
    // 경기가 속한 대회
    competition: "K리그1" | "K리그2";
    // 대회 시즌
    season: string;
    // 경기 정보의 검증 상태
    verification: "REGISTERED_SOURCE_HASH";
    // 원문 주소 목록
    sourceUrls: readonly string[];
}>;

// 범위 평가에 사용할 근거의 자료 구조 정의
export type ScopeEvidence = Readonly<{
    // 증거 식별자
    evidenceId: string;
    // 결과 종류
    kind: "FRAME" | "CLIP";
    // 원본 기준 시작 시각
    startMs: number;
    // 원본 기준 종료 시각
    endMs: number;
}>;

// 범위 평가로 판단하지 않는 질문 목록 정의
export const VAR_SCOPE_NOT_ASSESSED = Object.freeze([
    "FOUL_DECISION", "REFEREE_DECISION_CORRECTNESS", "VAR_CHECK_PERFORMED",
    "VAR_INTERVENTION_NECESSITY", "REVIEW_TIME_WINDOW", "IFAB_EDITION_ADOPTION",
] as const);

// 판단하지 않는 질문의 식별자 정의
export type ScopeNotAssessed = (typeof VAR_SCOPE_NOT_ASSESSED)[number];

// 비디오 판독 범위 평가 결과의 자료 구조 정의
export type VarScopeEvaluation = Readonly<{
    // 결과 종류
    kind: "COMPETITION_VAR_SCOPE";
    // 현재 처리 상태
    status: "COMPLETED";
    // 범위 평가의 주제
    topic: CompetitionScopeCategory["topic"];
    // 범위에 포함된 항목
    included: boolean;
    // 이번 규정 평가가 답하는 질문
    question: string;
    // 결과를 설명하는 내용
    explanation: string;
    // 경기가 속한 대회
    competition: "K리그1" | "K리그2";
    // 대회 시즌
    season: string;
    // 실제로 적용한 규정 판본 식별자
    ruleVersionId: string;
    // 결론에 연결된 규정 인용
    citations: readonly RuleCitation[];
    // 판본을 지정하지 않고 IFAB와 FIFA 규정을 따르도록 위임한 대회요강 조항
    delegations: readonly RuleCitation[];
    // 연결된 증거 식별자 목록
    evidenceIds: readonly string[];
    // 이번 평가에서 판단하지 않은 질문
    notAssessed: typeof VAR_SCOPE_NOT_ASSESSED;
    // 자료가 생성된 방법과 출처
    provenance: Readonly<{
        // 직접 측정과 추정 및 연결의 출처 구분
        origin: "VIDEO_CUE_AND_COMPETITION_RULES";
        // 판정 계산기의 버전
        evaluatorVersion: "competition-var-scope-v1";
        // 원본 영상의 내용 해시
        sourceSha256: string;
        // 원본과 경기를 연결하는 키
        matchKey: string;
        // 원문 주소 목록
        sourceUrls: readonly string[];
        // 단서를 생성한 방법
        cueMethod: BroadcastCue["method"];
        // 단서 시작 시각
        cueStartMs: number;
        // 단서 종료 시각
        cueEndMs: number;
        // 규정 원문 해시
        ruleDocumentSha256: string;
    }>;
}>;

// 방송 단서의 종류와 후보 내 시각 확인
export const broadcastCueData = (
    value: unknown,
    startMs: number,
    endMs: number
): value is BroadcastCue => {
    // 방송 단서가 일반 객체 형태인지 확인
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    // 현재 검토할 단서 계산
    const cue = value as Record<string, unknown>;

    // 시각 범위 확인
    const time = (item: unknown): item is number =>
        typeof item === "number" && Number.isSafeInteger(item) && item >= 0;
    // 후보 구간과 방송 단서 종류 및 근거 시각 배열의 형식 확인
    if (
        !time(startMs) ||
        !time(endMs) ||
        endMs <= startMs ||
        cue.kind !== "GOAL_GRAPHIC" ||
        cue.method !== "broadcast-goal-glyphs-v1" ||
        !time(cue.startMs) ||
        !time(cue.endMs) ||
        cue.startMs < startMs ||
        cue.endMs > endMs ||
        cue.endMs <= cue.startMs ||
        !Array.isArray(cue.evidenceTimestampsMs) ||
        cue.evidenceTimestampsMs.length < 2 ||
        cue.evidenceTimestampsMs.length > 256
    ) {
        // 필수 조건 불충족 결과 반환
        return false;
    }
    // 단서의 시작 시각과 종료 시각 참조
    const first = cue.startMs,
        // 현재 단서의 마지막 시각 확인
        last = cue.endMs;
    // 근거 시각 목록 참조
    const times = cue.evidenceTimestampsMs;
    // 근거 시각이 단서 구간 안에서 중복 없이 증가하는지 반환
    return (
        times.every(
            (item, index) =>
                time(item) &&
                item >= first &&
                item <= last &&
                (index === 0 || item > times[index - 1])
        ) &&
        times[0] === first &&
        times[times.length - 1] - first >= 300
    );
};

// 필수 항목과 선택 항목만 담은 일반 객체 확인
const fields = (
    value: unknown,
    required: readonly string[],
    optional: readonly string[] = []
): value is Record<string, unknown> =>
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    required.every((key) => Object.hasOwn(value, key)) &&
    Object.keys(value).every((key) => required.includes(key) || optional.includes(key));

// 0 이상 안전한 정수 확인
const natural = (value: unknown): value is number =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

// 시작보다 끝이 늦은 정수 시각 구간 확인
const period = (value: Record<string, unknown>): boolean =>
    natural(value.startMs) && natural(value.endMs) && value.startMs < value.endMs;

// 시각순으로 떨어져 있는 점수판 구간 목록 확인
const spansData = (value: unknown): value is readonly ScoreboardSpan[] =>
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= 512 &&
    value.every((item) => fields(item, ["startMs", "endMs"]) && period(item)) &&
    value.every((item, index) => index === 0 || value[index - 1].endMs < item.startMs);

// 구간 안에서 시각과 칸 순서로 이어지는 점수 변화 목록 확인
const changesData = (
    value: unknown,
    spans: readonly ScoreboardSpan[]
): value is readonly ScoreboardChange[] =>
    Array.isArray(value) &&
    value.length <= 64 &&
    value.every(
        (item) =>
            fields(item, ["atMs", "cell", "restores"]) &&
            natural(item.atMs) &&
            (item.cell === "LEFT" || item.cell === "RIGHT") &&
            typeof item.restores === "boolean"
    ) &&
    value.every((item: ScoreboardChange, index) => {
        // 바로 앞 변화와 같은 칸의 앞선 변화 참조
        const before = value[index - 1] as ScoreboardChange | undefined;
        const previous = value
            .slice(0, index)
            .findLast((entry: ScoreboardChange) => entry.cell === item.cell);
        // 시각 순서와 구간 소속과 되돌림 표시의 연속 여부 확인
        return (
            (!before ||
                before.atMs < item.atMs ||
                (before.atMs === item.atMs && before.cell === "LEFT" && item.cell === "RIGHT")) &&
            spans.some((span) => span.startMs <= item.atMs && item.atMs <= span.endMs) &&
            (!item.restores || previous?.restores === false)
        );
    });

// 마지막 점수판 구간 뒤에 나온 결과 표시 확인
const resultData = (
    value: unknown,
    spans: readonly ScoreboardSpan[]
): value is ScoreboardResult | null =>
    value === null ||
    (fields(value, ["startMs", "endMs", "sameAsLast"]) &&
        period(value) &&
        spans.every((span) => span.endMs < (value.startMs as number)) &&
        typeof value.sameAsLast === "boolean");

// 점수판 자리 안의 위치만 담은 판독 진단 확인
const diagnosticsData = (value: unknown): value is ScoreboardDiagnostics => {
    // 진단에 허용하는 표본 수 항목 목록
    const counts = ["samples", "seedSamples", "presentSamples", "hardPixels"];
    // 항목 구성과 표본 수 형식 확인
    if (!fields(value, [...counts, "box"]) || !counts.every((key) => natural(value[key]))) {
        return false;
    }
    // 구하지 못한 위치의 빈 값 허용
    if (value.box === null) return true;
    // 위치 목록의 길이와 정수 형식 확인
    if (!Array.isArray(value.box) || value.box.length !== 4 || !value.box.every(natural)) {
        return false;
    }
    // 위와 왼쪽과 아래와 오른쪽 순서 및 점수판 자리 범위 확인
    const [top, left, bottom, right] = value.box as [number, number, number, number];
    return top <= bottom && left <= right && bottom < 50 && right < 236;
};

// 점수판 관측의 닫힌 형식 확인
export const scoreboardData = (value: unknown): value is Scoreboard => {
    // 관측 상태에 따라 허용하는 항목 구성 선택
    const required = ["method", "status"];
    const shape =
        fields(value, [...required, "spans", "changes", "result"], ["diagnostics"]) ||
        fields(value, [...required, "reason"], ["diagnostics"]);
    // 항목 구성과 관측 방법과 진단 형식 확인
    if (
        !shape ||
        value.method !== "broadcast-scoreboard-v1" ||
        (Object.hasOwn(value, "diagnostics") && !diagnosticsData(value.diagnostics))
    ) {
        return false;
    }
    // 미관측 자료의 상태와 사유 확인
    if (Object.hasOwn(value, "reason")) {
        return (
            value.status === "NOT_OBSERVED" &&
            (SCOREBOARD_REASONS as readonly unknown[]).includes(value.reason)
        );
    }
    // 관측 자료의 구간과 변화와 결과 표시 확인
    return (
        value.status === "OBSERVED" &&
        spansData(value.spans) &&
        changesData(value.changes, value.spans) &&
        resultData(value.result, value.spans)
    );
};
