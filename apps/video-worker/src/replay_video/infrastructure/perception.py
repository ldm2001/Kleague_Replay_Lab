from __future__ import annotations
from collections.abc import Mapping, Sequence
from copy import deepcopy
from dataclasses import replace
import json
import math
import os
from pathlib import Path
import sys
import threading
import time
from typing import Any, Callable
from ..domain.models import (
    AV_OBSERVER_PIPELINE_VERSION,
    LOCAL_OBSERVER_PIPELINE_VERSION,
    Candidate,
    PerceptionOutput,
    Shot,
    VideoMetadata,
)
from .camera import CameraAdapter
from .hotspots import PitchHotspot, pitchHotspots
from .pitch import PITCH_WIDE_LABEL
from .sounds import observations as source_audio_observations
from .teams import TeamTracker
from .tracking import pointSummaries, summaries


# 관측만으로 새로 만들 수 있는 증거 후보 수 상한 정의
MAX_NEW_CANDIDATES = 16
# 보고서에 담을 관측 사건 요약 수 상한 정의
MAX_INCIDENTS = 128
# 하나의 증거 후보가 포함할 최대 시간 길이 정의
MAX_WINDOW_MS = 30_000
# 관측 근거 클립이 필요한 후보임을 나타내는 사유 정의
EVIDENCE_REASON = "LOCAL_OBSERVER_EVIDENCE_REQUIRED"
# 후보 한정 관측의 전후 맥락 여유 시간 정의
WINDOW_PADDING_MS = 1_500
# 인접한 후보 구간을 하나로 묶을 최대 간격 정의
WINDOW_MERGE_GAP_MS = 1_000
# 후보 한정 정밀 관측의 기본 누적 시간 예산 정의
DEFAULT_MAX_WINDOW_SECONDS = 120
# 2단계 보강 전체 실행의 기본 벽시계 시간 상한 초 정의
DEFAULT_ENRICH_MAX_RUNTIME_SECONDS = 900.0
# 로컬 관측 기본 밀리초 표본 간격 정의
DEFAULT_SAMPLE_INTERVAL_MS = 100
# 경합·휘슬 집중 관측 밀리초 표본 간격 정의
BURST_SAMPLE_INTERVAL_MS = 67
# 로컬 관측 최소 밀리초 표본 간격 정의
MIN_SAMPLE_INTERVAL_MS = 50
# 로컬 관측 최대 밀리초 표본 간격 정의
MAX_SAMPLE_INTERVAL_MS = 500
# 휘슬 음향 단서 앞쪽 맥락 여유 시간 정의
WHISTLE_LEAD_MS = 3_000
# 휘슬 음향 단서 뒤쪽 맥락 여유 시간 정의
WHISTLE_TRAIL_MS = 1_500
# 진행률이 같을 때 진행 보고를 다시 보낼 최소 시간 간격 정의
PROGRESS_REPORT_INTERVAL_SECONDS = 5.0
# 프로세스 안 모델 재사용을 보호할 잠금 생성
_MODEL_CACHE_LOCK = threading.Lock()
# 장치와 가중치 경로별 승인 모델 묶음 캐시 생성
_MODEL_CACHE: dict[tuple[Any, ...], Any] = {}
# 장치와 가중치 경로별 승인 검출 모델 단독 캐시 생성
_DETECTOR_CACHE: dict[tuple[Any, ...], Any] = {}
# 그라운드 열점 탐색에서 정밀 관측에 투입할 최대 열점 수 정의
MAX_HOTSPOT_CANDIDATES = 20
# 정밀 관측과 무관하게 클립 근거를 보장할 최상위 낙상 열점 수 상한 정의
MAX_FALL_CLIP_CANDIDATES = 6
# 클립 근거를 보장할 낙상 열점 최소 순위 점수 기준 정의
MIN_FALL_CLIP_SCORE = 6.0
# 열점과 기존 후보 병합 시 허용할 최대 창 길이 정의
MAX_HOTSPOT_MERGE_MS = 12_000
MAX_EDITORIAL_HOTSPOT_MERGE_MS = 18_000
# 음향 휘슬 단서에서 생성·보장할 후보 사유 정의
WHISTLE_REASON = "WHISTLE_CUE"
# 음향 휘슬 단서에서 보장할 최대 후보 수 상한 정의
MAX_WHISTLE_CANDIDATES = 8
# 인접 휘슬 단서를 하나의 구간으로 묶을 최대 간격 정의
WHISTLE_CLUSTER_GAP_MS = 5_000
# 휘슬 후보 구간 앞쪽 맥락 여유 시간 정의
WHISTLE_CAND_LEAD_MS = 5_000
# 휘슬 후보 구간 뒤쪽 맥락 여유 시간 정의
WHISTLE_CAND_TRAIL_MS = 3_000
# 중계 편집 역추적과 리플레이 억제 및 재개 킥 휘슬 사유 정의
EDITORIAL_REASONS = (
    "BROADCAST_VAR_OVERLAY",
    "PENALTY_PRECEDING_PLAY",
    "BROADCAST_REPLAY_ORIGIN",
    "BROADCAST_STOP_PATTERN",
)
REPLAY_SKIP_REASON = "BROADCAST_REPLAY_SKIP"
RESTART_KICK_REASON = "RESTART_KICK_WHISTLE"
STOPPAGE_BEFORE_KICK_MS = 6_000
RESTART_WHISTLE_MAX_OFFSET_MS = 6_000
RESTART_CLOSEUP_LEAD_MS = 2_500
PENALTY_LOOKBACK_MS = 45_000
PENALTY_WINDOW_MS = 14_000
PENALTY_ANCHOR_LEAD_MS = 4_000
MAX_PENALTY_PRECEDING = 3
# VAR 자막 중단 구간을 실제 앞선 반칙·휘슬 라이브 장면으로 역추적하는 기준 정의
VAR_INCIDENT_LOOKBACK_MS = 60_000
VAR_WAIT_REASON = "VAR_WAIT_SCREEN"
VAR_ORIGIN_REASON = "VAR_INCIDENT_ORIGIN"

# 프로세스 안에 보관한 승인 모델 캐시 비움
def cacheReset() -> None:
    # 동시 작업 접근을 막고 모델 캐시 초기화
    with _MODEL_CACHE_LOCK:
        # 보관된 모든 모델 묶음 제거
        _MODEL_CACHE.clear()
        # 보관된 단독 검출 모델 제거
        _DETECTOR_CACHE.clear()

# 환경에서 로컬 관측 범위 설정 확인
def observationScope() -> str:
    # 환경에서 관측 범위를 읽고 기본 후보 구간 한정 사용
    scope = os.environ.get("WORKER_PERCEPTION_SCOPE", "candidates").strip().lower()
    # 허용된 관측 범위 설정인지 확인
    if scope not in ("candidates", "full"):
        # 지원하지 않는 관측 범위 설정 거부
        raise ValueError("WORKER_PERCEPTION_SCOPE_INVALID")
    # 검증한 관측 범위 설정 반환
    return scope

# 환경에서 후보 구간 한정 관측의 최대 누적 밀리초 예산 확인
def windowBudgetMs() -> int | None:
    # 환경 변수가 비어 있으면 기본 60초 예산 사용
    raw = os.environ.get("WORKER_PERCEPTION_MAX_SECONDS", "").strip()
    if not raw:
        return DEFAULT_MAX_WINDOW_SECONDS * 1000
    try:
        seconds = int(raw)
    except ValueError as error:
        raise ValueError("WORKER_PERCEPTION_MAX_SECONDS_INVALID") from error
    # 음수 예산 설정 거부
    if seconds < 0:
        raise ValueError("WORKER_PERCEPTION_MAX_SECONDS_INVALID")
    # 0은 누적 시간 제한 없음으로 해석
    return None if seconds == 0 else seconds * 1000

# 환경에서 2단계 보강 전체 벽시계 시간 상한 초 확인
def enrichRuntimeLimitSeconds() -> float | None:
    raw = os.environ.get("WORKER_ENRICH_MAX_RUNTIME_SECONDS", "").strip()
    if not raw:
        return DEFAULT_ENRICH_MAX_RUNTIME_SECONDS
    try:
        seconds = float(raw)
    except ValueError as error:
        raise ValueError("WORKER_ENRICH_MAX_RUNTIME_SECONDS_INVALID") from error
    if not math.isfinite(seconds) or seconds < 0:
        raise ValueError("WORKER_ENRICH_MAX_RUNTIME_SECONDS_INVALID")
    return None if seconds == 0 else seconds

# 환경에서 로컬 관측 표본 밀리초 간격 설정 확인
def sampleIntervalMs() -> int:
    # 환경 변수가 비어 있으면 기본 100밀리초 간격 사용
    raw = os.environ.get("WORKER_PERCEPTION_INTERVAL_MS", "").strip()
    if not raw:
        return DEFAULT_SAMPLE_INTERVAL_MS
    try:
        interval = int(raw)
    except ValueError as error:
        raise ValueError("WORKER_PERCEPTION_INTERVAL_MS_INVALID") from error
    # 허용 범위 밖의 표본 간격 설정 거부
    if not MIN_SAMPLE_INTERVAL_MS <= interval <= MAX_SAMPLE_INTERVAL_MS:
        raise ValueError("WORKER_PERCEPTION_INTERVAL_MS_INVALID")
    # 검증한 밀리초 표본 간격 반환
    return interval

