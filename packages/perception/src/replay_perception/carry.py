# 아직 선언하지 않은 자료형도 표기에 사용할 수 있도록 해석 시점 연기
from __future__ import annotations
# 원본과 분리된 사본 생성 도구 읽음
from copy import copy
# 필드 중심 자료 객체를 선언할 도구 읽음
from dataclasses import dataclass
# 서로 다른 관측의 조합을 만들 도구 읽음
from itertools import combinations
# 입출력 자료형과 호출 규약 읽음
from typing import Any
# 프레임 목록 관련 함수와 자료형 읽음
from .frames import RecordedFrame
# 기존 선수 근접 추적기와 같은 시간축과 거리 조건과 기록 형식 읽음
from .incidents import MAX_GAP_MS, MAX_PAIRS, MAX_PEOPLE, _Timeline, pairRecord, proximity, roleIndex
# 검출 자료 계약 읽음
from .models import Detection
# 관측 목록 관련 함수와 자료형 읽음
from .observations import RoleHypothesis


# 확인된 역할을 이어 쓸 시간 상한 밀리초를 1500 값으로 설정
CARRY_MS = 1_500
# 넘어진 쌍을 이어 기록할 시간 상한 밀리초를 500 값으로 설정
HOLD_MS = 500
# 기준 높이로 볼 선 자세 표본의 시간 상한 밀리초를 1000 값으로 설정
HEIGHT_MS = 1_000
# 같은 사람으로 볼 긴 변의 성장 상한 비율을 1.5 값으로 설정
GROWTH_RATIO = 1.5
# 선 자세로 볼 가로세로 비율의 상한을 0.7 값으로 설정
UPRIGHT_RATIO = .7
# 넘어진 자세로 볼 가로세로 비율의 하한을 0.9 값으로 설정
DOWN_RATIO = .9
# 넘어진 자세로 볼 기준 높이 대비 높이의 상한 비율을 0.7 값으로 설정
DOWN_HEIGHT_RATIO = .7


# 추적 하나의 역할과 상자 크기 기억을 묶을 자료형 선언
@dataclass(frozen=True, slots=True)
class _Track:
    # 마지막으로 본 상자의 긴 변을 보관할 자료형 선언
    side: float
    # 마지막으로 확인된 역할을 보관할 자료형 선언
    role: str | None = None
    # 역할을 확인한 시각을 보관할 자료형 선언
    role_ms: int = 0
    # 최근 선 자세 표본의 시각과 높이를 보관할 자료형 선언
    heights: tuple[tuple[int, float], ...] = ()


# 현재 표본에서 선수로 볼 사람의 상태를 묶을 자료형 선언
@dataclass(frozen=True, slots=True)
class _Player:
    # 사람 검출을 보관할 자료형 선언
    item: Detection
    # 역할 이월 여부를 보관할 자료형 선언
    carried: bool
    # 넘어진 상자 여부를 보관할 자료형 선언
    down: bool


# 끊기지 않고 기록된 쌍의 진행 상태를 묶을 자료형 선언
@dataclass(frozen=True, slots=True)
class _Run:
    # 쌍의 시작 시각을 보관할 자료형 선언
    start: int
    # 쌍을 기록한 표본 수를 보관할 자료형 선언
    count: int
    # 거리 조건을 모두 충족한 마지막 시각을 보관할 자료형 선언
    good: int


# 현재 상자와 역할을 반영한 추적 기억 생성
def trackMemory(
    past: _Track | None, item: Detection, role: RoleHypothesis | None, ms: int
) -> _Track:
    # 상자의 가로와 세로 길이 계산
    width, height = item.box[2] - item.box[0], item.box[3] - item.box[1]
    side = max(width, height)
    # 추적 번호가 다른 사람에게 넘어갔을 만한 성장에서 이전 기억 제거
    if past is None or side > GROWTH_RATIO * past.side:
        past = _Track(side)
    # 시간 범위 안의 선 자세 높이만 보관
    heights = tuple(entry for entry in past.heights if ms - entry[0] <= HEIGHT_MS)
    # 현재 선 자세의 높이 추가
    if width / height < UPRIGHT_RATIO:
        heights += ((ms, height),)
    # 확인된 역할이 있으면 역할과 시각 갱신
    if role is not None and role.status == "MATCHED":
        return _Track(side, role.role, ms, heights)
    # 이전 역할과 시각을 유지한 기억 반환
    return _Track(side, past.role, past.role_ms, heights)


# 상자 비율과 최근 선 자세 높이로 넘어진 상자 확인
def fallen(item: Detection, track: _Track) -> bool:
    # 상자의 가로와 세로 길이 계산
    width, height = item.box[2] - item.box[0], item.box[3] - item.box[1]
    # 선 자세 표본이 없으면 현재 높이를 기준으로 사용
    reference = max((value for _, value in track.heights), default=height)
    # 누운 비율이거나 기준보다 크게 낮아진 상자 여부 반환
    return width / height >= DOWN_RATIO or height < DOWN_HEIGHT_RATIO * reference


