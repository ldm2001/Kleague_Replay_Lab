# 불변 관측 복사와 수정 오류 도구 읽음
from dataclasses import replace
# 예외 기대와 반복 사례 검증 도구 읽음
import pytest
# 시험할 역할 이월 추적기 읽음
from replay_perception.carry import CarryTracker
# 기존 선수 근접 추적기 읽음
from replay_perception.incidents import InteractionTracker
# 사람 검출 자료 계약 읽음
from replay_perception.models import Detection
# 역할 가설 자료 계약 읽음
from replay_perception.observations import RoleHypothesis
# 공용 시험 장면 생성 도우미 읽음
from fixtures.scene import scene

# 나란히 서서 맞닿은 두 선수의 상자 준비
LEFT = (60., 60., 120., 260.)
RIGHT = (115., 60., 175., 260.)
# 맞닿은 채 넘어져 발 위치가 어긋난 상자 준비
DOWN = (115., 250., 235., 320.)
# 확인된 역할로 구성할 역할 이름 목록 준비
KNOWN = ("player", "goalkeeper", "referee")


# 추적과 상자와 역할 상태로 시험 프레임 생성
def sample(ms, *people, continuity=0):
    # 사람 순서대로 추적 식별자가 붙은 검출 구성
    detections = tuple(
        Detection(index, "person", box, .9, track)
        for index, (track, box, _) in enumerate(people)
    )
    # 역할 이름이 아니면 연결되지 않은 상태로 구성
    roles = tuple(
        RoleHypothesis(index, "MATCHED", state, .9, index + 100, .8)
        if state in KNOWN
        else RoleHypothesis(index, state)
        for index, (_, _, state) in enumerate(people)
    )
    # 검출만 바꾼 시험 프레임과 역할 반환
    return replace(scene(ms, continuity=continuity)[0], detections=detections), roles


# 기존 추적기와 이월 추적기를 운영 순서로 실행할 시험 객체 정의
class Run:

    # 두 추적기의 초기 상태 구성
    def __init__(self):
        self.base, self.extra = InteractionTracker(), CarryTracker()

    # 한 표본의 이월 쌍과 생략 수 반환
    def step(self, ms, *people, continuity=0):
        frame, roles = sample(ms, *people, continuity=continuity)
        # 같은 표본의 기존 쌍을 먼저 계산
        self.existing = self.base.interactions(frame, roles)
        return self.extra.pairs(frame, roles, self.existing)

    # 맞닿아 선 두 선수의 확인된 표본 기록
    def stand(self, ms=0):
        result = self.step(ms, ("a", LEFT, "player"), ("b", RIGHT, "player"))
        # 기존 쌍이 있으면 이월 쌍이 비어 있음 확인
        assert len(self.existing) == 1
        assert result == ((), 0)


# 역할이 잠시 사라진 선수의 이월 쌍 기록 확인
@pytest.mark.parametrize("state", ("UNMATCHED", "AMBIGUOUS"))
def test_role_carry(state):
    run = Run()
    run.stand()
    # 한 선수의 역할만 사라진 다음 표본 기록
    pairs, omitted = run.step(100, ("a", LEFT, "player"), ("b", RIGHT, state))
    # 기존 쌍 없이 이월 쌍만 이어지는지 확인
    assert (run.existing, omitted) == ((), 0)
    assert [item["actorTrackIds"] for item in pairs] == [["a", "b"]]
    assert pairs[0]["reasons"][2:] == ["ROLE_CARRIED_FROM_TRACK"]
    assert [pairs[0][key] for key in ("startMs", "endMs", "supportFrameCount")] == [0, 100, 2]


# 이월 쌍과 기존 쌍의 같은 필드와 다른 식별자 확인
def test_record_fields():
    run = Run()
    run.stand()
    base = run.existing[0]
    (pair,), _ = run.step(100, ("a", LEFT, "player"), ("b", RIGHT, "UNMATCHED"))
    # 필드 이름과 순서가 기존 쌍과 같은지 확인
    assert list(pair) == list(base)
    # 시각과 출처를 뺀 측정값이 기존 쌍과 같은지 확인
    changed = {"id", "endMs", "supportFrameCount", "method", "lastFrame", "reasons"}
    assert {key for key in base if pair[key] != base[key]} == changed
    # 방법 이름과 식별자 접두사의 구분 확인
    assert pair["method"] == "tracked-player-image-proximity-v2"
    assert pair["id"].split("-")[0] != base["id"].split("-")[0]
    # 기존 두 사유의 유지 확인
    assert pair["reasons"][:2] == base["reasons"]
    assert pair["lastFrame"] == scene(100)[0].sample.record()


