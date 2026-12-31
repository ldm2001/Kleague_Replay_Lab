import ast
from hashlib import sha256
import json
from pathlib import Path
import sys
import cv2
import numpy as np
import pytest
from replay_video.domain.camera import SINGULAR, affine, chain, inverse, offset, original, point
from replay_video.infrastructure.camera import METHOD, CameraAdapter
from replay_video.infrastructure.context import FrameContext, frameContext

# 시험 대상 패키지의 최상위 경로 정의
ROOT = Path(__file__).resolve().parents[1] / "src" / "replay_video"
# 추정기 대역을 끼울 어댑터 모듈의 이름 경로 정의
TARGET = "replay_video.infrastructure.camera.frameContext"
# 어댑터 기록의 키 순서 정의
KEYS = ["state", "reason", "fromTimestampMs", "affine", "inlierRatio", "residual", "grassRatio"]
# 어댑터 기록에 허용하는 측정 불가 사유 정의
REASONS = {
    "NO_PREVIOUS_FRAME",
    "FRAME_SIZE_CHANGED",
    "LOW_GRASS_COVERAGE",
    "INSUFFICIENT_FEATURES",
    "TRACKING_FAILED",
    "INSUFFICIENT_TRACKS",
    "REGISTRATION_FAILED",
    "UNRELIABLE_REGISTRATION",
    "INSUFFICIENT_OVERLAP",
    "ESTIMATOR_ERROR",
}
# 아무것도 옮기지 않는 항등 변환 정의
IDENTITY = (1.0, 0.0, 0.0, 0.0, 1.0, 0.0)
# 회전과 배율과 이동이 섞인 시험 변환 정의
MIXED = (1.02, 0.03, 5.0, -0.03, 0.98, -2.0)

# 시험용 경기장 화면 반환
def pitch():
    # 질감·선분 합성 경기장의 전역 이동 정답 제어
    rng = np.random.default_rng(17)
    # 잔디색으로 채운 시험 화면 생성
    image = np.full((180, 320, 3), (35, 110, 35), dtype=np.uint8)
    # 카메라 이동을 추정할 특징점을 만들기 위한 약한 잡음 생성
    noise = rng.integers(0, 45, (180, 320), dtype=np.uint8)
    # 가운데 채널에만 잡음을 더해 RGB와 BGR에서 같은 화면 유지
    image[:, :, 1] += noise
    # 경기장 수평선에 해당하는 밝은 선 배치
    cv2.line(image, (20, 120), (300, 120), (240, 240, 240), 3)
    # 경기장 수직선에 해당하는 밝은 선 배치
    cv2.line(image, (160, 20), (160, 160), (240, 240, 240), 3)
    # 시험 화면을 호출자에게 반환
    return image

# 지정 픽셀만큼 평행 이동한 화면 반환
def shiftedFrame(image, dx=6, dy=3):
    # 화면의 세로와 가로 읽음
    height, width = image.shape[:2]
    # 같은 크기 화면 안에서 내용만 옮긴 결과 반환
    return cv2.warpAffine(image, np.float32([[1, 0, dx], [0, 1, dy]]), (width, height))

# 질감을 유지한 채 지정 크기로 키운 경기장 화면 반환
def wideFrame(width, height):
    # 잡음 덩어리가 뭉개지지 않도록 최근접 보간으로 확대한 화면 반환
    return cv2.resize(pitch(), (width, height), interpolation=cv2.INTER_NEAREST)

# 어댑터 기록마다 키와 어휘와 상태별 값 형식 확인
def recordSchema(*records):
    # 기록마다 확인
    for record in records:
        # 여섯 키가 정한 순서대로 있는지 확인
        assert list(record) == KEYS
        # JSON으로 쓰고 읽어도 같은 기록인지 확인
        assert json.loads(json.dumps(record)) == record
        # 측정된 기록인지 확인
        if record["state"] == "MEASURED":
            # 측정된 기록에 사유가 없는지 확인
            assert record["reason"] is None
            # 직전 표본 시각이 채워져 있는지 확인
            assert record["fromTimestampMs"] is not None
            # 변환이 여섯 개의 실수인지 확인
            assert [type(value) for value in record["affine"]] == [float] * 6
        else:
            # 측정 불가 상태 표기가 계약과 일치하는지 확인
            assert record["state"] == "UNAVAILABLE"
            # 사유가 허용 어휘 안에 있는지 확인
            assert record["reason"] in REASONS
            # 측정 불가 기록에 변환이 없는지 확인
            assert record["affine"] is None

