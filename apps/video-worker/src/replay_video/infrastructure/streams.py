"""영상·음향 증거 클립의 최소 스트림·시간축 계약"""

from __future__ import annotations
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from functools import lru_cache
import json
import math
import os
from pathlib import Path
import subprocess
import sys
from typing import Iterator

# 한 증거 생성 호출 안에서 원본 스트림 조회를 공유할 문맥 캐시 선언
_STREAM_CACHE: ContextVar[dict[Path, list[dict]] | None] = ContextVar("stream_cache", default=None)


@dataclass(frozen=True, slots=True)
class ClipStreams:
    # 클립으로 추출할 원본 영상 스트림 번호 보존
    video_index: int
    # 영상 상대 시각을 원본 절대 시각으로 바꿀 영상 원점 보존
    video_origin_seconds: float
    # 영상과 음향 중 먼저 시작하는 미디어 원점 보존
    media_origin_seconds: float
    # 클립에 보존할 원본 음향 스트림 번호 또는 없음 보존
    audio_index: int | None
    # 혼합하지 않고 보존할 원본 음향 채널 수 기록
    audio_channels: int | None
    # 음향 스트림을 선택하지 못한 지원 제한 사유 보존
    audio_issue: str | None = None
    # 원본 영상 스트림의 코덱 이름 보존
    video_codec: str | None = None
    # 원본 영상 스트림의 가로 픽셀 수 보존
    video_width: int | None = None
    # 원본 영상 스트림의 세로 픽셀 수 보존
    video_height: int | None = None
    # 원본 영상 스트림의 초당 프레임 수 보존
    video_fps: float | None = None


@dataclass(frozen=True, slots=True)
class ClipAudioResult:
    # 클립 음향의 보존·원본 없음·처리 생략 상태 보존
    status: str
    # 음향이 보존되지 못한 구체적인 사유 보존
    reason: str | None = None

# 분수 또는 숫자 문자열의 초당 프레임 수 계산
def frameRate(value: object) -> float | None:
    # 빈 문자열이나 비문자열 형식 제외
    if not isinstance(value, str) or not value:
        return None
    try:
        # 분수 표기의 분자와 분모 분리
        if "/" in value:
            numerator, denominator = value.split("/", 1)
            denom = float(denominator)
            rate = float(numerator) / denom if denom else 0.0
        else:
            rate = float(value)
    except ValueError:
        return None
    # 유한한 양수 프레임 속도만 반환
    return rate if math.isfinite(rate) and rate > 0 else None

# 양수 정수 스트림 크기 파싱
def positiveInt(value: object) -> int | None:
    try:
        parsed = int(value) if isinstance(value, (int, float, str)) else 0
    except ValueError:
        return None
    return parsed if parsed > 0 else None

# macOS 하드웨어 가속 인코더·디코더의 현재 실행 환경 사용 가능 여부 확인
@lru_cache(maxsize=2)
def hwaccel(encoder: bool = False) -> bool:
    # 비맥 환경이거나 명시적으로 가속을 끈 경우 소프트웨어 경로 유지
    if sys.platform != "darwin" or os.environ.get("WORKER_DISABLE_HWACCEL") == "1":
        return False
    # 짧은 합성 화면 인코딩으로 실제 하드웨어 가속 권한과 장치 동작 검증
    command = [
        "ffmpeg",
        "-nostdin",
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=128x128:r=10:d=0.1",
        "-frames:v",
        "1",
        "-c:v",
        "h264_videotoolbox",
        "-pix_fmt",
        "yuv420p",
        "-f",
        "null",
        "-",
    ]
    try:
        result = subprocess.run(command, capture_output=True, text=True, timeout=5, check=False)
    except (OSError, subprocess.TimeoutExpired):
        return False
    return result.returncode == 0

# 지원 코덱과 환경에 맞는 FFmpeg 입력 하드웨어 디코드 인자 반환
def decoderArgs(codec: str | None) -> list[str]:
    # 하드웨어 가속이 사용 불가능하면 추가 인자 없이 반환
    if not hwaccel(encoder=False):
        return []
    # AV1은 소프트웨어 libdav1d 우선 선택을 우회해 네이티브 av1 디코더 명시
    if codec == "av1":
        return ["-hwaccel", "videotoolbox", "-c:v", "av1"]
    # H264와 HEVC는 기본 VideoToolbox 하드웨어 디코더 사용
    if codec in {"h264", "hevc"}:
        return ["-hwaccel", "videotoolbox"]
    return []

