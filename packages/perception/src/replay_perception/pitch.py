"""승인 PnLCalib 가중치와 클린룸 OpenCV 기반 FIFA 105x68m 피치 호모그래피 관측"""
from __future__ import annotations
from dataclasses import dataclass
import hashlib
from io import BytesIO
import math
import os
from pathlib import Path
from types import SimpleNamespace
from typing import Any
import cv2
import numpy as np
from .hrnet import hrnetModel
from .weights import verification

# 피치 가중치 파일 이름 정의
_KP_CHECKPOINT = "SV_kp"
# 피치 라인 가중치 파일 이름 정의
_LINE_CHECKPOINT = "SV_lines"
# 단일 체크포인트 최대 바이트 상한 정의
_MAX_CHECKPOINT_BYTES = 270 * 1024 * 1024
# HRNetV2-W48 고정 입력 너비와 높이 정의
_INPUT_WIDTH = 960
_INPUT_HEIGHT = 540
# 키포인트 히트맵 최소 점수 기준 정의
_KP_THRESHOLD = 0.3434
# 라인 끝점 히트맵 최소 점수 기준 정의
_LINE_THRESHOLD = 0.7867
# 키포인트 단독 수용 최소 정상점 수 정의
_FAST_MIN_INLIERS = 6
# 키포인트 단독 수용 최대 중앙 재투영 오차 픽셀 정의
_FAST_MAX_REPROJ = 8.0
# 최종 피치 호모그래피 수용 최대 재투영 오차 픽셀 정의
_MAX_REPROJ_PX = 10.0
# 표준 FIFA 경기장 가로 세로 미터 규격 정의
PITCH_WIDTH_M = 105.0
PITCH_HEIGHT_M = 68.0
# 표준 FIFA 페널티박스 가로 세로 미터 규격 정의
BOX_WIDTH_M = 16.5
BOX_Y_MIN_M = 13.84
BOX_Y_MAX_M = 54.16
# 골대 상단 크로스바 높이 점에 해당하는 비지면 채널 순번 집합 정의
_ELEVATED_KP_CHANNELS = frozenset({11, 14, 15, 18})
# SV_kp 57개 출력 채널의 표준 FIFA 105x68m 지면 좌표표 정의
_KEYPOINT_WORLD_M: tuple[tuple[float, float], ...] = (
    (0.0, 0.0),
    (52.5, 0.0),
    (105.0, 0.0),
    (0.0, 13.84),
    (16.5, 13.84),
    (88.5, 13.84),
    (105.0, 13.84),
    (0.0, 24.84),
    (5.5, 24.84),
    (99.5, 24.84),
    (105.0, 24.84),
    (0.0, 30.34),
    (0.0, 30.34),
    (105.0, 30.34),
    (105.0, 30.34),
    (0.0, 37.66),
    (0.0, 37.66),
    (105.0, 37.66),
    (105.0, 37.66),
    (0.0, 43.16),
    (5.5, 43.16),
    (99.5, 43.16),
    (105.0, 43.16),
    (0.0, 54.16),
    (16.5, 54.16),
    (88.5, 54.16),
    (105.0, 54.16),
    (0.0, 68.0),
    (52.5, 68.0),
    (105.0, 68.0),
    (16.5, 26.68),
    (52.5, 24.85),
    (88.5, 26.68),
    (16.5, 41.31),
    (52.5, 43.15),
    (88.5, 41.31),
    (19.99, 32.29),
    (43.68, 31.53),
    (61.31, 31.53),
    (85.0, 32.29),
    (19.99, 35.7),
    (43.68, 36.46),
    (61.31, 36.46),
    (85.0, 35.7),
    (11.0, 34.0),
    (16.5, 34.0),
    (20.15, 34.0),
    (46.03, 27.53),
    (58.97, 27.53),
    (43.35, 34.0),
    (52.5, 34.0),
    (61.5, 34.0),
    (46.03, 40.47),
    (58.97, 40.47),
    (84.85, 34.0),
    (88.5, 34.0),
    (94.0, 34.0),
)
# SV_lines 23개 채널 중 지면에 놓인 17개 직선 구간 좌표 정의
_GROUND_LINES_M: dict[int, tuple[tuple[float, float], tuple[float, float]]] = {
    0: ((0.0, 54.16), (16.5, 54.16)),
    1: ((16.5, 13.84), (16.5, 54.16)),
    2: ((16.5, 13.84), (0.0, 13.84)),
    3: ((88.5, 54.16), (105.0, 54.16)),
    4: ((88.5, 13.84), (88.5, 54.16)),
    5: ((88.5, 13.84), (105.0, 13.84)),
    12: ((52.5, 0.0), (52.5, 68.0)),
    13: ((0.0, 68.0), (105.0, 68.0)),
    14: ((0.0, 0.0), (0.0, 68.0)),
    15: ((105.0, 0.0), (105.0, 68.0)),
    16: ((0.0, 0.0), (105.0, 0.0)),
    17: ((0.0, 43.16), (5.5, 43.16)),
    18: ((5.5, 43.16), (5.5, 24.84)),
    19: ((5.5, 24.84), (0.0, 24.84)),
    20: ((99.5, 43.16), (105.0, 43.16)),
    21: ((99.5, 43.16), (99.5, 24.84)),
    22: ((99.5, 24.84), (105.0, 24.84)),
}


