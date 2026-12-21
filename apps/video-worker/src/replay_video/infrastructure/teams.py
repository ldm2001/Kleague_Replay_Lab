from __future__ import annotations
from collections.abc import Sequence
from dataclasses import dataclass
import math
from typing import Any
import cv2
import numpy as np

# 잔디색 HSV 하한으로 잔디 제거 기준 정의
_GRASS_LOW = (32, 45, 35)
# 형광 노랑 심판복 보호를 위해 밝기 상한을 205로 제한한 잔디색 HSV 상한 정의
_GRASS_HIGH = (86, 255, 205)
# 두 팀 유니폼을 구분할 최소 CIE Lab 색차 기준 정의
_MIN_DELTA_E = 20.0
# 심판과 골키퍼 이상치 판별용 최소 Lab 색거리 기준 정의
_OUTLIER_MIN = 28.0
# 팀 색차 대비 이상치 색거리 비율 기준 정의
_OUTLIER_RATIO = 0.45
# 두 팀 중심점 사이 모호 경계 여백 정의
_AMBIGUOUS_MARGIN = 4.0
# 전역 팀 색상 보정에 필요한 최소 고립 선수 표본 수 정의
_MIN_CALIB_SAMPLES = 12
# 양 팀 군집 최소 표본 비율 기준 정의
_MIN_CLUSTER_RATIO = 0.20
# 전역 보정 표본 수 상한 정의
_MAX_CALIB_SAMPLES = 600


@dataclass(frozen=True, slots=True)
class TeamPalette:
    # 어두운 쪽 대표 팀의 CIE Lab 중심 색상 보존
    center_a: tuple[float, float, float]
    # 밝은 쪽 대표 팀의 CIE Lab 중심 색상 보존
    center_b: tuple[float, float, float]
    # 두 팀 중심 색상 간 유클리드 Lab 색차 보존
    delta_e: float
    # 심판과 골키퍼 이상치 분리를 위한 최대 허용 색거리 보존
    outlier_limit: float

# 두 상자 간 교집합 대 합집합 비율 계산
def boxIou(
    first: tuple[float, float, float, float],
    second: tuple[float, float, float, float],
) -> float:
    ix1 = max(first[0], second[0])
    iy1 = max(first[1], second[1])
    ix2 = min(first[2], second[2])
    iy2 = min(first[3], second[3])
    inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
    if inter <= 0.0:
        return 0.0
    area_a = max(0.0, first[2] - first[0]) * max(0.0, first[3] - first[1])
    area_b = max(0.0, second[2] - second[0]) * max(0.0, second[3] - second[1])
    denom = area_a + area_b - inter
    return inter / denom if denom > 0.0 else 0.0

# 두 CIE Lab 색상 좌표 사이 유클리드 색차 계산
def labDistance(
    first: tuple[float, float, float],
    second: tuple[float, float, float],
) -> float:
    return math.sqrt(
        (first[0] - second[0]) ** 2
        + (first[1] - second[1]) ** 2
        + (first[2] - second[2]) ** 2
    )

# 선수 상체 중앙 영역에서 잔디 화소를 제외한 중앙 CIE Lab 색상 추출
def torsoLab(
    bgr: np.ndarray,
    box: tuple[float, float, float, float],
) -> tuple[float, float, float] | None:
    if bgr.size == 0 or bgr.ndim != 3 or bgr.shape[2] != 3:
        return None
    fh, fw = bgr.shape[:2]
    x1, y1, x2, y2 = box
    bw = x2 - x1
    bh = y2 - y1
    if bw <= 0.0 or bh <= 0.0:
        return None
    # 팔과 바지 배경을 줄인 상체 유니폼 중앙 영역 절단
    cx1 = max(0, min(fw - 1, int(round(x1 + bw * 0.22))))
    cx2 = max(cx1 + 1, min(fw, int(round(x1 + bw * 0.78))))
    cy1 = max(0, min(fh - 1, int(round(y1 + bh * 0.18))))
    cy2 = max(cy1 + 1, min(fh, int(round(y1 + bh * 0.55))))
    crop = bgr[cy1:cy2, cx1:cx2]
    if crop.shape[0] < 4 or crop.shape[1] < 4:
        return None
    hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
    grass = cv2.inRange(hsv, _GRASS_LOW, _GRASS_HIGH)
    keep = grass == 0
    lab_img = cv2.cvtColor(crop, cv2.COLOR_BGR2LAB)
    # 잔디 제외 화소가 충분하면 해당 화소만 사용하고 녹색 유니폼 폴백 유지
    if int(np.count_nonzero(keep)) >= max(6, int(keep.size * 0.15)):
        pixels = lab_img[keep]
    else:
        pixels = lab_img.reshape(-1, 3)
    if pixels.size == 0:
        return None
    med = np.median(pixels.astype(np.float32), axis=0)
    return (
        float(med[0]) * (100.0 / 255.0),
        float(med[1]) - 128.0,
        float(med[2]) - 128.0,
    )

