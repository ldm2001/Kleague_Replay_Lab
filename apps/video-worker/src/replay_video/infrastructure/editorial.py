"""학습 모델 없는 중계 편집 구조와 리플레이 역추적 및 VAR 자막 관측"""
from __future__ import annotations
from collections.abc import Mapping, Sequence
from dataclasses import replace
from statistics import median
import cv2
import numpy as np
from ..domain.models import Shot
from .broadcast import normalizedMask, templates
from .pitch import PITCH_WIDE_LABEL

# 리플레이 전환 그래픽으로 허용할 최대 길이와 잔디 비율 정의
WIPE_MAX_MS = 2_200
WIPE_MAX_GRASS = 0.15
WIPE_SIMILARITY = 0.88
WIPE_MIN_COUNT = 3
# 리플레이와 슬로모션 판별 중복 프레임 비율 기준 정의
DIFF_DUP_THRESHOLD = 1.2 / 255.0
SLOW_DUP_RATIO = 0.30
REPLAY_STRONG_SLOW = 0.35
REPLAY_SCORE_ABSENT_SLOW = 0.25
# VAR 자막 정지 픽셀 잠금 검증 기준 정의
VAR_WINDOW_MS = 4_000
VAR_MIN_HITS = 3
VAR_LOCK_PX = 4
VAR_MERGE_GAP_MS = 6_000
VAR_MIN_DICE = 0.62
# 역추적 사건 창 길이와 탐색 한계 정의
EVENT_SPAN_MS = 14_000
EVENT_ANCHOR_LEAD_MS = 4_000
VAR_LOOKBACK_MS = 60_000
REPLAY_LOOKBACK_MS = 25_000
NORMAL_GOAL_WINDOW_MS = 10_000
STOP_MIN_CLOSEUP_COUNT = 2
STOP_MIN_CLOSEUP_MS = 3_500
# 영상 말미 종료 휘슬 중단 패턴 배제 기준 정의
END_OF_VIDEO_STOP_GUARD_MS = 20_000
END_OF_VIDEO_MIN_DURATION_MS = 60_000

# 벡터 코사인 유사도 계산
def cosine(first: Sequence[float], second: Sequence[float]) -> float:
    vec_a = np.asarray(first, dtype=np.float32)
    vec_b = np.asarray(second, dtype=np.float32)
    denom = float(np.linalg.norm(vec_a) * np.linalg.norm(vec_b))
    return float(np.dot(vec_a, vec_b) / denom) if denom > 1e-6 else 0.0

# 24x14 소형 컬러 서술자 벡터 생성
def frameDescriptor(bgr: np.ndarray) -> np.ndarray:
    tiny = cv2.resize(bgr, (24, 14), interpolation=cv2.INTER_AREA)
    vec = tiny.astype(np.float32).ravel()
    vec = vec - float(vec.mean())
    norm = float(np.linalg.norm(vec))
    return vec / norm if norm > 1e-6 else np.zeros_like(vec)

# 두 시각 구간의 겹치는 밀리초 합 계산
def spanOverlap(start_ms: int, end_ms: int, spans: Sequence[tuple[int, int]]) -> int:
    total = 0
    for s_val, e_val in spans:
        shared = min(end_ms, e_val) - max(start_ms, s_val)
        if shared > 0:
            total += shared
    return total

# 글자 이진 마스크와 VAR 대상 문자 형태 대조
def varGlyphMatch(mask: np.ndarray, letter: str) -> bool:
    normalized = normalizedMask(mask)
    if not normalized.any():
        return False
    padded = cv2.copyMakeBorder(normalized.astype(np.uint8), 1, 1, 1, 1, cv2.BORDER_CONSTANT)
    _, _, stats, centers = cv2.connectedComponentsWithStats(1 - padded)
    holes = [
        (int(stat[cv2.CC_STAT_AREA]), center)
        for stat, center in zip(stats[2:], centers[2:], strict=False)
        if int(stat[cv2.CC_STAT_AREA]) >= 4
    ]
    if letter == "V":
        if holes:
            return False
        top_cols = np.where(normalized[:10].any(axis=0))[0]
        bot_cols = np.where(normalized[22:].any(axis=0))[0]
        if top_cols.size == 0 or bot_cols.size == 0:
            return False
        if (top_cols[-1] - top_cols[0]) <= (bot_cols[-1] - bot_cols[0]):
            return False
    elif letter == "A":
        if len(holes) != 1 or not (holes[0][1][1] < 22 and holes[0][0] < 360):
            return False
    elif letter == "R":
        if len(holes) != 1 or not (holes[0][1][1] < 18 and holes[0][0] < 320):
            return False

    # 글자 후보와 기준 도형의 이진 획 겹침 유사도 계산
    def dice(target: str) -> float:
        return max(
            2.0 * float(np.logical_and(normalized, tmpl).sum()) / float(normalized.sum() + tmpl.sum())
            for tmpl in templates(target)
        )

    best = dice(letter)
    others = [other for other in "VAR" if other != letter]
    return best >= VAR_MIN_DICE and all(best > dice(other) for other in others)