# 경합·휘슬 후보 구간과 집중 모드 여부에 따른 밀리초 표본 간격 반환
def burstInterval(
    candidate_windows: tuple[tuple[int, int], ...] | None,
    default_ms: int | None = None,
    *,
    burst: bool = False,
) -> int:
    # 기본 표본 간격이 없으면 환경 설정 표본 간격 사용
    base_ms = sampleIntervalMs() if default_ms is None else default_ms
    # 기본 표본 간격의 정수 형식과 허용 범위 확인
    if (
        type(base_ms) is not int
        or not MIN_SAMPLE_INTERVAL_MS <= base_ms <= MAX_SAMPLE_INTERVAL_MS
    ):
        # 허용 범위 밖의 기본 표본 간격 거부
        raise ValueError("WORKER_PERCEPTION_INTERVAL_MS_INVALID")
    # 집중 표본 모드가 켜지고 후보 구간이 있을 때만 15fps 간격 선택
    if burst and candidate_windows:
        # 집중 표본 간격과 기본 간격 중 더 촘촘한 간격 반환
        return min(base_ms, BURST_SAMPLE_INTERVAL_MS)
    # 기본 표본 간격 유지 반환
    return base_ms

# 환경에서 카메라 변환 관측 활성화 여부 확인
def cameraEnabled() -> bool:
    # 환경 변수가 비어 있으면 기본 활성화 상태 사용
    raw = os.environ.get("WORKER_CAMERA_COMPENSATION", "1").strip().lower()
    if not raw or raw in ("1", "true", "yes", "on"):
        return True
    if raw in ("0", "false", "no", "off"):
        return False
    # 지원하지 않는 카메라 보정 설정 거부
    raise ValueError("WORKER_CAMERA_COMPENSATION_INVALID")

# 환경과 실행 장치 기준 역할 모델 CoreML 가속 활성화 여부 확인
def roleCoremlEnabled(device: str) -> bool:
    # 환경 변수가 비어 있으면 macOS MPS 기본 활성화 사용
    raw = os.environ.get("WORKER_ROLE_COREML", "1").strip().lower()
    if not raw or raw in ("1", "true", "yes", "on"):
        return sys.platform == "darwin" and device == "mps"
    if raw in ("0", "false", "no", "off"):
        return False
    # 지원하지 않는 역할 CoreML 설정 거부
    raise ValueError("WORKER_ROLE_COREML_INVALID")

# 환경에서 피치 호모그래피 보정 활성화 여부 확인
def pitchCalibEnabled() -> bool:
    raw = os.environ.get("WORKER_PITCH_CALIB", "1").strip().lower()
    if not raw or raw in ("1", "true", "yes", "on"):
        return True
    if raw in ("0", "false", "no", "off"):
        return False
    raise ValueError("WORKER_PITCH_CALIB_INVALID")

# 음향 단서가 휘슬 계열 단서인지 확인
def whistleCue(cue: Mapping[str, Any]) -> bool:
    kind = cue.get("kind")
    if kind is None:
        return True
    return isinstance(kind, str) and "WHISTLE" in kind.upper()

# 휘슬 음향 단서의 전후 맥락을 포함한 정밀 관측 구간 계산
def whistleSpan(cue: Mapping[str, Any], duration_ms: int) -> tuple[int, int] | None:
    start_raw = cue.get("startMs")
    end_raw = cue.get("endMs")
    if (
        type(start_raw) is not int
        or type(end_raw) is not int
        or start_raw < 0
        or end_raw <= start_raw
        or start_raw >= duration_ms
    ):
        return None
    start = max(0, start_raw - WHISTLE_LEAD_MS)
    end = min(duration_ms, end_raw + WHISTLE_TRAIL_MS)
    return (start, end) if start < end else None

# 음향 입력 구조에서 후보 선별용 소리 단서 목록 추출
def audioInputCues(value: Any) -> Sequence[Mapping[str, Any]] | None:
    if not isinstance(value, Mapping):
        return None
    nested = value.get("observations")
    if not isinstance(nested, Mapping):
        return None
    cues = nested.get("cues")
    if not isinstance(cues, Sequence) or isinstance(cues, (str, bytes)):
        return None
    return cues

# 후보 성격에 맞춰 정밀 관측 대상 핵심 시간 구간 계산
def candidateSpan(
    item: Candidate, duration_ms: int, padding_ms: int
) -> tuple[int, int] | None:
    if item.start_ms >= item.end_ms:
        return None
    # 그라운드 열점 후보는 이미 샷 경계에 정렬된 구간 그대로 사용
    if "PITCH_HOTSPOT" in item.reasons:
        start = max(0, item.start_ms)
        end = min(duration_ms, item.end_ms)
    # 코너킥 재개 장면은 출발 시점 전후 핵심 경합 구간 집중
    elif item.scene_event is not None:
        start = max(0, max(item.start_ms - padding_ms, item.anchor_ms - 1_500))
        end = min(duration_ms, min(item.end_ms + padding_ms, item.anchor_ms + 5_500))
    # 득점 방송 표시 구간은 샷 정렬된 라이브 전개 기준 시각 또는 표시 직전 구간 집중
    elif item.broadcast_cue is not None:
        cue_start = item.broadcast_cue.get("startMs")
        if isinstance(cue_start, int) and item.anchor_ms < cue_start - 2_000:
            start = max(0, max(item.start_ms, item.anchor_ms - 4_000))
            end = min(duration_ms, min(item.end_ms, item.anchor_ms + 3_000))
        else:
            start = max(0, max(item.start_ms, item.anchor_ms - 6_000))
            end = min(duration_ms, min(item.end_ms, item.anchor_ms + 1_000))
    else:
        start = max(0, item.start_ms - padding_ms)
        end = min(duration_ms, item.end_ms + padding_ms)
    return (start, end) if start < end else None

# 그라운드 열점 후보 목록을 기존 후보와 병합
def hotspotCandidates(
    candidates: tuple[Candidate, ...],
    hotspots: Sequence[PitchHotspot],
    duration_ms: int,
    *,
    max_hotspots: int = MAX_HOTSPOT_CANDIDATES,
    max_fall_clips: int = MAX_FALL_CLIP_CANDIDATES,
) -> tuple[Candidate, ...]:
    if not hotspots or duration_ms <= 0:
        return candidates
    result = list(candidates)
    next_index = max((item.index for item in result), default=0) + 1
    fall_clips = 0
    for spot in list(hotspots)[:max_hotspots]:
        start = max(0, min(duration_ms, spot.start_ms))
        end = max(start, min(duration_ms, spot.end_ms))
        if end <= start:
            continue
        anchor = max(start, min(end, spot.peak_ms))
        confidence = round(min(0.99, max(0.30, spot.score / 16.0)), 4)
        extra_reasons = list(spot.reasons)
        # 강한 그라운드 낙상 충돌 열점은 정밀 관측 결과와 별개로 클립 근거 보장
        if (
            "PITCH_HOTSPOT_FALL" in extra_reasons
            and spot.score >= MIN_FALL_CLIP_SCORE
            and fall_clips < max_fall_clips
        ):
            extra_reasons.append(EVIDENCE_REASON)
            fall_clips += 1
        overlap = next(
            (
                index
                for index, item in enumerate(result)
                if item.broadcast_cue is None
                and item.scene_event is None
                and item.end_ms >= start
                and item.start_ms <= end
                and max(item.end_ms, end) - min(item.start_ms, start)
                <= (
                    MAX_EDITORIAL_HOTSPOT_MERGE_MS
                    if editorialRank(item.reasons) is not None
                    else MAX_HOTSPOT_MERGE_MS
                )
            ),
            None,
        )
        if overlap is not None:
            existing = result[overlap]
            merged_start = min(existing.start_ms, start)
            merged_end = max(existing.end_ms, end)
            merged_shots = tuple(dict.fromkeys((*existing.shot_indices, spot.shot_index)))
            result[overlap] = replace(
                existing,
                start_ms=merged_start,
                end_ms=merged_end,
                anchor_ms=max(merged_start, min(merged_end, anchor)),
                confidence=max(existing.confidence, confidence),
                reasons=tuple(dict.fromkeys((*existing.reasons, *extra_reasons))),
                shot_indices=merged_shots,
            )
        else:
            result.append(
                Candidate(
                    next_index,
                    "OTHER",
                    start,
                    end,
                    anchor,
                    confidence,
                    "MEDIUM",
                    tuple(dict.fromkeys(extra_reasons)),
                    (spot.shot_index,),
                )
            )
            next_index += 1
    return tuple(result)

# 후보 목록에서 중계 편집 역추적 최상위 순위 반환
def editorialRank(reasons: Sequence[str]) -> int | None:
    for idx, name in enumerate(EDITORIAL_REASONS):
        if name in reasons:
            return idx
    return None

