from functools import lru_cache
import json
import cv2
import numpy as np
import pytest
from replay_video.application.pipeline import pipeline
from replay_video.application.ports import PipelinePorts
from replay_video.domain.models import Shot, VideoMetadata
from replay_video.infrastructure import scoreboard
from replay_video.infrastructure.inspection import visualScan
from replay_video.infrastructure.ports import ScanSession, fastCues, media, operating
from replay_video.infrastructure.probe import videoMeta
from replay_video.infrastructure.scoreboard import (
    ScoreboardReader,
    cellChanges,
    digitPairs,
    unitVector,
)

# 시험 표본의 시간 간격 정의
STEP_MS = 1001 / 15

# 시험용 경기 화면의 움직이는 배경 반환
@lru_cache(maxsize=1)
def scenery():
    random = np.random.default_rng(7)
    # 잔디처럼 완만한 밝기 변화의 큰 배경 생성
    coarse = random.integers(40, 110, (36, 62, 3), dtype=np.uint8)
    image = cv2.resize(coarse, (1240, 720), interpolation=cv2.INTER_CUBIC)
    # 선수와 광고판을 대신하는 무작위 사각형 배치
    for _ in range(90):
        x, y = int(random.integers(0, 1190)), int(random.integers(0, 660))
        w, h = int(random.integers(8, 40)), int(random.integers(10, 50))
        color = tuple(int(value) for value in random.integers(20, 165, 3))
        cv2.rectangle(image, (x, y), (x + w, y + h), color, -1)
    return image

# 지정 점수와 시계의 시험용 점수판 그림 반환
@lru_cache(maxsize=None)
def board(left, right, clock=0):
    white = (245, 245, 245)
    font = cv2.FONT_HERSHEY_DUPLEX
    image = np.full((50, 236, 3), (70, 30, 12), dtype=np.uint8)
    # 바깥 테두리와 시계 띠 경계 배치
    cv2.rectangle(image, (2, 2), (232, 47), white, 2)
    cv2.line(image, (2, 31), (232, 31), white, 2)
    # 두 팀 약칭과 점수 숫자와 시계 배치
    cv2.putText(image, "ABC", (12, 25), font, 0.75, white, 2, cv2.LINE_AA)
    cv2.putText(image, left, (81, 25), font, 0.75, white, 2, cv2.LINE_AA)
    cv2.putText(image, right, (134, 25), font, 0.75, white, 2, cv2.LINE_AA)
    cv2.putText(image, "DEF", (164, 25), font, 0.75, white, 2, cv2.LINE_AA)
    cv2.putText(image, f"{clock:02d}", (105, 45), font, 0.4, white, 1, cv2.LINE_AA)
    return image

# 화면 가운데에 두 숫자를 놓은 시험용 결과 표시 배치
def plate(image, digits, y=437, middle=480):
    cv2.rectangle(image, (middle - 90, y - 32), (middle + 90, y + 14), (40, 20, 10), -1)
    for digit, x in zip(digits, (middle - 45, middle + 27)):
        cv2.putText(
            image, digit, (x, y), cv2.FONT_HERSHEY_DUPLEX, 1.0, (245, 245, 245), 3, cv2.LINE_AA
        )