@dataclass(frozen=True, slots=True)
class PitchEstimate:
    # 화면 좌표를 FIFA 105x68m 지면으로 사영하는 3x3 호모그래피 행렬
    i2w: tuple[tuple[float, float, float], ...]
    # 지면 좌표를 화면 좌표로 사영하는 3x3 역호모그래피 행렬
    w2i: tuple[tuple[float, float, float], ...]
    # 정상점 중앙 재투영 오차 픽셀
    reproj_error_px: float
    # 호모그래피 추정 정상점 수
    inlier_count: int
    # 추론 출처 구분
    source: str

    # 프레임 기록용 직렬화 사전 반환
    def record(self) -> dict[str, Any]:
        return {
            "status": "CALIBRATED",
            "source": self.source,
            "reprojErrorPx": round(self.reproj_error_px, 3),
            "inlierCount": self.inlier_count,
            "i2w": [[round(float(v), 10) for v in row] for row in self.i2w],
        }

# 추론 시점에만 텐서 연산 실행 환경 지연 읽음
def runtimeBundle() -> SimpleNamespace:
    import torch
    import torch.nn.functional as F

    return SimpleNamespace(torch=torch, functional=F)

# 바이트 해시 검증과 가중치 전용 역직렬화로 순수 상태 사전 읽음
def stateDict(path: Path, expected_sha256: str, torch_mod: Any) -> dict[str, Any]:
    with path.open("rb") as stream:
        payload = stream.read(_MAX_CHECKPOINT_BYTES + 1)
    if len(payload) > _MAX_CHECKPOINT_BYTES:
        raise ValueError("PITCH_CHECKPOINT_SIZE_INVALID")
    if hashlib.sha256(payload).hexdigest() != expected_sha256:
        raise ValueError("MODEL_HASH_MISMATCH")
    with BytesIO(payload) as buffer:
        unsafe = torch_mod.serialization.get_unsafe_globals_in_checkpoint(buffer)
        if unsafe:
            raise ValueError("PITCH_CHECKPOINT_UNSUPPORTED_GLOBAL")
        buffer.seek(0)
        loaded = torch_mod.load(buffer, map_location="cpu", weights_only=True)
    if not isinstance(loaded, dict) or not loaded:
        raise ValueError("PITCH_CHECKPOINT_INVALID")
    return loaded

