from __future__ import annotations
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass
import math
import os
from pathlib import Path
from statistics import median
from typing import Any, Callable
import cv2
import numpy as np
from ..domain.models import Shot, VideoMetadata
from .inspection import optionalAv
from .pitch import PITCH_FRAME_THRESHOLD, pitchShots, turfMask
from .teams import isolatedIndices, labTag, sameTeam, teamPalette, torsoLab

# 경기장 공간 격자 가로 칸 수 정의
GRID_COLS = 12
# 경기장 공간 격자 세로 줄 수 정의
GRID_ROWS = 8
# 열점 탐색 기본 초당 표본 수 정의
DEFAULT_HOTSPOT_FPS = 1.0
# 열점 탐색 기본 정규화 가로 해상도 정의
SCAN_WIDTH = 640
# 열점 탐색 기본 정규화 세로 해상도 정의
SCAN_HEIGHT = 360
# 검출기 일괄 추론 배치 크기 정의
BATCH_SIZE = 16
# 열점 프레임 선별 최소 격자 에너지 기준 정의
HOT_ENERGY_MIN = 2.4
# 연속 열점 프레임 병합 최대 시간 간격 정의
EPISODE_GAP_MS = 2_500
# 휘슬 단서 근접 가산 허용 시간 간격 정의
WHISTLE_NEAR_MS = 4_000
# 열점 사건 창 최대 허용 길이 정의
_MAX_SPAN_MS = 6_000
# 표본당 충돌 쌍 초과분에 적용할 밀집 장면 순위 감점 계수 정의
_CROWD_PENALTY = 0.8
# 열점 사건 창 앞쪽 여유 시간 정의
_WINDOW_LEAD_MS = 2_000
# 열점 사건 창 뒤쪽 여유 시간 정의
_WINDOW_TRAIL_MS = 2_500
# 이전 선수 추적 상태 초기화 시간 간격 정의
_PREV_RESET_GAP_MS = 2_200
# 단일 격자 총 에너지 상한 정의
_CELL_CAP = 6.5
# 단일 격자 쓰러짐 에너지 상한 정의
_FALL_CAP = 4.5
# 단일 격자 충돌 에너지 상한 정의
_CLASH_CAP = 3.4
# 비접촉 판별용 원시 잔디 마스크 상수와 색상 범위 정의
_RAW_TURF_LOW = (25, 35, 35)
_RAW_TURF_HIGH = (85, 255, 255)
_RAW_MASK_WIDTH = 320
_RAW_MASK_HEIGHT = 180
_SEPARATION_IOU_MAX = 0.30
_SEPARATION_GREEN_MIN = 0.72
_SEPARATION_MIN_COLS = 2


@dataclass(frozen=True, slots=True)
class PitchHotspot:
    # 사건 창 시작 원본 시각 보존
    start_ms: int
    # 사건 창 종료 원본 시각 보존
    end_ms: int
    # 최대 격자 에너지 관측 시각 보존
    peak_ms: int
    # 열점이 속한 샷 식별 번호 보존
    shot_index: int
    # 지속 시간과 단서 가중을 반영한 순위 점수 보존
    score: float
    # 구간 내 최대 단일 프레임 격자 에너지 보존
    max_energy: float
    # 정점 인근 격자의 경합 쓰러짐 누적 횟수 보존
    falls: int
    # 정점 인근 격자의 공 경합 누적 횟수 보존
    ball_duels: int
    # 정점 인근 격자의 동적 충돌 누적 횟수 보존
    clashes: int
    # 중립 관측 사유 부호 목록 보존
    reasons: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class EnergySample:
    # 표본의 원본 밀리초 시각 보존
    ts_ms: int
    # 표본이 속한 샷 식별 번호 보존
    shot_index: int
    # 단일 프레임 최대 격자 에너지 보존
    energy: float
    # 정점 인근 경합 쓰러짐 횟수 보존
    falls: int
    # 정점 인근 공 경합 횟수 보존
    ball_duels: int
    # 정점 인근 동적 충돌 횟수 보존
    clashes: int

# 경기장 경계 상자 기준 좌표를 공간 격자 칸 번호로 변환
def gridCell(
    x: float,
    y: float,
    bx0: float,
    by0: float,
    bw: float,
    bh: float,
) -> tuple[int, int]:
    gx = min(GRID_COLS - 1, max(0, int((x - bx0) / bw * GRID_COLS)))
    gy = min(GRID_ROWS - 1, max(0, int((y - by0) / bh * GRID_ROWS)))
    return (gx, gy)

