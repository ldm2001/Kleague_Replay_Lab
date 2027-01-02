from __future__ import annotations
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
import math
import os
import subprocess
import time
from pathlib import Path
from typing import Callable
from ..domain.models import Candidate, Evidence, VideoMetadata
from .frames import frame
from .streams import (
    ClipAudioResult,
    clipStreams,
    decoderArgs,
    hwaccel,
    outputStreams,
    streamCache,
)

# 생성된 음향의 전체 디코딩과 실제 표본 출력 확인
# 거짓은 출력 부재와 디코딩 오류 및 검증 시간 초과 등을 포함하며 원본 손상 확정 아님
def audioOutput(path: Path, timeout: float) -> bool:
    # 크기 상한 밖의 출력은 디코딩하지 않고 거부
    if not path.is_file() or not 0 < path.stat().st_size <= 50 * 1024 * 1024:
        return False
    try:
        # 실제 출력 음향을 끝까지 디코딩하고 오류와 진행 기록 수집
        result = subprocess.run(
            [
                "ffmpeg", "-nostdin", "-v", "error", "-xerror",
                "-i", str(path), "-map", "0:a:0", "-vn", "-sn", "-dn",
                "-f", "null", "-", "-progress", "pipe:1",
            ],
            capture_output=True,
            text=True,
            timeout=max(0.001, timeout),
            check=False,
        )
        # 정상 종료와 오류 없음 및 실제 디코딩 종료를 함께 확인
        if result.returncode != 0 or result.stderr.strip():
            return False
        # 마지막 진행 기록으로 빈 음향 출력을 구별
        fields = dict(line.split("=", 1) for line in result.stdout.splitlines() if "=" in line)
        return fields.get("progress") == "end" and int(fields["out_time_us"]) > 0
    # 검증 불가 출력은 보존 성공으로 승격하지 않음
    except (OSError, subprocess.TimeoutExpired, KeyError, ValueError):
        return False

