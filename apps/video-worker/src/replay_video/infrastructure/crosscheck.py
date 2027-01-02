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
from typing import Any, Callable, Collection, Mapping, Sequence
import urllib.error
import urllib.request
import certifi
import cv2
import numpy as np
from ..domain.models import Candidate, Shot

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
# 샷 기반 전수 스윕으로 유입된 논란 후보 사유 코드 정의
SWEEP_REASON = "SWEEP_CONTROVERSY_ORIGIN"
# 허용된 장면 유형 어휘 집합 정의
ALLOWED_SCENE_TYPES = frozenset({
    "FOUL_CONTEST",
    "VAR_REVIEW",
    "OFFSIDE_FLAG",
    "INJURY_STOPPAGE",
    "PROTEST_CONFRONTATION",
    "GOAL_DISALLOWED_SUSPECT",
    "FACE_STRIKE_OR_INJURY",
    "HANDBALL_APPEAL",
    "PENALTY_NON_CALL",
    "CARD_SEVERITY_REVIEW",
    "DELAY_OR_DISSENT_CARD",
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
    "FACE_OR_HEAD_HIT",
    "HANDBALL_GESTURE",
    "YELLOW_CARD_ONLY",
})
# 일치 판정과 모순되는 비쟁점 장면 유형 집합 정의
NOISE_SCENE_TYPES = frozenset({
    "GOAL_NORMAL",
    "ORDINARY_PLAY",
    "REPLAY_ONLY",
    "CROWD_OR_BENCH",
})
# 비쟁점 장면과 충돌 시 보류 전환할 쟁점 단서 집합 정의
CONTROVERSY_CUES = frozenset({
    "PLAYER_DOWN",
    "REFEREE_WHISTLE_OR_STOP",
    "PENALTY_SIGNAL",
    "CARD_SHOWN",
    "ASSISTANT_FLAG",
    "VAR_GRAPHIC",
    "MEDICAL_STAFF",
    "PLAYER_PROTEST",
    "SCORE_UNCHANGED_AFTER_GOAL",
    "FACE_OR_HEAD_HIT",
    "HANDBALL_GESTURE",
    "YELLOW_CARD_ONLY",
})
# 득점 취소 의심 유형 확인용 요약 키워드 목록 정의
GOAL_DISALLOWED_KEYWORDS = ("골", "득점", "취소", "무효", "goal")
# 우선 대조할 편집 역추적 사유 집합 정의
PRIORITY_EDITORIAL_REASONS = frozenset({
    "BROADCAST_VAR_OVERLAY",
    "BROADCAST_SCORE_REVERT",
    "VAR_INCIDENT_ORIGIN",
    "PENALTY_PRECEDING_PLAY",
    "BROADCAST_REPLAY_ORIGIN",
    SWEEP_REASON,
})
# 우선 대조할 경합·휘슬 사유 집합 정의
PRIORITY_EVENT_REASONS = frozenset({
    "WHISTLE_CUE",
    "PITCH_HOTSPOT_FALL",
    "PITCH_HOTSPOT_BALL_DUEL",
    "PITCH_HOTSPOT_CLASH",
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

# 런타임 샷 기반 전수 스윕 활성화 여부 확인
def sweepEnabled() -> bool:
    if not crosscheckEnabled():
        return False
    return os.environ.get("WORKER_GEMINI_SWEEP", "1").strip() != "0"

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
        duration_ms = (
            int(round(((total_frames - 1) / fps) * 1000))
            if fps > 0 and total_frames > 1
            else (int(round((total_frames / fps) * 1000)) if fps > 0 and total_frames > 0 else 0)
        )
        for item in targets:
            lo = max(0, int(item.start_ms))
            hi = max(lo, int(item.end_ms))
            ts_list = sampleTimestamps(lo, hi, item.anchor_ms, count=frame_count)
            rendered = buildSheet(
                cap,
                ts_list,
                f"C#{item.index} {clockText(lo)}-{clockText(hi)}",
                fps,
                total_frames=total_frames,
            )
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
            duration_ms = (
                int(round(((total_frames - 1) / fps) * 1000))
                if total_frames > 1
                else int(round((total_frames / fps) * 1000))
            )
            hi = min(hi, duration_ms)
            lo = min(lo, hi)
        ts_list = sampleTimestamps(lo, hi, anchor_ms, count=frame_count)
        return buildSheet(cap, ts_list, label, fps, total_frames=total_frames)
    finally:
        cap.release()

# 방송 좌상단 점수판과 GOAL 배너를 가리지 않도록 우하단에 시각 표기
def drawTileStamp(tile: np.ndarray, ts_ms: int) -> None:
    h, w = tile.shape[:2]
    x0 = max(4, w - 72)
    y0 = max(4, h - 24)
    cv2.rectangle(tile, (x0, y0), (w - 4, h - 4), (12, 16, 24), -1)
    cv2.putText(
        tile,
        clockText(ts_ms),
        (x0 + 4, h - 8),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.5,
        (255, 232, 128),
        1,
        cv2.LINE_AA,
    )

# 열린 VideoCapture에서 3x2 타일 JPEG 이미지 합성
def buildSheet(
    cap: cv2.VideoCapture,
    timestamps: Sequence[int],
    label: str,
    fps: float,
    total_frames: int = 0,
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
            target_frame = int(round((ts_ms / 1000.0) * fps))
            if total_frames > 0:
                target_frame = max(0, min(total_frames - 1, target_frame))
            cap.set(cv2.CAP_PROP_POS_FRAMES, target_frame)
        else:
            cap.set(cv2.CAP_PROP_POS_MSEC, float(ts_ms))
        ok, frame = cap.read()
        if not ok or frame is None:
            continue
        tile = cv2.resize(frame, (TILE_WIDTH, TILE_HEIGHT), interpolation=cv2.INTER_AREA)
        drawTileStamp(tile, ts_ms)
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
            if status == 404:
                logger.warning("crosscheck-model-fallback model=%s status=%d", model, status)
                break
            if status == 503:
                if attempt == 0:
                    time.sleep(0.5)
                    continue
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
        # 일치 판정과 비쟁점 장면 유형의 모순 응답 정규화
        if verdict == "AGREE" and scene_type in NOISE_SCENE_TYPES:
            if any(cue in CONTROVERSY_CUES for cue in cues):
                verdict = "UNCERTAIN"
                scene_type = "UNCLEAR"
            else:
                verdict = "DISAGREE"
        # 불일치 판정과 쟁점 장면 유형의 모순 응답 정규화
        if (
            verdict == "DISAGREE"
            and scene_type not in NOISE_SCENE_TYPES
            and scene_type != "UNCLEAR"
            and not any(cue in CONTROVERSY_CUES for cue in cues)
        ):
            scene_type = "ORDINARY_PLAY"
        # 득점 단서나 키워드 없는 득점 취소 의심 분류 보정
        if (
            verdict == "AGREE"
            and scene_type == "GOAL_DISALLOWED_SUSPECT"
            and "SCORE_UNCHANGED_AFTER_GOAL" not in cues
            and "GOAL_CELEBRATION" not in cues
            and "VAR_GRAPHIC" not in cues
            and not any(kw in summary.lower() for kw in GOAL_DISALLOWED_KEYWORDS)
        ):
            scene_type = "PROTEST_CONFRONTATION" if "PLAYER_PROTEST" in cues else "FOUL_CONTEST"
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
        "3. 평범한 패스/크로스/슈팅/단순 세리머니/리플레이/관중만 보이면 verdict는 DISAGREE로 지정. GOAL_NORMAL/ORDINARY_PLAY/REPLAY_ONLY/CROWD_OR_BENCH 유형은 절대 AGREE로 쓰지 말고 반드시 DISAGREE 사용. 또한 verdict가 DISAGREE면 sceneType은 반드시 이 4개 비쟁점 유형 중 하나만 사용하고 쟁점 유형과 절대 조합하지 말 것. 경기 종료 휘슬 뒤 선수단 포옹이나 악수는 GOAL_NORMAL이 아니라 DISAGREE + CROWD_OR_BENCH 또는 ORDINARY_PLAY로 지정. 좌상단 GOAL 배너·점수 변화·같은 팀 동료끼리 포옹하거나 잔디에 겹쳐 기뻐함·환호하는 관중이 심판 항의 없이 보이면 PROTEST_CONFRONTATION이나 INJURY_STOPPAGE가 아니라 DISAGREE + GOAL_NORMAL + [GOAL_CELEBRATION]으로 지정.",
        "4. 라이브 경합과 직후 반응(핸드볼 어필·의료진·카드 제시·항의·부심 깃발·VAR 자막·안면 가격/출혈·박스 안 발걸림 미선언·득점 취소 의심) 중 하나라도 분명하면 verdict는 AGREE로 지정하고 가장 구체적인 sceneType 선택. 실제로 골이 들어가거나 점수가 오른 장면이 아니라 빗나간 슈팅·선방·박스 안 넘어짐과 주심 손짓/항의가 보이면 GOAL_NORMAL이 아니라 PENALTY_NON_CALL 또는 FOUL_CONTEST로 지정. GOAL_DISALLOWED_SUSPECT는 실제로 공이 골문에 들어가거나 GOAL 그래픽이 뜬 뒤 취소·점수 미변동·항의가 이어질 때만 사용하고 단순 코너/박스 항의는 PROTEST_CONFRONTATION으로 지정.",
        "5. 화질이나 구도로 판단하기 어려우면 verdict는 UNCERTAIN으로 지정.",
        "6. summary는 화면에 보이는 사실만 한글 1줄로 작성 (마침표·큰따옴표 생략 권장).",
        "허용 verdict: AGREE | DISAGREE | UNCERTAIN",
        "허용 sceneType: FOUL_CONTEST | VAR_REVIEW | OFFSIDE_FLAG | INJURY_STOPPAGE | PROTEST_CONFRONTATION | GOAL_DISALLOWED_SUSPECT | FACE_STRIKE_OR_INJURY | HANDBALL_APPEAL | PENALTY_NON_CALL | CARD_SEVERITY_REVIEW | DELAY_OR_DISSENT_CARD | GOAL_NORMAL | ORDINARY_PLAY | REPLAY_ONLY | CROWD_OR_BENCH | UNCLEAR",
        "허용 cues: PLAYER_DOWN | REFEREE_WHISTLE_OR_STOP | PENALTY_SIGNAL | CARD_SHOWN | ASSISTANT_FLAG | VAR_GRAPHIC | MEDICAL_STAFF | PLAYER_PROTEST | SCORE_UNCHANGED_AFTER_GOAL | GOAL_CELEBRATION | FACE_OR_HEAD_HIT | HANDBALL_GESTURE | YELLOW_CARD_ONLY",
        '응답 형식: {"items":[{"candidateIndex":0,"verdict":"...","sceneType":"...","cues":["..."],"confidence":0.8,"summary":"한글 한 줄"}]}',
        "후보 목록:",
    ]
    for item in batch:
        lines.append("- " + localHintText(item, audio_cues))
    return "\n".join(lines)

# 대조 우선순위 계산
def crosscheckPriority(item: Candidate, *, has_evidence: bool = True) -> tuple[int, int, float, int]:
    evidence_tier = 0 if has_evidence else 1
    reasons = set(item.reasons)
    if "BROADCAST_VAR_OVERLAY" in reasons and "VAR_WAIT_SCREEN" not in reasons:
        return (evidence_tier, 0, -item.confidence, item.index)
    multi_local = "WHISTLE_CUE" in reasons and bool(
        reasons & {"PITCH_HOTSPOT_FALL", "PITCH_HOTSPOT_BALL_DUEL", "PITCH_HOTSPOT_CLASH"}
    )
    if reasons & PRIORITY_EDITORIAL_REASONS or multi_local or (
        "BROADCAST_STOP_PATTERN" in reasons and bool(reasons & PRIORITY_EVENT_REASONS)
    ):
        return (evidence_tier, 1, -item.confidence, item.index)
    if reasons & PRIORITY_EVENT_REASONS:
        return (evidence_tier, 2, -item.confidence, item.index)
    if "BROADCAST_STOP_PATTERN" in reasons or item.broadcast_cue is not None:
        return (evidence_tier, 3, -item.confidence, item.index)
    return (evidence_tier, 4, -item.confidence, item.index)

# 런타임 후보 목록에 Gemini 사후 교차 대조 결과 부착
def crosscheckCandidates(
    source: Path | str,
    candidates: Sequence[Candidate],
    *,
    audio_cues: Sequence[Mapping[str, Any]] = (),
    evidence_indices: Collection[int] | None = None,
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
    selected = sorted(
        eligible,
        key=lambda item: crosscheckPriority(
            item,
            has_evidence=(evidence_indices is None or item.index in evidence_indices),
        ),
    )[:limit]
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
            chain = (chosen_model, *(m for m in chain if m != chosen_model))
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
                    target_frame = int(round((ts_ms / 1000.0) * fps))
                    if total_frames > 0:
                        target_frame = max(0, min(total_frames - 1, target_frame))
                    cap.set(cv2.CAP_PROP_POS_FRAMES, target_frame)
                else:
                    cap.set(cv2.CAP_PROP_POS_MSEC, float(ts_ms))
                ok, frame = cap.read()
                if not ok or frame is None:
                    continue
                tile = cv2.resize(frame, (tile_w, tile_h), interpolation=cv2.INTER_AREA)
                drawTileStamp(tile, ts_ms)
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

# 1단계 샷 목록에서 전수 스윕용 대표 프레임 시각 추출
def shotSweepTimestamps(
    shots: Sequence[Shot],
    duration_ms: int,
    *,
    max_frames: int = 224,
) -> list[tuple[int, int]]:
    items: list[tuple[int, int, bool]] = []
    upper = max(0, duration_ms - 1) if duration_ms > 0 else None
    for item in shots:
        lo = max(0, int(item.start_ms))
        hi = max(lo, int(item.end_ms))
        if upper is not None:
            hi = min(hi, upper)
            lo = min(lo, hi)
        length = hi - lo
        if length < 450:
            continue
        if length < 10_000:
            fractions = (0.5,)
        elif length < 22_000:
            fractions = (0.35, 0.75)
        else:
            fractions = (0.25, 0.55, 0.85)
        priority = length <= 4_000 or item.camera_angle != "PITCH_WIDE"
        for frac in fractions:
            ts = int(round(lo + length * frac))
            if upper is not None:
                ts = min(ts, upper)
            items.append((int(item.index), max(0, ts), priority))
    # 시각 기준 중복 제거 후 정렬
    dedup: dict[int, tuple[int, int, bool]] = {}
    for shot_idx, ts, prio in sorted(items, key=lambda x: (x[1], x[0])):
        prev = dedup.get(ts)
        if prev is None or (prio and not prev[2]):
            dedup[ts] = (shot_idx, ts, prio)
    ordered = list(dedup.values())
    if len(ordered) <= max_frames:
        return [(s, t) for s, t, _ in ordered]
    # 상한 초과 시 짧은 반응 샷·클로즈업을 우선 보존하고 나머지 균등 축소
    kept_prio = [entry for entry in ordered if entry[2]]
    if len(kept_prio) >= max_frames:
        step = len(kept_prio) / float(max_frames)
        picked = [kept_prio[min(len(kept_prio) - 1, int(i * step))] for i in range(max_frames)]
        return [(s, t) for s, t, _ in sorted(picked, key=lambda x: (x[1], x[0]))]
    rest = [entry for entry in ordered if not entry[2]]
    room = max_frames - len(kept_prio)
    step = len(rest) / float(room)
    picked_rest = [rest[min(len(rest) - 1, int(i * step))] for i in range(room)]
    combined = sorted([*kept_prio, *picked_rest], key=lambda x: (x[1], x[0]))
    return [(s, t) for s, t, _ in combined]

# 샷 전수 스윕 응답의 moments 배열 정규화
def parseSweepMoments(raw_text: str) -> list[dict[str, Any]]:
    parsed = json.loads(FENCE_PATTERN.sub("", raw_text.strip()))
    items = parsed.get("moments") if isinstance(parsed, dict) else []
    if not isinstance(items, list):
        return []
    out: list[dict[str, Any]] = []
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
        out.append({
            "timeText": f"{int(mm):02d}:{int(ss):02d}",
            "timestampMs": ts_ms,
            "sceneType": s_type if s_type in ALLOWED_SCENE_TYPES else "UNCLEAR",
            "summary": summary,
        })
    return out

# 1단계 모든 샷의 대표 프레임 시트를 배치 스윕해 사각지대 논란 시각 탐색
def sweepShots(
    source: Path | str,
    shots: Sequence[Shot],
    *,
    grid_cols: int = 4,
    grid_rows: int = 4,
    sheets_per_call: int = 2,
    timeout_sec: float = DEFAULT_TIMEOUT_SEC,
    budget_sec: float = 75.0,
    check_cancelled: Callable[[], None] | None = None,
    transport: TransportFn | None = None,
    api_key: str | None = None,
    models: Sequence[str] | None = None,
) -> dict[str, Any]:
    if not shots:
        return sweepVideo(
            source,
            timeout_sec=timeout_sec,
            transport=transport,
            api_key=api_key,
            models=models,
        )
    key = (api_key if api_key is not None else os.environ.get("GEMINI_API_KEY", "")).strip()
    if not key:
        return {"status": "SKIPPED", "model": None, "calls": 0, "moments": []}
    cap = cv2.VideoCapture(str(source))
    if not cap.isOpened():
        return {"status": "UNAVAILABLE", "model": None, "calls": 0, "moments": []}
    tile_w, tile_h = 320, 180
    per_sheet = max(1, grid_cols * grid_rows)
    chain = modelChain(models)
    sheets: list[tuple[bytes, int, int]] = []
    try:
        fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        duration_ms = int(round((total_frames / fps) * 1000)) if fps > 0 and total_frames > 0 else 0
        targets = shotSweepTimestamps(shots, duration_ms)
        for start_i in range(0, len(targets), per_sheet):
            chunk = targets[start_i : start_i + per_sheet]
            canvas = np.zeros(
                (SHEET_HEADER_HEIGHT + grid_rows * tile_h, grid_cols * tile_w, 3),
                dtype=np.uint8,
            )
            canvas[:SHEET_HEADER_HEIGHT, :] = (24, 30, 42)
            header = f"SWEEP {clockText(chunk[0][1])}-{clockText(chunk[-1][1])} ({len(chunk)} shots)"
            cv2.putText(canvas, header, (8, 19), cv2.FONT_HERSHEY_SIMPLEX, 0.52, (240, 244, 250), 1, cv2.LINE_AA)
            kept: list[int] = []
            for slot, (_shot_idx, ts_ms) in enumerate(chunk):
                if fps > 0:
                    target_frame = int(round((ts_ms / 1000.0) * fps))
                    if total_frames > 0:
                        target_frame = max(0, min(total_frames - 1, target_frame))
                    cap.set(cv2.CAP_PROP_POS_FRAMES, target_frame)
                else:
                    cap.set(cv2.CAP_PROP_POS_MSEC, float(ts_ms))
                ok, frame = cap.read()
                if not ok or frame is None:
                    continue
                tile = cv2.resize(frame, (tile_w, tile_h), interpolation=cv2.INTER_AREA)
                drawTileStamp(tile, ts_ms)
                r = slot // grid_cols
                c = slot % grid_cols
                y0 = SHEET_HEADER_HEIGHT + r * tile_h
                x0 = c * tile_w
                canvas[y0 : y0 + tile_h, x0 : x0 + tile_w] = tile
                kept.append(ts_ms)
            if not kept:
                continue
            ok, encoded = cv2.imencode(".jpg", canvas, [int(cv2.IMWRITE_JPEG_QUALITY), 80])
            if ok:
                sheets.append((encoded.tobytes(), kept[0], kept[-1]))
    finally:
        cap.release()
    if not sheets:
        return {"status": "UNAVAILABLE", "model": None, "calls": 0, "moments": []}
    prompt_head = "\n".join([
        "축구 중계 하이라이트의 모든 샷 대표 프레임 시트에서 판정·VAR 논란 후보 시각만 골라 JSON으로 응답하라.",
        "찾을 대상 (한 컷이라도 보이면 반드시 포함):",
        "1. 안면·머리 가격, 출혈, 선수가 얼굴 감싸고 쓰러짐, 의료진 투입 (FACE_STRIKE_OR_INJURY, INJURY_STOPPAGE)",
        "2. 박스 안/주변 핸드볼 의혹, 선수가 팔을 들어 핸드볼 어필·항의 (HANDBALL_APPEAL)",
        "3. 박스 안 발걸림·넘어짐 후 PK 미선언·코너킥/속행 의심 (PENALTY_NON_CALL, FOUL_CONTEST)",
        "4. 주심 옐로/레드카드 제시, 거친 태클, 시간 지연/항의 경고 (CARD_SEVERITY_REVIEW, DELAY_OR_DISSENT_CARD)",
        "5. VAR 자막·모니터, 부심 오프사이드 깃발, 선수단 심판 항의, 득점 취소 의심 (VAR_REVIEW, OFFSIDE_FLAG, PROTEST_CONFRONTATION, GOAL_DISALLOWED_SUSPECT)",
        "제외 대상: 평범한 패스/크로스/슈팅, 문제없는 득점 세리머니(좌상단 GOAL 배너·점수 변화·같은 팀 동료 포옹/겹침·관중 환호), 경기 전후 인트로·아웃트로, 단순 감독·관중 샷.",
        "반칙 확정·오심 판정·실명 기재 금지. 보이는 사실만 한글 1줄 요약.",
        "허용 sceneType: FACE_STRIKE_OR_INJURY | HANDBALL_APPEAL | PENALTY_NON_CALL | CARD_SEVERITY_REVIEW | DELAY_OR_DISSENT_CARD | FOUL_CONTEST | VAR_REVIEW | OFFSIDE_FLAG | INJURY_STOPPAGE | PROTEST_CONFRONTATION | GOAL_DISALLOWED_SUSPECT",
        '응답 형식: {"moments":[{"timeText":"MM:SS","sceneType":"...","summary":"한글 한 줄"}]}',
    ])
    moments: list[dict[str, Any]] = []
    calls = 0
    used_model: str | None = None
    partial = False
    started = time.monotonic()
    batch = max(1, min(3, int(sheets_per_call)))
    for offset in range(0, len(sheets), batch):
        if check_cancelled is not None:
            check_cancelled()
        if time.monotonic() - started >= budget_sec:
            partial = True
            break
        group = sheets[offset : offset + batch]
        ranges = ", ".join(f"{clockText(s)}~{clockText(e)}" for _, s, e in group)
        parts: list[dict[str, Any]] = [{"text": f"{prompt_head}\n구간: {ranges}"}]
        for jpeg, s_ms, e_ms in group:
            parts.append({"text": f"시트 {clockText(s_ms)}~{clockText(e_ms)}"})
            parts.append({"inline_data": {"mime_type": "image/jpeg", "data": base64.b64encode(jpeg).decode("ascii")}})
        calls += 1
        raw_text, chosen, rate_limited = callGemini(
            parts, chain, key, timeout_sec=timeout_sec, transport=transport
        )
        if chosen:
            used_model = chosen
            chain = (chosen, *(m for m in chain if m != chosen))
        if raw_text is None:
            partial = True
            if rate_limited:
                break
            continue
        try:
            moments.extend(parseSweepMoments(raw_text))
        except Exception as err:
            logger.warning("crosscheck-sweep-parse-error error=%s", type(err).__name__)
            partial = True
    # 동일 시각(±2초) 중복 제거
    deduped: list[dict[str, Any]] = []
    for item in sorted(moments, key=lambda x: x["timestampMs"]):
        if deduped and abs(item["timestampMs"] - deduped[-1]["timestampMs"]) <= 2000:
            continue
        deduped.append(item)
    return {
        "status": "PARTIAL" if partial else ("COMPLETED" if calls > 0 else "UNAVAILABLE"),
        "model": used_model,
        "calls": calls,
        "moments": deduped,
    }

# 두 시각 구간 사이에 의미 있는 라이브 경기 재개 샷이 있는지 확인
def hasLivePlayBetween(shots: Sequence[Shot], prev_end_ms: int, next_start_ms: int) -> bool:
    return any(
        s.camera_angle == "PITCH_WIDE"
        and s.is_replay is not True
        and s.start_ms >= prev_end_ms - 1_000
        and s.end_ms <= next_start_ms
        and (s.end_ms - s.start_ms) >= 3_000
        for s in shots
    )

# 스윕 포착 시각을 직전 라이브 원인과 반응 컷 끝까지 묶어 후보 확장 또는 주입
def mergeSweepCandidates(
    candidates: Sequence[Candidate],
    shots: Sequence[Shot],
    moments: Sequence[Mapping[str, Any]],
    duration_ms: int,
    *,
    max_added: int = 8,
) -> tuple[Candidate, ...]:
    if not moments:
        return tuple(candidates)
    valid_ts = sorted(
        int(m["timestampMs"])
        for m in moments
        if isinstance(m.get("timestampMs"), (int, float))
        and not isinstance(m.get("timestampMs"), bool)
        and int(m["timestampMs"]) >= 0
    )
    if not valid_ts:
        return tuple(candidates)
    # 12초 이내 인접 반응 컷을 하나의 에피소드로 군집화
    episodes: list[tuple[int, int]] = []
    ep_lo = valid_ts[0]
    ep_hi = valid_ts[0]
    for ts in valid_ts[1:]:
        if ts - ep_hi <= 12_000:
            ep_hi = ts
        else:
            episodes.append((ep_lo, ep_hi))
            ep_lo = ts
            ep_hi = ts
    episodes.append((ep_lo, ep_hi))

    upper = max(0, duration_ms) if duration_ms > 0 else None
    working = list(candidates)
    tails: dict[int, int] = {pos: item.end_ms for pos, item in enumerate(working)}
    next_index = max((item.index for item in working), default=-1) + 1
    added = 0
    for start_ep, end_ep in episodes:
        # 직전 와이드 라이브 샷 시작점을 원인 구간으로 포함
        wide_starts = [
            s.start_ms
            for s in shots
            if s.camera_angle == "PITCH_WIDE"
            and s.is_replay is not True
            and start_ep - 14_000 <= s.start_ms <= start_ep
        ]
        win_start = wide_starts[0] if wide_starts else max(0, start_ep - 10_000)
        cover_ends = [s.end_ms for s in shots if s.start_ms <= end_ep <= s.end_ms]
        win_end = max(end_ep + 3_000, cover_ends[0] if cover_ends else end_ep + 3_000)
        if upper is not None:
            win_end = min(win_end, upper)
        if win_end - win_start < 6_000:
            win_start = max(0, win_end - 6_000)
        if win_end - win_start > 24_000:
            win_start = max(0, win_end - 24_000)
        if win_end <= win_start:
            continue

        # 기존 후보 중 리플레이 스킵·VAR 대기 화면이 아닌 겹침·연속 중단 후보 탐색
        match_pos: int | None = None
        for pos, existing in enumerate(working):
            if "BROADCAST_REPLAY_SKIP" in existing.reasons or "VAR_WAIT_SCREEN" in existing.reasons:
                continue
            cluster_end = tails.get(pos, existing.end_ms)
            adjacent = win_start <= cluster_end + 3_000 and win_end >= existing.start_ms - 3_000
            if adjacent and not hasLivePlayBetween(shots, cluster_end, start_ep):
                match_pos = pos
                break

        if match_pos is not None:
            existing = working[match_pos]
            merged_lo = min(existing.start_ms, win_start)
            merged_hi = max(existing.end_ms, win_end)
            if merged_hi - merged_lo > 28_000:
                merged_lo = existing.start_ms
                merged_hi = min(merged_hi, existing.start_ms + 28_000)
            new_reasons = list(existing.reasons)
            for tag in (SWEEP_REASON, "LOCAL_OBSERVER_EVIDENCE_REQUIRED"):
                if tag not in new_reasons:
                    new_reasons.append(tag)
            working[match_pos] = replace(
                existing,
                start_ms=merged_lo,
                end_ms=merged_hi,
                anchor_ms=max(merged_lo, min(merged_hi, existing.anchor_ms)),
                reasons=tuple(new_reasons),
            )
            tails[match_pos] = max(tails.get(match_pos, existing.end_ms), win_end)
        elif added < max_added:
            working.append(
                Candidate(
                    index=next_index,
                    category="OTHER",
                    start_ms=win_start,
                    end_ms=win_end,
                    anchor_ms=max(win_start, min(win_end, start_ep)),
                    confidence=0.85,
                    camera_sufficiency="MEDIUM",
                    reasons=(SWEEP_REASON, "LOCAL_OBSERVER_EVIDENCE_REQUIRED"),
                    shot_indices=(),
                )
            )
            tails[len(working) - 1] = win_end
            next_index += 1
            added += 1
    return tuple(working)
