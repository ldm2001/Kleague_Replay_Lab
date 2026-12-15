# 불변 관측 복사와 수정 오류 도구 읽음
from dataclasses import replace
# 압축 진단 기록 읽기 도구 읽음
import gzip
# 기록 직렬화와 읽기 도구 읽음
import json
# 격리 명령 실행 도구 읽음
import subprocess
# 시험에 필요한 인식 구현과 자료 계약 읽음
from replay_perception.models import Detection
# 시험에 필요한 인식 구현과 자료 계약 읽음
from replay_perception.observations import RoleDetection
# 시험에 필요한 인식 구현과 자료 계약 읽음
from replay_perception.operational import ObserverModels
# 공용 시험 장면 생성 도우미 읽음
from .scene import scene

# 시험 영상 생성
def video(path, duration="0.5", fps="10"):
    # 시험 명령 실행 결과 생성
    result = subprocess.run(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-n",
            "-f",
            "lavfi",
            "-i",
            f"color=c=0x2d822d:s=320x360:r={fps}:d={duration}",
            "-c:v",
            "ffv1",
            str(path),
        ],
        capture_output=True,
        # 문자열 자료의 호출 조건 지정
        text=True,
        # 제한 시간의 호출 조건 지정
        timeout=20,
    )
    # 외부 명령 종료 코드 값이 0인지 확인
    assert result.returncode == 0, result.stderr

# 실제 외부 실행을 대신할 시험 객체 정의
class Detector:
    # 원본과 모델 출처의 시험 항목 구성
    provenance = {
        # 승인 모델 식별자의 시험값 지정
        "model_id": "synthetic-detector",
        # 고정 모델 판본의 시험값 지정
        "revision": "test",
        # 자산 파일 명세의 시험값 지정
        "files": {"model.safetensors": "a" * 64},
    }

    # 초기 상태와 입력 계약 구성
    def __init__(self, empty=False):
        # 호출 이력의 0 설정
        self.calls = 0
        # 빈 검출 결과 준비
        self.empty = empty

    # 모의 예측 반환
    def predict(self, rgb):
        # 호출 이력 갱신
        self.calls += 1
        # 배열 차원 값이 360 · 320 · 3인지 확인
        assert rgb.shape == (360, 320, 3)
        # 모의 예측 결과 반환
        return () if self.empty else (Detection(0, "person", (100, 55, 180, 278), .99),)

# 실제 외부 실행을 대신할 시험 객체 정의
class Roles:
    # 원본과 모델 출처의 시험 항목 구성
    provenance = {
        # 승인 모델 식별자의 시험값 지정
        "model_id": "synthetic-role",
        # 고정 모델 판본의 시험값 지정
        "revision": "test",
        # 자산 파일 명세의 시험값 지정
        "files": {"yolo-football-player-detection.pt": "b" * 64},
    }
    # 마지막 입력 좌표 변환의 값 없음 설정
    transform = None

    # 초기 상태와 입력 계약 구성
    def __init__(self):
        # 호출 이력의 0 설정
        self.calls = 0

    # 모의 예측 반환
    def predict(self, rgb):
        # 호출 이력 갱신
        self.calls += 1
        # 역할 모델의 상자와 점수 관측 반환
        return (RoleDetection(0, "referee", (100, 55, 180, 278), .99),)

# 실제 외부 실행을 대신할 시험 객체 정의
class Poses:
    # 원본과 모델 출처의 시험 항목 구성
    provenance = {
        # 승인 모델 식별자의 시험값 지정
        "model_id": "synthetic-pose",
        # 고정 모델 판본의 시험값 지정
        "revision": "test",
        # 자산 파일 명세의 시험값 지정
        "files": {"model.safetensors": "c" * 64},
    }

    # 초기 상태와 입력 계약 구성
    def __init__(self, fail_after=None):
        # 호출 이력의 0 설정
        self.calls = 0
        # 실패 전 허용할 처리 수 준비
        self.fail_after = fail_after

    # 모의 예측 반환
    def predict(self, rgb, detections):
        # 모의 예측 입력의 조건에 따른 분기
        if self.fail_after is not None and self.calls >= self.fail_after:
            # 모의 예측의 예외 상황 재현
            raise RuntimeError("POSE_INFERENCE_FAILED")
        # 호출 이력 갱신
        self.calls += 1
        # 기준 시험 객체 준비
        prototype = scene(kind="none", boundary=False)[2][0]
        # 지정 필드만 바꾼 시험 관측 목록의 비교 자료 반환
        return tuple(
            replace(prototype, detection_id=item.detection_id, source_box=item.box)
            for item in detections
        )

# 모델 묶음 생성
def bundle(**kwargs):
    # 모델 묶음 결과 반환
    return ObserverModels(
        Detector(empty=kwargs.get("empty", False)),
        Roles(),
        Poses(fail_after=kwargs.get("fail_after")),
    )

# 저장 기록 읽음
def records(result):
    # 파일 또는 연결 자원의 사용 구간 시작
    with gzip.open(result["artifact"]["path"], "rt") as stream:
        # 직렬화 문자열에서 읽은 자료 목록 반환
        return [json.loads(line) for line in stream]