# 한 작업 구간 동안 지정 원본의 스트림 조회 결과를 캐시하는 문맥 제공
@contextmanager
def streamCache(path: Path) -> Iterator[None]:
    # 기존 캐시를 보존하고 현재 경로 전용 사전 연결
    current = _STREAM_CACHE.get()
    merged = dict(current) if current is not None else {}
    token = _STREAM_CACHE.set(merged)
    try:
        yield
    finally:
        # 문맥 종료 시 이전 캐시 상태 복원
        _STREAM_CACHE.reset(token)

# 영상·음향 스트림 메타데이터 읽음
def mediaStreams(path: Path) -> list[dict]:
    # 활성 문맥 캐시에 같은 원본 경로의 스트림 목록이 있는지 확인
    cache = _STREAM_CACHE.get()
    key = path.resolve() if cache is not None else None
    if cache is not None and key is not None and key in cache:
        return cache[key]
    try:
        # 제한된 시간 안에 원본 스트림 메타데이터 조회
        result = subprocess.run(
            ["ffprobe", "-v", "error", "-print_format", "json", "-show_streams", str(path)],
            capture_output=True,
            text=True,
            timeout=20,
            check=False,
        )
    # 미디어 검사 실행 파일 누락 처리
    except FileNotFoundError as error:
        # 검사 도구가 없어 스트림을 확인할 수 없음을 알림
        raise RuntimeError("media-tool-missing") from error
    # 스트림 조회 실행 기한 초과 처리
    except subprocess.TimeoutExpired as error:
        # 스트림 검사 시간 초과를 작업 오류로 전달
        raise RuntimeError("media-probe-timeout") from error
    # 미디어 검사기 종료 상태 확인
    if result.returncode != 0:
        # 스트림을 확인하지 못한 입력 거부
        raise RuntimeError("media-probe-failed")
    try:
        # 검사기의 구조화 출력에서 스트림 목록 읽음
        streams = json.loads(result.stdout)["streams"]
    # 조회 출력의 자료 구조 오류 처리
    except (json.JSONDecodeError, KeyError, TypeError) as error:
        # 원래 파싱 오류를 보존하여 잘못된 조회 결과 알림
        raise RuntimeError("media-probe-invalid") from error
    # 스트림 목록이 예상한 배열 구조인지 확인
    if not isinstance(streams, list):
        # 해석할 수 없는 스트림 목록 거부
        raise RuntimeError("media-probe-invalid")
    # 활성 문맥 캐시에 스트림 목록 저장
    if cache is not None and key is not None:
        cache[key] = streams
    # 검사기에서 확인한 원본 스트림 목록 반환
    return streams

# 스트림의 원본 시작 시각을 확인하고 초 단위로 반환
def origin(stream: dict) -> float:
    try:
        # 스트림의 실제 시작 시각을 초 단위 실수로 읽음
        value = float(stream["start_time"])
    except (KeyError, TypeError, ValueError) as error:
        # 누락되거나 숫자가 아닌 시간 원점 거부
        raise RuntimeError("clip-timeline-origin-unavailable") from error
    # 시간 원점이 유한한 수치인지 확인
    if not math.isfinite(value):
        # 유한하지 않은 스트림 시간 원점 거부
        raise RuntimeError("clip-timeline-origin-unavailable")
    # 확인한 원본 스트림 시작 시각 반환
    return value