# 새 어댑터에 같은 구간의 화면열을 차례로 넣은 기록 목록 반환
def adapterRecords(frames):
    # 이전 상태가 없는 새 어댑터 생성
    adapter = CameraAdapter()
    # 100ms 간격 시각으로 넣은 기록을 순서대로 모아 반환
    return [adapter.update(frame, 0, 1000 + 100 * index) for index, frame in enumerate(frames)]

# 호출 인자를 모으면서 실제 추정기를 그대로 부르는 대역 반환
def callSpy(calls):
    # 넘겨받은 두 화면을 기록하고 실제 추정 결과 반환
    def proxy(frame, previous=None, **_kwargs):
        # 현재 화면과 이전 화면을 호출 순서대로 기록
        calls.append((frame, previous))
        # 실제 추정기의 결과를 그대로 반환
        return frameContext(frame, previous)
    # 어댑터 모듈에 끼울 대역 반환
    return proxy

# 이전 화면이 있을 때만 고정 변환을 돌려주는 추정기 대역
def fixedContext(frame, previous=None, **_kwargs):
    # 이전 화면 없는 호출인지 확인
    if previous is None:
        # 분석 크기만 담은 측정 불가 결과 반환
        return FrameContext(
            width=640,
            height=360,
            grass_ratio=0.9,
            line_segments=(),
            camera_dx=None,
            camera_dy=None,
            residual_motion=None,
            inlier_ratio=None,
            quality_reason="NO_PREVIOUS_FRAME",
        )
    # 분석 좌표 기준의 알려진 변환을 담은 측정 결과 반환
    return FrameContext(
        width=640,
        height=360,
        grass_ratio=0.9,
        line_segments=(),
        camera_dx=5.0,
        camera_dy=2.0,
        residual_motion=0.01,
        inlier_ratio=0.9,
        quality_reason=None,
        camera_affine=(1.0, 0.3, 5.0, -0.3, 1.0, 2.0),
    )

# 기하 함수 대상 · 항등 변환의 점과 차 벡터 보존 확인
def test_geometry_identity():
    # 항등 변환이 점을 옮기지 않는지 확인
    assert point(IDENTITY, 12.5, -3.0) == (12.5, -3.0)
    # 항등 변환이 차 벡터를 바꾸지 않는지 확인
    assert offset(IDENTITY, 4.0, 5.0) == (4.0, 5.0)
    # 형식 확인이 같은 여섯 값을 실수 튜플로 돌려주는지 확인
    assert affine([1, 0, 0, 0, 1, 0]) == IDENTITY

# 기하 함수 대상 · 알려진 평행 이동과 배율 적용 확인
def test_geometry_affine():
    # 가로 2배 세로 절반 배율과 이동을 담은 변환 구성
    values = (2.0, 0.0, 6.0, 0.0, 0.5, 3.0)
    # 점에는 배율과 이동이 모두 적용되는지 확인
    assert point(values, 10.0, 20.0) == (26.0, 13.0)
    # 차 벡터에는 이동부가 빠지고 배율만 적용되는지 확인
    assert offset(values, 10.0, 20.0) == (20.0, 10.0)

# 기하 함수 대상 · 분석 좌표 변환과 원본 좌표 환산의 교환 관계 확인
def test_geometry_scaling():
    # 가로와 세로가 서로 다른 배율 구성
    kx, ky = 2.0, 3.0
    # 원본 좌표 기준으로 환산한 변환 계산
    scaled = original(MIXED, kx, ky)
    # 분석 좌표의 여러 점에서 두 경로 비교
    for x, y in ((0.0, 0.0), (320.0, 180.0), (640.0, 360.0), (17.0, 301.0)):
        # 분석 좌표에서 먼저 변환한 점 계산
        u, v = point(MIXED, x, y)
        # 원본으로 옮긴 뒤 환산한 변환을 적용한 점 계산
        moved = point(scaled, kx * x, ky * y)
        # 변환한 뒤 원본으로 옮긴 점과 일치하는지 확인
        assert moved == pytest.approx((kx * u, ky * v))
    # 배율이 1이면 변환이 그대로인지 확인
    assert original(MIXED, 1.0, 1.0) == MIXED