# 리플레이 샷과 일정 비율 이상 겹치는 구간 여부 확인
def insideReplay(start_ms: int, end_ms: int, shots: Sequence[Shot]) -> bool:
    span = max(1, end_ms - start_ms)
    overlap = sum(
        max(0, min(end_ms, item.end_ms) - max(start_ms, item.start_ms))
        for item in shots
        if item.is_replay is True
    )
    return overlap / span >= 0.70

# 장기 중단 뒤 재개 휘슬을 앞선 라이브 원인 구간으로 역추적 연결
def penaltyPrecedingCandidates(
    candidates: tuple[Candidate, ...],
    audio_cues: Sequence[Mapping[str, Any]] | None,
    shots: Sequence[Shot],
    duration_ms: int,
) -> tuple[Candidate, ...]:
    if not audio_cues or not shots or duration_ms <= 0:
        return candidates
    ordered_shots = sorted(shots, key=lambda item: item.start_ms)
    result = list(candidates)
    next_index = max((item.index for item in result), default=0) + 1
    added = 0
    for cue in audio_cues:
        if not isinstance(cue, Mapping) or not whistleCue(cue):
            continue
        w_ms = cue.get("startMs")
        if type(w_ms) is not int or not 0 <= w_ms <= duration_ms:
            continue
        # 넓은 경기장 샷 초반 재개 휘슬 또는 직전 클로즈업 말미 휘슬만 재개 킥 후보로 인정
        kick_idx = next(
            (
                idx
                for idx, item in enumerate(ordered_shots)
                if getattr(item, "camera_angle", None) == PITCH_WIDE_LABEL
                and item.is_replay is not True
                and (
                    (item.start_ms <= w_ms < item.end_ms and w_ms - item.start_ms <= RESTART_WHISTLE_MAX_OFFSET_MS)
                    or (
                        0 < item.start_ms - w_ms <= RESTART_CLOSEUP_LEAD_MS
                        and idx > 0
                        and getattr(ordered_shots[idx - 1], "camera_angle", None) != PITCH_WIDE_LABEL
                    )
                )
            ),
            None,
        )
        if kick_idx is None:
            continue
        # 킥 휘슬 직전의 연속 비경기장·리플레이 중단 길이 합산
        cursor = kick_idx - 1
        stop_ms = 0
        stop_start = ordered_shots[kick_idx].start_ms
        while cursor >= 0:
            prev_shot = ordered_shots[cursor]
            if (
                getattr(prev_shot, "camera_angle", None) == PITCH_WIDE_LABEL
                and prev_shot.is_replay is not True
            ):
                break
            stop_ms += max(0, prev_shot.end_ms - prev_shot.start_ms)
            stop_start = prev_shot.start_ms
            cursor -= 1
        if stop_ms < STOPPAGE_BEFORE_KICK_MS or cursor < 0:
            continue
        origin = ordered_shots[cursor]
        if (origin.end_ms - origin.start_ms) < 2_500:
            continue
        if stop_start - origin.end_ms > PENALTY_LOOKBACK_MS:
            continue
        kick_shot = ordered_shots[kick_idx]
        # 중단 뒤 킥 휘슬 구간과 겹치는 기존 후보에 재개 킥 표지 부여
        for idx, item in enumerate(result):
            if (
                item.broadcast_cue is None
                and (
                    (item.end_ms >= w_ms - 1_500 and item.start_ms <= w_ms + 3_000)
                    or (item.end_ms >= kick_shot.start_ms and item.start_ms <= kick_shot.end_ms)
                )
                and RESTART_KICK_REASON not in item.reasons
            ):
                result[idx] = replace(
                    item, reasons=tuple(dict.fromkeys((*item.reasons, RESTART_KICK_REASON)))
                )
        # 득점 그래픽 인접 컷 전환은 가짜 장기 중단 원장면으로 역추적하지 않음
        if any(
            item.broadcast_cue is not None
            and item.end_ms >= origin.start_ms - 8_000
            and item.start_ms <= origin.end_ms + 8_000
            for item in result
        ):
            continue
        end = min(duration_ms, origin.end_ms)
        start = max(origin.start_ms, end - PENALTY_WINDOW_MS)
        if end <= start:
            continue
        anchor = max(start, end - PENALTY_ANCHOR_LEAD_MS)
        overlap = next(
            (
                idx
                for idx, item in enumerate(result)
                if item.broadcast_cue is None
                and item.scene_event is None
                and REPLAY_SKIP_REASON not in item.reasons
                and item.end_ms >= start
                and item.start_ms <= end
                and max(item.end_ms, end) - min(item.start_ms, start) <= 20_000
            ),
            None,
        )
        if overlap is not None:
            existing = result[overlap]
            merged_start = min(existing.start_ms, start)
            merged_end = max(existing.end_ms, end)
            result[overlap] = replace(
                existing,
                start_ms=merged_start,
                end_ms=merged_end,
                anchor_ms=max(merged_start, min(merged_end, anchor)),
                confidence=max(existing.confidence, 0.80),
                reasons=tuple(
                    dict.fromkeys((*existing.reasons, "PENALTY_PRECEDING_PLAY", EVIDENCE_REASON))
                ),
                shot_indices=tuple(dict.fromkeys((*existing.shot_indices, origin.index))),
            )
        else:
            if added >= MAX_PENALTY_PRECEDING:
                continue
            result.append(
                Candidate(
                    next_index,
                    "OTHER",
                    start,
                    end,
                    anchor,
                    0.80,
                    "HIGH",
                    ("PENALTY_PRECEDING_PLAY", EVIDENCE_REASON),
                    (origin.index,),
                )
            )
            next_index += 1
            added += 1
    return tuple(result)

# VAR 자막 중단 후보를 앞선 라이브 낙상·경합·휘슬 장면으로 역추적 연결
def varPrecedingCandidates(
    candidates: tuple[Candidate, ...],
    audio_cues: Sequence[Mapping[str, Any]] | None,
    shots: Sequence[Shot],
    duration_ms: int,
) -> tuple[Candidate, ...]:
    if not candidates or duration_ms <= 0:
        return candidates
    ordered_shots = sorted(shots, key=lambda item: item.start_ms)
    result = list(candidates)
    next_index = max((item.index for item in result), default=0) + 1
    var_indices = [
        idx
        for idx, item in enumerate(result)
        if "BROADCAST_VAR_OVERLAY" in item.reasons and VAR_ORIGIN_REASON not in item.reasons
    ]
    for var_idx in var_indices:
        var_cand = result[var_idx]
        min_ms = max(0, var_cand.start_ms - VAR_INCIDENT_LOOKBACK_MS)
        # 중단 직전 비리플레이 넓은 경기장 샷 안의 가장 최근 휘슬 탐색
        whistle_hit: tuple[int, Shot] | None = None
        for cue in audio_cues or ():
            if not isinstance(cue, Mapping) or not whistleCue(cue):
                continue
            w_ms = cue.get("startMs")
            if type(w_ms) is not int or not min_ms <= w_ms <= var_cand.start_ms:
                continue
            shot_hit = next(
                (
                    item
                    for item in ordered_shots
                    if item.start_ms <= w_ms < item.end_ms
                    and getattr(item, "camera_angle", None) == PITCH_WIDE_LABEL
                    and item.is_replay is not True
                    and item.end_ms <= var_cand.start_ms + 2_000
                    and (
                        item.index not in var_cand.shot_indices
                        or w_ms < var_cand.start_ms - 1_500
                    )
                ),
                None,
            )
            if shot_hit is not None and (whistle_hit is None or w_ms > whistle_hit[0]):
                whistle_hit = (w_ms, shot_hit)
        # VAR 중단 이전 45초 내 낙상·경합 열점 후보 탐색
        hotspot_matches: list[int] = []
        for idx, item in enumerate(result):
            if idx == var_idx or REPLAY_SKIP_REASON in item.reasons:
                continue
            if item.broadcast_cue is not None or item.scene_event is not None:
                continue
            if (
                "PITCH_HOTSPOT_FALL" not in item.reasons
                and "PITCH_HOTSPOT_BALL_DUEL" not in item.reasons
            ):
                continue
            if item.end_ms > var_cand.start_ms or var_cand.start_ms - item.end_ms > 45_000:
                continue
            if whistle_hit is not None and item.end_ms > whistle_hit[0] + 1_500:
                continue
            hotspot_matches.append(idx)
        chosen_hotspot = (
            max(hotspot_matches, key=lambda idx: result[idx].end_ms)
            if hotspot_matches
            else None
        )
        if chosen_hotspot is not None:
            existing = result[chosen_hotspot]
            new_end = existing.end_ms
            if whistle_hit is not None:
                w_ms = whistle_hit[0]
                if existing.end_ms < w_ms <= existing.end_ms + 5_000:
                    candidate_end = min(duration_ms, w_ms + 1_000)
                    if candidate_end - existing.start_ms <= 20_000:
                        new_end = candidate_end
            result[chosen_hotspot] = replace(
                existing,
                end_ms=new_end,
                confidence=max(existing.confidence, 0.92),
                reasons=tuple(
                    dict.fromkeys(
                        (*existing.reasons, "BROADCAST_VAR_OVERLAY", VAR_ORIGIN_REASON, EVIDENCE_REASON)
                    )
                ),
            )
            result[var_idx] = replace(
                var_cand,
                reasons=tuple(dict.fromkeys((*var_cand.reasons, VAR_WAIT_REASON))),
            )
        elif whistle_hit is not None:
            w_ms, origin_shot = whistle_hit
            start = max(origin_shot.start_ms, w_ms - PENALTY_WINDOW_MS)
            end = min(duration_ms, min(origin_shot.end_ms, w_ms + 2_000))
            if end > start:
                anchor = max(start, min(end, w_ms - PENALTY_ANCHOR_LEAD_MS))
                result.append(
                    Candidate(
                        next_index,
                        "OTHER",
                        start,
                        end,
                        anchor,
                        0.92,
                        "HIGH",
                        ("BROADCAST_VAR_OVERLAY", VAR_ORIGIN_REASON, EVIDENCE_REASON),
                        (origin_shot.index,),
                    )
                )
                next_index += 1
                result[var_idx] = replace(
                    var_cand,
                    reasons=tuple(dict.fromkeys((*var_cand.reasons, VAR_WAIT_REASON))),
                )
    return tuple(result)

