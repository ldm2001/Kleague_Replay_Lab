from __future__ import annotations
from collections.abc import Sequence
from dataclasses import replace
from statistics import median
import cv2
import numpy as np
from ..domain.models import Shot

# 넓은 경기장 샷 촬영 각도 표지 정의
PITCH_WIDE_LABEL = "PITCH_WIDE"
# 비경기장 샷 촬영 각도 표지 정의
NON_PITCH_LABEL = "NON_PITCH"
# 샷 단위 경기장 판별 중앙 잔디 비율 기준 정의
PITCH_SHOT_THRESHOLD = 0.25
# 프레임 단위 경기장 잔디 비율 기준 정의
PITCH_FRAME_THRESHOLD = 0.28
# 경기장 마스크 정규화 너비 정의
_MASK_WIDTH = 320
# 경기장 마스크 정규화 높이 정의
_MASK_HEIGHT = 180
# 고속 잔디 비율 계산 정규화 너비 정의
_FAST_WIDTH = 160
# 고속 잔디 비율 계산 정규화 높이 정의
_FAST_HEIGHT = 90
# 잔디 색상 범위 하한 정의
_TURF_LOW = (25, 35, 35)
# 잔디 색상 범위 상한 정의
_TURF_HIGH = (85, 255, 255)
# 경기장 마스크 닫힘 타원 커널 생성
_MASK_CLOSE = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11))
# 경기장 마스크 열림 타원 커널 생성
_MASK_OPEN = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
# 경기장 마스크 안쪽 침식 타원 커널 생성
_MASK_ERODE = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
# 고속 잔디 비율 닫힘 타원 커널 생성
_FAST_CLOSE = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
# 고속 잔디 비율 열림 타원 커널 생성
_FAST_OPEN = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))

# 경기장 내부 침식 마스크와 잔디 면적 비율 및 경계 상자 계산
def turfMask(bgr: np.ndarray) -> tuple[np.ndarray, float, tuple[int, int, int, int]]:
    # 정규화 해상도로 축소
    small = (
        bgr
        if bgr.shape[0] == _MASK_HEIGHT and bgr.shape[1] == _MASK_WIDTH
        else cv2.resize(bgr, (_MASK_WIDTH, _MASK_HEIGHT), interpolation=cv2.INTER_AREA)
    )
    # 잔디 색상 구간 추출
    hsv = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)
    raw = cv2.inRange(hsv, _TURF_LOW, _TURF_HIGH)
    # 닫힘과 열림 연산으로 경기장 내부 틈 메움과 잡음 제거
    closed = cv2.morphologyEx(raw, cv2.MORPH_CLOSE, _MASK_CLOSE)
    opened = cv2.morphologyEx(closed, cv2.MORPH_OPEN, _MASK_OPEN)
    # 화면 하단부에 걸친 충분한 넓이의 연결 영역 선별
    count, labels, stats, _ = cv2.connectedComponentsWithStats(opened, connectivity=8)
    total_px = _MASK_WIDTH * _MASK_HEIGHT
    min_area = total_px * 0.04
    kept = np.zeros_like(opened)
    for idx in range(1, count):
        area = int(stats[idx, cv2.CC_STAT_AREA])
        top = int(stats[idx, cv2.CC_STAT_TOP])
        comp_h = int(stats[idx, cv2.CC_STAT_HEIGHT])
        if area >= min_area and (top + comp_h) >= 70:
            kept[labels == idx] = 255
    # 볼록 껍질 없이 외곽선 내부만 직접 채워 터치라인 바깥 벤치 번짐 차단
    contours, _ = cv2.findContours(kept, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    solid = np.zeros_like(opened)
    for contour in contours:
        cv2.drawContours(solid, [contour], -1, 255, thickness=-1)
    # 빈 마스크는 기본 경계 상자와 영 비율 반환
    solid_px = int(cv2.countNonZero(solid))
    if solid_px == 0:
        return (solid, 0.0, (0, 0, _MASK_WIDTH - 1, _MASK_HEIGHT - 1))
    solid_ratio = float(solid_px / total_px)
    ys, xs = np.nonzero(solid)
    bbox = (int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max()))
    # 경계 주변과 상하단 여덟 줄을 제외해 벤치와 방송 자막 오검출 차단
    interior = cv2.erode(solid, _MASK_ERODE)
    interior[:8, :] = 0
    interior[-8:, :] = 0
    return (interior, solid_ratio, bbox)

# 기존 색상 공간 배열에서 경기장 잔디 면적 비율 고속 계산
def turfRatio(hsv: np.ndarray) -> float:
    # 필요 시 고속 계산 해상도로 축소
    if hsv.shape[1] > _FAST_WIDTH or hsv.shape[0] > _FAST_HEIGHT:
        small = cv2.resize(hsv, (_FAST_WIDTH, _FAST_HEIGHT), interpolation=cv2.INTER_AREA)
    else:
        small = hsv
    # 잔디 색상 범위 추출과 소형 형태학 연산 적용
    raw = cv2.inRange(small, _TURF_LOW, _TURF_HIGH)
    closed = cv2.morphologyEx(raw, cv2.MORPH_CLOSE, _FAST_CLOSE)
    opened = cv2.morphologyEx(closed, cv2.MORPH_OPEN, _FAST_OPEN)
    # 하단부 연결 영역 넓이 합산
    count, _, stats, _ = cv2.connectedComponentsWithStats(opened, connectivity=8)
    height, width = opened.shape[:2]
    total_px = max(1, width * height)
    min_area = total_px * 0.04
    min_bottom = 35 if height == _FAST_HEIGHT else max(1, round(35 * height / _FAST_HEIGHT))
    kept_px = 0
    for idx in range(1, count):
        area = int(stats[idx, cv2.CC_STAT_AREA])
        top = int(stats[idx, cv2.CC_STAT_TOP])
        comp_h = int(stats[idx, cv2.CC_STAT_HEIGHT])
        if area >= min_area and (top + comp_h) >= min_bottom:
            kept_px += area
    # 영에서 일 범위의 경기장 비율 반환
    return min(1.0, max(0.0, float(kept_px / total_px)))

# 잔디 비율 표본의 샷별 중앙값으로 넓은 경기장과 비경기장 각도 분류
def shotAngles(
    shot_list: tuple[Shot, ...],
    samples: Sequence[tuple[int, float]],
) -> tuple[Shot, ...]:
    # 샷 구간별 표본 수집과 촬영 각도 갱신
    result: list[Shot] = []
    for shot in shot_list:
        values = [ratio for ts_ms, ratio in samples if shot.start_ms <= ts_ms <= shot.end_ms]
        if not values:
            result.append(shot)
            continue
        angle = PITCH_WIDE_LABEL if median(values) >= PITCH_SHOT_THRESHOLD else NON_PITCH_LABEL
        result.append(replace(shot, camera_angle=angle))
    # 촬영 각도가 반영된 샷 목록 반환
    return tuple(result)

# 넓은 경기장 샷만 선별하고 해당 샷이 없으면 전체 목록 유지
def pitchShots(shot_list: tuple[Shot, ...]) -> tuple[Shot, ...]:
    # 넓은 경기장으로 분류된 샷 수집
    selected = tuple(item for item in shot_list if item.camera_angle == PITCH_WIDE_LABEL)
    # 넓은 경기장 샷이 하나도 없으면 안전 폴백으로 원본 목록 반환
    return selected if selected else shot_list
