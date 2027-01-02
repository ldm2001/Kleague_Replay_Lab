// 업로드 단계 값 정의
export type Phase =
    | "idle"
    | "selected"
    | "uploading"
    | "completing"
    | "validating"
    | "analyzing"
    | "enriching"
    | "completed"
    | "error";

// 단계별 안내 문구 표 정의
export const message: Record<Phase, string> = {
    // 파일 선택 대기 상태의 안내 문구 연결
    idle: "영상 파일을 선택해 주세요",
    // 선택 영상 확인 상태의 안내 문구 연결
    selected: "선택한 영상을 확인해 주세요",
    // 영상 전송 상태의 안내 문구 연결
    uploading: "영상 업로드 중",
    // 업로드 완료 확인 상태의 안내 문구 연결
    completing: "업로드 확인 중",
    // 서버 영상 검증 상태의 안내 문구 연결
    validating: "영상 검증 중",
    // 후보 분석 상태의 안내 문구 연결
    analyzing: "장면 구간 분석 중",
    // 정밀 관절·피치·반칙 보강 분석 상태의 안내 문구 연결
    enriching: "정밀 관절·피치·반칙 분석 중",
    // 전체 분석 완료 상태의 안내 문구 연결
    completed: "분석 완료",
    // 업로드 실패 시 재시도 안내 문구 연결
    error: "업로드를 다시 시도해 주세요",
};

// 분석 단계별 진행 안내 문구 표 정의
export const stageLabel: Readonly<Record<string, string>> = {
    // 분석 작업 대기 상태 안내
    QUEUED: "분석 대기 중",
    // 영상 샷 구간 분할 단계 안내
    SEGMENTING: "장면 구간 나누는 중",
    // 주요 화면 변화 후보 탐색 단계 안내
    DETECTING: "경기장 주요 구간 찾는 중",
    // 후보 구간 관측 및 음향 분석 단계 안내
    EXTRACTING_FACTS: "1단계 장면 탐색 중",
    // 후보별 증거 프레임과 클립 생성 단계 안내
    BUILDING_EVIDENCE: "1단계 구간 정리 중",
};

// 1단계 진행률의 통합 구간 환산 계산
export const stagePercent = (raw: number): number => {
    // 백분율 입력 범위 제한
    const bounded = Math.max(0, Math.min(100, Math.round(raw || 0)));
    // 1단계 구간을 십에서 사십오 퍼센트로 매핑
    return Math.min(45, 10 + Math.round(bounded * 0.35));
};

// 2단계 정밀 분석 진행률의 통합 구간 환산 계산
export const enrichPercent = (raw: number): number => {
    // 백분율 입력 범위 제한
    const bounded = Math.max(0, Math.min(100, Math.round(raw || 0)));
    // 2단계 구간을 사십오에서 구십구 퍼센트로 매핑
    return Math.min(99, 45 + Math.round(bounded * 0.54));
};

// 2단계 정밀 분석 세부 안내 문구 선택
export const enrichLabel = (stage: string | undefined, raw: number): string => {
    // 최종 클립 정리 단계 문구 반환
    if (stage === "BUILDING_EVIDENCE") return "최종 결과 클립 정리 중";
    // 핫스팟 정밀 관절·피치·반칙 추론 단계 문구 반환
    if (raw >= 30) return "정밀 관절·피치·반칙 분석 중";
    // 그라운드 충돌 히트맵 탐색 단계 문구 반환
    if (raw >= 15) return "그라운드 충돌 히트맵 탐색 중";
    // 정밀 분석 초기 준비 문구 반환
    return "정밀 반칙 분석 준비 중";
};

// 현재 업로드 또는 분석 단계의 안내 문구 구성
export const statusText = (
    phase: Phase,
    stage: string | undefined,
    percent: number,
    rawPercent: number
): string => {
    // 영상 전송 중에는 진행 백분율 병기
    if (phase === "uploading") {
        return percent > 0 ? `${message.uploading} · ${percent}%` : message.uploading;
    }
    // 1단계 장면 탐색 중에는 서버 작업 단계와 통합 진행 백분율 병기
    if (phase === "analyzing") {
        // 서버가 전달한 분석 단계에 대응하는 안내 문구 조회
        const label =
            stage && Object.hasOwn(stageLabel, stage) ? stageLabel[stage]! : message.analyzing;
        // 대기 단계는 백분율 없이 표시하고 실행 단계는 진행률 함께 표시
        return stage === "QUEUED" ? label : `${label} · ${percent}%`;
    }
    // 2단계 정밀 분석 중에는 세부 단계 문구와 통합 진행 백분율 병기
    if (phase === "enriching") {
        return `${enrichLabel(stage, rawPercent)} · ${percent}%`;
    }
    // 나머지 단계는 고정 안내 문구 반환
    return message[phase];
};