# 첫 실제 영상과 음향 스트림의 클립 생성 정보를 구성
def clipStreams(path: Path) -> ClipStreams:
    # 영상 파일에 포함된 실제 스트림 자료 읽음
    streams = mediaStreams(path)
    # 표지 그림을 제외한 첫 실제 영상 스트림 선택
    video = next(
        (
            item
            for item in streams
            if isinstance(item, dict)
            and item.get("codec_type") == "video"
            and not bool((item.get("disposition") or {}).get("attached_pic"))
        ),
        None,
    )
    # 실제 영상 스트림이 존재하는지 확인
    if video is None:
        # 클립으로 추출할 영상 스트림이 없는 원본 거부
        raise RuntimeError("video-stream-missing")
    # 원본에 포함된 첫 음향 스트림 선택
    audio = next(
        (item for item in streams if isinstance(item, dict) and item.get("codec_type") == "audio"),
        None,
    )
    try:
        # 영상 스트림 선택에 필요한 정수 번호 읽음
        video_index = int(video["index"])
    except (KeyError, TypeError, ValueError) as error:
        # 영상 스트림 번호가 없거나 잘못된 입력 거부
        raise RuntimeError("clip-stream-metadata-invalid") from error
    # 원본 영상의 절대 시간 원점 확인
    video_origin = origin(video)
    # 원본 영상의 코덱과 해상도 및 초당 프레임 수 추출
    video_codec = str(video["codec_name"]) if isinstance(video.get("codec_name"), str) else None
    video_width = positiveInt(video.get("width"))
    video_height = positiveInt(video.get("height"))
    video_fps = frameRate(video.get("avg_frame_rate")) or frameRate(video.get("r_frame_rate"))
    # 음향 스트림이 없는 원본인지 확인
    if audio is None:
        # 영상 원점만 사용하며 원본 음향 없음 상태 반환
        return ClipStreams(
            video_index,
            video_origin,
            video_origin,
            None,
            None,
            None,
            video_codec,
            video_width,
            video_height,
            video_fps,
        )
    try:
        # 원본 음향 스트림의 정수 번호 읽음
        audio_index = int(audio["index"])
        # 원본 음향 채널 수 읽음
        channels = int(audio["channels"])
    # 음향 형식 정보가 없거나 수치가 아닌 경우 처리
    except (KeyError, TypeError, ValueError):
        # 음향 형식 정보가 부족한 경우 영상만 선택하고 미지원 사유 반환
        return ClipStreams(
            video_index,
            video_origin,
            video_origin,
            None,
            None,
            "AUDIO_METADATA_UNSUPPORTED",
            video_codec,
            video_width,
            video_height,
            video_fps,
        )
    # 강제 혼합 없이 보존할 수 있는 음향 채널 범위 확인
    if not 1 <= channels <= 8:
        # 원본 근거 상쇄나 재배치를 유발할 강제 채널 혼합 금지
        return ClipStreams(
            video_index,
            video_origin,
            video_origin,
            None,
            None,
            "CHANNEL_COUNT_UNSUPPORTED",
            video_codec,
            video_width,
            video_height,
            video_fps,
        )
    try:
        # 음향의 원본 시작 시각을 영상과 독립적으로 확인
        audio_origin = origin(audio)
    # 음향 시간 원점을 확인하지 못한 경우 생략 사유로 보존
    except RuntimeError:
        # 음향 원점을 알 수 없으면 임의 정렬하지 않고 영상만 선택
        return ClipStreams(
            video_index,
            video_origin,
            video_origin,
            None,
            None,
            "AUDIO_TIMELINE_ORIGIN_UNAVAILABLE",
            video_codec,
            video_width,
            video_height,
            video_fps,
        )
    # 두 스트림의 실제 선후 간격을 유지할 공통 탐색 원점 계산
    media_origin = min(video_origin, audio_origin)
    # 원본 시간 간격과 음향 채널을 보존할 추출 정보 반환
    return ClipStreams(
        video_index,
        video_origin,
        media_origin,
        audio_index,
        channels,
        None,
        video_codec,
        video_width,
        video_height,
        video_fps,
    )

# 생성된 클립의 길이와 음향 스트림 존재 여부를 확인
def outputStreams(path: Path) -> tuple[float, bool]:
    # 영상 파일에 포함된 실제 스트림 자료 읽음
    streams = mediaStreams(path)
    # 표지 그림을 제외한 첫 실제 영상 스트림 선택
    video = next(
        (
            item
            for item in streams
            if isinstance(item, dict)
            and item.get("codec_type") == "video"
            and not bool((item.get("disposition") or {}).get("attached_pic"))
        ),
        None,
    )
    # 실제 영상 스트림이 존재하는지 확인
    if video is None:
        # 완성된 증거 파일에 실제 영상이 없으면 거부
        raise RuntimeError("clip-video-missing")
    try:
        # 출력 클립의 실제 영상 재생 길이 읽음
        duration = float(video["duration"])
    except (KeyError, TypeError, ValueError) as error:
        # 실제 클립 길이를 검증할 수 없는 결과 거부
        raise RuntimeError("clip-duration-unavailable") from error
    # 생성된 영상의 길이가 유한한 양수인지 확인
    if not math.isfinite(duration) or duration <= 0:
        # 비정상적인 길이의 증거 클립 거부
        raise RuntimeError("clip-duration-unavailable")
    # 생성된 클립에 음향 스트림이 실제로 존재하는지 검사
    audio_present = any(
        isinstance(item, dict) and item.get("codec_type") == "audio" for item in streams
    )
    # 출력 영상의 길이와 음향 포함 여부 반환
    return duration, audio_present
