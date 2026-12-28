import { describe, expect, it, vi } from "vitest";
// 자동 평가 예외 경계 검증 기능 가져옴
import * as automatic from "../../src/application/use-cases/evaluation/automatic";
// 관측 채택 예외 경계 검증 기능 가져옴
import * as rules from "@replay/rule-engine";
// 실제 작업 결과 응답 경계 가져옴
import { result as response } from "../../src/apis/job";
// 작업자 통신 계약 가져옴
import { WORKER_PROTOCOL } from "@replay/shared-types";
import {
    jobLease,
    progress,
    result,
    ObjectLimitError,
    type Clock,
    type JobClaimCommand,
    type JobLease,
    type JobProgress,
    type JobProgressCommand,
    type JobProgressStore,
    type JobStore,
    type JobResult,
    type JobResultCommand,
    type JobResultPreflight,
    type JobResultPreflightCommand,
    type JobResultStore
} from "@replay/application";
import {
    PERCEPTION_ANALYSIS_ID,
    PERCEPTION_ARTIFACT_SHA256,
    PERCEPTION_EVIDENCE_SHA256,
    PERCEPTION_JOB_ID,
    PERCEPTION_SOURCE_SHA256,
    avPerceptionPayload,
    perceptionPayload
} from "../fixtures/perception";
// 점수판 관측 시험 자료 가져옴
import { scoreboard, unseenboard } from "../fixtures/scoreboard";

// 현재시각 시험용 날짜 준비
const NOW = new Date("2026-08-29T00:00:00.000Z");
// 시계 시험 입력으로 현재시각 자료 생성
const clock: Clock = { now: () => NOW };

// 작업 선점 저장소 모형
class JobFake implements JobStore {
    readonly commands: JobClaimCommand[] = [];
    result: JobLease | null = {
        jobId: "11111111-1111-4111-8111-111111111111",
        jobType: "ANALYZE_VIDEO",
        payloadVersion: 1,
    jobRevision: 1,
    attempt: 1,
    stage: "SEGMENTING",
    progressPercent: 0,
        leaseUntil: "2026-08-29T00:00:30.000Z",
        analysisId: "22222222-2222-4222-8222-222222222222",
        videoAssetId: "33333333-3333-4333-8333-333333333333",
        objectKey: "uploads/video.mp4",
    };

    // 검증용 선점 구성
    async lease(command: JobClaimCommand): Promise<JobLease | null> {
        // 입력 조건 명령목록 추가 결과 처리 수행
        this.commands.push(command);
        // 입력 조건 결과 반환
        return this.result;
    }
}

describe("jobLease", () => {
    it("supported job bounded lease", async () => {
        // 지원 작업 선점 실행
        const repository = new JobFake();
        // 해시 계산기에 넘긴 원문 토큰 기록 목록 준비
        const hashed: string[] = [];
        // 작업선점 결과를 결과에 저장
        const result = await jobLease({
            clock,
            hasher: {
                // 입력 토큰을 기록하고 고정 해시 반환
                sha256: async (value) => {
                    // 해시 입력 토큰 기록
                    hashed.push(value);
                    // 고정 해시 바이트 반환
                    return Uint8Array.from([4, 5, 6]);
                }
            },
            repository,
            secret: { token: () => "lease-token" },
            leaseMs: 30_000,
            source: { sourceUrl: async () => "http://minio.test/source" }
        })({
            workerId: "video-worker-1",
            jobType: "ANALYZE_VIDEO"
        });

        // 결과의 기존 항목 및 원문 토큰과 출처주소 원본 자료 기준 구조 일치 확인
        expect(result).toEqual({
            ...repository.result,
            leaseToken: "lease-token",
            sourceUrl: "http://minio.test/source"
        });
        // 결과 제출 검사와 같은 해시 계산기에 발급 토큰을 넘겼는지 확인
        expect(hashed).toEqual(["lease-token"]);
        // 저장소에는 원문 토큰 없이 해시만 전달했는지 확인
        expect(repository.commands).toEqual([
            {
                workerId: "video-worker-1",
                jobType: "ANALYZE_VIDEO",
                now: "2026-08-29T00:00:00.000Z",
                leaseUntil: "2026-08-29T00:00:30.000Z",
                leaseTokenHash: Uint8Array.from([4, 5, 6])
            }
        ]);
    });

    it("empty queue null lease", async () => {
        // 선점할 작업이 없는 저장소 모형 준비
        const repository = new JobFake();
        // 선점 결과 없음 설정
        repository.result = null;
        // 원본 주소 발급 호출 기록 목록 준비
        const reads: string[] = [];
        // 작업 선점 결과 조회
        const result = await jobLease({
            clock,
            hasher: { sha256: async () => Uint8Array.from([4, 5, 6]) },
            repository,
            secret: { token: () => "lease-token" },
            leaseMs: 30_000,
            source: {
                // 원본 주소 발급 요청 기록
                sourceUrl: async (key) => {
                    // 발급 요청 객체 경로 기록
                    reads.push(key);
                    // 시험용 원본 주소 반환
                    return "http://minio.test/source";
                }
            }
        })({ workerId: "video-worker-1", jobType: "ANALYZE_VIDEO" });

        // 선점 결과 없음 확인
        expect(result).toBeNull();
        // 원본 주소를 발급하지 않았는지 확인
        expect(reads).toEqual([]);
    });

    it("invalid worker job type rejection", async () => {
        // 잘못된 작업 선점 실행
        const repository = new JobFake();
        // 작업 시험용 작업선점 결과 준비
        const operation = jobLease({
            clock,
            hasher: { sha256: async () => Uint8Array.from([4, 5, 6]) },
            repository,
            secret: { token: () => "lease-token" },
            leaseMs: 30_000,
            source: { sourceUrl: async () => "http://minio.test/source" }
        });

        // 입력 오류 내용을 포함한 기대 결과 일치 확인
        await expect(operation({ workerId: "", jobType: "ANALYZE_VIDEO" })).resolves.toEqual({
            kind: "INVALID_INPUT",
            reason: "WORKER_ID"
        });
        // 입력 오류 내용을 포함한 기대 결과 일치 확인
        await expect(
            operation({ workerId: "worker-1", jobType: "UNKNOWN" as never })
        ).resolves.toEqual({
            kind: "INVALID_INPUT",
            reason: "JOB_TYPE"
        });
        // 저장소 명령목록의 항목 수 0 확인
        expect(repository.commands).toHaveLength(0);
    });

    it("ENRICH_PERCEPTION lease enrichmentContext", async () => {
        const repository = new JobFake();
        const enrichmentContext = {
            phase1JobId: "44444444-4444-4444-8444-444444444444",
            shots: [],
            candidates: [],
            evidence: []
        };
        repository.result = {
            ...repository.result!,
            jobType: "ENRICH_PERCEPTION",
            stage: "EXTRACTING_FACTS",
            enrichmentContext
        };
        const lease = await jobLease({
            clock,
            hasher: { sha256: async () => Uint8Array.from([4, 5, 6]) },
            repository,
            secret: { token: () => "lease-token" },
            leaseMs: 30_000,
            source: { sourceUrl: async () => "http://minio.test/source" }
        })({ workerId: "enrich-worker-1", jobType: "ENRICH_PERCEPTION" });
        expect(lease).toMatchObject({
            jobType: "ENRICH_PERCEPTION",
            stage: "EXTRACTING_FACTS",
            enrichmentContext,
            sourceUrl: "http://minio.test/source"
        });
    });
});

