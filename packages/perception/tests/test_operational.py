# 원본과 가중치의 해시 계산 도구 읽음
import hashlib
# 기록 직렬화와 읽기 도구 읽음
import json
# 시험 파일 경로 도구 읽음
from pathlib import Path
# 가벼운 모의 객체 생성 도구 읽음
from types import SimpleNamespace
# 예외 기대와 반복 사례 검증 도구 읽음
import pytest
# 공용 운영 관측 시험 도우미 읽음
from fixtures.pipeline import bundle, records, video
# 시험에 필요한 인식 구현과 자료 계약 읽음
from replay_perception import operational

# 동일 원본 시각의 세 관측기와 비공개 산출물 연결 확인
def test_full_pipeline(tmp_path):
    # 원본 입력 준비
    source = tmp_path / "source.mkv"
    # 디코더 검사용 합성 영상 실행
    video(source)
    # 검사에 필요한 시험 자료 묶음 생성
    models = bundle()
    # 처리 진행 상황의 빈 누적 공간 생성
    progress = []
    # 시험 프레임의 관측 결과 생성
    result = operational.observations(
        source, tmp_path / "output", models, duration_ms=500, progress=progress.append
    )
    # 처리 완료 상태 값이 처리 완료 상태인지 확인
    assert result["processingStatus"] == "COMPLETE"
    # 처리 범위의 기대 자료 일치 확인
    assert result["coverage"] == {"startMs": 0, "endMs": 500, "sampleIntervalMs": 100,
                                  # 예상 표본 수의 5 시험값 지정
                                  "expectedSamples": 5, "processedSamples": 5, "failedSamples": 0}
    # 원본 무결성 해시의 기대 자료 일치 확인
    assert result["sourceSha256"] == hashlib.sha256(source.read_bytes()).hexdigest()
    # 호출 이력의 기대 자료 일치 확인
    assert models.detector.calls == models.role.calls == models.pose.calls == 5
    # 저장된 기록 목록 읽음
    rows = records(result)
    # 관측 종류의 기대 자료 일치 확인
    assert rows[0]["kind"] == "HEADER"
    # 밀리초 원본 시각 목록의 기대 자료 일치 확인
    assert [row["frame"]["timestampMs"] for row in rows if row["kind"] == "FRAME"] == [
        0,
        100,
        200,
        300,
        400,
    ]
    # 모든 처리 프레임의 재생 장면 여부가 미확정인지 확인
    assert all(row["replayState"] == "UNKNOWN" for row in rows[1:])
    # 자세 관측 수 값이 5인지 확인
    assert result["summary"]["poseObservationCount"] == 5
    # 심판 단서 수 값이 1인지 확인
    assert result["summary"]["officialCueCount"] == 1
    # 인식 관측 목록의 개수 값이 1인지 확인
    assert len(result["observations"]) == 1
    # 심판 세부 역할 후보 값이 주심 후보인지 확인
    assert result["observations"][0]["officialRole"] == "MAIN_CANDIDATE"
    # 규정 입력 채택 상태 값이 규정 입력에 채택하지 않은 상태인지 확인
    assert result["observations"][0]["admission"] == "NOT_ADMITTED"
    # 처리한 표본 수 값이 5인지 확인
    assert progress[-1]["processedSamples"] == 5
    # 저장용으로 직렬화한 문자열에 지정한 항목 미포함 확인
    assert "NO_FOUL" not in json.dumps(result)
    # 직렬화 문자열에서 읽은 자료의 기대 자료 일치 확인
    assert json.loads((tmp_path / "output" / "summary.json").read_text()) == result