# 역할 이월 상한의 같은 값과 바로 넘는 값 확인
@pytest.mark.parametrize(("last", "count"), ((1500, 1), (1501, 0)))
def test_carry_limit(last, count):
    run = Run()
    run.stand()
    # 연속 구간이 끊기지 않는 간격으로 표본 추가
    for ms in (*range(250, 1500, 250), 1400):
        assert len(run.step(ms, ("a", LEFT, "player"), ("b", RIGHT, "UNMATCHED"))[0]) == 1
    # 마지막 표본의 이월 여부 확인
    pairs, _ = run.step(last, ("a", LEFT, "player"), ("b", RIGHT, "UNMATCHED"))
    assert len(pairs) == count


# 심판과 골키퍼 역할이 선수로 이월되지 않음 확인
@pytest.mark.parametrize("role", ("goalkeeper", "referee"))
def test_other_role(role):
    run = Run()
    run.step(0, ("a", LEFT, "player"), ("b", RIGHT, role))
    assert run.step(100, ("a", LEFT, "player"), ("b", RIGHT, "UNMATCHED")) == ((), 0)


# 여러 역할 가운데 마지막 역할만 이월되는지 확인
def test_last_role():
    run = Run()
    run.stand()
    run.step(100, ("a", LEFT, "player"), ("b", RIGHT, "referee"))
    assert run.step(200, ("a", LEFT, "player"), ("b", RIGHT, "UNMATCHED")) == ((), 0)


# 역할을 확인한 적 없거나 추적이 없는 사람의 제외 확인
@pytest.mark.parametrize("track", ("c", None))
def test_unknown_role(track):
    run = Run()
    run.stand()
    assert run.step(100, ("a", LEFT, "player"), (track, RIGHT, "UNMATCHED")) == ((), 0)


# 연속 구간 변경과 긴 공백의 이월 기억 제거 확인
@pytest.mark.parametrize(("ms", "continuity", "count"), ((250, 0, 1), (251, 0, 0), (100, 1, 0)))
def test_boundary_reset(ms, continuity, count):
    run = Run()
    run.stand()
    # 경계 뒤 역할이 사라진 표본 기록
    people = (("a", LEFT, "player"), ("b", RIGHT, "UNMATCHED"))
    assert len(run.step(ms, *people, continuity=continuity)[0]) == count


# 상자 성장 상한의 같은 값과 바로 넘는 값 확인
@pytest.mark.parametrize(("top", "count"), ((110., 1), (109., 0)))
def test_growth_limit(top, count):
    run = Run()
    # 긴 변이 100화소인 선수의 역할 확인
    run.step(0, ("a", LEFT, "player"), ("b", (115., 160., 175., 260.), "player"))
    pairs, _ = run.step(100, ("a", LEFT, "player"), ("b", (115., top, 175., 260.), "UNMATCHED"))
    assert len(pairs) == count


# 보이지 않은 표본을 사이에 둔 상자 성장의 이월 중단 확인
def test_unseen_growth():
    run = Run()
    run.step(0, ("a", LEFT, "player"), ("b", (115., 160., 175., 260.), "player"))
    # 한 선수가 검출되지 않은 표본 기록
    run.step(100, ("a", LEFT, "player"))
    assert run.step(200, ("a", LEFT, "player"), ("b", RIGHT, "UNMATCHED")) == ((), 0)


# 작아진 상자의 역할 이월 유지 확인
def test_shrink_carry():
    run = Run()
    run.stand()
    # 긴 변이 절반으로 줄어든 표본 기록
    small = ("b", (115., 160., 175., 260.), "UNMATCHED")
    assert len(run.step(100, ("a", LEFT, "player"), small)[0]) == 1


# 성장과 같은 표본에서 확인된 역할의 이월 재개 확인
def test_growth_match():
    run = Run()
    run.step(0, ("a", LEFT, "player"), ("b", (115., 160., 175., 260.), "player"))
    # 커진 상자에서 역할이 다시 확인된 표본 기록
    run.step(100, ("a", LEFT, "player"), ("b", RIGHT, "player"))
    (pair,), _ = run.step(200, ("a", LEFT, "player"), ("b", RIGHT, "UNMATCHED"))
    # 이어지던 쌍의 시작 시각 유지 확인
    assert pair["startMs"] == 0