# 현재 선수와 직전 프레임 선수의 일대일 최단 거리 대응 계산
def playerLinks(
    centers: list[tuple[float, float]],
    prev_players: list[tuple[float, float, float, float]] | None,
) -> dict[int, tuple[float, float, float]]:
    if not prev_players:
        return {}
    # 직전 프레임 선수 상자의 중심 좌표 계산
    prev_centers = [
        (0.5 * (item[0] + item[2]), 0.5 * (item[1] + item[3])) for item in prev_players
    ]
    # 현재와 직전 중심의 모든 쌍 거리 계산 후 가까운 순 정렬
    pairs: list[tuple[float, int, int]] = []
    for cur_idx, (cx, cy) in enumerate(centers):
        for prev_idx, (px, py) in enumerate(prev_centers):
            pairs.append((math.hypot(cx - px, cy - py), cur_idx, prev_idx))
    pairs.sort(key=lambda item: item[0])
    # 가까운 쌍부터 일대일로 연결
    used_cur: set[int] = set()
    used_prev: set[int] = set()
    links: dict[int, tuple[float, float, float]] = {}
    for dist, cur_idx, prev_idx in pairs:
        if cur_idx in used_cur or prev_idx in used_prev:
            continue
        used_cur.add(cur_idx)
        used_prev.add(prev_idx)
        px, py = prev_centers[prev_idx]
        links[cur_idx] = (px, py, dist)
    return links

# 검출 목록에서 침식 경기장 내부 선수 상자와 공 중심 좌표 선별
def pitchActors(
    dets: Sequence[Any],
    mask: np.ndarray,
    width: int,
    height: int,
) -> tuple[list[tuple[float, float, float, float]], list[tuple[float, float]]]:
    # 잔디 마스크 크기와 결과 목록 초기화
    mh, mw = mask.shape[:2]
    players: list[tuple[float, float, float, float]] = []
    balls: list[tuple[float, float]] = []
    for det in dets:
        # 상자가 없거나 넓이가 없는 검출 제외
        label = getattr(det, "label", None)
        box = getattr(det, "box", None)
        if box is None or len(box) != 4:
            continue
        x1, y1, x2, y2 = (float(box[0]), float(box[1]), float(box[2]), float(box[3]))
        if x2 <= x1 or y2 <= y1:
            continue
        # 화면 높이 대비 너무 작은 사람 상자 제외
        if label == "person":
            bh = y2 - y1
            if bh / height < 0.035:
                continue
            # 발 위치가 잔디 마스크 안인 선수만 채택
            foot_x = 0.5 * (x1 + x2)
            fx = min(mw - 1, max(0, int(foot_x * mw / width)))
            fy = min(mh - 1, max(0, int(y2 * mh / height)))
            if mask[fy, fx] > 0:
                players.append((x1, y1, x2, y2))
        elif label == "sports ball":
            # 공은 상자 중심 좌표로 기록
            balls.append((0.5 * (x1 + x2), 0.5 * (y1 + y2)))
    return (players, balls)

# 외곽 채우기 없는 원시 녹색 잔디 픽셀 마스크 계산
def rawGrassMask(bgr: np.ndarray) -> np.ndarray:
    small = (
        bgr
        if bgr.shape[0] == _RAW_MASK_HEIGHT and bgr.shape[1] == _RAW_MASK_WIDTH
        else cv2.resize(bgr, (_RAW_MASK_WIDTH, _RAW_MASK_HEIGHT), interpolation=cv2.INTER_AREA)
    )
    hsv = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)
    return cv2.inRange(hsv, _RAW_TURF_LOW, _RAW_TURF_HIGH)

# 두 선수 상자 사이 수직 중첩 구간에 연속 녹색 잔디 띠가 보이는지 확인
def bodiesSeparatedByGrass(
    raw_green: np.ndarray,
    first_box: tuple[float, float, float, float],
    second_box: tuple[float, float, float, float],
    width: int,
    height: int,
) -> bool:
    if raw_green.size == 0 or width <= 0 or height <= 0:
        return False
    x1, y1, x2, y2 = first_box
    u1, v1, u2, v2 = second_box
    inter_x0, inter_y0 = max(x1, u1), max(y1, v1)
    inter_x1, inter_y1 = min(x2, u2), min(y2, v2)
    inter_area = max(0.0, inter_x1 - inter_x0) * max(0.0, inter_y1 - inter_y0)
    union = (x2 - x1) * (y2 - y1) + (u2 - u1) * (v2 - v1) - inter_area
    if union > 0 and inter_area / union >= _SEPARATION_IOU_MAX:
        return False
    if inter_y1 <= inter_y0:
        return False
    # 상하체 중앙 60퍼센트 영역만 사용해 발밑 잔디 착시 배제
    pad_y = (inter_y1 - inter_y0) * 0.2
    mh, mw = raw_green.shape[:2]
    my0 = min(mh - 1, max(0, int((inter_y0 + pad_y) * mh / height)))
    my1 = min(mh, max(my0 + 1, int((inter_y1 - pad_y) * mh / height)))
    # 왼쪽 상자의 오른쪽 끝과 오른쪽 상자의 왼쪽 끝 사이 좁은 틈 검사
    left_box, right_box = (first_box, second_box) if (x1 + x2) <= (u1 + u2) else (second_box, first_box)
    gap_left = left_box[2]
    gap_right = right_box[0]
    if gap_right > gap_left:
        mx0 = min(mw - 1, max(0, int(gap_left * mw / width)))
        mx1 = min(mw, max(mx0 + 1, int(gap_right * mw / width)))
    else:
        mid_x = 0.5 * (gap_left + gap_right)
        mx0 = min(mw - 1, max(0, int(mid_x * mw / width) - 1))
        mx1 = min(mw, max(mx0 + 1, int(mid_x * mw / width) + 2))
    strip = raw_green[my0:my1, mx0:mx1]
    if strip.shape[1] < _SEPARATION_MIN_COLS or strip.shape[0] <= 0:
        return False
    col_ratio = np.count_nonzero(strip > 0, axis=0) / float(strip.shape[0])
    run = 0
    for ratio in col_ratio:
        if float(ratio) >= _SEPARATION_GREEN_MIN:
            run += 1
            if run >= _SEPARATION_MIN_COLS:
                return True
        else:
            run = 0
    return False

