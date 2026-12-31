from __future__ import annotations
import base64
from dataclasses import replace
import json
import logging
import os
from pathlib import Path
import re
import ssl
import time
from typing import Any, Callable, Mapping, Sequence
import urllib.error
import urllib.request
import certifi
import cv2
import numpy as np
from ..domain.models import Candidate

# 사후 교차 대조 결과 기록용 로거 생성
logger = logging.getLogger("replay_video.crosscheck")

# 교차 대조 전송 자료 구조 판본 정의
CROSSCHECK_SCHEMA_VERSION = "scene-crosscheck-v1"
# 신규 API 키에서 응답 가능한 기본 모델 폴백 순서 정의
DEFAULT_MODELS: tuple[str, ...] = (
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-3-flash-preview",
)
# 한 경기당 기본 대조 대상 후보 상한 정의
DEFAULT_MAX_CANDIDATES = 28
# API 한 번에 묶어 전송할 후보 수 정의
DEFAULT_BATCH_SIZE = 4
# 개별 HTTP 요청 제한 시간 초 정의
DEFAULT_TIMEOUT_SEC = 20.0
# 전체 대조 실행 시간 예산 초 정의
DEFAULT_BUDGET_SEC = 90.0
# 후보 시트 개별 타일 해상도 정의
TILE_WIDTH = 320
TILE_HEIGHT = 180
SHEET_HEADER_HEIGHT = 28
# 허용된 일치 판정 어휘 집합 정의
ALLOWED_VERDICTS = frozenset({"AGREE", "DISAGREE", "UNCERTAIN"})
# 허용된 장면 유형 어휘 집합 정의
ALLOWED_SCENE_TYPES = frozenset({
    "FOUL_CONTEST",
    "VAR_REVIEW",
    "OFFSIDE_FLAG",
    "INJURY_STOPPAGE",
    "PROTEST_CONFRONTATION",
    "GOAL_DISALLOWED_SUSPECT",
    "GOAL_NORMAL",
    "ORDINARY_PLAY",
    "REPLAY_ONLY",
    "CROWD_OR_BENCH",
    "UNCLEAR",
})
# 허용된 화면 단서 어휘 집합 정의
ALLOWED_CUES = frozenset({
    "PLAYER_DOWN",
    "REFEREE_WHISTLE_OR_STOP",
    "PENALTY_SIGNAL",
    "CARD_SHOWN",
    "ASSISTANT_FLAG",
    "VAR_GRAPHIC",
    "MEDICAL_STAFF",
    "PLAYER_PROTEST",
    "SCORE_UNCHANGED_AFTER_GOAL",
    "GOAL_CELEBRATION",
})
# 우선 대조할 편집 역추적 사유 집합 정의
PRIORITY_EDITORIAL_REASONS = frozenset({
    "BROADCAST_VAR_OVERLAY",
    "VAR_INCIDENT_ORIGIN",
    "PENALTY_PRECEDING_PLAY",
    "BROADCAST_REPLAY_ORIGIN",
    "BROADCAST_STOP_PATTERN",
})
# 우선 대조할 경합·휘슬 사유 집합 정의
PRIORITY_EVENT_REASONS = frozenset({
    "WHISTLE_CUE",
    "PITCH_HOTSPOT_FALL",
    "PITCH_HOTSPOT_BALL_DUEL",
    "HOLDING_EPISODE_DETECTED",
    "PUSHING_EPISODE_DETECTED",
    "TACKLE_EPISODE_DETECTED",
    "HANDBALL_EPISODE_DETECTED",
})
# 코드 펜스 제거용 정규식 정의
FENCE_PATTERN = re.compile(r"^```(?:json)?\s*|\s*```$", re.IGNORECASE)
# REST 전송 콜백 반환 계약 별칭 정의
TransportFn = Callable[[str, dict[str, Any], str, float], tuple[int, dict[str, str], str]]

# TLS 검증용 SSL 컨텍스트 생성
def sslContext() -> ssl.SSLContext:
    return ssl.create_default_context(cafile=certifi.where())

# 런타임 교차 대조 활성화 여부 확인
def crosscheckEnabled() -> bool:
    if os.environ.get("PYTEST_CURRENT_TEST"):
        return False
    if os.environ.get("WORKER_GEMINI_CROSSCHECK", "1").strip() == "0":
        return False
    return bool(os.environ.get("GEMINI_API_KEY", "").strip())

