// 화면 구성에 필요한 기능과 공유 자료 형식 읽음
import * as React from "react";
import type { AnalysisView, CandidateView, JudgmentView } from "@replay/application";
import type {
    IncidentQuestion,
    PipelineFilterReason,
    RuleCitation,
    SceneCues,
    ScopeNotAssessed
} from "@replay/shared-types";
import { clause, delegationNote, question } from "./model";
import { audioAvailable, citationSummary, goalStory } from "../SceneView/guide";

// 규정 필터 사유별 사용자 안내 문구 연결
const filterReasons: Record<PipelineFilterReason, string> = {
    // 재개 사건의 시간과 근거 오류 상태의 안내 문구 연결
    INVALID_SCENE_EVENT: "재개 장면의 시간 범위나 관찰 근거가 맞지 않아 제외됐습니다",
    // 재개 사건 관측 근거 부재 상태의 안내 문구 연결
    SCENE_EVENT_UNAVAILABLE: "세트피스의 시간대별 관찰 근거가 없습니다",
    // 코너킥 재개 장면 관측 상태의 안내 문구 연결
    SITUATION_OBSERVED: "영상에서 코너킥 재개 장면이 관찰됐습니다",
    // 해당 판본의 참고 규정 부재 상태의 안내 문구 연결
    RULE_CLAUSES_UNAVAILABLE: "이 판본에 연결된 코너킥 검토 조항이 없습니다",
    // 공 후보 추적 범위 오류 상태의 안내 문구 연결
    INVALID_TRACKING: "추적 결과의 범위가 맞지 않아 제외됐습니다",
    // 공 후보 추적 경로 부재 상태의 안내 문구 연결
    TRACKING_UNAVAILABLE: "이 구간에서는 공 후보 경로를 확보하지 못했습니다",
    // 영상 일부의 추적만 확보 상태의 안내 문구 연결
    TRACKING_INCOMPLETE: "영상 일부의 추적 결과만 있어 추가 판단을 보류했습니다",
    // 카메라 움직임 보정 미확인 상태의 안내 문구 연결
    CAMERA_MOTION_UNVERIFIED: "공 후보의 화면 위치는 이어졌지만 카메라 움직임 보정은 확인되지 않았습니다",
    // 영상 구간 범위 오류 상태의 안내 문구 연결
    INVALID_INTERVAL: "유효하지 않은 영상 구간이어서 표시 대상에서 제외됐습니다",
    // 장면 영상 근거 제공 불가 상태의 안내 문구 연결
    EVIDENCE_UNAVAILABLE: "이 장면의 영상 근거를 제공할 수 없습니다",
    // 경기와 규정 판본 미확인 상태의 안내 문구 연결
    RULE_CONTEXT_UNVERIFIED: "경기와 적용 규정 판본이 확인되지 않았습니다",
    // 사건 유형 미확인 상태의 안내 문구 연결
    INCIDENT_UNCLASSIFIED: "화면 변화 후보이며 사건 유형은 확인되지 않았습니다",
    // 신체 접촉 관측 미지원 상태의 안내 문구 연결
    CONTACT_UNOBSERVED: "현재 파이프라인은 신체 접촉을 확인하지 않습니다",
    // 접촉 강도 측정 미지원 상태의 안내 문구 연결
    INTENSITY_UNOBSERVED: "현재 파이프라인은 접촉 강도를 측정하지 않습니다",
};
// 내부 판정 어휘의 화면 표기
const labels: Record<string, string> = {
    // 판단에 필요한 사실이 확인되지 않음 의미의 내부 코드를 화면 문구에 연결
    FACTS_UNDETERMINED: "판단에 필요한 사실이 확인되지 않음",
    // 현재 규칙 엔진이 지원하지 않는 경기 상황 의미의 내부 코드를 화면 문구에 연결
    CONTEXT_UNSUPPORTED: "현재 규칙 엔진이 지원하지 않는 경기 상황",
    // 부주의 의미의 내부 코드를 화면 문구에 연결
    CARELESS: "부주의",
    // 무모함 의미의 내부 코드를 화면 문구에 연결
    RECKLESS: "무모함",
    // 과도한 힘 의미의 내부 코드를 화면 문구에 연결
    EXCESSIVE_FORCE: "과도한 힘",
    // 판단 보류 의미의 내부 코드를 화면 문구에 연결
    uncertain: "판단 보류",
    // 가능성 있음 의미의 내부 코드를 화면 문구에 연결
    possible: "가능성 있음",
    // 명확함 의미의 내부 코드를 화면 문구에 연결
    clear: "명확함",
    // 없음 의미의 내부 코드를 화면 문구에 연결
    none: "없음",
    // 정상 속도 의미의 내부 코드를 화면 문구에 연결
    NORMAL: "정상 속도",
    // 슬로모션 의미의 내부 코드를 화면 문구에 연결
    SLOW: "슬로모션",
    // 미확인 의미의 내부 코드를 화면 문구에 연결
    UNKNOWN: "미확인",
    // 충족 의미의 내부 코드를 화면 문구에 연결
    MET: "충족",
    // 미충족 의미의 내부 코드를 화면 문구에 연결
    NOT_MET: "미충족",
    // 판단 보류 의미의 내부 코드를 화면 문구에 연결
    UNDETERMINED: "판단 보류",
    // 주심 직접 검토 의미의 내부 코드를 화면 문구에 연결
    OFR: "주심 직접 검토",
    // 비디오 판독 사실 확인 의미의 내부 코드를 화면 문구에 연결
    VAR_ONLY: "VAR 사실 확인",
    // 해당 없음 의미의 내부 코드를 화면 문구에 연결
    NONE: "해당 없음",
    // 카메라 각도나 가림으로 판단 근거 부족 의미의 내부 코드를 화면 문구에 연결
    CAMERA_INSUFFICIENT: "카메라 각도나 가림으로 판단 근거 부족",
    // 정상 속도에서 강도를 확인하지 못함 의미의 내부 코드를 화면 문구에 연결
    SLOW_MOTION_ONLY: "정상 속도에서 강도를 확인하지 못함",
    // 접촉 강도나 밀림을 확정하지 못함 의미의 내부 코드를 화면 문구에 연결
    SEVERITY_UNDETERMINED: "접촉 강도나 밀림을 확정하지 못함",
    // 현재 규칙의 검토 범위 밖 의미의 내부 코드를 화면 문구에 연결
    OUT_OF_SCOPE: "현재 규칙의 검토 범위 밖",
    // 규정 결과와 일치 의미의 내부 코드를 화면 문구에 연결
    MATCH: "규정 결과와 일치",
    // 규정 결과와 차이 있음 의미의 내부 코드를 화면 문구에 연결
    MISMATCH: "규정 결과와 차이 있음",
    // 경기 속행 의미의 내부 코드를 화면 문구에 연결
    PLAY_CONTINUED: "경기 속행",
    // 직접 프리킥 의미의 내부 코드를 화면 문구에 연결
    DIRECT_FREE_KICK: "직접 프리킥",
    // 간접 프리킥 의미의 내부 코드를 화면 문구에 연결
    INDIRECT_FREE_KICK: "간접 프리킥",
    // 페널티킥 의미의 내부 코드를 화면 문구에 연결
    PENALTY_KICK: "페널티킥",
    // 드롭볼 의미의 내부 코드를 화면 문구에 연결
    DROP_BALL: "드롭볼",
    // 스로인 의미의 내부 코드를 화면 문구에 연결
    THROW_IN: "스로인",
    // 골킥 의미의 내부 코드를 화면 문구에 연결
    GOAL_KICK: "골킥",
    // 코너킥 의미의 내부 코드를 화면 문구에 연결
    CORNER_KICK: "코너킥",
    // 킥오프 의미의 내부 코드를 화면 문구에 연결
    KICK_OFF: "킥오프",
    // 공격 팀 의미의 내부 코드를 화면 문구에 연결
    ATTACKING_TEAM: "공격 팀",
    // 수비 팀 의미의 내부 코드를 화면 문구에 연결
    DEFENDING_TEAM: "수비 팀",
    // 경고 의미의 내부 코드를 화면 문구에 연결
    CAUTION: "경고",
    // 두 번째 경고 의미의 내부 코드를 화면 문구에 연결
    SECOND_CAUTION: "두 번째 경고",
    // 퇴장 의미의 내부 코드를 화면 문구에 연결
    SEND_OFF: "퇴장",
    // 득점 인정 의미의 내부 코드를 화면 문구에 연결
    GOAL: "득점 인정",
    // 득점 불인정 의미의 내부 코드를 화면 문구에 연결
    NO_GOAL: "득점 불인정",
    // 득점 상황 아님 의미의 내부 코드를 화면 문구에 연결
    NOT_APPLICABLE: "득점 상황 아님",
    // 재개 방식 의미의 내부 코드를 화면 문구에 연결
    RESTART_INFERRED: "재개 방식",
    // 주심 신호 의미의 내부 코드를 화면 문구에 연결
    REFEREE_SIGNAL: "주심 신호",
    // 비디오 판독 또는 의미의 내부 코드를 화면 문구에 연결
    VAR_OFR: "VAR 또는 OFR",
    // 사용자 확인 의미의 내부 코드를 화면 문구에 연결
    USER_INPUT: "사용자 확인",
    // 경기 보고서 의미의 내부 코드를 화면 문구에 연결
    MATCH_REPORT: "경기 보고서"
};

