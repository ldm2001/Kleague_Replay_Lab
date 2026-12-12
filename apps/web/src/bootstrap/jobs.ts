// 분석 처리 유스케이스와 저장소 계약 가져옴
import {
    jobLease,
    evidence as evidenceCase,
    progress as progressCase,
    result as resultCase
} from "@replay/application";
// 저장소와 외부 기능 구현 가져옴
import { hash, jobStore, secret } from "@replay/adapters";
// 영상 작업의 임대와 결과 처리 계약 가져옴
import type { JobApiDependencies } from "../apis/job";
// 원본과 증거 파일 저장 기능 가져옴
import { storage } from "./storage";
// 프로세스 공용 설정과 시계 및 데이터베이스 연결 가져옴
import { clock, env, pool } from "./runtime";

// 요청마다 재생성하지 않을 의존 객체 보관 위치 마련
let cached: JobApiDependencies | undefined;

// 작업 임대 시간 조회
const lease = (): number => {
    // 설정한 임대 시간을 읽고 미지정 시 기본 30초 적용
    const value = Number(process.env.WORKER_LEASE_MS ?? 30_000);
    // 임대 기간이 양의 안전한 정수인지 확인
    if (!Number.isSafeInteger(value) || value <= 0) {
        // 잘못된 임대 시간 설정을 오류로 전달
        throw new Error("WORKER_LEASE_MS is invalid");
    }
    // 검증된 작업 임대 기간 반환
    return value;
};

// 작업 의존성 조립
export const jobs = (): JobApiDependencies => {
    // 기존 의존성 조회
    if (cached) return cached;
    // 프로세스 공용 데이터베이스 연결 조회
    const database = pool();
    // 작업 저장소 생성
    const repository = jobStore(database);
    // 객체 저장소 생성
    const source = storage();
    // 해시 어댑터 생성
    const hasher = hash();
    // 작업 선점 유스케이스 생성
    const operation = jobLease({
        clock,
        hasher,
        repository,
        secret: secret(),
        source,
        leaseMs: lease()
    });
    // 진행 유스케이스 생성
    const state = progressCase({ clock, hasher, repository, leaseMs: lease() });
    // 작업 결과 유스케이스 생성
    const result = resultCase({
        clock,
        hasher,
        repository,
        storage: source,
        privateStorage: source,
        // 일시 장애 재대기를 작업자 소실 뒤 임대 만료 재선점과 같은 간격으로 맞춘 대기 시간
        retryMs: lease(),
        // 원본 예외와 비밀값을 제외한 내부 실패 단계 기록
        diagnostic: ({ stage, jobId, jobRevision }) => {
            // 명시적으로 허용한 작업 메타데이터만 서버 로그 기록
            console.error("job-result-failure", { stage, jobId, jobRevision });
        }
    });
    // 증거 업로드 권한 유스케이스 생성
    const evidence = evidenceCase({ clock, hasher, repository, storage: source });
    // 작업 의존성 저장
    cached = { key: env("WORKER_AUTH_TOKEN"), lease: operation, progress: state, result, evidence };
    // 작업 의존성 반환
    return cached;
};
