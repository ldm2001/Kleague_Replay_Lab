"""학습 모델과 문자 인식 없는 방송 점수판의 표시 구간과 점수 변화 시각 관측

득점 표시와 같은 16:9 방송 배치의 좌상단 고정 영역만 지원
영상 안에서 스스로 만든 테두리 템플릿으로 점수판 표시 여부 확인
점수 칸은 그림의 닮음만 비교하며 숫자와 팀 이름과 시계는 읽지 않음
득점 인정이나 취소와 그 사유의 근거 아님"""

from collections.abc import Iterator
from typing import Any
import cv2
import numpy as np
from ..domain.models import SCOREBOARD_METHOD
from .broadcast import scoreCrop

# 전송 계약의 구간과 변화 상한 및 15Hz 두 시간 분량의 표본 상한 정의
MAX_SPANS = 512
MAX_CHANGES = 64
MAX_SAMPLES = 108_000
# 정규화 그림 크기와 두 점수 칸의 왼쪽 좌표 정의
CROP_SHAPE = (50, 236)
CELL_SHAPE = (24, 19)
CELL_TOP = 4
CELL_LEFTS = {"LEFT": 79, "RIGHT": 132}
# 시계와 추가시간 배지가 놓이는 하단 띠 시작 행 정의
CLOCK_STRIP_TOP = CELL_TOP + CELL_SHAPE[0] + 2
# 새 점수 확정에 필요한 연속 표본 수와 같은 그림으로 볼 상관 정의
STATE_SAMPLES = 8
STATE_MATCH = 0.95
# 점수 칸이 읽히지 않아도 견디는 연속 표본 상한
LOOSE_SAMPLES = 24

# 평균을 뺀 단위 벡터 반환
def unitVector(values: np.ndarray) -> np.ndarray:
    vector = np.asarray(values, dtype=np.float32).ravel()
    vector = vector - vector.mean()
    norm = float(np.linalg.norm(vector))
    # 밝기 차이가 없는 그림의 상관을 0으로 고정
    return vector / norm if norm > 1e-3 else np.zeros_like(vector)

# 문턱보다 밝은 연결 성분의 상자와 비교용 글자 벡터 반환
def brightGlyphs(gray: np.ndarray, threshold: float) -> list[tuple[tuple[int, ...], np.ndarray]]:
    mask = (gray > threshold).astype(np.uint8)
    count, labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    glyphs = []
    for index in range(1, count):
        x, y, width, height, area = (int(value) for value in stats[index])
        # 숫자로 볼 수 있는 크기와 폭 비율과 채움 비율 확인
        if (
            not 14 <= height <= 140
            or not 0.3 <= width / height <= 1.0
            or not 0.2 <= area / (width * height) <= 0.85
        ):
            continue
        glyph = (labels[y : y + height, x : x + width] == index).astype(np.uint8) * 255
        glyphs.append(((x, y, width, height), glyphVector(glyph)))
    return glyphs

# 글자 마스크를 같은 크기로 맞춘 비교 벡터 반환
def glyphVector(mask: np.ndarray) -> np.ndarray:
    return unitVector(cv2.resize(mask, (24, 32), interpolation=cv2.INTER_AREA))

# 화면 가운데에 나란히 놓인 숫자 후보 쌍 반환
def digitPairs(
    frame: np.ndarray,
) -> list[tuple[tuple[int, ...], tuple[np.ndarray, np.ndarray]]]:
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    # 좌표 조건을 정한 기준 크기로 정규화
    if gray.shape != (540, 960):
        gray = cv2.resize(gray, (960, 540), interpolation=cv2.INTER_AREA)
    pairs = {}
    for threshold in (170, 210):
        glyphs = brightGlyphs(gray, threshold)
        for left, left_vector in glyphs:
            for right, right_vector in glyphs:
                height = max(left[3], right[3])
                centers = [box[0] + box[2] / 2 for box in (left, right)]
                levels = [box[1] + box[3] / 2 for box in (left, right)]
                # 높이와 세로 위치와 가운데 정렬과 좌우 간격 확인
                if (
                    min(left[3], right[3]) >= 0.85 * height
                    and abs(levels[0] - levels[1]) <= 0.15 * height
                    and abs(sum(centers) / 2 - 480) <= 30
                    and 1.5 * height <= centers[1] - centers[0] <= 12 * height
                ):
                    pairs[(*left, *right)] = (left_vector, right_vector)
    # 가운데에 가깝고 큰 쌍부터 여덟 개까지 보관
    ordered = sorted(pairs.items(), key=lambda item: (middleOffset(item[0]), -item[0][3]))
    return ordered[:8]