# 모델 단계 실패 시 이전 행과 명시적 누락 범위 보존 확인
def test_phase_failure(tmp_path):
    # 원본 입력 준비
    source = tmp_path / "source.mkv"
    # 디코더 검사용 합성 영상 실행
    video(source)
    # 검사에 필요한 시험 자료 묶음 생성
    models = bundle(fail_after=2)
    # 시험 프레임의 관측 결과 생성
    result = operational.observations(source, tmp_path / "output", models, duration_ms=500)
    # 처리 완료 상태 값이 일부만 처리한 상태인지 확인
    assert result["processingStatus"] == "PARTIAL"
    # 처리한 표본 수 값이 2인지 확인
    assert result["coverage"]["processedSamples"] == 2
    # 실패한 표본 수 값이 3인지 확인
    assert result["coverage"]["failedSamples"] == 3
    # 판단 보류 이유에 지정한 항목 포함 확인
    assert "POSE_INFERENCE_FAILED" in result["summary"]["reasons"]
    # 실패 처리 결과 준비
    failed = records(result)[-1]
    # 관측 종류의 기대 자료 일치 확인
    assert failed["kind"] == "FRAME_FAILURE"
    # 실패 단계의 기대 자료 일치 확인
    assert failed["failedStage"] == "POSE"
    # 자세 처리 실패 기록에도 검출과 역할 관측이 보존됐는지 확인
    assert failed["detections"] and failed["roles"]
    # 호출 이력의 기대 자료 일치 확인
    assert models.detector.calls == models.role.calls == 3

# 임대 상실 시 다음 추론 중단과 부분 결과 보존 확인
def test_lease_cancellation(tmp_path):
    # 원본 입력 준비
    source = tmp_path / "source.mkv"
    # 디코더 검사용 합성 영상 실행
    video(source)
    # 검사에 필요한 시험 자료 묶음 생성
    models = bundle()
    # 검사 호출 목록의 빈 누적 공간 생성
    checks = []

    # 처리 취소 모사
    def cancellation():
        # 검사 호출 목록에 현재 관측 추가
        checks.append(True)
        # 호출 이력의 비교 결과별 분기
        if models.detector.calls >= 2:
            # 처리 취소 모사의 예외 상황 재현
            raise RuntimeError("WORKER_LEASE_LOST")
    # 시험 프레임의 관측 결과 생성
    result = operational.observations(
        source, tmp_path / "output", models, duration_ms=500, check_cancelled=cancellation
    )
    # 처리 완료 상태 값이 일부만 처리한 상태인지 확인
    assert result["processingStatus"] == "PARTIAL"
    # 판단 보류 이유에 지정한 항목 포함 확인
    assert "WORKER_LEASE_LOST" in result["summary"]["reasons"]
    # 호출 이력 값이 2인지 확인
    assert models.detector.calls == 2
    # 중단될 때까지 처리한 전체 표본 수가 2개를 넘지 않음 확인
    assert result["coverage"]["processedSamples"] <= 2
    # 중단 여부 점검이 적어도 3회 수행됐는지 확인
    assert len(checks) >= 3
    # 관측 종류의 기대 자료 일치 확인
    assert records(result)[0]["kind"] == "HEADER"

# 희소 영상의 전체 표본 범위 완료 주장 방지 확인
def test_sparse_coverage(tmp_path):
    # 원본 입력 준비
    source = tmp_path / "source.mkv"
    # 디코더 검사용 합성 영상 실행
    video(source, "1.0", "2")
    # 시험 프레임의 관측 결과 생성
    result = operational.observations(
        source, tmp_path / "output", bundle(empty=True), duration_ms=1000
    )
    # 처리 완료 상태 값이 일부만 처리한 상태인지 확인
    assert result["processingStatus"] == "PARTIAL"
    # 예상 표본 수 값이 10인지 확인
    assert result["coverage"]["expectedSamples"] == 10
    # 처리한 표본 수 값이 2인지 확인
    assert result["coverage"]["processedSamples"] == 2
    # 실패한 표본 수 값이 8인지 확인
    assert result["coverage"]["failedSamples"] == 8
    # 판단 보류 이유에 지정한 항목 포함 확인
    assert "SAMPLING_COVERAGE_INCOMPLETE" in result["summary"]["reasons"]