# 환경 설정을 반영한 모델 폴백 목록 생성
def modelChain(explicit: Sequence[str] | None = None) -> tuple[str, ...]:
    if explicit:
        seen: list[str] = []
        for item in explicit:
            name = str(item).strip()
            if name and name not in seen:
                seen.append(name)
        return tuple(seen)
    env_model = os.environ.get("WORKER_GEMINI_MODEL", "").strip()
    ordered = (env_model, *DEFAULT_MODELS) if env_model else DEFAULT_MODELS
    unique: list[str] = []
    for name in ordered:
        if name and name not in unique:
            unique.append(name)
    return tuple(unique)

# 최대 대조 후보 수 설정 읽음
def maxCandidateLimit(explicit: int | None = None) -> int:
    if isinstance(explicit, int) and explicit > 0:
        return explicit
    raw = os.environ.get("WORKER_GEMINI_MAX_CANDIDATES", "").strip()
    if raw.isdigit() and int(raw) > 0:
        return min(int(raw), 64)
    return DEFAULT_MAX_CANDIDATES

# 밀리초 시각을 분초 표기 문자열로 변환
def clockText(ms: int) -> str:
    seconds = max(0, int(ms) // 1000)
    return f"{seconds // 60:02d}:{seconds % 60:02d}"

# 구간 안의 균등 표본 시각 목록 계산
def sampleTimestamps(start_ms: int, end_ms: int, anchor_ms: int | None = None, count: int = 6) -> tuple[int, ...]:
    lo = max(0, int(start_ms))
    hi = max(lo, int(end_ms))
    if hi == lo:
        return (lo,)
    raw: list[int] = []
    steps = max(2, int(count))
    for idx in range(steps):
        pos = lo + round((hi - lo) * idx / (steps - 1))
        raw.append(max(lo, min(hi, int(pos))))
    if isinstance(anchor_ms, int) and lo <= anchor_ms <= hi and anchor_ms not in raw:
        nearest = min(range(1, len(raw) - 1), key=lambda i: abs(raw[i] - anchor_ms)) if len(raw) > 2 else 0
        raw[nearest] = anchor_ms
    unique = sorted(set(raw))
    return tuple(unique[:max(1, min(8, count))])

# 여러 후보 프레임 시트를 단일 VideoCapture로 추출
def extractSheets(
    video_path: Path | str,
    targets: Sequence[Candidate],
    *,
    frame_count: int = 6,
) -> dict[int, tuple[bytes, tuple[int, ...]]]:
    results: dict[int, tuple[bytes, tuple[int, ...]]] = {}
    if not targets:
        return results
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        logger.warning("crosscheck-video-open-failed")
        return results
    try:
        fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        duration_ms = int(round((total_frames / fps) * 1000)) if fps > 0 and total_frames > 0 else 0
        for item in targets:
            lo = max(0, int(item.start_ms))
            hi = max(lo, int(item.end_ms))
            if duration_ms > 0:
                hi = min(hi, max(0, duration_ms - 1))
                lo = min(lo, hi)
            ts_list = sampleTimestamps(lo, hi, item.anchor_ms, count=frame_count)
            rendered = buildSheet(cap, ts_list, f"C#{item.index} {clockText(lo)}-{clockText(hi)}", fps)
            if rendered is not None:
                results[item.index] = rendered
    finally:
        cap.release()
    return results

# 단일 후보 프레임 시트 JPEG 바이트와 실제 추출 시각 반환
def contactSheet(
    video_path: Path | str,
    start_ms: int,
    end_ms: int,
    anchor_ms: int | None = None,
    label: str = "C#0",
    *,
    frame_count: int = 6,
) -> tuple[bytes, tuple[int, ...]] | None:
    lo = max(0, int(start_ms))
    hi = max(lo, int(end_ms))
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        return None
    try:
        fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        if fps > 0 and total_frames > 0:
            duration_ms = int(round((total_frames / fps) * 1000))
            hi = min(hi, max(0, duration_ms - 1))
            lo = min(lo, hi)
        ts_list = sampleTimestamps(lo, hi, anchor_ms, count=frame_count)
        return buildSheet(cap, ts_list, label, fps)
    finally:
        cap.release()

# 열린 VideoCapture에서 3x2 타일 JPEG 이미지 합성
def buildSheet(
    cap: cv2.VideoCapture,
    timestamps: Sequence[int],
    label: str,
    fps: float,
) -> tuple[bytes, tuple[int, ...]] | None:
    cols = 3
    rows = 2
    canvas = np.zeros(
        (SHEET_HEADER_HEIGHT + rows * TILE_HEIGHT, cols * TILE_WIDTH, 3),
        dtype=np.uint8,
    )
    canvas[:SHEET_HEADER_HEIGHT, :] = (24, 30, 42)
    cv2.putText(
        canvas,
        label[:48],
        (8, 19),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.52,
        (240, 244, 250),
        1,
        cv2.LINE_AA,
    )
    kept_ts: list[int] = []
    for slot, ts_ms in enumerate(timestamps[: cols * rows]):
        if fps > 0:
            cap.set(cv2.CAP_PROP_POS_FRAMES, int(round((ts_ms / 1000.0) * fps)))
        else:
            cap.set(cv2.CAP_PROP_POS_MSEC, float(ts_ms))
        ok, frame = cap.read()
        if not ok or frame is None:
            continue
        tile = cv2.resize(frame, (TILE_WIDTH, TILE_HEIGHT), interpolation=cv2.INTER_AREA)
        cv2.rectangle(tile, (4, 4), (72, 26), (12, 16, 24), -1)
        cv2.putText(
            tile,
            clockText(ts_ms),
            (8, 21),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.5,
            (255, 232, 128),
            1,
            cv2.LINE_AA,
        )
        r = slot // cols
        c = slot % cols
        y0 = SHEET_HEADER_HEIGHT + r * TILE_HEIGHT
        x0 = c * TILE_WIDTH
        canvas[y0 : y0 + TILE_HEIGHT, x0 : x0 + TILE_WIDTH] = tile
        kept_ts.append(int(ts_ms))
    if not kept_ts:
        return None
    ok, encoded = cv2.imencode(".jpg", canvas, [int(cv2.IMWRITE_JPEG_QUALITY), 80])
    if not ok:
        return None
    return encoded.tobytes(), tuple(kept_ts)

# 기본 HTTPS REST 호출 실행
def defaultTransport(
    url: str,
    body: dict[str, Any],
    api_key: str,
    timeout_sec: float,
) -> tuple[int, dict[str, str], str]:
    encoded = json.dumps(body, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=encoded,
        headers={
            "x-goog-api-key": api_key,
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, context=sslContext(), timeout=timeout_sec) as resp:
            headers = {str(k).lower(): str(v) for k, v in resp.headers.items()}
            return int(resp.status), headers, resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as err:
        headers = {str(k).lower(): str(v) for k, v in (err.headers.items() if err.headers else ())}
        raw = err.read().decode("utf-8", errors="replace") if err.fp is not None else ""
        return int(err.code), headers, raw

# Gemini 모델 체인에 JSON 응답 요청 실행
def callGemini(
    parts: list[dict[str, Any]],
    models: Sequence[str],
    api_key: str,
    timeout_sec: float = DEFAULT_TIMEOUT_SEC,
    transport: TransportFn | None = None,
) -> tuple[str | None, str | None, bool]:
    sender = transport or defaultTransport
    body: dict[str, Any] = {
        "contents": [{"parts": parts}],
        "generationConfig": {
            "responseMimeType": "application/json",
            "temperature": 0,
        },
    }
    rate_limited = False
    for model in models:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        attempts = 2
        for attempt in range(attempts):
            try:
                status, headers, raw = sender(url, body, api_key, timeout_sec)
            except Exception as err:
                logger.warning("crosscheck-request-error model=%s error=%s", model, type(err).__name__)
                break
            if status == 200:
                try:
                    data = json.loads(raw)
                    candidates = data.get("candidates") or []
                    text = candidates[0]["content"]["parts"][0]["text"]
                    if isinstance(text, str) and text.strip():
                        return text, model, False
                except Exception as err:
                    logger.warning("crosscheck-envelope-invalid model=%s error=%s", model, type(err).__name__)
                    return None, model, False
            if status in (404, 503):
                logger.warning("crosscheck-model-fallback model=%s status=%d", model, status)
                break
            if status == 429:
                rate_limited = True
                if attempt == 0:
                    retry_raw = headers.get("retry-after", "")
                    wait_sec = float(retry_raw) if retry_raw.replace(".", "", 1).isdigit() else 2.0
                    time.sleep(max(0.0, min(4.0, wait_sec)))
                    continue
                logger.warning("crosscheck-rate-limited model=%s", model)
                return None, model, True
            logger.warning("crosscheck-http-failed model=%s status=%d", model, status)
            return None, model, False
    return None, None, rate_limited

# 요약 문구 공백과 따옴표 정리 및 길이 제한 적용
def cleanSummary(raw: object) -> str:
    if not isinstance(raw, str):
        return ""
    text = raw.replace("\n", " ").replace("\r", " ").replace('"', "").strip()
    text = re.sub(r"\s+", " ", text)
    if len(text) <= 240:
        return text
    return text[:237].rstrip() + "..."

# JSON 응답 본문을 허용 어휘 계약으로 정규화
def parseCrossCheckItems(
    raw_text: str,
    model: str,
    ts_by_index: Mapping[int, Sequence[int]],
) -> dict[int, dict[str, object]]:
    cleaned = FENCE_PATTERN.sub("", raw_text.strip())
    parsed = json.loads(cleaned)
    raw_items = parsed.get("items") if isinstance(parsed, dict) else parsed
    if not isinstance(raw_items, list):
        return {}
    out: dict[int, dict[str, object]] = {}
    for entry in raw_items:
        if not isinstance(entry, Mapping):
            continue
        raw_idx = entry.get("candidateIndex")
        if not isinstance(raw_idx, int) or isinstance(raw_idx, bool):
            continue
        if raw_idx not in ts_by_index:
            continue
        timestamps = [int(t) for t in ts_by_index[raw_idx][:8] if int(t) >= 0]
        if not timestamps:
            continue
        verdict = str(entry.get("verdict") or "UNCERTAIN").upper()
        if verdict not in ALLOWED_VERDICTS:
            verdict = "UNCERTAIN"
        scene_type = str(entry.get("sceneType") or "UNCLEAR").upper()
        if scene_type not in ALLOWED_SCENE_TYPES:
            scene_type = "UNCLEAR"
        raw_cues = entry.get("cues")
        cues: list[str] = []
        if isinstance(raw_cues, list):
            for cue in raw_cues:
                code = str(cue).upper()
                if code in ALLOWED_CUES and code not in cues:
                    cues.append(code)
                if len(cues) >= 10:
                    break
        raw_conf = entry.get("confidence", 0.5)
        try:
            conf = float(raw_conf)
        except Exception:
            conf = 0.5
        if not np.isfinite(conf):
            conf = 0.5
        conf = max(0.0, min(1.0, round(conf, 3)))
        summary = cleanSummary(entry.get("summary"))
        if not summary:
            continue
        out[raw_idx] = {
            "schemaVersion": CROSSCHECK_SCHEMA_VERSION,
            "model": str(model)[:128],
            "verdict": verdict,
            "sceneType": scene_type,
            "cues": cues,
            "confidence": conf,
            "summary": summary,
            "timestamps": timestamps,
        }
    return out

# 음향 단서에서 대표 시각 밀리초 추출
def audioCueMs(cue: Mapping[str, Any]) -> int | None:
    for field in ("startMs", "timestampMs"):
        raw = cue.get(field)
        if isinstance(raw, (int, float)) and not isinstance(raw, bool):
            return int(raw)
    return None

# 후보별 로컬 단서 요약 문자열 생성
def localHintText(item: Candidate, audio_cues: Sequence[Mapping[str, Any]]) -> str:
    reasons = [str(r) for r in item.reasons if str(r) != "LOCAL_OBSERVER_EVIDENCE_REQUIRED"]
    whistles = []
    for cue in audio_cues:
        ms = audioCueMs(cue)
        if ms is not None and item.start_ms - 1500 <= ms <= item.end_ms + 2500:
            whistles.append(clockText(ms))
    parts = [f"C#{item.index} {clockText(item.start_ms)}-{clockText(item.end_ms)}"]
    if reasons:
        parts.append("사유=" + ",".join(reasons[:5]))
    if whistles:
        parts.append("휘슬=" + ",".join(whistles[:3]))
    if item.broadcast_cue and isinstance(item.broadcast_cue, Mapping):
        parts.append(f"방송단서={item.broadcast_cue.get('kind', 'CUE')}")
    return " ".join(parts)

# 후보 교차 대조 프롬프트 생성
def batchPrompt(batch: Sequence[Candidate], audio_cues: Sequence[Mapping[str, Any]]) -> str:
    lines = [
        "역할: 축구 중계 하이라이트 후보 장면을 화면으로만 교차 대조하는 검수기.",
        "규칙:",
        "1. 반칙 확정이나 오심 판정 금지. 선수나 심판 실명 기재 금지.",
        "2. 각 이미지 상단의 C#번호와 아래 로컬 단서를 짝지어 JSON으로만 응답.",
        "3. 평범한 패스/크로스/슈팅/단순 세리머니/리플레이/관중만 보이면 verdict는 DISAGREE로 지정.",
        "4. 파울 경합·VAR·오프사이드 깃발·부상/의료진·선수 항의·득점 취소 의심이 보이면 verdict는 AGREE로 지정.",
        "5. 화질이나 구도로 판단하기 어려우면 verdict는 UNCERTAIN으로 지정.",
        "6. summary는 화면에 보이는 사실만 한글 1줄로 작성 (마침표·큰따옴표 생략 권장).",
        "허용 verdict: AGREE | DISAGREE | UNCERTAIN",
        "허용 sceneType: FOUL_CONTEST | VAR_REVIEW | OFFSIDE_FLAG | INJURY_STOPPAGE | PROTEST_CONFRONTATION | GOAL_DISALLOWED_SUSPECT | GOAL_NORMAL | ORDINARY_PLAY | REPLAY_ONLY | CROWD_OR_BENCH | UNCLEAR",
        "허용 cues: PLAYER_DOWN | REFEREE_WHISTLE_OR_STOP | PENALTY_SIGNAL | CARD_SHOWN | ASSISTANT_FLAG | VAR_GRAPHIC | MEDICAL_STAFF | PLAYER_PROTEST | SCORE_UNCHANGED_AFTER_GOAL | GOAL_CELEBRATION",
        '응답 형식: {"items":[{"candidateIndex":0,"verdict":"...","sceneType":"...","cues":["..."],"confidence":0.8,"summary":"한글 한 줄"}]}',
        "후보 목록:",
    ]
    for item in batch:
        lines.append("- " + localHintText(item, audio_cues))
    return "\n".join(lines)

# 대조 우선순위 계산
def crosscheckPriority(item: Candidate) -> tuple[int, float, int]:
    reasons = set(item.reasons)
    if "BROADCAST_VAR_OVERLAY" in reasons and "VAR_WAIT_SCREEN" not in reasons:
        return (0, -item.confidence, item.index)
    if reasons & PRIORITY_EDITORIAL_REASONS:
        return (1, -item.confidence, item.index)
    if reasons & PRIORITY_EVENT_REASONS:
        return (2, -item.confidence, item.index)
    if item.broadcast_cue is not None:
        return (3, -item.confidence, item.index)
    return (4, -item.confidence, item.index)

# 런타임 후보 목록에 Gemini 사후 교차 대조 결과 부착
def crosscheckCandidates(
    source: Path | str,
    candidates: Sequence[Candidate],
    *,
    audio_cues: Sequence[Mapping[str, Any]] = (),
    max_candidates: int | None = None,
    batch_size: int = DEFAULT_BATCH_SIZE,
    timeout_sec: float = DEFAULT_TIMEOUT_SEC,
    budget_sec: float = DEFAULT_BUDGET_SEC,
    check_cancelled: Callable[[], None] | None = None,
    transport: TransportFn | None = None,
    api_key: str | None = None,
    models: Sequence[str] | None = None,
) -> tuple[tuple[Candidate, ...], dict[str, object]]:
    key = (api_key if api_key is not None else os.environ.get("GEMINI_API_KEY", "")).strip()
    if not key:
        return tuple(candidates), {"status": "SKIPPED", "checked": 0, "calls": 0, "model": None}
    eligible = [
        item
        for item in candidates
        if "BROADCAST_REPLAY_SKIP" not in item.reasons
        and "VAR_WAIT_SCREEN" not in item.reasons
    ]
    limit = maxCandidateLimit(max_candidates)
    selected = sorted(eligible, key=crosscheckPriority)[:limit]
    if not selected:
        return tuple(candidates), {"status": "SKIPPED", "checked": 0, "calls": 0, "model": None}
    sheets = extractSheets(source, selected)
    active = [item for item in selected if item.index in sheets]
    if not active:
        return tuple(candidates), {"status": "UNAVAILABLE", "checked": 0, "calls": 0, "model": None}
    chain = modelChain(models)
    size = max(1, min(6, int(batch_size)))
    started = time.monotonic()
    observations: dict[int, dict[str, object]] = {}
    calls = 0
    used_model: str | None = None
    partial = False
    for offset in range(0, len(active), size):
        if check_cancelled is not None:
            check_cancelled()
        if time.monotonic() - started >= budget_sec:
            partial = True
            break
        batch = active[offset : offset + size]
        parts: list[dict[str, Any]] = [{"text": batchPrompt(batch, audio_cues)}]
        ts_by_index: dict[int, Sequence[int]] = {}
        for item in batch:
            jpeg, ts_list = sheets[item.index]
            ts_by_index[item.index] = ts_list
            parts.append({"text": f"이미지: C#{item.index}"})
            parts.append({
                "inline_data": {
                    "mime_type": "image/jpeg",
                    "data": base64.b64encode(jpeg).decode("ascii"),
                }
            })
        calls += 1
        raw_text, chosen_model, rate_limited = callGemini(
            parts, chain, key, timeout_sec=timeout_sec, transport=transport
        )
        if chosen_model:
            used_model = chosen_model
        if raw_text is None:
            partial = True
            if rate_limited:
                break
            continue
        try:
            parsed = parseCrossCheckItems(raw_text, chosen_model or chain[0], ts_by_index)
            observations.update(parsed)
            if len(parsed) < len(batch):
                partial = True
        except Exception as err:
            logger.warning("crosscheck-parse-error error=%s", type(err).__name__)
            partial = True
    updated = tuple(
        replace(item, observation=observations[item.index])
        if item.index in observations
        else item
        for item in candidates
    )
    if not observations:
        status = "UNAVAILABLE"
    elif partial or len(observations) < len(active):
        status = "PARTIAL"
    else:
        status = "COMPLETED"
    return updated, {
        "status": status,
        "checked": len(observations),
        "calls": calls,
        "model": used_model,
    }

# 오프라인 전체 영상 누락 점검용 메가 시트 스윕 실행
def sweepVideo(
    source: Path | str,
    *,
    interval_sec: int = 12,
    grid_cols: int = 4,
    grid_rows: int = 4,
    timeout_sec: float = DEFAULT_TIMEOUT_SEC,
    transport: TransportFn | None = None,
    api_key: str | None = None,
    models: Sequence[str] | None = None,
) -> dict[str, Any]:
    key = (api_key if api_key is not None else os.environ.get("GEMINI_API_KEY", "")).strip()
    if not key:
        return {"status": "SKIPPED", "model": None, "calls": 0, "moments": []}
    cap = cv2.VideoCapture(str(source))
    if not cap.isOpened():
        return {"status": "UNAVAILABLE", "model": None, "calls": 0, "moments": []}
    tile_w, tile_h = 320, 180
    step_ms = max(4, int(interval_sec)) * 1000
    per_sheet = max(1, grid_cols * grid_rows)
    chain = modelChain(models)
    moments: list[dict[str, Any]] = []
    calls = 0
    used_model: str | None = None
    partial = False
    try:
        fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        duration_ms = int(round((total_frames / fps) * 1000)) if fps > 0 and total_frames > 0 else 0
        all_ts = list(range(0, max(1, duration_ms), step_ms))
        for start_i in range(0, len(all_ts), per_sheet):
            chunk = all_ts[start_i : start_i + per_sheet]
            canvas = np.zeros(
                (SHEET_HEADER_HEIGHT + grid_rows * tile_h, grid_cols * tile_w, 3),
                dtype=np.uint8,
            )
            canvas[:SHEET_HEADER_HEIGHT, :] = (24, 30, 42)
            header = f"SWEEP {clockText(chunk[0])}-{clockText(chunk[-1])} ({interval_sec}s step)"
            cv2.putText(canvas, header, (8, 19), cv2.FONT_HERSHEY_SIMPLEX, 0.52, (240, 244, 250), 1, cv2.LINE_AA)
            kept: list[int] = []
            for slot, ts_ms in enumerate(chunk):
                if fps > 0:
                    cap.set(cv2.CAP_PROP_POS_FRAMES, int(round((ts_ms / 1000.0) * fps)))
                else:
                    cap.set(cv2.CAP_PROP_POS_MSEC, float(ts_ms))
                ok, frame = cap.read()
                if not ok or frame is None:
                    continue
                tile = cv2.resize(frame, (tile_w, tile_h), interpolation=cv2.INTER_AREA)
                cv2.rectangle(tile, (4, 4), (72, 26), (12, 16, 24), -1)
                cv2.putText(tile, clockText(ts_ms), (8, 21), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 232, 128), 1, cv2.LINE_AA)
                r = slot // grid_cols
                c = slot % grid_cols
                y0 = SHEET_HEADER_HEIGHT + r * tile_h
                x0 = c * tile_w
                canvas[y0 : y0 + tile_h, x0 : x0 + tile_w] = tile
                kept.append(ts_ms)
            if not kept:
                continue
            ok, encoded = cv2.imencode(".jpg", canvas, [int(cv2.IMWRITE_JPEG_QUALITY), 80])
            if not ok:
                continue
            prompt = "\n".join([
                "축구 중계 하이라이트 연속 프레임 시트에서 규정·판정 이슈 후보 시각만 골라 JSON으로 응답하라.",
                "찾을 대상: VAR 자막·모니터, 페널티킥, 오프사이드 깃발, 선수 쓰러짐·의료진 투입, 심판 카드/항의, 득점 취소 의심, 거친 충돌.",
                "제외 대상: 평범한 패스/크로스/슈팅, 문제없는 득점 세리머니, 경기 시작/종료 인트로·아웃트로.",
                "반칙 확정·오심 판정·실명 기재 금지. 보이는 사실만 한글 1줄 요약.",
                '허용 sceneType: FOUL_CONTEST | VAR_REVIEW | OFFSIDE_FLAG | INJURY_STOPPAGE | PROTEST_CONFRONTATION | GOAL_DISALLOWED_SUSPECT',
                '응답 형식: {"moments":[{"timeText":"MM:SS","sceneType":"...","summary":"한글 한 줄"}]}',
                f"구간: {clockText(kept[0])}~{clockText(kept[-1])}",
            ])
            parts = [
                {"text": prompt},
                {"inline_data": {"mime_type": "image/jpeg", "data": base64.b64encode(encoded.tobytes()).decode("ascii")}},
            ]
            calls += 1
            raw_text, chosen, rate_limited = callGemini(parts, chain, key, timeout_sec=timeout_sec, transport=transport)
            if chosen:
                used_model = chosen
            if raw_text is None:
                partial = True
                if rate_limited:
                    break
                continue
            try:
                parsed = json.loads(FENCE_PATTERN.sub("", raw_text.strip()))
                items = parsed.get("moments") if isinstance(parsed, dict) else []
                if isinstance(items, list):
                    for m in items:
                        if not isinstance(m, Mapping):
                            continue
                        t_text = str(m.get("timeText") or "").strip()
                        s_type = str(m.get("sceneType") or "FOUL_CONTEST").upper()
                        summary = cleanSummary(m.get("summary"))
                        if not re.fullmatch(r"\d{1,2}:\d{2}", t_text) or not summary:
                            continue
                        mm, ss = t_text.split(":")
                        ts_ms = (int(mm) * 60 + int(ss)) * 1000
                        moments.append({
                            "timeText": f"{int(mm):02d}:{int(ss):02d}",
                            "timestampMs": ts_ms,
                            "sceneType": s_type if s_type in ALLOWED_SCENE_TYPES else "UNCLEAR",
                            "summary": summary,
                        })
            except Exception as err:
                logger.warning("crosscheck-sweep-parse-error error=%s", type(err).__name__)
                partial = True
    finally:
        cap.release()
    return {
        "status": "PARTIAL" if partial else ("COMPLETED" if calls > 0 else "UNAVAILABLE"),
        "model": used_model,
        "calls": calls,
        "moments": sorted(moments, key=lambda x: x["timestampMs"]),
    }