# 기하 함수 대상 · 첫 변환 뒤 둘째 변환 순서의 합성 확인
def test_geometry_chain():
    # 가로로 5만큼 옮기는 변환 구성
    shift = (1.0, 0.0, 5.0, 0.0, 1.0, 0.0)
    # 두 배로 키우는 변환 구성
    zoom = (2.0, 0.0, 0.0, 0.0, 2.0, 0.0)
    # 옮긴 뒤 키우면 이동까지 두 배가 되는지 확인
    assert point(chain(shift, zoom), 1.0, 1.0) == (12.0, 2.0)
    # 키운 뒤 옮기면 이동은 그대로인지 확인
    assert point(chain(zoom, shift), 1.0, 1.0) == (7.0, 2.0)
    # 일반 변환을 차례로 적용한 점 계산
    expected = point(zoom, *point(MIXED, 40.0, -7.0))
    # 합성 변환의 점이 차례로 적용한 점과 일치하는지 확인
    assert point(chain(MIXED, zoom), 40.0, -7.0) == pytest.approx(expected)

# 기하 함수 대상 · 역변환과 합성의 항등 복원 확인
def test_geometry_inverse():
    # 시험 변환의 역변환 계산
    back = inverse(MIXED)
    # 변환 뒤 역변환이 항등인지 확인
    assert chain(MIXED, back) == pytest.approx(IDENTITY, abs=1e-12)
    # 역변환 뒤 변환이 항등인지 확인
    assert chain(back, MIXED) == pytest.approx(IDENTITY, abs=1e-12)
    # 옮긴 점을 역변환으로 되돌리면 처음 점인지 확인
    assert point(back, *point(MIXED, 123.0, 45.0)) == pytest.approx((123.0, 45.0))

# 기하 함수 대상 · 되돌릴 수 없는 변환의 빈 역변환 확인
def test_geometry_singular():
    # 두 행이 비례하는 변환의 역변환이 없는지 확인
    assert inverse((1.0, 2.0, 0.0, 2.0, 4.0, 0.0)) is None
    # 모든 값이 0인 변환의 역변환이 없는지 확인
    assert inverse((0.0, 0.0, 0.0, 0.0, 0.0, 0.0)) is None
    # 행렬식이 하한보다 작은 변환의 역변환이 없는지 확인
    assert inverse((1e-5, 0.0, 0.0, 0.0, 1e-5, 0.0)) is None
    # 행렬식이 하한보다 큰 변환은 역변환이 있는지 확인
    assert inverse((1e-4, 0.0, 0.0, 0.0, 1e-4, 0.0)) is not None
    # 하한 값이 계약과 일치하는지 확인
    assert SINGULAR == 1e-9

# 기하 함수 대상 · 형식이 틀린 변환 거부 확인
@pytest.mark.parametrize(
    "values",
    [
        (1.0, 0.0, 0.0, 0.0, 1.0),
        (1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0),
        (1.0, 0.0, float("nan"), 0.0, 1.0, 0.0),
        (1.0, 0.0, float("inf"), 0.0, 1.0, 0.0),
        (1.0, 0.0, None, 0.0, 1.0, 0.0),
        ("a", "b", "c", "d", "e", "f"),
        None,
        7,
    ],
)
def test_invalid_affine(values):
    # 변환을 받는 모든 함수의 호출 구성
    calls = (
        lambda: affine(values),
        lambda: point(values, 0.0, 0.0),
        lambda: offset(values, 0.0, 0.0),
        lambda: original(values, 1.0, 1.0),
        lambda: chain(values, IDENTITY),
        lambda: chain(IDENTITY, values),
        lambda: inverse(values),
    )
    # 함수마다 같은 오류로 거부하는지 확인
    for call in calls:
        # 형식이 틀린 변환 거부를 위한 예상 예외 확인
        with pytest.raises(ValueError, match="invalid-camera-affine"):
            # 형식이 틀린 변환으로 함수 호출
            call()

# 기하 함수 대상 · 쓸 수 없는 환산 배율 거부 확인
@pytest.mark.parametrize(
    "kx, ky",
    [(0.0, 1.0), (1.0, 0.0), (-2.0, 1.0), (1.0, float("nan")), (float("inf"), 1.0)],
)
def test_invalid_scale(kx, ky):
    # 쓸 수 없는 배율 거부를 위한 예상 예외 확인
    with pytest.raises(ValueError, match="invalid-camera-scale"):
        # 유한한 양수가 아닌 배율로 환산 호출
        original(IDENTITY, kx, ky)

