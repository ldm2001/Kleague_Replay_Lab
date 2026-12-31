# 불변 관측 복사와 수정 오류 도구 읽음
from dataclasses import replace
# 원본 시간축의 정확한 분수 도구 읽음
from fractions import Fraction
# 영상 변환과 그림 표시 도구 읽음
import cv2
# 예외 기대와 반복 사례 검증 도구 읽음
import pytest
# 공용 시험 장면 생성 도우미 읽음
from fixtures.scene import scene
# 시험에 필요한 인식 구현과 자료 계약 읽음
from replay_perception.observations import RoleHypothesis
# 시험에 필요한 인식 구현과 자료 계약 읽음
from replay_perception import objects
# 시험에 필요한 인식 구현과 자료 계약 읽음
from replay_perception.objects import OfficialObserver, heldObjects, pitchContext

# 물체 관측 실행
def series(tracker, **kwargs):
    # 현재 입력을 반영한 누적 관측 목록 반환
    return [tracker.officials(*scene(ms, **kwargs)) for ms in (0, 100, 200, 300)]

# 손과 깃대가 필요한 깃발 패치의 단서 한정 확인
def test_flag_cue():
    # 시험 시각의 영상 장면 생성
    frame, _, poses = scene()
    # 손 주변 카드와 깃발 관측 생성
    left, right = heldObjects(frame.sample.rgb, poses[0])
    # 관측 종류의 기대 자료 일치 확인
    assert left["kind"] == "FLAG_LIKE"
    # 깃발 후보에 막대 모양 근거가 존재하는지 확인
    assert left["shaftSupport"] is True
    # 규정 입력 채택 상태 값이 규정 입력에 채택하지 않은 상태인지 확인
    assert left["admission"] == "NOT_ADMITTED"
    # 물체 후보에서 손목까지의 화면 거리가 음수가 아닌지 확인
    assert left["wristDistancePx"] >= 0
    # 관측 종류 값이 알 수 없는 상태인지 확인
    assert right["kind"] == "UNKNOWN"
    # 왼쪽 관측에 지정한 항목 미포함 확인
    assert "probability" not in left

# 작은 사각 손 패치의 선언된 카드 해석 방지 확인
@pytest.mark.parametrize(
    "kind,expected", [("yellow", "YELLOW_CARD_LIKE"), ("red", "RED_CARD_LIKE")]
)
def test_card_patch(kind, expected):
    # 시험 시각의 영상 장면 생성
    frame, _, poses = scene(kind=kind)
    # 왼쪽 관측 준비
    left = heldObjects(frame.sample.rgb, poses[0])[0]
    # 관측 종류의 기대 자료 일치 확인
    assert left["kind"] == expected
    # 규정 입력 채택 상태 값이 규정 입력에 채택하지 않은 상태인지 확인
    assert left["admission"] == "NOT_ADMITTED"
    # 왼쪽 관측에 지정한 항목 미포함 확인
    assert "disciplinaryDecision" not in left

# 가림·화면 밖 손의 관측 보류 확인
@pytest.mark.parametrize("changes", [{9: {"score": .1}}, {9: {"x": -1}}, {7: {"score": .1}}])
def test_hidden_hand(changes):
    # 시험 시각의 영상 장면 생성
    frame, _, poses = scene(changes=changes)
    # 왼쪽 관측 준비
    left = heldObjects(frame.sample.rgb, poses[0])[0]
    # 관측 종류 값이 알 수 없는 상태인지 확인
    assert left["kind"] == "UNKNOWN"
    # 관측 상태 값이 관측할 수 없는 상태인지 확인
    assert left["state"] == "UNOBSERVABLE"

# 손에서 먼 광고 색상의 손 물체 오인 방지 확인
def test_distant_colour():
    # 시험 시각의 영상 장면 생성
    frame, _, poses = scene(kind="advert")
    # 근거가 부족한 모든 손 주변 물체의 종류가 미확정인지 확인
    assert all(item["kind"] == "UNKNOWN" for item in heldObjects(frame.sample.rgb, poses[0]))