// 판정 문구 변환
const decision = (value: JudgmentView["decision"]): string => {
    // 판정 종류에 따라 사용자 안내 문구 분기
    switch (value) {
        // 파울 가능성 안내 반환
        case "FOUL": return "파울 가능성 있음";
        // 파울 근거 없음 안내 반환
        case "NO_FOUL": return "파울 근거 없음";
        // 정상 접촉 가능성 안내 반환
        case "NORMAL_CONTACT": return "정상적인 접촉 가능성";
        // 판정 보류 안내 반환
        case "INCONCLUSIVE": return "판정 보류";
        // 검토 범위 밖 안내 반환
        case "OUT_OF_SCOPE": return "검토 범위 밖";
    }
};

// 규정 인용 한 건 표시
const Citation = ({ citation }: Readonly<{ citation: JudgmentView["citations"][number] }>) => (
    // 규정 대조의 목록 항목 표시
    <li>
        {/* 조항 식별자와 원문 요약 표시 */}
        <strong>{clause(citation)}</strong>
        {/* 규정 대조의 안내 문구 표시 */}
        <p>{citation.quoteSnapshot}</p>
        {citation.sourceUrl ? (
            // 원문 보기의 이동 링크 표시
            <a href={citation.sourceUrl} target="_blank" rel="noreferrer">
                원문 보기
            </a>
        ) : null}
    </li>
);

// 핵심 인용 세 건과 추가 조항 표시
const Citations = ({ citations }: Readonly<{ citations: JudgmentView["citations"] }>) => {
    // 긴 조항 목록을 핵심과 추가 항목으로 분리
    const primary = citations.slice(0, 3);
    // 처음 세 건을 제외한 추가 인용 조항 선택
    const more = citations.slice(3);
    // 빈 인용 안내
    if (citations.length === 0) return <p className="rule-empty">연결된 조항 없음</p>;
    // 핵심 조항은 바로 표시하고 나머지는 요청할 때 펼침
    return (
        <>
            {/* 근거 규정 인용 목록의 순서 없는 목록 표시 */}
            <ul className="citation-list">
                {primary.map((citation) => (
                    // 규정 인용 한 건 표시
                    <Citation key={citation.ruleId} citation={citation} />
                ))}
            </ul>
            {more.length > 0 ? (
                // 추가 인용 규정의 접을 수 있는 추가 정보 표시
                <details className="citation-more">
                    {/* 추가 조항 개의 추가 정보 펼침 제목 표시 */}
                    <summary>추가 조항 {more.length}개</summary>
                    {/* 근거 규정 인용 목록의 순서 없는 목록 표시 */}
                    <ul className="citation-list">
                        {more.map((citation) => (
                            // 규정 인용 한 건 표시
                            <Citation key={citation.ruleId} citation={citation} />
                        ))}
                    </ul>
                </details>
            ) : null}
        </>
    );
};

// 평가하지 않은 질문별 사유와 판본 위임 조항 표시
const Unassessed = ({
    codes,
    delegations
}: Readonly<{ codes: readonly ScopeNotAssessed[]; delegations: readonly RuleCitation[] }>) => (
    // 질문별 사유의 순서 없는 목록 표시
    <ul className="unassessed">
        {codes.map((code) => {
            // 질문 식별자에 연결한 이름과 사유 읽음
            const item = question(code);
            // 위임 조항 포함 항목은 하단 전체 너비 배치 적용
            const wide = code === "IFAB_EDITION_ADOPTION" && delegations.length > 0;
            // 질문 한 건의 이름과 사유 반환
            return (
                <li key={code} className={wide ? "unassessed-wide" : undefined}>
                    {/* 평가하지 않은 질문의 이름 표시 */}
                    <strong>{item.name}</strong>
                    {/* 평가하지 않은 사유 표시 */}
                    <p>{item.reason}</p>
                    {wide ? (
                        // 판본 질문 아래 위임 안내와 조항 표시
                        <>
                            {/* 판본을 지정하지 않은 위임 조항의 안내 문구 표시 */}
                            <p>{delegationNote}</p>
                            {/* 위임 조항 인용 목록 표시 */}
                            <Citations citations={delegations} />
                        </>
                    ) : null}
                </li>
            );
        })}
    </ul>
);