# 단일 프레임 검출 결과의 경기장 내부 격자 충돌 에너지와 단서 횟수 계산
def frameEnergy(
    dets: Sequence[Any],
    mask: np.ndarray,
    pbbox: tuple[int, int, int, int],
    width: int,
    height: int,
    prev_players: list[tuple[float, float, float, float]] | None,
    *,
    teams: Sequence[str | None] | None = None,
    raw_green: np.ndarray | None = None,
) -> tuple[float, int, int, int, list[tuple[float, float, float, float]] | None]:
    # 입력 해상도와 마스크 유효성 확인
    if width <= 0 or height <= 0 or mask.size == 0:
        return (0.0, 0, 0, 0, None)
    mh, mw = mask.shape[:2]
    players, balls = pitchActors(dets, mask, width, height)
    # 선수 부족 또는 근접 촬영 화면 제외
    if len(players) < 2:
        return (0.0, 0, 0, 0, None)
    heights = [item[3] - item[1] for item in players]
    med_h = float(median(heights))
    max_h = max(heights)
    if med_h / height > 0.24 or (len(players) <= 4 and max_h / height > 0.36):
        return (0.0, 0, 0, 0, None)
    team_tags = list(teams) if teams is not None and len(teams) == len(players) else None
    # 마스크 경계 상자를 프레임 좌표계로 변환
    sx = width / max(1, mw)
    sy = height / max(1, mh)
    bx0 = pbbox[0] * sx
    by0 = pbbox[1] * sy
    bx1 = max(bx0 + 1.0, (pbbox[2] + 1) * sx)
    by1 = max(by0 + 1.0, (pbbox[3] + 1) * sy)
    bw = max(1.0, bx1 - bx0)
    bh_box = max(1.0, by1 - by0)
    # 격자별 에너지와 단서 횟수 배열 초기화
    grid = np.zeros((GRID_ROWS, GRID_COLS), dtype=np.float64)
    fall_grid = np.zeros((GRID_ROWS, GRID_COLS), dtype=np.int32)
    ball_grid = np.zeros((GRID_ROWS, GRID_COLS), dtype=np.int32)
    clash_grid = np.zeros((GRID_ROWS, GRID_COLS), dtype=np.int32)
    centers = [(0.5 * (p[0] + p[2]), 0.5 * (p[1] + p[3])) for p in players]
    ratios = [(p[3] - p[1]) / max(1.0, p[2] - p[0]) for p in players]
    standing = [(idx, centers[idx]) for idx, ar in enumerate(ratios) if ar >= 1.25]
    # 같은 팀 아군을 제외한 서 있는 선수 인근의 쓰러짐 에너지 누적
    if standing:
        for idx, (cx, cy) in enumerate(centers):
            ph = heights[idx]
            if ratios[idx] <= 0.95 and ph >= med_h * 0.35:
                rivals = [
                    (scx, scy)
                    for s_idx, (scx, scy) in standing
                    if team_tags is None or not sameTeam(team_tags[idx], team_tags[s_idx])
                ]
                if not rivals:
                    continue
                nearest = min(math.hypot(cx - scx, cy - scy) for scx, scy in rivals)
                if nearest <= 2.4 * med_h:
                    gx, gy = gridCell(cx, cy, bx0, by0, bw, bh_box)
                    grid[gy, gx] = min(
                        _CELL_CAP,
                        max(grid[gy, gx], min(_FALL_CAP, grid[gy, gx] + 3.6)),
                    )
                    fall_grid[gy, gx] += 1
    # 같은 팀 겹침을 제외하고 공 근접 또는 동적 접근 수렴을 만족하는 선수 쌍의 충돌 에너지 누적
    links = playerLinks(centers, prev_players)
    player_count = len(players)
    for first in range(player_count):
        x1, y1, x2, y2 = players[first]
        cx1, cy1 = centers[first]
        h1 = heights[first]
        for second in range(first + 1, player_count):
            if team_tags is not None and sameTeam(team_tags[first], team_tags[second]):
                continue
            u1, v1, u2, v2 = players[second]
            avg_h = max(1.0, 0.5 * (h1 + heights[second]))
            gap_x = max(0.0, max(x1 - u2, u1 - x2))
            gap_y = max(0.0, max(y1 - v2, v1 - y2))
            if math.hypot(gap_x, gap_y) / avg_h > 0.08:
                continue
            if raw_green is not None and bodiesSeparatedByGrass(
                raw_green, players[first], players[second], width, height
            ):
                continue
            cx2, cy2 = centers[second]
            mx = 0.5 * (cx1 + cx2)
            my = 0.5 * (cy1 + cy2)
            ball_near = any(math.hypot(bx - mx, by - my) <= 1.5 * avg_h for bx, by in balls)
            closing = False
            if first in links and second in links:
                px1, py1, d1 = links[first]
                px2, py2, d2 = links[second]
                if d1 <= 2.5 * avg_h and d2 <= 2.5 * avg_h:
                    prev_dist = math.hypot(px1 - px2, py1 - py2)
                    cur_dist = math.hypot(cx1 - cx2, cy1 - cy2)
                    closing = (prev_dist - cur_dist) / avg_h >= 0.22
            if not (ball_near or closing):
                continue
            inc = 2.6 if ball_near else 1.9
            gx, gy = gridCell(mx, my, bx0, by0, bw, bh_box)
            grid[gy, gx] = min(
                _CELL_CAP,
                max(grid[gy, gx], min(_CLASH_CAP, grid[gy, gx] + inc)),
            )
            clash_grid[gy, gx] += 1
    # 같은 팀만 모인 패스 상황을 제외한 복수 선수 공 경합 에너지 누적
    for bx, by in balls:
        near_indices = [
            idx
            for idx, (cx, cy) in enumerate(centers)
            if math.hypot(bx - cx, by - cy) <= 1.4 * heights[idx]
        ]
        if len(near_indices) >= 2:
            if team_tags is not None:
                near_tags = [team_tags[idx] for idx in near_indices]
                known = {tag for tag in near_tags if tag in ("A", "B")}
                if len(known) == 1 and all(tag in ("A", "B") for tag in near_tags):
                    continue
            gx, gy = gridCell(bx, by, bx0, by0, bw, bh_box)
            grid[gy, gx] = min(_CELL_CAP, grid[gy, gx] + 2.4)
            ball_grid[gy, gx] += 1
    # 최고 에너지 격자와 주변 아홉 칸의 단서 횟수 집계
    peak_flat = int(np.argmax(grid))
    py_cell, px_cell = divmod(peak_flat, GRID_COLS)
    peak_energy = float(grid[py_cell, px_cell])
    if peak_energy <= 0.0:
        return (0.0, 0, 0, 0, players)
    ny0 = max(0, py_cell - 1)
    ny1 = min(GRID_ROWS, py_cell + 2)
    nx0 = max(0, px_cell - 1)
    nx1 = min(GRID_COLS, px_cell + 2)
    falls_hot = int(fall_grid[ny0:ny1, nx0:nx1].sum())
    ball_duels_hot = int(ball_grid[ny0:ny1, nx0:nx1].sum())
    clashes_hot = int(clash_grid[ny0:ny1, nx0:nx1].sum())
    return (round(peak_energy, 4), falls_hot, ball_duels_hot, clashes_hot, players)