# 빈 검출의 유효 처리와 반칙 부정 사실 분리 확인
def test_empty_detections(tmp_path):
    # 원본 입력 준비
    source = tmp_path / "source.mkv"
    # 디코더 검사용 합성 영상 실행
    video(source)
    # 검사에 필요한 시험 자료 묶음 생성
    models = bundle(empty=True)
    # 시험 프레임의 관측 결과 생성
    result = operational.observations(source, tmp_path / "output", models, duration_ms=500)
    # 처리 완료 상태 값이 처리 완료 상태인지 확인
    assert result["processingStatus"] == "COMPLETE"
    # 자세 관측 수 값이 0인지 확인
    assert result["summary"]["poseObservationCount"] == 0
    # 인식 관측 목록의 기대 자료 일치 확인
    assert result["observations"] == result["interactions"] == result["links"] == []
    # 호출 이력 값이 0인지 확인
    assert models.pose.calls == 0
    # 금지 항목과 겹치는 키 집합의 부재 또는 비활성 확인
    assert not {"facts", "judgment", "contactDetected"}.intersection(result)

# 모델 호출 전 기존 출력 거부 확인
def test_prior_output(tmp_path):
    # 원본 입력 준비
    source = tmp_path / "source.mkv"
    # 디코더 검사용 합성 영상 실행
    video(source)
    # 출력 자료 준비
    output = tmp_path / "output"
    # 출력 자료 생성
    output.mkdir()
    # 시험 식별 값 준비
    marker = output / "keep.txt"
    # 시험 식별 값에 시험 문자열 기록
    marker.write_text("preserve")
    # 검사에 필요한 시험 자료 묶음 생성
    models = bundle()
    # 기존 파일 충돌 발생 기대
    with pytest.raises(FileExistsError):
        # 시험 프레임의 관측 결과 실행
        operational.observations(source, output, models, duration_ms=500)
    # 파일에 저장한 문자열의 기대 자료 일치 확인
    assert marker.read_text() == "preserve"
    # 호출 이력 값이 0인지 확인
    assert models.detector.calls == 0

# 실행 시간 초과의 부분 상태와 추가 표본 추론 방지 확인
def test_runtime_limit(tmp_path, monkeypatch):
    # 원본 입력 준비
    source = tmp_path / "source.mkv"
    # 디코더 검사용 합성 영상 실행
    video(source)
    # 검사에 필요한 시험 자료 묶음 생성
    models = bundle()
    # 실행 시간 초과의 부분 상태와 추가 표본 추론 방지 의존성의 시험 대역 주입
    monkeypatch.setattr(operational, "MAX_RUNTIME_SECONDS", 0)
    # 시험 프레임의 관측 결과 생성
    result = operational.observations(source, tmp_path / "output", models, duration_ms=500)
    # 처리 완료 상태 값이 일부만 처리한 상태인지 확인
    assert result["processingStatus"] == "PARTIAL"
    # 호출 이력 값이 0인지 확인
    assert models.detector.calls == 0
    # 판단 보류 이유에 지정한 항목 포함 확인
    assert "OBSERVATION_RUNTIME_LIMIT" in result["summary"]["reasons"]

# 관측 중 원본 변경 결과의 원본 귀속 반환 방지 확인
def test_source_mutation(tmp_path):
    # 원본 입력 준비
    source = tmp_path / "source.mkv"
    # 디코더 검사용 합성 영상 실행
    video(source)

    # 원본 변경 모사
    def source_hook(event):
        # 처리한 표본 수의 비교 결과별 분기
        if event["processedSamples"] == 1:
            # 파일 또는 연결 자원의 사용 구간 시작
            with source.open("ab") as stream:
                # 원본 변경 모사 대상 동작 실행
                stream.write(b"changed")
    # 원본 일치 오류 발생 기대
    with pytest.raises(ValueError, match="VIDEO_SOURCE_CHANGED"):
        # 시험 프레임의 관측 결과 실행
        operational.observations(
            source, tmp_path / "output", bundle(), duration_ms=500, progress=source_hook
        )

# 재등장 연결 식별자의 단일 사건 집계 확인
def test_duplicate_link():
    # 보존한 관측 기록 생성
    retained = operational._SummaryStore()
    # 보존한 자료에 현재 입력 반영
    retained.entries([{"id": "link-one", "endMs": 300}])
    # 보존한 자료에 현재 입력 반영
    retained.entries([])
    # 보존한 자료에 현재 입력 반영
    retained.entries([{"id": "link-one", "endMs": 500}])
    # 항목 수 값이 1인지 확인
    assert retained.count == 1
    # 구간 종료 시각 값이 500인지 확인
    assert retained.rows["link-one"]["endMs"] == 500

