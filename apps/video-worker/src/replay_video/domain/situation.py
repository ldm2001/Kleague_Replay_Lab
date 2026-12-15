"""경기 상황 문맥 추정과 미확인 보존"""
from __future__ import annotations
from collections import Counter
from collections.abc import Mapping, Sequence
from math import hypot, isfinite
import numpy as np


# 유니폼 색상 비교에 필요한 최소 패치 변 길이 정의
MIN_PATCH_SIDE = 4
# 잔디 제외 뒤 유니폼 색상을 추정할 최소 픽셀 수 정의
MIN_JERSEY_PIXELS = 16
# 잔디 배경으로 간주할 녹색 채널 최소 비율 정의
GRASS_RATIO = 1.15
# 잔디 배경으로 간주할 녹색 채널 최소 밝기 정의
GRASS_GREEN_MIN = 50.0
# 서로 다른 팀 유니폼으로 확정할 최소 색 거리 정의
OPPONENT_DELTA = 55.0
# 같은 팀 유니폼으로 확정할 최대 색 거리 정의
TEAMMATE_DELTA = 22.0
# 선수 역할 다수결에 필요한 최소 유효 표본 수 정의
MIN_ROLE_SAMPLES = 3
# 선수 역할로 확정할 허용 역할 목록 정의
PLAYER_ROLES = ("player", "goalkeeper")
# 행동 종료 뒤 휘슬 단서를 탐색할 최대 밀리초 창 정의
WHISTLE_WINDOW_MS = 3500
# 휘슬 뒤 경기 중단으로 볼 속도 감소 비율 상한 정의
STOP_SPEED_RATIO = 0.5
# 인플레이 움직임 확인에 필요한 최소 카메라 보정 속도 정의
PLAY_MIN_SPEED = 15.0
# 행동 시작 직전 휘슬 단서를 탐색할 밀리초 구간 정의
PLAY_WHISTLE_LOOKBACK_MS = 3000

# 확정할 수 없는 문맥 추정 결과의 미확인 사전 반환
def unknown(reason: str) -> dict[str, object]:
    # 누락 또는 모호성 사유를 포함한 미확인 결과 반환
    return {"state": "UNKNOWN", "value": None, "reasons": [reason]}

# 불리언을 제외한 유한 수치 여부 확인
def finiteNumber(value: object) -> bool:
    # 정수 또는 실수이며 유한한 값인지 반환
    return isinstance(value, (int, float)) and not isinstance(value, bool) and isfinite(value)

# 입력 패치를 유효한 삼차원 실수 색상 배열로 변환
def patchArray(patch: object) -> np.ndarray | None:
    # 빈 입력 차단
    if patch is None:
        # 패치 누락 시 빈 값 반환
        return None
    # 수치 배열 변환 가능 여부 확인
    try:
        # 색상 연산용 실수 배열 생성
        array = np.asarray(patch, dtype=np.float64)
    except (TypeError, ValueError):
        # 수치 배열이 아닌 입력 시 빈 값 반환
        return None
    # 높이·너비·삼채널 구조와 최소 크기 확인
    if (
        array.ndim != 3
        or array.shape[2] != 3
        or array.shape[0] < MIN_PATCH_SIDE
        or array.shape[1] < MIN_PATCH_SIDE
    ):
        # 최소 크기 미달 패치 시 빈 값 반환
        return None
    # 검증된 색상 배열 반환
    return array

# 잔디 배경을 제외한 패치의 정규화 색도와 명도 계산
def jerseyTone(array: np.ndarray) -> tuple[float, float, float] | None:
    # 픽셀 목록을 삼채널 행렬로 변환
    pixels = array.reshape(-1, 3)
    # 유한 수치로만 구성된 픽셀 마스크 생성
    valid = np.all(np.isfinite(pixels), axis=1)
    # 녹색 잔디 배경 픽셀 마스크 생성
    grass = (
        (pixels[:, 1] > pixels[:, 0] * GRASS_RATIO)
        & (pixels[:, 1] > pixels[:, 2] * GRASS_RATIO)
        & (pixels[:, 1] > GRASS_GREEN_MIN)
    )
    # 잔디와 비정상 값을 제외한 유니폼 픽셀 추출
    jersey = pixels[valid & ~grass]
    # 색상 추정에 필요한 최소 픽셀 수 확인
    if len(jersey) < MIN_JERSEY_PIXELS:
        # 유효 픽셀 부족 시 빈 값 반환
        return None
    # 이상치 영향을 줄인 채널별 중앙 색상 계산
    median = np.median(jersey, axis=0)
    # 적색·녹색·청색 중앙값 분리
    red, green, blue = float(median[0]), float(median[1]), float(median[2])
    # 정규화 색도 분모인 세 채널 합 계산
    total = red + green + blue
    # 무채색 암부 영 나눗셈 방지와 색도 계산
    if total > 1e-6:
        # 밝기 정규화 적색·녹색 색도 계산
        chroma_r = red / total
        chroma_g = green / total
    else:
        # 완전 흑색 패치의 중립 색도 설정
        chroma_r = 1.0 / 3.0
        chroma_g = 1.0 / 3.0
    # 지각 밝기 가중합 계산
    lightness = 0.299 * red + 0.587 * green + 0.114 * blue
    # 색도 쌍과 명도 반환
    return (chroma_r, chroma_g, lightness)