# 시각 후보나 시각 관측과 중첩되는 음향 휘슬 구간만 클립 필수 후보로 보장
def whistleCandidates(
    candidates: tuple[Candidate, ...],
    audio_cues: Sequence[Mapping[str, Any]] | None,
    duration_ms: int,
    shots: tuple[Shot, ...],
    *,
    raw_interactions: Sequence[Mapping[str, Any]] | None = None,
    max_whistles: int = MAX_WHISTLE_CANDIDATES,
) -> tuple[Candidate, ...]:
    if not audio_cues or duration_ms <= 0:
        return candidates
    raw_spans: list[tuple[int, int]] = []
    for cue in audio_cues:
        if not isinstance(cue, Mapping) or not whistleCue(cue):
            continue
        start_val = cue.get("startMs")
        end_val = cue.get("endMs")
        if type(start_val) is not int or type(end_val) is not int or end_val < start_val:
            continue
        raw_spans.append((max(0, start_val), min(duration_ms, end_val)))
    if not raw_spans:
        return candidates
    raw_spans.sort()
    clusters: list[tuple[int, int]] = [raw_spans[0]]
    for start_val, end_val in raw_spans[1:]:
        prev_start, prev_end = clusters[-1]
        if start_val <= prev_end + WHISTLE_CLUSTER_GAP_MS:
            clusters[-1] = (prev_start, max(prev_end, end_val))
        else:
            clusters.append((start_val, end_val))
    visual_spans: list[tuple[int, int]] = []
    for item in raw_interactions or ():
        if not isinstance(item, Mapping):
            continue
        s_val = item.get("startMs")
        e_val = item.get("endMs")
        if type(s_val) is int and type(e_val) is int and 0 <= s_val <= e_val <= duration_ms:
            visual_spans.append((s_val, e_val))
    result = list(candidates)
    next_index = max((item.index for item in result), default=0) + 1
    for cue_start, cue_end in clusters[:max_whistles]:
        win_start = max(0, cue_start - WHISTLE_CAND_LEAD_MS)
        win_end = min(duration_ms, cue_end + WHISTLE_CAND_TRAIL_MS)
        if win_end <= win_start:
            continue
        overlap = next(
            (
                index
                for index, item in enumerate(result)
                if item.broadcast_cue is None
                and item.scene_event is None
                and item.end_ms >= win_start
                and item.start_ms <= win_end
                and max(item.end_ms, win_end) - min(item.start_ms, win_start) <= MAX_WINDOW_MS
            ),
            None,
        )
        if overlap is not None:
            existing = result[overlap]
            merged_start = min(existing.start_ms, win_start)
            merged_end = max(existing.end_ms, win_end)
            result[overlap] = replace(
                existing,
                start_ms=merged_start,
                end_ms=merged_end,
                reasons=tuple(dict.fromkeys((*existing.reasons, WHISTLE_REASON, EVIDENCE_REASON))),
            )
        elif any(v_end >= win_start and v_start <= win_end for v_start, v_end in visual_spans):
            if insideReplay(win_start, win_end, shots):
                continue
            # 음향 단독 후보 생성을 금지하고 시각 관측이 실제로 중첩된 휘슬 구간만 승격
            shot_ids = tuple(
                item.index
                for item in shots
                if item.end_ms >= win_start and item.start_ms <= win_end
            )
            result.append(
                Candidate(
                    next_index,
                    "OTHER",
                    win_start,
                    win_end,
                    cue_start,
                    0.85,
                    "MEDIUM",
                    (WHISTLE_REASON, EVIDENCE_REASON),
                    shot_ids,
                )
            )
            next_index += 1
    return tuple(result)

# 인접하거나 겹치는 구간 목록을 오름차순으로 병합
def mergedSpans(
    spans: list[tuple[int, int]], merge_gap_ms: int
) -> tuple[tuple[int, int], ...]:
    ordered = sorted(spans)
    merged: list[tuple[int, int]] = [ordered[0]]
    for start, end in ordered[1:]:
        previous_start, previous_end = merged[-1]
        if start <= previous_end + merge_gap_ms:
            merged[-1] = (previous_start, max(previous_end, end))
        else:
            merged.append((start, end))
    return tuple(merged)

# 후보 목록에서 우선순위와 예산에 맞춰 정렬하고 병합한 관측 구간 계산
def candidateWindows(
    candidates: tuple[Candidate, ...],
    duration_ms: int,
    *,
    padding_ms: int = WINDOW_PADDING_MS,
    merge_gap_ms: int = WINDOW_MERGE_GAP_MS,
    max_total_ms: int | None = None,
    audio_cues: Sequence[Mapping[str, Any]] | None = None,
    shots: Sequence[Shot] | None = None,
) -> tuple[tuple[int, int], ...] | None:
    # 후보와 음향 단서가 없거나 영상 길이가 유효하지 않으면 전체 관측으로 위임
    if (not candidates and not audio_cues) or duration_ms <= 0:
        # 한정할 후보 구간이 없음을 반환
        return None
    # 넓은 경기장 샷과 시각 후보 범위를 색인해 휘슬 우선순위 판별
    pitch_spans = tuple(
        (item.start_ms, item.end_ms)
        for item in (shots or ())
        if getattr(item, "camera_angle", None) == PITCH_WIDE_LABEL
    )
    cand_spans = tuple(
        (item.start_ms, item.end_ms)
        for item in candidates
        if item.end_ms >= item.start_ms
    )
    restart_spans = tuple(
        (item.start_ms, item.end_ms)
        for item in candidates
        if RESTART_KICK_REASON in item.reasons
    )
    whistle_items: list[tuple[int, int, int, tuple[int, int]]] = []
    if audio_cues:
        for index, cue in enumerate(audio_cues):
            if not isinstance(cue, Mapping) or not whistleCue(cue):
                continue
            span = whistleSpan(cue, duration_ms)
            if span is None:
                continue
            if insideReplay(span[0], span[1], shots or ()):
                continue
            on_pitch = any(end >= span[0] and start <= span[1] for start, end in pitch_spans)
            near_cand = any(end >= span[0] and start <= span[1] for start, end in cand_spans)
            is_restart = any(end >= span[0] and start <= span[1] for start, end in restart_spans)
            if is_restart:
                rank = 2
            elif on_pitch or near_cand:
                rank = 0
            elif not pitch_spans:
                rank = 1
            else:
                rank = 2
            whistle_items.append((rank, span[0], index, span))
    whistle_items.sort(key=lambda entry: (entry[0], entry[1], entry[2]))
    whistle_budget_ms = (
        int(max_total_ms * 0.60) if max_total_ms is not None and max_total_ms > 0 else None
    )
    whistle_spans = tuple(entry[3] for entry in whistle_items if entry[0] < 2)
    # 뒷받침 근거가 있는 편집 역추적만 최우선 배정하고 최소 40퍼센트는 낙상·충돌 열점 몫 보장
    prioritized: list[tuple[tuple[int, float, int, int], tuple[int, int]]] = []
    editorial_ms = 0
    core_ed_assigned = False
    for item in candidates:
        span = candidateSpan(item, duration_ms, padding_ms)
        if span is None:
            continue
        ed_rank = editorialRank(item.reasons)
        span_ms = span[1] - span[0]
        is_var_wait = VAR_WAIT_REASON in item.reasons
        is_core_ed = (
            ("BROADCAST_VAR_OVERLAY" in item.reasons and not is_var_wait)
            or "PENALTY_PRECEDING_PLAY" in item.reasons
        )
        corroborated_ed = is_core_ed or (
            ed_rank is not None
            and (
                WHISTLE_REASON in item.reasons
                or "PITCH_HOTSPOT_FALL" in item.reasons
                or "PITCH_HOTSPOT_BALL_DUEL" in item.reasons
                or any(end >= span[0] and start <= span[1] for start, end in whistle_spans)
            )
        )
        if (REPLAY_SKIP_REASON in item.reasons and "BROADCAST_VAR_OVERLAY" not in item.reasons) or is_var_wait:
            tier = 4
            sub_rank = float(item.index)
        elif ed_rank is not None and corroborated_ed:
            within_ed_budget = (
                whistle_budget_ms is None
                or (is_core_ed and not core_ed_assigned)
                or editorial_ms + span_ms <= whistle_budget_ms
            )
            if within_ed_budget:
                tier = 0
                sub_rank = float(ed_rank)
                editorial_ms += span_ms
                if is_core_ed:
                    core_ed_assigned = True
            else:
                tier = 2
                sub_rank = float(ed_rank)
        elif "PITCH_HOTSPOT_FALL" in item.reasons or "PITCH_HOTSPOT_BALL_DUEL" in item.reasons:
            tier = 1
            sub_rank = -item.confidence
        elif (
            ed_rank is not None
            or "PITCH_HOTSPOT" in item.reasons
            or item.scene_event is not None
            or item.broadcast_cue is not None
        ):
            tier = 2
            sub_rank = -item.confidence
        else:
            tier = 3
            sub_rank = -item.confidence
        prioritized.append(((tier, sub_rank, item.start_ms, item.index), span))
    tier0_count = 0
    tier0_ms = editorial_ms
    for rank, start_ms, index, span in whistle_items:
        span_ms = span[1] - span[0]
        within_count = tier0_count < MAX_WHISTLE_CANDIDATES
        within_budget = (
            whistle_budget_ms is None
            or (tier0_count == 0 and editorial_ms == 0)
            or tier0_ms + span_ms <= whistle_budget_ms
        )
        if rank < 2 and within_count and within_budget:
            prioritized.append(((0, 10.0 + float(rank), start_ms, index), span))
            tier0_count += 1
            tier0_ms += span_ms
        else:
            prioritized.append(((4, float(rank), start_ms, index), span))
    prioritized.sort(key=lambda entry: entry[0])
    # 예산 내에서 우선 후보 구간을 선택하며 병합
    selected: list[tuple[int, int]] = []
    for _, span in prioritized:
        trial = mergedSpans([*selected, span], merge_gap_ms)
        total_ms = sum(end - start for start, end in trial)
        if max_total_ms is not None and selected and total_ms > max_total_ms:
            continue
        selected.append(span)
    # 유효한 구간이 없으면 한정하지 않음
    if not selected:
        # 한정할 후보 구간이 없음을 반환
        return None
    # 정렬과 병합이 끝난 불변 구간 목록 반환
    return mergedSpans(selected, merge_gap_ms)