# 점수판과 결과 표시 유무를 정한 시험 화면 반환
def scene(index, score=None, result=None, drift=0, noise=False):
    # 표본마다 배경 위치를 바꾸어 고정 테두리가 생기지 않게 조정
    x, y = index * 37 % 280, index * 23 % 180
    image = scenery()[y : y + 540, x : x + 960].copy()
    if score is not None:
        image[20:70, 28:264] = board(*score, index // 15 % 60)
    # 관중석처럼 테두리가 빽빽한 무늬로 점수판 자리 채움
    if noise:
        image[20:70, 28:264] = np.random.default_rng(index).integers(
            0, 256, (50, 236, 3), dtype=np.uint8
        )
    # 결과 표시를 표본마다 정한 양만큼 옆으로 이동
    if result is not None:
        plate(image, result, middle=465 + int(index % 90 * drift) if drift else 480)
    return image

# 구간별 표시 조건을 이어 붙인 시험 영상의 판독기 반환
def footage(*parts):
    reader = ScoreboardReader()
    index = 0
    for samples, options in parts:
        for _ in range(samples):
            reader.frame(scene(index, **options), round(index * STEP_MS))
            index += 1
    return reader

# 표본 번호의 시험 시각 반환
def moment(index):
    return round(index * STEP_MS)

# 점수판이 보이는 구간 조건 반환
def shown(left="0", right="0", **options):
    return {"score": (left, right), **options}

# 표시 구간의 첫 표본과 마지막 표본 시각 확인
def test_shown_spans():
    # 도입부 뒤 두 번 나타났다가 사라지는 점수판 생성
    reader = footage((60, {}), (150, shown()), (45, {}), (120, shown()), (45, {}))
    observed = reader.observation(1)
    # 나타난 두 구간만 시각순으로 남는지 확인
    assert observed["method"] == "broadcast-scoreboard-v1"
    assert observed["status"] == "OBSERVED"
    assert observed["spans"] == [
        {"startMs": moment(60), "endMs": moment(209)},
        {"startMs": moment(255), "endMs": moment(374)},
    ]
    # 변화와 결과 표시가 없으면 빈 목록과 빈 값인지 확인
    assert observed["changes"] == []
    assert observed["result"] is None
    assert "reason" not in observed

# 진단값의 표본 수와 템플릿 범위 확인
def test_diagnostics():
    observed = footage((60, {}), (150, shown()), (45, {})).observation(1)
    diagnostics = observed["diagnostics"]
    assert set(diagnostics) == {
        "samples", "seedSamples", "presentSamples", "hardPixels", "box"
    }
    assert diagnostics["samples"] == 255
    assert diagnostics["seedSamples"] == diagnostics["presentSamples"] == 150
    assert diagnostics["hardPixels"] >= 400
    top, left, bottom, right = diagnostics["box"]
    assert 0 <= top < bottom <= 49 and 0 <= left < right <= 235

# 관측과 미관측 결과가 그대로 JSON으로 저장되는지 확인
@pytest.mark.parametrize("goals", [0, 1])
def test_serialization(goals):
    reader = footage(
        (45, {}), (90, shown()), (45, {}), (90, shown("1")), (30, {}),
        (60, {"result": ("1", "0")}), (30, {}),
    )
    observed = reader.observation(goals)
    assert json.loads(json.dumps(observed, allow_nan=False)) == observed

# 짧은 가림은 한 구간으로 잇고 매우 짧은 표시는 버리는지 확인
def test_span_joining():
    reader = footage(
        (45, {}), (120, shown()), (6, {}), (90, shown()), (60, {}), (5, shown()), (30, {}),
        (23, shown()), (45, {}),
    )
    # 여섯 표본 가림은 이어지고 다섯 표본 표시는 빠지며 약 1.5초 표시는 유지
    assert reader.observation(1)["spans"] == [
        {"startMs": moment(45), "endMs": moment(260)},
        {"startMs": moment(356), "endMs": moment(378)},
    ]

# 화면비가 맞지 않는 영상의 미관측 확인
def test_frame_ratio():
    reader = ScoreboardReader()
    for index in range(30):
        reader.frame(np.zeros((540, 720, 3), dtype=np.uint8), moment(index))
    observed = reader.observation(1)
    assert observed["status"] == "NOT_OBSERVED"
    assert observed["reason"] == "UNSUPPORTED_FRAME"
    assert not {"spans", "changes", "result"} & set(observed)

# 점수판이 없는 영상의 템플릿 미형성 확인
def test_board_absence():
    observed = footage((200, {})).observation(1)
    assert observed["reason"] == "CALIBRATION_FAILED"
    # 표본이 하나도 없는 스캔도 같은 사유로 마감
    assert ScoreboardReader().observation(0)["reason"] == "CALIBRATION_FAILED"

# 점수판이 드물게 보이는 영상의 템플릿 미형성 확인
def test_rare_board():
    reader = footage((120, {}), (45, shown()), (60, {}))
    assert reader.observation(1)["reason"] == "CALIBRATION_FAILED"

# 점수판 조각이 번갈아 나오는 영상의 템플릿 미형성 확인
def test_shifting_board():
    reader = ScoreboardReader()
    for index in range(300):
        image = scene(index, ("0", "0"))
        # 세 조각 가운데 하나를 배경으로 되돌려 전체 테두리가 한 표본에 모이지 않게 조정
        left = 28 + index % 3 * 79
        image[20:70, left : left + 79] = scene(index)[20:70, left : left + 79]
        reader.frame(image, moment(index))
    observed = reader.observation(1)
    assert observed["reason"] == "CALIBRATION_FAILED"
    assert observed["diagnostics"]["seedSamples"] == 0

# 작은 고정 표식만 있는 영상의 템플릿 미형성 확인
def test_small_mark():
    reader = ScoreboardReader()
    for index in range(300):
        image = scene(index)
        cv2.rectangle(image, (60, 30), (84, 54), (245, 245, 245), 1)
        reader.frame(image, moment(index))
    observed = reader.observation(1)
    assert observed["reason"] == "CALIBRATION_FAILED"
    # 고정 표식은 찾았지만 점수판 크기에 못 미치는지 확인
    assert 0 < observed["diagnostics"]["hardPixels"] < 400

# 테두리가 빽빽한 화면을 점수판 표시로 세지 않는지 확인
def test_dense_texture():
    reader = footage((60, {}), (1000, shown()), (45, {}), (9, {"noise": True}), (45, {}))
    observed = reader.observation(1)
    assert observed["spans"] == [{"startMs": moment(60), "endMs": moment(1059)}]
    assert observed["diagnostics"]["presentSamples"] == 1000

# 긴 관중 무늬 구간이 섞여도 씨앗 정제로 점수 칸 판독을 유지하는지 확인
def test_prolonged_crowd_texture_does_not_poison_flat():
    reader = footage(
        (60, {}), (200, shown("0", "0")), (80, {"noise": True}), (200, shown("1", "0")), (45, {})
    )
    observed = reader.observation(1)
    assert observed["status"] == "OBSERVED"
    assert observed["diagnostics"]["presentSamples"] == 400
    assert observed["changes"] == [{"atMs": moment(340), "cell": "LEFT", "restores": False}]

# 후반 추가시간 배지가 하단 시계 띠에 나타나도 점수 상승과 되돌림을 유지하는지 확인
def test_added_time_badge_in_clock_strip_keeps_presence_and_reverts():
    reader = ScoreboardReader()
    index = 0
    for samples, left, right, added in (
        (30, None, None, False),
        (120, "0", "0", False),
        (120, "1", "1", False),
        (60, "2", "1", True),
        (60, "1", "1", True),
        (30, None, None, False),
    ):
        for _ in range(samples):
            frame = scene(index, score=(left, right) if left is not None else None)
            if added:
                cv2.rectangle(frame, (183, 54), (228, 66), (245, 245, 245), -1)
                cv2.putText(
                    frame, "+5", (187, 64), cv2.FONT_HERSHEY_DUPLEX, 0.38, (20, 20, 20), 1, cv2.LINE_AA
                )
            reader.frame(frame, moment(index))
            index += 1
    observed = reader.observation(1)
    assert observed["status"] == "OBSERVED"
    assert [(item["atMs"], item["cell"], item["restores"]) for item in observed["changes"]] == [
        (moment(150), "LEFT", False),
        (moment(150), "RIGHT", False),
        (moment(270), "LEFT", False),
        (moment(330), "LEFT", True),
    ]

# 뒤늦은 0에서 1 변화가 고정 테두리 템플릿에 막히지 않는지 확인
def test_late_goal_zero_to_one_not_rejected_by_hard_template():
    reader = footage((30, {}), (240, shown("0", "0")), (25, shown("1", "0")), (30, {}))
    observed = reader.observation(1)
    assert observed["status"] == "OBSERVED"
    assert observed["diagnostics"]["presentSamples"] == 265
    assert observed["changes"] == [{"atMs": moment(270), "cell": "LEFT", "restores": False}]

# 깜빡이는 표시만 있는 영상의 구간 없음 확인
def test_flash_only():
    parts = [part for _ in range(20) for part in ((5, shown()), (10, {}))]
    assert footage(*parts).observation(1)["reason"] == "NO_SPAN"

# 득점 표시가 없는 영상의 배치 미확인 확인
def test_goal_absence():
    observed = footage((60, {}), (150, shown()), (45, {})).observation(0)
    assert observed["status"] == "NOT_OBSERVED"
    assert observed["reason"] == "LAYOUT_UNVERIFIED"
    assert observed["diagnostics"]["presentSamples"] == 150

# 득점 표시가 없어도 검증된 점수 변화나 결과 표시가 있으면 관측 인정 확인
def test_goal_zero_self_verified():
    changed = footage((45, {}), (120, shown()), (45, {}), (120, shown("1")), (45, {})).observation(0)
    assert changed["status"] == "OBSERVED"
    assert changed["changes"] == [{"atMs": moment(210), "cell": "LEFT", "restores": False}]
    ended = footage((45, {}), (120, shown()), (30, {}), (60, {"result": ("0", "0")}), (30, {})).observation(0)
    assert ended["status"] == "OBSERVED"
    assert ended["result"] is not None
    unstable = footage((45, {}), *restless(150, "LEFT"), (45, {})).observation(0)
    assert unstable["status"] == "NOT_OBSERVED"
    assert unstable["reason"] == "CELL_UNSTABLE"

# 구간과 변화와 표본 상한 초과의 미관측 확인
@pytest.mark.parametrize(
    ("name", "limit", "value"),
    [("MAX_SPANS", 512, 1), ("MAX_CHANGES", 64, 0), ("MAX_SAMPLES", 108_000, 320)],
)
def test_output_limits(monkeypatch, name, limit, value):
    # 전송 계약과 같은 운영 상한값 확인
    assert getattr(scoreboard, name) == limit
    monkeypatch.setattr(scoreboard, name, value)
    reader = footage((30, {}), (150, shown()), (45, {}), (150, shown("1")), (30, {}))
    observed = reader.observation(1)
    assert observed["status"] == "NOT_OBSERVED"
    assert observed["reason"] == "LIMIT_EXCEEDED"

# 점수가 바뀐 칸과 새 점수가 처음 보인 시각 확인
@pytest.mark.parametrize(("score", "cell"), [(("1", "0"), "LEFT"), (("0", "1"), "RIGHT")])
def test_score_change(score, cell):
    reader = footage((45, {}), (120, shown()), (45, {}), (120, shown(*score)), (45, {}))
    assert reader.observation(1)["changes"] == [
        {"atMs": moment(210), "cell": cell, "restores": False}
    ]

# 복귀 첫 화면의 옛 점수로 가짜 변화가 생기지 않는지 확인
def test_stale_return():
    reader = footage(
        (45, {}), (120, shown()), (45, {}), (1, shown()), (120, shown("1")), (45, {})
    )
    observed = reader.observation(1)
    # 구간 시작은 옛 점수 화면이고 변화 시각은 그다음 표본인지 확인
    assert observed["spans"][1]["startMs"] == moment(210)
    assert observed["changes"] == [{"atMs": moment(211), "cell": "LEFT", "restores": False}]

# 한 화면만 흔들린 점수 칸의 변화 제외 확인
def test_single_flicker():
    reader = footage(
        (45, {}), (60, shown()), (1, shown("8", "8")), (60, shown()), (45, {}), (60, shown())
    )
    assert reader.observation(1)["changes"] == []

# 표본마다 숫자가 달라지는 점수 칸 구간 반환
def restless(samples, cell="LEFT"):
    digits = [str(1 + index % 9) for index in range(samples)]
    return [(1, shown(digit) if cell == "LEFT" else shown("0", digit)) for digit in digits]

# 한 번도 확정되지 않은 점수 칸의 미관측 확인
@pytest.mark.parametrize("cell", ["LEFT", "RIGHT"])
def test_restless_cell(cell):
    observed = footage((45, {}), *restless(150, cell), (45, {})).observation(1)
    assert observed["status"] == "NOT_OBSERVED"
    assert observed["reason"] == "CELL_UNSTABLE"
    assert observed["diagnostics"]["presentSamples"] == 150

# 확정된 뒤 오래 읽히지 않는 점수 칸의 미관측 확인
@pytest.mark.parametrize(
    ("samples", "status"), [(23, "OBSERVED"), (24, "NOT_OBSERVED"), (60, "NOT_OBSERVED")]
)
def test_restless_stretch(samples, status):
    reader = footage(
        (45, {}), (90, shown()), *restless(samples), (90, shown()), (45, {})
    )
    observed = reader.observation(1)
    assert observed["status"] == status
    # 짧은 흔들림은 변화 없는 관측으로 남는지 확인
    assert observed.get("changes", []) == []
    assert observed.get("reason", "CELL_UNSTABLE") == "CELL_UNSTABLE"

# 같은 숫자의 흐린 표본에서 가짜 변화가 생기지 않는지 확인
def test_blurred_digit():
    random = np.random.default_rng(5)
    sharp = cv2.cvtColor(board("3", "0"), cv2.COLOR_BGR2GRAY)[4:28, 79:98].astype(np.float32)
    scale = float(np.linalg.norm(sharp - sharp.mean()))

    # 크기를 맞춘 시험용 얼룩 그림 반환
    def stain(share):
        noise = random.normal(size=sharp.shape)
        noise -= noise.mean()
        return noise * share * scale / np.linalg.norm(noise)

    # 표본마다 다른 얼룩은 기준과 어긋나지만 가운데 그림은 기준과 같은 조건 구성
    common = stain(0.27)
    blurred = [sharp + common + stain(0.24) for _ in range(20)]
    cells = np.stack([sharp] * 10 + blurred)
    reference = unitVector(sharp)
    assert all(float(unitVector(cell) @ reference) < 0.95 for cell in blurred)
    assert float(unitVector(np.median(blurred[:8], axis=0)) @ reference) > 0.95
    states, changes = cellChanges(list(range(30)), cells, "LEFT")
    assert len(states) == 1
    assert changes == []

# 되돌린 점수와 그 뒤 다시 오른 점수의 구분 확인
def test_restored_score():
    reader = footage(
        (45, {}), (90, shown()), (90, shown("1")), (90, shown()), (90, shown("1")), (45, {})
    )
    changes = reader.observation(1)["changes"]
    assert [item["atMs"] for item in changes] == [moment(135), moment(225), moment(315)]
    # 첫 변화와 되돌림 바로 다음 변화는 되돌림으로 세지 않는지 확인
    assert [item["restores"] for item in changes] == [False, True, False]

# 같은 시각에 바뀐 두 칸의 왼쪽 우선 정렬 확인
def test_paired_change():
    reader = footage((45, {}), (90, shown()), (45, {}), (90, shown("1", "1")), (45, {}))
    changes = reader.observation(1)["changes"]
    assert [(item["atMs"], item["cell"]) for item in changes] == [
        (moment(180), "LEFT"), (moment(180), "RIGHT")
    ]

# 마지막 점수와 같거나 다른 종료 결과 표시의 구분 확인
@pytest.mark.parametrize(("digits", "same"), [(("1", "0"), True), (("0", "0"), False)])
def test_final_result(digits, same):
    reader = footage(
        (45, {}), (90, shown()), (45, {}), (90, shown("1")), (30, {}),
        (60, {"result": digits}), (30, {}),
    )
    result = reader.observation(1)["result"]
    # 초당 한 장씩 고른 네 화면의 처음과 끝 시각인지 확인
    assert result == {"startMs": moment(300), "endMs": moment(345), "sameAsLast": same}

# 첫 표시 구간보다 앞선 숫자 쌍의 제외 확인
def test_intro_result():
    reader = footage((60, {"result": ("0", "0")}), (30, {}), (150, shown()), (45, {}))
    assert reader.observation(1)["result"] is None

# 두 번 나뉘어 나온 결과 표시의 보류 확인
def test_split_result():
    reader = footage(
        (45, {}), (120, shown()), (30, {}), (60, {"result": ("0", "0")}), (30, {}),
        (60, {"result": ("0", "0")}), (30, {}),
    )
    assert reader.observation(1)["result"] is None

# 중간 화면이 빠진 짧은 결과 표시의 제외 확인
def test_broken_result():
    reader = footage(
        (45, {}), (120, shown()), (30, {}), (30, {"result": ("0", "0")}), (15, {}),
        (30, {"result": ("0", "0")}), (30, {}),
    )
    assert reader.observation(1)["result"] is None

# 짧거나 움직이거나 점수 견본과 다른 가운데 숫자 쌍의 제외 확인
@pytest.mark.parametrize(
    ("samples", "options"),
    [
        (30, {"result": ("0", "0")}),
        (60, {"result": ("0", "0"), "drift": 0.3}),
        (60, {"result": ("7", "4")}),
    ],
)
def test_unfit_result(samples, options):
    reader = footage((45, {}), (120, shown()), (30, {}), (samples, options), (30, {}))
    # 가운데 숫자 쌍 자체는 찾았지만 결과로 쓰지 않았는지 확인
    assert any(pairs for _, pairs in reader.frames)
    assert reader.observation(1)["result"] is None

# 초당 한 장 간격의 결과 탐색 화면 선택 확인
def test_second_frames():
    reader = footage((60, {}))
    # 직전 선택에서 1000ms 이상 지난 첫 표본만 고르는지 확인
    assert [item[0] for item in reader.frames] == [moment(index) for index in (0, 15, 30, 45)]

# 화면 가운데에 가까운 숫자 쌍 여덟 개만 보관하는지 확인
def test_pair_limit():
    image = np.full((540, 960, 3), (40, 20, 10), dtype=np.uint8)
    # 세로 위치마다 중점이 조금씩 다른 숫자 쌍 열 개 배치
    for row in range(10):
        plate(image, ("1", "0"), y=46 + row * 50, middle=480 + row * 2)
    pairs = digitPairs(image)
    assert len(pairs) == 8
    # 중점이 가운데에 가까운 쌍부터 남았는지 확인
    middles = [abs((box[0] + box[2] / 2 + box[4] + box[6] / 2) / 2 - 480) for box, _ in pairs]
    assert middles == sorted(middles)
    assert max(middles) < 18

# 작은 원본 해상도의 같은 구간과 변화 확인
def test_small_frames():
    reader = ScoreboardReader()
    index = 0
    for samples, options in ((45, {}), (90, shown()), (45, {}), (90, shown("1")), (45, {})):
        for _ in range(samples):
            image = cv2.resize(scene(index, **options), (720, 405), interpolation=cv2.INTER_AREA)
            reader.frame(image, moment(index))
            index += 1
    observed = reader.observation(1)
    assert [item["startMs"] for item in observed["spans"]] == [moment(45), moment(180)]
    assert observed["changes"] == [{"atMs": moment(180), "cell": "LEFT", "restores": False}]

# 점수판 표시 뒤 득점 표시가 이어지는 시험 영상 기록
def recording(path):
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), 15.0, (960, 540))
    assert writer.isOpened()
    try:
        for index in range(150):
            image = scene(index, ("0", "0") if 20 <= index < 100 else None)
            # 점수판이 사라진 자리에 색 띠와 GOAL 글자 배치
            if 104 <= index < 124:
                cv2.rectangle(image, (29, 22), (260, 50), (125, 53, 9), -1)
                cv2.rectangle(image, (190, 22), (260, 50), (20, 12, 175), -1)
                cv2.rectangle(image, (29, 51), (260, 68), (83, 20, 18), -1)
                cv2.putText(
                    image, "GOAL", (88, 46), cv2.FONT_HERSHEY_DUPLEX, 0.9, (250, 250, 250), 2,
                    cv2.LINE_AA,
                )
            writer.write(image)
    finally:
        writer.release()
    return path