# 양쪽에 잔디가 있는 흰 선의 터치라인 오인 방지 확인
def test_pitch_line():
    # 시험 시각의 영상 장면 생성
    frame, _, poses = scene(kind="none", boundary=False)
    # 색상 영상 배열의 선택 항목의 시험 항목 구성
    frame.sample.rgb[279:282] = (245, 245, 245)
    # 관측 상태의 기대 자료 일치 확인
    assert pitchContext(frame.sample.rgb, poses[0])["state"] == "IN_PITCH_CONTEXT"
    # 시험 시각의 영상 장면 생성
    border, _, border_poses = scene()
    # 화면상의 경기장 맥락 관측 생성
    context = pitchContext(border.sample.rgb, border_poses[0])
    # 관측 상태의 기대 자료 일치 확인
    assert context["state"] == "NEAR_PITCH_BOUNDARY"
    # 경기장 양쪽 잔디 대비가 최소 0점35인지 확인
    assert context["grassSideContrast"] >= .35

# 지속된 심판·깃발·경계의 부심 가설 한정 확인
def test_assistant_candidate():
    # 시험 프레임의 관측 결과 생성
    records = series(OfficialObserver())
    # 심판 세부 역할 후보 값이 알 수 없는 상태인지 확인
    assert records[0][0]["officialRole"] == "UNKNOWN"
    # 심판 세부 역할 후보 값이 부심 후보인지 확인
    assert records[-1][0]["officialRole"] == "ASSISTANT_CANDIDATE"
    # 관측을 뒷받침한 프레임 수 값이 4인지 확인
    assert records[-1][0]["supportFrameCount"] == 4
    # 원심 관측 상태 값이 알 수 없는 상태인지 확인
    assert records[-1][0]["originalDecision"] == "UNKNOWN"

# 선수·골키퍼 깃발 유사 패치의 심판 승격 방지 확인
@pytest.mark.parametrize("role", ["player", "goalkeeper"])
def test_non_official(role):
    # 시험 프레임의 관측 결과 생성
    records = series(OfficialObserver(), role=role)
    # 선수와 골키퍼의 깃발 유사 패치가 심판 역할로 승격되지 않음 확인
    assert all(record[0]["officialRole"] == "UNKNOWN" for record in records)

# 깃발 부재 대신 경기장 근거와 지속된 팔 신호의 주심 가설 요구 확인
def test_main_candidate():
    # 시험 프레임의 관측 결과 생성
    records = series(OfficialObserver(), kind="none", boundary=False)
    # 심판 세부 역할 후보 값이 주심 후보인지 확인
    assert records[-1][0]["officialRole"] == "MAIN_CANDIDATE"
    # 시험 프레임의 관측 결과 생성
    hidden_feet = series(
        OfficialObserver(),
        # 관측 종류의 호출 조건 지정
        kind="none",
        boundary=False,
        changes={15: {"score": 0.1}, 16: {"score": 0.1}},
    )
    # 심판 세부 역할 후보 값이 알 수 없는 상태인지 확인
    assert hidden_feet[-1][0]["officialRole"] == "UNKNOWN"