# 환경 설정 장치에서 승인 검출 모델 단일 인스턴스 조회와 캐시 보관
def cachedDetector(
    device: str,
    *,
    check_cancelled: Callable[[], None] | None = None,
) -> Any:
    # 영상 검증과 일반 단위 테스트에서 검출 모델 불러오기 분리
    try:
        from replay_perception.assets import directory as detectorDirectory
        from replay_perception.detector import RtdetrDetector
    except ImportError as error:
        raise RuntimeError("WORKER_MODEL_RUNTIME_UNAVAILABLE") from error
    detector_path = Path(detectorDirectory()).expanduser().resolve(strict=False)
    key = (device, str(detector_path), RtdetrDetector)
    with _MODEL_CACHE_LOCK:
        cached = _DETECTOR_CACHE.get(key)
    if cached is not None:
        return cached
    if check_cancelled is not None:
        check_cancelled()
    loaded = RtdetrDetector(detector_path, device=device)
    with _MODEL_CACHE_LOCK:
        return _DETECTOR_CACHE.setdefault(key, loaded)

# 승인 검출 모델 단독 재사용으로 넓은 경기장 샷 열점 탐색 실행
def localHotspots(
    source: Path,
    metadata: VideoMetadata,
    shots: tuple[Shot, ...],
    *,
    audio_cues: Sequence[Mapping[str, Any]] | None = None,
    check_cancelled: Callable[[], None] | None = None,
    progress: Callable[[int, int], None] | None = None,
) -> tuple[PitchHotspot, ...]:
    device = os.environ.get("WORKER_PERCEPTION_DEVICE", "cpu")
    if device not in ("cpu", "mps"):
        raise ValueError("WORKER_PERCEPTION_DEVICE_INVALID")
    detector = cachedDetector(device, check_cancelled=check_cancelled)
    return pitchHotspots(
        source,
        metadata,
        shots,
        detector,
        audio_cues=audio_cues,
        check_cancelled=check_cancelled,
        progress=progress,
    )

# 승인된 로컬 모델의 비공개 시각·음향 관측 생성
def localScan(
    source: Path,
    output: Path,
    *,
    duration_ms: int,
    windows: tuple[tuple[int, int], ...] | None = None,
    progress=None,
    check_cancelled=None,
    audio_input=None,
    burst: bool = False,
    track_observer=None,
    max_runtime_seconds: float | None = None,
) -> dict[str, Any]:
    # 영상 검증과 일반 단위 테스트에서 모델 불러오기 분리
    try:
        from replay_perception.detector import RtdetrDetector
        from replay_perception.assets import directory as detectorDirectory
        from replay_perception.weights import directory as observerDirectory
        from replay_perception.operational import ObserverModels, observations
        from replay_perception.pose import VitPoseEstimator
        from replay_perception.roles import YoloRoleDetector
    # 승인된 로컬 모델 실행 의존성 누락 처리
    except ImportError as error:
        # 모델 실행 불가 상태를 관측 없음과 구별해 알림
        raise RuntimeError("WORKER_MODEL_RUNTIME_UNAVAILABLE") from error
    # 피치 보정 모듈은 선택 확장이므로 대역 시험과 호환되도록 분리 조회
    try:
        from replay_perception.pitch import PitchCalibrator
    except ImportError:
        PitchCalibrator = None
    # 환경에서 실행 장치를 읽고 기본 중앙처리장치 사용
    device = os.environ.get("WORKER_PERCEPTION_DEVICE", "cpu")
    # 승인된 로컬 실행 장치인지 확인
    if device not in ("cpu", "mps"):
        # 지원하지 않는 실행 장치 거부
        raise ValueError("WORKER_PERCEPTION_DEVICE_INVALID")
    # 환경과 집중 표본 여부에 따른 표본 간격과 카메라·피치 관측 활성화 설정 확인
    interval_ms = burstInterval(windows, burst=burst)
    camera_active = cameraEnabled()
    role_coreml = roleCoremlEnabled(device)
    pitch_active = pitchCalibEnabled()

    # 작업 취소 여부 확인
    def checkpoint():
        # 호출자가 제공한 취소 검사 존재 여부 확인
        if check_cancelled is not None:
            # 작업 취소 요청이 있으면 다음 처리 진행 중단
            check_cancelled()
    # 승인 모델의 고정 캐시 경로 확인
    detector_path = Path(detectorDirectory()).expanduser().resolve(strict=False)
    role_path = Path(observerDirectory("role")).expanduser().resolve(strict=False)
    pose_path = Path(observerDirectory("pose")).expanduser().resolve(strict=False)
    pitch_path = (
        Path(observerDirectory("pitch")).expanduser().resolve(strict=False)
        if pitch_active and PitchCalibrator is not None
        else None
    )
    pitch_ready = (
        pitch_path is not None
        and (pitch_path / "SV_kp").is_file()
        and (pitch_path / "SV_lines").is_file()
    )
    # 장치와 경로 및 구현 클래스 기준의 캐시 키 생성
    cache_key = (
        device,
        role_coreml,
        pitch_ready,
        str(detector_path),
        str(role_path),
        str(pose_path),
        str(pitch_path) if pitch_ready else "",
        RtdetrDetector,
        YoloRoleDetector,
        VitPoseEstimator,
        PitchCalibrator if pitch_ready else None,
    )
    # 프로세스에 적재된 동일 모델 묶음 존재 여부 확인
    with _MODEL_CACHE_LOCK:
        models = _MODEL_CACHE.get(cache_key)
    # 캐시에 없는 경우에만 승인 모델 적재 및 보관
    if models is None:
        # 비용이 큰 다음 모델 적재 전에 취소 여부 확인
        checkpoint()
        # 검출 전용 검증 경로에서 캐시된 사람·공 검출 모델 재사용
        det_key = (device, str(detector_path), RtdetrDetector)
        with _MODEL_CACHE_LOCK:
            detector = _DETECTOR_CACHE.get(det_key)
        if detector is None:
            detector = RtdetrDetector(detector_path, device=device)
            with _MODEL_CACHE_LOCK:
                detector = _DETECTOR_CACHE.setdefault(det_key, detector)
        # 비용이 큰 다음 모델 적재 전에 취소 여부 확인
        checkpoint()
        # 역할 전용 검증 경로에서 선수·심판 역할 관측 모델 생성
        role = (
            YoloRoleDetector(role_path, device=device, coreml=True)
            if role_coreml
            else YoloRoleDetector(role_path, device=device)
        )
        # 비용이 큰 다음 모델 적재 전에 취소 여부 확인
        checkpoint()
        # 자세 전용 검증 경로에서 관절 관측 모델 생성
        pose = VitPoseEstimator(pose_path, device=device)
        # 로컬 피치 가중치가 준비된 경우에만 선택 피치 보정 모델 적재
        pitch_model = None
        if pitch_ready and pitch_path is not None and PitchCalibrator is not None:
            checkpoint()
            pitch_model = PitchCalibrator(pitch_path, device=device)
        # 적재한 승인 모델 묶음 생성
        loaded = (
            ObserverModels(detector, role, pose, pitch=pitch_model)
            if pitch_model is not None
            else ObserverModels(detector, role, pose)
        )
        # 다음 작업에서 재사용하도록 캐시에 보존
        with _MODEL_CACHE_LOCK:
            models = _MODEL_CACHE.setdefault(cache_key, loaded)
    # 관측 시작 전에 취소 여부 확인
    checkpoint()
    # 카메라 보정 관측 활성화 시 표본 단위 화면 정합 어댑터 생성
    frame_observer = CameraAdapter().update if camera_active else None
    obs_kwargs: dict[str, Any] = {
        "duration_ms": duration_ms,
        "windows": windows,
        "progress": progress,
        "check_cancelled": check_cancelled,
        "audio_input": audio_input,
        "sample_interval_ms": interval_ms,
        "frame_observer": frame_observer,
        # 넘어지는 선수의 역할 이월과 쌍 잔류 관측 사용
        "carry": True,
    }
    if track_observer is not None:
        obs_kwargs["track_observer"] = track_observer
    if max_runtime_seconds is not None:
        obs_kwargs["max_runtime_seconds"] = max_runtime_seconds
    # 승인된 세 모델로 원본 시간축의 비공개 관측 실행 결과 반환
    return observations(source, output, models, **obs_kwargs)

