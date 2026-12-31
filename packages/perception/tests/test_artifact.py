# 압축 진단 기록 읽기 도구 읽음
import gzip
# 원본과 가중치의 해시 계산 도구 읽음
import hashlib
# 기록 직렬화와 읽기 도구 읽음
import json
# 시험에 필요한 검증 도구와 의존성 읽음
import random
# 예외 기대와 반복 사례 검증 도구 읽음
import pytest
# 시험에 필요한 인식 구현과 자료 계약 읽음
from replay_perception import artifact

# 스트리밍 행 자료의 정확한 해시와 로컬 파일명 없는 왕복 확인
def test_gzip_digest(tmp_path):
    # 파일 경로 준비
    path = tmp_path / "perception.jsonl.gz"
    # 내부 진단을 저장할 기록기의 사용 구간 시작
    with artifact.DiagnosticArtifact(path) as writer:
        # 보고서 기록기에 현재 관측 추가
        writer.entry({"kind": "HEADER", "sourceSha256": "a" * 64})
        # 보고서 기록기에 현재 관측 추가
        writer.entry({"kind": "FRAME", "pts": 100, "unknown": None})
    # 시험 영상 메타데이터 생성
    result = writer.metadata()
    # 처리 결과의 기대 자료 일치 확인
    assert result == {"path": str(path), "contentType": "application/gzip",
                      # 전송 본문 해시의 기대값 지정
                      "contentSha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                      # 파일 바이트 크기의 시험값 지정
                      "sizeBytes": path.stat().st_size}
    # 기록 행 목록의 조건별 항목 수집
    rows = [json.loads(line) for line in gzip.decompress(path.read_bytes()).splitlines()]
    # 관측 종류 목록의 기대 자료 일치 확인
    assert [row["kind"] for row in rows] == ["HEADER", "FRAME"]
    # 파일의 원래 바이트 자료에 문자열을 인코딩한 바이트 미포함 확인
    assert path.name.encode() not in path.read_bytes()

# 원시 크기 초과 시 행 전체 거부와 유효한 부분 압축 보존 확인
def test_raw_limit(tmp_path, monkeypatch):
    # 원시 크기 초과 시 행 전체 거부와 유효한 부분 압축 보존 의존성의 시험 대역 주입
    monkeypatch.setattr(artifact, "MAX_RAW_BYTES", 100)
    # 파일 경로 준비
    path = tmp_path / "perception.jsonl.gz"
    # 입력값 오류 발생 기대
    with pytest.raises(ValueError, match="DIAGNOSTIC_RAW_LIMIT"):
        # 내부 진단을 저장할 기록기의 사용 구간 시작
        with artifact.DiagnosticArtifact(path) as writer:
            # 보고서 기록기에 현재 관측 추가
            writer.entry({"kind": "HEADER"})
            # 보고서 기록기에 현재 관측 추가
            writer.entry({"large": "x" * 100})
    # 압축을 해제한 기록 자료의 기대 자료 일치 확인
    assert gzip.decompress(path.read_bytes()) == b'{"kind":"HEADER"}\n'
    # 기록한 진단 파일의 바이트 크기가 영보다 큰지 확인
    assert writer.metadata()["sizeBytes"] > 0

# 압축 크기 제한 시 읽을 수 있는 앞부분 보존 확인
def test_compressed_limit(tmp_path, monkeypatch):
    # 압축 크기 제한 시 읽을 수 있는 앞부분 보존 의존성의 시험 대역 주입
    monkeypatch.setattr(artifact, "MAX_COMPRESSED_BYTES", 300)
    # 파일 경로 준비
    path = tmp_path / "perception.jsonl.gz"
    # 입력값 오류 발생 기대
    with pytest.raises(ValueError, match="DIAGNOSTIC_COMPRESSED_LIMIT"):
        # 내부 진단을 저장할 기록기의 사용 구간 시작
        with artifact.DiagnosticArtifact(path) as writer:
            # 보고서 기록기에 현재 관측 추가
            writer.entry({"kind": "HEADER"})
            # 보고서 기록기에 현재 관측 추가
            writer.entry({"large": random.Random(7).randbytes(1000).hex()})
    # 압축 진단 파일 크기가 설정한 300바이트 이내인지 확인
    assert path.stat().st_size <= 300
    # 압축을 해제한 기록 자료의 기대 자료 일치 확인
    assert gzip.decompress(path.read_bytes()) == b'{"kind":"HEADER"}\n'