# 사건 식별 색인의 크기 제한과 변경 전 거부 확인
def test_index_limit(monkeypatch):
    # 사건 식별 색인의 크기 제한과 변경 전 거부 의존성의 시험 대역 주입
    monkeypatch.setattr(operational, "MAX_INDEXED_EPISODES", 1)
    # 보존한 관측 기록 생성
    retained = operational._SummaryStore()
    # 보존한 자료에 현재 입력 반영
    retained.entries([{"id": "one"}])
    # 입력값 오류 발생 기대
    with pytest.raises(ValueError, match="EPISODE_INDEX_LIMIT"):
        # 보존한 자료에 현재 입력 반영
        retained.entries([{"id": "two"}])
    # 항목 수 값이 1인지 확인
    assert retained.count == 1
    # 기록 행 목록의 비교 자료의 기대 자료 일치 확인
    assert list(retained.rows) == ["one"]

# 헤더의 간접 동작 소스 지문 기록 확인
def test_source_fingerprints(tmp_path):
    # 원본 입력 준비
    source = tmp_path / "source.mkv"
    # 디코더 검사용 합성 영상 실행
    video(source)
    # 시험 프레임의 관측 결과 생성
    result = operational.observations(
        source, tmp_path / "output", bundle(empty=True), duration_ms=500
    )
    # 파일별 해시 목록 준비
    hashes = records(result)[0]["implementation"]["sourceFilesSha256"]
    # 헤더의 간접 동작 소스 지문 기록 입력 목록의 항목별 순회
    for name in ("continuity.py", "signals.py", "observations.py", "frames.py"):
        # 파일별 해시 목록에 항목 이름 포함 확인
        assert name in hashes
        # 파일별 해시 목록의 선택 항목의 기대 자료 일치 확인
        assert (
            hashes[name]
            == hashlib.sha256((Path(operational.__file__).parent / name).read_bytes()).hexdigest()
        )

# 후속 디코딩 실패 시 이전 성공 프레임 상태 보존 확인
def test_decoder_failure(tmp_path, monkeypatch):
    # 원본 입력 준비
    source = tmp_path / "source.mkv"
    # 디코더 검사용 합성 영상 실행
    video(source)
    # 실제 영상 읽기 객체 준비
    actual_reader = operational.VideoReader
    # 실제 외부 실행을 대신할 시험 객체 정의
    class ErrorReader:

        # 초기 상태와 입력 계약 구성
        def __init__(self, *args, **kwargs):
            # 실제 영상 읽기 객체 생성
            self.actual = actual_reader(*args, **kwargs)

        # 처리 자원 준비
        def __enter__(self):
            # 읽기 자원 시작 결과 실행
            self.actual.__enter__()
            # 상태를 기록한 현재 모의 객체 반환
            return self

        # 원본 순서의 표본 반환
        def __iter__(self):
            # 원본 순서의 표본의 시험 단계 실행
            yield next(iter(self.actual))
            # 원본 순서의 표본의 예외 상황 재현
            raise ValueError("VIDEO_DECODE_FAILED")

        # 처리 자원 정리
        def __exit__(self, *args):
            # 사용 자원의 종료 처리 실행
            self.actual.__exit__(*args)
    # 원본 표시 시각을 보존할 영상 읽기 객체의 시험 대역 주입
    monkeypatch.setattr(operational, "VideoReader", ErrorReader)
    # 시험 프레임의 관측 결과 생성
    result = operational.observations(
        source, tmp_path / "output", bundle(empty=True), duration_ms=500
    )
    # 저장된 기록 목록 읽음
    rows = records(result)
    # 처리 완료 상태 값이 일부만 처리한 상태인지 확인
    assert result["processingStatus"] == "PARTIAL"
    # 처리한 표본 수 값이 1인지 확인
    assert result["coverage"]["processedSamples"] == 1
    # 마지막 요약 앞에 원본 시각 영의 프레임 기록이 보존됐는지 확인
    assert rows[-2]["kind"] == "FRAME" and rows[-2]["frame"]["timestampMs"] == 0
    # 관측 종류의 기대 자료 일치 확인
    assert rows[-1]["kind"] == "RUN_FAILURE"
    # 실패 단계의 기대 자료 일치 확인
    assert rows[-1]["failedStage"] == "DECODING"
    # 기록 행 목록의 선택 항목에 지정한 항목 미포함 확인
    assert "frame" not in rows[-1]

