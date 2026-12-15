# 형식 주석의 지연 해석 사용
from __future__ import annotations
# 메모리 바이트 입출력 도구 읽음
import io
# 파일 핸들을 다룰 운영체제 도구 읽음
import os
# 입출력 자료형과 호출 규약 읽음
from typing import Any, Callable
# 보안 연결 처리기와 요청 도구 읽음
from urllib.request import HTTPSHandler, Request
# 시험 대상 전송 모듈 읽음
from replay_perception import transport

# 다운로드 응답 본문과 헤더를 대신할 시험 객체 정의
class StubResponse:

    # 초기 상태와 입력 계약 구성
    def __init__(
        self,
        payload: bytes = b"",
        *,
        status: int = 200,
        content_length: object = None,
        location: str | None = None,
    ):
        # 응답 상태 코드 보관
        self.status = status
        # 메모리에서 읽고 쓸 바이트 저장소 보관
        self._stream = io.BytesIO(payload)
        # 전송 응답 헤더의 빈 누적 공간 생성
        self.headers: dict[str, str] = {}
        # 선언한 전송 바이트 수 지정 시 헤더 기록
        if content_length is not None:
            # 문자열로 변환한 크기 헤더 기록
            self.headers["Content-Length"] = str(content_length)
        # 이동 대상 주소 지정 시 헤더 기록
        if location is not None:
            # 이동 대상 주소 헤더 기록
            self.headers["Location"] = location
        # 응답 본문 읽기 호출 수 초기화
        self.read_calls = 0
        # 자원 종료 여부 초기화
        self.closed = False

    # 처리 자원 준비
    def __enter__(self):
        # 상태를 기록한 현재 모의 객체 반환
        return self

    # 처리 자원 정리
    def __exit__(self, *_args):
        # 응답 자원 닫기 실행
        self.close()
        # 예외 전파 허용 반환
        return False

    # 자료 읽음
    def read(self, amount: int = -1) -> bytes:
        # 응답 본문 읽기 호출 수 증가
        self.read_calls += 1
        # 요청한 분량의 바이트 자료 반환
        return self._stream.read(amount)

    # 가용 자료 읽음
    def read1(self, amount: int = -1) -> bytes:
        # 기본 읽기로 위임해 하위 시험 대역 재정의 반영
        return self.read(amount)

    # 자원 닫기
    def close(self) -> None:
        # 자원 종료 여부 참 설정
        self.closed = True

# 제한된 자식을 실제 전송 모듈의 검증을 거치는 제어된 전송으로 대체
def transfer(
    monkeypatch: Any,
    module: Any,
    lookup: Callable[[str, str], dict[str, Any]],
    *,
    tls: bool = False,
) -> Callable[[str, str, int, float], None]:
    # 제어된 전송 실행
    def stream(
        model_key: str,
        filename: str,
        descriptor: int,
        timeout_seconds: float,
    ) -> None:
        # 모델 키와 파일 이름에 맞는 명세 항목 조회
        entry = lookup(model_key, filename)
        # 시험 대역 연결 함수 조회
        urlopen = getattr(module, "_urlopen", None)
        # 시험 대역 연결 함수 미주입 차단
        if urlopen is None:
            # 제어된 전송 대역 누락 오류 알림
            raise AssertionError("test must provide controlled transport")
        # 보안 문맥 기본값 초기화
        context = None
        # 보안 문맥 전달 필요 여부 확인
        if tls:
            # 실제 전송 모듈의 보안 연결에서 인증서 검증 문맥 조회
            real_opener = transport.httpsOpener()
            # 보안 연결 처리기 탐색
            handler = next(
                item for item in real_opener.handlers if isinstance(item, HTTPSHandler)
            )
            # 보안 연결 처리기의 문맥 보관
            context = handler._context

        # 실제 전송 모듈의 요청 흐름에 시험 응답을 연결할 열기 대역 정의
        class Opener:

            # 요청과 제한 시간으로 시험 응답 열기
            def open(self, request: Request, *, timeout: float) -> Any:
                # 남은 내려받기 예산과 읽기 제한 중 작은 값 선택
                limit = min(timeout, timeout_seconds)
                # 보안 문맥 전달 여부에 따라 대역 호출
                if tls:
                    # 보안 문맥 포함 호출 결과 반환
                    return urlopen(request, timeout=limit, context=context)
                # 제한 시간 포함 호출 결과 반환
                return urlopen(request, timeout=limit)

        # 실제 전송 모듈의 보안 연결 생성기를 현재 호출 동안만 대역으로 교체
        with monkeypatch.context() as scoped:
            # 전송 모듈의 보안 연결 생성기에 열기 대역 주입
            scoped.setattr(transport, "httpsOpener", Opener)
            # 부모가 닫는 핸들과 분리한 복제 핸들로 출력 스트림 연결
            with os.fdopen(os.dup(descriptor), "wb") as output:
                # 실제 전송 모듈의 주소 검증과 응답 검증 코드로 출력에 기록
                transport.entryStream(entry, output, model_key)

    # 생성한 제어 전송 대역 반환
    return stream
