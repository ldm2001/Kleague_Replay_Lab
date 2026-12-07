// 사건 기록 자료형 가져오기
import type { IncidentRecordV1 } from "@replay/shared-types";
// 사실 승인과 질문별 잡기 평가 생성 함수 가져오기
import { incidentEvaluation } from "../incidents/admission";

// 서버 고정 사실별 검증 방법 목록의 자료 구조 정의
export type AgentMethods = NonNullable<Parameters<typeof incidentEvaluation>[2]>;

// 공개 투영을 뺀 진단 평가 결과의 자료 구조 정의
export type AgentEvaluation = Readonly<{
    // 사실 승인 결과
    admission: ReturnType<typeof incidentEvaluation>["admission"];
    // 행위별 질문별 잡기 평가 목록
    evaluations: ReturnType<typeof incidentEvaluation>["evaluations"];
    // 규정 문맥 보류 사유 목록
    reasons: readonly string[];
}>;

// 사실 승인과 질문별 잡기 평가와 보류 사유의 진단 평가 생성
export function agentEvaluation(
    record: IncidentRecordV1,
    evidenceHashes: ReadonlyMap<string, string>,
    methods: AgentMethods
): AgentEvaluation {
    // 사건 평가의 사실 승인과 평가 목록과 보류 사유 참조
    const { admission, evaluations, reasons } = incidentEvaluation(
        record,
        evidenceHashes,
        methods
    );
    // 공개 투영을 뺀 세 필드 반환
    return { admission, evaluations, reasons };
}