# 산출물 마감 동시 실패 시 추론 오류 보존 확인
def test_finalization_failure(tmp_path, monkeypatch):
    # 원본 입력 준비
    source = tmp_path / "source.mkv"
    # 디코더 검사용 합성 영상 실행
    video(source, "0.1")
    # 실제 진단 파일 기록기 준비
    actual_artifact = operational.DiagnosticArtifact
    # 실제 외부 실행을 대신할 시험 객체 정의
    class FaultyArtifact(actual_artifact):

        # 처리 자원 정리
        def __exit__(self, *args):
            # 실제 외부 실행을 대신할 시험 객체 정의
            class FaultyCompressor:

                # 버퍼 내보내기
                def flush(self, mode):
                    # 버퍼 내보내기의 예외 상황 재현
                    raise OSError("FINALIZE_FAILED")
            # 압축 기록기 준비
            self._compressor = FaultyCompressor()
            # 사용 자원의 종료 처리 반환
            return super().__exit__(*args)
    # 내부 진단을 저장할 기록기의 시험 대역 주입
    monkeypatch.setattr(operational, "DiagnosticArtifact", FaultyArtifact)
    # 자세 관측 오류 발생 기대
    with pytest.raises(RuntimeError, match="POSE_INFERENCE_FAILED") as caught:
        # 시험 프레임의 관측 결과 실행
        operational.observations(source, tmp_path / "output", bundle(fail_after=0), duration_ms=100)
    # 요구 자료형 충족 여부의 조건 충족 확인
    assert isinstance(caught.value.__cause__, OSError)
    # 문자열로 변환한 값의 기대 자료 일치 확인
    assert str(caught.value.__cause__) == "FINALIZE_FAILED"

# 마지막 관측 단계 시간 초과의 완료 보고 방지 확인
def test_late_deadline(tmp_path, monkeypatch):
    # 원본 입력 준비
    source = tmp_path / "source.mkv"
    # 디코더 검사용 합성 영상 실행
    video(source, "0.1")
    # 제어 가능한 시험 시계의 시험 항목 구성
    clock = [0.]
    # 마지막 관측 단계 시간 초과의 완료 보고 방지 의존성의 시험 대역 주입
    monkeypatch.setattr(operational, "time", SimpleNamespace(perf_counter=lambda: clock[0]))
    # 실제 외부 실행을 대신할 시험 객체 정의
    class SlowLinker:

        # 모의 갱신 결과 반환
        def links(self, *args):
            # 제어 가능한 시험 시계의 첫 항목의 1801점0 설정
            clock[0] = 1801.
            # 빈 목록 반환
            return ()
    # 선수 근접과 심판 신호를 연결할 후보 연결기의 시험 대역 주입
    monkeypatch.setattr(operational, "IncidentLinker", SlowLinker)
    # 시험 프레임의 관측 결과 생성
    result = operational.observations(
        source, tmp_path / "output", bundle(empty=True), duration_ms=100
    )
    # 처리 완료 상태 값이 일부만 처리한 상태인지 확인
    assert result["processingStatus"] == "PARTIAL"
    # 판단 보류 이유에 지정한 항목 포함 확인
    assert "OBSERVATION_RUNTIME_LIMIT" in result["summary"]["reasons"]

# 추가 표본 시도 없는 정확한 표본 상한의 성공 확인
def test_exact_cap(tmp_path, monkeypatch):
    # 원본 입력 준비
    source = tmp_path / "source.mkv"
    # 디코더 검사용 합성 영상 실행
    video(source, "0.1")
    # 추가 표본 시도 없는 정확한 표본 상한의 성공 의존성의 시험 대역 주입
    monkeypatch.setattr(operational, "MAX_PROCESSED_FRAMES", 1)
    # 시험 프레임의 관측 결과 생성
    result = operational.observations(
        source, tmp_path / "output", bundle(empty=True), duration_ms=100
    )
    # 처리 완료 상태 값이 처리 완료 상태인지 확인
    assert result["processingStatus"] == "COMPLETE"
    # 처리한 표본 수 값이 1인지 확인
    assert result["coverage"]["processedSamples"] == 1