# 표본 레코드의 여섯 항목 값 추출
def sampleFields(item: Any) -> tuple[int, int, float, int, int, int]:
    # 에너지 표본 객체의 필드 읽음
    if isinstance(item, EnergySample):
        return (
            item.ts_ms,
            item.shot_index,
            item.energy,
            item.falls,
            item.ball_duels,
            item.clashes,
        )
    # 저장된 사전 표본의 필드 읽음과 형 변환
    if isinstance(item, Mapping):
        return (
            int(item["ts_ms"]),
            int(item["shot_index"]),
            float(item["energy"]),
            int(item["falls"]),
            int(item["ball_duels"]),
            int(item["clashes"]),
        )
    # 순서 고정 튜플 표본의 형 변환
    return (
        int(item[0]),
        int(item[1]),
        float(item[2]),
        int(item[3]),
        int(item[4]),
        int(item[5]),
    )

# 음향 단서 입력에서 휘슬 계열 시작과 종료 시각 구간 목록 추출
def whistleSpans(audio_cues: Any) -> list[tuple[int, int]]:
    if not audio_cues:
        return []
    # 사전 입력이면 관측 묶음 또는 최상위의 단서 목록 선택
    raw_items: Any = audio_cues
    if isinstance(audio_cues, Mapping):
        nested = audio_cues.get("observations")
        if isinstance(nested, Mapping) and isinstance(nested.get("cues"), Sequence):
            raw_items = nested["cues"]
        elif isinstance(audio_cues.get("cues"), Sequence):
            raw_items = audio_cues["cues"]
        else:
            return []
    # 목록이 아니거나 문자열인 입력 제외
    if not isinstance(raw_items, Sequence) or isinstance(raw_items, (str, bytes)):
        return []
    spans: list[tuple[int, int]] = []
    # 단서 형태별 시작과 끝 시각 수집
    for cue in raw_items:
        if isinstance(cue, Mapping):
            # 사전 단서는 휘슬 종류만 채택하고 두 가지 키 표기 허용
            kind = cue.get("kind")
            if kind is not None and not (isinstance(kind, str) and "WHISTLE" in kind.upper()):
                continue
            start_raw = cue.get("startMs", cue.get("start_ms"))
            end_raw = cue.get("endMs", cue.get("end_ms"))
            if isinstance(start_raw, (int, float)) and isinstance(end_raw, (int, float)):
                start_val = int(start_raw)
                end_val = max(start_val, int(end_raw))
                spans.append((start_val, end_val))
        elif hasattr(cue, "start_ms") and hasattr(cue, "end_ms"):
            # 객체 단서의 구간 속성 사용
            start_val = int(cue.start_ms)
            end_val = max(start_val, int(cue.end_ms))
            spans.append((start_val, end_val))
        elif isinstance(cue, (int, float)) and not isinstance(cue, bool):
            # 숫자 단서는 한 시점 구간으로 기록
            point = int(cue)
            spans.append((point, point))
    return spans