# 화면 전환·간격·역할 변경의 시간 근거 초기화 확인
def test_support_reset():
    # 역할과 자세를 함께 처리할 심판 관측기 생성
    observer = OfficialObserver()
    # 시험 프레임의 관측 결과 실행
    series(observer)
    # 심판 세부 역할 후보 값이 알 수 없는 상태인지 확인
    assert observer.officials(*scene(400, continuity=1))[0]["officialRole"] == "UNKNOWN"
    # 관측을 뒷받침한 프레임 수 값이 1인지 확인
    assert observer.officials(*scene(900, continuity=1))[0]["supportFrameCount"] == 1
    # 시험 시각의 영상 장면 생성
    frame, _, poses = scene(1000, continuity=1)
    # 화면 전환·간격·역할 변경의 시간 근거 초기화 입력의 시험 항목 구성
    unmatched = (RoleHypothesis(0, "UNMATCHED"),)
    # 심판 세부 역할 후보 값이 알 수 없는 상태인지 확인
    assert observer.officials(frame, unmatched, poses)[0]["officialRole"] == "UNKNOWN"
    # 관측을 뒷받침한 프레임 수 값이 1인지 확인
    assert observer.officials(*scene(1100, continuity=1))[0]["supportFrameCount"] == 1

# 중복 추적과 원본 상자 불일치 거부 확인
def test_invalid_tracks():
    # 시험 시각의 영상 장면 생성
    frame, roles, poses = scene()
    # 원본 일치 오류 발생 기대
    with pytest.raises(ValueError, match="POSE_SOURCE_MISMATCH"):
        # 역할과 자세를 함께 처리할 심판 관측기에 현재 입력 반영
        OfficialObserver().officials(
            frame, roles, (replace(poses[0], source_box=(0, 0, 10, 10)),)
        )
    # 지정 필드만 바꾼 시험 관측 생성
    duplicate = replace(frame.detections[0], detection_id=1)
    # 추적 식별 오류 발생 기대
    with pytest.raises(ValueError, match="TRACK_ID_DUPLICATE"):
        # 역할과 자세를 함께 처리할 심판 관측기에 현재 입력 반영
        OfficialObserver().officials(
            replace(frame, detections=(*frame.detections, duplicate)), roles, poses
        )

# 상자 중심 대신 보이는 발목의 지면 연결 위치 사용 확인
def test_ankle_point():
    # 처리 결과 준비
    result = OfficialObserver().officials(*scene())[0]
    # 화면상의 발 위치 값이 140점0 · 276점0인지 확인
    assert result["footPoint"] == [140., 276.]
    # 화면상의 사람 높이 값이 223점0인지 확인
    assert result["personHeightPx"] == 223.
    # 상자 중심 대신 보이는 발목의 지면 연결 위치 사용 입력 준비
    hidden = OfficialObserver().officials(*scene(changes={15: {"score": .1}}))[0]
    # 화면상의 발 위치 부재 확인
    assert hidden["footPoint"] is None

# 두 사람의 동일 역할 검출 연결 방지 확인
def test_duplicate_role():
    # 시험 시각의 영상 장면 생성
    frame, roles, poses = scene()
    # 지정 필드만 바꾼 시험 관측 생성
    frame = replace(
        frame,
        # 검출 목록의 호출 조건 지정
        detections=(
            *frame.detections,
            replace(frame.detections[0], detection_id=1, track_id="actor-2"),
        ),
    )
    # 역할 관측 오류 발생 기대
    with pytest.raises(ValueError, match="ROLE_ASSOCIATION_AMBIGUOUS"):
        # 역할과 자세를 함께 처리할 심판 관측기에 현재 입력 반영
        OfficialObserver().officials(
            frame,
            (*roles, replace(roles[0], detection_id=1)),
            (*poses, replace(poses[0], detection_id=1)),
        )