# 증거 클립 생성
def clip(source: Path, destination: Path, start_ms: int, end_ms: int) -> ClipAudioResult:
    # 클립 길이 계산
    duration = max(0.2, (end_ms - start_ms) / 1000)
    # 클립에 사용할 영상·음향 스트림과 원본 시간 원점 읽음
    selected = clipStreams(source)
    # 후보 상대 시각을 원본 스트림의 절대 시작 시각으로 변환
    source_start = selected.video_origin_seconds + start_ms / 1000
    # 같은 원본 시간축에서 클립 종료 시각 계산
    source_end = source_start + duration
    # 50메비바이트 업로드 상한 내 컨테이너 여유 확보와 비트 전송률 제어
    # 길이 대신 품질 제한과 파일 크기 옵션의 구간 절단 위험
    audio_rate = (
        max(128_000, 64_000 * (selected.audio_channels or 0))
        if selected.audio_index is not None
        else 0
    )
    # 전체 길이를 보존하도록 용량 예산에서 음향을 뺀 영상 전송률 계산
    rate = min(6_000_000, int(44 * 1024 * 1024 * 8 / (duration + 2)) - audio_rate)
    # 요청한 클립 길이에 배정할 영상 전송률이 남는지 확인
    if rate <= 0:
        # 길이를 자르는 대신 용량 예산이 성립하지 않는 요청 거부
        raise ValueError("clip-duration-invalid")
    # 모의 스트림 객체와 실제 스트림 메타데이터 모두에서 선택 영상 속성 안전 조회
    video_fps = getattr(selected, "video_fps", None)
    video_width = getattr(selected, "video_width", None) or 0
    video_height = getattr(selected, "video_height", None) or 0
    video_codec = getattr(selected, "video_codec", None)
    # 고프레임 원본은 클립 전송 용량과 인코딩 시간 절감을 위해 30fps로 상한 조정
    fps_filter = ",fps=30" if video_fps is not None and video_fps > 35.0 else ""
    # 선택한 두 스트림에 동일한 절대 시각 구간을 적용해 원래 간격 보존
    # 음향 재표본화로 원본 패킷 시각의 빈 구간 보충
    video_filter = (
        f"[0:{selected.video_index}]trim=start={source_start:.6f}:end={source_end:.6f},"
        f"setpts=PTS-{source_start:.6f}/TB{fps_filter},scale=-2:min(720\\,ih)[v]"
    )
    # 음향에도 같은 절대 구간과 시간 원점 이동을 적용하는 필터 생성
    audio_filter = (
        f";[0:{selected.audio_index}]atrim=start={source_start:.6f}:end={source_end:.6f},"
        f"asetpts=PTS-{source_start:.6f}/TB,aresample=async=1:first_pts=0[a]"
        if selected.audio_index is not None
        else ""
    )
    # macOS 하드웨어 인코더는 최소 해상도 이상 실영상에서만 활성화
    use_videotoolbox = (
        hwaccel(encoder=True)
        and video_width >= 128
        and video_height >= 128
    )

    # 음향 보존과 하드웨어 가속 여부별 미디어 명령 인자 구성
    def command(include_audio: bool, *, hardware: bool) -> list[str]:
        # 입력 디코더 하드웨어 가속 인자 계산
        hw_in = decoderArgs(video_codec) if hardware else []
        # 하드웨어 인코더 또는 소프트웨어 x264 인코더 인자 구성
        encoder_args = (
            [
                "-c:v",
                "h264_videotoolbox",
                "-b:v",
                str(min(rate, 4_000_000)),
                "-maxrate",
                str(rate),
                "-bufsize",
                str(rate * 2),
                "-profile:v",
                "high",
                "-prio_speed",
                "1",
                "-allow_sw",
                "1",
            ]
            if hardware
            else [
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-crf",
                "23",
                "-maxrate",
                str(rate),
                "-bufsize",
                str(rate * 2),
                "-threads",
                str(min(8, max(2, os.cpu_count() or 2))),
            ]
        )
        # 시간 보존·크기 제한·호환 코덱을 지정한 인코더 인자 목록 반환
        return [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-xerror",
            "-copyts",
            *hw_in,
            *(
                ["-ss", f"{source_start - selected.media_origin_seconds - 2.0:.3f}"]
                if start_ms > 2_000
                else []
            ),
            "-i",
            str(source),
            "-filter_complex",
            video_filter + (audio_filter if include_audio else ""),
            "-map",
            "[v]",
            *(
                ["-map", "[a]", "-c:a", "aac", "-b:a", str(audio_rate)]
                if include_audio
                else ["-an"]
            ),
            *encoder_args,
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            "-t",
            f"{duration:.3f}",
            str(destination),
        ]

    # 최초 인코딩과 음향 제외 재시도가 공유할 전체 기한 설정
    deadline = time.monotonic() + 60

    # 음향 포함 여부별 증거 클립 인코딩
    def encoding(include_audio: bool) -> subprocess.CompletedProcess[str]:
        try:
            # 하드웨어 가속 가능 시 우선 실행하고 오류면 소프트웨어 x264로 즉시 폴백
            result = subprocess.run(
                command(include_audio, hardware=use_videotoolbox),
                capture_output=True,
                text=True,
                timeout=max(0.001, deadline - time.monotonic()),
                check=False,
            )
            if use_videotoolbox and (result.returncode != 0 or bool(result.stderr.strip())):
                destination.unlink(missing_ok=True)
                result = subprocess.run(
                    command(include_audio, hardware=False),
                    capture_output=True,
                    text=True,
                    timeout=max(0.001, deadline - time.monotonic()),
                    check=False,
                )
            return result
        # 클립 생성용 외부 미디어 실행 파일 누락 처리
        except FileNotFoundError as error:
            # 도구 누락을 영상 사건 부재와 구별해 알림
            raise RuntimeError("media-tool-missing") from error
        # 인코딩이 남은 실행 기한을 넘긴 경우 처리
        except subprocess.TimeoutExpired as error:
            # 클립 생성 시간 초과를 작업 오류로 전달
            raise RuntimeError("clip-timeout") from error

    # 보존할 원본 음향 스트림 존재 여부 계산
    include_audio = selected.audio_index is not None
    # 가능하면 원본 소리를 포함하여 전체 구간 인코딩
    result = encoding(include_audio)
    # 오류 수준 로그를 출력한 인코딩은 종료 코드가 영이어도 실패로 분류
    encode_failed = result.returncode != 0 or bool(result.stderr.strip())
    # 인코딩 성공 후에도 출력 음향의 실제 디코딩 가능 여부 확인
    output_failed = (
        include_audio and not encode_failed
        and not audioOutput(destination, deadline - time.monotonic())
    )
    # 음향 제외 재시도 여부 초기화
    retried_video_only = False
    # 음향 포함 인코딩이 실패했을 때 영상 단독 재시도 허용
    if include_audio and (encode_failed or output_failed):
        # 영상 전체 재시도 성공 시에만 음향 누락 분류 허용
        # 독립적인 영상 실패는 클립 실패로 유지
        result = encoding(False)
        # 음향 포함 실패 후 영상만 재시도한 이력 보존
        retried_video_only = True
    # 최종 인코더 실행의 실패 여부 확인
    if result.returncode != 0 or result.stderr.strip():
        # 완성되지 않은 클립을 증거로 채택하지 않고 중단
        raise RuntimeError("clip-write-failed")
    # 인코더 종료 후 실제 비어 있지 않은 파일 생성 확인
    if not destination.is_file() or destination.stat().st_size <= 0:
        # 완성되지 않은 클립을 증거로 채택하지 않고 중단
        raise RuntimeError("clip-write-failed")
    # 완성된 클립이 업로드 용량 상한을 지키는지 확인
    if destination.stat().st_size > 50 * 1024 * 1024:
        # 시간을 절단하지 않고 과대 클립 생성 실패 알림
        raise RuntimeError("clip-size-limit")
    # 생성된 파일에서 실제 영상 길이와 소리 스트림 확인
    video_duration, output_has_audio = outputStreams(destination)
    # 허용 오차보다 짧게 잘린 증거 클립인지 확인
    if video_duration < duration - 0.10:
        # 요청 구간을 온전히 포함하지 못한 클립 거부
        raise RuntimeError("clip-duration-short")
    # 원본 음향 스트림에 지원 제한이 있었는지 확인
    if selected.audio_issue is not None:
        # 음향 미지원 생략 상태와 원인 반환
        return ClipAudioResult("OMITTED_UNSUPPORTED", selected.audio_issue)
    # 원본에 보존할 음향 스트림이 없는지 확인
    if selected.audio_index is None:
        # 원본 무음 상태를 디코딩 실패와 구별해 반환
        return ClipAudioResult("ABSENT", "SOURCE_AUDIO_ABSENT")
    # 음향 포함 실패 후 영상 단독 생성으로 성공했는지 확인
    if retried_video_only:
        # 영상 성공과 음향 보존 실패를 별도 상태로 반환
        return ClipAudioResult(
            "OMITTED_DECODE_FAILED",
            "AUDIO_OUTPUT_DECODE_FAILED_VIDEO_RETRY_SUCCEEDED"
            if output_failed else "AV_ENCODE_FAILED_VIDEO_RETRY_SUCCEEDED",
        )
    # 인코딩 성공 응답과 달리 출력 음향이 없는지 확인
    if not output_has_audio:
        # 소리 출력 누락을 원본 무음과 구별해 반환
        return ClipAudioResult("OMITTED_DECODE_FAILED", "AUDIO_OUTPUT_EMPTY")
    # 증거 클립에 원본 음향이 포함된 상태 반환
    return ClipAudioResult("PRESERVED")