# 실패 시 완료 행과 주 오류 보존 확인
def test_primary_error(tmp_path):
    # 파일 경로 준비
    path = tmp_path / "perception.jsonl.gz"
    # 실행 실패 발생 기대
    with pytest.raises(RuntimeError, match="INFERENCE_FAILED"):
        # 내부 진단을 저장할 기록기의 사용 구간 시작
        with artifact.DiagnosticArtifact(path) as writer:
            # 보고서 기록기에 현재 관측 추가
            writer.entry({"kind": "HEADER"})
            # 실패 시 완료 행과 주 오류 보존의 예외 상황 재현
            raise RuntimeError("INFERENCE_FAILED")
    # 직렬화 문자열에서 읽은 자료의 기대 자료 일치 확인
    assert json.loads(gzip.decompress(path.read_bytes())) == {"kind": "HEADER"}

# 스트림 변경 전 비유한 행 거부 확인
def test_nonfinite_record(tmp_path):
    # 내부 진단을 저장할 기록기의 사용 구간 시작
    with artifact.DiagnosticArtifact(tmp_path / "perception.jsonl.gz") as writer:
        # 입력값 오류 발생 기대
        with pytest.raises(ValueError):
            # 보고서 기록기에 현재 관측 추가
            writer.entry({"score": float("nan")})
        # 보고서 기록기에 현재 관측 추가
        writer.entry({"score": None})
    # 직렬화 문자열에서 읽은 자료의 기대 자료 일치 확인
    assert json.loads(gzip.decompress((tmp_path / "perception.jsonl.gz").read_bytes())) == {
        # 검출 신뢰 점수의 값 없음 시험값 지정
        "score": None
    }

# 기존 출력과 저장소 출력 거부 확인
def test_output_guard(tmp_path):
    # 이미 존재하는 파일 준비
    existing = tmp_path / "perception.jsonl.gz"
    # 이미 존재하는 파일에 시험 바이트 기록
    existing.write_bytes(b"preserve")
    # 기존 파일 충돌 발생 기대
    with pytest.raises(FileExistsError):
        # 내부 진단을 저장할 기록기의 사용 구간 시작
        with artifact.DiagnosticArtifact(existing):
            # 추가 동작 없는 모의 구현 유지
            pass
    # 파일의 원래 바이트 자료의 기대 자료 일치 확인
    assert existing.read_bytes() == b"preserve"
    # 시험 파일 경로 생성
    (tmp_path / ".git").mkdir()
    # 출력 계약 오류 발생 기대
    with pytest.raises(ValueError, match="OUTPUT_INSIDE_GIT_WORKTREE"):
        # 내부 진단을 저장할 기록기의 사용 구간 시작
        with artifact.DiagnosticArtifact(tmp_path / "new.jsonl.gz"):
            # 추가 동작 없는 모의 구현 유지
            pass

# 마감 후 추가와 마감 전 메타데이터 읽기 거부 확인
def test_lifecycle_guard(tmp_path):
    # 내부 진단을 저장할 기록기의 사용 구간 시작
    with artifact.DiagnosticArtifact(tmp_path / "perception.jsonl.gz") as writer:
        # 실행 실패 발생 기대
        with pytest.raises(RuntimeError, match="DIAGNOSTIC_NOT_FINALIZED"):
            # 시험 영상 메타데이터 실행
            writer.metadata()
        # 보고서 기록기에 현재 관측 추가
        writer.entry({"kind": "HEADER"})
    # 실행 실패 발생 기대
    with pytest.raises(RuntimeError, match="DIAGNOSTIC_NOT_ACTIVE"):
        # 보고서 기록기에 현재 관측 추가
        writer.entry({"kind": "FRAME"})

# 마감·닫기 실패 시 주 추론 오류 보존 확인
def test_finalization_error(tmp_path):
    # 실행 실패 발생 기대
    with pytest.raises(RuntimeError, match="INFERENCE_FAILED"):
        # 내부 진단을 저장할 기록기의 사용 구간 시작
        with artifact.DiagnosticArtifact(tmp_path / "perception.jsonl.gz") as writer:
            # 보고서 기록기에 현재 관측 추가
            writer.entry({"kind": "HEADER"})
            # 변경 전 자료 준비
            original = writer._file
            # 실제 외부 실행을 대신할 시험 객체 정의
            class FaultyFile:

                # 닫힘 상태 반환
                @property
                def closed(self):
                    # 자원 종료 여부 반환
                    return original.closed

                # 자료 기록
                def write(self, data):
                    # 자료의 예외 상황 재현
                    raise OSError("FINALIZE_FAILED")

                # 자원 닫기
                def close(self):
                    # 변경 전 자료의 사용 자원 정리
                    original.close()
                    # 자원 닫기의 예외 상황 재현
                    raise OSError("CLOSE_FAILED")
            # 기록할 파일 준비
            writer._file = FaultyFile()
            # 마감·닫기 실패 시 주 추론 오류 보존의 예외 상황 재현
            raise RuntimeError("INFERENCE_FAILED")
    # 실행 실패 발생 기대
    with pytest.raises(RuntimeError, match="DIAGNOSTIC_NOT_FINALIZED"):
        # 시험 영상 메타데이터 실행
        writer.metadata()