# 화면 좌표를 호모그래피 행렬로 FIFA 105x68m 지면 좌표로 사영
def pitchPoint(
    matrix: Any, u: float, v: float
) -> tuple[float, float] | None:
    arr = np.asarray(matrix, dtype=np.float64)
    if arr.shape != (3, 3):
        return None
    vec = arr @ np.array([float(u), float(v), 1.0], dtype=np.float64)
    if not np.isfinite(vec).all() or abs(float(vec[2])) < 1e-12:
        return None
    x_m = float(vec[0] / vec[2])
    y_m = float(vec[1] / vec[2])
    if not (math.isfinite(x_m) and math.isfinite(y_m)):
        return None
    return x_m, y_m

# FIFA 105x68m 지면 좌표에서 가장 가까운 페널티박스 경계까지의 부호 있는 거리 계산
def boxMargin(x_m: float, y_m: float) -> float:
    # 음수는 페널티박스 안쪽 0은 경계선 양수는 페널티박스 바깥쪽 거리
    def rectMargin(x0: float, x1: float, y0: float, y1: float) -> float:
        dx = max(x0 - x_m, 0.0, x_m - x1)
        dy = max(y0 - y_m, 0.0, y_m - y1)
        if dx == 0.0 and dy == 0.0:
            return -min(x_m - x0, x1 - x_m, y_m - y0, y1 - y_m)
        return math.hypot(dx, dy)

    left = rectMargin(0.0, BOX_WIDTH_M, BOX_Y_MIN_M, BOX_Y_MAX_M)
    right = rectMargin(PITCH_WIDTH_M - BOX_WIDTH_M, PITCH_WIDTH_M, BOX_Y_MIN_M, BOX_Y_MAX_M)
    return left if abs(left) <= abs(right) else right

# 직전 프레임 피치 호모그래피를 카메라 화면 정합 행렬로 다음 프레임에 전파
def propagatePitch(
    previous: PitchEstimate,
    camera_homography: Any,
    width: int,
    height: int,
) -> PitchEstimate | None:
    raw = np.asarray(camera_homography, dtype=np.float64)
    if raw.shape == (6,):
        a, b, tx, c, d, ty = (float(v) for v in raw)
        cam = np.array([[a, b, tx], [c, d, ty], [0.0, 0.0, 1.0]], dtype=np.float64)
    elif raw.shape == (3, 3):
        cam = raw
    else:
        return None
    if not np.isfinite(cam).all():
        return None
    if abs(float(np.linalg.det(cam))) < 1e-10:
        return None
    try:
        # 카메라 행렬은 직전 화소를 현재 화소로 사영하므로 역행렬로 현재에서 직전으로 사영
        inv_cam = np.linalg.inv(cam)
    except np.linalg.LinAlgError:
        return None
    prev_i2w = np.asarray(previous.i2w, dtype=np.float64)
    cur_i2w = prev_i2w @ inv_cam
    if not np.isfinite(cur_i2w).all() or abs(float(np.linalg.det(cur_i2w))) < 1e-12:
        return None
    try:
        cur_w2i = np.linalg.inv(cur_i2w)
    except np.linalg.LinAlgError:
        return None
    if not homographySanity(cur_w2i, cur_i2w, width, height):
        return None
    return PitchEstimate(
        i2w=tuple(tuple(float(v) for v in row) for row in cur_i2w),
        w2i=tuple(tuple(float(v) for v in row) for row in cur_w2i),
        reproj_error_px=previous.reproj_error_px,
        inlier_count=previous.inlier_count,
        source="propagated",
    )