# 기하 함수 대상 · 표준 라이브러리만 가져오는 순수 모듈 확인
def test_geometry_stdlib():
    # 기하 모듈의 구문 트리 읽음
    tree = ast.parse((ROOT / "domain" / "camera.py").read_text(encoding="utf-8"))
    # 가져온 최상위 모듈 이름 모음 초기화
    names = set()
    # 구문 트리의 모든 가져오기 구문 확인
    for node in ast.walk(tree):
        # 모듈 전체 가져오기인지 확인
        if isinstance(node, ast.Import):
            # 가져온 모듈의 최상위 이름 기록
            names.update(alias.name.split(".")[0] for alias in node.names)
        # 이름 가져오기인지 확인
        if isinstance(node, ast.ImportFrom):
            # 패키지 안의 다른 모듈을 상대 경로로 가져오지 않는지 확인
            assert node.level == 0
            # 가져온 모듈의 최상위 이름 기록
            names.add(node.module.split(".")[0])
    # 가져온 모듈이 모두 표준 라이브러리인지 확인
    assert names <= sys.stdlib_module_names
    # cv2와 numpy를 가져오지 않는지 확인
    assert not names & {"cv2", "numpy"}

# 어댑터 대상 · 첫 표본의 여섯 키와 이전 화면 없음 기록 확인
def test_adapter_initial():
    # 이전 상태가 없는 새 어댑터 생성
    adapter = CameraAdapter()
    # 첫 표본 기록 생성
    record = adapter.update(pitch(), 0, 1000)
    # 키와 어휘와 값 형식 확인
    recordSchema(record)
    # 이전 화면이 없어 측정하지 못한 기록인지 확인
    assert record["state"] == "UNAVAILABLE"
    assert record["reason"] == "NO_PREVIOUS_FRAME"
    assert record["fromTimestampMs"] is None
    assert record["affine"] is None
    assert record["inlierRatio"] is None
    assert record["residual"] is None
    assert record["grassRatio"] >= 0.2
    # 추정기가 돌려준 분석 크기를 보관하는지 확인
    assert adapter.analysis == (320, 180)

# 어댑터 대상 · 알려진 평행 이동의 원본 픽셀 측정 확인
def test_adapter_shift():
    # 기준 화면 생성
    before = pitch()
    # 같은 구간의 두 표본 기록 생성
    first, second = adapterRecords([before, shiftedFrame(before)])
    # 두 기록의 키와 어휘와 값 형식 확인
    recordSchema(first, second)
    # 둘째 표본이 측정됐는지 확인
    assert second["state"] == "MEASURED"
    # 직전 표본의 시각을 담는지 확인
    assert second["fromTimestampMs"] == 1000
    # 변환의 여섯 값 읽음
    a, b, tx, c, d, ty = second["affine"]
    # 이동부가 알려진 이동량과 일치하는지 확인
    assert (tx, ty) == pytest.approx((6, 3), abs=0.7)
    # 선형부가 항등에 가까운지 확인
    assert (a, b, c, d) == pytest.approx((1, 0, 0, 1), abs=0.02)
    # 추정기의 일치 비율을 그대로 담는지 확인
    assert second["inlierRatio"] >= 0.65
    # 기본 경로는 잔차 계산 생략
    assert second["residual"] is None

# 어댑터 대상 · 분석 좌표 변환의 원본 픽셀 환산 확인
def test_adapter_rescaling(monkeypatch):
    # 분석 크기 640×360과 알려진 변환을 돌려주는 추정기 대역 연결
    monkeypatch.setattr(TARGET, fixedContext)
    # 가로 배율 2와 세로 배율 3이 되는 원본 화면 생성
    frame = np.zeros((1080, 1280, 3), dtype=np.uint8)
    # 이전 상태가 없는 새 어댑터 생성
    adapter = CameraAdapter()
    # 이전 화면이 될 첫 표본 입력
    adapter.update(frame, 0, 1000)
    # 측정 대상인 둘째 표본 기록 생성
    record = adapter.update(frame, 0, 1100)
    # 키와 어휘와 값 형식 확인
    recordSchema(record)
    # 축마다 다른 배율로 환산한 여섯 값인지 확인
    assert record["affine"] == pytest.approx([1.0, 0.2, 10.0, -0.45, 1.0, 6.0])
    # 일치 비율과 잔차를 그대로 담는지 확인
    assert (record["inlierRatio"], record["residual"]) == (0.9, 0.01)
    # 같은 호출이 돌려준 분석 크기를 보관하는지 확인
    assert adapter.analysis == (640, 360)