# 관측 요약의 후보와 비공개 증거 참조 변환
def adaptation(
    raw: dict[str, Any],
    root: Path,
    metadata: VideoMetadata,
    candidates: tuple[Candidate, ...],
    shots: tuple[Shot, ...],
) -> PerceptionOutput:
    # 산출물 경계 검사에 사용할 출력 경로 정규화
    root = Path(root).resolve()
    # 원본 관측 참조를 변경하지 않도록 산출물 정보 복사
    artifact = dict(raw["artifact"])
    # 관측 파일의 실제 절대 경로 확인
    path = Path(artifact["path"]).resolve()
    # 파일이 출력 경계 안에 실제로 존재하는지 확인
    if not path.is_relative_to(root) or not path.is_file():
        # 외부 경로 또는 누락된 관측 파일 참조 거부
        raise ValueError("PERCEPTION_ARTIFACT_PATH_INVALID")
    # 전송 가능한 출력 폴더 기준 상대 경로로 변환
    artifact["path"] = path.relative_to(root).as_posix()
    # 요약 제한사항을 원본과 독립적으로 갱신할 복사본 생성
    summary = deepcopy(raw["summary"])
    # 음향 결합 자료 판본의 필수 항목 처리
    if raw["schemaVersion"] == "perception-run-v2":
        # 음향 결합 결과에 음향 관측 사전이 존재하는지 확인
        if not isinstance(raw.get("audio"), dict):
            # 필수 음향 자료가 누락된 결합 관측 거부
            raise ValueError("PERCEPTION_AUDIO_REQUIRED")
        # 영상과 음향 관측이 같은 원본을 가리키는지 확인
        if raw["audio"].get("sourceSha256") != raw["sourceSha256"]:
            # 서로 다른 원본의 시각·음향 결합 거부
            raise ValueError("PERCEPTION_AUDIO_SOURCE_MISMATCH")
    # 기존 변화 후보를 보존한 채 확장할 가변 목록 생성
    result = list(candidates)
    # 규정 사실이 아닌 관측 사건 요약 목록 생성
    incidents = []
    # 기존 후보 번호와 충돌하지 않는 다음 번호 계산
    next_index = max((item.index for item in candidates), default=-1) + 1
    # 이번 관측으로 새로 생성한 후보 수 초기화
    created = 0
    # 관측 사건 식별자 중복 검사 집합 생성
    identifiers = set()

    # 요약 누락 표시와 제외 사유 기록
    def omission(reason: str) -> None:
        # 상한 때문에 요약 일부가 생략되었음을 기록
        summary["truncated"] = True
        # 같은 요약 생략 사유 중복 여부 확인
        if reason not in summary["reasons"]:
            # 새 요약 생략 사유 추가
            summary["reasons"].append(reason)

    # 의미 연결과 지속된 심판 신호 및 화면 근접 구간 순서로 검토
    values = [
        *raw["links"],
        *raw["observations"],
        *(
            item
            for item in raw["interactions"]
            if item["supportFrameCount"] >= 3 and item["endMs"] - item["startMs"] >= 200
        ),
    ]
    # 우선순위가 정해진 관측 사건을 후보 증거 구간에 연결
    for item in values:
        # 관측 사건 식별자가 이미 사용되었는지 확인
        if item["id"] in identifiers:
            # 중복 식별자로 인한 사건 혼합 거부
            raise ValueError("PERCEPTION_INCIDENT_ID_DUPLICATE")
        # 검사한 사건 식별자 보존
        identifiers.add(item["id"])
        # 관측 사건 요약 개수 상한 확인
        if len(incidents) >= MAX_INCIDENTS:
            # 개수 상한으로 보존하지 못한 요약의 제한 사유 기록
            omission("INCIDENT_SUMMARY_LIMIT")
            # 상한 또는 구간 제한을 넘긴 관측 요약 건너뜀
            continue
        # 관측 사건의 원본 시작·종료 시각 읽음
        start, end = item["startMs"], item["endMs"]
        # 관측 구간이 원본 안의 정수 시각이며 연속 구간 번호가 유효한지 확인
        if (
            type(start) is not int
            or type(end) is not int
            or not 0 <= start < end <= metadata.duration_ms
            or type(item["continuityId"]) is not int
            or item["continuityId"] < 0
        ):
            # 원본 범위 밖 시간 또는 잘못된 연속 구간 식별자 거부
            raise ValueError("PERCEPTION_INTERVAL_INVALID")
        # 관측 전후 맥락을 포함하되 원본 길이를 넘지 않는 증거 구간 계산
        window_start, window_end = max(0, start - 1500), min(metadata.duration_ms, end + 3000)
        # 증거 구간 길이가 허용 상한을 초과하는지 확인
        if window_end - window_start > MAX_WINDOW_MS:
            # 긴 관측 구간을 임의 절단하지 않고 생략 사유 기록
            omission("OBSERVATION_WINDOW_TOO_LONG")
            # 상한 또는 구간 제한을 넘긴 관측 요약 건너뜀
            continue
        # 새 관측 구간과 합쳐도 길이 상한을 지키는 기존 후보 탐색
        overlapping = [
            index
            for index, candidate in enumerate(result)
            if candidate.end_ms >= window_start
            and candidate.start_ms <= window_end
            and max(candidate.end_ms, window_end) - min(candidate.start_ms, window_start)
            <= MAX_WINDOW_MS
        ]
        # 재사용할 수 있는 기존 증거 후보 존재 여부 확인
        if overlapping:
            # 조건을 만족하는 첫 기존 후보 위치 선택
            position = overlapping[0]
            # 확장 대상 기존 후보 읽음
            candidate = result[position]
            # 후보 점수와 종류를 유지하며 증거 시간 범위와 사유 확장
            candidate = replace(
                candidate,
                start_ms=min(candidate.start_ms, window_start),
                end_ms=max(candidate.end_ms, window_end),
                reasons=tuple(dict.fromkeys((*candidate.reasons, EVIDENCE_REASON))),
            )
            # 기존 후보 위치에 확장 결과 반영
            result[position] = candidate
        else:
            # 모델 관측으로 새로 생성할 후보 수 상한 확인
            if created >= MAX_NEW_CANDIDATES:
                # 개수 상한으로 보존하지 못한 요약의 제한 사유 기록
                omission("INCIDENT_SUMMARY_LIMIT")
                # 상한 또는 구간 제한을 넘긴 관측 요약 건너뜀
                continue
            # 검증되지 않은 관측 근거를 보존할 중립 후보 생성
            candidate = Candidate(
                next_index,
                "OTHER",
                window_start,
                window_end,
                start,
                0.0,
                "LOW",
                (EVIDENCE_REASON, "UNVERIFIED_MODEL_OBSERVATION"),
                (),
            )
            # 새 관측 증거 후보를 기존 후보 목록에 추가
            result.append(candidate)
            # 다음 새 후보를 위한 식별 번호 증가
            next_index += 1
            # 관측에서 새로 생성한 후보 수 누적
            created += 1
        # 후보 참조와 미검증 사실 상태를 포함한 관측 사건 추가
        incidents.append(
            {
                "id": item["id"],
                "candidateIndex": candidate.index,
                "continuityId": item["continuityId"],
                "startMs": start,
                "endMs": end,
                "evidenceIndices": [],
                "officialRole": item.get("officialRole", "UNKNOWN"),
                "signal": item.get("signalKind", "UNKNOWN"),
                # 근접·모델 관측을 실제 접촉 사실로 승격하지 않음
                "contact": "UNVERIFIED",
                # 심판 신호 가설을 선언된 원심으로 확정하지 않음
                "originalDecision": "UNKNOWN",
                # 재개 방식의 규정 사실 승인 전 상태 보존
                "restart": "UNVERIFIED",
                "reasons": list(item["reasons"]),
            }
        )
    # 관측으로 확장된 모든 후보의 샷 중첩 관계 재계산
    result = [
        replace(
            item,
            shot_indices=tuple(
                shot.index
                for shot in shots
                if shot.end_ms >= item.start_ms and shot.start_ms <= item.end_ms
            ),
        )
        for item in result
    ]
    # 원본 식별·처리 범위·모델 출처를 독립된 전송 자료로 복사
    perception = {
        key: deepcopy(raw[key])
        for key in ("schemaVersion", "sourceSha256", "processingStatus", "coverage", "models")
    }
    # 정규화된 파일 참조와 제한사항 및 후보 연결 결과 결합
    perception.update(artifact=artifact, summary=summary, incidents=incidents)
    # 음향 결합 자료 판본의 필수 항목 처리
    if raw["schemaVersion"] == "perception-run-v2":
        # 음향 결합 판본의 원시 음향 관측 보존
        perception["audio"] = deepcopy(raw["audio"])
    # 변경된 후보와 별도의 관측 근거를 함께 반환
    return PerceptionOutput(tuple(result), perception)