# 히트맵 단일 채널에서 3x3 지역 최대값과 서브픽셀 중심 좌표 추출
def channelPeaks(
    channel: np.ndarray, threshold: float, limit: int = 1, min_sep: float = 6.0
) -> list[tuple[float, float, float]]:
    if channel.ndim != 2 or channel.size == 0:
        return []
    dilated = cv2.dilate(channel, np.ones((3, 3), dtype=np.uint8))
    mask = (channel == dilated) & (channel >= threshold)
    ys, xs = np.nonzero(mask)
    if xs.size == 0:
        return []
    scores = channel[ys, xs]
    order = np.argsort(-scores)
    h, w = channel.shape
    found: list[tuple[float, float, float]] = []
    for idx in order:
        px = int(xs[idx])
        py = int(ys[idx])
        score = float(scores[idx])
        # 3x3 근방 가중 평균으로 서브픽셀 위치 정밀화
        x0, x1 = max(0, px - 1), min(w, px + 2)
        y0, y1 = max(0, py - 1), min(h, py + 2)
        patch = np.maximum(channel[y0:y1, x0:x1], 0.0)
        total = float(patch.sum())
        if total > 1e-9:
            gx, gy = np.meshgrid(np.arange(x0, x1), np.arange(y0, y1))
            rx = float((patch * gx).sum() / total)
            ry = float((patch * gy).sum() / total)
        else:
            rx, ry = float(px), float(py)
        if any(math.hypot(rx - fx, ry - fy) < min_sep for fx, fy, _ in found):
            continue
        found.append((rx, ry, score))
        if len(found) >= limit:
            break
    return found

# 두 2차원 직선의 무한 교차점 계산
def lineCrossing(
    a1: tuple[float, float],
    a2: tuple[float, float],
    b1: tuple[float, float],
    b2: tuple[float, float],
    min_sin: float = 0.25,
) -> tuple[float, float] | None:
    dax, day = a2[0] - a1[0], a2[1] - a1[1]
    dbx, dby = b2[0] - b1[0], b2[1] - b1[1]
    la = math.hypot(dax, day)
    lb = math.hypot(dbx, dby)
    if la < 1e-6 or lb < 1e-6:
        return None
    cross = dax * dby - day * dbx
    if abs(cross) / (la * lb) < min_sin:
        return None
    t = ((b1[0] - a1[0]) * dby - (b1[1] - a1[1]) * dbx) / cross
    return a1[0] + t * dax, a1[1] + t * day

# 두 선분 또는 직교 연장선의 표준 구장 안쪽 교차점 계산
def worldLineCrossing(
    seg_a: tuple[tuple[float, float], tuple[float, float]],
    seg_b: tuple[tuple[float, float], tuple[float, float]],
) -> tuple[float, float] | None:
    pt = lineCrossing(seg_a[0], seg_a[1], seg_b[0], seg_b[1], min_sin=0.8)
    if pt is None:
        return None
    x_m, y_m = pt
    if not (-0.5 <= x_m <= PITCH_WIDTH_M + 0.5 and -0.5 <= y_m <= PITCH_HEIGHT_M + 0.5):
        return None
    return x_m, y_m

# 지면 키포인트 및 직선 교차점 대응으로부터 클린룸 OpenCV 호모그래피 추정
def homographyFit(
    world_pts: list[tuple[float, float]],
    image_pts: list[tuple[float, float]],
    width: int,
    height: int,
    source: str,
) -> PitchEstimate | None:
    if len(world_pts) < 4:
        return None
    w_arr = np.asarray(world_pts, dtype=np.float64)
    i_arr = np.asarray(image_pts, dtype=np.float64)
    # 동일 직선 위 대응점만으로 퇴화 행렬이 생기지 않도록 구장 볼록 껍질 면적 확인
    hull = cv2.convexHull(w_arr.astype(np.float32))
    if float(cv2.contourArea(hull)) < 40.0:
        return None
    method = getattr(cv2, "USAC_MAGSAC", cv2.RANSAC)
    h_w2i, mask = cv2.findHomography(
        w_arr, i_arr, method, ransacReprojThreshold=10.0, maxIters=2000, confidence=0.995
    )
    if h_w2i is None or mask is None:
        return None
    inliers = mask.ravel().astype(bool)
    inlier_count = int(np.count_nonzero(inliers))
    if inlier_count < 4:
        return None
    # 정상점만으로 최소제곱 정밀 재추정
    refined, _ = cv2.findHomography(w_arr[inliers], i_arr[inliers], 0)
    if refined is not None and np.isfinite(refined).all():
        h_w2i = refined
    if abs(float(np.linalg.det(h_w2i))) < 1e-12:
        return None
    try:
        h_i2w = np.linalg.inv(h_w2i)
    except np.linalg.LinAlgError:
        return None
    # 정상점 중앙 재투영 오차 픽셀 계산
    homog = np.hstack([w_arr[inliers], np.ones((inlier_count, 1), dtype=np.float64)])
    proj = (h_w2i @ homog.T).T
    if np.any(np.abs(proj[:, 2]) < 1e-9):
        return None
    uv = proj[:, :2] / proj[:, 2:3]
    errors = np.linalg.norm(uv - i_arr[inliers], axis=1)
    reproj_px = float(np.median(errors))
    if not math.isfinite(reproj_px) or reproj_px > _MAX_REPROJ_PX:
        return None
    if not homographySanity(h_w2i, h_i2w, width, height):
        return None
    return PitchEstimate(
        i2w=tuple(tuple(float(v) for v in row) for row in h_i2w),
        w2i=tuple(tuple(float(v) for v in row) for row in h_w2i),
        reproj_error_px=reproj_px,
        inlier_count=inlier_count,
        source=source,
    )