# 반올림 밀리초 대신 정확한 원본 시각의 지속 시간 사용 확인
def test_pts_duration():
    # 역할과 자세를 함께 처리할 심판 관측기 생성
    observer = OfficialObserver()
    # 반올림 밀리초 대신 정확한 원본 시각의 지속 시간 사용 입력의 빈 누적 공간 생성
    results = []
    # 반올림 밀리초 대신 정확한 원본 시각의 지속 시간 사용 입력 목록의 항목별 순회
    for pts in (1, 1000, 1999):
        # 시험 시각의 영상 장면 생성
        frame, roles, poses = scene(round(pts / 10), kind="none", boundary=False)
        # 지정 필드만 바꾼 시험 관측 생성
        frame = replace(frame, sample=replace(frame.sample, pts=pts, time_base=Fraction(1, 10000)))
        # 반올림 밀리초 대신 정확한 원본 시각의 지속 시간 사용에 현재 관측 추가
        results.append(observer.officials(frame, roles, poses)[0])
    # 동작 지속 여부 값이 거짓인지 확인
    assert results[-1]["sustained"] is False
    # 심판 세부 역할 후보 값이 알 수 없는 상태인지 확인
    assert results[-1]["officialRole"] == "UNKNOWN"

# 정확한 원본 시각 간격과 심판 원본 프레임 보존 확인
def test_pts_gap():
    # 역할과 자세를 함께 처리할 심판 관측기 생성
    observer = OfficialObserver()
    # 정확한 원본 시각 간격과 심판 원본 프레임 보존 입력 목록의 항목별 순회
    for pts in (1, 1000, 2001, 4502):
        # 시험 시각의 영상 장면 생성
        frame, roles, poses = scene(round(pts / 10), kind="none", boundary=False)
        # 지정 필드만 바꾼 시험 관측 생성
        frame = replace(frame, sample=replace(frame.sample, pts=pts, time_base=Fraction(1, 10000)))
        # 처리 결과 준비
        result = observer.officials(frame, roles, poses)[0]
    # 관측을 뒷받침한 프레임 수 값이 1인지 확인
    assert result["supportFrameCount"] == 1
    # 마지막 근거 프레임의 기대 자료 일치 확인
    assert result["lastFrame"] == frame.sample.record()

# 양손 교대의 단일 지속 신호 인정 방지 확인
def test_hand_sides():
    # 역할과 자세를 함께 처리할 심판 관측기 생성
    observer = OfficialObserver()
    # 양손 교대의 단일 지속 신호 인정 방지 입력 목록의 항목별 순회
    for ms, side in ((0, "LEFT"), (100, "RIGHT"), (200, "LEFT")):
        # 시험별 변경 항목의 값 없음 설정
        changes = None
        # 관측한 팔 방향의 비교 결과별 분기
        if side == "RIGHT":
            # 시험별 변경 항목의 시험 항목 구성
            changes = {
                7: {"x": 120, "y": 180},
                9: {"x": 120, "y": 210},
                8: {"x": 160, "y": 100},
                10: {"x": 160, "y": 60},
            }
        # 처리 결과 준비
        result = observer.officials(*scene(ms, kind="none", boundary=False, changes=changes))[0]
    # 심판 세부 역할 후보 값이 알 수 없는 상태인지 확인
    assert result["officialRole"] == "UNKNOWN"
    # 관측을 뒷받침한 프레임 수 값이 1인지 확인
    assert result["supportFrameCount"] == 1
    # 관측 신호 방향이 왼쪽인지 확인
    assert result["signalSide"] == "LEFT"

# 불가능한 점 형상의 깃대 처리 생략 확인
def test_speck_filter(monkeypatch):
    # 시험 시각의 영상 장면 생성
    frame, _, poses = scene(kind="none")
    # 반복할 순번 범위의 항목별 순회
    for y in range(0, 130, 5):
        # 반복할 순번 범위의 항목별 순회
        for x in range(5, 250, 5):
            # 색상 영상 배열의 선택 항목의 시험 항목 구성
            frame.sample.rgb[y:y + 3, x:x + 3] = (245, 225, 15)
    # 호출 이력의 빈 누적 공간 생성
    calls = []
    # 변경 전 자료 준비
    original = cv2.Canny

    # 호출 횟수 집계
    def canny_hook(*args, **kwargs):
        # 호출 이력에 현재 관측 추가
        calls.append(True)
        # 교체 전 원래 동작의 결과 반환
        return original(*args, **kwargs)
    # 불가능한 점 형상의 깃대 처리 생략 의존성의 시험 대역 주입
    monkeypatch.setattr(cv2, "Canny", canny_hook)
    # 관측 종류 값이 알 수 없는 상태인지 확인
    assert heldObjects(frame.sample.rgb, poses[0])[0]["kind"] == "UNKNOWN"
    # 호출 이력 값이 빈 목록인지 확인
    assert calls == []