# 확장된 후보 구간의 원시 추적 요약 재계산
def trackingSync(
    root: Path,
    result: PerceptionOutput,
    check_cancelled=None,
    *,
    memory_trace: tuple[tuple[tuple[int, bool, bool, int | None], ...], bool, str] | None = None,
) -> PerceptionOutput:
    # 동일 작업에서 전달된 메모리 추적 표본이 있으면 디스크 재읽기 없이 출처 검증 후 재집계
    if memory_trace is not None:
        points, complete, trace_sha256 = memory_trace
        if trace_sha256 != result.perception["sourceSha256"]:
            raise ValueError("TRACKING_SOURCE_MISMATCH")
        candidates = pointSummaries(points, result.candidates, complete)
        return PerceptionOutput(candidates, result.perception)
    # 모델 관측으로 확장된 새 후보 구간에 맞춰 전체 원본 표본 재집계
    root = Path(root).resolve()
    # 후보 재집계에 필요한 추적 요약과 원시 표본 경로 생성
    summary_path, trace_path = (
        root / "tracking/context-summary.json",
        root / "tracking/context.jsonl",
    )
    # 추적을 실행하지 않아 두 근거 파일이 모두 없는지 확인
    if not summary_path.exists() and not trace_path.exists():
        # 누락 사유를 독립적으로 추가할 관측 결과 복사
        perception = deepcopy(result.perception)
        # 추적 근거 누락 사유 중복 여부 확인
        if "TRACKING_TRACE_UNAVAILABLE" not in perception["summary"]["reasons"]:
            # 추적 없음이 움직임 없음으로 해석되지 않도록 누락 기록
            perception["summary"]["reasons"].append("TRACKING_TRACE_UNAVAILABLE")
        # 사용할 수 없는 추적 요약을 제거한 후보와 관측 반환
        return PerceptionOutput(
            tuple(replace(item, tracking=None) for item in result.candidates), perception
        )
    # 두 추적 파일이 모두 출력 경계 안의 실제 파일인지 확인
    if any(
        not path.resolve().is_relative_to(root) or not path.is_file()
        for path in (summary_path, trace_path)
    ):
        # 출력 경계 밖 또는 불완전한 추적 파일 쌍 거부
        raise ValueError("TRACKING_TRACE_PATH_INVALID")
    # 추적 요약과 원시 표본 파일이 각 크기 상한을 지키는지 확인
    if (
        summary_path.stat().st_size > 8 * 1024 * 1024
        or trace_path.stat().st_size > 512 * 1024 * 1024
    ):
        # 원시 추적 읽기의 전체 용량 상한 초과로 중단
        raise ValueError("TRACKING_TRACE_SIZE_LIMIT")
    # 저장된 추적 요약과 원본 출처 읽음
    summary = json.loads(summary_path.read_text(encoding="utf-8"))
    # 추적과 모델 관측이 같은 원본 영상인지 확인
    if summary.get("source_sha256") != result.perception["sourceSha256"]:
        # 다른 영상의 추적 자료 재사용 거부
        raise ValueError("TRACKING_SOURCE_MISMATCH")
    # 원시 추적 파일을 한 줄씩 읽는 스트림 열기
    with trace_path.open(encoding="utf-8") as stream:

        # 보존된 원시 관측의 후보 추적 표본 읽음
        def rows():
            # 취소 검사 주기를 위한 읽은 표본 수 초기화
            count = 0
            # 실제로 읽은 원시 자료의 누적 바이트 수 초기화
            actual_bytes = 0
            # 행 상한 초과 여부를 확인할 수 있는 크기까지만 읽음
            while line := stream.readline(8 * 1024 * 1024 + 1):
                # 문자 수 대신 실제 인코딩 바이트 수 계산
                size = len(line.encode("utf-8"))
                # 읽은 자료의 총 바이트 수 누적
                actual_bytes += size
                # 원시 표본 한 행의 크기 상한 확인
                if size > 8 * 1024 * 1024:
                    # 지나치게 큰 원시 표본 행 거부
                    raise ValueError("TRACKING_TRACE_ROW_LIMIT")
                # 읽는 도중 전체 자료 크기 상한 재확인
                if actual_bytes > 512 * 1024 * 1024:
                    # 원시 추적 읽기의 전체 용량 상한 초과로 중단
                    raise ValueError("TRACKING_TRACE_SIZE_LIMIT")
                # 대량 표본 처리 중 일정 주기로 취소 요청 확인
                if check_cancelled is not None and count % 256 == 0:
                    # 작업 취소 요청이 있으면 다음 처리 진행 중단
                    check_cancelled()
                # 읽은 표본 수 증가
                count += 1
                # 현재 원시 표본을 파싱해 재집계기에 순차 전달
                yield json.loads(line)
        # 확장된 후보 시간 구간과 전체 추적 표본의 대응 재집계
        candidates = summaries(
            rows(), result.candidates, summary.get("coverage_status") == "MATCHES_METADATA"
        )
    # 재집계된 후보와 기존 모델 관측 반환
    return PerceptionOutput(candidates, result.perception)


