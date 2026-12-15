"""경기 상황 문맥 추정 단위 시험"""
import numpy as np
from replay_video.domain.situation import playState, playerRole, teamRelation, whistleStop


# 단색 상체 패치 배열 생성
def patch(rgb, *, height=8, width=8, dtype=np.uint8):
    # 지정 색상과 크기의 삼채널 배열 반환
    return np.full((height, width, 3), rgb, dtype=dtype)

# 적색과 청색 상체 패치의 상대 팀 확정 확인
def test_team_opponents():
    # 적색과 청색 유니폼 패치 생성
    red = patch((210, 30, 30))
    blue = patch((30, 60, 210))
    # 두 색상의 상대 팀 확정 반환 확인
    assert teamRelation(red, blue) == {"state": "CONFIRMED", "value": "OPPONENTS", "reasons": []}
    # 실수형 입력의 순서 대칭성 확인
    assert teamRelation(blue.astype(np.float32), red.astype(np.float32)) == {
        "state": "CONFIRMED",
        "value": "OPPONENTS",
        "reasons": [],
    }

# 같은 계열 청색 패치의 같은 팀 확정 확인
def test_team_teammates():
    # 밝기 차이가 작은 두 청색 유니폼 패치 생성
    first = patch((30, 60, 200))
    second = patch((24, 50, 170))
    # 같은 팀 확정 결과 반환 확인
    assert teamRelation(first, second) == {
        "state": "CONFIRMED",
        "value": "TEAMMATES",
        "reasons": [],
    }

# 녹색 잔디 배경 제외와 유효 픽셀 부족 판별 확인
def test_team_grass_mask():
    # 절반이 녹색 잔디이고 절반이 적색 유니폼인 패치 생성
    mixed = patch((30, 145, 30), height=8, width=8)
    mixed[:4, :, :] = (210, 30, 30)
    # 순수 청색 유니폼 패치 생성
    blue = patch((30, 60, 210), height=8, width=8)
    # 잔디 제외 뒤 남은 삼십이 픽셀로 상대 팀 확정 확인
    assert teamRelation(mixed, blue) == {"state": "CONFIRMED", "value": "OPPONENTS", "reasons": []}
    # 유효 유니폼 픽셀이 열다섯 개뿐인 잔디 패치 생성
    sparse = patch((30, 145, 30), height=8, width=8)
    sparse[0, :8, :] = (210, 30, 30)
    sparse[1, :7, :] = (210, 30, 30)
    # 최소 픽셀 미만 패치의 미확인 사유 확인
    assert teamRelation(sparse, blue) == {
        "state": "UNKNOWN",
        "value": None,
        "reasons": ["JERSEY_PIXELS_INSUFFICIENT"],
    }

# 누락 또는 최소 크기 미만 패치의 미확인 확인
def test_team_small_patch():
    # 정상 크기 청색 패치와 사 미만 패치 생성
    blue = patch((30, 60, 210), height=8, width=8)
    tiny = patch((210, 30, 30), height=3, width=3)
    # 빈 패치의 크기 부족 미확인 확인
    assert teamRelation(None, blue) == {
        "state": "UNKNOWN",
        "value": None,
        "reasons": ["PATCH_TOO_SMALL"],
    }
    # 작은 패치의 크기 부족 미확인 확인
    assert teamRelation(blue, tiny) == {
        "state": "UNKNOWN",
        "value": None,
        "reasons": ["PATCH_TOO_SMALL"],
    }

# 경계 사이 모호한 유니폼 색상의 추측 금지 확인
def test_team_ambiguous_color():
    # 명도 거리 삼십구로 중간 구간에 놓인 두 무채색 패치 생성
    light = patch((235, 235, 235))
    mid = patch((170, 170, 170))
    # 중간 거리 색상의 모호성 미확인 반환 확인
    assert teamRelation(light, mid) == {
        "state": "UNKNOWN",
        "value": None,
        "reasons": ["JERSEY_COLOR_AMBIGUOUS"],
    }