# 방송 상하단 자막 대역의 정지 VAR 문구 탐지기
class VarBannerDetector:
    # 탐지 이력과 확정 구간 상태 초기화
    def __init__(self) -> None:
        self._hits: list[tuple[int, int, int, int, int]] = []
        self._spans: list[tuple[int, int]] = []

    # 단일 프레임에서 VAR 문자 삼중 후보 위치 탐색
    def candidates(self, gray: np.ndarray) -> list[tuple[int, int, int, int]]:
        if gray.shape != (540, 960):
            gray = cv2.resize(gray, (960, 540), interpolation=cv2.INTER_AREA)
        bands = ((0, 162), (405, 540))
        found: list[tuple[int, int, int, int]] = []
        for y0, y1 in bands:
            roi = gray[y0:y1]
            for threshold in (195, 225):
                mask = (roi >= threshold).astype(np.uint8) * 255
                count, labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
                glyphs: list[tuple[int, int, int, int, int]] = []
                for idx in range(1, count):
                    x, y, w, h, area = (int(v) for v in stats[idx])
                    if not 12 <= h <= 65 or not 0.32 <= w / max(1, h) <= 1.25:
                        continue
                    if not 0.14 <= area / max(1, w * h) <= 0.82:
                        continue
                    glyphs.append((x, y0 + y, w, h, idx))
                glyphs.sort(key=lambda item: (item[0], item[1]))
                for i in range(len(glyphs)):
                    vx, vy, vw, vh, vidx = glyphs[i]
                    v_cy = vy + vh / 2.0
                    for j in range(i + 1, len(glyphs)):
                        ax, ay, aw, ah, aidx = glyphs[j]
                        if ax < vx + vw * 0.6:
                            continue
                        if ax - (vx + vw) > max(vh, ah) * 0.9:
                            break
                        max_h = max(vh, ah)
                        if min(vh, ah) < max_h * 0.78 or abs((ay + ah / 2.0) - v_cy) > max_h * 0.18:
                            continue
                        for k in range(j + 1, len(glyphs)):
                            rx, ry, rw, rh, ridx = glyphs[k]
                            if rx < ax + aw * 0.6:
                                continue
                            if rx - (ax + aw) > max(ah, rh) * 0.9:
                                break
                            span_h = max(max_h, rh)
                            if min(vh, ah, rh) < span_h * 0.78:
                                continue
                            if abs((ry + rh / 2.0) - v_cy) > span_h * 0.18:
                                continue
                            v_mask = (labels[vy - y0 : vy - y0 + vh, vx : vx + vw] == vidx).astype(np.uint8) * 255
                            a_mask = (labels[ay - y0 : ay - y0 + ah, ax : ax + aw] == aidx).astype(np.uint8) * 255
                            r_mask = (labels[ry - y0 : ry - y0 + rh, rx : rx + rw] == ridx).astype(np.uint8) * 255
                            if (
                                varGlyphMatch(v_mask, "V")
                                and varGlyphMatch(a_mask, "A")
                                and varGlyphMatch(r_mask, "R")
                            ):
                                top = min(vy, ay, ry)
                                bot = max(vy + vh, ay + ah, ry + rh)
                                found.append((vx, top, (rx + rw) - vx, bot - top))
                                break
        return found

    # 정지 픽셀 잠금 검증으로 이동 광고판을 배제하고 VAR 구간 누적
    def frame(self, image: np.ndarray, timestamp_ms: int) -> None:
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) if image.ndim == 3 else image
        hits = self.candidates(gray)
        self._hits = [item for item in self._hits if timestamp_ms - item[0] <= VAR_WINDOW_MS]
        for x, y, w, h in hits:
            self._hits.append((timestamp_ms, x, y, w, h))
            locked = [
                item
                for item in self._hits
                if abs(item[1] - x) <= VAR_LOCK_PX and abs(item[2] - y) <= VAR_LOCK_PX
            ]
            if len(locked) >= VAR_MIN_HITS:
                s_ms = min(item[0] for item in locked)
                e_ms = max(item[0] for item in locked)
                if self._spans and s_ms <= self._spans[-1][1] + VAR_MERGE_GAP_MS:
                    self._spans[-1] = (min(self._spans[-1][0], s_ms), max(self._spans[-1][1], e_ms))
                else:
                    self._spans.append((s_ms, e_ms))

    # 확정된 VAR 자막 구간 목록 반환
    def spans(self) -> list[dict[str, int]]:
        return [{"startMs": s_val, "endMs": e_val} for s_val, e_val in self._spans]