// 바이트 파일 크기 표시 문자열 계산
export const size = (bytes: number): string => {
    // 바이트 단위 파일 크기 표시
    if (bytes < 1024) return `${bytes} B`;
    // 메가바이트보다 작은 파일 크기를 킬로바이트로 반환
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    // 큰 파일 크기를 소수점 한 자리 메가바이트 문구로 반환
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

// 확장자별 기본 영상 형식 표 정의
export const extensionMime: Readonly<Record<string, string>> = {
    // 엠피포 기본 형식 연결
    mp4: "video/mp4",
    // 퀵타임 기본 형식 연결
    mov: "video/quicktime",
    // 웹엠 기본 형식 연결
    webm: "video/webm",
};

// 빈 파일 형식의 확장자 기반 기본 미디어 형식 반환
export const mimeType = (file: File): string => {
    // 브라우저가 전달한 형식이 있으면 그대로 반환
    if (file.type) return file.type;
    // 파일 이름의 마지막 확장자 추출
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    // 지원하는 확장자의 기본 형식 반환
    return Object.hasOwn(extensionMime, ext) ? extensionMime[ext]! : "";
};

// API와 검증 오류 코드별 안내 문구 표 정의
export const errorReasons: Readonly<Record<string, string>> = {
    // 파일 크기 초과 안내 연결
    INVALID_SIZE: "영상 파일 크기가 허용 한도를 초과했습니다",
    // 지원하지 않는 형식 안내 연결
    UNSUPPORTED_CONTENT_TYPE: "지원하지 않는 영상 형식입니다 (MP4 · MOV · WEBM)",
    // 이용 권한 미확인 안내 연결
    RIGHTS_NOT_CONFIRMED: "영상 이용 권한 확인 후 업로드를 진행해 주세요",
    // 익명 세션 만료 안내 연결
    SESSION_UNAVAILABLE: "세션이 만료되었습니다 · 페이지를 새로고침한 뒤 다시 시도해 주세요",
    // 인증 만료 안내 연결
    UNAUTHORIZED: "세션이 만료되었습니다 · 페이지를 새로고침한 뒤 다시 시도해 주세요",
    // 잘못된 입력 안내 연결
    INVALID_INPUT: "업로드 요청 형식이 올바르지 않습니다 · 파일을 다시 선택해 주세요",
    // 잘못된 요청 안내 연결
    INVALID_REQUEST: "업로드 요청 형식이 올바르지 않습니다 · 파일을 다시 선택해 주세요",
    // 업로드 기록 부재 안내 연결
    UPLOAD_NOT_FOUND: "업로드 기록을 찾을 수 없습니다 · 다시 시도해 주세요",
    // 업로드 전송 미완료 안내 연결
    UPLOAD_NOT_READY: "파일 전송이 아직 확인되지 않았습니다 · 다시 시도해 주세요",
    // 업로드 파일 검증 불일치 안내 연결
    UPLOAD_INVALID: "전송된 파일 크기나 형식이 일치하지 않습니다 · 다시 업로드해 주세요",
    // 중복 완료 안내 연결
    UPLOAD_ALREADY_COMPLETED: "이미 완료된 업로드입니다",
    // 파일 전송 실패 안내 연결
    "upload-failed": "영상 파일 전송에 실패했습니다 · 네트워크 상태를 확인해 주세요",
    // 파일 전송 취소 안내 연결
    "upload-aborted": "영상 업로드가 취소되었습니다",
    // 미디어 검사 실패 안내 연결
    "media-probe-failed": "손상되었거나 읽을 수 없는 영상 파일입니다 · 다른 파일을 선택해 주세요",
    // 영상 스트림 누락 안내 연결
    "video-stream-missing": "손상되었거나 지원하지 않는 영상 파일입니다 · 다른 파일을 선택해 주세요",
    // 영상 메타데이터 오류 안내 연결
    "video-metadata-invalid": "영상 메타데이터를 읽을 수 없습니다 · 다른 파일을 선택해 주세요",
    // 작업 자원 부족 안내 연결
    WORKER_RESOURCE_ERROR: "분석 서버 자원이 일시적으로 부족합니다 · 잠시 후 다시 시도해 주세요",
    // 작업 일시 오류 안내 연결
    WORKER_TRANSIENT_ERROR: "분석 중 일시 오류가 발생했습니다 · 잠시 후 다시 시도해 주세요",
    // 결과 저장 거부 안내 연결
    WORKER_RESULT_REJECTED: "분석 결과를 저장하지 못했습니다 · 잠시 후 다시 시도해 주세요",
};

// 사용자 안내 문구를 담는 업로드 오류 정의
export class UploadError extends Error {
    // 화면에 표시할 구체적 오류 안내
    readonly detail: string;

    // 코드와 화면 안내 문구로 오류 생성
    constructor(code: string, detail: string) {
        super(code);
        this.detail = detail;
    }
}

// 오류 코드와 HTTP 응답 상태로 구체적 안내 문구 선택
export const errorDetail = (
    code: string | null | undefined,
    status: number | undefined,
    fallback: string
): string => {
    // 정의된 코드에 대응하는 구체적 안내 우선 반환
    if (code && Object.hasOwn(errorReasons, code)) return errorReasons[code]!;
    // 크기 초과 상태 안내 반환
    if (status === 413) return errorReasons.INVALID_SIZE!;
    // 인증 만료 상태 안내 반환
    if (status === 401 || status === 403) return errorReasons.UNAUTHORIZED!;
    // 요청 한도 초과 상태 안내 반환
    if (status === 429) return "요청이 많습니다 · 잠시 후 다시 시도해 주세요";
    // 서버 일시 장애 상태 안내 반환
    if (status !== undefined && status >= 500) {
        return "서버 일시 오류가 발생했습니다 · 잠시 후 다시 시도해 주세요";
    }
    // 알 수 없는 오류는 단계별 기본 안내 반환
    return fallback;
};

// 객체 저장소 파일 전송
export const transfer = (
    url: string,
    file: File,
    contentType: string,
    progress: (value: number) => void,
    attach: (request: XMLHttpRequest) => void,
): Promise<void> => new Promise((resolve, reject) => {
    // 업로드 요청 생성
    const request = new XMLHttpRequest();
    // 요청 외부 참조 연결
    attach(request);
    // 저장소 업로드 주소 설정
    request.open("PUT", url);
    // 파일 미디어 타입 설정
    request.setRequestHeader("Content-Type", contentType);
    // 업로드 진행률 전달
    request.upload.onprogress = (event) => {
        // 총 전송량이 알려져 진행률을 계산할 수 있는지 확인
        if (event.lengthComputable && event.total > 0) {
            // 전송 바이트 비율을 백분율로 바꾸고 최대 백으로 제한
            progress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
        }
    };
    // 업로드 응답 처리
    request.onload = () => {
        // 성공 응답은 전송 약속을 완료하고 나머지는 실패로 전환
        if (request.status >= 200 && request.status < 300) resolve();
        else reject(new Error("upload-failed"));
    };
    // 업로드 오류 처리
    request.onerror = () => reject(new Error("upload-failed"));
    // 업로드 취소 처리
    request.onabort = () => reject(new Error("upload-aborted"));
    // 파일 전송 시작
    request.send(file);
});

// 요청 경로 응답 본문 확인
export const body = async (response: Response): Promise<Record<string, unknown>> => {
    // 직렬화 자료 응답 파싱
    let value: unknown;
    try {
        value = await response.json();
    } catch {
        // 오류 응답의 비JSON 본문은 빈 객체로 반환해 상태 코드별 안내 유지
        if (!response.ok) return {};
        // 정상 응답의 잘못된 본문은 오류로 전달
        throw new Error("invalid-response");
    }
    // 응답 본문이 배열이나 빈 값이 아닌 객체인지 확인
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        // 오류 응답의 비객체 본문은 빈 객체로 반환
        if (!response.ok) return {};
        // 서버 응답의 실패를 오류 경로로 전달
        throw new Error("invalid-response");
    }
    // 형식을 확인한 응답 객체 반환
    return value as Record<string, unknown>;
};