# 열점 구간과 근접한 휘슬 음향 단서 존재 여부 확인
def nearWhistle(start_ms: int, end_ms: int, spans: list[tuple[int, int]]) -> bool:
    return any(
        w_end >= start_ms - WHISTLE_NEAR_MS and w_start <= end_ms + WHISTLE_NEAR_MS
        for w_start, w_end in spans
    )

# 열점 구간의 전후 여유 확장과 샷 경계 및 최대 길이 제한 계산
def episodeWindow(
    start_ms: int,
    end_ms: int,
    peak_ms: int,
    shot: Shot | None,
    duration_ms: int,
) -> tuple[int, int]:
    # 앞뒤 여유를 더한 구간을 영상 길이 안으로 제한
    win_start = max(0, start_ms - _WINDOW_LEAD_MS)
    win_end = end_ms + _WINDOW_TRAIL_MS
    if duration_ms > 0:
        win_end = min(duration_ms, win_end)
    # 장면 경계 안으로 제한하고 뒤집힌 구간은 정점 기준으로 복구
    if shot is not None:
        win_start = max(win_start, shot.start_ms)
        win_end = min(win_end, shot.end_ms)
        if win_end < win_start:
            win_start = max(0, min(peak_ms, shot.end_ms))
            win_end = max(win_start, shot.end_ms)
    # 최대 길이 초과 시 정점 중심으로 잘라 경계 안에 맞춤
    if win_end - win_start > _MAX_SPAN_MS:
        half = _MAX_SPAN_MS // 2
        c_start = peak_ms - half
        c_end = peak_ms + half
        if c_start < win_start:
            c_start = win_start
            c_end = min(win_end, c_start + _MAX_SPAN_MS)
        elif c_end > win_end:
            c_end = win_end
            c_start = max(win_start, c_end - _MAX_SPAN_MS)
        win_start, win_end = c_start, c_end
    return (win_start, max(win_start, win_end))

