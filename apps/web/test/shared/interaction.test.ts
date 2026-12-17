import { execFileSync } from "node:child_process";
import { delimiter, resolve } from "node:path";
import { python } from "../../../../scripts/python.mjs";
import { describe, expect, it } from "vitest";
import { interactionData, incidentLineage } from "../../src/shared/interaction";
import { incidentFixture } from "../fixtures/incident";

// 검증용 입력 모형 구성
const fixture = () =>
    JSON.parse(
        execFileSync(
            python(),
            [
                "-c",
                `
import json
from fixtures.interaction import frame
from replay_video.domain.interactions import InteractionObservations
engine = InteractionObservations('a'*64)
engine.update(frame(), 's1')
row = engine.update(frame(1000), 's1')[0]
row['upstream'] = {'artifactSha256':'b'*64,'lineNumber':3,'rowSha256':'c'*64}
print(json.dumps(row))
`
            ],
            {
                env: {
                    ...process.env,
                    PYTHONPATH: ["apps/video-worker/src", "apps/video-worker/tests"]
                        .map((path) => resolve(path)).join(delimiter)
                },
                encoding: "utf8"
            }
        )
    );

// 카메라 보정 판본 2 검증용 입력 모형 구성
const fixtureV2 = (camera: Record<string, unknown> = {
    state: "MEASURED",
    fromTimestampMs: 0,
    affine: [1.0, 0.0, 20.0, 0.0, 1.0, 0.0]
}) =>
    JSON.parse(
        execFileSync(
            python(),
            [
                "-c",
                `
import json, sys
from fixtures.interaction import frame
from replay_video.domain.interactions import InteractionObservations
engine = InteractionObservations('a'*64, compensated=True)
engine.update(frame(0), 's1')
second = frame(100, shift=20)
second['camera'] = json.loads(sys.argv[1])
row = engine.update(second, 's1')[0]
row['upstream'] = {'artifactSha256':'b'*64,'lineNumber':3,'rowSha256':'c'*64}
print(json.dumps(row))
`,
                JSON.stringify(camera)
            ],
            {
                env: {
                    ...process.env,
                    PYTHONPATH: ["apps/video-worker/src", "apps/video-worker/tests"]
                        .map((path) => resolve(path)).join(delimiter)
                },
                encoding: "utf8"
            }
        )
    );

// 가설 형식 확인
const hypothesis = (value: string) => ({
    state: "HYPOTHESIS",
    value,
    reasons: ["METHOD_UNVALIDATED"],
    method: { id: "fixture-only", version: "1" },
    observationIds: [] as string[]
});