class PerceptionAdapter:

    # 초기 상태와 입력 계약 구성
    def __init__(
        self,
        *,
        progress: Callable[[str, int, str], None] | None = None,
        check_cancelled: Callable[[], None] | None = None,
        observe=None,
        audio_enabled: bool = False,
        observe_audio=None,
        scope: str | None = None,
        audio_provider: Callable[[Path, VideoMetadata], dict[str, Any]] | None = None,
        trace_provider: Callable[[], tuple[tuple[tuple[int, bool, bool, int | None], ...], bool, str] | None] | None = None,
        preserve_existing_tracking: bool = False,
        hotspot_scan: Callable[..., tuple[PitchHotspot, ...]] | None = None,
        max_runtime_seconds: float | None = None,
        runtime_started: float | None = None,
    ) -> None:
        # 외부 작업 진행 알림 함수 보존
        self.progress = progress
        # 외부 작업 취소 검사 함수 보존
        self.check_cancelled = check_cancelled
        # 주입된 관측기 또는 승인된 로컬 관측기 선택
        self.observationRun = observe or localScan
        # 시각·음향 결합 실행 여부 보존
        self.audio_enabled = audio_enabled
        # 주입된 음향 관측기 또는 원본 음향 관측기 선택
        self.observe_audio = observe_audio or source_audio_observations
        # 명시적 관측 범위 설정 보존
        self.scope = scope
        # 백그라운드 선행 음향 관측 결과 공급자 보존
        self.audio_provider = audio_provider
        # 단일 시각 스캔의 메모리 추적 표본 공급자 보존
        self.trace_provider = trace_provider
        # 2단계 보강에서 1단계 추적 요약을 유지할지 여부 보존
        self.preserve_existing_tracking = preserve_existing_tracking
        # 주입된 그라운드 열점 탐색기 보존
        self.hotspot_scan = hotspot_scan
        # 2단계 전체 벽시계 실행 상한과 시작 시각 보존
        self.max_runtime_seconds = max_runtime_seconds
        self.runtime_started = runtime_started
        # 음향 결합 여부에 맞는 파이프라인 판본 선택
        self.pipeline_version = (
            AV_OBSERVER_PIPELINE_VERSION if audio_enabled else LOCAL_OBSERVER_PIPELINE_VERSION
        )

    # 승인된 로컬 관측 실행과 후보·비공개 근거 결합
    def __call__(self, source, root, metadata, candidates, shots) -> PerceptionOutput:
        # 직전 보고 진행률과 보고 시각 초기화
        last_percent: int | None = None
        last_reported = 0.0

        # 현재 단계와 처리량 전달
        def progress(value):
            nonlocal last_percent, last_reported
            # 외부 진행률 수신 함수 존재 여부 확인
            if self.progress is not None:
                # 처리 표본 수와 예상 표본 수 읽음
                processed = value["processedSamples"]
                expected = max(1, value["expectedSamples"])
                # 전체 작업의 관측 단계 구간에 표본 처리 비율 배정
                percent = 30 + min(58, int(58 * processed / expected))
                # 마지막 보고 시각과 비교할 현재 단조 시각 계산
                now = time.monotonic()
                # 진행률 변화나 일정 시간 경과 또는 완료 표본에서만 보고 전송
                if (
                    last_percent is None
                    or percent != last_percent
                    or processed >= expected
                    or now - last_reported >= PROGRESS_REPORT_INTERVAL_SECONDS
                ):
                    # 마지막 보고 진행률과 시각 갱신
                    last_percent = percent
                    last_reported = now
                    # 관측 표본 처리 진행률 전달
                    self.progress("EXTRACTING_FACTS", percent, "local-observer-processing")
        # 적용할 관측 범위 설정 결정
        active_scope = observationScope() if self.scope is None else self.scope
        # 허용된 관측 범위 설정인지 확인
        if active_scope not in ("candidates", "full"):
            # 지원하지 않는 관측 범위 설정 거부
            raise ValueError("WORKER_PERCEPTION_SCOPE_INVALID")
        # 후보 구간 한정 모드이면 누적 시간 예산 설정 먼저 확인
        budget_ms = windowBudgetMs() if active_scope == "candidates" else None
        # 원본 길이와 진행·취소 함수를 관측 실행 인자로 구성
        kwargs: dict[str, Any] = {
            "duration_ms": metadata.duration_ms,
            "progress": progress,
            "check_cancelled": self.check_cancelled,
        }
        # 후보 선별에 활용할 음향 단서 초기화
        audio_cues: Sequence[Mapping[str, Any]] | None = None
        # 음향 결합 실행이 활성화된 경우에만 음향 계약 처리
        if self.audio_enabled:
            # 외부 진행률 수신 함수 존재 여부 확인
            if self.progress is not None:
                # 원본 음향 관측 시작 상태 전달
                self.progress("EXTRACTING_FACTS", 28, "source-audio-observation")
            # 선행 백그라운드 음향 결과가 있으면 합류하고 없으면 동기 수집
            kwargs["audio_input"] = (
                self.audio_provider(Path(source), metadata)
                if self.audio_provider is not None
                else self.observe_audio(
                    Path(source), duration_ms=metadata.duration_ms, check_cancelled=self.check_cancelled
                )
            )
            audio_cues = audioInputCues(kwargs["audio_input"])
        # 2단계 보강에서 변경되지 않은 1단계 후보의 추적 요약 보존용 원래 구간 기록
        original_spans = {item.index: (item.start_ms, item.end_ms) for item in candidates}
        # 후보 구간 한정 모드이면 그라운드 열점 탐색 뒤 예산 안에서 병합된 후보 구간 계산
        if active_scope == "candidates":
            scanner = (
                self.hotspot_scan
                if self.hotspot_scan is not None
                else (localHotspots if self.observationRun is localScan else None)
            )
            if scanner is not None and shots:
                if self.progress is not None:
                    self.progress("EXTRACTING_FACTS", 29, "pitch-hotspot-scan")
                hotspots = scanner(
                    Path(source),
                    metadata,
                    shots,
                    audio_cues=audio_cues,
                    check_cancelled=self.check_cancelled,
                )
                candidates = hotspotCandidates(candidates, hotspots, metadata.duration_ms)
            candidates = penaltyPrecedingCandidates(
                candidates, audio_cues, shots or (), metadata.duration_ms
            )
            candidates = varPrecedingCandidates(
                candidates, audio_cues, shots or (), metadata.duration_ms
            )
            windows = candidateWindows(
                candidates,
                metadata.duration_ms,
                max_total_ms=budget_ms,
                audio_cues=audio_cues,
                shots=shots,
            )
            # 유효한 후보 구간이 있을 때만 한정 구간 전달
            if windows is not None:
                kwargs["windows"] = windows
        # 전체 2단계 실행 예산에서 앞선 음향·열점 소요 시간을 차감해 전달
        if self.max_runtime_seconds is not None and self.runtime_started is not None:
            elapsed = max(0.0, time.monotonic() - self.runtime_started)
            remaining = self.max_runtime_seconds - elapsed
            if remaining <= 0:
                raise ValueError("OBSERVATION_RUNTIME_LIMIT")
            kwargs["max_runtime_seconds"] = remaining
        # 기본 로컬 관측 경로에서만 2단계 추적 조각 팀 색상 수집기 연결
        team_tracker = TeamTracker() if self.observationRun is localScan else None
        if team_tracker is not None:
            kwargs["track_observer"] = team_tracker.observe
        # 관측 전용 하위 경로에 원시 모델·음향 관측 실행
        raw = self.observationRun(Path(source), Path(root) / "perception", **kwargs)
        track_teams = team_tracker.tags() if team_tracker is not None else None
        raw_artifact = raw.get("artifact")
        produced_artifact_sha = (
            raw_artifact["contentSha256"]
            if self.observationRun is localScan
            and isinstance(raw_artifact, Mapping)
            and isinstance(raw_artifact.get("contentSha256"), str)
            else None
        )
        # 음향 결합 실행이 활성화된 경우에만 음향 계약 처리
        if self.audio_enabled:
            # 음향 활성화 요청에 맞는 결과 판본과 음향 자료 확인
            if raw.get("schemaVersion") != "perception-run-v2" or not isinstance(
                raw.get("audio"), dict
            ):
                # 필수 음향 자료가 누락된 결합 관측 거부
                raise ValueError("PERCEPTION_AUDIO_REQUIRED")
            # 실행 중 영상과 음향 원본 식별자가 바뀌지 않았는지 확인
            if raw["sourceSha256"] != kwargs["audio_input"]["observations"]["sourceSha256"]:
                # 서로 다른 원본의 시각·음향 결합 거부
                raise ValueError("PERCEPTION_AUDIO_SOURCE_MISMATCH")
        # 결과 변환 전후에도 작업 취소 요청 확인
        if self.check_cancelled is not None:
            # 취소된 작업의 후속 결과 처리 중단
            self.check_cancelled()
        # 관측 요약을 후보로 연결하고 시각 관측·후보와 중첩되는 휘슬 구간의 클립 생성 보장
        adapted = adaptation(raw, Path(root), metadata, candidates, shots)
        if audio_cues:
            visual_obs = [
                *(raw.get("interactions") or ()),
                *(raw.get("observations") or ()),
                *(raw.get("links") or ()),
            ]
            whistle_merged = whistleCandidates(
                adapted.candidates,
                audio_cues,
                metadata.duration_ms,
                shots,
                raw_interactions=visual_obs,
            )
            adapted = PerceptionOutput(whistle_merged, adapted.perception)
        if self.preserve_existing_tracking:
            # 구간이 유지된 1단계 후보는 기존 추적을 유지하고 확장·신규 후보만 추적 비움
            changed = False
            preserved: list[Candidate] = []
            for item in adapted.candidates:
                if original_spans.get(item.index) == (item.start_ms, item.end_ms):
                    preserved.append(item)
                else:
                    changed = True
                    preserved.append(replace(item, tracking=None))
            perception_result = adapted.perception
            if changed and "TRACKING_TRACE_UNAVAILABLE" not in perception_result["summary"]["reasons"]:
                perception_result = deepcopy(perception_result)
                perception_result["summary"]["reasons"].append("TRACKING_TRACE_UNAVAILABLE")
            result = PerceptionOutput(
                tuple(preserved),
                perception_result,
                track_teams=track_teams,
                verified_artifact_sha256=produced_artifact_sha,
            )
        else:
            # 단일 스캔 메모리 추적 표본이 있으면 디스크 재파싱 없이 재집계
            memory_trace = self.trace_provider() if self.trace_provider is not None else None
            # 확장 구간의 추적 재집계
            synced = trackingSync(
                Path(root),
                adapted,
                self.check_cancelled,
                memory_trace=memory_trace,
            )
            result = PerceptionOutput(
                synced.candidates,
                synced.perception,
                track_teams=track_teams,
                verified_artifact_sha256=produced_artifact_sha,
            )
        # 결과 변환 전후에도 작업 취소 요청 확인
        if self.check_cancelled is not None:
            # 취소된 작업의 후속 결과 처리 중단
            self.check_cancelled()
        # 관측 근거와 보강된 후보가 담긴 실행 결과 반환
        return result