# 빠른 경로 쓰기 중 오류 시 압축기 상태 보존과 롤백 뒤 복구 확인
def test_write_error_rollback_preserves_gzip(tmp_path):
    # 파일 경로 준비
    path = tmp_path / "rollback.jsonl.gz"
    # 내부 진단을 저장할 기록기의 사용 구간 시작
    with artifact.DiagnosticArtifact(path) as writer:
        # 첫 번째 정상 행 기록
        writer.entry({"kind": "HEADER"})
        # 원본 파일 객체 보존
        original = writer._file
        # 한 번만 부분 쓰기 후 실패하는 대역 파일 정의
        class FlakyFile:

            # 닫힘 상태 반환
            @property
            def closed(self):
                return original.closed

            # 현재 위치 반환
            def tell(self):
                return original.tell()

            # 위치 이동 전달
            def seek(self, position):
                return original.seek(position)

            # 불완전 쓰기 절단 전달
            def truncate(self, size=None):
                return original.truncate() if size is None else original.truncate(size)

            # 버퍼 비우기 전달
            def flush(self):
                return original.flush()

            # 부분 바이트 기록 후 디스크 오류 재현
            def write(self, data):
                original.write(data[:2])
                raise OSError("TRANSIENT_DISK_ERROR")

            # 자원 닫기 전달
            def close(self):
                return original.close()

        # 한 번 실패할 대역 파일 주입
        writer._file = FlakyFile()
        # 쓰기 오류 발생 기대
        with pytest.raises(OSError, match="TRANSIENT_DISK_ERROR"):
            writer.entry({"kind": "FRAME", "pts": 100})
        # 원본 파일 복구 뒤 후속 정상 기록 추가
        writer._file = original
        writer.entry({"kind": "FRAME", "pts": 200})
    # 복구된 압축 파일이 손상 없이 첫 행과 후속 행만 담는지 확인
    rows = [json.loads(line) for line in gzip.decompress(path.read_bytes()).splitlines()]
    assert rows == [{"kind": "HEADER"}, {"kind": "FRAME", "pts": 200}]
    assert writer.metadata()["contentSha256"] == hashlib.sha256(path.read_bytes()).hexdigest()

# 롤백도 실패한 치명적 쓰기 오류 시 손상 트레일러 기록 차단 확인
def test_fatal_write_error_skips_trailer(tmp_path):
    # 파일 경로 준비
    path = tmp_path / "fatal.jsonl.gz"
    # 트레일러 기록 시도 추적 공간 생성
    writes = []
    # 치명적 쓰기 오류 발생 기대
    with pytest.raises(OSError, match="DISK_FULL"):
        with artifact.DiagnosticArtifact(path) as writer:
            writer.entry({"kind": "HEADER"})
            original = writer._file

            # 쓰기와 롤백 절단이 모두 실패하는 대역 파일 정의
            class BrokenFile:

                # 닫힘 상태 반환
                @property
                def closed(self):
                    return original.closed

                # 현재 위치 반환
                def tell(self):
                    return original.tell()

                # 위치 이동 실패 재현
                def seek(self, _position):
                    raise OSError("SEEK_FAILED")

                # 절단 실패 재현
                def truncate(self, _size=None):
                    raise OSError("TRUNCATE_FAILED")

                # 쓰기 호출 기록 후 오류 재현
                def write(self, data):
                    writes.append(data)
                    raise OSError("DISK_FULL")

                # 자원 닫기 전달
                def close(self):
                    return original.close()

            writer._file = BrokenFile()
            writer.entry({"kind": "FRAME", "pts": 100})
    # 실패한 단건 쓰기 외에 종료 트레일러 쓰기를 시도하지 않았는지 확인
    assert len(writes) == 1
    assert writer._failed is True
    # 마감 메타데이터 조회 차단 확인
    with pytest.raises(RuntimeError, match="DIAGNOSTIC_NOT_FINALIZED"):
        writer.metadata()