class ProgressFake implements JobProgressStore {
    readonly commands: JobProgressCommand[] = [];
    result: JobProgress = {
        kind: "UPDATED",
        stage: "DETECTING",
        progressPercent: 40,
        heartbeatAt: "2026-08-29T00:00:00.000Z",
        leaseUntil: "2026-08-29T00:00:30.000Z",
    };

    // 검증용 진행 구성
    async progress(command: JobProgressCommand): Promise<JobProgress> {
        // 입력 조건 명령목록 추가 결과 처리 수행
        this.commands.push(command);
        // 입력 조건 결과 반환
        return this.result;
    }
}

describe("progress", () => {
    it("hashed token bounded progress", async () => {
        // 진행 상태 저장 실행
        const repository = new ProgressFake();
        // 해시계산기 시험 입력으로 해시 자료 생성
        const hasher = { sha256: async () => Uint8Array.from([1, 2, 3]) };
        // 진행률 결과를 결과에 저장
        const result = await progress({ clock, hasher, repository, leaseMs: 30_000 })({
            jobId: "11111111-1111-4111-8111-111111111111",
            workerId: "video-worker-1",
            jobRevision: 2,
            leaseToken: "lease-token",
            stage: "DETECTING",
            progressPercent: 40,
            message: "candidate scan",
        });

        // 결과의 저장소 결과 기준 구조 일치 확인
        expect(result).toEqual(repository.result);
        // 저장소 명령목록의 1개 항목 목록 기준 구조 일치 확인
        expect(repository.commands).toEqual([{
            jobId: "11111111-1111-4111-8111-111111111111",
            workerId: "video-worker-1",
            jobRevision: 2,
            leaseTokenHash: Uint8Array.from([1, 2, 3]),
            stage: "DETECTING",
            progressPercent: 40,
            now: "2026-08-29T00:00:00.000Z",
            leaseUntil: "2026-08-29T00:00:30.000Z",
            message: "candidate scan",
        }]);
    });

    it("invalid lease progress rejection", async () => {
        // 잘못된 진행 상태 실행
        const repository = new ProgressFake();
        // 작업 시험용 진행률 결과 준비
        const operation = progress({
            clock,
            hasher: { sha256: async () => Uint8Array.from([1]) },
            repository,
            leaseMs: 30_000,
        });

        // 입력 오류 내용을 포함한 기대 결과 일치 확인
        await expect(operation({
            jobId: "bad",
            workerId: "worker-1",
            jobRevision: 1,
            leaseToken: "token",
            stage: "DETECTING",
            progressPercent: 40,
        })).resolves.toEqual({ kind: "INVALID_INPUT", reason: "JOB_ID" });
        // 입력 오류 내용을 포함한 기대 결과 일치 확인
        await expect(operation({
            jobId: "11111111-1111-4111-8111-111111111111",
            workerId: "worker-1",
            jobRevision: 1,
            leaseToken: "token",
            stage: "DETECTING",
            progressPercent: 101,
        })).resolves.toEqual({ kind: "INVALID_INPUT", reason: "PROGRESS" });
        // 저장소 명령목록의 항목 수 0 확인
        expect(repository.commands).toHaveLength(0);
    });
});

class ResultFake implements JobResultStore {
    readonly commands: JobResultCommand[] = [];
    response: JobResult = { kind: "ACCEPTED" };

    // 검증용 결과 구성
    async result(command: JobResultCommand): Promise<JobResult> {
        // 입력 조건 명령목록 추가 결과 처리 수행
        this.commands.push(command);
        // 입력 조건 응답 반환
        return this.response;
    }
}

class PerceptionFake extends ResultFake {
    readonly preflightCommands: JobResultPreflightCommand[] = [];
    preflightResponse: JobResultPreflight = {
        kind: "AUTHORIZED",
        analysisId: PERCEPTION_ANALYSIS_ID,
        sourceSha256: Uint8Array.from(Buffer.from(PERCEPTION_SOURCE_SHA256, "hex")),
        analysisSourceSha256: Uint8Array.from(Buffer.from(PERCEPTION_SOURCE_SHA256, "hex")),
        expiresAt: "2026-09-04T00:00:00.000Z",
        // 경기와 연결된 규정 판본의 검증 맥락 구성
        ruleEdition: { id: "44444444-4444-4444-8444-444444444444", verificationStatus: "VERIFIED",
            matchId: "33333333-3333-4333-8333-333333333333", ifabEdition: "2026-27" },
    };

    // 검증용 제출 전 검사 구성
    async preflight(command: JobResultPreflightCommand): Promise<JobResultPreflight> {
        // 입력 조건 사전점검 명령목록 추가 결과 처리 수행
        this.preflightCommands.push(command);
        // 입력 조건 사전점검 응답객체 반환
        return this.preflightResponse;
    }
}

class ResultStorage {
    readonly calls: Array<{ objectKey: string; maxSizeBytes?: number }> = [];
    readonly heads = new Map([
        [
            `perception/${PERCEPTION_ANALYSIS_ID}/${PERCEPTION_JOB_ID}/2/${PERCEPTION_ARTIFACT_SHA256}.jsonl.gz`,
            {
                sizeBytes: 1_024,
                contentSha256: Uint8Array.from(Buffer.from(PERCEPTION_ARTIFACT_SHA256, "hex"))
            }
        ],
        [
            `evidence/${PERCEPTION_ANALYSIS_ID}/${PERCEPTION_JOB_ID}/candidate-0001.jpg`,
            {
                sizeBytes: 2_048,
                contentSha256: Uint8Array.from(Buffer.from(PERCEPTION_EVIDENCE_SHA256, "hex"))
            }
        ],
        [
            `evidence/${PERCEPTION_ANALYSIS_ID}/${PERCEPTION_JOB_ID}/candidate-0001.mp4`,
            { sizeBytes: 4_096, contentSha256: Uint8Array.from(Buffer.from("d".repeat(64), "hex")) }
        ]
    ]);

    // 검증용 메타데이터 구성
    async head(objectKey: string, maxSizeBytes?: number) {
        // 입력 조건 호출기록 추가 결과 처리 수행
        this.calls.push({ objectKey, ...(maxSizeBytes === undefined ? {} : { maxSizeBytes }) });
        // 입력 조건 메타정보목록 조회 결과 비교 조건 반환
        return this.heads.get(objectKey) ?? null;
    }
}

// 관측 없는 기본 분석 결과의 유효 전송 자료 생성
const baselinePayload = () => ({
    kind: "ANALYZED",
    pipelineVersion: "video-baseline-v1",
    limitations: [],
    shots: [{
        index: 0, startMs: 0, endMs: 4_000, playbackSpeed: "UNKNOWN", isReplay: false, cameraAngle: null
    }],
    candidates: [{
        index: 1, category: "OTHER", startMs: 500, endMs: 1_500, anchorMs: 1_000, confidence: 0.42,
        cameraSufficiency: "MEDIUM", reasons: ["motion-spike"], shotIndices: [0]
    }],
    evidence: [{
        candidateIndex: 1,
        kind: "FRAME",
        objectKey: `evidence/${PERCEPTION_ANALYSIS_ID}/${PERCEPTION_JOB_ID}/candidate-0001.jpg`,
        contentSha256: "a".repeat(64),
        startMs: 1_000,
        endMs: 1_000,
        width: 1_920,
        height: 1_080
    }]
});