// 화면 요소 구성
export function RulePanel({
    analysis,
    candidate,
    scene,
    cues
}: Readonly<{
    analysis: AnalysisView;
    candidate: CandidateView;
    // 선택 장면 이름과 시각의 짧은 문구이며 범위 분석 제목 옆에 표시
    scene?: string;
    // 이 득점 장면에서 실제 측정된 중립 관찰 단서 요약
    cues?: SceneCues | undefined;
}>) {
    // 선택 후보의 비디오 판독 범위 평가 읽음
    const scope = candidate.varScopeEvaluation;
    // 선택 후보의 자동 규정 평가 읽음
    const automatic = candidate.automaticJudgment;
    // 완료된 질문별 사건 규정 평가 목록 선별
    const incidents = (candidate.incidentEvaluations ?? []).filter(
        (item) => item.conclusions.length > 0
    );
    // 완료된 질문별 사건 평가 카드 목록 구성
    const incidentCards = incidents.map((item, idx) => (
        <IncidentCard
            key={`${item.incidentId}:${item.actionId}:${idx}`}
            incident={item}
            scene={scene}
        />
    ));
    // 자동 규정 평가를 완료한 결과인지 확인
    if (automatic?.status === "COMPLETED") {
        // 완료된 자동 밀기 규정 평가 화면 구성
        const panel = (
            <section className="rule-panel" aria-label="완료된 밀기 규정 평가">
                {/* 선택 장면 규정 평가 제목의 제목 영역 표시 */}
                <header className="rule-heading">
                    {/* 규정 대조의 화면 묶음 표시 */}
                    <div>
                        {/* 자동 규정 평가의 안내 문구 표시 */}
                        <p>자동 규정 평가</p>
                        {/* 밀기 규정 평가 완료의 구역 제목 표시 */}
                        <h2>밀기 규정 평가 완료</h2>
                    </div>
                    {/* ·의 짧은 문구 표시 */}
                    <span>
                        {automatic.rule.competition} {automatic.rule.season} ·{" "}
                        {automatic.rule.ifabVersionId}
                    </span>
                </header>
                {/* 판정과 인용 및 범위 분석의 본문 묶음 표시 */}
                <div className="rule-body">
                    {/* 규정 대조의 안내 문구 표시 */}
                    <p>
                        {automatic.result.decision === "FOUL"
                            ? "이 장면의 밀기는 반칙에 해당합니다"
                            : "이 장면에서 밀기 반칙은 성립하지 않습니다"}
                    </p>
                    {/* 확인 사실과 판정 항목의 항목 설명 목록 표시 */}
                    <dl className="fact-grid">
                        {/* 규정 대조의 화면 묶음 표시 */}
                        <div>
                            {/* 재개의 항목 이름 표시 */}
                            <dt>재개</dt>
                            {/* 규정 대조의 항목 설명 표시 */}
                            <dd>{labels[automatic.result.restart ?? "UNKNOWN"]}</dd>
                        </div>
                        {/* 규정 대조의 화면 묶음 표시 */}
                        <div>
                            {/* 징계의 항목 이름 표시 */}
                            <dt>징계</dt>
                            {/* 규정 대조의 항목 설명 표시 */}
                            <dd>
                                {automatic.result.disciplinary === "NONE"
                                    ? "카드 없음"
                                    : labels[automatic.result.disciplinary ?? "UNKNOWN"]}
                            </dd>
                        </div>
                    </dl>
                    {/* 규정 대조의 안내 문구 표시 */}
                    <p>
                        지원하는 밀기 규정에 대한 평가입니다. 다른 파울 유형과 원심의 정확성, 득점 및
                        VAR 개입 여부는 평가하지 않았습니다
                    </p>
                    {/* 규정 인용 목록 표시 */}
                    <Citations citations={automatic.result.citations} />
                    {scope?.status === "COMPLETED" ? (
                        // 완료된 비디오 판독 범위 분석의 내용 구역 표시
                        <section aria-label="완료된 VAR 범위 분석">
                            {/* 비디오 판독 범위 분석의 항목 제목 표시 */}
                            <h3>VAR 범위 분석</h3>
                            {/* 규정 대조의 안내 문구 표시 */}
                            <p>{scope.explanation}</p>
                            {/* 규정 인용 목록 표시 */}
                            <Citations citations={scope.citations} />
                            {/* 범위 분석에서 평가하지 않은 질문의 내용 구역 표시 */}
                            <section aria-label="평가하지 않은 질문">
                                {/* 평가하지 않은 질문의 항목 제목 표시 */}
                                <h4>평가하지 않은 질문</h4>
                                {/* 질문별 사유와 판본 위임 조항 표시 */}
                                <Unassessed
                                    codes={scope.notAssessed}
                                    delegations={scope.delegations}
                                />
                            </section>
                        </section>
                    ) : null}
                </div>
            </section>
        );
        // 질문별 사건 평가가 함께 있으면 나란히 반환
        return incidents.length > 0 ? (
            <>
                {incidentCards}
                {panel}
            </>
        ) : (
            panel
        );
    }
    // 완료된 대회요강 범위 평가는 전체 파울 판단의 미완료 필터와 별도로 표시
    if (scope?.kind === "COMPETITION_VAR_SCOPE" && scope.status === "COMPLETED") {
        // 이 득점 장면만의 실제 관찰 단서와 범위 인용으로 고유한 3단 설명 구성
        const scopeClause = citationSummary(scope.citations);
        const story =
            scope.topic === "GOAL_RELATED"
                ? goalStory(
                      candidate.broadcastCue,
                      cues,
                      scope.competition,
                      scope.season,
                      candidate.startMs,
                      candidate.endMs,
                      candidate.scoreCue,
                      scope.citations,
                      audioAvailable(analysis.limitations)
                  )
                : null;
        // 완료된 대회요강 범위 분석 화면 구성
        const panel = (
            <section
                className="rule-panel studio-inspector-card"
                aria-label="완료된 VAR 범위 분석"
            >
                {/* 한눈에 들어오는 압축 헤더 표시 */}
                <header className="studio-card-top">
                    <div className="scope-meta-row">
                        <div className="scope-title-inline">
                            <span className="scope-badge">VAR 범위 분석 완료</span>
                            <h2>
                                {scope.topic === "GOAL_RELATED"
                                    ? "득점 관련 VAR 검토 범위"
                                    : "VAR 검토 범위"}
                            </h2>
                        </div>
                        <span className="scope-sub-meta">
                            {scope.competition} {scope.season} · 대회요강
                        </span>
                    </div>
                </header>
                {/* 한 화면에 담기는 핵심 3단 요약과 접이식 상세 근거 표시 */}
                <div className="scope-body">
                    <section className="scope-answer" aria-label="범위 평가 결과">
                        <h3
                            className={
                                scope.included ? "scope-verdict" : "scope-verdict excluded"
                            }
                        >
                            {scope.included
                                ? (story?.headline ?? "VAR로 확인할 수 있는 득점 장면입니다")
                                : "VAR 검토 대상에 해당하지 않는 장면입니다"}
                        </h3>
                        {story && story.chips.length > 0 ? (
                            <ul className="fact-chip-list" aria-label="이 장면 관측 단서">
                                {story.chips.map((chip) => (
                                    <li key={chip.label}>
                                        <span className={`scene-check-tag tone-${chip.tone}`}>
                                            {chip.label}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        ) : null}
                        {story ? (
                            <div className="studio-step-stack" aria-label="득점 장면 규정 풀이">
                                <div className="studio-step-item">
                                    <div className="studio-step-head">
                                        <span className="evidence-num">1</span>
                                        <strong>핵심 관측</strong>
                                    </div>
                                    <p>{story.why}</p>
                                </div>
                                <div className="studio-step-item rule">
                                    <div className="studio-step-head">
                                        <span className="evidence-num">2</span>
                                        <strong>적용 규정</strong>
                                        <span className="studio-rule-pill">{story.ruleTitle}</span>
                                    </div>
                                    <p>{story.ruleBody}</p>
                                </div>
                                <div className="studio-step-item">
                                    <div className="studio-step-head">
                                        <span className="evidence-num">3</span>
                                        <strong>판단 기준</strong>
                                    </div>
                                    <ul className="studio-outcome-list">
                                        {story.outcomes.map((item) => (
                                            <li
                                                key={item.verdict}
                                                className={`studio-outcome-row tone-${item.tone}`}
                                            >
                                                <span className="studio-outcome-tag">
                                                    <span
                                                        className="outcome-dot"
                                                        aria-hidden="true"
                                                    />
                                                    {item.verdict}
                                                </span>
                                                <p>{item.when}</p>
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            </div>
                        ) : (
                            <p className="scope-plain">
                                {scope.included
                                    ? `${scope.competition} ${scope.season} 대회요강의 VAR 적용 범주에 해당하는 장면입니다`
                                    : `${scope.competition} ${scope.season} 대회요강의 VAR 적용 범주에 해당하지 않는 장면입니다`}
                            </p>
                        )}
                        {/* 필요할 때만 펼쳐 확인하는 공식 대회요강 근거 표시 */}
                        <details className="scope-raw-details">
                            <summary>
                                <span>공식 근거 조항 · 상세 보기</span>
                                <small>
                                    {scopeClause
                                        ? `${scope.competition} ${scope.season} · ${scopeClause}`
                                        : `${scope.competition} ${scope.season} 대회요강`}
                                </small>
                            </summary>
                            <div className="scope-side">
                                <div className="scope-formal-copy">
                                    <p>
                                        <strong>확인한 질문</strong>
                                        {scope.question}
                                    </p>
                                    <p>
                                        <strong>범위 결론</strong>
                                        {scope.included
                                            ? "대회요강의 적용 범주에 해당"
                                            : "대회요강의 적용 범주에 해당하지 않음"}
                                    </p>
                                    <p>
                                        <strong>판정 설명</strong>
                                        {scope.explanation}
                                    </p>
                                </div>
                                {scope.topic === "GOAL_RELATED" ? (
                                    <section aria-label="분석 근거">
                                        <h3>영상에서 확인한 것</h3>
                                        <p>중계의 GOAL 표시가 관찰된 영상 구간</p>
                                    </section>
                                ) : null}
                                <section aria-label="K리그 대회요강">
                                    <h3>근거 조항</h3>
                                    <Citations citations={scope.citations} />
                                </section>
                            </div>
                        </details>
                    </section>
                    {/* 평가하지 않은 질문의 한 줄 접이식 구역 표시 */}
                    <section className="unassessed-section" aria-label="평가하지 않은 질문">
                        <details className="unassessed-details">
                            <summary>
                                <h3>평가하지 않은 질문</h3>
                                <span className="unassessed-count">
                                    {scope.notAssessed.length}개
                                </span>
                            </summary>
                            <Unassessed
                                codes={scope.notAssessed}
                                delegations={scope.delegations}
                            />
                        </details>
                    </section>
                    {/* 자동 분석 범위 경계 한 줄 안내 표시 */}
                    <p className="scope-note">
                        제공된 대회요강의 적용 범주 분석이며 실제 득점 인정·VAR 실시·원심
                        오류·개입 필요성을 뜻하지 않습니다
                    </p>
                </div>
            </section>
        );
        // 질문별 사건 평가가 함께 있으면 나란히 반환
        return incidents.length > 0 ? (
            <>
                {incidentCards}
                {panel}
            </>
        ) : (
            panel
        );
    }
    // 완료된 질문별 사건 규정 평가가 있으면 사건 카드 목록 반환
    if (incidents.length > 0) {
        return <>{incidentCards}</>;
    }
    // 선택 후보의 규정 필터 결과 읽음
    const filter = candidate.filter;
    // 서버가 선택한 상황과 검토 조건을 표시하고 미확인 조건을 충족으로 바꾸지 않음
    if (
        filter &&
        (filter.status === "OBSERVED" || filter.status === "APPLICABLE") &&
        filter.situation === "CORNER_KICK"
    ) {
        // 현재 상태에 맞는 규정 평가와 인용 화면 반환
        return (
            <section className="rule-panel pending" aria-label="규정 필터 결과">
                {/* 규정 대조의 화면 묶음 표시 */}
                <div>
                    {/* 규정 필터 결과의 안내 문구 표시 */}
                    <p>규정 필터 결과</p>
                    {/* 코너킥 장면의 구역 제목 표시 */}
                    <h2>코너킥 장면</h2>
                </div>
                {/* 규정 대조의 안내 문구 표시 */}
                <p>
                    {filter.referenceOnly
                        ? filter.reasonCodes.includes("RULE_CLAUSES_UNAVAILABLE")
                            ? "코너킥 조항 미연결 · 참고 규정"
                            : "적용 판본 미확정 · 참고 규정"
                        : "검증된 적용 판본 · 검토 규정"}
                </p>
                {/* 규정 대조의 순서 없는 목록 표시 */}
                <ul>
                    {filter.reasonCodes.map((reason) => (
                        // 규정 대조의 목록 항목 표시
                        <li key={reason}>
                            {filterReasons[reason] ?? "처리 근거를 확인할 수 없습니다"}
                        </li>
                    ))}
                </ul>
                {/* 코너킥 검토 조건의 내용 구역 표시 */}
                <section aria-label="코너킥 검토 조건">
                    {/* 검토할 규정 조건의 항목 제목 표시 */}
                    <h3>검토할 규정 조건</h3>
                    {/* 근거 규정 인용 목록의 순서 없는 목록 표시 */}
                    <ul className="citation-list">
                        {filter.conditions?.map((condition) => (
                            // 규정 대조의 목록 항목 표시
                            <li key={condition.code}>
                                {/* · 조건 미확인의 강조 문구 표시 */}
                                <strong>
                                    Law {condition.law}.{condition.section} · 조건 미확인
                                </strong>
                                {/* 규정 대조의 안내 문구 표시 */}
                                <p>{condition.description}</p>
                                {/* 규정 대조의 이동 링크 표시 */}
                                <a href={condition.sourceUrl} target="_blank" rel="noreferrer">
                                    {filter.referenceOnly
                                        ? "참고 원문 보기"
                                        : "적용 판본 원문 보기"}
                                </a>
                            </li>
                        ))}
                    </ul>
                </section>
                {/* 영상 근거 부족으로 조건 충족을 확정할 수 없는 한계 표시 */}
                <p>현재 영상 근거로는 각 조건의 충족 여부를 확정할 수 없습니다</p>
                {filter.ruleReferences.length > 0 ? (
                    // 검토 기준 조항의 내용 구역 표시
                    <section aria-label="검토 기준 조항">
                        {/* 검토 기준 조항의 항목 제목 표시 */}
                        <h3>검토 기준 조항</h3>
                        {/* 규정 인용 목록 표시 */}
                        <Citations citations={filter.ruleReferences} />
                    </section>
                ) : null}
                {/* 필터 버전 ·의 보조 문구 표시 */}
                <small>필터 버전 · {filter.filterVersion}</small>
            </section>
        );
    }
    // 새 결과에서는 장면 인식과 영상 근거 제공 여부를 구분하되 서버 필터를 바꾸지 않음
    const recognizedCornerWithoutEvidence =
        "diagnostics" in analysis &&
        analysis.diagnostics != null &&
        candidate.sceneEvent?.kind === "CORNER_KICK" &&
        candidate.sceneEvent.status === "OBSERVED" &&
        filter?.status === "UNDETERMINED" &&
        filter.reasonCodes.includes("EVIDENCE_UNAVAILABLE");
    // 필터 결과가 있으면 이를 최종 표시 상태로 사용하고 과거 판정 데이터를 재평가하지 않음
    if (filter) {
        // 현재 상태에 맞는 규정 평가와 인용 화면 반환
        return (
            <section className="rule-panel pending" aria-label="규정 필터 결과">
                {/* 규정 대조의 화면 묶음 표시 */}
                <div>
                    {/* 규정 필터 결과의 안내 문구 표시 */}
                    <p>규정 필터 결과</p>
                    {/* 규정 대조의 구역 제목 표시 */}
                    <h2>
                        {recognizedCornerWithoutEvidence
                            ? "코너킥 장면"
                            : filter.status === "EXCLUDED"
                              ? "표시 대상 제외"
                              : "규정 판단 근거 부족"}
                    </h2>
                </div>
                {recognizedCornerWithoutEvidence ? <p>영상 근거 제공 불가</p> : null}
                {/* 규정 대조의 순서 없는 목록 표시 */}
                <ul>
                    {filter.reasonCodes.map((reason) => (
                        // 규정 대조의 목록 항목 표시
                        <li key={reason}>
                            {filterReasons[reason] ?? "처리 근거를 확인할 수 없습니다"}
                        </li>
                    ))}
                </ul>
                {recognizedCornerWithoutEvidence && (filter.conditions?.length ?? 0) > 0 ? (
                    // 코너킥 검토 조건의 내용 구역 표시
                    <section aria-label="코너킥 검토 조건">
                        {/* 검토할 규정 조건의 항목 제목 표시 */}
                        <h3>검토할 규정 조건</h3>
                        {/* 근거 규정 인용 목록의 순서 없는 목록 표시 */}
                        <ul className="citation-list">
                            {filter.conditions?.map((condition) => (
                                // 규정 대조의 목록 항목 표시
                                <li key={condition.code}>
                                    {/* · 조건 미확인의 강조 문구 표시 */}
                                    <strong>
                                        Law {condition.law}.{condition.section} · 조건 미확인
                                    </strong>
                                    {/* 규정 대조의 안내 문구 표시 */}
                                    <p>{condition.description}</p>
                                    {/* 규정 대조의 이동 링크 표시 */}
                                    <a href={condition.sourceUrl} target="_blank" rel="noreferrer">
                                        {filter.referenceOnly
                                            ? "참고 원문 보기"
                                            : "적용 판본 원문 보기"}
                                    </a>
                                </li>
                            ))}
                        </ul>
                    </section>
                ) : null}
                {recognizedCornerWithoutEvidence ? (
                    // 규정 대조의 안내 문구 표시
                    <p>코너킥 장면은 인식됐지만 IFAB 규정 조건의 충족 여부는 확인되지 않았습니다</p>
                ) : null}
                {/* 규정 대조의 안내 문구 표시 */}
                <p>파이프라인 결과에 대한 확인이며 파울 없음 판정을 의미하지 않습니다</p>
                {filter.ruleReferences.length > 0 ? (
                    // 검토 기준 조항의 내용 구역 표시
                    <section aria-label="검토 기준 조항">
                        {/* 검토 기준 조항의 항목 제목 표시 */}
                        <h3>검토 기준 조항</h3>
                        {/* 규정 인용 목록 표시 */}
                        <Citations citations={filter.ruleReferences} />
                    </section>
                ) : null}
                {/* 필터 버전 ·의 보조 문구 표시 */}
                <small>필터 버전 · {filter.filterVersion}</small>
            </section>
        );
    }
    // 선택 장면 판정 조회
    const judgment = candidate.judgment;
    // 저장된 과거 판정이 없는 후보인지 확인
    if (!judgment) {
        // 과거 판정 데이터가 없는 후보는 현재 파이프라인의 근거 부족 상태로 표시
        return (
            <section className="rule-panel pending" aria-label="규정 대조">
                {/* 규정 대조의 화면 묶음 표시 */}
                <div>
                    {/* 규정 대조의 안내 문구 표시 */}
                    <p>규정 대조</p>
                    {/* 규정 판단 근거 부족의 구역 제목 표시 */}
                    <h2>규정 판단 근거 부족</h2>
                </div>
                {/* 규정 대조의 안내 문구 표시 */}
                <p>현재 파이프라인의 화면 변화 정보만으로는 접촉과 강도를 확인할 수 없습니다</p>
            </section>
        );
    }

    // 국제축구평의회 인용 분리
    const ifab = judgment.citations.filter((citation) => citation.authority === "IFAB");
    // 케이리그 인용 분리
    const kleague = judgment.citations.filter((citation) => citation.authority === "KLEAGUE");
    // 사실 묶음 선택
    const push = judgment.facts.push;
    // 관측 판정 묶음 선택
    const observed = judgment.facts.observed;

    // 현재 상태에 맞는 규정 평가와 인용 화면 반환
    return (
        <div className="rule-panel">
            {/* 선택 장면 규정 평가 제목의 제목 영역 표시 */}
            <header className="rule-heading">
                {/* 규정 대조의 화면 묶음 표시 */}
                <div>
                    {/* 선택 장면 규정 대조의 안내 문구 표시 */}
                    <p>선택 장면 규정 대조</p>
                    {/* 규정 대조의 구역 제목 표시 */}
                    <h2>{decision(judgment.decision)}</h2>
                </div>
                {/* 규정 대조의 짧은 문구 표시 */}
                <span>
                    {analysis.rule
                        ? `${analysis.rule.competition} ${analysis.rule.season} · IFAB ${analysis.rule.ifabEdition}`
                        : "규정 판본 미확인"}
                </span>
            </header>
            {/* 확인 사실과 관측 판정 및 인용의 화면 묶음 표시 */}
            <div className="rule-grid">
                {/* 영상에서 확인된 사실 표시 */}
                <section aria-label="확인된 사실">
                    {/* 확인된 사실의 항목 제목 표시 */}
                    <h3>확인된 사실</h3>
                    {/* 확인 사실과 판정 항목의 항목 설명 목록 표시 */}
                    <dl className="fact-grid">
                        {/* 규정 대조의 화면 묶음 표시 */}
                        <div>
                            {/* 접촉의 항목 이름 표시 */}
                            <dt>접촉</dt>
                            {/* 규정 대조의 항목 설명 표시 */}
                            <dd>
                                {push.contactDetected.value === null
                                    ? "미확인"
                                    : push.contactDetected.value
                                      ? "확인"
                                      : "없음"}
                            </dd>
                        </div>
                        {/* 규정 대조의 화면 묶음 표시 */}
                        <div>
                            {/* 강도의 항목 이름 표시 */}
                            <dt>강도</dt>
                            {/* 규정 대조의 항목 설명 표시 */}
                            <dd>{labels[push.severity.value]}</dd>
                        </div>
                        {/* 규정 대조의 화면 묶음 표시 */}
                        <div>
                            {/* 밀림의 항목 이름 표시 */}
                            <dt>밀림</dt>
                            {/* 규정 대조의 항목 설명 표시 */}
                            <dd>{labels[push.opponentDisplacement.value]}</dd>
                        </div>
                        {/* 규정 대조의 화면 묶음 표시 */}
                        <div>
                            {/* 관측 속도의 항목 이름 표시 */}
                            <dt>관측 속도</dt>
                            {/* 규정 대조의 항목 설명 표시 */}
                            <dd>{labels[push.severity.observedAtSpeed]}</dd>
                        </div>
                    </dl>
                    {/* 규정 대조 보충 안내의 안내 문구 표시 */}
                    <p className="rule-empty">
                        사실 출처 ·{" "}
                        {judgment.source === "USER"
                            ? "사용자 확인"
                            : judgment.source === "MODEL"
                              ? "영상 모델"
                              : "검수자 확인"}
                    </p>
                    {judgment.inconclusiveReason ? (
                        // 규정 대조 보충 안내의 안내 문구 표시
                        <p className="rule-empty">{labels[judgment.inconclusiveReason]}</p>
                    ) : null}
                </section>
                {/* 관측된 원심과 규정 결과 비교 */}
                <section aria-label="관측 판정 비교">
                    {/* 관측 판정 비교의 항목 제목 표시 */}
                    <h3>관측 판정 비교</h3>
                    {/* 확인 사실과 판정 항목의 항목 설명 목록 표시 */}
                    <dl className="fact-grid">
                        {/* 규정 대조의 화면 묶음 표시 */}
                        <div>
                            {/* 경기 재개의 항목 이름 표시 */}
                            <dt>경기 재개</dt>
                            {/* 규정 대조의 항목 설명 표시 */}
                            <dd>{labels[observed.restartType]}</dd>
                        </div>
                        {/* 규정 대조의 화면 묶음 표시 */}
                        <div>
                            {/* 재개 대상의 항목 이름 표시 */}
                            <dt>재개 대상</dt>
                            {/* 규정 대조의 항목 설명 표시 */}
                            <dd>{labels[observed.restartBeneficiary]}</dd>
                        </div>
                        {/* 규정 대조의 화면 묶음 표시 */}
                        <div>
                            {/* 카드의 항목 이름 표시 */}
                            <dt>카드</dt>
                            {/* 규정 대조의 항목 설명 표시 */}
                            <dd>{observed.card === null ? "미확인" : labels[observed.card]}</dd>
                        </div>
                        {/* 규정 대조의 화면 묶음 표시 */}
                        <div>
                            {/* 득점 판정의 항목 이름 표시 */}
                            <dt>득점 판정</dt>
                            {/* 규정 대조의 항목 설명 표시 */}
                            <dd>{labels[observed.goalDecision]}</dd>
                        </div>
                    </dl>
                    {/* 재개와 카드 비교 ·의 안내 문구 표시 */}
                    <p className={`rule-match ${judgment.decisionMatch.toLowerCase()}`}>
                        재개와 카드 비교 · {labels[judgment.decisionMatch]}
                    </p>
                    {/* 규정 대조 보충 안내의 안내 문구 표시 */}
                    <p className="rule-empty">관측 출처 · {labels[observed.source]}</p>
                </section>
                {/* 국제축구평의회 규정 인용 표시 */}
                <section aria-label="IFAB 규정">
                    {/* 국제축구평의회 규정의 항목 제목 표시 */}
                    <h3>IFAB 규정</h3>
                    {/* 규정 인용 목록 표시 */}
                    <Citations citations={ifab} />
                </section>
                {/* 케이리그 대회요강 인용 표시 */}
                <section aria-label="K리그 대회요강">
                    {/* 케이리그 대회요강의 항목 제목 표시 */}
                    <h3>K리그 대회요강</h3>
                    {/* 규정 인용 목록 표시 */}
                    <Citations citations={kleague} />
                </section>
                {/* 비디오 판독 검토의 내용 구역 표시 */}
                <section className="var-panel" aria-label="VAR 검토">
                    {/* 비디오 판독 검토의 항목 제목 표시 */}
                    <h3>VAR 검토</h3>
                    {/* 비디오 판독 검토 조건의 항목 설명 목록 표시 */}
                    <dl className="var-grid">
                        {/* 규정 대조의 화면 묶음 표시 */}
                        <div>
                            {/* 검토 범위의 항목 이름 표시 */}
                            <dt>검토 범위</dt>
                            {/* 규정 대조의 항목 설명 표시 */}
                            <dd>{judgment.varAssessment.reviewable ? "해당" : "해당 없음"}</dd>
                        </div>
                        {/* 규정 대조의 화면 묶음 표시 */}
                        <div>
                            {/* 재개 시한의 항목 이름 표시 */}
                            <dt>재개 시한</dt>
                            {/* 규정 대조의 항목 설명 표시 */}
                            <dd>
                                {judgment.varAssessment.withinTimeWindow ? "검토 가능" : "종료"}
                            </dd>
                        </div>
                        {/* 규정 대조의 화면 묶음 표시 */}
                        <div>
                            {/* 명백한 오류 문턱의 항목 이름 표시 */}
                            <dt>명백한 오류 문턱</dt>
                            {/* 규정 대조의 항목 설명 표시 */}
                            <dd>{labels[judgment.varAssessment.thresholdMet]}</dd>
                        </div>
                        {/* 규정 대조의 화면 묶음 표시 */}
                        <div>
                            {/* 절차의 항목 이름 표시 */}
                            <dt>절차</dt>
                            {/* 규정 대조의 항목 설명 표시 */}
                            <dd>{labels[judgment.varAssessment.reviewProcedure]}</dd>
                        </div>
                    </dl>
                    {/* 규정 대조의 안내 문구 표시 */}
                    <p>{judgment.varAssessment.explanation}</p>
                </section>
            </div>
        </div>
    );
}

// 사건 재개 결론 값의 자료 구조 정의
export type IncidentRestartValue = Readonly<{
    // 경기 재개 방식
    type: string;
    // 재개 수혜 팀 식별자
    beneficiaryTeamId: string;
}>;

// 질문별 완료 사건 결론 한 건의 자료 구조 정의
export type IncidentPublicConclusion = Readonly<{
    // 이번 규정 평가가 답하는 질문
    question: IncidentQuestion;
    // 질문별 완료 결론 값
    value: string | IncidentRestartValue;
    // 연결된 증거 식별자 목록
    evidenceIds: readonly string[];
    // 결론에 연결된 규정 인용 목록
    citations: readonly RuleCitation[];
}>;

// 공개 직전 필터를 거친 질문별 사건 평가 결과의 자료 구조 정의
export type IncidentPublicView = Readonly<{
    // 전송 자료의 구조 버전
    schemaVersion: string;
    // 판정 계산기의 버전
    evaluatorVersion: string;
    // 현재 평가 범위
    scope: string;
    // 경합 사건 식별자
    incidentId: string;
    // 사건 안의 행위 식별자
    actionId: string;
    // 실제로 적용한 규정 판본 식별자
    ruleVersionId: string | null;
    // 완료된 질문별 규정 결론 목록
    conclusions: readonly IncidentPublicConclusion[];
    // 이번 평가에서 판단하지 않은 질문 목록
    notAssessed: readonly IncidentQuestion[];
}>;

// 질문별 사건 평가 카드의 입력 속성 정의
export type IncidentCardProps = Readonly<{
    // 공개 직전 필터를 거친 질문별 사건 평가 결과
    incident: IncidentPublicView;
    // 선택 장면 이름과 시각의 짧은 문구
    scene?: string | undefined;
}>;

// 질문 결론 강조 강도 구분 정의
type ConclusionTone = "foul" | "clear" | "info";

// 질문 결론 표시 문구 묶음 정의
type ConclusionSummary = Readonly<{
    // 질문 결론의 핵심 문구
    verdict: string;
    // 재개 수혜 팀 같은 보조 설명 문구
    detail: string | null;
    // 결론 강조 강도
    tone: ConclusionTone;
}>;

// 독립 평가 질문별 한글 표시 이름 정의
const INCIDENT_QUESTIONS: Readonly<Record<IncidentQuestion, string>> = {
    // 반칙 성립 질문 이름
    offence: "반칙 성립",
    // 위험성 질문 이름
    risk: "위험성",
    // 경기 재개 질문 이름
    restart: "경기 재개",
    // 징계 질문 이름
    disciplinary: "징계",
    // 원심 비교 질문 이름
    originalDecisionComparison: "원심 비교",
    // VAR 개입 질문 이름
    varIntervention: "VAR 개입"
};

// 사건 평가 범위별 한글 제목 정의
const INCIDENT_SCOPES: Readonly<Record<string, string>> = {
    // 잡기 반칙 평가 범위 제목
    HOLDING_ONLY: "잡기 반칙 평가",
    // 밀기 반칙 평가 범위 제목
    PUSHING_ONLY: "밀기 반칙 평가",
    // 태클 반칙 평가 범위 제목
    TACKLE_ONLY: "태클 반칙 평가",
    // 핸드볼 반칙 평가 범위 제목
    HANDBALL_ONLY: "핸드볼 반칙 평가",
    // 차징 반칙 평가 범위 제목
    CHARGING_ONLY: "차징 반칙 평가"
};

// 반칙 성립 결론 값별 한글 문구와 강조 강도 정의
const OFFENCE_VALUES: Readonly<
    Record<string, Readonly<{ verdict: string; tone: ConclusionTone }>>
> = {
    // 잡기 반칙 성립 표기
    HOLDING_OFFENCE: { verdict: "잡기 반칙 성립", tone: "foul" },
    // 잡기 반칙 아님 표기
    NO_HOLDING_OFFENCE: { verdict: "잡기 반칙 아님", tone: "clear" },
    // 밀기 반칙 성립 표기
    PUSHING_OFFENCE: { verdict: "밀기 반칙 성립", tone: "foul" },
    // 밀기 반칙 아님 표기
    NO_PUSHING_OFFENCE: { verdict: "밀기 반칙 아님", tone: "clear" },
    // 태클 반칙 성립 표기
    TACKLE_OFFENCE: { verdict: "태클 반칙 성립", tone: "foul" },
    // 태클 반칙 아님 표기
    NO_TACKLE_OFFENCE: { verdict: "태클 반칙 아님", tone: "clear" },
    // 핸드볼 반칙 성립 표기
    HANDBALL_OFFENCE: { verdict: "핸드볼 반칙 성립", tone: "foul" },
    // 핸드볼 반칙 아님 표기
    NO_HANDBALL_OFFENCE: { verdict: "핸드볼 반칙 아님", tone: "clear" },
    // 차징 반칙 성립 표기
    CHARGING_OFFENCE: { verdict: "차징 반칙 성립", tone: "foul" },
    // 차징 반칙 아님 표기
    NO_CHARGING_OFFENCE: { verdict: "차징 반칙 아님", tone: "clear" },
    // 일반 반칙 성립 표기
    FOUL: { verdict: "반칙 성립", tone: "foul" },
    // 일반 반칙 아님 표기
    NO_FOUL: { verdict: "반칙 아님", tone: "clear" }
};

// 징계 완료 결론 값별 한글 문구와 강조 강도 정의
const DISCIPLINARY_VALUES: Readonly<
    Record<string, Readonly<{ verdict: string; tone: ConclusionTone }>>
> = {
    // 경고 표기
    CAUTION: { verdict: "경고", tone: "foul" },
    // 두 번째 경고 표기
    SECOND_CAUTION: { verdict: "두 번째 경고", tone: "foul" },
    // 퇴장 표기
    SEND_OFF: { verdict: "퇴장", tone: "foul" },
    // 징계 평가 완료 후 카드 없음 표기
    NONE: { verdict: "카드 없음", tone: "clear" }
};

// VAR 개입 완료 결론 값별 한글 문구와 강조 강도 정의
const VAR_VALUES: Readonly<Record<string, Readonly<{ verdict: string; tone: ConclusionTone }>>> = {
    // 개입 대상 아님 표기
    NO_INTERVENTION: { verdict: "VAR 개입 대상 아님", tone: "clear" },
    // 개입 권고 표기
    INTERVENTION_RECOMMENDED: { verdict: "VAR 개입 권고", tone: "foul" },
    // 원심 변경 표기
    OVERTURNED: { verdict: "원심 변경", tone: "foul" },
    // 원심 유지 표기
    CONFIRMED: { verdict: "원심 유지", tone: "clear" },
    // 판단 보류 표기
    UNDETERMINED: { verdict: "판단 보류", tone: "info" }
};

// 평가하지 않은 질문의 고정 경계 안내 문구 정의
const UNASSESSED_QUESTION_NOTICE =
    "이 질문은 이번 분석에서 평가하지 않았습니다 (반칙 없음이나 카드 없음을 뜻하지 않습니다)";

// 사전의 직접 속성 값 조회
const dictionary = <T,>(table: Readonly<Record<string, T>>, key: string): T | undefined =>
    Object.hasOwn(table, key) ? table[key] : undefined;

// 적용 규정 판본 식별자의 표시 이름 변환
const editionLabel = (versionId: string): string =>
    versionId.startsWith("ifab-") ? `IFAB ${versionId.slice(5)}` : versionId;

// 평가 범위 코드의 한글 제목 반환
const scopeTitle = (scope: string): string => dictionary(INCIDENT_SCOPES, scope) ?? "질문별 규정 평가";

// 완료된 질문 결론 한 건의 표시 문구와 강조 강도 변환
const conclusionSummary = (item: IncidentPublicConclusion): ConclusionSummary => {
    // 경기 재개 결론의 재개 방식과 수혜 팀 표기 변환
    if (item.question === "restart") {
        // 재개 방식과 수혜 팀이 담긴 객체 값 처리
        if (typeof item.value === "object" && item.value !== null) {
            const typeLabel = dictionary(labels, item.value.type) ?? item.value.type;
            const teamLabel =
                dictionary(labels, item.value.beneficiaryTeamId) ?? item.value.beneficiaryTeamId;
            return {
                verdict: typeLabel,
                detail: teamLabel ? `수혜 팀 · ${teamLabel}` : null,
                tone: "info"
            };
        }
        return {
            verdict: dictionary(labels, item.value) ?? item.value,
            detail: null,
            tone: "info"
        };
    }
    // 문자열 결론 값 정규화
    const code = typeof item.value === "string" ? item.value : item.value.type;
    // 반칙 성립 결론 표기 변환
    if (item.question === "offence") {
        const entry = dictionary(OFFENCE_VALUES, code);
        return entry
            ? { verdict: entry.verdict, detail: null, tone: entry.tone }
            : { verdict: code, detail: null, tone: "info" };
    }
    // 징계 완료 결론 표기 변환
    if (item.question === "disciplinary") {
        const entry = dictionary(DISCIPLINARY_VALUES, code);
        return entry
            ? { verdict: entry.verdict, detail: null, tone: entry.tone }
            : { verdict: dictionary(labels, code) ?? code, detail: null, tone: "info" };
    }
    // VAR 개입 완료 결론 표기 변환
    if (item.question === "varIntervention") {
        const entry = dictionary(VAR_VALUES, code);
        return entry
            ? { verdict: entry.verdict, detail: null, tone: entry.tone }
            : { verdict: dictionary(labels, code) ?? code, detail: null, tone: "info" };
    }
    // 위험성 완료 결론 표기 변환
    if (item.question === "risk") {
        return {
            verdict: dictionary(labels, code) ?? code,
            detail: null,
            tone: code === "CARELESS" ? "info" : "foul"
        };
    }
    // 원심 비교 완료 결론 표기 변환
    return {
        verdict: dictionary(labels, code) ?? code,
        detail: null,
        tone: code === "MATCH" ? "clear" : code === "MISMATCH" ? "foul" : "info"
    };
};

// 완료된 질문별 결론과 평가하지 않은 질문을 분리해 표시하는 사건 평가 카드
export function IncidentCard({ incident, scene }: IncidentCardProps) {
    // 중복 없는 미평가 질문 목록 구성
    const unassessedList = [...new Set(incident.notAssessed)];
    // 질문별 규정 평가 카드 화면 반환
    return (
        <section className="rule-panel incident-card" aria-label="질문별 규정 평가">
            {/* 사건 평가 범위 제목과 적용 판본 영역 표시 */}
            <header className="rule-heading">
                <div>
                    <p>질문별 규정 평가</p>
                    <h2>{scopeTitle(incident.scope)}</h2>
                </div>
                <div className="rule-heading-meta">
                    {scene ? <span className="rule-scene">{scene}</span> : null}
                    <span>
                        {incident.ruleVersionId
                            ? editionLabel(incident.ruleVersionId)
                            : "규정 판본 미확인"}
                    </span>
                </div>
            </header>
            {/* 완료 질문 카드 목록과 미평가 질문 구역의 본문 표시 */}
            <div className="incident-body">
                {/* 완료된 질문별 결론 구역 표시 */}
                <section className="incident-completed" aria-label="완료된 질문별 평가">
                    <div className="incident-section-head">
                        <h3>완료된 질문</h3>
                        <span className="incident-count">{incident.conclusions.length}개</span>
                    </div>
                    {incident.conclusions.length > 0 ? (
                        // 질문마다 분리된 결론 카드 목록 표시
                        <div className="incident-question-list">
                            {incident.conclusions.map((item) => {
                                // 질문 이름과 완료 결론 표시 문구 계산
                                const questionName = INCIDENT_QUESTIONS[item.question];
                                const summary = conclusionSummary(item);
                                // 질문별 독립 결론 카드 반환
                                return (
                                    <article
                                        key={item.question}
                                        className="incident-question-card"
                                        aria-label={questionName}
                                    >
                                        <div className="incident-question-head">
                                            <h4>{questionName}</h4>
                                            <span className="incident-status-badge">평가 완료</span>
                                        </div>
                                        <p className={`incident-verdict tone-${summary.tone}`}>
                                            {summary.verdict}
                                        </p>
                                        {summary.detail ? (
                                            <p className="incident-detail">{summary.detail}</p>
                                        ) : null}
                                        {/* 질문별 근거 규정 인용 목록 표시 */}
                                        <Citations citations={item.citations} />
                                    </article>
                                );
                            })}
                        </div>
                    ) : (
                        <p className="rule-empty">
                            완료된 질문 평가가 없습니다 (반칙 없음이나 카드 없음을 뜻하지 않습니다)
                        </p>
                    )}
                </section>
                {unassessedList.length > 0 ? (
                    // 평가하지 않은 질문을 완료 결론과 분리해 명시하는 구역 표시
                    <section className="incident-unassessed" aria-label="평가하지 않은 질문">
                        <div className="incident-section-head">
                            <h3>평가하지 않은 질문</h3>
                            <span className="unassessed-count">{unassessedList.length}개</span>
                        </div>
                        <ul className="unassessed incident-unassessed-list">
                            {unassessedList.map((item) => (
                                <li key={item}>
                                    <div className="incident-unassessed-head">
                                        <strong>{INCIDENT_QUESTIONS[item]}</strong>
                                        <span className="incident-unassessed-badge">미평가</span>
                                    </div>
                                    <p>{UNASSESSED_QUESTION_NOTICE}</p>
                                </li>
                            ))}
                        </ul>
                    </section>
                ) : null}
            </div>
        </section>
    );
}
