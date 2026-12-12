from __future__ import annotations
import math
import cv2
import numpy as np
from ..domain.ball import BallCandidate
from .context import frameImage

# 잔디 주변에서 공 후보가 될 수 있는 작은 원형 물체를 검색
def ballCandidates(
    frame: np.ndarray,
    *,
    hsv: np.ndarray | None = None,
    grass: np.ndarray | None = None,
    bright: np.ndarray | None = None,
) -> tuple[BallCandidate, ...]:
    """경기장·인접 공중의 작고 밝은 물체 탐색과 공 확정 제외"""
    # 공 후보 탐색에 사용할 분석 해상도 화면 생성
    image = frameImage(frame)
    # 잔디와 밝은 물체 탐색에 공유할 색상 공간 계산
    color = cv2.cvtColor(image, cv2.COLOR_BGR2HSV) if hsv is None else hsv
    # 녹색 범위로 잔디 후보 마스크 읽음
    field_mask = cv2.inRange(color, (30, 40, 35), (95, 255, 255)) if grass is None else grass
    # 잔디 후보가 너무 적어 경기장 주변 탐색이 어려운지 확인
    if np.count_nonzero(field_mask) / field_mask.size < 0.2:
        # 조건을 만족하는 탐색 영역이 없어 공 후보 목록을 비워 반환
        return ()
    # 윤곽선 경계 검사용 분석 화면 크기 읽음
    height, width = field_mask.shape
    # 고해상도 분석 화면에서는 주 잔디 연결 성분과 세로 확장을 절반 크기로 계산
    if height > 180:
        # 주 잔디 연결 성분 계산용 축소 마스크 생성
        reduced = cv2.resize(
            field_mask, (width // 2, height // 2), interpolation=cv2.INTER_NEAREST
        )
        # 녹색 로고·광고 제외를 위한 주 잔디 영역 사용
        count, components, stats, _ = cv2.connectedComponentsWithStats(reduced, connectivity=8)
        # 배경을 제외한 연결된 잔디 영역 존재 여부 확인
        if count <= 1:
            # 조건을 만족하는 탐색 영역이 없어 공 후보 목록을 비워 반환
            return ()
        # 배경을 제외하고 가장 넓은 잔디색 연결 영역 선택
        largest = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
        # 주 잔디 영역만 남긴 이진 탐색 마스크 생성
        main_grass = cv2.inRange(components, largest, largest)
        # 축소 해상도에 맞춘 공중 공 탐색 세로 여유 계산
        margin = max(6, round(reduced.shape[0] * 0.15))
        # 잔디 영역의 위아래를 넓혀 인접 공중까지 탐색 범위 확장
        dilated = cv2.dilate(main_grass, np.ones((2 * margin + 1, 5), dtype=np.uint8))
        # 원래 분석 해상도로 탐색 범위 복원
        search_area = cv2.resize(dilated, (width, height), interpolation=cv2.INTER_NEAREST)
    # 저해상도 분석 화면에서는 원본 크기로 주 잔디 영역 계산
    else:
        # 녹색 로고·광고 제외를 위한 주 잔디 영역 사용
        count, components, stats, _ = cv2.connectedComponentsWithStats(field_mask, connectivity=8)
        # 배경을 제외한 연결된 잔디 영역 존재 여부 확인
        if count <= 1:
            # 조건을 만족하는 탐색 영역이 없어 공 후보 목록을 비워 반환
            return ()
        # 배경을 제외하고 가장 넓은 잔디색 연결 영역 선택
        largest = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
        # 주 잔디 영역만 남긴 이진 탐색 마스크 생성
        main_grass = cv2.inRange(components, largest, largest)
        # 공중 공을 놓치지 않기 위한 세로 탐색 여유 계산
        margin = max(12, round(height * 0.15))
        # 잔디 영역의 위아래를 넓혀 인접 공중까지 탐색 범위 확장
        search_area = cv2.dilate(main_grass, np.ones((2 * margin + 1, 9), dtype=np.uint8))
    # 공처럼 밝고 채도가 낮은 픽셀 범위 추출
    bright_mask = cv2.inRange(color, (0, 0, 160), (179, 65, 255)) if bright is None else bright
    # 잔디 주변 탐색 영역 안의 밝은 픽셀만 유지
    white = cv2.bitwise_and(bright_mask, search_area)
    # 작고 밝은 물체의 외곽 윤곽선 탐색
    contours, _ = cv2.findContours(white, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    # 아직 공으로 확정하지 않은 화면 물체 후보 목록 생성
    candidates: list[BallCandidate] = []
    # 각 밝은 물체가 크기·모양 조건을 만족하는지 검사
    for contour in contours:
        # 물체 윤곽선을 감싸는 사각형의 위치와 크기 계산
        x, y, w, h = cv2.boundingRect(contour)
    # 잘린 화면 가장자리·긴 선분의 안정적 중심 추적 불가
        if min(w, h) < 3 or max(w, h) > 18 or not 0.55 <= w / h <= 1.8:
            # 공 후보 탐색 기준을 벗어난 물체 제외
            continue
        # 화면 밖으로 잘려 중심을 안정적으로 구할 수 없는 물체인지 확인
        if x == 0 or y == 0 or x + w >= width or y + h >= height:
            # 공 후보 탐색 기준을 벗어난 물체 제외
            continue
        # 윤곽선 내부의 화면 면적 계산
        area = cv2.contourArea(contour)
        # 닫힌 윤곽선의 둘레 길이 계산
        perimeter = cv2.arcLength(contour, True)
        # 면적과 둘레 비율로 물체의 원형 정도 계산
        circularity = 4 * math.pi * area / (perimeter * perimeter) if perimeter else 0
        # 너무 작은 잡음 또는 원형성이 낮은 물체인지 확인
        if area < 5 or circularity < 0.55:
            # 공 후보 탐색 기준을 벗어난 물체 제외
            continue
        # 물체 사각형 주변이 경기장 탐색 범위에 포함되는지 볼 영역 추출
        neighborhood = search_area[
            max(0, y - 4) : min(height, y + h + 4), max(0, x - 4) : min(width, x + w + 4)
        ]
        # 물체 주변의 탐색 가능 영역 비율이 부족한지 확인
        if np.count_nonzero(neighborhood) / neighborhood.size < 0.35:
            # 공 후보 탐색 기준을 벗어난 물체 제외
            continue
        # 물체 윤곽을 감싸는 원의 중심과 반지름 계산
        (cx, cy), radius = cv2.minEnclosingCircle(contour)
        # 화면 중심·반지름·원형성을 공 미확정 후보로 보존
        candidates.append(
            BallCandidate(
                round(cx, 4), round(cy, 4), round(radius, 4), round(min(1, circularity), 6)
            )
        )
    # 화면 좌표 순서로 정렬한 밝은 원형 물체 후보 반환
    return tuple(sorted(candidates, key=lambda point: (point.x, point.y)))