# 후보 구간 한정 관측의 표본 제한과 연속성 분리 및 계약 정합 확인
def test_candidate_windows(tmp_path):
    # 1초 합성 영상 준비
    source = tmp_path / "windowed-op.mkv"
    video(source, "1.0")
    # 진행 보고 기록 공간 준비
    reported = []
    # 두 후보 구간만 지정해 로컬 관측 실행
    result = operational.observations(
        source,
        tmp_path / "output",
        bundle(empty=True),
        duration_ms=1000,
        windows=((0, 200), (600, 800)),
        progress=reported.append,
    )
    # 전체 스캔이 아니므로 부분 처리 상태와 후보 한정 사유 확인
    assert result["processingStatus"] == "PARTIAL"
    assert "CANDIDATE_WINDOWS_ONLY" in result["summary"]["reasons"]
    # 전체 영상 기준 기대 표본 수와 실제 처리 수 및 실패 없음 확인
    assert result["coverage"] == {
        "startMs": 0,
        "endMs": 1000,
        "sampleIntervalMs": 100,
        "expectedSamples": 10,
        "processedSamples": 4,
        "failedSamples": 0,
    }
    # 진행 콜백의 대상 표본 수가 후보 구간 합계인 4로 전달되는지 확인
    assert [item["expectedSamples"] for item in reported] == [4, 4, 4, 4]
    # 저장된 진단 헤더와 프레임 연속성 분리 확인
    rows = records(result)
    assert rows[0]["sampling"]["scope"] == "CANDIDATE_WINDOWS"
    frames = [row for row in rows if row["kind"] == "FRAME"]
    assert [row["frame"]["timestampMs"] for row in frames] == [0, 100, 600, 700]
    assert frames[0]["continuityId"] == frames[1]["continuityId"]
    assert frames[2]["continuityId"] > frames[1]["continuityId"]
    assert frames[2]["continuityId"] == frames[3]["continuityId"]

# 프레임 관측기 연결의 카메라 기록 직렬화와 미지정 시 생략 확인
def test_frame_observer(tmp_path, monkeypatch):
    # 원본 입력 준비
    source = tmp_path / "source.mkv"
    # 디코더 검사용 합성 영상 실행
    video(source)
    # 관측기 미지정 실행에서 프레임 카메라 키 미포함 확인
    baseline = operational.observations(
        source, tmp_path / "baseline", bundle(empty=True), duration_ms=500
    )
    baseline_frames = [row for row in records(baseline) if row["kind"] == "FRAME"]
    assert len(baseline_frames) == 5
    assert all("camera" not in row for row in baseline_frames)
    # 호출 인자와 전달된 기록 프레임의 카메라 보관 상태 추적
    calls = []
    seen_frames = []
    actual_tracker = operational.InteractionTracker

    # 전달된 기록 프레임의 카메라 필드를 수집하는 추적기 대역
    class SpyTracker(actual_tracker):

        # 상호작용 갱신 시 기록 프레임의 카메라 관측 보존
        def interactions(self, frame, roles):
            seen_frames.append(frame)
            return super().interactions(frame, roles)

    # 표본마다 합성 카메라 변환 기록 반환
    def observer(rgb, continuity_id, timestamp_ms):
        calls.append((rgb.shape, continuity_id, timestamp_ms))
        if timestamp_ms == 0:
            return {
                "state": "UNAVAILABLE",
                "reason": "NO_PREVIOUS_FRAME",
                "fromTimestampMs": None,
                "affine": None,
                "inlierRatio": None,
                "residual": None,
            }
        return {
            "state": "MEASURED",
            "reason": None,
            "fromTimestampMs": timestamp_ms - 100,
            "affine": [1.0, 0.0, 2.0, 0.0, 1.0, -1.0],
            "inlierRatio": 0.9,
            "residual": 0.2,
        }

    monkeypatch.setattr(operational, "InteractionTracker", SpyTracker)
    observed = operational.observations(
        source,
        tmp_path / "observed",
        bundle(empty=True),
        duration_ms=500,
        frame_observer=observer,
    )
    assert observed["processingStatus"] == "COMPLETE"
    assert calls == [((360, 320, 3), 0, ms) for ms in (0, 100, 200, 300, 400)]
    observed_frames = [row for row in records(observed) if row["kind"] == "FRAME"]
    assert len(observed_frames) == 5
    assert observed_frames[0]["camera"]["state"] == "UNAVAILABLE"
    assert observed_frames[1]["camera"]["state"] == "MEASURED"
    assert observed_frames[1]["camera"]["fromTimestampMs"] == 0
    assert all("camera" not in row["frame"] for row in observed_frames)
    assert [item.camera for item in seen_frames] == [row["camera"] for row in observed_frames]
    # 관측기가 빈 값을 반환하면 카메라 키 생략 확인
    seen_frames.clear()
    skipped = operational.observations(
        source,
        tmp_path / "skipped",
        bundle(empty=True),
        duration_ms=500,
        frame_observer=lambda rgb, continuity_id, timestamp_ms: None,
    )
    skipped_frames = [row for row in records(skipped) if row["kind"] == "FRAME"]
    assert all("camera" not in row for row in skipped_frames)
    assert all(item.camera is None for item in seen_frames)
    # 잘못된 카메라 기록 형식의 기록 프레임 거부 확인
    with pytest.raises(TypeError, match="RECORDED_CAMERA_INVALID"):
        operational.RecordedFrame(seen_frames[0].sample, (), 0, 0, camera="invalid")
    # 관측기 비사전 반환의 카메라 단계 실패 기록 확인
    failed = operational.observations(
        source,
        tmp_path / "failed",
        bundle(empty=True),
        duration_ms=500,
        frame_observer=lambda rgb, continuity_id, timestamp_ms: "invalid",
    )
    assert failed["processingStatus"] == "PARTIAL"
    assert records(failed)[-1]["failedStage"] == "CAMERA"