# 어댑터 대상 · 가로 640 초과 실제 화면의 원본 픽셀 측정 확인
def test_adapter_wide():
    # 분석 크기의 두 배인 기준 화면 생성
    before = wideFrame(1280, 720)
    # 원본 픽셀로 가로 12 세로 6만큼 옮긴 두 표본 기록 생성
    _, record = adapterRecords([before, shiftedFrame(before, 12, 6)])
    # 키와 어휘와 값 형식 확인
    recordSchema(record)
    # 둘째 표본이 측정됐는지 확인
    assert record["state"] == "MEASURED"
    # 이동부가 분석 픽셀이 아닌 원본 픽셀 이동량인지 확인
    assert (record["affine"][2], record["affine"][5]) == pytest.approx((12, 6), abs=1.4)

# 어댑터 대상 · 거절 뒤 이전 화면 교체와 다음 표본의 직전 시각 확인
def test_adapter_rejection():
    # 기준 화면 생성
    before = pitch()
    # 잔디가 없는 회색 화면 생성
    grey = np.full((180, 320, 3), 128, dtype=np.uint8)
    # 기준 화면과 회색 화면과 기준 화면과 이동 화면의 기록 생성
    _, rejected, after, recovered = adapterRecords([before, grey, before, shiftedFrame(before)])
    # 세 기록의 키와 어휘와 값 형식 확인
    recordSchema(rejected, after, recovered)
    # 회색 화면이 잔디 부족으로 거절되고 직전 시각을 담는지 확인
    assert (rejected["reason"], rejected["fromTimestampMs"]) == ("LOW_GRASS_COVERAGE", 1000)
    # 다음 표본이 거절된 회색 화면과 짝지어지는지 확인
    assert (after["reason"], after["fromTimestampMs"]) == ("LOW_GRASS_COVERAGE", 1100)
    # 그다음 표본은 바로 앞 표본과 짝지어져 측정되는지 확인
    assert (recovered["state"], recovered["fromTimestampMs"]) == ("MEASURED", 1200)

# 어댑터 대상 · OpenCV 오류의 측정 불가 기록과 이전 화면 교체 확인
def test_adapter_error(monkeypatch):
    # 이전 화면 전달 여부를 모을 목록 초기화
    calls = []
    # 둘째 호출에서만 OpenCV 오류를 내는 추정기 대역
    def errorStub(frame, previous=None, **_kwargs):
        # 이전 화면을 넘겨받았는지 기록
        calls.append(previous is not None)
        # 둘째 호출인지 확인
        if len(calls) == 2:
            # OpenCV 내부 오류 재현
            raise cv2.error("forced")
        # 그 밖의 호출은 실제 추정 결과 반환
        return frameContext(frame, previous)
    # 오류를 내는 추정기 대역 연결
    monkeypatch.setattr(TARGET, errorStub)
    # 기준 화면 생성
    before = pitch()
    # 오류가 나는 둘째 표본과 그다음 표본의 기록 생성
    _, failed, after = adapterRecords([before, before, shiftedFrame(before)])
    # 두 기록의 키와 어휘와 값 형식 확인
    recordSchema(failed, after)
    # 오류가 예외 대신 측정 불가 기록으로 남는지 확인
    assert failed == {
        "state": "UNAVAILABLE",
        "reason": "ESTIMATOR_ERROR",
        "fromTimestampMs": 1000,
        "affine": None,
        "inlierRatio": None,
        "residual": None,
        "grassRatio": None,
    }
    # 오류 뒤에도 이전 화면을 교체해 다음 표본이 오류 표본과 짝지어지는지 확인
    assert (after["state"], after["fromTimestampMs"]) == ("MEASURED", 1100)
    # 첫 호출만 이전 화면 없이 불렸는지 확인
    assert calls == [False, True, True]