# 두 상체 색상 패치로 같은 팀 또는 상대 팀 관계 추정
def teamRelation(first_rgb: object, second_rgb: object) -> dict[str, object]:
    # 두 패치의 크기와 채널 구조 검증
    first_array = patchArray(first_rgb)
    second_array = patchArray(second_rgb)
    # 어느 한쪽이라도 패치가 없거나 너무 작은지 확인
    if first_array is None or second_array is None:
        # 패치 크기 부족 미확인 반환
        return unknown("PATCH_TOO_SMALL")
    # 잔디 제외 뒤 두 패치의 대표 색도와 명도 계산
    first_tone = jerseyTone(first_array)
    second_tone = jerseyTone(second_array)
    # 어느 한쪽이라도 유니폼 픽셀이 부족한지 확인
    if first_tone is None or second_tone is None:
        # 유니폼 픽셀 부족 미확인 반환
        return unknown("JERSEY_PIXELS_INSUFFICIENT")
    # 두 패치 간 색도 차이와 명도 차이 계산
    delta_r = first_tone[0] - second_tone[0]
    delta_g = first_tone[1] - second_tone[1]
    delta_l = first_tone[2] - second_tone[2]
    # 색도와 명도를 결합한 지각 거리 계산
    delta = hypot(delta_r * 255.0, delta_g * 255.0, delta_l * 0.6)
    # 충분히 먼 색상은 상대 팀으로 확정
    if delta >= OPPONENT_DELTA:
        # 상대 팀 확정 결과 반환
        return {"state": "CONFIRMED", "value": "OPPONENTS", "reasons": []}
    # 충분히 가까운 색상은 같은 팀으로 확정
    if delta <= TEAMMATE_DELTA:
        # 같은 팀 확정 결과 반환
        return {"state": "CONFIRMED", "value": "TEAMMATES", "reasons": []}
    # 중간 구간 색상은 추측 없이 모호성 미확인 반환
    return unknown("JERSEY_COLOR_AMBIGUOUS")

# 다수 프레임의 역할 관측 표본으로 선수 또는 심판 여부 추정
def playerRole(samples: Sequence[object] | None) -> dict[str, object]:
    # 비어 있지 않은 문자열 표본만 소문자로 정규화
    clean = [
        item.strip().lower()
        for item in (samples or ())
        if isinstance(item, str) and item.strip()
    ]
    # 다수결에 필요한 최소 표본 수 충족 여부 확인
    if len(clean) < MIN_ROLE_SAMPLES:
        # 표본 부족 미확인 반환
        return {
            "state": "UNKNOWN",
            "value": None,
            "isPlayer": None,
            "reasons": ["ROLE_SAMPLES_INSUFFICIENT"],
        }
    # 역할별 빈도 집계 뒤 최다 표본 선택
    role, top = Counter(clean).most_common(1)[0]
    # 팔십 퍼센트 이상 다수결 충족 여부 확인
    if top * 5 >= len(clean) * 4:
        # 선수 또는 골키퍼 다수결 확정 처리
        if role in PLAYER_ROLES:
            # 선수 역할 확정 결과 반환
            return {"state": "CONFIRMED", "value": role, "isPlayer": True, "reasons": []}
        # 심판 다수결 반증 처리
        if role == "referee":
            # 비선수 심판 반증 결과 반환
            return {"state": "REFUTED", "value": "referee", "isPlayer": False, "reasons": []}
    # 표본 분산 또는 미인식 역할의 모호성 미확인 반환
    return {
        "state": "UNKNOWN",
        "value": None,
        "isPlayer": None,
        "reasons": ["ROLE_VOTE_AMBIGUOUS"],
    }

# 음향 단서 항목에서 종류와 시작 밀리초 추출
def cueStart(cue: object) -> tuple[str | None, float | None]:
    # 사전 형태 단서의 종류와 시각 읽음
    if isinstance(cue, Mapping):
        kind = cue.get("kind")
        start = cue["startMs"] if "startMs" in cue else cue.get("start_ms")
    else:
        # 객체 속성의 종류와 시각 읽음
        kind = getattr(cue, "kind", None)
        start = getattr(cue, "startMs", getattr(cue, "start_ms", None))
    # 종류 문자열 정규화
    label = kind.strip().upper() if isinstance(kind, str) and kind.strip() else None
    # 시작 시각의 유한 수치 여부 확인
    time = float(start) if finiteNumber(start) else None
    # 정규화한 종류와 시각 반환
    return (label, time)