# 사용자 지정 표본 간격 적용과 허용 범위 밖 간격 거부 확인
def test_sample_interval(tmp_path):
    # 20fps 합성 영상 준비
    source = tmp_path / "high-fps.mkv"
    video(source, "0.5", "20")
    # 50밀리초 고주파 표본 관측 실행
    fast = operational.observations(
        source,
        tmp_path / "fast",
        bundle(empty=True),
        duration_ms=500,
        sample_interval_ms=50,
    )
    assert fast["processingStatus"] == "COMPLETE"
    assert fast["coverage"] == {
        "startMs": 0,
        "endMs": 500,
        "sampleIntervalMs": 50,
        "expectedSamples": 10,
        "processedSamples": 10,
        "failedSamples": 0,
    }
    fast_rows = records(fast)
    assert fast_rows[0]["sampling"]["intervalMs"] == 50
    assert fast_rows[0]["tracker"]["frame_rate"] == 20.0
    assert [row["frame"]["timestampMs"] for row in fast_rows if row["kind"] == "FRAME"] == list(
        range(0, 500, 50)
    )
    # 250밀리초 저주파 표본 관측 실행
    slow = operational.observations(
        source,
        tmp_path / "slow",
        bundle(empty=True),
        duration_ms=500,
        sample_interval_ms=250,
    )
    assert slow["processingStatus"] == "COMPLETE"
    assert slow["coverage"]["sampleIntervalMs"] == 250
    assert slow["coverage"]["expectedSamples"] == 2
    assert slow["coverage"]["processedSamples"] == 2
    assert [
        row["frame"]["timestampMs"] for row in records(slow) if row["kind"] == "FRAME"
    ] == [0, 250]
    # 허용 범위 밖 또는 비정수 표본 간격의 모델 실행 전 거부 확인
    for index, invalid in enumerate((49, 501, 0, -50, True, 100.0)):
        models = bundle(empty=True)
        output = tmp_path / f"invalid-{index}"
        with pytest.raises(ValueError, match="SAMPLE_INTERVAL_INVALID"):
            operational.observations(
                source, output, models, duration_ms=500, sample_interval_ms=invalid
            )
        assert not output.exists()
        assert models.detector.calls == 0