# 역할 이월과 쌍 잔류로 끊긴 선수 쌍을 이어 기록할 자료형 선언
class CarryTracker:

    # 초기 상태 구성
    def __init__(self, *, max_gap_ms: int = MAX_GAP_MS) -> None:
        # 허용 공백 상한 밀리초 유효성 확인
        if type(max_gap_ms) is not int or max_gap_ms <= 0:
            raise ValueError("MAX_GAP_INVALID")
        # 허용 공백 상한 밀리초 보관
        self._max_gap_ms = max_gap_ms
        # 비어 있는 이월 기억 준비
        self.reset()

    # 시간축과 추적과 쌍 기억을 모두 비움
    def reset(self) -> None:
        # 연속 구간과 공백을 확인할 시간축 준비
        self._timeline = _Timeline(max_gap_ms=self._max_gap_ms)
        # 추적별 역할과 상자 크기 기억 비움
        self._tracks: dict[str, _Track] = {}
        # 직전 표본에 기록된 쌍 비움
        self._active: dict[tuple[str, str], _Run] = {}

    # 기존 쌍을 뺀 이월 쌍 기록과 상한으로 건너뛴 쌍 수 반환
    def pairs(
        self,
        frame: RecordedFrame,
        roles: tuple[RoleHypothesis, ...],
        interactions: tuple[dict[str, Any], ...],
    ) -> tuple[tuple[dict[str, Any], ...], int]:
        # 입력 검사가 실패해도 기존 기억이 바뀌지 않도록 사본에서 진행
        timeline = copy(self._timeline)
        boundary = timeline.transition(frame)
        role_by_id = roleIndex(frame, roles)
        # 연속 구간이 바뀌거나 공백이 길면 이전 기억 제외
        tracks = {} if boundary else dict(self._tracks)
        active = {} if boundary else self._active
        ms = frame.sample.timestamp_ms
        # 확인됐거나 이월된 역할이 선수인 사람 수집
        players = []
        for item in frame.detections:
            # 추적할 수 없는 검출 제외
            if item.label != "person" or item.track_id is None:
                continue
            role = role_by_id.get(item.detection_id)
            track = trackMemory(tracks.get(item.track_id), item, role, ms)
            tracks[item.track_id] = track
            # 이월 시간 안의 선수 역할만 쌍 후보로 사용
            if track.role == "player" and ms - track.role_ms <= CARRY_MS:
                carried = role is None or role.status != "MATCHED"
                players.append(_Player(item, carried, fallen(item, track)))
        # 현재 표본에 이어지는 쌍과 새로 기록할 쌍 수집
        current: dict[tuple[str, str], _Run] = {}
        known = {tuple(item["actorTrackIds"]) for item in interactions}
        fresh = []
        for first, second in combinations(players, 2):
            measure = proximity(first.item, second.item)
            # 크기나 간격 조건을 벗어난 쌍 종료
            if not measure.near:
                continue
            pair = tuple(sorted((first.item.track_id, second.item.track_id)))
            run = active.get(pair)
            held = not measure.level
            # 발 위치만 어긋난 쌍은 직전 기록과 넘어진 상자와 짧은 시간의 조건 확인
            if held and (
                run is None
                or not (first.down or second.down)
                or ms - run.good > HOLD_MS
            ):
                continue
            # 잔류한 표본은 마지막 충족 시각을 유지
            current[pair] = _Run(
                run.start if run else ms,
                run.count + 1 if run else 1,
                run.good if run and held else ms,
            )
            # 기존 기록에 없는 쌍만 이월 후보로 보관
            if pair not in known:
                fresh.append((pair, measure, first, second))
        # 기존 기록이 남긴 상한 안에서 상자 간격이 작은 쌍부터 선택
        people = {item.detection_id for item in roles if item.status == "MATCHED"}
        room = MAX_PAIRS - len(interactions)
        kept = set()
        for pair, _, first, second in sorted(fresh, key=lambda entry: entry[1].gap):
            joined = people | {first.item.detection_id, second.item.detection_id}
            # 상한을 넘기는 쌍은 기록하지 않은 쌍으로 처리
            if len(kept) >= room or len(joined) > MAX_PEOPLE:
                del current[pair]
                continue
            people = joined
            kept.add(pair)
        # 검출 순서를 유지한 이월 쌍 기록 생성
        records = tuple(
            pairRecord(
                frame,
                pair,
                measure,
                current[pair].start,
                current[pair].count,
                kind="carry",
                method="tracked-player-image-proximity-v2",
                reasons=(
                    *(("ROLE_CARRIED_FROM_TRACK",) if first.carried or second.carried else ()),
                    *(() if measure.level else ("PAIR_HELD_WHILE_DOWN",)),
                ),
            )
            for pair, measure, first, second in fresh
            if pair in kept
        )
        # 계산이 끝난 뒤 시간축과 추적과 쌍 기억 갱신
        self._timeline, self._tracks, self._active = timeline, tracks, current
        # 이월 쌍 기록과 건너뛴 쌍 수 반환
        return records, len(fresh) - len(kept)