# 프레임 에너지 표본을 연속 열점 사건으로 병합하고 순위와 구간 계산
def hotspotEpisodes(
    records: Sequence[Any],
    *,
    audio_cues: Any = None,
    shots: tuple[Shot, ...] = (),
    duration_ms: int = 0,
) -> tuple[PitchHotspot, ...]:
    # 기준 에너지 이상의 유효 표본만 시간 순으로 정렬
    hot_samples = sorted(
        (
            fields
            for fields in (sampleFields(item) for item in records)
            if fields[2] >= HOT_ENERGY_MIN
        ),
        key=lambda item: (item[0], item[1]),
    )
    if not hot_samples:
        return ()
    # 동일 샷과 허용 간격 이내의 연속 열점 표본 병합
    groups: list[dict[str, Any]] = []
    for ts_ms, shot_index, energy, falls, ball_duels, clashes in hot_samples:
        if (
            groups
            and groups[-1]["shot_index"] == shot_index
            and ts_ms - groups[-1]["end_ms"] <= EPISODE_GAP_MS
        ):
            current = groups[-1]
            current["end_ms"] = ts_ms
            current["count"] += 1
            current["falls"] += falls
            current["ball_duels"] += ball_duels
            current["clashes"] += clashes
            if energy > current["max_energy"]:
                current["max_energy"] = energy
                current["peak_ms"] = ts_ms
        else:
            groups.append(
                {
                    "start_ms": ts_ms,
                    "end_ms": ts_ms,
                    "peak_ms": ts_ms,
                    "shot_index": shot_index,
                    "max_energy": energy,
                    "count": 1,
                    "falls": falls,
                    "ball_duels": ball_duels,
                    "clashes": clashes,
                }
            )
    # 샷 경계 색인과 휘슬 시간 구간 준비
    shot_map = {item.index: item for item in shots}
    whistle_spans = whistleSpans(audio_cues)
    episodes: list[PitchHotspot] = []
    for group in groups:
        count = group["count"]
        max_energy = float(group["max_energy"])
        falls = int(group["falls"])
        ball_duels = int(group["ball_duels"])
        clashes = int(group["clashes"])
        # 표본당 충돌 쌍이 한 쌍을 넘는 세트피스 밀집 정도 계산
        crowd = max(0.0, clashes / max(1, count) - 1.0)
        whistle_hit = nearWhistle(group["start_ms"], group["end_ms"], whistle_spans)
        bonus = (
            (1.4 if falls > 0 else 0.0)
            + (0.6 if ball_duels > 0 else 0.0)
            + (1.5 if whistle_hit else 0.0)
        )
        # 지속 시간 가중 없이 최대 에너지와 단서 가산에서 밀집 감점을 뺀 순위 점수 계산
        rank_score = round(max_energy + bonus - _CROWD_PENALTY * crowd, 4)
        reasons = ["PITCH_HOTSPOT"]
        if falls > 0:
            reasons.append("PITCH_HOTSPOT_FALL")
        if ball_duels > 0:
            reasons.append("PITCH_HOTSPOT_BALL_DUEL")
        if clashes > 0:
            reasons.append("PITCH_HOTSPOT_CLASH")
        win_start, win_end = episodeWindow(
            group["start_ms"],
            group["end_ms"],
            group["peak_ms"],
            shot_map.get(group["shot_index"]),
            duration_ms,
        )
        episodes.append(
            PitchHotspot(
                start_ms=win_start,
                end_ms=win_end,
                peak_ms=group["peak_ms"],
                shot_index=group["shot_index"],
                score=rank_score,
                max_energy=round(max_energy, 4),
                falls=falls,
                ball_duels=ball_duels,
                clashes=clashes,
                reasons=tuple(reasons),
            )
        )
    # 순위 점수와 최대 에너지 내림차순 및 시작 시각 오름차순 반환
    episodes.sort(key=lambda item: (-item.score, -item.max_energy, item.start_ms))
    return tuple(episodes)

# 표지 그림을 제외한 첫 실제 영상 스트림 선별
def videoStream(container: Any) -> Any:
    for stream in container.streams:
        if stream.type != "video":
            continue
        disposition = getattr(stream, "disposition", 0)
        disposition = getattr(disposition, "value", disposition)
        if not int(disposition) & 1024:
            return stream
    raise RuntimeError("video-stream-missing")

# 복호화 프레임의 원본 시작점 기준 밀리초 시각 계산
def frameTimeMs(frame: Any, origin_pts: int | None, origin_base: Any) -> float:
    if frame.pts is None or frame.time_base is None or origin_pts is None or origin_base is None:
        return float("nan")
    return float((frame.pts * frame.time_base - origin_pts * origin_base) * 1000)

# 종횡비를 유지한 탐색 해상도 크기 계산
def scaledSize(width: int, height: int) -> tuple[int, int]:
    scale = min(1.0, SCAN_WIDTH / max(1, width), SCAN_HEIGHT / max(1, height))
    return (max(16, round(width * scale)), max(16, round(height * scale)))

