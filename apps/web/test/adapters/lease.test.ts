// 작업 임대 보유 조각과 판정 및 거절 분류 단위 테스트
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import {
    expiredLease,
    heldLease,
    mismatch,
    openLease,
    outcome,
    refusal,
    validLease,
    type Holder,
    type LeaseRow
} from "../../src/adapters/job/lease";

// 기준 시각과 직전 및 직후 경계 시각 상수
const NOW = "2026-09-05T00:00:00.000Z";
const BEFORE = "2026-09-04T23:59:59.999Z";
const AFTER = "2026-09-05T00:00:00.001Z";

// 기준 작업자 임대 명령 값
const holder: Holder = {
    jobRevision: 2,
    workerId: "worker-1",
    leaseTokenHash: Uint8Array.from([1, 2, 3, 4])
};

// 기준 작업자가 보유한 유효 작업 행
const activeRow: LeaseRow = {
    status: "PROCESSING",
    job_revision: 2,
    lease_owner: "worker-1",
    lease_token_hash: Buffer.from([1, 2, 3, 4]),
    lease_until: AFTER
};

// SQL 조각을 실행 문자열과 바인딩 인자로 변환
const compiled = (statement: SQL) => new PgDialect().sqlToQuery(statement);

describe("job lease policy", () => {
    it("openLease SQL fragment and parameter", () => {
        // 기한 조각 컴파일 결과 확인
        const query = compiled(openLease(NOW));

        expect(query.sql).toBe("(job.lease_until > $1)");
        expect(query.params).toEqual([NOW]);
    });

    it("heldLease SQL fragment and Buffer token parameter", () => {
        // 보유 조각 컴파일 결과 확인
        const query = compiled(heldLease(holder, NOW));

        expect(query.sql).toContain("job.status = 'PROCESSING'");
        expect(query.sql).toContain("job.job_revision = $1");
        expect(query.sql).toContain("job.lease_owner = $2");
        expect(query.sql).toContain("job.lease_token_hash = $3");
        expect(query.sql).toContain("(job.lease_until > $4)");
        expect(query.params).toEqual([2, "worker-1", Buffer.from([1, 2, 3, 4]), NOW]);
        expect(Buffer.isBuffer(query.params[2])).toBe(true);
    });

    it("expiredLease SQL strict complement of openLease", () => {
        // 만료 조각이 기한 조각의 여집합으로 구성됨 확인
        const query = compiled(expiredLease(NOW));

        expect(query.sql).toBe("(job.status = 'PROCESSING' and not (job.lease_until > $1))");
        expect(query.params).toEqual([NOW]);
    });

    it.each([
        { label: "ISO string now", row: activeRow, now: NOW, expected: true },
        { label: "Date object now", row: activeRow, now: new Date(NOW), expected: true },
        { label: "epoch number now", row: activeRow, now: Date.parse(NOW), expected: true },
        {
            label: "Uint8Array row token",
            row: { ...activeRow, lease_token_hash: Uint8Array.from([1, 2, 3, 4]) },
            now: NOW,
            expected: true
        },
        {
            label: "Postgres timestamptz string format",
            row: { ...activeRow, lease_until: "2026-09-05 00:01:00+00" },
            now: NOW,
            expected: true
        },
        {
            label: "exact boundary lease_until equals now",
            row: { ...activeRow, lease_until: NOW },
            now: NOW,
            expected: false
        },
        {
            label: "expired by 1ms",
            row: { ...activeRow, lease_until: BEFORE },
            now: NOW,
            expected: false
        },
        {
            label: "QUEUED status",
            row: { ...activeRow, status: "QUEUED" },
            now: NOW,
            expected: false
        },
        {
            label: "SUCCEEDED status",
            row: { ...activeRow, status: "SUCCEEDED" },
            now: NOW,
            expected: false
        },
        {
            label: "FAILED status",
            row: { ...activeRow, status: "FAILED" },
            now: NOW,
            expected: false
        },
        {
            label: "revision mismatch",
            row: { ...activeRow, job_revision: 1 },
            now: NOW,
            expected: false
        },
        {
            label: "owner mismatch",
            row: { ...activeRow, lease_owner: "worker-2" },
            now: NOW,
            expected: false
        },
        {
            label: "null owner",
            row: { ...activeRow, lease_owner: null },
            now: NOW,
            expected: false
        },
        {
            label: "token byte mismatch",
            row: { ...activeRow, lease_token_hash: Buffer.from([1, 2, 3, 5]) },
            now: NOW,
            expected: false
        },
        {
            label: "token length mismatch",
            row: { ...activeRow, lease_token_hash: Buffer.from([1, 2, 3]) },
            now: NOW,
            expected: false
        },
        {
            label: "null token",
            row: { ...activeRow, lease_token_hash: null },
            now: NOW,
            expected: false
        },
        {
            label: "null lease_until",
            row: { ...activeRow, lease_until: null },
            now: NOW,
            expected: false
        },
        {
            label: "unparseable lease_until",
            row: { ...activeRow, lease_until: "not-a-timestamp" },
            now: NOW,
            expected: false
        },
        {
            label: "empty lease_until",
            row: { ...activeRow, lease_until: "" },
            now: NOW,
            expected: false
        },
        {
            label: "unparseable string now",
            row: activeRow,
            now: "not-a-timestamp",
            expected: false
        },
        {
            label: "invalid Date now",
            row: activeRow,
            now: new Date("invalid"),
            expected: false
        },
        {
            label: "NaN epoch now",
            row: activeRow,
            now: Number.NaN,
            expected: false
        },
        {
            label: "infinite epoch now",
            row: activeRow,
            now: Number.POSITIVE_INFINITY,
            expected: false
        }
    ])("validLease $label", ({ row, now, expected }) => {
        // 조건별 임대 보유 판정 결과 일치 확인
        expect(validLease(row, holder, now)).toBe(expected);
    });

    it.each([
        { status: null, expected: { kind: "NOT_FOUND" } },
        { status: "PROCESSING", expected: { kind: "STALE_LEASE" } },
        { status: "QUEUED", expected: { kind: "ALREADY_FINISHED" } },
        { status: "SUCCEEDED", expected: { kind: "ALREADY_FINISHED" } },
        { status: "FAILED", expected: { kind: "ALREADY_FINISHED" } }
    ])("mismatch $status", ({ status, expected }) => {
        // 상태별 거절 분류 결과 일치 확인
        expect(mismatch(status)).toEqual(expected);
    });

    it.each([
        { rows: [], expected: { kind: "NOT_FOUND" } },
        { rows: [{ status: "PROCESSING" }], expected: { kind: "STALE_LEASE" } },
        { rows: [{ status: "QUEUED" }], expected: { kind: "ALREADY_FINISHED" } },
        { rows: [{ status: "SUCCEEDED" }], expected: { kind: "ALREADY_FINISHED" } },
        { rows: [{ status: "FAILED" }], expected: { kind: "ALREADY_FINISHED" } }
    ])("refusal query classification $expected.kind", async ({ rows, expected }) => {
        // 실행된 질의 기록 목록
        const queries: ReturnType<PgDialect["sqlToQuery"]>[] = [];
        // 상태 조회를 흉내 내는 실행 모의객체
        const executor = {
            execute: async (statement: SQL) => {
                queries.push(compiled(statement));
                return rows;
            }
        } as unknown as Parameters<typeof refusal>[0];

        // 상태 조회 결과에 따른 거절 분류 확인
        await expect(refusal(executor, "job-1")).resolves.toEqual(expected);
        expect(queries).toHaveLength(1);
        expect(queries[0]?.sql).toContain("select status from processing_jobs where id = $1 limit 1");
        expect(queries[0]?.params).toEqual(["job-1"]);
    });

    it.each([
        {
            facts: { status: "PROCESSING", held: true, written: true },
            expected: { kind: "ACCEPTED" }
        },
        {
            facts: { status: null, held: false, written: false },
            expected: { kind: "NOT_FOUND" }
        },
        {
            facts: { status: "PROCESSING", held: false, written: false },
            expected: { kind: "STALE_LEASE" }
        },
        {
            facts: { status: "QUEUED", held: false, written: false },
            expected: { kind: "ALREADY_FINISHED" }
        },
        {
            facts: { status: "SUCCEEDED", held: false, written: false },
            expected: { kind: "ALREADY_FINISHED" }
        },
        {
            facts: { status: "FAILED", held: false, written: false },
            expected: { kind: "ALREADY_FINISHED" }
        }
    ])("outcome classification $expected.kind", ({ facts, expected }) => {
        // 일관된 보유와 쓰기 사실의 판정 결과 확인
        expect(outcome(facts)).toEqual(expected);
    });

    it.each([
        { label: "held without write", facts: { status: "PROCESSING", held: true, written: false } },
        { label: "write without held", facts: { status: "PROCESSING", held: false, written: true } },
        { label: "write on missing job", facts: { status: null, held: false, written: true } },
        { label: "held on finished job without write", facts: { status: "SUCCEEDED", held: true, written: false } },
        { label: "empty result row", facts: undefined },
        { label: "legacy conclusion row", facts: { kind: "ACCEPTED" } as unknown as undefined }
    ])("outcome invariant violation throws on $label", ({ facts }) => {
        // 보유와 쓰기 불변식 위반이나 누락 사실이 예외로 차단됨 확인
        expect(() => outcome(facts)).toThrow();
    });
});
