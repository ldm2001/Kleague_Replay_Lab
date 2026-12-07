// 규정 에이전트 진단 명령 두 종의 사용법 거절과 판본별 진단 묶음 생성 시험
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { KNOWN_RULE_VERSION_IDS } from "@replay/rule-data";
import {
    INCIDENT_CONTEXT_KEYS,
    INCIDENT_OBSERVATION_KEYS,
    type AgentCalibration,
    type AgentCaseInput,
    type AgentReviewV1,
    type InteractionObservationV1
} from "@replay/shared-types";
import { agentPredictions } from "../../src/application/use-cases/agent/predictions";
import type { IncidentArchive } from "../../src/application/use-cases/incidents/archive";
import {
    agentAssumptions,
    agentBundles,
    agentMethods
} from "../../../../scripts/agent/bundle";
import { agentCase, agentClip, agentHolding, agentPreset } from "../fixtures/agent";

// 저장소 루트 경로 정의
const REPO = resolve(".");

// 진단 묶음 명령 사용법 정의
const REVIEW = "Usage: agent:review -- SOURCE_VIDEO ARTIFACT_GZIP CASE_INPUT_JSON";

// 예측 변환 명령 사용법 정의
const PREDICTIONS =
    "Usage: agent:predictions -- CASE_INPUT_JSON REVIEW_JSON [CASE_INPUT_JSON REVIEW_JSON ...]";

// 명령 실행 시험 제한 시간 정의
const SLOW = 60_000;

// 예측과 정답의 결합 필드 일곱 종 정의
const JOIN = ["sourceSha256", "eventId", "actorId", "targetId", "startMs", "endMs", "factKey"];

// 잡기 관측 사실 여섯 종의 예측 사실 키 목록 정의
const FACTS = INCIDENT_OBSERVATION_KEYS.HOLDING_MOTION.map((k) => `observations.${k}`);

// 판례 맥락 아홉 종과 팀 소속의 사실 키 목록 정의
const CONTEXT = [...INCIDENT_CONTEXT_KEYS.map((k) => `context.${k}`), "teamAssignment"];

// 문자열 내용 해시 계산
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

// 저장소 루트 기준 지정 스크립트와 인자의 실행 결과 생성
function run(script: string, args: readonly string[] = []) {
    // 시험 설정 별칭을 쓰는 vite-node 실행 결과 반환
    return spawnSync(
        process.execPath,
        ["node_modules/vite-node/vite-node.mjs", "--config", "vitest.config.ts", script, ...args],
        { cwd: REPO, encoding: "utf8" }
    );
}

// 첫 표본에 판례 구간 클립을 더한 뚜렷한 장면 표본 목록 생성
function clip(): InteractionObservationV1[] {
    // 장면 표본 목록 생성
    const [head, ...rest] = agentHolding();
    // 첫 표본 없음 거절
    if (head === undefined) throw new Error("SAMPLE_MISSING");
    // 첫 표본에 판례 구간 클립을 더한 목록 반환
    return [agentClip(head, 1000, 2000), ...rest];
}

// 판례와 같은 원본과 산출물 해시의 비공개 관측 보관 생성
function archive(input: AgentCaseInput): IncidentArchive {
    // 뚜렷한 장면 표본 전체 기록의 보관 반환
    return {
        schemaVersion: "private-incidents-v1",
        sourceSha256: input.sourceSha256,
        artifactSha256: input.artifactSha256,
        observations: clip(),
        truncated: false
    };
}

// 지정 경로 해시 함수와 기본 판례의 판본별 진단 묶음 생성
function bundles(hash: (path: string) => Promise<string | null>): Promise<AgentReviewV1[]> {
    // 기본 판례 생성
    const input = agentCase();
    // 시험 보정의 판본별 진단 묶음 반환
    return agentBundles({
        archive: archive(input),
        input,
        inputSha256: sha(JSON.stringify(input)),
        calibration: agentPreset,
        hash
    });
}

describe("agent harness commands", () => {
    it("prints the review usage without arguments", () => {
        // 인자 없는 진단 묶음 명령 실행
        const result = run("scripts/agent/review.ts");
        // 실패 종료 확인
        expect(result.status ?? 0).toBeGreaterThan(0);
        // 사용법 출력 확인
        expect(result.stderr).toContain(REVIEW);
    }, SLOW);

    it("prints the predictions usage without arguments", () => {
        // 인자 없는 예측 변환 명령 실행
        const result = run("scripts/agent/predictions.ts");
        // 실패 종료 확인
        expect(result.status ?? 0).toBeGreaterThan(0);
        // 사용법 출력 확인
        expect(result.stderr).toContain(PREDICTIONS);
    }, SLOW);

    it("prints the predictions usage for an odd argument count", () => {
        // 짝 없는 판례 경로 하나의 예측 변환 명령 실행
        const result = run("scripts/agent/predictions.ts", ["case.json"]);
        // 실패 종료 확인
        expect(result.status ?? 0).toBeGreaterThan(0);
        // 사용법 출력 확인
        expect(result.stderr).toContain(PREDICTIONS);
    }, SLOW);
});