# 다른 선수 상자와 과도하게 겹치지 않은 고립 상자 순번 목록 선별
def isolatedIndices(
    boxes: Sequence[tuple[float, float, float, float]],
    max_iou: float = 0.25,
) -> tuple[int, ...]:
    count = len(boxes)
    selected: list[int] = []
    for idx in range(count):
        box = boxes[idx]
        if all(boxIou(box, boxes[other]) <= max_iou for other in range(count) if other != idx):
            selected.append(idx)
    return tuple(selected)

# 전역 와이드샷 선수 상체 Lab 표본에서 두 팀 대표 색상표 보정
def teamPalette(samples: Sequence[tuple[float, float, float]]) -> TeamPalette | None:
    if len(samples) < _MIN_CALIB_SAMPLES:
        return None
    step = max(1, len(samples) // _MAX_CALIB_SAMPLES)
    data = np.asarray(samples[::step][:_MAX_CALIB_SAMPLES], dtype=np.float32)
    if data.shape[0] < _MIN_CALIB_SAMPLES:
        return None
    # 실행 간 일관된 초기 중심 선택을 위한 고정 난수 시드 설정
    cv2.setRNGSeed(42)
    criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 30, 0.2)
    _, labels, centers = cv2.kmeans(
        data,
        2,
        None,
        criteria,
        10,
        cv2.KMEANS_PP_CENTERS,
    )
    flat = labels.ravel()
    count_0 = int(np.count_nonzero(flat == 0))
    count_1 = int(flat.size - count_0)
    min_share = min(count_0, count_1) / max(1, flat.size)
    if min_share < _MIN_CLUSTER_RATIO:
        return None
    c0 = (float(centers[0, 0]), float(centers[0, 1]), float(centers[0, 2]))
    c1 = (float(centers[1, 0]), float(centers[1, 1]), float(centers[1, 2]))
    delta_e = labDistance(c0, c1)
    if delta_e < _MIN_DELTA_E:
        return None
    # 밝기 순으로 어두운 팀 A와 밝은 팀 B 중심 고정 정렬
    center_a, center_b = (c0, c1) if c0[0] <= c1[0] else (c1, c0)
    outlier_limit = max(_OUTLIER_MIN, _OUTLIER_RATIO * delta_e)
    return TeamPalette(
        center_a=center_a,
        center_b=center_b,
        delta_e=round(delta_e, 3),
        outlier_limit=round(outlier_limit, 3),
    )

# 단일 선수의 상체 Lab 색상을 전역 팀 색상표에 대조해 팀 표지 분류
def labTag(
    lab: tuple[float, float, float] | None,
    palette: TeamPalette | None,
) -> str | None:
    if lab is None or palette is None:
        return None
    dist_a = labDistance(lab, palette.center_a)
    dist_b = labDistance(lab, palette.center_b)
    if min(dist_a, dist_b) > palette.outlier_limit:
        return "OUTLIER"
    if abs(dist_a - dist_b) < _AMBIGUOUS_MARGIN:
        return None
    return "A" if dist_a < dist_b else "B"

# 영상 프레임과 선수 상자에서 직접 팀 표지 분류
def teamTag(
    bgr: np.ndarray,
    box: tuple[float, float, float, float],
    palette: TeamPalette | None,
) -> str | None:
    if palette is None:
        return None
    return labTag(torsoLab(bgr, box), palette)

# 두 선수가 확정된 같은 아군 팀인지 판별하며 심판·골키퍼 이상치와 미확정은 제외
def sameTeam(tag_a: str | None, tag_b: str | None) -> bool:
    return tag_a in ("A", "B") and tag_a == tag_b

