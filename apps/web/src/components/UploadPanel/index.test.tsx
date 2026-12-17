// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UploadPanel } from "./index.js";

// 시험자료 호출 여부와 전달 인자를 기록할 모의함수 생성
const preview = vi.fn((file: File) => `blob:${file.name}`);
// 시험자료 호출 여부와 전달 인자를 기록할 모의함수 생성
const release = vi.fn();

class UploadRequest {
    onprogress: ((event: { loaded: number; total: number }) => void) | null = null;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onabort: (() => void) | null = null;
    upload = this;
    status = 200;

    // 검증용 연결 구성
    open() {}

    // 검증용 요청 헤더 설정 구성
    setRequestHeader() {}

    // 검증용 전송 구성
    send() {
        // 입력 조건 결과 처리 수행
        this.onprogress?.({ loaded: 128, total: 128 });
        // 입력 조건 결과 처리 수행
        this.onload?.();
    }

    // 검증용 취소 구성
    abort() {
        // 입력 조건 결과 처리 수행
        this.onabort?.();
    }
}

// 업로드 패널 테스트
describe("UploadPanel", () => {
    beforeEach(() => {
        // 객체 결과 처리 수행
        Object.defineProperty(URL, "createObjectURL", { configurable: true, value: preview });
        // 객체 결과 처리 수행
        Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: release });
        // 시험도구 모의함수 반환값 모의동작 결과 처리 수행
        preview.mockClear();
        // 시험도구 모의함수 반환값 모의동작 결과 처리 수행
        release.mockClear();
    });

    afterEach(() => {
        // 이전 시험에서 렌더링한 화면 정리
        cleanup();
        // 시험도구 모의동작복원 결과 처리 수행
        vi.restoreAllMocks();
    });

    // 선택과 업로드 분리 확인
    it("button triggered upload", async () => {
        // 화면자료 호출 여부와 전달 인자를 기록할 모의함수 생성
        const onView = vi.fn();
        // 시험도구 전역값대체 결과 처리 수행
        vi.stubGlobal("XMLHttpRequest", UploadRequest);
        // 시험도구 호출감시 결과 일회응답설정 결과 일회응답설정 결과 일회응답설정 결과 처리 수행
        vi.spyOn(globalThis, "fetch")
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        kind: "CREATED",
                        uploadIntentId: "22222222-2222-4222-8222-222222222222",
                        uploadUrl: "http://minio.test/upload-token"
                    }),
                    { status: 201 }
                )
            )
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        kind: "COMPLETED",
                        videoAssetId: "33333333-3333-4333-8333-333333333333"
                    }),
                    { status: 202 }
                )
            )
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        videoAssetId: "33333333-3333-4333-8333-333333333333",
                        videoStatus: "VALID",
                        validationErrorCode: null,
                        analysis: {
                            analysisId: "44444444-4444-4444-8444-444444444444",
                            mode: "VISUAL_CHANGE_BASELINE",
                            judgmentStatus: "NOT_EVALUATED",
                            status: "COMPLETED",
                            stage: "SUCCEEDED",
                            progressPercent: 100,
                            failureCode: null,
                            limitations: ["incident_category_classification_pending"],
                            candidates: [
                                {
                                    index: 1,
                                    startMs: 500,
                                    endMs: 1500,
                                    anchorMs: 1000,
                                    confidence: 0.42,
                                    cameraSufficiency: "MEDIUM",
                                    reasons: ["motion-spike"],
                                    evidence: [
                                        {
                                            evidenceId: "55555555-5555-4555-8555-555555555555",
                                            kind: "FRAME"
                                        },
                                        {
                                            evidenceId: "66666666-6666-4666-8666-666666666666",
                                            kind: "CLIP"
                                        }
                                    ]
                                }
                            ]
                        }
                    }),
                    { status: 200 }
                )
            );

        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(
            <React.StrictMode>
                <UploadPanel onView={onView} />
            </React.StrictMode>
        );
        // 시험자료 시험용 의존성 모의객체 준비
        const file = new File([new Uint8Array(128)], "highlight.mp4", { type: "video/mp4" });
        // 화면의 영상 파일 요소에 사용자 변경 이벤트 전달
        fireEvent.change(screen.getByLabelText("영상 파일"), { target: { files: [file] } });

        // 통신함수의 미호출 확인
        expect(fetch).not.toHaveBeenCalled();
        // 화면의 선택 영상 미리보기 요소의 지정 속성 적용 확인
        expect(screen.getByLabelText("선택 영상 미리보기")).toHaveAttribute(
            "src",
            "blob:highlight.mp4"
        );
        // 화면 문구요소조회 결과의 화면 표시 확인
        expect(screen.getByText("highlight.mp4")).toBeInTheDocument();
        // 화면 문구요소조회 결과의 화면 표시 확인
        expect(screen.getByText(/128 B/)).toBeInTheDocument();

        // 화면의 분석 시작 요소에 사용자 클릭 이벤트 전달
        fireEvent.click(screen.getByRole("button", { name: "분석 시작" }));

        // 최종 분석 완료 문구 표시 확인
        await waitFor(() =>
            expect(screen.getAllByText("분석 완료").length).toBeGreaterThan(0)
        );
        // 조건대기 결과 처리 수행
        await waitFor(() =>
            expect(onView).toHaveBeenCalledWith(
                expect.objectContaining({ videoAssetId: "33333333-3333-4333-8333-333333333333" })
            )
        );
        // 시험자료 시험용 응답본문 해석 결과 준비
        const uploaded = JSON.parse(String(vi.mocked(fetch).mock.calls[0]?.[1]?.body));
        // 응답본문 해석 반환값의 대회 항목 없음 확인
        expect(uploaded).not.toHaveProperty("competition");
        // 응답본문 해석 반환값의 시즌 항목 없음 확인
        expect(uploaded).not.toHaveProperty("season");
        // 화면의 후보 장면 01 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByText("후보 장면 01")).not.toBeInTheDocument();
        // 통신함수의 호출 횟수 3 확인
        expect(fetch).toHaveBeenCalledTimes(3);
        // 화면 역할요소조회 결과의 지정 속성 적용 확인
        expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");
    });

    // 일시 장애 재시도와 완료 재응답 수용 확인
    it("transient failure replay completion", async () => {
        // 영상 전송 대역 연결
        vi.stubGlobal("XMLHttpRequest", UploadRequest);
        // 재시도 대기를 없애도록 흔들림 값 고정
        vi.spyOn(Math, "random").mockReturnValue(0);
        // 의도 생성과 완료 일시 장애와 재응답 및 상태 일시 장애와 후보 준비 응답 구성
        vi.spyOn(globalThis, "fetch")
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        kind: "CREATED",
                        uploadIntentId: "22222222-2222-4222-8222-222222222222",
                        uploadUrl: "http://minio.test/upload-token"
                    }),
                    { status: 201 }
                )
            )
            .mockResolvedValueOnce(new Response(null, { status: 503 }))
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        kind: "REPLAYED",
                        videoAssetId: "33333333-3333-4333-8333-333333333333"
                    }),
                    { status: 200 }
                )
            )
            .mockResolvedValueOnce(new Response(null, { status: 503 }))
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        videoAssetId: "33333333-3333-4333-8333-333333333333",
                        videoStatus: "VALID",
                        validationErrorCode: null,
                        analysis: { status: "COMPLETED", progressPercent: 100 }
                    }),
                    { status: 200 }
                )
            );

        // 업로드 화면 렌더링
        render(<UploadPanel />);
        // 시험 영상 파일 준비
        const file = new File([new Uint8Array(128)], "highlight.mp4", { type: "video/mp4" });
        // 영상 파일 선택
        fireEvent.change(screen.getByLabelText("영상 파일"), { target: { files: [file] } });
        // 분석 시작 클릭
        fireEvent.click(screen.getByRole("button", { name: "분석 시작" }));

        // 재시도 뒤 최종 완료 단계 표시 확인
        await waitFor(() =>
            expect(screen.getAllByText("분석 완료").length).toBeGreaterThan(0)
        );
        // 요청 주소 목록 수집
        const urls = vi.mocked(fetch).mock.calls.map((call) => String(call[0]));
        // 완료 요청과 상태 조회가 같은 주소로 한 번씩 재시도됐는지 확인
        expect(urls).toEqual([
            "/api/uploads",
            "/api/uploads/22222222-2222-4222-8222-222222222222/complete",
            "/api/uploads/22222222-2222-4222-8222-222222222222/complete",
            "/api/uploads/33333333-3333-4333-8333-333333333333",
            "/api/uploads/33333333-3333-4333-8333-333333333333"
        ]);
    });

    // 재시도 불가 완료 거부의 단일 요청 확인
    it("non-transient completion rejection", async () => {
        // 영상 전송 대역 연결
        vi.stubGlobal("XMLHttpRequest", UploadRequest);
        // 의도 생성과 준비 미완료 거부 응답 구성
        vi.spyOn(globalThis, "fetch")
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        kind: "CREATED",
                        uploadIntentId: "22222222-2222-4222-8222-222222222222",
                        uploadUrl: "http://minio.test/upload-token"
                    }),
                    { status: 201 }
                )
            )
            .mockResolvedValueOnce(
                new Response(JSON.stringify({ kind: "UPLOAD_NOT_READY" }), { status: 409 })
            );

        // 업로드 화면 렌더링
        render(<UploadPanel />);
        // 시험 영상 파일 준비
        const file = new File([new Uint8Array(128)], "highlight.mp4", { type: "video/mp4" });
        // 영상 파일 선택
        fireEvent.change(screen.getByLabelText("영상 파일"), { target: { files: [file] } });
        // 분석 시작 클릭
        fireEvent.click(screen.getByRole("button", { name: "분석 시작" }));

        // 재시도 안내 표시 확인
        await waitFor(() =>
            expect(screen.getAllByText("업로드를 다시 시도해 주세요").length).toBeGreaterThan(0)
        );
        // 거부 응답을 다시 보내지 않았는지 확인
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    // 초기 화면 확인
    it("landing upload controls", () => {
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(<UploadPanel />);

        // 화면의 경기 영상 업로드 요소의 화면 표시 확인
        expect(screen.getByRole("heading", { name: "경기 영상 업로드" })).toBeInTheDocument();
        // 화면 역할요소검색 결과의 화면에 표시되지 않음 확인
        expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
        // 화면 역할요소검색 결과의 화면에 표시되지 않음 확인
        expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
        // 화면의 분석 시작 요소의 비활성화 상태 확인
        expect(screen.getByRole("button", { name: "분석 시작" })).toBeDisabled();
    });

    // 미리보기 해제 확인
    it("preview URL cleanup", () => {
        // 화면자료 시험용 화면렌더링 결과 준비
        const view = render(<UploadPanel />);
        // 입력 시험용 화면의 영상 파일 요소 준비
        const input = screen.getByLabelText("영상 파일");

        // 입력에 사용자 변경 이벤트 전달
        fireEvent.change(input, {
            target: { files: [new File(["a"], "first.mp4", { type: "video/mp4" })] }
        });
        // 입력에 사용자 변경 이벤트 전달
        fireEvent.change(input, {
            target: { files: [new File(["b"], "second.mp4", { type: "video/mp4" })] }
        });

        // 시험도구 모의함수 반환값의 첫결과 인자 전달 확인
        expect(release).toHaveBeenCalledWith("blob:first.mp4");
        // 화면자료 결과 처리 수행
        view.unmount();
        // 시험도구 모의함수 반환값의 두번째결과 인자 전달 확인
        expect(release).toHaveBeenCalledWith("blob:second.mp4");
    });

    // 이전 결과 복원 없음 확인
    it("fresh state after remount", () => {
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(
            <React.StrictMode>
                <UploadPanel />
            </React.StrictMode>
        );

        // 화면의 분석 결과 요소의 화면에 표시되지 않음 확인
        expect(screen.queryByRole("region", { name: "분석 결과" })).not.toBeInTheDocument();
    });

    // 드롭도 파일 선택과 같은 미리보기 단계로 진입
    it("영상 드롭", () => {
        // 시험자료 시험용 시험도구 호출감시 결과 준비
        const network = vi.spyOn(globalThis, "fetch");
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(<UploadPanel />);
        // 시험자료 시험용 의존성 모의객체 준비
        const file = new File(["video"], "drop.mp4", { type: "video/mp4" });
        // 시험자료 시험용 화면의 영상 파일 요소 요소 준비
        const picker = screen.getByLabelText("영상 파일").parentElement!;
        // 시험자료에 사용자 조작 이벤트 전달
        fireEvent.drop(picker, { dataTransfer: { files: [file] } });
        // 화면 문구요소조회 결과의 화면 표시 확인
        expect(screen.getByText("drop.mp4")).toBeInTheDocument();
        // 화면의 선택 영상 미리보기 요소의 지정 속성 적용 확인
        expect(screen.getByLabelText("선택 영상 미리보기")).toHaveAttribute("src", "blob:drop.mp4");
        // 시험도구 반환값의 미호출 확인
        expect(network).not.toHaveBeenCalled();
    });

    it("지원하지 않는 파일 드롭", () => {
        // 시험자료 시험용 시험도구 호출감시 결과 준비
        const network = vi.spyOn(globalThis, "fetch");
        // 현재 시험자료로 화면 컴포넌트 렌더링
        render(<UploadPanel />);
        // 화면의 영상 파일 요소 요소에 사용자 조작 이벤트 전달
        fireEvent.drop(screen.getByLabelText("영상 파일").parentElement!, {
            dataTransfer: { files: [new File(["data"], "notes.txt", { type: "text/plain" })] }
        });
        // 화면의 분석 시작 요소의 비활성화 상태 확인
        expect(screen.getByRole("button", { name: "분석 시작" })).toBeDisabled();
        // 화면 역할요소조회 결과의 지정 문자열 문구 표시 확인
        expect(screen.getByRole("alert")).toHaveTextContent("MP4와 MOV와 WEBM");
        // 시험도구 반환값의 미호출 확인
        expect(network).not.toHaveBeenCalled();
    });

    // 분석 진행 단계별 안내 문구와 백분율 표시 확인
    it("analysis stage progress label", async () => {
        // 영상 전송 대역 연결
        vi.stubGlobal("XMLHttpRequest", UploadRequest);
        // 의도 생성과 완료 및 진행 중 분석 상태 응답 구성
        vi.spyOn(globalThis, "fetch")
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        kind: "CREATED",
                        uploadIntentId: "22222222-2222-4222-8222-222222222222",
                        uploadUrl: "http://minio.test/upload-token"
                    }),
                    { status: 201 }
                )
            )
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        kind: "COMPLETED",
                        videoAssetId: "33333333-3333-4333-8333-333333333333"
                    }),
                    { status: 202 }
                )
            )
            .mockResolvedValue(
                new Response(
                    JSON.stringify({
                        videoAssetId: "33333333-3333-4333-8333-333333333333",
                        videoStatus: "VALID",
                        validationErrorCode: null,
                        analysis: {
                            analysisId: "44444444-4444-4444-8444-444444444444",
                            mode: "VISUAL_CHANGE_BASELINE",
                            judgmentStatus: "NOT_EVALUATED",
                            status: "EXTRACTING_FACTS",
                            stage: "EXTRACTING_FACTS",
                            progressPercent: 64,
                            failureCode: null,
                            limitations: [],
                            candidates: []
                        }
                    }),
                    { status: 200 }
                )
            );

        // 업로드 화면 렌더링
        render(<UploadPanel />);
        // 시험 영상 파일 선택 및 분석 시작
        const file = new File([new Uint8Array(128)], "highlight.mp4", { type: "video/mp4" });
        fireEvent.change(screen.getByLabelText("영상 파일"), { target: { files: [file] } });
        fireEvent.click(screen.getByRole("button", { name: "분석 시작" }));

        // 단계 문구와 통합 진행률 백분율 표시 확인
        await waitFor(() =>
            expect(screen.getByText("1단계 장면 탐색 중 · 32%")).toBeInTheDocument()
        );
        // 진행 막대의 현재 값 반영 확인
        expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "32");
    });

    // 2단계 정밀 분석 진행 중 추적 유지와 최종 완료 전환 확인
    it("continues polling through CANDIDATES_READY until COMPLETED", async () => {
        // 영상 전송 대역 연결
        vi.stubGlobal("XMLHttpRequest", UploadRequest);
        // 의도 생성과 완료 등록 뒤 정밀 분석 진행과 완료 응답 순서 구성
        vi.spyOn(globalThis, "fetch")
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        kind: "CREATED",
                        uploadIntentId: "22222222-2222-4222-8222-222222222222",
                        uploadUrl: "http://minio.test/upload-token"
                    }),
                    { status: 201 }
                )
            )
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        kind: "COMPLETED",
                        videoAssetId: "33333333-3333-4333-8333-333333333333"
                    }),
                    { status: 202 }
                )
            )
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        videoAssetId: "33333333-3333-4333-8333-333333333333",
                        videoStatus: "VALID",
                        validationErrorCode: null,
                        analysis: {
                            analysisId: "44444444-4444-4444-8444-444444444444",
                            mode: "VISUAL_CHANGE_BASELINE",
                            judgmentStatus: "NOT_EVALUATED",
                            status: "CANDIDATES_READY",
                            stage: "EXTRACTING_FACTS",
                            progressPercent: 40,
                            failureCode: null,
                            limitations: [],
                            candidates: []
                        }
                    }),
                    { status: 200 }
                )
            )
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        videoAssetId: "33333333-3333-4333-8333-333333333333",
                        videoStatus: "VALID",
                        validationErrorCode: null,
                        analysis: {
                            analysisId: "44444444-4444-4444-8444-444444444444",
                            mode: "VISUAL_CHANGE_BASELINE",
                            judgmentStatus: "NOT_EVALUATED",
                            status: "COMPLETED",
                            stage: "SUCCEEDED",
                            progressPercent: 100,
                            failureCode: null,
                            limitations: [],
                            candidates: []
                        }
                    }),
                    { status: 200 }
                )
            );

        // 업로드 화면 렌더링
        render(<UploadPanel />);
        const file = new File([new Uint8Array(128)], "highlight.mp4", { type: "video/mp4" });
        fireEvent.change(screen.getByLabelText("영상 파일"), { target: { files: [file] } });
        fireEvent.click(screen.getByRole("button", { name: "분석 시작" }));

        // 2단계 정밀 분석 문구와 통합 진행률 표시 확인
        await waitFor(() =>
            expect(screen.getByText("정밀 관절·피치·반칙 분석 중 · 67%")).toBeInTheDocument()
        );
        expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "67");

        // 최종 완료 응답 뒤 백 퍼센트 완료 표시 확인
        await waitFor(() => expect(screen.getByText("분석 완료")).toBeInTheDocument(), {
            timeout: 2500
        });
        expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");
    });
});