# 선수와 골키퍼 및 심판 역할 다수결 판별 확인
def test_role_majority():
    # 빈 표본 무시 뒤 선수 팔십 퍼센트 다수결 확정 확인
    assert playerRole(["player", "PLAYER", None, "player", "", "player", "referee"]) == {
        "state": "CONFIRMED",
        "value": "player",
        "isPlayer": True,
        "reasons": [],
    }
    # 골키퍼 다수결의 선수 역할 확정 확인
    assert playerRole(["goalkeeper", "goalkeeper", "goalkeeper"]) == {
        "state": "CONFIRMED",
        "value": "goalkeeper",
        "isPlayer": True,
        "reasons": [],
    }
    # 심판 다수결의 선수 반증 확인
    assert playerRole(["referee", "referee", "referee", None]) == {
        "state": "REFUTED",
        "value": "referee",
        "isPlayer": False,
        "reasons": [],
    }

# 표본 부족과 동률 분산 역할의 미확인 보존 확인
def test_role_uncertain():
    # 유효 표본 두 개의 표본 부족 미확인 확인
    assert playerRole(["player", "player", None, "   "]) == {
        "state": "UNKNOWN",
        "value": None,
        "isPlayer": None,
        "reasons": ["ROLE_SAMPLES_INSUFFICIENT"],
    }
    # 절반 분할 표본의 투표 모호 미확인 확인
    assert playerRole(["player", "player", "referee", "referee"]) == {
        "state": "UNKNOWN",
        "value": None,
        "isPlayer": None,
        "reasons": ["ROLE_VOTE_AMBIGUOUS"],
    }
    # 칠십오 퍼센트 미달 표본의 투표 모호 미확인 확인
    assert playerRole(["player", "player", "player", "referee"]) == {
        "state": "UNKNOWN",
        "value": None,
        "isPlayer": None,
        "reasons": ["ROLE_VOTE_AMBIGUOUS"],
    }

# 행동 종료 후 시간 창 안 휘슬 단서의 중단 확정 확인
def test_whistle_window():
    # 시간 창 안팎의 복수 음향 단서 준비
    cues = [
        {"kind": "CROWD", "startMs": 10200},
        {"kind": "whistle", "startMs": 12400},
        {"kind": "WHISTLE", "startMs": 11500},
    ]
    # 가장 이른 시간 창 내 휘슬 시각 선택 확인
    assert whistleStop(10000, cues) == {
        "state": "CONFIRMED",
        "value": True,
        "cueMs": 11500,
        "reasons": [],
    }
    # 삼천오백 밀리초 경계와 스네이크 표기 키 일치 확인
    assert whistleStop(10000, [{"kind": "WHISTLE", "start_ms": 13500}]) == {
        "state": "CONFIRMED",
        "value": True,
        "cueMs": 13500,
        "reasons": [],
    }

# 창 밖 휘슬과 단서 부재의 반증 금지 및 미확인 보존 확인
def test_whistle_missing():
    # 행동 종료 이전과 창 초과 휘슬 단서 준비
    outside = [
        {"kind": "WHISTLE", "startMs": 9999},
        {"kind": "WHISTLE", "startMs": 13501},
    ]
    # 시간 창 밖 단서의 미관측 미확인 확인
    assert whistleStop(10000, outside) == {
        "state": "UNKNOWN",
        "value": None,
        "reasons": ["WHISTLE_NOT_OBSERVED"],
    }
    # 휘슬 부재를 반증이 아닌 미확인으로 유지 확인
    assert whistleStop(10000, []) == {
        "state": "UNKNOWN",
        "value": None,
        "reasons": ["WHISTLE_NOT_OBSERVED"],
    }
    # 빈 입력의 미관측 미확인 확인
    assert whistleStop(10000, None) == {
        "state": "UNKNOWN",
        "value": None,
        "reasons": ["WHISTLE_NOT_OBSERVED"],
    }