# OpenCV 순차 디코딩으로 활성 경기장 샷 표본 생성
def cvSamples(
    source_path: Path,
    metadata: VideoMetadata,
    ranges: list[tuple[int, int, int]],
    stride: int,
    target_w: int,
    target_h: int,
    check_cancelled: Callable[[], None] | None,
) -> Iterator[tuple[int, int, np.ndarray]]:
    # 영상 열기 실패 시 자원 해제 후 오류 발생
    capture = cv2.VideoCapture(str(source_path))
    if not capture.isOpened():
        capture.release()
        raise RuntimeError("video-open-failed")
    # 프레임 번호와 구간 위치와 직전 시각 초기화
    frame_index = 0
    range_pos = 0
    last_ts = -1
    try:
        while capture.grab():
            # 64프레임마다 취소 요청 확인
            if check_cancelled is not None and frame_index % 64 == 0:
                check_cancelled()
            # 표본 간격에 해당하지 않는 프레임은 복호 없이 건너뜀
            current_index = frame_index
            frame_index += 1
            if current_index % stride != 0:
                continue
            if check_cancelled is not None:
                check_cancelled()
            # 표본 프레임 복호
            ok, raw = capture.retrieve()
            if not ok:
                raise RuntimeError("hotspot-frame-read-failed")
            # 복호기 시각이 비정상이거나 역행하면 프레임 번호로 시각 추정
            decoder_ms = capture.get(cv2.CAP_PROP_POS_MSEC)
            if (
                not math.isfinite(decoder_ms)
                or decoder_ms < 0
                or round(decoder_ms) <= last_ts
            ):
                ts_ms = max(last_ts + 1, round(current_index * 1000 / max(metadata.fps, 1e-3)))
            else:
                ts_ms = round(decoder_ms)
            last_ts = ts_ms
            # 현재 시각을 지난 구간 건너뜀과 마지막 구간 이후 종료
            while range_pos < len(ranges) and ts_ms > ranges[range_pos][1]:
                range_pos += 1
            if range_pos >= len(ranges):
                break
            # 구간 시작 이전 프레임 제외
            if ts_ms < ranges[range_pos][0]:
                continue
            # 목표 크기보다 큰 프레임만 축소
            if raw.shape[1] > target_w or raw.shape[0] > target_h:
                bgr = cv2.resize(raw, (target_w, target_h), interpolation=cv2.INTER_AREA)
            else:
                bgr = raw
            yield (ts_ms, ranges[range_pos][2], bgr)
    finally:
        capture.release()

# PyAV 다중 스레드 순차 디코딩으로 활성 경기장 샷 표본 생성
def avSamples(
    av_mod: Any,
    _hwaccel_cls: Any,
    source_path: Path,
    metadata: VideoMetadata,
    ranges: list[tuple[int, int, int]],
    stride: int,
    target_w: int,
    target_h: int,
    check_cancelled: Callable[[], None] | None,
) -> Iterator[tuple[int, int, np.ndarray]]:
    container = av_mod.open(str(source_path), mode="r", timeout=(10, 20))
    try:
        stream = videoStream(container)
        origin_pts = stream.start_time
        origin_base = stream.time_base
        # AV1 포함 전 코덱에서 고속 다중 스레드 순차 복호화 사용
        stream.codec_context.thread_count = min(8, max(2, os.cpu_count() or 2))
        stream.codec_context.thread_type = "AUTO"
        frame_index = 0
        range_pos = 0
        last_ts = -1
        for frame in container.decode(stream):
            if check_cancelled is not None and frame_index % 64 == 0:
                check_cancelled()
            if origin_pts is None and frame.pts is not None and frame.time_base is not None:
                origin_pts, origin_base = frame.pts, frame.time_base
            current_index = frame_index
            frame_index += 1
            if current_index % stride != 0:
                continue
            if check_cancelled is not None:
                check_cancelled()
            decoder_ms = frameTimeMs(frame, origin_pts, origin_base)
            if (
                not math.isfinite(decoder_ms)
                or decoder_ms < 0
                or round(decoder_ms) <= last_ts
            ):
                ts_ms = max(
                    last_ts + 1,
                    round(current_index * 1000 / max(metadata.fps, 1e-3)),
                )
            else:
                ts_ms = round(decoder_ms)
            last_ts = ts_ms
            while range_pos < len(ranges) and ts_ms > ranges[range_pos][1]:
                range_pos += 1
            if range_pos >= len(ranges):
                break
            if ts_ms < ranges[range_pos][0]:
                continue
            if frame.width > target_w or frame.height > target_h:
                bgr = frame.to_ndarray(
                    width=target_w,
                    height=target_h,
                    format="bgr24",
                    interpolation="FAST_BILINEAR",
                )
            else:
                bgr = frame.to_ndarray(format="bgr24")
            yield (ts_ms, ranges[range_pos][2], bgr)
    finally:
        container.close()

