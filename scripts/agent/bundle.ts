// 해시 계산 도구 가져오기
import { createHash } from "node:crypto";
// 알려진 규정 판본 목록 가져오기
import { KNOWN_RULE_VERSION_IDS } from "@replay/rule-data";
// 판례 입력 형식 검사와 사건 키 목록과 가정과 보정과 진단 묶음과 사건 기록 자료형 가져오기
import {
    agentCaseData,
    INCIDENT_CONTEXT_KEYS,
    INCIDENT_OBSERVATION_KEYS,
    type AgentAssumption,
    type AgentCalibration,
    type AgentReviewV1,
    type IncidentRecordV1
} from "@replay/shared-types";
// 검증 방법 목록 자료형 가져오기
import type { AgentMethods } from "../../apps/web/src/application/use-cases/agent/evaluation";
// 판례 경기 정보 변환 함수 가져오기
import { agentMatch } from "../../apps/web/src/application/use-cases/agent/record";
// 진단 초안과 판본별 진단 묶음 생성 함수 가져오기
import { agentDraft, agentReview } from "../../apps/web/src/application/use-cases/agent/review";
// 비공개 관측 보관 자료형 가져오기
import type { IncidentArchive } from "../../apps/web/src/application/use-cases/incidents/archive";

// 판례 맥락과 팀 소속 검증 방법의 식별자와 판 번호 정의
const ARCHIVE = { id: "archive-case", version: "1" } as const;

// 방법 식별자와 판 번호의 진단 전용 보고서 해시 계산
const marker = (id: string, version: string) =>
    createHash("sha256").update(`diagnostic-only:${id}:${version}`).digest("hex");

// 보정 방법의 관측 사실 검증 방법과 판례 맥락과 팀 소속 검증 방법 목록 생성
export function agentMethods(calibration: AgentCalibration): AgentMethods {
    // 보정 방법 식별자와 판 번호 참조
    const { id, version } = calibration.method;
    // 관측 여섯 키 방법과 맥락 아홉 키와 팀 소속 방법의 목록 반환
    return [
        {
            id,
            version,
            validationReportSha256: marker(id, version),
            factKeys: INCIDENT_OBSERVATION_KEYS.HOLDING_MOTION.map((k) => `observations.${k}`)
        },
        {
            ...ARCHIVE,
            validationReportSha256: marker(ARCHIVE.id, ARCHIVE.version),
            factKeys: [...INCIDENT_CONTEXT_KEYS.map((k) => `context.${k}`), "teamAssignment"]
        }
    ];
}

// 보정 상태별 판본 가정과 방법 미승인 가정과 문턱 미보정 가정 목록 생성
export function agentAssumptions(calibration: AgentCalibration): AgentAssumption[] {
    // 판본 가정과 방법 미승인 가정 목록 생성
    const list: AgentAssumption[] = ["RULE_EDITION_ASSUMED", "METHOD_NOT_APPROVED"];
    // 미보정 상태의 문턱 미보정 가정 기록
    if (calibration.status === "UNCALIBRATED") list.push("THRESHOLD_UNCALIBRATED");
    // 가정 목록 반환
    return list;
}

// 관측 보관과 판례와 입력 해시와 보정과 경로 해시 함수의 판본별 진단 묶음 목록 생성
export async function agentBundles(args: Readonly<{
    archive: IncidentArchive;
    input: unknown;
    inputSha256: string;
    calibration: AgentCalibration;
    hash: (path: string) => Promise<string | null>;
}>): Promise<AgentReviewV1[]> {
    // 관측 보관과 판례와 입력 해시와 보정과 경로 해시 함수 참조
    const { archive, input, inputSha256, calibration, hash } = args;
    // 판례 입력 형식 오류 거절
    if (!agentCaseData(input)) throw new Error("AGENT_CASE_INVALID");
    // 검증 방법 목록 생성
    const methods = agentMethods(calibration);
    // 가정 목록 생성
    const assumptions = agentAssumptions(calibration);
    // 판본 없는 미검증 경기 정보 생성
    const base = agentMatch(input);
    // 근거 경로별 해시 결과 보관 생성
    const digests = new Map<string, string | null>();
    // 판본별 진단 묶음 목록 생성
    const bundles: AgentReviewV1[] = [];
    // 알려진 판본 순서의 진단 묶음 기록
    for (const id of KNOWN_RULE_VERSION_IDS) {
        // 판본과 검증 상태의 경기 정보 생성
        const match: IncidentRecordV1["match"] = {
            ...base,
            ifabVersionId: id,
            verification: "VERIFIED"
        };
        // 판본 경기 정보의 진단 초안 생성
        const draft = agentDraft({ archive, input, match, calibration });
        // 근거 식별자별 내용 해시 대응 생성
        const evidenceHashes = new Map<string, string>();
        // 근거 식별자와 경로별 해시 기록
        for (const [evidence, path] of draft.media) {
            // 처음 보는 경로의 해시 계산 기록
            if (!digests.has(path)) digests.set(path, await hash(path));
            // 경로 해시 참조
            const digest = digests.get(path) ?? null;
            // 해시 있는 근거의 내용 해시 기록
            if (digest !== null) evidenceHashes.set(evidence, digest);
        }
        // 근거 해시와 방법과 가정과 입력 해시와 보정의 진단 묶음 기록
        bundles.push(
            agentReview(draft, { evidenceHashes, methods, assumptions, inputSha256, calibration })
        );
    }
    // 판본 순서의 진단 묶음 목록 반환
    return bundles;
}