# 휘슬 뒤 선수 속도 감소와 속행 유지의 분기 확인
def test_whistle_speeds():
    # 시간 창 내 휘슬 단서 준비
    cues = [{"kind": "WHISTLE", "startMs": 11000}]
    # 휘슬 뒤 중앙 속도가 기준의 절반 미만으로 감소한 확정 확인
    assert whistleStop(10000, cues, post_speeds=(100.0, [20.0, 25.0, 30.0])) == {
        "state": "CONFIRMED",
        "value": True,
        "cueMs": 11000,
        "reasons": [],
    }
    # 기준 속도 시퀀스와 감소 속도 시퀀스의 확정 확인
    assert whistleStop(10000, cues, post_speeds=([90.0, 100.0, 110.0], [15.0, 20.0])) == {
        "state": "CONFIRMED",
        "value": True,
        "cueMs": 11000,
        "reasons": [],
    }
    # 휘슬 뒤에도 고속 이동이 유지된 경우의 미확인 확인
    assert whistleStop(10000, cues, post_speeds=(100.0, [90.0, 95.0, 100.0])) == {
        "state": "UNKNOWN",
        "value": None,
        "reasons": ["PLAY_CONTINUED_AFTER_WHISTLE"],
    }
    # 정확히 기준의 절반 속도인 경계의 미확인 확인
    assert whistleStop(10000, cues, post_speeds=(100.0, [50.0, 50.0])) == {
        "state": "UNKNOWN",
        "value": None,
        "reasons": ["PLAY_CONTINUED_AFTER_WHISTLE"],
    }

# 인플레이 상태 추정의 확정과 휘슬·정지 설정·저속·결측 분기 확인
def test_play_state_confirmed():
    # 탐색 구간 밖의 휘슬과 충분한 카메라 보정 속도에서 인플레이 확정 확인
    outside = [
        {"kind": "WHISTLE", "startMs": 6999},
        {"kind": "WHISTLE", "startMs": 10001},
        {"kind": "CROWD", "startMs": 9500},
    ]
    assert playState(10000, outside, compensated_speeds=[10.0, 15.0, 40.0]) == {
        "state": "CONFIRMED",
        "value": True,
        "reasons": [],
    }
    # 경계 속도 15와 빈 음향 목록의 인플레이 확정 확인
    assert playState(5000, [], compensated_speeds=15.0) == {
        "state": "CONFIRMED",
        "value": True,
        "reasons": [],
    }

# 행동 시작 직전 휘슬과 정지 설정 및 잘못된 시각의 미확인 확인
def test_play_state_blocks():
    # 행동 시작 삼초 전 경계 휘슬의 미확인 확인
    assert playState(
        10000,
        [{"kind": "WHISTLE", "startMs": 7000}],
        compensated_speeds=[30.0, 40.0],
    ) == {
        "state": "UNKNOWN",
        "value": None,
        "reasons": ["RECENT_WHISTLE_NEAR_START"],
    }
    # 행동 시작 시각 일치 휘슬과 스네이크 표기의 미확인 확인
    assert playState(
        10000,
        [{"kind": "whistle", "start_ms": 10000}],
        compensated_speeds=[30.0, 40.0],
    ) == {
        "state": "UNKNOWN",
        "value": None,
        "reasons": ["RECENT_WHISTLE_NEAR_START"],
    }
    # 정지 세트피스 준비 장면의 미확인 확인
    assert playState(
        10000,
        [],
        compensated_speeds=[60.0, 70.0],
        static_setup=True,
    ) == {
        "state": "UNKNOWN",
        "value": None,
        "reasons": ["STATIC_SET_PIECE_SETUP"],
    }
    # 비유한 또는 잘못된 행동 시작 시각의 미확인 확인
    for bad in (None, True, float("nan"), float("inf"), "10000"):
        assert playState(bad, [], compensated_speeds=[40.0]) == {
            "state": "UNKNOWN",
            "value": None,
            "reasons": ["ACTION_TIME_INVALID"],
        }

# 저속 움직임과 속도 결측의 인플레이 미확인 확인
def test_play_state_motion_unconfirmed():
    # 최소 인플레이 속도 미달 중앙값의 미확인 확인
    assert playState(10000, [], compensated_speeds=[5.0, 14.9, 10.0]) == {
        "state": "UNKNOWN",
        "value": None,
        "reasons": ["BALL_PLAY_MOTION_UNCONFIRMED"],
    }
    # 속도 누락과 빈 목록 및 비유한 표본의 미확인 확인
    for missing in (None, [], [float("nan"), None]):
        assert playState(10000, [], compensated_speeds=missing) == {
            "state": "UNKNOWN",
            "value": None,
            "reasons": ["BALL_PLAY_MOTION_UNCONFIRMED"],
        }