# 클립 근거 보장 대상 후보 여부 반환
# 열점 후보는 요약에 남은 정밀 관측 표시와 무관하게 포함하고 화면 표시 판단은 웹이 담당
def clipTarget(item: Candidate) -> bool:
    if item.broadcast_cue is None and (
        "BROADCAST_REPLAY_SKIP" in item.reasons or "VAR_WAIT_SCREEN" in item.reasons
    ):
        return False
    return (
        item.scene_event is not None
        or item.broadcast_cue is not None
        or "LOCAL_OBSERVER_EVIDENCE_REQUIRED" in item.reasons
        or "PITCH_HOTSPOT" in item.reasons
    )

# 1단계 증거 상한 내 후보 우선순위 정렬 키 계산
def targetPriority(item: Candidate) -> tuple[int, float, int]:
    reasons = set(item.reasons)
    if item.broadcast_cue is not None:
        return (0, -item.confidence, item.index)
    if "BROADCAST_VAR_OVERLAY" in reasons or "BROADCAST_SCORE_REVERT" in reasons:
        return (1, -item.confidence, item.index)
    if "BROADCAST_REPLAY_ORIGIN" in reasons or "PENALTY_PRECEDING_PLAY" in reasons:
        return (2, -item.confidence, item.index)
    if "BROADCAST_STOP_PATTERN" in reasons:
        return (3, -item.confidence, item.index)
    if "PITCH_HOTSPOT" in reasons:
        return (4, -item.confidence, item.index)
    return (5, -item.confidence, item.index)

