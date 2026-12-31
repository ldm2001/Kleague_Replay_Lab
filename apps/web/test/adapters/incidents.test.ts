// 비공개 사건 저장 어댑터의 잠금 조회와 쓰기 전 전체 검증 테스트
import { describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { incidentQuery, incidentRows } from "../../src/adapters/incidents";
import { declaredMatch, planContext, privateBatch } from "../fixtures/private";

// 선언 경기와 같은 경기와 적용 규정 판본을 담은 잠금 조회 행
const locked = {
    match_id: "fixture-match",
    match_date: "2026-01-01",
    competition: "fixture",
    season: "fixture",
    ifab_edition: "2025-26"
};

// 실행된 질의를 기록하고 잠금 조회와 관측 저장 결과를 흉내 내는 트랜잭션 생성
const transaction = (options: Readonly<{ locked: boolean; saved: boolean }>) => {
    // 실행 질의 목록
    const queries: ReturnType<PgDialect["sqlToQuery"]>[] = [];
    // 질의 종류별 결과를 돌려주는 실행 모의객체
    const execute = vi.fn(async (statement: SQL) => {
        // 실행 질의 문자열과 인자 변환
        const query = new PgDialect().sqlToQuery(statement);
        // 실행 질의 기록
        queries.push(query);
        // 규정 문맥 잠금 조회 결과 반환
        if (query.sql.includes("for share of m, r")) return options.locked ? [locked] : [];
        // 관측 저장 결과 반환
        if (query.sql.includes("insert into analysis_incident_observations")) {
            return options.saved ? [{ id: "observation" }] : [];
        }
        // 그 밖의 질의 결과 없음 반환
        return [];
    });
    // 저장 경계가 요구하는 트랜잭션 형태로 맞춘 실행 모의객체
    const handle = { execute } as unknown as Parameters<typeof incidentRows>[0];
    return { queries, execute, handle };
};

// 결과 저장 트랜잭션이 전달하는 저장 문맥
const context = {
    ...planContext,
    analysisId: "analysis",
    jobId: "job",
    jobRevision: 1,
    now: "2026-09-29T00:00:00.000Z",
    expiresAt: "2026-10-29T00:00:00.000Z"
};

describe("private incident rows", () => {
    it("locked match observation record persistence", async () => {
        // 검증 경기를 선언한 잡기 사건 배치 생성
        const batch = await privateBatch(true, declaredMatch);
        // 잠금 조회와 관측 저장이 성공하는 트랜잭션 생성
        const database = transaction({ locked: true, saved: true });

        // 저장 실행
        await incidentRows(database.handle, batch, context);

        // 잠금 조회 후 관측과 사건 순서로 저장됨 확인
        expect(database.queries.map((query) => query.sql.match(/for share of m, r|insert into \w+/)?.[0])).toEqual([
            "for share of m, r",
            "insert into analysis_incident_observations",
            "insert into analysis_incident_records"
        ]);
        // 사건 행이 방금 저장한 관측 행에 연결되고 승인 사실이 서버 계산값임 확인
        expect(database.queries[2]!.params).toEqual(expect.arrayContaining(["observation", "[]"]));
    });

    it("early row validation", async () => {
        // 유형별 사건 없는 배치 생성
        const batch = await privateBatch(false);
        // 모든 질의가 성공하는 트랜잭션 생성
        const database = transaction({ locked: true, saved: true });

        // 첫 행은 유효하고 둘째 행이 중복인 배치 거부 확인
        await expect(
            incidentRows(database.handle, { ...batch, rows: [batch.rows[0]!, batch.rows[0]!] }, context)
        ).rejects.toThrow("INCIDENT_ROW_INVALID");
        // 유효한 첫 행도 저장하지 않음 확인
        expect(database.execute).not.toHaveBeenCalled();
    });

    it("late verified row failure rollback", async () => {
        // 검증 경기를 선언한 잡기 사건 배치 생성
        const batch = await privateBatch(true, declaredMatch);
        // 모든 질의가 성공하는 트랜잭션 생성
        const database = transaction({ locked: true, saved: true });
        // 첫 행 읽음
        const row = batch.rows[0]!;

        // 둘째 행 계보가 바뀐 배치 거부 확인
        await expect(
            incidentRows(
                database.handle,
                { ...batch, rows: [row, { ...row, observationSha256: "0".repeat(64) }] },
                context
            )
        ).rejects.toThrow("INCIDENT_ROW_INVALID");
        // 잠금 조회 한 번 외에 쓰기가 없음 확인
        expect(database.queries.map((query) => query.sql.includes("for share of m, r"))).toEqual([true]);
    });

    it("unlocked match verified record rejection", async () => {
        // 검증 경기를 선언한 잡기 사건 배치 생성
        const batch = await privateBatch(true, declaredMatch);
        // 잠금 조회 결과가 없는 트랜잭션 생성
        const database = transaction({ locked: false, saved: true });

        // 현재 검증 경기 부재 거부 확인
        await expect(incidentRows(database.handle, batch, context)).rejects.toThrow("INCIDENT_RULE_CONTEXT_CHANGED");
        // 잠금 조회 외에 쓰기가 없음 확인
        expect(database.execute).toHaveBeenCalledOnce();
    });

    it("empty observation insert cancellation", async () => {
        // 검증 경기를 선언한 잡기 사건 배치 생성
        const batch = await privateBatch(true, declaredMatch);
        // 관측 저장 결과가 비어 있는 트랜잭션 생성
        const database = transaction({ locked: true, saved: false });

        // 관측 저장 실패 거부 확인
        await expect(incidentRows(database.handle, batch, context)).rejects.toThrow("INCIDENT_ROW_NOT_SAVED");
        // 사건 행 저장이 실행되지 않음 확인
        expect(database.queries.some((query) => query.sql.includes("insert into analysis_incident_records"))).toBe(
            false
        );
    });

    it("incidentQuery paginates distinct observations before 1:N record join", async () => {
        // 실행된 질의 기록 목록
        const queries: ReturnType<PgDialect["sqlToQuery"]>[] = [];
        // 1:N 관측-사건 결합 결과 반환 모의 데이터베이스 준비
        const joinedRows = [
            { id: "00000000-0000-4000-8000-000000000001", record: { incidentId: "r1" } },
            { id: "00000000-0000-4000-8000-000000000002", record: { incidentId: "r2a" } },
            { id: "00000000-0000-4000-8000-000000000002", record: { incidentId: "r2b" } },
            { id: "00000000-0000-4000-8000-000000000003", record: { incidentId: "r3" } }
        ];
        const db = {
            db: {
                transaction: async (operation: (tx: unknown) => unknown) =>
                    operation({
                        execute: async (statement: SQL) => {
                            const query = new PgDialect().sqlToQuery(statement);
                            queries.push(query);
                            if (queries.length === 1) return [{ id: "analysis" }];
                            return joinedRows;
                        }
                    })
            }
        } as unknown as Parameters<typeof incidentQuery>[0];

        const page = await incidentQuery(
            db,
            {
                analysisId: "11111111-1111-4111-8111-111111111111",
                anonymousSessionId: "22222222-2222-4222-8222-222222222222",
                after: null,
                limit: 2
            },
            "2026-09-29T00:00:00.000Z"
        );

        // 별도 CTE로 관측 먼저 페이지네이션 후 레코드 후조인 SQL 확인
        expect(queries[1]?.sql).toMatch(/with\s+paged\s+as/i);
        expect(queries[1]?.sql).toMatch(/from\s+paged[\s\S]*left join analysis_incident_records/i);
        // 2개 관측 경계에서 o2의 둘째 사건 r2b가 누락되지 않고 모두 반환됨 확인
        expect(page).toEqual({
            schemaVersion: "private-incidents-v1",
            rows: joinedRows.slice(0, 3),
            next: "00000000-0000-4000-8000-000000000002"
        });
    });

    it("incidentQuery returns null cursor when all joined rows belong within limit observations", async () => {
        // 관측 2건이 각각 2개 사건을 가져 총 4행이지만 다음 페이지가 없는 사례
        const joinedRows = [
            { id: "00000000-0000-4000-8000-000000000001", record: { incidentId: "r1a" } },
            { id: "00000000-0000-4000-8000-000000000001", record: { incidentId: "r1b" } },
            { id: "00000000-0000-4000-8000-000000000002", record: { incidentId: "r2a" } },
            { id: "00000000-0000-4000-8000-000000000002", record: { incidentId: "r2b" } }
        ];
        let step = 0;
        const db = {
            db: {
                transaction: async (operation: (tx: unknown) => unknown) =>
                    operation({
                        execute: async () => {
                            step += 1;
                            return step === 1 ? [{ id: "analysis" }] : joinedRows;
                        }
                    })
            }
        } as unknown as Parameters<typeof incidentQuery>[0];

        const page = await incidentQuery(
            db,
            {
                analysisId: "11111111-1111-4111-8111-111111111111",
                anonymousSessionId: "22222222-2222-4222-8222-222222222222",
                after: null,
                limit: 2
            },
            "2026-09-29T00:00:00.000Z"
        );

        // 관측 수 이하일 때 모든 결합 행을 보존하고 다음 커서는 빈 값 반환 확인
        expect(page).toEqual({
            schemaVersion: "private-incidents-v1",
            rows: joinedRows,
            next: null
        });
    });
});
