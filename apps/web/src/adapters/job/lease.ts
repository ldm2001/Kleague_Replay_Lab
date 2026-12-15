// 저장소 질의 생성 기능 가져옴
import { sql } from "drizzle-orm";
// 트랜잭션과 저장소 질의 실행 계약 가져옴
import type { Executor } from "./connection";

// 임대 보유 판정에 필요한 작업자 명령 값 정의
export type Holder = Readonly<{
    // 재실행 이전 요청을 구분하는 작업 판본
    jobRevision: number;
    // 작업을 수행하는 실행자의 식별자
    workerId: string;
    // 작업 임대 권한 비교용 토큰 해시
    leaseTokenHash: Uint8Array;
}>;

// 임대 보유 판정에 필요한 저장 작업 행 정의
export type LeaseRow = Readonly<{
    // 작업 처리 상태
    status: string;
    // 재실행 이전 요청을 구분하는 작업 판본
    job_revision: number;
    // 현재 작업을 임대한 작업자 식별자
    lease_owner: string | null;
    // 작업 임대 권한 비교용 토큰 해시
    lease_token_hash: Uint8Array | null;
    // 현재 작업 임대의 유효 기한
    lease_until: string | null;
}>;

// 임대 불일치 또는 작업 상태에 따른 거절 결과 정의
export type Refusal = Readonly<{ kind: "NOT_FOUND" | "STALE_LEASE" | "ALREADY_FINISHED" }>;

// 결과 저장 문장의 최종 접수 또는 거절 결과 정의
export type Outcome = Readonly<{ kind: "ACCEPTED" }> | Refusal;

// 결과 저장 문장이 돌려준 작업 상태와 보유 및 쓰기 사실 정의
export type Facts = Readonly<{
    // 대상 작업의 잠근 상태이며 행이 없으면 빈 값
    status: string | null;
    // 대상 작업이 현재 작업자의 유효 임대였는지 여부
    held: boolean;
    // 결과 저장 문장이 필수 쓰기를 완료했는지 여부
    written: boolean;
}>;

// 시각 문자열이나 날짜 값을 밀리초 숫자로 변환
function epoch(value: string | number | Date): number {
    // 숫자 시각은 그대로 반환하고 날짜와 문자열은 밀리초로 변환
    if (typeof value === "number") return value;
    // 날짜 객체와 시각 문자열을 밀리초 숫자로 변환
    return value instanceof Date ? value.getTime() : new Date(value).getTime();
}

// job 별칭으로 연결한 작업의 기준 시각 임대 기한 조건 생성
export const openLease = (now: string) => sql`(job.lease_until > ${now})`;

// job 별칭으로 연결한 작업을 현재 작업자가 기준 시각에 보유하는지 조건 생성
export const heldLease = (holder: Holder, now: string) => sql`(
    job.status = 'PROCESSING'
    and job.job_revision = ${holder.jobRevision}
    and job.lease_owner = ${holder.workerId}
    and job.lease_token_hash = ${Buffer.from(holder.leaseTokenHash)}
    and ${openLease(now)}
)`;

// job 별칭으로 연결한 처리 중 작업의 임대 만료 조건을 보유 기한의 여집합으로 생성
export const expiredLease = (now: string) =>
    sql`(job.status = 'PROCESSING' and not ${openLease(now)})`;

// 저장 작업 행이 기준 시각에 현재 작업자의 유효한 임대인지 판정
export function validLease(
    row: LeaseRow,
    holder: Holder,
    now: string | number | Date
): boolean {
    // 처리 상태와 판본 및 소유자와 필수 임대 열 일치 확인
    if (
        row.status !== "PROCESSING" ||
        row.job_revision !== holder.jobRevision ||
        row.lease_owner !== holder.workerId ||
        row.lease_token_hash === null ||
        row.lease_until === null
    ) {
        // 임대 기본 조건 불일치 반환
        return false;
    }
    // 임대 토큰 해시 바이트 일치 확인
    if (Buffer.compare(row.lease_token_hash, holder.leaseTokenHash) !== 0) return false;
    // 임대 기한과 기준 시각을 밀리초로 해석
    const until = epoch(row.lease_until);
    const at = epoch(now);
    // 해석 불가 시각은 거절하고 기한이 기준 시각보다 뒤인 경우만 참 반환
    return Number.isFinite(until) && Number.isFinite(at) && until > at;
}

// 작업 행 존재 여부와 상태에 따라 임대 불일치 거절 분류 반환
export function mismatch(status: string | null): Refusal {
    // 작업 행이 없으면 부재 결과 반환
    if (status === null) return { kind: "NOT_FOUND" };
    // 처리 중 작업의 불일치는 임대 상실로 그 밖 상태는 종료 상태로 분류
    return status === "PROCESSING" ? { kind: "STALE_LEASE" } : { kind: "ALREADY_FINISHED" };
}

// 작업 상태를 조회해 임대 불일치 거절 분류 반환
export async function refusal(executor: Executor, jobId: string): Promise<Refusal> {
    // 작업 행의 현재 상태 조회
    const rows = await executor.execute(sql`
        select status from processing_jobs where id = ${jobId} limit 1
    `);
    // 저장소 조회 목록에서 첫 번째 행의 상태 읽음
    const [row] = rows as unknown as Array<{ status: string }>;
    // 상태에 따른 거절 분류 반환
    return mismatch(row?.status ?? null);
}

// 결과 저장 문장의 보유와 쓰기 사실을 검증해 접수 또는 거절 분류 반환
export function outcome(facts: Facts | undefined): Outcome {
    // 사실 행이 비었거나 형식이 불완전하면 커밋된 쓰기를 가리지 않도록 예외로 되돌림
    if (
        !facts ||
        typeof facts.held !== "boolean" ||
        typeof facts.written !== "boolean" ||
        (facts.status !== null && typeof facts.status !== "string")
    ) {
        // 불완전한 결과 사실을 예외로 차단
        throw new Error("Job result statement returned incomplete facts");
    }
    // 유효 임대를 보유하고 필수 쓰기를 마친 경우만 접수 반환
    if (facts.held && facts.written) return { kind: "ACCEPTED" };
    // 임대를 보유하지 않았고 쓰기도 없는 경우만 상태에 따른 거절 분류 반환
    if (!facts.held && !facts.written) return mismatch(facts.status);
    // 보유 여부와 쓰기 여부가 어긋난 상태를 예외로 되돌림
    throw new Error("Job result lease ownership and write facts diverged");
}