# 후보 증거 묶음 생성
def evidence(
    source: Path | str,
    output: Path | str,
    metadata: VideoMetadata,
    candidate_list: tuple[Candidate, ...],
    *,
    max_clips: int = 8,
    check_cancelled: Callable[[], None] | None = None,
    progress: Callable[[str, int, str], None] | None = None,
    clip_frames_only: bool = False,
    workers: int = 1,
) -> tuple[Evidence, ...]:
    # 입력 경로 정규화
    source_path = Path(source).resolve()
    # 출력 경로 정규화
    root = Path(output).resolve()
    # 프레임 폴더 준비
    frame_root = root / "frames"
    # 클립 폴더 준비
    clip_root = root / "clips"
    # 프레임 폴더 생성
    frame_root.mkdir(parents=True, exist_ok=True)
    # 클립 폴더 생성
    clip_root.mkdir(parents=True, exist_ok=True)

    # 관측 사건과 열점 후보의 클립 보장과 일반 후보의 잔여 용량 제한
    clips = {item.index for item in candidate_list if clipTarget(item)}
    # 관측 근거 필수 클립을 확보한 뒤 일반 후보에 남은 개수 계산
    remaining = max(0, max_clips - len(clips))
    # 남은 용량 안에서 후보 점수가 높은 일반 후보를 클립 대상으로 추가
    clips.update(
        item.index
        for item in sorted(
            (item for item in candidate_list if item.index not in clips),
            key=lambda item: item.confidence,
            reverse=True,
        )[:remaining]
    )
    # 운영 모드에서는 클립 대상 후보만 프레임을 생성해 미노출 저신호 추출 제거
    targets = [
        item
        for item in candidate_list
        if not clip_frames_only or item.index in clips
    ]
    # 1단계 전송 증거 상한(128개) 유지를 위해 프레임과 클립 쌍을 64후보로 제한
    if clip_frames_only and len(targets) > 64:
        targets = sorted(targets, key=targetPriority)[:64]
    targets = sorted(targets, key=lambda item: item.index)

    # 단일 후보의 대표 프레임과 선택 클립 생성
    def itemEvidence(candidate: Candidate) -> list[Evidence]:
        # 후보 프레임 추출 전 작업 취소 확인
        if check_cancelled is not None:
            # 임대 상실 시 남은 후보의 외부 추출 중단
            check_cancelled()
        # 후보별 증거 목록 초기화
        items: list[Evidence] = []
        # 프레임 파일 경로 구성
        destination = frame_root / f"candidate-{candidate.index:04d}-frame-01.jpg"
        # 분수 프레임률에서 구간 끝·영상 끝 정점이 다음 프레임으로 넘어가지 않도록 여유 클램프
        frame_step_ms = math.ceil(1000.0 / metadata.fps) if metadata.fps > 0 else 34
        target_ms = min(candidate.anchor_ms, max(candidate.start_ms, candidate.end_ms - frame_step_ms))
        if metadata.duration_ms > 0 and target_ms > metadata.duration_ms - 2 * frame_step_ms:
            target_ms = max(candidate.start_ms, metadata.duration_ms - 2 * frame_step_ms)
        # 프레임 저장과 실제 디코딩 시각 읽음
        actual_ms = frame(source_path, destination, target_ms)
        if type(actual_ms) is not int:
            raise RuntimeError("frame-timestamp-invalid")
        if not (
            0 <= actual_ms <= metadata.duration_ms
            and candidate.start_ms <= actual_ms <= candidate.end_ms
            and target_ms <= actual_ms
        ):
            raise RuntimeError("frame-timestamp-out-of-bounds")
        # 프레임 결과 추가
        items.append(
            Evidence(
                candidate.index,
                "FRAME",
                destination,
                actual_ms,
                actual_ms,
                actual_ms,
            )
        )
        # 현재 후보가 영상 클립 확보 대상으로 선정되었는지 확인
        if candidate.index in clips:
            # 클립 인코딩 전 작업 취소 확인
            if check_cancelled is not None:
                # 임대 상실 시 클립 인코딩 시작 중단
                check_cancelled()
            # 클립 파일 경로 구성
            clip_destination = clip_root / f"candidate-{candidate.index:04d}.mp4"
            # 클립 저장
            audio_result = clip(source_path, clip_destination, candidate.start_ms, candidate.end_ms)
            # 클립 결과 추가
            items.append(
                Evidence(
                    candidate.index,
                    "CLIP",
                    clip_destination,
                    candidate.anchor_ms,
                    candidate.start_ms,
                    candidate.end_ms,
                    audio_status=(
                        audio_result.status if isinstance(audio_result, ClipAudioResult) else None
                    ),
                    audio_reason=(
                        audio_result.reason if isinstance(audio_result, ClipAudioResult) else None
                    ),
                )
            )
        # 후보 단위 증거 목록 반환
        return items

    # 진행률 중복 보고 방지를 위한 직전 값 초기화
    last_percent: int | None = None
    total = len(targets)

    # 완료된 후보 수 기준으로 90에서 98 사이 진행률 보고
    def status(done: int) -> None:
        nonlocal last_percent
        if progress is None or total <= 0:
            return
        percent = 90 + min(8, int(8 * done / total))
        if percent != last_percent:
            last_percent = percent
            progress("BUILDING_EVIDENCE", percent, "candidate-evidence")

    # 증거 결과 초기화
    result: list[Evidence] = []
    # 한 작업의 반복 ffprobe 호출을 막기 위해 스트림 조회 캐시 활성화
    with streamCache(source_path):
        # 병렬 워커가 지정된 운영 경로에서는 후보별 증거 추출 병렬 실행
        if workers > 1 and len(targets) > 1:
            # 후보별 결과를 인덱스 순서로 재조립할 슬롯 준비
            buckets: list[list[Evidence]] = [[] for _ in targets]
            with ThreadPoolExecutor(max_workers=min(workers, len(targets))) as pool:
                # 원본 스트림 캐시 문맥을 스레드마다 안전하게 전달
                futures = [
                    (position, pool.submit(copy_context().run, itemEvidence, candidate))
                    for position, candidate in enumerate(targets)
                ]
                for done, (position, future) in enumerate(futures, start=1):
                    buckets[position] = future.result()
                    status(done)
            for bucket in buckets:
                result.extend(bucket)
        else:
            # 후보 경계 취소 계약을 보존하며 순차 추출과 진행 보고 실행
            for done, candidate in enumerate(targets, start=1):
                result.extend(itemEvidence(candidate))
                status(done)
    # 증거 결과 반환
    return tuple(result)
