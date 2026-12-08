from __future__ import annotations
from hashlib import sha256
from pathlib import Path
from typing import Any
import cv2
import numpy as np
from ..domain.camera import original
from .context import frameContext

# 기존 화면 정합 추정기를 인식 표본에 연결하는 방법 판본 정의
METHOD = "camera-affine-registration-v1"
# 출력값을 정하는 Worker 파일의 패키지 기준 경로 정의
SOURCES = (
    "infrastructure/context.py",
    "infrastructure/camera.py",
    "domain/camera.py",
)

# 출력값을 정하는 Worker 파일별 sha256 반환
def sources() -> dict[str, str]:
    # 이 파일이 놓인 패키지의 최상위 경로 계산
    root = Path(__file__).resolve().parents[1]
    # 파일 내용 해시를 경로별로 모아 반환
    return {
        name: sha256((root / name).read_bytes()).hexdigest()
        for name in SOURCES
    }

# 인식 표본마다 직전 표본 대비 카메라 변환을 기록하는 어댑터
class CameraAdapter:
    # 출처 정보와 이전 화면 보관 상태 초기화
    def __init__(self) -> None:
        # 방법 판본과 OpenCV 판과 관련 파일 해시 기록
        self.provenance: dict[str, Any] = {
            "method": METHOD,
            "opencv": cv2.__version__,
            "sourceFilesSha256": sources(),
        }
        # 추정기가 마지막으로 돌려준 분석 가로와 세로 보관
        self.analysis: tuple[int, int] | None = None
        # 직전 표본의 BGR 화면 보관
        self._frame: np.ndarray | None = None
        # 직전 표본의 시각 보관
        self._time: int | None = None
        # 직전 표본의 연속 구간 번호 보관
        self._continuity: int | None = None

    # 표본 한 장의 직전 표본 대비 변환 기록 반환
    def update(self, rgb: np.ndarray, continuity: int, timestamp_ms: int) -> dict[str, Any]:
        # 추정기의 BGR 입력 기준에 맞춰 채널 순서를 뒤집은 연속 사본 생성
        frame = np.ascontiguousarray(rgb[..., ::-1])
        # 직전 표본과 같은 연속 구간인지 확인
        same = continuity == self._continuity
        # 같은 구간일 때만 직전 화면을 비교 대상으로 선택
        previous = self._frame if same else None
        # 같은 구간일 때만 직전 시각을 기록 대상으로 선택
        origin = self._time if same else None
        # 같은 구간 안에서 원본 화면 크기가 바뀌었는지 확인
        changed = previous is not None and previous.shape != frame.shape
        try:
            # 크기가 바뀐 쌍은 추정기에 넘기지 않고 현재 화면만 측정
            context = frameContext(frame, None if changed else previous)
        except cv2.error:
            # OpenCV 내부 오류는 측정 불가로 기록하도록 결과 없음으로 둠
            context = None
        # 추정기가 결과를 내지 못했는지 확인
        if context is None:
            # OpenCV 내부 오류를 측정 불가 사유로 기록
            reason = "ESTIMATOR_ERROR"
        # 추정기에 넘기지 않은 크기 변경 쌍인지 확인
        elif changed:
            # 원본 화면 크기 변경을 측정 불가 사유로 기록
            reason = "FRAME_SIZE_CHANGED"
        else:
            # 추정기의 품질 제한 사유를 그대로 기록
            reason = context.quality_reason
        # 측정하지 못한 표본의 변환을 빈 값으로 초기화
        values = None
        # 측정된 표본인지 확인
        if context is not None and reason is None:
            # 같은 호출이 돌려준 분석 크기로 원본 좌표 변환 계산
            values = list(
                original(
                    context.camera_affine,
                    frame.shape[1] / context.width,
                    frame.shape[0] / context.height,
                )
            )
        # 추정 성공 여부와 관계없이 이전 화면을 현재 화면으로 교체
        self._frame = frame
        # 이전 시각을 현재 표본 시각으로 교체
        self._time = timestamp_ms
        # 이전 연속 구간 번호를 현재 표본 번호로 교체
        self._continuity = continuity
        # 추정기가 결과를 돌려줬는지 확인
        if context is not None:
            # 관측한 분석 가로와 세로 보관
            self.analysis = (context.width, context.height)
        # 측정 상태와 사유와 원본 좌표 변환을 묶은 기록 반환
        return {
            "state": "MEASURED" if reason is None else "UNAVAILABLE",
            "reason": reason,
            "fromTimestampMs": origin,
            "affine": values,
            "inlierRatio": None if context is None else context.inlier_ratio,
            "residual": None if context is None else context.residual_motion,
        }