# 경기장 샷 전체에서 일괄 검출 기반 공간 격자 동적 충돌 열점 탐색
def pitchHotspots(
    source: Path | str,
    metadata: VideoMetadata,
    shot_list: tuple[Shot, ...],
    detector: Any,
    *,
    sample_fps: float = DEFAULT_HOTSPOT_FPS,
    audio_cues: Any = None,
    check_cancelled: Callable[[], None] | None = None,
    progress: Callable[[int, int], None] | None = None,
) -> tuple[PitchHotspot, ...]:
    # 탐색 시작 전 취소 여부 확인
    if check_cancelled is not None:
        check_cancelled()
    # 넓은 경기장 샷 중 리플레이가 아닌 샷을 우선 탐색 대상으로 선택
    active_shots = pitchShots(shot_list)
    if not active_shots:
        return ()
    live_shots = tuple(item for item in active_shots if item.is_replay is not True)
    if live_shots:
        active_shots = live_shots
    ranges = [
        (item.start_ms, item.end_ms, item.index)
        for item in sorted(active_shots, key=lambda shot: shot.start_ms)
    ]
    source_path = Path(source).expanduser().resolve()
    stride = max(1, round(metadata.fps / max(sample_fps, 0.1)))
    target_w, target_h = scaledSize(metadata.width, metadata.height)
    expected_samples = max(
        1,
        sum(max(1, round((end - start) * max(sample_fps, 0.1) / 1000.0)) for start, end, _ in ranges),
    )
    # 배치 누적과 경량 프레임별 상체 색상 기록 초기화
    batch_rgbs: list[np.ndarray] = []
    batch_bgrs: list[np.ndarray] = []
    batch_meta: list[tuple[int, int, np.ndarray, np.ndarray, tuple[int, int, int, int], int, int]] = []
    scanned: list[
        tuple[
            int,
            int,
            Any,
            np.ndarray,
            np.ndarray,
            tuple[int, int, int, int],
            int,
            int,
            list[tuple[float, float, float] | None],
        ]
    ] = []
    calib_labs: list[tuple[float, float, float]] = []
    sampled = 0

    # 누적 배치 일괄 추론과 프레임별 선수 상체 Lab 색상 추출
    def batchCollect() -> None:
        if not batch_rgbs:
            return
        if check_cancelled is not None:
            check_cancelled()
        batch_dets = detector.batch(batch_rgbs)
        for dets, bgr, (ts_ms, shot_index, mask, raw_green, pbbox, fw, fh) in zip(
            batch_dets, batch_bgrs, batch_meta, strict=False
        ):
            players, _ = pitchActors(dets, mask, fw, fh)
            player_labs = [torsoLab(bgr, box) for box in players]
            if len(players) >= 6:
                for idx in isolatedIndices(players):
                    lab = player_labs[idx]
                    if lab is not None:
                        calib_labs.append(lab)
            scanned.append((ts_ms, shot_index, dets, mask, raw_green, pbbox, fw, fh, player_labs))
        batch_rgbs.clear()
        batch_bgrs.clear()
        batch_meta.clear()

    # 환경에 맞는 순차 디코더로 활성 경기장 샷 표본 순회
    av_mod, hwaccel_cls = optionalAv()
    sample_stream = (
        avSamples(
            av_mod,
            hwaccel_cls,
            source_path,
            metadata,
            ranges,
            stride,
            target_w,
            target_h,
            check_cancelled,
        )
        if av_mod is not None
        else cvSamples(
            source_path,
            metadata,
            ranges,
            stride,
            target_w,
            target_h,
            check_cancelled,
        )
    )
    for ts_ms, shot_index, bgr in sample_stream:
        sampled += 1
        mask, ratio, pbbox = turfMask(bgr)
        if ratio >= PITCH_FRAME_THRESHOLD:
            rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
            batch_rgbs.append(rgb)
            batch_bgrs.append(bgr)
            batch_meta.append((ts_ms, shot_index, mask, rawGrassMask(bgr), pbbox, bgr.shape[1], bgr.shape[0]))
            if len(batch_rgbs) >= BATCH_SIZE:
                batchCollect()
                if progress is not None:
                    progress(min(sampled, expected_samples), expected_samples)
        elif progress is not None and sampled == 1:
            progress(min(sampled, expected_samples), expected_samples)
    # 영상 끝에서 잔여 배치 일괄 추론 완료
    batchCollect()
    # 전체 와이드샷 표본에서 전역 유니폼 팀 색상표 1회 보정
    palette = teamPalette(calib_labs)
    records: list[EnergySample] = []
    prev_players: list[tuple[float, float, float, float]] | None = None
    prev_shot: int | None = None
    prev_ts: int | None = None
    for ts_ms, shot_index, dets, mask, raw_green, pbbox, fw, fh, player_labs in scanned:
        if (
            prev_shot != shot_index
            or prev_ts is None
            or ts_ms - prev_ts > _PREV_RESET_GAP_MS
        ):
            prev_players = None
        frame_teams = (
            [labTag(lab, palette) for lab in player_labs] if palette is not None else None
        )
        energy, falls, ball_duels, clashes, cur_players = frameEnergy(
            dets, mask, pbbox, fw, fh, prev_players, teams=frame_teams, raw_green=raw_green
        )
        records.append(EnergySample(ts_ms, shot_index, energy, falls, ball_duels, clashes))
        prev_players = cur_players
        prev_shot = shot_index
        prev_ts = ts_ms
    if progress is not None:
        progress(expected_samples, expected_samples)
    # 누적 에너지 표본에서 순위가 매겨진 열점 사건 목록 반환
    return hotspotEpisodes(
        records,
        audio_cues=audio_cues,
        shots=shot_list,
        duration_ms=metadata.duration_ms,
    )