# 어댑터 대상 · 이전 화면 없는 표본의 OpenCV 오류 기록 확인
def test_initial_error(monkeypatch):
    # 항상 OpenCV 오류를 내는 추정기 대역
    def errorStub(frame, previous=None, **_kwargs):
        # OpenCV 내부 오류 재현
        raise cv2.error("forced")
    # 오류를 내는 추정기 대역 연결
    monkeypatch.setattr(TARGET, errorStub)
    # 이전 상태가 없는 새 어댑터 생성
    adapter = CameraAdapter()
    # 첫 표본 기록 생성
    record = adapter.update(pitch(), 0, 1000)
    # 키와 어휘와 값 형식 확인
    recordSchema(record)
    # 보관한 이전 화면이 없어 직전 시각이 비어 있는지 확인
    assert (record["reason"], record["fromTimestampMs"]) == ("ESTIMATOR_ERROR", None)
    # 추정기가 결과를 내지 못해 분석 크기가 비어 있는지 확인
    assert adapter.analysis is None

# 어댑터 대상 · 연속 구간 변경 시 이전 화면 폐기 확인
def test_continuity_change(monkeypatch):
    # 추정기 호출 인자를 모을 목록 초기화
    calls = []
    # 실제 추정기를 그대로 부르는 대역 연결
    monkeypatch.setattr(TARGET, callSpy(calls))
    # 기준 화면 생성
    before = pitch()
    # 이전 상태가 없는 새 어댑터 생성
    adapter = CameraAdapter()
    # 첫 구간의 표본 입력
    adapter.update(before, 0, 1000)
    # 구간 번호가 바뀐 표본 기록 생성
    changed = adapter.update(shiftedFrame(before), 1, 1100)
    # 새 구간의 다음 표본 기록 생성
    after = adapter.update(shiftedFrame(shiftedFrame(before)), 1, 1200)
    # 두 기록의 키와 어휘와 값 형식 확인
    recordSchema(changed, after)
    # 구간이 바뀐 표본에 이전 화면이 넘어가지 않았는지 확인
    assert calls[1][1] is None
    # 구간이 바뀐 표본이 이전 화면 없음으로 기록되는지 확인
    assert (changed["reason"], changed["fromTimestampMs"]) == ("NO_PREVIOUS_FRAME", None)
    # 새 구간의 다음 표본은 측정되는지 확인
    assert (after["state"], after["fromTimestampMs"]) == ("MEASURED", 1100)

# 어댑터 대상 · 같은 구간 안 원본 화면 크기 변경 기록 확인
def test_size_change(monkeypatch):
    # 추정기 호출 인자를 모을 목록 초기화
    calls = []
    # 실제 추정기를 그대로 부르는 대역 연결
    monkeypatch.setattr(TARGET, callSpy(calls))
    # 이전 상태가 없는 새 어댑터 생성
    adapter = CameraAdapter()
    # 분석 크기가 640×360이 되는 큰 화면 입력
    adapter.update(wideFrame(1920, 1080), 0, 1000)
    # 분석 크기는 같고 원본 크기만 다른 화면의 기록 생성
    changed = adapter.update(wideFrame(1280, 720), 0, 1100)
    # 새 크기의 다음 표본 기록 생성
    after = adapter.update(shiftedFrame(wideFrame(1280, 720), 12, 6), 0, 1200)
    # 두 기록의 키와 어휘와 값 형식 확인
    recordSchema(changed, after)
    # 크기가 다른 이전 화면이 추정기에 넘어가지 않았는지 확인
    assert calls[1][1] is None
    # 크기 변경 사유와 직전 시각을 함께 담는지 확인
    assert (changed["reason"], changed["fromTimestampMs"]) == ("FRAME_SIZE_CHANGED", 1000)
    # 다음 표본은 새 크기의 직전 표본과 짝지어져 측정되는지 확인
    assert (after["state"], after["fromTimestampMs"]) == ("MEASURED", 1100)
    # 관측한 분석 크기가 두 원본 크기에서 같은지 확인
    assert adapter.analysis == (640, 360)