# 추정된 피치 호모그래피의 물리 범위와 투영 축척 정상 여부 확인
def homographySanity(
    h_w2i: np.ndarray, h_i2w: np.ndarray, width: int, height: int
) -> bool:
    if not (np.isfinite(h_w2i).all() and np.isfinite(h_i2w).all()):
        return False
    # 화면 중앙과 하단 중앙이 구장 주변 물리 범위에 사영되는지 확인
    center = pitchPoint(h_i2w, width / 2.0, height / 2.0)
    bottom = pitchPoint(h_i2w, width / 2.0, height * 0.78)
    if center is None or bottom is None:
        return False
    cx, cy = center
    bx, by = bottom
    if not (-25.0 <= cx <= 130.0 and -25.0 <= cy <= 95.0):
        return False
    if not (-35.0 <= bx <= 140.0 and -35.0 <= by <= 105.0):
        return False
    # 화면 중앙 1미터 이동 시 픽셀 축척이 비현실적으로 붕괴되지 않는지 확인
    p0 = h_w2i @ np.array([cx, cy, 1.0], dtype=np.float64)
    px = h_w2i @ np.array([cx + 1.0, cy, 1.0], dtype=np.float64)
    py = h_w2i @ np.array([cx, cy + 1.0, 1.0], dtype=np.float64)
    if min(abs(float(p0[2])), abs(float(px[2])), abs(float(py[2]))) < 1e-9:
        return False
    u0, v0 = p0[0] / p0[2], p0[1] / p0[2]
    scale_x = math.hypot(px[0] / px[2] - u0, px[1] / px[2] - v0)
    scale_y = math.hypot(py[0] / py[2] - u0, py[1] / py[2] - v0)
    norm_scale = width / 1920.0
    min_px = 4.0 * norm_scale
    max_px = 600.0 * norm_scale
    return min_px <= scale_x <= max_px and min_px <= scale_y <= max_px