# 숫자 쌍의 중점과 화면 가운데의 가로 거리 반환
def middleOffset(box: tuple[int, ...]) -> float:
    return abs((box[0] + box[2] / 2 + box[4] + box[6] / 2) / 2 - 480)

# 점수 칸 그림에서 숫자 견본 벡터 반환
def cellGlyph(cell: np.ndarray) -> np.ndarray | None:
    # 작은 칸 그림을 확대하고 경계 잡음 완화
    large = cv2.resize(cell, None, fx=4, fy=4, interpolation=cv2.INTER_CUBIC)
    large = cv2.GaussianBlur(large, (3, 3), 0)
    _, mask = cv2.threshold(large, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    count, labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    if count < 2:
        return None
    # 가장 큰 밝은 성분을 숫자로 선택
    index = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    x, y, width, height = (int(value) for value in stats[index][:4])
    glyph = (labels[y : y + height, x : x + width] == index).astype(np.uint8) * 255
    return glyphVector(glyph)

# 한 칸의 연속 표본에서 점수 상태 그림과 변화 시각 반환하고 읽히지 않는 칸은 빈 상태 반환
def cellChanges(
    times: list[int], cells: np.ndarray, name: str
) -> tuple[list[np.ndarray], list[dict[str, Any]]]:
    states: list[np.ndarray] = []
    changes: list[dict[str, Any]] = []
    pending: list[int] = []
    vectors = [unitVector(cell) for cell in cells]
    reference = previous = None
    loose = 0
    for index, vector in enumerate(vectors):
        # 현재 점수와 같은 그림이면 미확정 변화 폐기
        if reference is not None and float(vector @ reference) > STATE_MATCH:
            pending, loose = [], 0
            continue
        # 어느 점수로도 읽히지 않는 상태가 길어지면 변화 유무를 말할 수 없어 판독 중단
        loose += 1
        if loose >= LOOSE_SAMPLES:
            return [], []
        pending.append(index)
        if len(pending) < STATE_SAMPLES:
            continue
        # 최근 여덟 표본이 서로 닮은 한 그림인지 확인
        image = np.median(cells[pending], axis=0)
        center = unitVector(image)
        if any(float(vectors[item] @ center) < STATE_MATCH for item in pending):
            pending.pop(0)
            continue
        loose = 0
        # 표본별 얼룩을 걷어낸 그림이 현재 점수와 같으면 변화에서 제외
        if reference is not None and float(center @ reference) > STATE_MATCH:
            pending = []
            continue
        if reference is not None:
            # 직전 변화 이전의 점수로 돌아왔는지 확인
            restores = previous is not None and float(center @ previous) >= STATE_MATCH
            changes.append({"atMs": times[pending[0]], "cell": name, "restores": restores})
            previous = None if restores else reference
        reference = center
        states.append(image.astype(np.uint8))
        pending = []
    return states, changes


class ScoreboardReader:
    """표본마다 점수판 영역의 테두리와 점수 칸만 모으고 스캔 끝에서 한 번 판독

    영상 원본과 전체 화면을 보관하지 않으며 표본 상한을 넘으면 관측 없이 마감
    득점 표시가 한 번도 확인되지 않은 영상은 배치 미확인으로 마감"""

    # 표본 보관 상태 초기화
    def __init__(self):
        self.count = 0
        self.unsupported = False
        self.times: list[int] = []
        self.edges: list[np.ndarray] = []
        self.cells: list[np.ndarray] = []
        self.frames: list[tuple[int, list]] = []

    # 한 표본의 점수판 영역과 초당 한 장의 숫자 쌍 후보 보관
    def frame(self, frame: np.ndarray, timestamp_ms: int) -> None:
        self.count += 1
        # 표본 상한 초과 뒤 보관 중단과 메모리 반환
        if self.count > MAX_SAMPLES:
            self.times, self.edges, self.cells, self.frames = [], [], [], []
            return
        crop = scoreCrop(frame)
        if crop is None:
            self.unsupported = True
            return
        gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
        self.times.append(timestamp_ms)
        self.edges.append(np.packbits(cv2.Canny(gray, 80, 160) > 0))
        # 두 점수 칸의 회색조 그림만 복사
        self.cells.append(
            np.stack([
                gray[CELL_TOP : CELL_TOP + CELL_SHAPE[0], left : left + CELL_SHAPE[1]]
                for left in CELL_LEFTS.values()
            ])
        )
        # 직전 선택에서 1초 이상 지난 첫 표본의 숫자 쌍 후보 탐색
        if not self.frames or timestamp_ms - self.frames[-1][0] >= 1000:
            self.frames.append((timestamp_ms, digitPairs(frame)))

    # 보관한 표본의 테두리 그림 순차 반환
    def masks(self) -> Iterator[np.ndarray]:
        for packed in self.edges:
            yield np.unpackbits(packed, count=CROP_SHAPE[0] * CROP_SHAPE[1]).reshape(CROP_SHAPE)

    # 확인된 득점 표시 수를 받아 전송 형식의 점수판 관측 반환
    def observation(self, goals: int) -> dict[str, Any]:
        diagnostics = {
            "samples": self.count,
            "seedSamples": 0,
            "presentSamples": 0,
            "hardPixels": 0,
            "box": None,
        }
        if self.count > MAX_SAMPLES:
            return self.absence("LIMIT_EXCEEDED", diagnostics)
        if self.unsupported:
            return self.absence("UNSUPPORTED_FRAME", diagnostics)
        present = self.presence(diagnostics)
        if present is None:
            return self.absence("CALIBRATION_FAILED", diagnostics)
        spans = self.spans(present)
        if not spans:
            return self.absence("NO_SPAN", diagnostics)
        states, changes = self.changes(present, spans)
        # 점수 칸 하나라도 읽히지 않아 변화 유무를 말할 수 없는 관측의 보류
        if not all(states.values()):
            return self.absence("CELL_UNSTABLE", diagnostics)
        if len(spans) > MAX_SPANS or len(changes) > MAX_CHANGES:
            return self.absence("LIMIT_EXCEEDED", diagnostics)
        result = self.result(states, spans[-1][1])
        # 득점 표시와 점수 변화와 종료 결과가 모두 없으면 배치 미확인으로 보류
        if goals == 0 and len(changes) == 0 and result is None:
            return self.absence("LAYOUT_UNVERIFIED", diagnostics)
        return {
            "method": SCOREBOARD_METHOD,
            "status": "OBSERVED",
            "spans": [{"startMs": start, "endMs": end} for start, end in spans],
            "changes": changes,
            "result": result,
            "diagnostics": diagnostics,
        }

    # 사유를 담은 미관측 결과 반환
    def absence(self, reason: str, diagnostics: dict[str, Any]) -> dict[str, Any]:
        return {
            "method": SCOREBOARD_METHOD,
            "status": "NOT_OBSERVED",
            "reason": reason,
            "diagnostics": diagnostics,
        }

    # 영상 자체의 테두리 템플릿으로 점수판이 보이는 표본 여부 반환
    def presence(self, diagnostics: dict[str, Any]) -> list[bool] | None:
        total = len(self.times)
        if total == 0:
            return None
        kernel = np.ones((3, 3), dtype=np.uint8)
        # 전체 표본의 30퍼센트 이상에서 반복된 테두리로 임시 템플릿 생성
        coarse = sum(mask.astype(np.int32) for mask in self.masks()) >= 0.3 * total
        # 점수가 바뀌는 두 숫자 칸은 고정 테두리 템플릿에서 제외
        for left in CELL_LEFTS.values():
            coarse[CELL_TOP : CELL_TOP + CELL_SHAPE[0], left : left + CELL_SHAPE[1]] = False
        if not coarse.any():
            return None
        seeds = [cv2.dilate(mask, kernel)[coarse].mean() >= 0.9 for mask in self.masks()]
        seed_count = int(sum(seeds))
        diagnostics["seedSamples"] = seed_count
        if seed_count < 0.25 * total:
            return None
        # 임시 템플릿과 맞는 표본만으로 굳은 테두리와 늘 비어 있는 자리 계산
        raw_spread = np.zeros(CROP_SHAPE, dtype=np.int32)
        for mask, seed in zip(self.masks(), seeds):
            if seed:
                raw_spread += cv2.dilate(mask, kernel)
        # 빽빽한 관중 무늬 표본이 빈 자리를 오염시키지 않도록 임시 씨앗 정제
        rough_flat = raw_spread <= 0.25 * seed_count
        upper_rough = rough_flat.copy()
        upper_rough[CLOCK_STRIP_TOP:, :] = False
        if upper_rough.any():
            rough_flat = upper_rough
        if rough_flat.any():
            seeds = [
                bool(seed and mask[rough_flat].mean() <= 0.05)
                for mask, seed in zip(self.masks(), seeds)
            ]
            seed_count = int(sum(seeds))
            diagnostics["seedSamples"] = seed_count
            if seed_count < 0.25 * total:
                return None
        drawn = np.zeros(CROP_SHAPE, dtype=np.int32)
        spread = np.zeros(CROP_SHAPE, dtype=np.int32)
        for mask, seed in zip(self.masks(), seeds):
            if seed:
                drawn += mask
                spread += cv2.dilate(mask, kernel)
        hard = drawn >= 0.9 * seed_count
        # 점수가 바뀌는 두 숫자 칸은 고정 테두리 템플릿에서 제외
        for left in CELL_LEFTS.values():
            hard[CELL_TOP : CELL_TOP + CELL_SHAPE[0], left : left + CELL_SHAPE[1]] = False
        flat = spread <= 0.01 * seed_count
        if not flat.any():
            flat = spread <= 0.05 * seed_count
        # 후반 추가시간 배지가 하단 시계 띠를 가려도 표시 판독 유지
        upper_flat = flat.copy()
        upper_flat[CLOCK_STRIP_TOP:, :] = False
        if upper_flat.any():
            flat = upper_flat
        diagnostics["hardPixels"] = int(hard.sum())
        if diagnostics["hardPixels"] < 400:
            return None
        rows, columns = np.nonzero(hard)
        diagnostics["box"] = [
            int(rows.min()), int(columns.min()), int(rows.max()), int(columns.max())
        ]
        # 굳은 테두리가 보이고 빈 자리가 깨끗한 표본만 표시로 인정
        present = [
            bool(
                cv2.dilate(mask, kernel)[hard].mean() >= 0.9
                and (not flat.any() or mask[flat].mean() <= 0.05)
            )
            for mask in self.masks()
        ]
        diagnostics["presentSamples"] = sum(present)
        return present

    # 표시 표본을 잇고 500ms보다 짧은 구간을 버린 시각 목록 반환
    def spans(self, present: list[bool]) -> list[tuple[int, int]]:
        step = float(np.median(np.diff(self.times))) if len(self.times) > 1 else 0.0
        spans: list[list[int]] = []
        for time, visible in zip(self.times, present):
            if not visible:
                continue
            # 짧은 가림과 표본 간격 안의 공백 연결
            if spans and time - spans[-1][1] <= 500 + step:
                spans[-1][1] = time
            else:
                spans.append([time, time])
        return [(start, end) for start, end in spans if end - start >= 500]

    # 표시 구간 안 두 점수 칸의 상태 그림과 시각순 변화 반환
    def changes(
        self, present: list[bool], spans: list[tuple[int, int]]
    ) -> tuple[dict[str, list[np.ndarray]], list[dict[str, Any]]]:
        starts = np.array([start for start, _ in spans])
        chosen = []
        for index, time in enumerate(self.times):
            # 남긴 구간에 속한 표시 표본만 선택
            place = int(np.searchsorted(starts, time, side="right")) - 1
            if present[index] and place >= 0 and time <= spans[place][1]:
                chosen.append(index)
        times = [self.times[index] for index in chosen]
        states, changes = {}, []
        for position, name in enumerate(CELL_LEFTS):
            cells = np.stack([self.cells[index][position] for index in chosen])
            states[name], found = cellChanges(times, cells, name)
            changes.extend(found)
        return states, sorted(changes, key=lambda item: item["atMs"])

    # 마지막 표시 구간 뒤 하나뿐인 종료 결과 표시와 마지막 점수의 일치 여부 반환
    def result(
        self, states: dict[str, list[np.ndarray]], last_ms: int
    ) -> dict[str, Any] | None:
        glyphs = {
            name: [glyph for glyph in map(cellGlyph, images) if glyph is not None]
            for name, images in states.items()
        }
        # 두 칸의 마지막 숫자 견본이 없으면 비교 보류
        if not all(glyphs.values()):
            return None
        templates = np.stack([glyph for items in glyphs.values() for glyph in items])
        runs: list[list[tuple[int, tuple[int, ...], bool]]] = []
        connected = False
        for time, pairs in self.frames:
            if time <= last_ms:
                continue
            # 두 글자가 모두 점수 견본과 닮은 쌍 가운데 화면 중앙에 가장 가까운 쌍 선택
            pair = next(
                (
                    item for item in pairs
                    if all(float((templates @ glyph).max()) >= 0.6 for glyph in item[1])
                ),
                None,
            )
            if pair is None:
                connected = False
                continue
            box, (left, right) = pair
            same = bool(
                float(left @ glyphs["LEFT"][-1]) >= 0.85
                and float(right @ glyphs["RIGHT"][-1]) >= 0.85
            )
            # 첫 화면과 자리가 같은 연속 화면만 한 표시로 연결
            if not connected or any(
                abs(value - base) > 4 for value, base in zip(box, runs[-1][0][1])
            ):
                runs.append([])
            runs[-1].append((time, box, same))
            connected = True
        runs = [run for run in runs if run[-1][0] - run[0][0] >= 2000]
        # 표시가 없거나 둘 이상이면 어느 것이 최종 결과인지 보류
        if len(runs) != 1:
            return None
        return {
            "startMs": runs[0][0][0],
            "endMs": runs[0][-1][0],
            "sameAsLast": all(same for _, _, same in runs[0]),
        }