# 어댑터 대상 · RGB 입력의 BGR 전달과 호출자 배열 미보관 확인
def test_bgr_copy(monkeypatch):
    # 추정기 호출 인자를 모을 목록 초기화
    calls = []
    # 실제 추정기를 그대로 부르는 대역 연결
    monkeypatch.setattr(TARGET, callSpy(calls))
    # 기준 화면 생성
    rgb = pitch()
    # 첫 채널만 다른 값으로 채워 R과 B가 다른 화면 구성
    rgb[:, :, 0] = 200
    # 첫 표본 입력
    CameraAdapter().update(rgb, 0, 1000)
    # 추정기에 넘어간 현재 화면 읽음
    passed = calls[0][0]
    # 넘어간 화면의 첫 채널이 입력의 B 채널인지 확인
    assert np.array_equal(passed[:, :, 0], rgb[:, :, 2])
    # 넘어간 화면의 셋째 채널이 입력의 R 채널인지 확인
    assert np.array_equal(passed[:, :, 2], rgb[:, :, 0])
    # 연속 배열로 넘어갔는지 확인
    assert passed.flags["C_CONTIGUOUS"]
    # 호출자 배열과 기억 공간을 나누지 않는지 확인
    assert not np.shares_memory(passed, rgb)

# 어댑터 대상 · 호출자가 입력 배열을 바꿔도 유지되는 이전 화면 확인
def test_previous_copy():
    # 기준 화면 생성
    before = pitch()
    # 이동 화면 생성
    after = shiftedFrame(before)
    # 이전 상태가 없는 새 어댑터 생성
    adapter = CameraAdapter()
    # 기준 화면을 첫 표본으로 입력
    adapter.update(before, 0, 1000)
    # 호출자가 입력 배열을 지운 상황 재현
    before[:] = 0
    # 이동 화면의 기록 생성
    record = adapter.update(after, 0, 1100)
    # 키와 어휘와 값 형식 확인
    recordSchema(record)
    # 지워지기 전 화면과 짝지어져 측정되는지 확인
    assert record["state"] == "MEASURED"
    # 이동부가 알려진 이동량과 일치하는지 확인
    assert (record["affine"][2], record["affine"][5]) == pytest.approx((6, 3), abs=0.7)

# 어댑터 대상 · 같은 입력 두 번의 같은 출력 확인
def test_adapter_determinism():
    # 기준 화면 생성
    before = pitch()
    # 측정과 거절이 섞인 화면열 구성
    frames = [
        before,
        shiftedFrame(before),
        shiftedFrame(shiftedFrame(before)),
        np.full((180, 320, 3), 128, dtype=np.uint8),
    ]
    # 새 어댑터 둘의 기록이 완전히 같은지 확인
    assert adapterRecords(frames) == adapterRecords(frames)

# 어댑터 대상 · 숨기지 않는 예외의 전파와 상태 유지 확인
def test_invalid_frame():
    # 기준 화면 생성
    before = pitch()
    # 이전 상태가 없는 새 어댑터 생성
    adapter = CameraAdapter()
    # 기준 화면을 첫 표본으로 입력
    adapter.update(before, 0, 1000)
    # 최소 크기에 못 미치는 화면 거부를 위한 예상 예외 확인
    with pytest.raises(ValueError, match="invalid-context-frame"):
        # 추정기가 거부하는 작은 화면 입력
        adapter.update(np.zeros((8, 8, 3), dtype=np.uint8), 0, 1100)
    # 배열이 아닌 입력 거부를 위한 예상 예외 확인
    with pytest.raises(TypeError):
        # 화면이 아닌 값 입력
        adapter.update(None, 0, 1150)
    # 예외 뒤의 다음 표본 기록 생성
    record = adapter.update(shiftedFrame(before), 0, 1200)
    # 키와 어휘와 값 형식 확인
    recordSchema(record)
    # 예외가 난 표본을 건너뛰고 처음 표본과 짝지어지는지 확인
    assert (record["state"], record["fromTimestampMs"]) == ("MEASURED", 1000)

# 어댑터 대상 · 방법 판본과 OpenCV 판과 관련 파일 해시 출처 확인
def test_adapter_provenance():
    # 새 어댑터의 출처 정보 읽음
    provenance = CameraAdapter().provenance
    # 방법 판본이 계약과 일치하는지 확인
    assert provenance["method"] == METHOD == "camera-affine-registration-v1"
    # 적재한 OpenCV 판을 담는지 확인
    assert provenance["opencv"] == cv2.__version__
    # 출력값을 정하는 세 파일의 실제 해시 계산
    expected = {
        name: sha256((ROOT / name).read_bytes()).hexdigest()
        for name in ("infrastructure/context.py", "infrastructure/camera.py", "domain/camera.py")
    }
    # 세 파일의 해시가 실제 파일 내용과 일치하는지 확인
    assert provenance["sourceFilesSha256"] == expected
    # 출처 정보의 키가 계약과 일치하는지 확인
    assert list(provenance) == ["method", "opencv", "sourceFilesSha256"]