# 다수 후보 패치의 손별 깃대 추출 공유 확인
def test_shared_shaft(monkeypatch):
    # 시험 시각의 영상 장면 생성
    frame, _, poses = scene(kind="yellow")
    # 색상 영상 배열의 선택 항목의 시험 항목 구성
    frame.sample.rgb[43:59, 129:139] = (245, 225, 15)
    # 호출 이력의 빈 누적 공간 생성
    calls = []
    # 변경 전 자료 준비
    original = cv2.Canny

    # 호출 횟수 집계
    def canny_hook(*args, **kwargs):
        # 호출 이력에 현재 관측 추가
        calls.append(True)
        # 교체 전 원래 동작의 결과 반환
        return original(*args, **kwargs)
    # 다수 후보 패치의 손별 깃대 추출 공유 의존성의 시험 대역 주입
    monkeypatch.setattr(cv2, "Canny", canny_hook)
    # 손 주변 카드와 깃발 관측 실행
    heldObjects(frame.sample.rgb, poses[0])
    # 호출 이력의 개수 값이 1인지 확인
    assert len(calls) == 1

# 비심판 역할 사람에 대해 손 물체와 경기장 맥락 연산 생략 확인
@pytest.mark.parametrize("role", ["player", "goalkeeper", None])
def test_non_referee_skips_heavy_context(monkeypatch, role):
    calls = []
    monkeypatch.setattr(
        objects,
        "heldObjects",
        lambda *_args, **_kwargs: calls.append("held") or (),
    )
    monkeypatch.setattr(
        objects,
        "pitchContext",
        lambda *_args, **_kwargs: calls.append("pitch") or {"state": "UNKNOWN"},
    )
    frame, roles, poses = scene(role="player" if role is None else role)
    if role is None:
        roles = (RoleHypothesis(0, "UNMATCHED"),)
    result = OfficialObserver().officials(frame, roles, poses)
    assert len(result) == 1
    assert result[0]["officialRole"] == "UNKNOWN"
    assert result[0]["objects"] == []
    assert result[0]["pitchContext"]["state"] == "UNKNOWN"
    assert calls == []

# 심판 역할 사람에 대해서만 손 물체와 경기장 맥락 연산 실행 확인
def test_referee_runs_heavy_context(monkeypatch):
    calls = []
    real_held = heldObjects
    real_pitch = pitchContext

    # 손 물체 호출 기록 후 원본 실행
    def held_spy(*args, **kwargs):
        calls.append("held")
        return real_held(*args, **kwargs)

    # 경기장 맥락 호출 기록 후 원본 실행
    def pitch_spy(*args, **kwargs):
        calls.append("pitch")
        return real_pitch(*args, **kwargs)

    monkeypatch.setattr(objects, "heldObjects", held_spy)
    monkeypatch.setattr(objects, "pitchContext", pitch_spy)
    result = OfficialObserver().officials(*scene(role="referee"))
    assert len(result) == 1
    assert calls == ["held", "pitch"]

# 사용자 지정 공백 상한에서 심판 지지 프레임 연속성 유지 확인
def test_official_observer_configurable_max_gap():
    observer = OfficialObserver(max_gap_ms=450)
    results = [
        observer.officials(*scene(ms, kind="none", boundary=False))[0]
        for ms in (0, 300, 600)
    ]
    assert [item["supportFrameCount"] for item in results] == [1, 2, 3]
    assert results[-1]["officialRole"] == "MAIN_CANDIDATE"