# 속도 스칼라 또는 시퀀스의 중앙값 계산
def speedMedian(values: object) -> float | None:
    # 단일 유한 수치 입력 처리
    if finiteNumber(values):
        # 단일 속도 실수 반환
        return float(values)
    # 문자열이 아닌 반복 가능 입력의 유한 수치 수집
    if isinstance(values, (Sequence, np.ndarray)) and not isinstance(values, (str, bytes)):
        numbers = [float(item) for item in values if finiteNumber(item)]
        # 유효 속도 표본 존재 여부 확인
        if numbers:
            # 속도 중앙값 반환
            return float(np.median(numbers))
    # 유효 속도 없음 반환
    return None

# 행동 종료 직후 휘슬 단서와 속도 감소로 경기 중단 여부 추정
def whistleStop(
    action_end_ms: object,
    audio_cues: Sequence[object] | None,
    post_speeds: object = None,
) -> dict[str, object]:
    # 행동 종료 시각의 유효성 확인
    if not finiteNumber(action_end_ms):
        # 유효 시각 부재 시 휘슬 미관측 반환
        return unknown("WHISTLE_NOT_OBSERVED")
    # 탐색 구간의 시작과 종료 밀리초 계산
    window_start = float(action_end_ms)
    window_end = window_start + WHISTLE_WINDOW_MS
    # 시간 창 안에 시작하는 휘슬 단서 시각 수집
    matches: list[int | float] = []
    # 전체 음향 단서 순회
    for cue in audio_cues or ():
        kind, start = cueStart(cue)
        # 휘슬 종류와 시간 창 일치 여부 확인
        if kind == "WHISTLE" and start is not None and window_start <= start <= window_end:
            # 정수 입력은 정수로 보존하여 목록에 추가
            matches.append(int(start) if start.is_integer() else start)
    # 휘슬 단서 부재를 반증이 아닌 미확인으로 유지
    if not matches:
        # 관중 소음과 편집 차단을 고려한 미관측 반환
        return unknown("WHISTLE_NOT_OBSERVED")
    # 시간 창 안 가장 이른 휘슬 시각 선택
    matched_ms = min(matches)
    # 휘슬 뒤 속도 비교 입력 유무 확인
    if post_speeds is not None:
        # 기준 속도와 휘슬 뒤 속도 쌍 분리
        if isinstance(post_speeds, Mapping):
            baseline_raw = post_speeds.get("baseline")
            after_raw = post_speeds.get("after")
        elif (
            isinstance(post_speeds, Sequence)
            and not isinstance(post_speeds, (str, bytes))
            and len(post_speeds) == 2
        ):
            baseline_raw, after_raw = post_speeds[0], post_speeds[1]
        else:
            # 해석할 수 없는 속도 입력의 경기 계속 미확인 반환
            return unknown("PLAY_CONTINUED_AFTER_WHISTLE")
        # 기준 속도와 휘슬 뒤 속도의 중앙값 계산
        baseline = speedMedian(baseline_raw)
        after = speedMedian(after_raw)
        # 휘슬 뒤 속도가 기준의 절반 미만으로 떨어졌는지 확인
        if (
            baseline is None
            or after is None
            or baseline <= 0
            or after >= baseline * STOP_SPEED_RATIO
        ):
            # 휘슬 뒤 경기 속행 가능성의 미확인 반환
            return unknown("PLAY_CONTINUED_AFTER_WHISTLE")
    # 휘슬과 중단 정황이 확인된 결과 반환
    return {"state": "CONFIRMED", "value": True, "cueMs": matched_ms, "reasons": []}

# 행동 시작 직전 휘슬·정지 설정·보정 속도로 인플레이 상태 추정
def playState(
    action_start_ms: object,
    audio_cues: Sequence[object] | None,
    compensated_speeds: object = None,
    static_setup: bool = False,
) -> dict[str, object]:
    # 행동 시작 시각의 유한 수치 여부 확인
    if not finiteNumber(action_start_ms):
        # 유효하지 않은 행동 시각의 미확인 반환
        return unknown("ACTION_TIME_INVALID")
    # 정지 세트피스 준비 장면 여부 확인
    if static_setup:
        # 세트피스 정지 준비 상태의 미확인 반환
        return unknown("STATIC_SET_PIECE_SETUP")
    # 직전 휘슬 탐색 구간의 시작과 종료 밀리초 계산
    window_end = float(action_start_ms)
    window_start = window_end - PLAY_WHISTLE_LOOKBACK_MS
    # 행동 시작 직전 구간의 휘슬 단서 존재 여부 확인
    for cue in audio_cues or ():
        kind, start = cueStart(cue)
        if kind == "WHISTLE" and start is not None and window_start <= start <= window_end:
            # 행동 시작 직전 휘슬 관측의 미확인 반환
            return unknown("RECENT_WHISTLE_NEAR_START")
    # 카메라 보정 속도의 중앙값 계산
    median_speed = speedMedian(compensated_speeds)
    # 최소 인플레이 움직임 속도 충족 여부 확인
    if median_speed is None or median_speed < PLAY_MIN_SPEED:
        # 움직임 미확인 상태 반환
        return unknown("BALL_PLAY_MOTION_UNCONFIRMED")
    # 인플레이 진행 정황이 확인된 결과 반환
    return {"state": "CONFIRMED", "value": True, "reasons": []}