describe("result", () => {
    it("new FRAME interval early rejection", async () => {
        const repository = new PerceptionFake();
        const storage = new ResultStorage();
        const payload = perceptionPayload();
        const changed = {
            ...payload,
            evidence: payload.evidence!.map((entry) => ({ ...entry, startMs: 500, endMs: 1500 }))
        };
        await expect(result({
            clock, storage, repository,
            hasher: { sha256: async () => new Uint8Array(32) }
        })({
            jobId: PERCEPTION_JOB_ID, workerId: "worker-1", jobRevision: 2,
            leaseToken: "private-token", payload: changed
        })).resolves.toEqual({ kind: "INVALID_INPUT", reason: "PAYLOAD" });
        expect(repository.preflightCommands).toEqual([]);
        expect(repository.commands).toEqual([]);
        expect(storage.calls).toEqual([]);
    });

    it("valid baseline payload", async () => {
        const repository = new ResultFake();
        await expect(result({
            clock, repository, hasher: { sha256: async () => Uint8Array.from([1]) }
        })({
            jobId: PERCEPTION_JOB_ID, workerId: "worker-1", jobRevision: 2,
            leaseToken: "secret", payload: baselinePayload()
        })).resolves.toEqual({ kind: "ACCEPTED" });
        expect(repository.commands).toHaveLength(1);
    });

    it.each([
        ["observed", scoreboard()],
        ["unobserved", unseenboard()]
    ])("fast stage %s scoreboard transfer", async (_name, board) => {
        const repository = new ResultFake();
        const payload = {
            ...baselinePayload(), pipelineVersion: "video-cues-fast-v1", scoreboard: board
        };
        await expect(result({
            clock, repository, hasher: { sha256: async () => Uint8Array.from([1]) }
        })({
            jobId: PERCEPTION_JOB_ID, workerId: "worker-1", jobRevision: 2,
            leaseToken: "secret", payload
        })).resolves.toEqual({ kind: "ACCEPTED" });
        // 점수판 관측이 바뀌지 않고 저장 명령에 담겼는지 확인
        expect(repository.commands[0]?.payload).toEqual(payload);
    });

    it.each([
        ["null shot", () => ({ ...baselinePayload(), shots: [null] })],
        ["null candidate", () => ({ ...baselinePayload(), candidates: [null] })],
        ["numeric candidate", () => ({ ...baselinePayload(), candidates: [7] })],
        ["null evidence", () => ({ ...baselinePayload(), evidence: [null] })],
        ["null observer evidence", () => ({ ...perceptionPayload(), evidence: [null] })],
        ["null scoreboard", () => ({ ...baselinePayload(), scoreboard: null })],
        ["fast stage scoreboard", () => ({
            ...baselinePayload(), pipelineVersion: "video-cues-fast-v1",
            scoreboard: { ...scoreboard(), score: "2:1" }
        })],
        ["observer stage scoreboard", () => ({
            ...perceptionPayload(), scoreboard: { ...unseenboard(), reason: "OTHER" }
        })],
        ["array evidence object key", () => {
            const payload = baselinePayload();
            const [item] = payload.evidence;
            return { ...payload, evidence: [{ ...item, objectKey: [item!.objectKey] }] };
        }],
        ["numeric failure code", () => ({ kind: "FAILED", failureCode: 123, retryable: false })],
        ["array failure code", () => ({
            kind: "FAILED", failureCode: ["WORKER_ERROR"], retryable: false
        })]
    ])("malformed %s INVALID_INPUT", async (_name, build) => {
        const repository = new PerceptionFake();
        const storage = new ResultStorage();
        const diagnostic = vi.fn();
        // 실제 요청 변환과 유스케이스 검증을 거친 응답 생성
        const output = await response(new Request("http://localhost/internal/jobs/result", {
            method: "POST",
            headers: { "x-worker-key": "key", "x-worker-protocol": WORKER_PROTOCOL },
            body: JSON.stringify({
                workerId: "worker-1", jobRevision: 2, leaseToken: "secret", payload: build()
            })
        }), { jobId: PERCEPTION_JOB_ID }, {
            key: "key",
            result: result({
                clock, repository, storage,
                hasher: { sha256: async () => Uint8Array.from([1]) },
                diagnostic
            }),
            lease: async () => null,
            progress: async () => ({ kind: "NOT_FOUND" }),
            evidence: async () => ({ kind: "NOT_FOUND" })
        });
        expect(output.status).toBe(400);
        expect(await output.json()).toEqual({ kind: "INVALID_INPUT", reason: "PAYLOAD" });
        expect(repository.preflightCommands).toEqual([]);
        expect(repository.commands).toEqual([]);
        expect(storage.calls).toEqual([]);
        expect(diagnostic).not.toHaveBeenCalled();
    });

    it.each([[null], [undefined], [[]], ["FAILED"], [7]])("non-object payload %j rejection", async (value) => {
        const repository = new ResultFake();
        await expect(result({
            clock, repository, hasher: { sha256: async () => Uint8Array.from([1]) }
        })({
            jobId: PERCEPTION_JOB_ID, workerId: "worker-1", jobRevision: 2,
            leaseToken: "secret", payload: value
        })).resolves.toEqual({ kind: "INVALID_INPUT", reason: "PAYLOAD" });
        expect(repository.commands).toEqual([]);
    });

    it.each(["ARTIFACT", "REFERENCE"])("normal %s non-exception", async (reason) => {
        // 정상 파일 검증 거부와 진단 수집 준비
        const storage = new ResultStorage();
        const payload = perceptionPayload();
        const diagnostic = vi.fn();
        // 오류 발생 없이 파일 누락을 반환하는 저장소 구성
        storage.heads.delete(reason === "ARTIFACT"
            ? payload.perception!.artifact.objectKey
            : payload.evidence![0]!.objectKey);
        // 파일 누락은 기존 거부 사유로 반환되는지 확인
        await expect(result({
            clock,
            storage,
            repository: new PerceptionFake(),
            hasher: { sha256: async () => new Uint8Array(32) },
            diagnostic
        })({
            jobId: PERCEPTION_JOB_ID,
            workerId: "worker-1",
            jobRevision: 2,
            leaseToken: "private-token",
            payload
        })).resolves.toEqual({ kind: "INVALID_RESULT", reason });
        // 정상 거부에 내부 예외 진단이 생성되지 않는지 확인
        expect(diagnostic).not.toHaveBeenCalled();
    });

    it.each(["success", "throw", "reject", "pending"])(
        "safe storage exception metadata %s",
        async (mode) => {
            // 실제 객체 읽기 예외와 진단 기능 준비
            const storage = new ResultStorage();
            storage.head = async () => { throw new Error("private-object-key-token"); };
            const diagnostic = vi.fn(() => {
                // 진단 전송 실패의 두 형태 구성
                if (mode === "throw") throw new Error("private-diagnostic");
                if (mode === "reject") return Promise.reject(new Error("private-diagnostic"));
                // 끝나지 않는 비동기 진단이 결과를 막지 않는지 확인
                if (mode === "pending") return new Promise<void>(() => {});
            });
            // 원본 저장소 실패의 공개 계약 유지 확인
            await expect(result({
                clock,
                storage,
                repository: new PerceptionFake(),
                hasher: { sha256: async () => new Uint8Array(32) },
                diagnostic
            })({
                jobId: PERCEPTION_JOB_ID,
                workerId: "worker-1",
                jobRevision: 2,
                leaseToken: "private-token",
                payload: perceptionPayload()
            })).resolves.toEqual({ kind: "INVALID_RESULT", reason: "STORAGE" });
            // 원문과 파일 경로 및 오류를 제외한 진단 단일 호출 확인
            expect(diagnostic).toHaveBeenCalledExactlyOnceWith({
                stage: "OBJECTS",
                jobId: PERCEPTION_JOB_ID,
                jobRevision: 2
            });
        }
    );

    it.each(["PREFLIGHT", "ADMISSION", "EVALUATION", "PERSISTENCE", "ASYNC_PERSISTENCE"])(
        "original %s exception stage metadata",
        async (stage) => {
            // 단계별 실패와 비공개 진단 수집 준비
            const error = new Error("private token object key payload");
            const repository = new PerceptionFake();
            const storage = new ResultStorage();
            const diagnostic = vi.fn();
            const save = vi.spyOn(repository, "result");
            // 검사와 평가 및 저장 단계의 독립 예외 구성
            if (stage === "PREFLIGHT") {
                vi.spyOn(repository, "preflight").mockRejectedValue(error);
            }
            if (stage === "EVALUATION") {
                vi.spyOn(automatic, "automaticReview").mockImplementation(() => { throw error; });
            }
            // 관측 채택 단계의 실패 구성
            if (stage === "ADMISSION") {
                vi.spyOn(rules, "perceptionAdmission").mockImplementation(() => { throw error; });
            }
            if (stage === "PERSISTENCE") save.mockImplementation(() => { throw error; });
            if (stage === "ASYNC_PERSISTENCE") save.mockRejectedValue(error);
            // 실패 이전 원본 예외와 진단 자료 범위 확인
            try {
                await expect(result({
                    clock,
                    repository,
                    storage,
                    hasher: { sha256: async () => new Uint8Array(32) },
                    diagnostic
                })({
                    jobId: PERCEPTION_JOB_ID,
                    workerId: "worker-1",
                    jobRevision: 2,
                    leaseToken: "private-token",
                    payload: perceptionPayload()
                })).rejects.toBe(error);
                expect(diagnostic).toHaveBeenCalledExactlyOnceWith({
                    stage: stage === "ASYNC_PERSISTENCE" ? "PERSISTENCE" : stage,
                    jobId: PERCEPTION_JOB_ID,
                    jobRevision: 2
                });
                if (stage === "PREFLIGHT") expect(storage.calls).toHaveLength(0);
                if (["PREFLIGHT", "ADMISSION", "EVALUATION"].includes(stage)) {
                    expect(save).not.toHaveBeenCalled();
                }
            } finally {
                // 다른 시험에 영향을 주는 평가 교체 복원
                vi.restoreAllMocks();
            }
        }
    );

    it.each([false, true])("async diagnostic failure non-masking %s", async (asyncFailure) => {
        // 저장 실패와 진단 실패의 독립 예외 준비
        const error = new Error("persistence");
        const repository = new PerceptionFake();
        repository.result = async () => { throw error; };
        const diagnostic = vi.fn(() => {
            // 진단 전송 실패를 동기 및 비동기 형태로 재현
            if (asyncFailure) return Promise.reject(new Error("diagnostic"));
            throw new Error("diagnostic");
        });
        // 진단 예외보다 원래 저장 예외가 유지되는지 확인
        await expect(result({
            clock,
            repository,
            storage: new ResultStorage(),
            hasher: { sha256: async () => new Uint8Array(32) },
            diagnostic
        })({
            jobId: PERCEPTION_JOB_ID,
            workerId: "worker-1",
            jobRevision: 2,
            leaseToken: "private-token",
            payload: perceptionPayload()
        })).rejects.toBe(error);
        // 실제 호출된 진단 기능의 오류가 격리되었는지 확인
        expect(diagnostic).toHaveBeenCalledOnce();
    });

    it.each([perceptionPayload, avPerceptionPayload])("private success response %s", async (build) => {
        // 실제 유스케이스와 응답 계층을 연결할 자료 준비
        const repository = new PerceptionFake();
        const diagnostic = vi.fn();
        const payload = build();
        const original = structuredClone(payload);
        const operation = result({
            clock,
            repository,
            storage: new ResultStorage(),
            hasher: { sha256: async () => Uint8Array.from([1]) },
            diagnostic
        });
        // 실제 인증과 요청 변환을 통과한 결과 응답 생성
        const output = await response(new Request("http://localhost/internal/jobs/result", {
            method: "POST",
            headers: { "x-worker-key": "key", "x-worker-protocol": WORKER_PROTOCOL },
            body: JSON.stringify({ workerId: " worker-1 ", jobRevision: 2, leaseToken: "secret", payload })
        }), { jobId: PERCEPTION_JOB_ID }, {
            key: "key",
            result: operation,
            lease: async () => null,
            progress: async () => ({ kind: "NOT_FOUND" }),
            evidence: async () => ({ kind: "NOT_FOUND" })
        });
        // 공개 응답은 내부 단계와 자료 없이 기존 성공 계약 유지
        expect(output.status).toBe(200);
        expect(await output.json()).toEqual({ kind: "ACCEPTED" });
        expect(diagnostic).not.toHaveBeenCalled();
        // 저장 명령의 기본 식별자와 원본 자료 및 시간 계약 확인
        expect(repository.commands).toHaveLength(1);
        expect(repository.commands[0]).toMatchObject({
            jobId: PERCEPTION_JOB_ID,
            workerId: "worker-1",
            jobRevision: 2,
            leaseTokenHash: Uint8Array.from([1]),
            now: NOW.toISOString(),
            payload: original,
            perceptionVerification: { analysisId: PERCEPTION_ANALYSIS_ID }
        });
        expect(repository.commands[0]?.automaticReview).toBeDefined();
        expect(payload).toEqual(original);
    });

    it("verified local output automatic review", async () => {
        // 저장소 시험용 인식 결과 저장소 준비
        const repository = new PerceptionFake();
        // 전송자료 시험용 인식전송자료 결과 준비
        const payload = perceptionPayload();
        // 작업 시험용 결과 준비
        const operation = result({
            clock,
            repository,
            storage: new ResultStorage(),
            hasher: { sha256: async () => Uint8Array.from([1, 2, 3]) }
        });
        // 작업 결과의 종류 접수완료 자료 기준 구조 일치 확인
        expect(
            await operation({
                jobId: PERCEPTION_JOB_ID,
                workerId: "worker-1",
                jobRevision: 2,
                leaseToken: "lease-token",
                payload: { ...payload, automaticReview: { evaluatedCount: 999 } } as never
            })
        ).toEqual({ kind: "ACCEPTED" });
        // 저장소 명령목록 중 선택 항목의 자동규정평가 항목 존재 확인
        expect(repository.commands[0]).toHaveProperty("automaticReview");
        // 평가 보류 내용을 포함한 기대 결과 일치 확인
        expect(repository.commands[0]).toMatchObject({
            automaticReview: {
                analysisId: PERCEPTION_ANALYSIS_ID,
                jobId: PERCEPTION_JOB_ID,
                jobRevision: 2,
                sourceSha256: PERCEPTION_SOURCE_SHA256,
                evaluatedCount: 0,
                blockedCount: 1,
                rows: [{ status: "BLOCKED", facts: null, result: null }]
            }
        });
    });
    it("v2 visual audio reference verification", async () => {
        // 저장소 시험용 인식 결과 저장소 준비
        const repository = new PerceptionFake();
        // 저장공간 시험용 결과 저장공간 준비
        const storage = new ResultStorage();
        // 전송자료 시험용 인식 전송자료 결과 준비
        const payload = avPerceptionPayload();
        // 결과 결과의 종류 접수완료 자료 기준 구조 일치 확인
        await expect(
            result({
                clock,
                hasher: { sha256: async () => Uint8Array.from([1]) },
                repository,
                storage
            })({
                jobId: PERCEPTION_JOB_ID,
                workerId: "video-worker-1",
                jobRevision: 2,
                leaseToken: "lease-token",
                payload
            })
        ).resolves.toEqual({ kind: "ACCEPTED" });
        // 저장공간 호출기록 항목변환 결과의 전송자료 근거 중 선택 항목 객체 키 포함 확인
        expect(storage.calls.map((item) => item.objectKey)).toContain(
            payload.evidence![1]!.objectKey
        );
        // 음향 단서 방법 미검증 및 시청각 연결 미검증 및 발화 미분석 조건을 포함한 기대 결과 일치 확인
        expect(repository.commands[0]?.perceptionVerification?.admission.reasons).toEqual(
            expect.arrayContaining([
                "AUDIO_CUE_METHOD_NOT_VERIFIED",
                "AUDIOVISUAL_ASSOCIATION_NOT_VERIFIED",
                "SPEECH_NOT_ANALYZED"
            ])
        );
    });

    it.each([
        [
            "v1 pipeline with v2 schema",
            () => ({ ...avPerceptionPayload(), pipelineVersion: "video-local-observers-v1" })
        ],
        [
            "v2 pipeline with v1 schema",
            () => ({ ...perceptionPayload(), pipelineVersion: "video-local-observers-av-v1" })
        ],
        [
            "v2 pipeline without audio",
            () => {
                // 전송자료 시험용 깊은복사 결과 준비
                const payload = structuredClone(avPerceptionPayload()) as any;
                // 입력 조건 처리 수행
                delete payload.perception.audio;
                // 전송자료 반환
                return payload;
            }
        ]
    ])("pre-preflight %s rejection", async (_name, build) => {
        // 저장소 시험용 인식 결과 저장소 준비
        const repository = new PerceptionFake();
        // 입력 오류 내용을 포함한 기대 결과 일치 확인
        await expect(
            result({
                clock,
                hasher: { sha256: async () => Uint8Array.from([1]) },
                repository,
                storage: new ResultStorage()
            })({
                jobId: PERCEPTION_JOB_ID,
                workerId: "video-worker-1",
                jobRevision: 2,
                leaseToken: "lease-token",
                payload: build()
            })
        ).resolves.toEqual({ kind: "INVALID_INPUT", reason: "PAYLOAD" });
        // 저장소 사전점검 명령목록의 항목 수 0 확인
        expect(repository.preflightCommands).toHaveLength(0);
    });

    it("wrong-hash audio clip rejection", async () => {
        // 저장소 시험용 인식 결과 저장소 준비
        const repository = new PerceptionFake();
        // 저장공간 시험용 결과 저장공간 준비
        const storage = new ResultStorage();
        // 저장공간 메타정보목록 묶음 결과 처리 수행
        storage.heads.set(avPerceptionPayload().evidence![1]!.objectKey, {
            sizeBytes: 4_096,
            contentSha256: Uint8Array.from(Buffer.from("e".repeat(64), "hex"))
        });
        // 결과 자료 오류 내용을 포함한 기대 결과 일치 확인
        await expect(
            result({
                clock,
                hasher: { sha256: async () => Uint8Array.from([1]) },
                repository,
                storage
            })({
                jobId: PERCEPTION_JOB_ID,
                workerId: "video-worker-1",
                jobRevision: 2,
                leaseToken: "lease-token",
                payload: avPerceptionPayload()
            })
        ).resolves.toEqual({ kind: "INVALID_RESULT", reason: "REFERENCE" });
        // 저장소 명령목록의 항목 수 0 확인
        expect(repository.commands).toHaveLength(0);
    });
    it("hashed token validated video metadata", async () => {
        // 검증 결과 저장 실행
        const repository = new ResultFake();
        // 작업 시험용 결과 준비
        const operation = result({
            clock,
            hasher: { sha256: async () => Uint8Array.from([1, 2, 3]) },
            repository
        });

        // 작업 결과의 종류 접수완료 자료 기준 구조 일치 확인
        await expect(
            operation({
                jobId: "11111111-1111-4111-8111-111111111111",
                workerId: " video-worker-1 ",
                jobRevision: 2,
                leaseToken: "lease-token",
                payload: {
                    kind: "VALIDATED",
                    durationMs: 90_000,
                    width: 1920,
                    height: 1080
                }
            })
        ).resolves.toEqual({ kind: "ACCEPTED" });

        // 저장소 명령목록의 1개 항목 목록 기준 구조 일치 확인
        expect(repository.commands).toEqual([
            {
                jobId: "11111111-1111-4111-8111-111111111111",
                workerId: "video-worker-1",
                jobRevision: 2,
                leaseTokenHash: Uint8Array.from([1, 2, 3]),
                now: NOW.toISOString(),
                payload: {
                    kind: "VALIDATED",
                    durationMs: 90_000,
                    width: 1920,
                    height: 1080
                }
            }
        ]);
    });

    it("nonretryable worker failure", async () => {
        // 저장소 시험용 결과 저장소 모의 준비
        const repository = new ResultFake();
        // 작업 시험용 결과 준비
        const operation = result({
            clock,
            hasher: { sha256: async () => Uint8Array.from([4, 5, 6]) },
            repository
        });

        // 관측이나 처리 실패의 저장 접수 성공이며 파울 판정 승인과 별개임 확인
        await expect(
            operation({
                jobId: "11111111-1111-4111-8111-111111111111",
                workerId: "video-worker-1",
                jobRevision: 2,
                leaseToken: "lease-token",
                payload: {
                    kind: "FAILED",
                    failureCode: "UNSUPPORTED_CODEC",
                    retryable: false
                }
            })
        ).resolves.toEqual({ kind: "ACCEPTED" });

        // 처리 실패 및 지원하지 않는 코덱 내용을 포함한 기대 결과 일치 확인
        expect(repository.commands[0]?.payload).toEqual({
            kind: "FAILED",
            failureCode: "UNSUPPORTED_CODEC",
            retryable: false
        });
    });

    it.each<[string, unknown, number | undefined, string | undefined]>([
        [
            "a retryable failure with a retry delay",
            { kind: "FAILED", failureCode: "WORKER_TRANSIENT_ERROR", retryable: true },
            30_000,
            "2026-08-29T00:00:30.000Z"
        ],
        [
            "a retryable failure without a retry delay",
            { kind: "FAILED", failureCode: "WORKER_TRANSIENT_ERROR", retryable: true },
            undefined,
            undefined
        ],
        [
            "a nonretryable failure with a retry delay",
            { kind: "FAILED", failureCode: "WORKER_ERROR", retryable: false },
            30_000,
            undefined
        ],
        [
            "a validated result with a retry delay",
            { kind: "VALIDATED", durationMs: 90_000, width: 1920, height: 1080 },
            30_000,
            undefined
        ]
    ])("conditional retry window %s", async (_name, body, retryMs, retryAt) => {
        // 저장소 시험용 결과 저장소 모의 준비
        const repository = new ResultFake();
        // 재시도 대기 정책 유무를 바꾼 결과 처리 준비
        const operation = result({
            clock,
            hasher: { sha256: async () => Uint8Array.from([4, 5, 6]) },
            repository,
            ...(retryMs === undefined ? {} : { retryMs })
        });

        // 결과 저장 접수 확인
        await expect(
            operation({
                jobId: "11111111-1111-4111-8111-111111111111",
                workerId: "video-worker-1",
                jobRevision: 2,
                leaseToken: "lease-token",
                payload: body
            })
        ).resolves.toEqual({ kind: "ACCEPTED" });

        // 저장 명령 하나만 전달 확인
        expect(repository.commands).toHaveLength(1);
        // 재시도 가능한 실패와 대기 정책이 함께 있을 때만 기준 시각 뒤 재선점 시각 전달 확인
        expect(repository.commands[0]?.retryAt).toBe(retryAt);
        // 재선점 시각이 없으면 저장 명령에 항목 자체가 없음 확인
        expect(Object.hasOwn(repository.commands[0] ?? {}, "retryAt")).toBe(retryAt !== undefined);
    });

    it("baseline shots candidates submission", async () => {
        // 저장소 시험용 결과 저장소 모의 준비
        const repository = new ResultFake();
        // 작업 시험용 결과 준비
        const operation = result({
            clock,
            hasher: { sha256: async () => Uint8Array.from([7, 8, 9]) },
            repository
        });
        // 전송자료 시험 입력으로 종류 및 파이프라인 버전 영상 기준자료 및 한계목록 및 샷목록 자료 생성
        const payload = {
            kind: "ANALYZED" as const,
            pipelineVersion: "video-baseline-v1",
            limitations: ["incident_category_classification_pending"],
            shots: [
                {
                    index: 0,
                    startMs: 0,
                    endMs: 4000,
                    playbackSpeed: "UNKNOWN" as const,
                    isReplay: false,
                    cameraAngle: null
                }
            ],
            candidates: [
                {
                    index: 1,
                    category: "OTHER" as const,
                    startMs: 500,
                    endMs: 1500,
                    anchorMs: 1000,
                    confidence: 0.42,
                    cameraSufficiency: "MEDIUM" as const,
                    reasons: ["motion-spike"],
                    shotIndices: [0]
                }
            ]
        };

        // 작업 결과의 종류 접수완료 자료 기준 구조 일치 확인
        await expect(
            operation({
                jobId: "11111111-1111-4111-8111-111111111111",
                workerId: "video-worker-1",
                jobRevision: 2,
                leaseToken: "lease-token",
                payload
            })
        ).resolves.toEqual({ kind: "ACCEPTED" });
        // 저장소 명령목록 중 선택 항목 전송자료의 전송자료 기준 구조 일치 확인
        expect(repository.commands[0]?.payload).toEqual(payload);
    });

    it("local observers perception requirement", async () => {
        // 저장소 시험용 결과 저장소 모의 준비
        const repository = new ResultFake();
        // 작업 시험용 결과 준비
        const operation = result({
            clock,
            hasher: { sha256: async () => Uint8Array.from([7, 8, 9]) },
            repository
        });

        // 입력 오류 내용을 포함한 기대 결과 일치 확인
        await expect(
            operation({
                jobId: "11111111-1111-4111-8111-111111111111",
                workerId: "video-worker-1",
                jobRevision: 2,
                leaseToken: "lease-token",
                payload: {
                    kind: "ANALYZED",
                    pipelineVersion: "video-local-observers-v1",
                    limitations: [],
                    shots: [],
                    candidates: [],
                    evidence: []
                }
            })
        ).resolves.toEqual({ kind: "INVALID_INPUT", reason: "PAYLOAD" });
        // 저장소 명령목록의 항목 수 0 확인
        expect(repository.commands).toHaveLength(0);
    });

    it.each([
        [
            "shot index",
            (payload: any) => {
                // 전송자료 샷목록 추가 결과 처리 수행
                payload.shots.push({ ...payload.shots[0] });
            }
        ],
        [
            "candidate index",
            (payload: any) => {
                // 전송자료 후보목록 추가 결과 처리 수행
                payload.candidates.push({ ...payload.candidates[0] });
            }
        ],
        [
            "evidence object key",
            (payload: any) => {
                // 전송자료 근거 추가 결과 처리 수행
                payload.evidence.push({ ...payload.evidence[0] });
            }
        ]
    ])("duplicate %s pre-preflight rejection", (_name, duplicate) => {
        // 저장소 시험용 인식 결과 저장소 준비
        const repository = new PerceptionFake();
        // 전송자료 시험용 깊은복사 결과 준비
        const payload = structuredClone(perceptionPayload()) as any;
        // 중복 제출 조건을 만들도록 전송자료 변경
        duplicate(payload);
        // 시험자료 결과 후속처리 결과 반환
        return expect(
            result({
                clock,
                hasher: { sha256: async () => Uint8Array.from([1]) },
                repository,
                storage: new ResultStorage()
            })({
                jobId: PERCEPTION_JOB_ID,
                workerId: "video-worker-1",
                jobRevision: 2,
                leaseToken: "lease-token",
                payload
            })
        )
            .resolves.toEqual({ kind: "INVALID_INPUT", reason: "PAYLOAD" })
            .then(() => {
                // 저장소 사전점검 명령목록의 항목 수 0 확인
                expect(repository.preflightCommands).toHaveLength(0);
            });
    });

    it.each([
        { expectedSamples: 0, processedSamples: 0, failedSamples: 0 },
        { expectedSamples: 3, processedSamples: 3, failedSamples: 0 }
    ])("invalid sampling arithmetic %j", async (coverage) => {
        // 저장소 시험용 인식 결과 저장소 준비
        const repository = new PerceptionFake();
        // 전송자료 시험용 깊은복사 결과 준비
        const payload = structuredClone(perceptionPayload()) as any;
        // 객체 결과 처리 수행
        Object.assign(payload.perception.coverage, coverage);
        // 입력 오류 내용을 포함한 기대 결과 일치 확인
        await expect(
            result({
                clock,
                hasher: { sha256: async () => Uint8Array.from([1]) },
                repository,
                storage: new ResultStorage()
            })({
                jobId: PERCEPTION_JOB_ID,
                workerId: "video-worker-1",
                jobRevision: 2,
                leaseToken: "lease-token",
                payload
            })
        ).resolves.toEqual({ kind: "INVALID_INPUT", reason: "PAYLOAD" });
        // 저장소 사전점검 명령목록의 항목 수 0 확인
        expect(repository.preflightCommands).toHaveLength(0);
    });

    it("verified perception factless submission", async () => {
        // 저장소 시험용 인식 결과 저장소 준비
        const repository = new PerceptionFake();
        // 저장공간 시험용 결과 저장공간 준비
        const storage = new ResultStorage();
        // 시험자료 시험용 2개 항목 목록 준비
        const times = [new Date("2026-09-03T00:00:00.000Z"), new Date("2026-09-03T00:00:05.000Z")];
        // 작업 시험용 결과 준비
        const operation = result({
            clock: { now: () => times.shift()! },
            hasher: { sha256: async () => Uint8Array.from([7, 8, 9]) },
            repository,
            storage
        });

        // 작업 결과의 종류 접수완료 자료 기준 구조 일치 확인
        await expect(
            operation({
                jobId: PERCEPTION_JOB_ID,
                workerId: "video-worker-1",
                jobRevision: 2,
                leaseToken: "lease-token",
                payload: perceptionPayload()
            })
        ).resolves.toEqual({ kind: "ACCEPTED" });

        // 저장소 사전점검 명령목록의 1개 항목 목록 기준 구조 일치 확인
        expect(repository.preflightCommands).toEqual([
            {
                jobId: PERCEPTION_JOB_ID,
                workerId: "video-worker-1",
                jobRevision: 2,
                leaseTokenHash: Uint8Array.from([7, 8, 9]),
                now: "2026-09-03T00:00:00.000Z"
            }
        ]);
        // 저장공간 호출기록의 2개 항목 목록 기준 구조 일치 확인
        expect(storage.calls).toEqual([
            {
                objectKey: `perception/${PERCEPTION_ANALYSIS_ID}/${PERCEPTION_JOB_ID}/2/${PERCEPTION_ARTIFACT_SHA256}.jsonl.gz`,
                maxSizeBytes: 128 * 1_024 * 1_024
            },
            {
                objectKey: `evidence/${PERCEPTION_ANALYSIS_ID}/${PERCEPTION_JOB_ID}/candidate-0001.jpg`,
                maxSizeBytes: 50 * 1_024 * 1_024
            }
        ]);
        // 규정 입력 채택 거부 조건을 포함한 기대 결과 일치 확인
        expect(repository.commands[0]).toMatchObject({
            now: "2026-09-03T00:00:05.000Z",
            perceptionVerification: {
                analysisId: PERCEPTION_ANALYSIS_ID,
                sourceSha256: Uint8Array.from(Buffer.from(PERCEPTION_SOURCE_SHA256, "hex")),
                admission: { status: "NOT_ADMITTED" }
            }
        });
        // 저장소 명령목록 중 선택 항목의 사실 항목 없음 확인
        expect(repository.commands[0]).not.toHaveProperty("facts");
    });

    it("source mismatch INVALID_RESULT", async () => {
        // 2개 항목 목록의 각 사례 순회
        for (const sourceSha256 of [
            Uint8Array.from([1]),
            Uint8Array.from(Buffer.from("d".repeat(64), "hex"))
        ]) {
            // 저장소 시험용 인식 결과 저장소 준비
            const repository = new PerceptionFake();
            // 저장소 사전점검 응답객체를 기존 항목 및 원본 해시 자료로 설정
            repository.preflightResponse = {
                ...repository.preflightResponse,
                sourceSha256
            } as JobResultPreflight;
            // 저장공간 시험용 결과 저장공간 준비
            const storage = new ResultStorage();
            // 작업 시험용 결과 준비
            const operation = result({
                clock,
                hasher: { sha256: async () => Uint8Array.from([1]) },
                repository,
                storage
            });
            // 결과 자료 오류 내용을 포함한 기대 결과 일치 확인
            await expect(
                operation({
                    jobId: PERCEPTION_JOB_ID,
                    workerId: "video-worker-1",
                    jobRevision: 2,
                    leaseToken: "lease-token",
                    payload: perceptionPayload()
                })
            ).resolves.toEqual({ kind: "INVALID_RESULT", reason: "SOURCE" });
            // 저장공간 호출기록의 항목 수 0 확인
            expect(storage.calls).toHaveLength(0);
            // 저장소 명령목록의 항목 수 0 확인
            expect(repository.commands).toHaveLength(0);
        }
    });

    it("invalid private object rejection", async () => {
        // 시험자료 시험용 6개 항목 목록 준비
        const cases = [
            [
                "artifact missing",
                (storage: ResultStorage) =>
                    storage.heads.delete(perceptionPayload().perception!.artifact.objectKey)
            ],
            [
                "artifact wrong size",
                (storage: ResultStorage) =>
                    storage.heads.set(perceptionPayload().perception!.artifact.objectKey, {
                        sizeBytes: 2_048,
                        contentSha256: Uint8Array.from(
                            Buffer.from(PERCEPTION_ARTIFACT_SHA256, "hex")
                        )
                    })
            ],
            [
                "artifact wrong hash",
                (storage: ResultStorage) =>
                    storage.heads.set(perceptionPayload().perception!.artifact.objectKey, {
                        sizeBytes: 1_024,
                        contentSha256: Uint8Array.from(Buffer.from("d".repeat(64), "hex"))
                    })
            ],
            [
                "artifact short checksum",
                (storage: ResultStorage) =>
                    storage.heads.set(perceptionPayload().perception!.artifact.objectKey, {
                        sizeBytes: 1_024,
                        contentSha256: Uint8Array.from([1, 2, 3])
                    })
            ],
            [
                "reference missing",
                (storage: ResultStorage) =>
                    storage.heads.delete(perceptionPayload().evidence![0]!.objectKey)
            ],
            [
                "reference wrong hash",
                (storage: ResultStorage) =>
                    storage.heads.set(perceptionPayload().evidence![0]!.objectKey, {
                        sizeBytes: 2_048,
                        contentSha256: Uint8Array.from(Buffer.from("d".repeat(64), "hex"))
                    })
            ]
        ] as const;
        // 시험자료의 각 사례 순회
        for (const [_name, change] of cases) {
            // 저장소 시험용 인식 결과 저장소 준비
            const repository = new PerceptionFake();
            // 저장공간 시험용 결과 저장공간 준비
            const storage = new ResultStorage();
            // 변경 결과 처리 수행
            change(storage);
            // 작업 시험용 결과 준비
            const operation = result({
                clock,
                hasher: { sha256: async () => Uint8Array.from([1]) },
                repository,
                storage
            });
            // 결과 자료 오류 내용을 포함한 기대 결과 일치 확인
            await expect(
                operation({
                    jobId: PERCEPTION_JOB_ID,
                    workerId: "video-worker-1",
                    jobRevision: 2,
                    leaseToken: "lease-token",
                    payload: perceptionPayload()
                })
            ).resolves.toMatchObject({ kind: "INVALID_RESULT" });
            // 저장소 명령목록의 항목 수 0 확인
            expect(repository.commands).toHaveLength(0);
        }

        // 저장소 시험용 인식 결과 저장소 준비
        const repository = new PerceptionFake();
        // 저장공간 시험용 결과 저장공간 준비
        const storage = new ResultStorage();
        // 저장공간 메타정보를 시험 동작 함수 값으로 설정
        storage.head = async () => {
            // 오류객체 예외 전달
            throw new Error("object store unavailable");
        };
        // 결과 자료 오류 내용을 포함한 기대 결과 일치 확인
        await expect(
            result({
                clock,
                hasher: { sha256: async () => Uint8Array.from([1]) },
                repository,
                storage
            })({
                jobId: PERCEPTION_JOB_ID,
                workerId: "video-worker-1",
                jobRevision: 2,
                leaseToken: "lease-token",
                payload: perceptionPayload()
            })
        ).resolves.toEqual({ kind: "INVALID_RESULT", reason: "STORAGE" });
    });

    it.each([
        ["perception/", "ARTIFACT"],
        ["evidence/", "REFERENCE"]
    ])("over-limit %s unverifiable classification", async (prefix, reason) => {
        // 저장소 시험용 인식 결과 저장소 준비
        const repository = new PerceptionFake();
        // 저장공간 시험용 결과 저장공간 준비
        const storage = new ResultStorage();
        // 지정 경로의 객체만 검증 상한 초과로 응답하는 메타정보 설정
        const head = storage.head.bind(storage);
        storage.head = async (objectKey: string, maxSizeBytes?: number) => {
            // 지정 경로 객체의 상한 초과 오류 전달
            if (objectKey.startsWith(prefix)) throw new ObjectLimitError();
            // 나머지 객체의 기존 메타정보 반환
            return head(objectKey, maxSizeBytes);
        };
        // 상한 초과가 저장소 장애가 아닌 객체 검증 실패로 분류됨 확인
        await expect(
            result({
                clock,
                hasher: { sha256: async () => Uint8Array.from([1]) },
                repository,
                storage
            })({
                jobId: PERCEPTION_JOB_ID,
                workerId: "video-worker-1",
                jobRevision: 2,
                leaseToken: "lease-token",
                payload: perceptionPayload()
            })
        ).resolves.toEqual({ kind: "INVALID_RESULT", reason });
        // 저장소 명령목록의 항목 수 0 확인
        expect(repository.commands).toHaveLength(0);
    });

    it("lease preflight failure short-circuit", async () => {
        // 저장소 시험용 인식 결과 저장소 준비
        const repository = new PerceptionFake();
        // 저장소 사전점검 응답객체를 종류 임대 자료로 설정
        repository.preflightResponse = { kind: "STALE_LEASE" };
        // 저장공간 시험용 결과 저장공간 준비
        const storage = new ResultStorage();
        // 만료되거나 교체된 작업 임대 내용을 포함한 기대 결과 일치 확인
        await expect(
            result({
                clock,
                hasher: { sha256: async () => Uint8Array.from([1]) },
                repository,
                storage
            })({
                jobId: PERCEPTION_JOB_ID,
                workerId: "video-worker-1",
                jobRevision: 2,
                leaseToken: "lease-token",
                payload: perceptionPayload()
            })
        ).resolves.toEqual({ kind: "STALE_LEASE" });
        // 저장공간 호출기록의 항목 수 0 확인
        expect(storage.calls).toHaveLength(0);
    });

    it("mid-verification retention expiry", async () => {
        // 저장소 시험용 인식 결과 저장소 준비
        const repository = new PerceptionFake();
        // 저장소 사전점검 응답객체를 기존 항목 및 만료시각 시점 2026 09 00 04 자료로 설정
        repository.preflightResponse = {
            ...repository.preflightResponse,
            expiresAt: "2026-09-03T00:00:04.000Z"
        } as JobResultPreflight;
        // 저장공간 시험용 결과 저장공간 준비
        const storage = new ResultStorage();
        // 시험자료 시험용 2개 항목 목록 준비
        const times = [new Date("2026-09-03T00:00:00.000Z"), new Date("2026-09-03T00:00:05.000Z")];
        // 결과 자료 오류 내용을 포함한 기대 결과 일치 확인
        await expect(
            result({
                clock: { now: () => times.shift()! },
                hasher: { sha256: async () => Uint8Array.from([1]) },
                repository,
                storage
            })({
                jobId: PERCEPTION_JOB_ID,
                workerId: "video-worker-1",
                jobRevision: 2,
                leaseToken: "lease-token",
                payload: perceptionPayload()
            })
        ).resolves.toEqual({ kind: "INVALID_RESULT", reason: "SOURCE" });
        // 저장소 명령목록의 항목 수 0 확인
        expect(repository.commands).toHaveLength(0);
    });

    it("malformed completion early rejection", async () => {
        // 저장소 시험용 결과 저장소 모의 준비
        const repository = new ResultFake();
        // 작업 시험용 결과 준비
        const operation = result({
            clock,
            hasher: { sha256: async () => Uint8Array.from([1]) },
            repository
        });

        // 입력 오류 내용을 포함한 기대 결과 일치 확인
        await expect(
            operation({
                jobId: "bad",
                workerId: "video-worker-1",
                jobRevision: 2,
                leaseToken: "lease-token",
                payload: {
                    kind: "VALIDATED",
                    durationMs: 0,
                    width: 1920,
                    height: 1080
                }
            })
        ).resolves.toEqual({ kind: "INVALID_INPUT", reason: "JOB_ID" });

        // 입력 오류 내용을 포함한 기대 결과 일치 확인
        await expect(
            operation({
                jobId: "11111111-1111-4111-8111-111111111111",
                workerId: "video-worker-1",
                jobRevision: 2,
                leaseToken: "lease-token",
                payload: {
                    kind: "VALIDATED",
                    durationMs: 0,
                    width: 1920,
                    height: 1080
                }
            })
        ).resolves.toEqual({ kind: "INVALID_INPUT", reason: "PAYLOAD" });

        // 저장소 명령목록의 항목 수 0 확인
        expect(repository.commands).toHaveLength(0);
    });

    it("ENRICH_PERCEPTION Phase 1 evidence reuse", async () => {
        const phase1JobId = "99999999-9999-4999-8999-999999999999";
        const reusedKey = `evidence/${PERCEPTION_ANALYSIS_ID}/${phase1JobId}/candidate-0001.jpg`;
        const payload = perceptionPayload();
        const reusedEvidence = {
            ...payload.evidence![0]!,
            objectKey: reusedKey
        };
        const reusedPayload = {
            ...payload,
            evidence: [reusedEvidence]
        };
        const repository = new PerceptionFake();
        repository.preflightResponse = {
            ...(repository.preflightResponse as Extract<JobResultPreflight, { kind: "AUTHORIZED" }>),
            jobType: "ENRICH_PERCEPTION",
            phase1JobId,
            reusableEvidence: [reusedEvidence]
        };
        const storage = new ResultStorage();
        storage.heads.set(reusedKey, {
            sizeBytes: 2_048,
            contentSha256: Uint8Array.from(Buffer.from(PERCEPTION_EVIDENCE_SHA256, "hex"))
        });
        await expect(
            result({
                clock,
                hasher: { sha256: async () => Uint8Array.from([1]) },
                repository,
                storage
            })({
                jobId: PERCEPTION_JOB_ID,
                workerId: "enrich-worker-1",
                jobRevision: 2,
                leaseToken: "lease-token",
                payload: reusedPayload
            })
        ).resolves.toEqual({ kind: "ACCEPTED" });

        // 1단계 DB 기록과 일치하지 않는 타 작업 객체 키의 재사용 거부 확인
        const foreignKey = `evidence/${PERCEPTION_ANALYSIS_ID}/88888888-8888-4888-8888-888888888888/candidate-0001.jpg`;
        storage.heads.set(foreignKey, {
            sizeBytes: 2_048,
            contentSha256: Uint8Array.from(Buffer.from(PERCEPTION_EVIDENCE_SHA256, "hex"))
        });
        const foreignRepo = new PerceptionFake();
        foreignRepo.preflightResponse = repository.preflightResponse;
        await expect(
            result({
                clock,
                hasher: { sha256: async () => Uint8Array.from([1]) },
                repository: foreignRepo,
                storage
            })({
                jobId: PERCEPTION_JOB_ID,
                workerId: "enrich-worker-1",
                jobRevision: 2,
                leaseToken: "lease-token",
                payload: {
                    ...payload,
                    evidence: [{ ...reusedEvidence, objectKey: foreignKey }]
                }
            })
        ).resolves.toEqual({ kind: "INVALID_RESULT", reason: "REFERENCE" });
        expect(foreignRepo.commands).toHaveLength(0);
    });
});
