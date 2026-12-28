// 판례 입력 형식 검사와 판례와 보정과 가정과 사건 기록과 진단 묶음과 시점 요약 자료형 가져오기
import {
    agentCaseData,
    carriedRow,
    type AgentAssumption,
    type AgentCalibration,
    type AgentCaseInput,
    type AgentReviewV1,
    type AgentReviewView,
    type IncidentRecordV1
} from "@replay/shared-types";
// 사건 내용 해시 함수 가져오기
import { incidentDigest } from "@replay/rule-engine";
// 비공개 관측 보관 자료형 가져오기
import type { IncidentArchive } from "../incidents/archive";
// 보정 내용 해시 함수 가져오기
import { calibrationSha256 } from "./calibration";
// 기술 실행 함수와 결합 결과와 실행 결과 자료형 가져오기
import { agentSession, type AgentBound, type AgentRun } from "./controller";
// 진단 평가 함수와 검증 방법 목록 자료형 가져오기
import { agentEvaluation, type AgentMethods } from "./evaluation";
// 진단 설명 생성 함수 가져오기
import { agentExplanation } from "./explain";
// 사건 기록 변환 함수 가져오기
import { agentRecord } from "./record";
// 시점 결합 함수와 결합 시점 자료형 가져오기
import { agentView, type AgentView } from "./view";

// 시점 결합과 기술 실행과 사건 기록 변환까지의 진단 초안 자료 구조 정의
export type AgentDraft = Readonly<{
    // 형식 검사를 통과한 판례 입력
    input: AgentCaseInput;
    // 사건 기록 경기 정보
    match: IncidentRecordV1["match"];
    // 결합 시점 또는 결합 실패의 빈 값
    view: AgentView | null;
    // 기술 실행 결과
    run: AgentRun;
    // 사건 기록 또는 결합 실패의 빈 값
    record: IncidentRecordV1 | null;
    // 시점 결합 사유 목록
    reasons: readonly string[];
    // 기록 근거 식별자별 영상 파일 경로 참조
    media: ReadonlyMap<string, string>;
}>;

// 결합 시점의 표본 목록을 표본 수로 줄인 요약 생성
function outline(view: AgentView): AgentReviewView {
    // 표본 수와 나머지 필드의 요약 반환
    return {
        candidateId: view.candidateId,
        continuityId: view.continuityId,
        segmentId: view.segmentId,
        actorSide: view.actorSide,
        samples: view.samples.length,
        startMs: view.startMs,
        endMs: view.endMs
    };
}

// 관측 보관과 판례와 경기 정보와 보정의 진단 초안 생성
export function agentDraft(args: Readonly<{
    archive: IncidentArchive;
    input: unknown;
    match: IncidentRecordV1["match"];
    calibration: AgentCalibration;
}>): AgentDraft {
    // 관측 보관과 판례와 경기 정보와 보정 참조
    const { archive, input, match, calibration } = args;
    // 판례 입력 형식 오류 거절
    if (!agentCaseData(input)) throw new Error("AGENT_CASE_INVALID");
    // 관측 보관과 판례의 원본 또는 산출물 해시 불일치 확인
    if (
        archive.sourceSha256 !== input.sourceSha256 ||
        archive.artifactSha256 !== input.artifactSha256
    ) {
        // 관측 산출물 불일치 거절
        throw new Error("OBSERVATION_ARTIFACT_MISMATCH");
    }
    // 넘어지는 동안 이어 붙인 행을 뺀 직접 관측 선택
    const direct = archive.observations.filter((row) => !carriedRow(row));
    // 일부만 기록한 보관의 결합 실패와 그 밖 보관의 판례 시점 결합 결과 생성
    const bound: AgentBound = archive.truncated
        ? { view: null, reasons: ["BOUND_VIEW_INCOMPLETE"] }
        : agentView(direct, input);
    // 결합 결과의 기술 실행 결과 생성
    const run = agentSession(bound, calibration);
    // 결합 실패의 사건 기록과 근거 경로 없는 초안 반환
    if (bound.view === null) {
        // 사건 기록 없음과 빈 근거 경로 대응의 초안 반환
        return {
            input,
            match,
            view: null,
            run,
            record: null,
            reasons: bound.reasons,
            media: new Map<string, string>()
        };
    }
    // 결합 시점과 실행 결과의 사건 기록과 근거 경로 대응 생성
    const { record, media } = agentRecord({
        input,
        view: bound.view,
        run,
        match,
        method: calibration.method
    });
    // 결합 시점과 사건 기록과 근거 경로 대응의 초안 반환
    return { input, match, view: bound.view, run, record, reasons: bound.reasons, media };
}

// 진단 초안과 근거 해시와 검증 방법과 가정과 입력 해시와 보정의 판본별 진단 묶음 생성
export function agentReview(
    draft: AgentDraft,
    args: Readonly<{
        evidenceHashes: ReadonlyMap<string, string>;
        methods: AgentMethods;
        assumptions: readonly AgentAssumption[];
        inputSha256: string;
        calibration: AgentCalibration;
    }>
): AgentReviewV1 {
    // 근거 해시와 검증 방법과 가정과 입력 해시와 보정 참조
    const { evidenceHashes, methods, assumptions, inputSha256, calibration } = args;
    // 초안 사건 기록 참조
    const { record } = draft;
    // 사건 기록 있음의 진단 평가와 그 밖 빈 값 생성
    const evaluation =
        record === null ? null : agentEvaluation(record, evidenceHashes, methods);
    // 진단 평가 있음의 승인 사실 식별자 정렬 목록과 그 밖 빈 값 생성
    const admission =
        evaluation === null ? null : { factIds: [...evaluation.admission.factIds].sort() };
    // 보정과 판례와 판본과 기록과 평가와 실행 이력과 설명 순서의 진단 묶음 반환
    return {
        schemaVersion: "agent-review-v1",
        lane: "DIAGNOSTIC",
        agent: calibration.method,
        calibration: {
            sha256: calibrationSha256(calibration),
            version: calibration.method.version,
            status: calibration.status
        },
        assumptions: [...assumptions],
        caseId: draft.input.caseId,
        inputSha256,
        artifactSha256: draft.input.artifactSha256,
        ruleVersionId: draft.match.ifabVersionId,
        view: draft.view === null ? null : outline(draft.view),
        record,
        recordSha256: record === null ? null : incidentDigest(record),
        admission,
        evaluation:
            evaluation === null
                ? null
                : { evaluations: evaluation.evaluations, reasons: evaluation.reasons },
        trace: draft.run.trace,
        explanation: agentExplanation({
            run: draft.run,
            record,
            evaluation,
            reasons: draft.reasons
        }),
        reasons: draft.reasons
    };
}