describe("private interaction observations", () => {
    it.each([[0, 0], [1001, 1100]])(
        "out-of-interval FRAME [%i %i]",
        (startMs, endMs) => {
            const row = fixture();
            row.evidence = [{
                evidenceIndex: 0, kind: "FRAME", path: "frames/frame.jpg",
                timestampMs: row.endMs, startMs, endMs,
                contentSha256: "d".repeat(64), coversMeasurementWindow: false
            }];
            expect(interactionData(row)).toBe(false);
        }
    );

    it.each([[1000, 1000], [0, 1100]])(
        "historical in-range FRAME [%i %i]",
        (startMs, endMs) => {
            const row = fixture();
            row.evidence = [{
                evidenceIndex: 0, kind: "FRAME", path: "frames/frame.jpg",
                timestampMs: row.endMs, startMs, endMs,
                contentSha256: "d".repeat(64), coversMeasurementWindow: false
            }];
            expect(interactionData(row)).toBe(true);
        }
    );

    it("Python producer output contract", () => {
        // 행 시험용 시험자료 결과 준비
        const row = fixture();
        // 자료 결과의 기대값 참 일치 확인
        expect(interactionData(row)).toBe(true);
        // 행 상태의 기대값 지정 문자열 일치 확인
        expect(row.measurements.centerDistance.state).toBe("MEASURED");
        // 행 접촉 값의 빈 값 확인
        expect(row.contact.value).toBeNull();
    });
    it.each(["actionType", "direction"])("independent %s hypotheses", (key) => {
        // 행 시험용 시험자료 결과 준비
        const row = fixture();
        // 행 중 선택 항목을 기존 항목 및 관측 식별자목록 자료로 설정
        row[key] = {
            ...hypothesis(key === "actionType" ? "HOLDING_MOTION" : "A_TO_B"),
            observationIds: [row.observationId]
        };
        // 자료 결과의 기대값 참 일치 확인
        expect(interactionData(row)).toBe(true);
        // 결과가 알 수 없음 상태로 유지됨 확인
        expect(row[key === "actionType" ? "direction" : "actionType"].state).toBe("UNKNOWN");
    });
    it.each(["order", "measurement", "contact", "hypothesis", "time", "pts", "frame"])(
        "invalid interaction %s",
        (kind) => {
            // 행 시험용 시험자료 결과 준비
            const row = fixture();
            // 종류 비교 조건에 따른 처리 경로 분기
            if (kind === "order")
                // 2개 항목 목록을 2개 항목 목록 값으로 설정
                [row.participantA, row.participantB] = [row.participantB, row.participantA];
            // 종류 비교 조건에 따른 처리 경로 분기
            if (kind === "measurement") row.measurements.centerDistance.value = NaN;
            // 종류 비교 조건에 따른 처리 경로 분기
            if (kind === "contact") row.contact = { state: "CONFIRMED", value: true, reasons: [] };
            // 종류 비교 조건에 따른 처리 경로 분기
            if (kind === "hypothesis") row.direction = hypothesis("A_TO_B");
            // 종류 비교 조건에 따른 처리 경로 분기
            if (kind === "time") row.measurements.centerDistance.startMs = row.endMs + 1;
            // 종류 비교 조건에 따른 처리 경로 분기
            if (kind === "pts") row.frame.pts += 50;
            // 종류 비교 조건에 따른 처리 경로 분기
            if (kind === "frame") delete row.frame.timeBase;
            // 자료 결과의 기대값 거짓 일치 확인
            expect(interactionData(row)).toBe(false);
        }
    );
    it("unknown type direction non-linkage", () => {
        // 사건 결과의 빈 값 확인
        expect(incidentLineage(fixture(), incidentFixture(), "action-1")).toBeNull();
    });
    it("immutable matching lineage link", () => {
        // 행 및 사건 입력 준비
        const row = fixture(),
            record = incidentFixture();
        // 행 동작 유형을 기존 항목 및 관측 식별자목록 자료로 설정
        row.actionType = { ...hypothesis("HOLDING_MOTION"), observationIds: [row.observationId] };
        // 행을 기존 항목 및 관측 식별자목록 자료로 설정
        row.direction = { ...hypothesis("A_TO_B"), observationIds: [row.observationId] };
        // 기록 동작목록 중 선택 항목 시작시각을 1000 값으로 설정
        record.actions[0]!.startMs = 1000;
        // 기록 행위자목록 중 선택 항목을 1개 항목 목록 값으로 설정
        record.actors[0]!.tracklets = [{ segmentId: "s1", continuityId: "0", trackId: "t1" }];
        // 기록 행위자목록 중 선택 항목을 1개 항목 목록 값으로 설정
        record.actors[1]!.tracklets = [{ segmentId: "s1", continuityId: "0", trackId: "t2" }];
        // 시험자료 시험용 응답본문 직렬화 결과 준비
        const before = JSON.stringify([row, record]);
        // 사건 결과의 후보 식별자 및 사건 식별자 및 동작 식별자 동작 1 자료의 필드 일치 확인
        expect(incidentLineage(row, record, "action-1")).toMatchObject({
            candidateId: row.candidateId,
            incidentId: record.incidentId,
            actionId: "action-1"
        });
        // 응답본문 직렬화 결과의 기대값 응답본문 직렬화 반환값 일치 확인
        expect(JSON.stringify([row, record])).toBe(before);
        // 기록 원본 해시를 지정 문자열 반복문자열 결과 값으로 설정
        record.sourceSha256 = "d".repeat(64);
        // 사건 결과의 빈 값 확인
        expect(incidentLineage(row, record, "action-1")).toBeNull();
    });
    it("Python v2 camera-compensated output contract", () => {
        // 순수 패닝 보정이 담긴 판본 2 관측 준비
        const row = fixtureV2();
        // 판본 2 계약 통과와 보정 속도 수렴 확인
        expect(interactionData(row)).toBe(true);
        expect(row.schemaVersion).toBe("interaction-observation-v2");
        expect(row.coordinateSpace).toBe("SOURCE_IMAGE_PIXELS_WITH_CAMERA_COMPENSATION");
        expect(row.method.id).toBe("interaction-image-measurements-v2");
        expect(row.measurements.participantASpeed.value).toBe(200);
        expect(row.measurements.participantACompensatedSpeed.state).toBe("MEASURED");
        expect(row.measurements.participantACompensatedSpeed.value).toBe(0);
    });
    it("Python v2 unknown camera compensation contract", () => {
        // 잔디 부족으로 카메라 보정이 불가한 판본 2 관측 준비
        const row = fixtureV2({ state: "UNKNOWN", reason: "LOW_GRASS_COVERAGE" });
        // 미확인 보정 측정의 계약 통과와 사유 보존 확인
        expect(interactionData(row)).toBe(true);
        expect(row.measurements.participantACompensatedSpeed.state).toBe("UNKNOWN");
        expect(row.measurements.participantACompensatedSpeed.value).toBeNull();
        expect(row.measurements.participantACompensatedSpeed.reasons).toEqual(["LOW_GRASS_COVERAGE"]);
    });
    it.each([
        "v2_with_v1_space",
        "v2_with_v1_method",
        "v2_with_v1_measurements",
        "v2_wrong_compensated_unit",
        "v2_negative_compensated",
        "v1_with_v2_space",
        "v1_with_v2_method",
        "v1_with_v2_measurements",
        "v1_schema_only",
        "proto_schema"
    ])("cross-version mismatch %s", (kind) => {
        // 판본별 정상 관측 준비
        const v1 = fixture();
        const v2 = fixtureV2();
        const row = kind.startsWith("v2_") ? v2 : v1;
        // 혼합 판본 변조 적용
        if (kind === "v2_with_v1_space") {
            row.coordinateSpace = "SOURCE_IMAGE_PIXELS_UNCOMPENSATED";
        }
        if (kind === "v2_with_v1_method") {
            row.method.id = "interaction-image-measurements-v1";
        }
        if (kind === "v2_with_v1_measurements") {
            delete row.measurements.participantACompensatedDisplacement;
            delete row.measurements.participantACompensatedSpeed;
            delete row.measurements.participantBCompensatedDisplacement;
            delete row.measurements.participantBCompensatedSpeed;
        }
        if (kind === "v2_wrong_compensated_unit") {
            row.measurements.participantACompensatedSpeed.unit = "px";
        }
        if (kind === "v2_negative_compensated") {
            row.measurements.participantACompensatedDisplacement.value = -1;
        }
        if (kind === "v1_with_v2_space") {
            row.coordinateSpace = "SOURCE_IMAGE_PIXELS_WITH_CAMERA_COMPENSATION";
        }
        if (kind === "v1_with_v2_method") {
            row.method.id = "interaction-image-measurements-v2";
        }
        if (kind === "v1_with_v2_measurements") {
            row.measurements.participantACompensatedDisplacement =
                v2.measurements.participantACompensatedDisplacement;
            row.measurements.participantACompensatedSpeed =
                v2.measurements.participantACompensatedSpeed;
            row.measurements.participantBCompensatedDisplacement =
                v2.measurements.participantBCompensatedDisplacement;
            row.measurements.participantBCompensatedSpeed =
                v2.measurements.participantBCompensatedSpeed;
        }
        if (kind === "v1_schema_only") {
            row.schemaVersion = "interaction-observation-v2";
        }
        if (kind === "proto_schema") {
            row.schemaVersion = "toString";
        }
        // 혼합 판본 거부 확인
        expect(interactionData(row)).toBe(false);
    });

    it("accepts v4 worker pitch meter observations across Python and TypeScript schemas", () => {
        const row = JSON.parse(
            execFileSync(
                python(),
                [
                    "-c",
                    `
import json
from fixtures.interaction import frame
from replay_video.domain.interactions import InteractionObservations
engine = InteractionObservations('a'*64, compensated=True, rich=True, pitch=True)
first = frame(0)
first['pitch'] = {'status': 'CALIBRATED', 'reprojErrorPx': 2.1, 'i2w': [[0.1,0,0],[0,0.1,0],[0,0,1]]}
engine.update(first, 's1')
second = frame(100, shift=20)
second['camera'] = {'state': 'MEASURED', 'fromTimestampMs': 0, 'affine': [1.0,0.0,20.0,0.0,1.0,0.0]}
second['pitch'] = {'status': 'CALIBRATED', 'reprojErrorPx': 2.3, 'i2w': [[0.1,0,0],[0,0.1,0],[0,0,1]]}
row = engine.update(second, 's1')[0]
row['upstream'] = {'artifactSha256':'b'*64,'lineNumber':3,'rowSha256':'c'*64}
print(json.dumps(row))
`
                ],
                {
                    env: {
                        ...process.env,
                        PYTHONPATH: ["apps/video-worker/src", "apps/video-worker/tests"]
                            .map((path) => resolve(path))
                            .join(delimiter)
                    },
                    encoding: "utf8"
                }
            )
        );
        expect(row.schemaVersion).toBe("interaction-observation-v4");
        expect(row.measurements.pitchFootDistanceM.unit).toBe("m");
        expect(row.measurements.penaltyBoxMarginM.state).toBe("MEASURED");
        expect(interactionData(row)).toBe(true);
    });
});