# 넘어진 선수와 맞닿은 쌍의 잔류 확인
def test_down_hold():
    run = Run()
    run.stand()
    # 발 위치 조건만 어긋난 표본 기록
    (pair,), _ = run.step(100, ("a", LEFT, "player"), ("b", DOWN, "player"))
    assert run.existing == ()
    assert pair["reasons"][2:] == ["PAIR_HELD_WHILE_DOWN"]
    assert (pair["startMs"], pair["supportFrameCount"]) == (0, 2)
    # 역할까지 사라진 표본의 두 사유 확인
    (pair,), _ = run.step(200, ("a", LEFT, "player"), ("b", DOWN, "UNMATCHED"))
    assert pair["reasons"][2:] == ["ROLE_CARRIED_FROM_TRACK", "PAIR_HELD_WHILE_DOWN"]


# 쌍 잔류 상한의 같은 값과 바로 넘는 값 확인
@pytest.mark.parametrize(("last", "count"), ((500, 1), (501, 0)))
def test_hold_limit(last, count):
    run = Run()
    run.stand()
    # 상한 전까지 넘어진 표본 기록
    for ms in (200, 400):
        assert len(run.step(ms, ("a", LEFT, "player"), ("b", DOWN, "player"))[0]) == 1
    pairs, _ = run.step(last, ("a", LEFT, "player"), ("b", DOWN, "player"))
    assert len(pairs) == count


# 떨어진 표본 하나로 끝난 잔류와 새 쌍의 시작 확인
def test_hold_gap():
    run = Run()
    run.stand()
    # 넘어진 선수가 떨어진 표본 기록
    away = ("b", (200., 250., 318., 320.), "player")
    assert run.step(100, ("a", LEFT, "player"), away) == ((), 0)
    # 다시 맞닿아도 잔류하지 않음 확인
    assert run.step(200, ("a", LEFT, "player"), ("b", DOWN, "player")) == ((), 0)
    # 다시 이어진 쌍의 새 시작 시각 확인
    run.stand(300)
    (pair,), _ = run.step(400, ("a", LEFT, "player"), ("b", RIGHT, "UNMATCHED"))
    assert (pair["startMs"], pair["supportFrameCount"]) == (300, 2)


# 서 있는 선수의 발 위치 차이로 끝난 쌍 확인
def test_upright_end():
    run = Run()
    run.stand()
    # 선 자세 비율과 기준 높이를 유지한 표본 기록
    ahead = ("b", (115., 160., 155., 350.), "player")
    assert run.step(100, ("a", LEFT, "player"), ahead) == ((), 0)


# 넘어짐 비율과 높이와 선 자세 비율의 경계값 확인
@pytest.mark.parametrize(
    ("before", "after", "count"),
    (
        # 가로세로 비율 0.9와 바로 아래 값 지정
        ((115., 160., 195., 260.), (115., 230., 205., 330.), 1),
        ((115., 160., 195., 260.), (115., 230., 204., 330.), 0),
        # 기준 높이의 0.7배 바로 아래 값과 같은 값 지정
        (RIGHT, (115., 192., 219., 331.), 1),
        (RIGHT, (115., 191., 220., 331.), 0),
        # 선 자세 비율 0.7 바로 아래 값과 같은 값 지정
        ((115., 60., 254., 260.), (115., 192., 219., 331.), 1),
        ((115., 60., 255., 260.), (115., 192., 219., 331.), 0),
    ),
)
def test_shape_limit(before, after, count):
    run = Run()
    run.step(0, ("a", LEFT, "player"), ("b", before, "player"))
    # 비교 전 표본의 기존 쌍 존재 확인
    assert len(run.existing) == 1
    pairs, _ = run.step(100, ("a", LEFT, "player"), ("b", after, "player"))
    assert len(pairs) == count


# 기준 높이 시간 범위의 같은 값과 바로 넘는 값 확인
@pytest.mark.parametrize(("last", "count"), ((1000, 1), (1001, 0)))
def test_height_window(last, count):
    run = Run()
    run.stand()
    # 선 자세로 세지 않는 숙인 표본 추가
    for ms in (250, 500, 750, 900):
        run.step(ms, ("a", LEFT, "player"), ("b", (115., 121., 219., 260.), "player"))
        assert len(run.existing) == 1
    # 마지막 선 자세와의 시간 차에 따른 잔류 확인
    after = ("b", (115., 192., 219., 331.), "player")
    assert len(run.step(last, ("a", LEFT, "player"), after)[0]) == count


# 기존 쌍을 뺀 나머지 이월 쌍만 반환되는지 확인
def test_existing_pairs():
    run = Run()
    third = (170., 60., 230., 260.)
    run.step(0, ("c", third, "player"))
    # 두 선수의 기존 쌍과 세 번째 선수의 이월 쌍이 함께 있는 표본 기록
    pairs, _ = run.step(
        100, ("a", LEFT, "player"), ("b", RIGHT, "player"), ("c", third, "UNMATCHED")
    )
    assert [item["actorTrackIds"] for item in run.existing] == [["a", "b"]]
    assert [item["actorTrackIds"] for item in pairs] == [["b", "c"]]