# RGB 프레임과 선수 상자에서 잔디 화소를 제외한 상체 중앙 Lab 색상 추출
def torsoLabRgb(
    rgb: np.ndarray,
    box: tuple[float, float, float, float],
) -> tuple[float, float, float] | None:
    # 3채널 영상과 넓이가 있는 상자만 처리
    if rgb.size == 0 or rgb.ndim != 3 or rgb.shape[2] != 3:
        return None
    fh, fw = rgb.shape[:2]
    x1, y1, x2, y2 = box
    bw = x2 - x1
    bh = y2 - y1
    if bw <= 0.0 or bh <= 0.0:
        return None
    # 상자 가운데 위쪽의 상의 영역 좌표 계산
    cx1 = max(0, min(fw - 1, int(round(x1 + bw * 0.22))))
    cx2 = max(cx1 + 1, min(fw, int(round(x1 + bw * 0.78))))
    cy1 = max(0, min(fh - 1, int(round(y1 + bh * 0.18))))
    cy2 = max(cy1 + 1, min(fh, int(round(y1 + bh * 0.55))))
    crop = rgb[cy1:cy2, cx1:cx2]
    if crop.shape[0] < 4 or crop.shape[1] < 4:
        return None
    # 잔디색 화소를 제외하되 남은 화소가 적으면 전체 사용
    hsv = cv2.cvtColor(crop, cv2.COLOR_RGB2HSV)
    grass = cv2.inRange(hsv, _GRASS_LOW, _GRASS_HIGH)
    keep = grass == 0
    lab_img = cv2.cvtColor(crop, cv2.COLOR_RGB2LAB)
    if int(np.count_nonzero(keep)) >= max(6, int(keep.size * 0.15)):
        pixels = lab_img[keep]
    else:
        pixels = lab_img.reshape(-1, 3)
    if pixels.size == 0:
        return None
    # 화소 중앙값을 표준 Lab 범위로 환산해 반환
    med = np.median(pixels.astype(np.float32), axis=0)
    return (
        float(med[0]) * (100.0 / 255.0),
        float(med[1]) - 128.0,
        float(med[2]) - 128.0,
    )


class TeamTracker:

    # 2단계 정밀 관측에서 추적 조각별 유니폼 팀 표지를 다수결로 수집
    def __init__(self, palette: TeamPalette | None = None) -> None:
        self.palette = palette
        self._samples: list[tuple[float, float, float]] = []
        self._labs: dict[str, list[tuple[float, float, float]]] = {}

    # 단일 프레임의 사람 검출 상자에서 고립 상체 Lab 표본 수집
    def observe(
        self,
        rgb: np.ndarray,
        detections: Sequence[Any],
        _continuity: int,
        _timestamp_ms: int,
    ) -> None:
        # 추적 번호와 상자가 있는 사람 검출만 수집
        persons: list[tuple[str, tuple[float, float, float, float]]] = []
        for item in detections:
            label = getattr(item, "label", None)
            track_id = getattr(item, "track_id", None)
            box = getattr(item, "box", None)
            if label == "person" and isinstance(track_id, str) and track_id and box is not None:
                persons.append((track_id, tuple(float(v) for v in box)))
        if not persons:
            return
        # 다른 선수와 과도하게 겹치지 않은 상자 순번 계산
        boxes = [item[1] for item in persons]
        isolated = set(isolatedIndices(boxes))
        # 추적별 상의 색 표본을 최대 16개까지 수집
        for idx, (track_id, box) in enumerate(persons):
            bucket = self._labs.setdefault(track_id, [])
            if len(bucket) >= 16:
                continue
            # 겹친 상자는 표본이 2개 미만일 때만 사용
            if idx not in isolated and len(bucket) >= 2:
                continue
            lab = torsoLabRgb(rgb, box)
            if lab is None:
                continue
            bucket.append(lab)
            # 팔레트 확정 전에는 고립 상자 표본을 보정용으로 보관
            if self.palette is None and idx in isolated and len(self._samples) < _MAX_CALIB_SAMPLES:
                self._samples.append(lab)

    # 수집된 상체 Lab 표본으로 추적 조각별 최종 팀 표지 사전 반환
    def tags(self) -> dict[str, str]:
        # 확정된 팔레트가 없으면 보정 표본으로 팔레트 계산
        active = self.palette if self.palette is not None else teamPalette(self._samples)
        if active is None:
            return {}
        self.palette = active
        resolved: dict[str, str] = {}
        # 추적별 표본을 두 팀과 이상값으로 집계
        for track_id, samples in self._labs.items():
            counts = {"A": 0, "B": 0, "OUTLIER": 0}
            for lab in samples:
                tag = labTag(lab, active)
                if tag in counts:
                    counts[tag] += 1
            total = counts["A"] + counts["B"] + counts["OUTLIER"]
            if total == 0:
                continue
            # 이상값이 팀 표본보다 많으면 이상값으로 분류
            if counts["OUTLIER"] > counts["A"] + counts["B"]:
                resolved[track_id] = "OUTLIER"
                continue
            # 한쪽 팀 표본 비율이 60퍼센트 이상일 때만 팀 확정
            team_votes = counts["A"] + counts["B"]
            if team_votes == 0:
                continue
            if counts["A"] > counts["B"] and counts["A"] / team_votes >= 0.6:
                resolved[track_id] = "A"
            elif counts["B"] > counts["A"] and counts["B"] / team_votes >= 0.6:
                resolved[track_id] = "B"
        return resolved