describe("agent bundles", () => {
    it("builds one diagnostic bundle per known rule edition in order", async () => {
        // 해시 함수 호출 경로 목록 정의
        const calls: string[] = [];
        // 호출 경로 기록과 경로 문자열 해시의 판본별 묶음 생성
        const list = await bundles(async (path) => {
            // 호출 경로 기록
            calls.push(path);
            // 경로 문자열 해시 반환
            return sha(path);
        });
        // 판본 목록 순서의 묶음 판본 확인
        expect(list.map((b) => b.ruleVersionId)).toEqual([...KNOWN_RULE_VERSION_IDS]);
        // 묶음별 사건 기록 경기 정보 판본 확인
        expect(list.map((b) => b.record?.match.ifabVersionId)).toEqual([
            ...KNOWN_RULE_VERSION_IDS
        ]);
        // 묶음별 검증 경기 정보 확인
        expect(list.map((b) => b.record?.match.verification)).toEqual(
            list.map(() => "VERIFIED")
        );
        // 묶음별 판본 가정과 방법 미승인 가정 확인
        expect(list.map((b) => b.assumptions)).toEqual(
            list.map(() => expect.arrayContaining(["RULE_EDITION_ASSUMED", "METHOD_NOT_APPROVED"]))
        );
        // 묶음별 진단 경로 확인
        expect(list.map((b) => b.lane)).toEqual(list.map(() => "DIAGNOSTIC"));
        // 공개 결과 필드 없음 확인
        expect(JSON.stringify(list)).not.toContain("publicResults");
        // 판본 수와 무관한 경로별 해시 한 번 호출 확인
        expect(calls).toEqual(["clip/1000-2000"]);
        // 묶음별 승인 사실 있음 확인
        expect(list.every((b) => (b.admission?.factIds.length ?? 0) > 0)).toBe(true);
    });

    it("rejects an invalid case before hashing any path", async () => {
        // 해시 함수 호출 경로 목록 정의
        const calls: string[] = [];
        // 시작과 종료 시각이 같은 판례 묶음 생성 시도
        const attempt = agentBundles({
            archive: archive(agentCase()),
            input: agentCase({ endMs: 1000 }),
            inputSha256: "e".repeat(64),
            calibration: agentPreset,
            hash: async (path) => {
                // 호출 경로 기록
                calls.push(path);
                // 경로 문자열 해시 반환
                return sha(path);
            }
        });
        // 판례 형식 오류 거절 확인
        await expect(attempt).rejects.toThrow(new Error("AGENT_CASE_INVALID"));
        // 해시 함수 호출 없음 확인
        expect(calls).toEqual([]);
    });

    it("fixes distinct diagnostic report hashes for the two methods", () => {
        // 시험 보정의 검증 방법 목록 생성
        const methods = agentMethods(agentPreset);
        // 방법 식별자와 판 번호 확인
        expect(methods.map((m) => [m.id, m.version])).toEqual([
            ["brain-agent", agentPreset.method.version],
            ["archive-case", "1"]
        ]);
        // 방법별 사실 키 확인
        expect(methods.map((m) => m.factKeys)).toEqual([FACTS, CONTEXT]);
        // 보고서 해시 형식 확인
        expect(methods.map((m) => m.validationReportSha256)).toEqual(
            methods.map(() => expect.stringMatching(/^[a-f0-9]{64}$/))
        );
        // 두 방법 보고서 해시 차이 확인
        expect(new Set(methods.map((m) => m.validationReportSha256)).size).toBe(2);
    });

    it("adds the threshold assumption only to an uncalibrated calibration", () => {
        // 개발 보정 상태의 보정 생성
        const calibrated: AgentCalibration = {
            ...agentPreset,
            status: "CALIBRATED_DEVELOPMENT",
            reportSha256: "a".repeat(64)
        };
        // 미보정 상태의 세 가정 확인
        expect(agentAssumptions(agentPreset)).toEqual([
            "RULE_EDITION_ASSUMED",
            "METHOD_NOT_APPROVED",
            "THRESHOLD_UNCALIBRATED"
        ]);
        // 개발 보정 상태의 두 가정 확인
        expect(agentAssumptions(calibrated)).toEqual([
            "RULE_EDITION_ASSUMED",
            "METHOD_NOT_APPROVED"
        ]);
    });

    it("converts the edition bundles into holding predictions", async () => {
        // 기본 판례 생성
        const input = agentCase();
        // 경로 문자열 해시의 판본별 묶음 직렬화 왕복 자료 생성
        const reviews: unknown = JSON.parse(
            JSON.stringify(await bundles(async (path) => sha(path)))
        );
        // 판본별 묶음의 예측 자료 생성
        const result = agentPredictions([
            { input, inputSha256: sha(JSON.stringify(input)), reviews }
        ]);
        // 최상위 필드 세 종 확인
        expect(Object.keys(result).sort()).toEqual(["predictions", "producer", "schemaVersion"]);
        // 자료 버전 확인
        expect(result.schemaVersion).toBe("holding-predictions-v1");
        // 생산자 필드 두 종 확인
        expect(Object.keys(result.producer).sort()).toEqual(["id", "version"]);
        // 예측별 결합 필드 일곱 종과 예측 상태 필드 확인
        expect(result.predictions.map((p) => Object.keys(p).sort())).toEqual(
            FACTS.map(() => [...JOIN, "predicted"].sort())
        );
        // 사실 키 집합의 관측 여섯 키 일치 확인
        expect(new Set(result.predictions.map((p) => p.factKey))).toEqual(new Set(FACTS));
    });

    it("admits no fact when every evidence path fails to hash", async () => {
        // 모든 경로의 해시 실패 판본별 묶음 생성
        const list = await bundles(async () => null);
        // 묶음별 빈 승인 사실 목록 확인
        expect(list.map((b) => b.admission?.factIds)).toEqual(list.map(() => []));
    });
});