# 쌍 상한에서 가까운 쌍 우선 기록과 생략 쌍의 새 시작 확인
def test_pair_limit():
    run = Run()
    # 서로 겹친 선수 16명의 기존 쌍 120개 준비
    crowd = [
        (f"p{index:02d}", (index * 2., 60., index * 2. + 60., 260.), "player")
        for index in range(16)
    ]
    extra = (95., 60., 155., 260.)
    run.step(0, ("x", extra, "player"))
    # 남은 8쌍보다 많은 10쌍의 이월 시도
    pairs, omitted = run.step(100, *crowd, ("x", extra, "UNMATCHED"))
    assert (len(run.existing), omitted) == (120, 2)
    first = [item["actorTrackIds"][0] for item in pairs]
    assert first == [f"p{index:02d}" for index in range(8, 16)]
    # 여유가 생긴 다음 표본의 시작 시각 구분 확인
    pairs, omitted = run.step(200, *crowd[1:], ("x", extra, "UNMATCHED"))
    assert omitted == 0
    assert [item["startMs"] for item in pairs] == [200] * 2 + [100] * 8


# 사람 상한에서 가까운 쌍 우선 기록 확인
def test_person_limit():
    run = Run()
    near, far = (165., 60., 225., 260.), (30., 60., 90., 260.)
    run.step(0, ("x", far, "player"), ("y", near, "player"))
    # 역할이 확인된 63명과 이월 선수 두 명이 함께 있는 표본 기록
    others = [(f"r{index}", (0., 0., 10., 20.), "referee") for index in range(62)]
    pairs, omitted = run.step(
        100,
        ("a", (100., 60., 160., 260.), "player"),
        ("x", far, "UNMATCHED"),
        ("y", near, "UNMATCHED"),
        *others,
    )
    assert [item["actorTrackIds"] for item in pairs] == [["a", "y"]]
    assert omitted == 1


# 이미 센 사람끼리의 잔류 쌍에 사람 상한을 적용하지 않음 확인
def test_person_reuse():
    run = Run()
    others = [(f"r{index}", (0., 0., 10., 20.), "referee") for index in range(62)]
    run.stand()
    # 역할이 확인된 64명의 잔류 쌍 기록
    pairs, omitted = run.step(100, ("a", LEFT, "player"), ("b", DOWN, "player"), *others)
    assert (len(pairs), omitted) == (1, 0)


# 잘못된 입력 뒤 이월 기억 보존 확인
def test_input_rollback():
    run = Run()
    run.stand()
    frame, roles = sample(100, ("a", LEFT, "player"), ("b", RIGHT, "UNMATCHED"))
    # 추적 식별자가 겹친 입력의 거부 확인
    twin = replace(frame.detections[1], track_id="a")
    with pytest.raises(ValueError, match="INTERACTION_ID_DUPLICATE"):
        run.extra.pairs(replace(frame, detections=(frame.detections[0], twin)), roles, ())
    # 같은 시각의 올바른 입력 처리 확인
    assert len(run.extra.pairs(frame, roles, ())[0]) == 1


# 초기화 뒤 이월 중단과 다음 확인 표본의 재개 확인
def test_reset():
    run = Run()
    run.stand()
    run.extra.reset()
    # 지워진 기억으로 이월하지 않음 확인
    assert run.step(100, ("a", LEFT, "player"), ("b", RIGHT, "UNMATCHED")) == ((), 0)
    # 새로 확인한 역할의 이월 확인
    run.stand(200)
    (pair,), _ = run.step(300, ("a", LEFT, "player"), ("b", RIGHT, "UNMATCHED"))
    assert pair["startMs"] == 200

# 사용자 지정 공백 상한에서 이월 추적기 연속성 유지 확인
def test_carry_configurable_max_gap():
    base = InteractionTracker(max_gap_ms=450)
    extra = CarryTracker(max_gap_ms=450)
    f0, r0 = sample(0, ("a", LEFT, "player"), ("b", RIGHT, "player"))
    e0 = base.interactions(f0, r0)
    assert extra.pairs(f0, r0, e0) == ((), 0)
    # 300ms 간격에서도 이월 기억이 유지되어 쌍을 이어 기록 확인
    f1, r1 = sample(300, ("a", LEFT, "player"), ("b", RIGHT, "UNMATCHED"))
    e1 = base.interactions(f1, r1)
    pairs, omitted = extra.pairs(f1, r1, e1)
    assert (len(pairs), omitted) == (1, 0)
    assert (pairs[0]["startMs"], pairs[0]["supportFrameCount"]) == (0, 2)