# 15Hz 단일 패스 안에서 중계 편집 통계를 누적하는 무모델 관측기
class EditorialObserver:
    # 세그먼트 누적기와 VAR 자막 탐지기 초기화
    def __init__(self) -> None:
        self._segments: list[dict[str, Any]] = []
        self._current: dict[str, Any] | None = None
        self._prev_tiny: np.ndarray | None = None
        self._count = 0
        self._var = VarBannerDetector()

    # 직전 세그먼트를 직렬화 가능한 통계 요약으로 마감
    def finishSegment(self) -> None:
        seg = self._current
        if seg is None:
            return
        descs = seg["head_descs"] + seg["tail_descs"]
        mean_desc = (
            np.mean(np.stack(descs, axis=0), axis=0).astype(np.float32)
            if descs
            else np.zeros(24 * 14 * 3, dtype=np.float32)
        )
        norm = float(np.linalg.norm(mean_desc))
        if norm > 1e-6:
            mean_desc = mean_desc / norm
        grass_vals = seg["grass"]
        pair_count = seg["pairs"]
        self._segments.append(
            {
                "continuityId": int(seg["continuity_id"]),
                "startMs": int(seg["start_ms"]),
                "endMs": int(seg["end_ms"]),
                "samples": int(seg["samples"]),
                "medianGrass": round(float(median(grass_vals)), 4) if grass_vals else 0.0,
                "dupRatio": round(float(seg["dups"] / pair_count), 4) if pair_count > 0 else 0.0,
                "descriptor": [round(float(v), 5) for v in mean_desc.tolist()],
            }
        )
        self._current = None

    # 표본 한 장의 편집 통계와 저주기 VAR 자막 탐지 갱신
    def frame(
        self,
        image: np.ndarray,
        small: np.ndarray,
        small_gray: np.ndarray,
        timestamp_ms: int,
        continuity_id: int,
        grass_ratio: float,
        cut: bool,
    ) -> None:
        tiny = cv2.resize(small_gray, (96, 54), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0
        if self._current is None or cut or self._current["continuity_id"] != continuity_id:
            self.finishSegment()
            self._current = {
                "continuity_id": continuity_id,
                "start_ms": timestamp_ms,
                "end_ms": timestamp_ms,
                "samples": 0,
                "grass": [],
                "pairs": 0,
                "dups": 0,
                "head_descs": [],
                "tail_descs": [],
            }
            self._prev_tiny = None
        seg = self._current
        seg["end_ms"] = timestamp_ms
        seg["samples"] += 1
        seg["grass"].append(float(grass_ratio))
        if self._prev_tiny is not None:
            diff = float(np.mean(np.abs(tiny - self._prev_tiny)))
            seg["pairs"] += 1
            if diff < DIFF_DUP_THRESHOLD:
                seg["dups"] += 1
        self._prev_tiny = tiny
        desc = frameDescriptor(small)
        if len(seg["head_descs"]) < 3:
            seg["head_descs"].append(desc)
        else:
            seg["tail_descs"].append(desc)
            if len(seg["tail_descs"]) > 3:
                seg["tail_descs"].pop(0)
        if self._count % 7 == 0:
            self._var.frame(image, timestamp_ms)
        self._count += 1

    # 원본 프레임 없이 세그먼트 통계와 확정 VAR 구간 반환
    def summary(self) -> dict[str, Any]:
        self.finishSegment()
        return {
            "method": "broadcast-editorial-v1",
            "segments": self._segments,
            "varSpans": self._var.spans(),
        }

# 컷 경계 비경기장 단편 세그먼트에서 반복 전환 그래픽 군집 탐색
def wipeSegments(segments: Sequence[Mapping[str, Any]]) -> list[tuple[int, int]]:
    candidates = [
        seg
        for seg in segments
        if (int(seg["endMs"]) - int(seg["startMs"])) <= WIPE_MAX_MS
        and float(seg.get("medianGrass", 0.0)) < WIPE_MAX_GRASS
        and seg.get("descriptor")
    ]
    clusters: list[dict[str, Any]] = []
    for seg in candidates:
        desc = seg["descriptor"]
        matched = next(
            (item for item in clusters if cosine(item["proto"], desc) >= WIPE_SIMILARITY),
            None,
        )
        if matched is not None:
            matched["members"].append(seg)
        else:
            clusters.append({"proto": desc, "members": [seg]})
    wipes: list[tuple[int, int]] = []
    for item in clusters:
        if len(item["members"]) >= WIPE_MIN_COUNT:
            for seg in item["members"]:
                wipes.append((int(seg["startMs"]), int(seg["endMs"])))
    wipes.sort()
    return wipes

# 중계 편집과 점수판 관측으로 샷의 리플레이 및 재생 속도 표지 계산
def annotateShots(
    shots: tuple[Shot, ...],
    editorial: Mapping[str, Any] | None,
    scoreboard: Mapping[str, Any] | None = None,
) -> tuple[Shot, ...]:
    if not shots or not editorial:
        return shots
    segments = editorial.get("segments") or ()
    if not segments:
        return shots
    wipes = wipeSegments(segments)
    board_observed = isinstance(scoreboard, Mapping) and scoreboard.get("status") == "OBSERVED"
    board_spans = (
        [(int(item["startMs"]), int(item["endMs"])) for item in scoreboard.get("spans", ())]
        if board_observed
        else []
    )
    shot_stats: list[tuple[float, float]] = []
    for item in shots:
        overlapping = [
            seg
            for seg in segments
            if int(seg["endMs"]) >= item.start_ms and int(seg["startMs"]) <= item.end_ms
        ]
        if not overlapping:
            shot_stats.append((0.0, 0.0))
            continue
        dup = max(float(seg.get("dupRatio", 0.0)) for seg in overlapping)
        grass = float(median(float(seg.get("medianGrass", 0.0)) for seg in overlapping))
        shot_stats.append((dup, grass))
    replay_flags: list[bool] = []
    speed_flags: list[str] = []
    for idx, item in enumerate(shots):
        dup, _ = shot_stats[idx]
        is_pitch = item.camera_angle == PITCH_WIDE_LABEL
        duration = item.end_ms - item.start_ms
        between_wipes = (
            is_pitch
            and any(item.start_ms - 5_000 <= w_end <= item.start_ms + 1_500 for _, w_end in wipes)
            and any(item.end_ms - 1_500 <= w_start <= item.end_ms + 5_000 for w_start, _ in wipes)
        )
        board_ratio = (
            spanOverlap(item.start_ms, item.end_ms, board_spans) / max(1, duration)
            if board_observed
            else 1.0
        )
        prev_was_non_pitch = idx > 0 and shots[idx - 1].camera_angle != PITCH_WIDE_LABEL
        prev_was_pitch = idx > 0 and shots[idx - 1].camera_angle == PITCH_WIDE_LABEL
        is_rep = bool(
            is_pitch
            and (
                between_wipes
                or (
                    board_observed
                    and board_ratio <= 0.05
                    and (dup >= REPLAY_SCORE_ABSENT_SLOW or prev_was_non_pitch)
                )
                or (prev_was_pitch and dup >= REPLAY_STRONG_SLOW and duration >= 1_800)
            )
        )
        replay_flags.append(is_rep)
        if is_pitch and dup >= SLOW_DUP_RATIO:
            speed_flags.append("SLOW")
        else:
            speed_flags.append("UNKNOWN")
    has_evidence = bool(wipes or any(replay_flags) or board_observed)
    if not has_evidence:
        return shots
    updated: list[Shot] = []
    for idx, item in enumerate(shots):
        _, grass = shot_stats[idx]
        is_pitch = item.camera_angle == PITCH_WIDE_LABEL
        if replay_flags[idx]:
            updated.append(replace(item, is_replay=True, playback_speed=speed_flags[idx]))
        elif is_pitch and grass >= 0.25 and shot_stats[idx][0] < 0.25:
            updated.append(replace(item, is_replay=False, playback_speed="NORMAL"))
        else:
            updated.append(replace(item, playback_speed=speed_flags[idx]))
    return tuple(updated)

# 직전 비리플레이 넓은 경기장 샷 말미 구간 역추적 계산
def originWindow(
    shots: Sequence[Shot],
    before_ms: int,
    max_lookback_ms: int,
    duration_ms: int,
    min_shot_ms: int = 2_000,
) -> tuple[int, int, int, int] | None:
    origin = next(
        (
            item
            for item in reversed(shots)
            if item.camera_angle == PITCH_WIDE_LABEL
            and item.is_replay is not True
            and item.end_ms <= before_ms
            and before_ms - item.end_ms <= max_lookback_ms
            and (item.end_ms - item.start_ms) >= min_shot_ms
        ),
        None,
    )
    if origin is None:
        return None
    end = min(duration_ms, origin.end_ms) if duration_ms > 0 else origin.end_ms
    start = max(origin.start_ms, end - EVENT_SPAN_MS)
    anchor = max(start, end - EVENT_ANCHOR_LEAD_MS)
    return (start, end, anchor, origin.index)

# 리플레이와 VAR 자막 및 경기 중단 패턴을 직전 라이브 샷으로 역추적
def editorialEvents(
    shots: tuple[Shot, ...],
    editorial: Mapping[str, Any] | None,
    scoreboard: Mapping[str, Any] | None,
    broadcast_cues: Sequence[Mapping[str, Any]],
    duration_ms: int,
) -> tuple[list[dict[str, Any]], list[tuple[int, int]]]:
    if not shots or not editorial:
        return ([], [])
    var_spans = [
        (int(item["startMs"]), int(item["endMs"]))
        for item in editorial.get("varSpans", ())
    ]
    goal_times = [int(cue["startMs"]) for cue in broadcast_cues if "startMs" in cue]
    first_board_ms: int | None = None
    reverted_pairs: list[tuple[int, int]] = []
    if isinstance(scoreboard, Mapping) and scoreboard.get("status") == "OBSERVED":
        spans = scoreboard.get("spans") or ()
        if spans:
            first_board_ms = int(spans[0]["startMs"])
        pending_raises: dict[str, int] = {}
        reverted_raises: set[int] = set()
        for change in scoreboard.get("changes", ()):
            cell = str(change.get("cell", ""))
            at_ms = int(change["atMs"])
            if not change.get("restores"):
                pending_raises[cell] = at_ms
                goal_times.append(at_ms)
            else:
                raised_ms = pending_raises.pop(cell, None)
                if raised_ms is not None:
                    reverted_pairs.append((raised_ms, at_ms))
                    reverted_raises.add(raised_ms)
        # 되돌아간 득점 상승과 해당 득점 표시 시각은 정상 득점 제외 목록에서 제거
        if reverted_raises:
            goal_times = [
                g_ms
                for g_ms in goal_times
                if g_ms not in reverted_raises
                and not any(
                    raised_ms - 15_000 <= g_ms <= raised_ms + 5_000
                    for raised_ms, _ in reverted_pairs
                )
            ]

    # VAR 자막 없이 정상 득점 직후인 단순 골 구간 여부 확인
    def normalGoal(start_ms: int, end_ms: int) -> bool:
        if any(v_end >= start_ms - 15_000 and v_start <= end_ms + 15_000 for v_start, v_end in var_spans):
            return False
        return any(start_ms - NORMAL_GOAL_WINDOW_MS <= g_ms <= end_ms + NORMAL_GOAL_WINDOW_MS for g_ms in goal_times)

    events: list[dict[str, Any]] = []
    # 득점 표시가 없는 점수판 되돌림 변화에 검토 후보 역추적 사건 생성
    for raised_ms, _reverted_ms in reverted_pairs:
        has_goal_cue = any(
            raised_ms - 15_000 <= int(cue["startMs"]) <= raised_ms + 5_000
            for cue in broadcast_cues
            if "startMs" in cue
        )
        if has_goal_cue:
            continue
        located = originWindow(shots, raised_ms, 25_000, duration_ms)
        if located is not None:
            start, end, anchor, shot_idx = located
        else:
            start = max(0, raised_ms - 20_000)
            end = min(duration_ms, raised_ms + 4_000) if duration_ms > 0 else raised_ms + 4_000
            anchor = max(start, raised_ms - 5_000)
            shot_idx = 0
        if end > start:
            events.append(
                {
                    "reason": "BROADCAST_SCORE_REVERT",
                    "startMs": start,
                    "endMs": end,
                    "anchorMs": anchor,
                    "shotIndex": shot_idx,
                }
            )
    # 확정 VAR 자막 구간을 직전 라이브 샷으로 역추적
    for v_start, _v_end in var_spans:
        located = originWindow(shots, v_start, VAR_LOOKBACK_MS, duration_ms)
        if located is not None:
            start, end, anchor, shot_idx = located
        else:
            start = max(0, v_start - 12_000)
            end = min(duration_ms, v_start) if duration_ms > 0 else v_start
            anchor = max(start, end - EVENT_ANCHOR_LEAD_MS)
            shot_idx = 0
        if end > start:
            events.append(
                {
                    "reason": "BROADCAST_VAR_OVERLAY",
                    "startMs": start,
                    "endMs": end,
                    "anchorMs": anchor,
                    "shotIndex": shot_idx,
                }
            )
    # 연속 리플레이 샷 군집을 직전 비리플레이 라이브 샷으로 역추적
    replay_shots = [item for item in shots if item.is_replay is True]
    replay_spans = [(item.start_ms, item.end_ms) for item in replay_shots]
    groups: list[tuple[int, int]] = []
    for item in replay_shots:
        if groups and item.start_ms <= groups[-1][1] + 10_000:
            groups[-1] = (groups[-1][0], max(groups[-1][1], item.end_ms))
        else:
            groups.append((item.start_ms, item.end_ms))
    for g_start, g_end in groups:
        if normalGoal(g_start, g_end):
            continue
        located = originWindow(shots, g_start, REPLAY_LOOKBACK_MS, duration_ms)
        if located is None:
            continue
        start, end, anchor, shot_idx = located
        if end > start:
            events.append(
                {
                    "reason": "BROADCAST_REPLAY_ORIGIN",
                    "startMs": start,
                    "endMs": end,
                    "anchorMs": anchor,
                    "shotIndex": shot_idx,
                }
            )
    # 넓은 라이브 샷 직후 클로즈업 2개 이상 장기 중단 패턴 역추적
    for idx, item in enumerate(shots):
        if item.camera_angle != PITCH_WIDE_LABEL or item.is_replay is True:
            continue
        if (item.end_ms - item.start_ms) < 2_500:
            continue
        closeup_count = 0
        closeup_ms = 0
        cursor = idx + 1
        while cursor < len(shots) and shots[cursor].camera_angle != PITCH_WIDE_LABEL:
            closeup_count += 1
            closeup_ms += shots[cursor].end_ms - shots[cursor].start_ms
            cursor += 1
        if closeup_count >= STOP_MIN_CLOSEUP_COUNT and closeup_ms >= STOP_MIN_CLOSEUP_MS:
            # 첫 점수판 등장 전 경기 시작 인트로 중단 패턴 제외
            if first_board_ms is not None and item.end_ms < first_board_ms:
                continue
            if normalGoal(item.start_ms, item.end_ms + closeup_ms):
                continue
            # 긴 영상 말미의 종료 휘슬 중단은 인접 VAR·득점이 없으면 제외
            if (
                duration_ms > END_OF_VIDEO_MIN_DURATION_MS
                and duration_ms - item.end_ms <= END_OF_VIDEO_STOP_GUARD_MS
                and not any(
                    v_end >= item.start_ms - END_OF_VIDEO_STOP_GUARD_MS
                    and v_start <= item.end_ms + END_OF_VIDEO_STOP_GUARD_MS
                    for v_start, v_end in var_spans
                )
                and not any(
                    item.start_ms - END_OF_VIDEO_STOP_GUARD_MS
                    <= g_ms
                    <= item.end_ms + END_OF_VIDEO_STOP_GUARD_MS
                    for g_ms in goal_times
                )
            ):
                continue
            end = min(duration_ms, item.end_ms) if duration_ms > 0 else item.end_ms
            start = max(item.start_ms, end - EVENT_SPAN_MS)
            anchor = max(start, end - EVENT_ANCHOR_LEAD_MS)
            if end > start:
                events.append(
                    {
                        "reason": "BROADCAST_STOP_PATTERN",
                        "startMs": start,
                        "endMs": end,
                        "anchorMs": anchor,
                        "shotIndex": item.index,
                    }
                )
    return (events, replay_spans)