# 승인 PnLCalib 가중치로 단일 프레임 피치 호모그래피를 추정하는 관측기 선언
class PitchCalibrator:
    """승인된 로컬 피치 보정 관측이며 판정 아님"""

    # 해시 검증된 키포인트·라인 가중치 적재와 출처 기록 구성
    def __init__(self, model_dir: Path | str, device: str = "cpu") -> None:
        if type(device) is not str or device not in ("cpu", "mps"):
            raise ValueError("PITCH_DEVICE_INVALID")
        requested = Path(model_dir).expanduser().absolute()
        metadata = verification("pitch", requested)
        directory = requested.resolve()
        runtime = runtimeBundle()
        torch = runtime.torch
        if device == "mps" and not torch.backends.mps.is_available():
            raise ValueError("PITCH_MPS_UNAVAILABLE")
        if device == "mps" and os.environ.get("PYTORCH_ENABLE_MPS_FALLBACK") == "1":
            raise ValueError("PITCH_MPS_FALLBACK_ENABLED")

        kp_state = stateDict(
            directory / _KP_CHECKPOINT, metadata["files"][_KP_CHECKPOINT], torch
        )
        line_state = stateDict(
            directory / _LINE_CHECKPOINT, metadata["files"][_LINE_CHECKPOINT], torch
        )
        # HRNetV2-W48은 MPS 반정밀도에서 역전 저하가 발생하므로 단정밀도 고정
        kp_net = hrnetModel(58, sigmoid=False)
        kp_net.load_state_dict(kp_state, strict=True)
        kp_net = kp_net.to(device=device, dtype=torch.float32).eval()
        kp_net.requires_grad_(False)

        line_net = hrnetModel(24, sigmoid=True)
        line_net.load_state_dict(line_state, strict=True)
        line_net = line_net.to(device=device, dtype=torch.float32).eval()
        line_net.requires_grad_(False)

        self._kp_net = kp_net
        self._line_net = line_net
        self._runtime = runtime
        self._device = device
        self.provenance = {
            **metadata,
            "device": device,
            "precision": "float32",
            "input_size": [_INPUT_WIDTH, _INPUT_HEIGHT],
            "solver": "clean-room OpenCV USAC_MAGSAC ground-plane homography",
            "library_versions": {"torch": torch.__version__},
            "safe_loader": {
                "method": "torch.load",
                "weights_only": True,
                "unsafe_globals": 0,
            },
            "inference": {
                "mode": "eval/inference_mode",
                "local_only": True,
                "downloads": False,
                "autocast_enabled": False,
                "adaptive_lines_fallback": True,
            },
        }

    # 삼원색 입력을 960x540 단정밀도 텐서로 전처리
    def inputTensor(self, rgb: np.ndarray) -> Any:
        if (
            not isinstance(rgb, np.ndarray)
            or rgb.dtype != np.uint8
            or rgb.ndim != 3
            or rgb.shape[2] != 3
            or min(rgb.shape[:2]) <= 0
        ):
            raise ValueError("PITCH_RGB_INVALID")
        resized = cv2.resize(
            rgb, (_INPUT_WIDTH, _INPUT_HEIGHT), interpolation=cv2.INTER_LINEAR
        )
        chw = np.ascontiguousarray(resized.transpose(2, 0, 1))
        torch = self._runtime.torch
        return (
            torch.from_numpy(chw).unsqueeze(0).to(device=self._device, dtype=torch.float32)
            / 255.0
        )

    # 키포인트 히트맵에서 지면 대응점 목록 추출
    def groundKeypoints(
        self, heatmap: np.ndarray, width: int, height: int
    ) -> tuple[list[tuple[float, float]], list[tuple[float, float]], set[tuple[float, float]]]:
        hm_h, hm_w = heatmap.shape[1], heatmap.shape[2]
        sx, sy = width / float(hm_w), height / float(hm_h)
        world_pts: list[tuple[float, float]] = []
        image_pts: list[tuple[float, float]] = []
        seen_world: set[tuple[float, float]] = set()
        for ch in range(min(len(_KEYPOINT_WORLD_M), heatmap.shape[0])):
            if ch in _ELEVATED_KP_CHANNELS:
                continue
            peaks = channelPeaks(heatmap[ch], _KP_THRESHOLD, limit=1)
            if not peaks:
                continue
            rx, ry, _ = peaks[0]
            wpt = _KEYPOINT_WORLD_M[ch]
            world_pts.append(wpt)
            image_pts.append((rx * sx, ry * sy))
            seen_world.add(wpt)
        return world_pts, image_pts, seen_world

    # 라인 히트맵에서 두 끝점 추출 후 직교 지면 직선 교차점 보강
    def lineCrossings(
        self,
        heatmap: np.ndarray,
        width: int,
        height: int,
        seen_world: set[tuple[float, float]],
    ) -> tuple[list[tuple[float, float]], list[tuple[float, float]]]:
        # 히트맵 좌표를 원본 화소로 바꾸는 배율 계산
        hm_h, hm_w = heatmap.shape[1], heatmap.shape[2]
        sx, sy = width / float(hm_w), height / float(hm_h)
        detected: dict[int, tuple[tuple[float, float], tuple[float, float]]] = {}
        # 지면 선 채널마다 두 끝점 봉우리를 찾아 충분히 떨어진 선만 채택
        for ch, _world_seg in _GROUND_LINES_M.items():
            if ch >= heatmap.shape[0]:
                continue
            peaks = channelPeaks(heatmap[ch], _LINE_THRESHOLD, limit=2, min_sep=8.0)
            if len(peaks) < 2:
                continue
            p1 = (peaks[0][0] * sx, peaks[0][1] * sy)
            p2 = (peaks[1][0] * sx, peaks[1][1] * sy)
            if math.hypot(p2[0] - p1[0], p2[1] - p1[1]) < 12.0:
                continue
            detected[ch] = (p1, p2)
        # 검출된 선의 모든 쌍에서 경기장 좌표 교점과 화면 교점 계산
        extra_world: list[tuple[float, float]] = []
        extra_image: list[tuple[float, float]] = []
        keys = sorted(detected)
        for idx_a, ch_a in enumerate(keys):
            for ch_b in keys[idx_a + 1 :]:
                wpt = worldLineCrossing(_GROUND_LINES_M[ch_a], _GROUND_LINES_M[ch_b])
                if wpt is None:
                    continue
                # 이미 확보한 대응점과 가까운 교점 제외
                if any(math.hypot(wpt[0] - sw[0], wpt[1] - sw[1]) < 0.8 for sw in seen_world):
                    continue
                ipt = lineCrossing(
                    detected[ch_a][0],
                    detected[ch_a][1],
                    detected[ch_b][0],
                    detected[ch_b][1],
                )
                if ipt is None:
                    continue
                u, v = ipt
                # 화면 밖으로 크게 벗어난 교점 제외
                if not (-0.25 * width <= u <= 1.25 * width and -0.25 * height <= v <= 1.25 * height):
                    continue
                # 새 대응점 기록과 중복 방지용 좌표 등록
                extra_world.append(wpt)
                extra_image.append((u, v))
                seen_world.add(wpt)
        return extra_world, extra_image

    # 단일 삼원색 프레임에서 2단 적응형 피치 호모그래피 추정
    def predict(self, rgb: np.ndarray) -> PitchEstimate | None:
        tensor = self.inputTensor(rgb)
        height, width = rgb.shape[:2]
        torch = self._runtime.torch
        with torch.inference_mode(), torch.autocast(device_type=self._device, enabled=False):
            kp_out = self._kp_net(tensor)
        kp_hm = kp_out[0, :-1].detach().float().cpu().numpy()
        world_pts, image_pts, seen_world = self.groundKeypoints(kp_hm, width, height)
        fast = homographyFit(world_pts, image_pts, width, height, "kp_only")
        if (
            fast is not None
            and fast.inlier_count >= _FAST_MIN_INLIERS
            and fast.reproj_error_px <= _FAST_MAX_REPROJ
        ):
            return fast
        # 키포인트 수가 적거나 오차가 크면 라인 교차점으로 대응점 보강
        with torch.inference_mode(), torch.autocast(device_type=self._device, enabled=False):
            ln_out = self._line_net(tensor)
        ln_hm = ln_out[0, :-1].detach().float().cpu().numpy()
        extra_w, extra_i = self.lineCrossings(ln_hm, width, height, seen_world)
        if not extra_w:
            return fast
        combined = homographyFit(
            [*world_pts, *extra_w],
            [*image_pts, *extra_i],
            width,
            height,
            "kp_and_lines",
        )
        if combined is None:
            return fast
        if fast is not None and fast.reproj_error_px < combined.reproj_error_px and fast.inlier_count >= combined.inlier_count:
            return fast
        return combined