# 영상 한 번의 스캔에서 득점 표시와 점수판 관측이 함께 나오는지 확인
def test_scan_output(tmp_path):
    source = recording(tmp_path / "board.mp4")
    session = ScanSession(start_audio=False)
    # 스캔 전에는 점수판 관측이 없는지 확인
    assert session.scoreboard() is None
    scanned = session.scan(source, videoMeta(source))
    assert len(scanned.summary["broadcast_cues"]) == 1
    assert scanned.scoreboard["status"] == "OBSERVED"
    # 득점 표시 직전에 끝난 표시 구간이 하나인지 확인
    span, = scanned.scoreboard["spans"]
    assert 1_200 <= span["startMs"] <= 1_500 and 6_400 <= span["endMs"] <= 6_800
    assert scanned.scoreboard["changes"] == []
    assert session.scoreboard() == scanned.scoreboard

# 진단용 단독 점검 요약에 점수판 관측이 섞이지 않는지 확인
def test_summary_isolation(tmp_path):
    source = recording(tmp_path / "board.mp4")
    assert "scoreboard" not in visualScan(source, videoMeta(source)).summary

# 단일 스캔을 쓰는 운영 조립에만 점수판 포트가 있는지 확인
@pytest.mark.parametrize(("ports", "wired"), [(fastCues, True), (operating, True), (media, False)])
def test_scoreboard_port(ports, wired):
    assert (ports().scoreboard is not None) is wired

# 점수판 관측 또는 미실행 사유가 보고서에 남는지 확인
@pytest.mark.parametrize("port", [None, lambda: None, lambda: {"status": "OBSERVED"}])
def test_report_scoreboard(tmp_path, port):
    metadata = VideoMetadata(tmp_path / "input.mp4", 1000, 320, 180, 10.0, 10, "test")
    ports = PipelinePorts(
        probe=lambda source: metadata,
        shots=lambda source, video: (Shot(0, 0, 1000),),
        candidates=lambda source, video, items: (),
        evidence=lambda source, target, video, items: (),
        scoreboard=port,
    )
    result = pipeline(metadata.source, tmp_path / "result", ports=ports)
    missing = {
        "method": "broadcast-scoreboard-v1", "status": "NOT_OBSERVED", "reason": "NOT_SCANNED"
    }
    # 포트가 없거나 스캔 결과가 없으면 미실행 사유로 채우는지 확인
    report = json.loads(result.report_path.read_text())
    assert report["scoreboard"] == ((port and port()) or missing)