# 어댑터 대상 · 선분과 잔차 생략 및 이전 마스크·회색조·KLT 캐싱과 비연속 초기화 확인
def test_adapter_caching_and_reset(monkeypatch):
    seen = []

    # 호출 인자와 캐시 상태를 기록하며 실제 추정기 호출
    def spyContext(frame, previous=None, **kwargs):
        seen.append(
            {
                "previous": previous,
                "compute_lines": kwargs.get("compute_lines"),
                "compute_residual": kwargs.get("compute_residual"),
                "current_field": kwargs.get("current_field"),
                "current_gray": kwargs.get("current_gray"),
                "previous_grass": kwargs.get("previous_grass"),
                "previous_gray": kwargs.get("previous_gray"),
                "klt_age_before": (
                    kwargs["klt_state"].get("age")
                    if isinstance(kwargs.get("klt_state"), dict)
                    else None
                ),
            }
        )
        return frameContext(frame, previous, **kwargs)

    monkeypatch.setattr(TARGET, spyContext)
    frame0 = pitch()
    frame1 = shiftedFrame(frame0, 4, 2)
    frame2 = shiftedFrame(frame1, 4, 2)
    frame3 = shiftedFrame(frame2, 4, 2)
    frame4 = shiftedFrame(frame3, 4, 2)
    adapter = CameraAdapter()
    r0 = adapter.update(frame0, 0, 1000)
    r1 = adapter.update(frame1, 0, 1100)
    r2 = adapter.update(frame2, 0, 1200)
    # 비연속 시각 점프 시 KLT 상태 초기화 확인
    r3 = adapter.update(frame3, 0, 2200)
    # 컷 전환 시 이전 프레임과 KLT 상태 초기화 확인
    r4 = adapter.update(frame4, 1, 2300)
    recordSchema(r0, r1, r2, r3, r4)
    assert all(item["compute_lines"] is False for item in seen)
    assert all(item["compute_residual"] is False for item in seen)
    # 둘째 표본이 직전 잔디 마스크와 회색조 배열을 재사용하는지 확인
    assert seen[1]["previous_grass"] is seen[0]["current_field"][0]
    assert seen[1]["previous_gray"] is seen[0]["current_gray"]
    # 연속 셋째 표본에서 KLT 캐시가 재사용되는지 확인
    assert seen[2]["klt_age_before"] == 1
    # 비연속 점프 표본과 컷 전환 표본에서 KLT 상태가 초기화됐는지 확인
    assert seen[3]["klt_age_before"] is None
    assert seen[4]["previous"] is None
    assert seen[4]["klt_age_before"] is None
    # 잔차 계산 옵션을 명시하면 잔차 수치를 그대로 산출하는지 확인
    with_residual = CameraAdapter(compute_residual=True)
    with_residual.update(frame0, 0, 1000)
    measured = with_residual.update(frame1, 0, 1100)
    assert measured["state"] == "MEASURED"
    assert measured["residual"] is not None and measured["residual"] < 0.02

# 비경기장 첫 프레임 잔디 비율 전달과 비경기장 판정 연동 확인
def test_first_frame_grass_ratio_reports_non_pitch():
    grey = np.full((180, 320, 3), 128, dtype=np.uint8)
    first_non_pitch = CameraAdapter().update(grey, 0, 0)
    first_pitch = CameraAdapter().update(pitch(), 0, 0)
    recordSchema(first_non_pitch, first_pitch)
    assert first_non_pitch["reason"] == "NO_PREVIOUS_FRAME"
    assert 0.0 <= first_non_pitch["grassRatio"] < 0.2
    assert first_pitch["reason"] == "NO_PREVIOUS_FRAME"
    assert first_pitch["grassRatio"] >= 0.2
    perception = pytest.importorskip("replay_perception.operational")
    assert perception.nonPitchCamera(first_non_pitch) is True
    assert perception.nonPitchCamera(first_pitch) is False