// 재시도 대상 일시 장애 응답 상태
export const transient = new Set([408, 425, 429, 500, 502, 503, 504]);
// 요청당 최대 시도 횟수
export const attempts = 3;
// 재시도 대기 상한 밀리초
export const ceiling = 4000;

// 재시도 대기 밀리초 계산
export const backoff = (attempt: number, response: Response | null): number => {
    // 서버가 알려준 재시도 대기 초 읽음
    const header = response?.headers.get("retry-after");
    // 숫자 초 값 변환
    const seconds = header ? Number(header) : Number.NaN;
    // 음수가 아닌 서버 대기 요구 우선 사용 후 지수 증가 전체 흔들림 대기 반환
    return Number.isFinite(seconds) && seconds >= 0
        ? seconds * 1000
        : Math.random() * Math.min(ceiling, 500 * 2 ** (attempt - 1));
};

// 일시 장애와 연결 실패의 제한 재시도 요청
export const httpCall = async (url: string, init: RequestInit): Promise<Response> => {
    // 최대 시도 횟수까지 요청 반복
    for (let attempt = 1; ; attempt += 1) {
        // 연결 실패를 빈 응답으로 바꾸고 마지막 시도에서는 오류 전달
        const response = await fetch(url, init).catch((error: unknown) => {
            // 마지막 시도의 연결 오류 전달
            if (attempt >= attempts) throw error;
            // 재시도할 연결 실패 표시 반환
            return null;
        });
        // 성공과 재시도 불가 응답 반환
        if (response && !transient.has(response.status)) return response;
        // 다음 시도 대기 시간 계산
        const wait = backoff(attempt, response);
        // 마지막 시도와 상한을 넘는 서버 대기 요구의 응답 반환
        if (response && (attempt >= attempts || wait > ceiling)) return response;
        // 다음 시도 전 대기
        await new Promise((resolve) => globalThis.setTimeout(resolve, wait));
    }
};
