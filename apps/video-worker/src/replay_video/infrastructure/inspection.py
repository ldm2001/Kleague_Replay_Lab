# 타입 표기의 지연 평가 설정
from __future__ import annotations
# 직렬화 자료 읽기와 기록 도구 가져옴
import json
# 거리 계산과 수치 유효성 확인 도구 가져옴
import math
# 원본 파일의 해시 계산 도구 가져옴
import hashlib
# 비동기 디코더 프레임 버퍼와 스레드 도구 가져옴
from dataclasses import dataclass
import os
from pathlib import Path
import queue
import threading
# 작업 취소 확인 함수 형식 가져옴
from typing import Any, Callable
# 진행 보고 간격 측정 도구 가져옴
import time
# 영상 디코딩과 프레임 비교 도구 가져옴
import cv2
import numpy as np
# 프레임 기하와 카메라 이동 관측 함수 가져옴
from .context import FrameContext, field, frameContext, frameImage
# 영상 메타데이터 조회 함수 가져옴
from .probe import videoMeta
# 색상 분포 계산 함수 가져옴
from .signals import Signal, histogram
# 하드웨어 가속 가능 여부 조회 함수 가져옴
from .streams import hwaccel
# 후보 경로와 보정 움직임 조립 추적기 가져옴
from ..application.tracker import CandidateTracker
# 밝은 원형 후보 자료형 가져옴
from ..domain.ball import BallCandidate, BallMotion
# 영상 메타데이터 자료형 가져옴
from ..domain.models import VideoMetadata
# 복수 경로 선택 결과 자료형 가져옴
from ..domain.paths import PathSelection
# 밝은 원형 물체 후보 추출 함수 가져옴
from .ball import ballCandidates
# 코너 출발 영상 패턴 관측기 가져옴
from .corners import CornerRecognizer
# 득점 방송 표시 관측기 가져옴
from .broadcast import BroadcastCueRecognizer

# 메모리 내 추적 표본 요약 튜플 타입 정의
TrackPoint = tuple[int, bool, bool, int | None]


@dataclass(frozen=True, slots=True)
class ScanResult:
    # 2Hz 변화 신호 목록 보존
    signals: tuple[Signal, ...]
    # 추적 진단 요약 사전 보존
    summary: dict[str, Any]
    # 후보별 재집계용 경량 메모리 추적 표본 목록 보존
    track_points: tuple[TrackPoint, ...]

# 밝은 원형 후보를 직렬화 사전으로 변환
def candidateDict(candidate: BallCandidate | None) -> dict[str, float] | None:
    # 후보가 비어 있으면 빈 값 반환
    if candidate is None:
        return None
    # 네 좌표를 평탄 사전으로 반환
    return {
        "x": candidate.x,
        "y": candidate.y,
        "radius": candidate.radius,
        "circularity": candidate.circularity,
    }

# 프레임 기하 맥락을 직렬화 사전으로 변환
def contextDict(context: FrameContext) -> dict[str, Any]:
    # 재귀 복사 없이 직렬화 호환 평탄 사전 반환
    return {
        "width": context.width,
        "height": context.height,
        "grass_ratio": context.grass_ratio,
        "line_segments": [list(segment) for segment in context.line_segments],
        "camera_dx": context.camera_dx,
        "camera_dy": context.camera_dy,
        "residual_motion": context.residual_motion,
        "inlier_ratio": context.inlier_ratio,
        "quality_reason": context.quality_reason,
        "camera_affine": (
            list(context.camera_affine) if context.camera_affine is not None else None
        ),
    }

# 공 움직임 측정 결과를 직렬화 사전으로 변환
def motionDict(motion: BallMotion) -> dict[str, Any]:
    # 움직임 필드를 평탄 사전으로 반환
    return {
        "status": motion.status,
        "track_id": motion.track_id,
        "candidate": candidateDict(motion.candidate),
        "compensated_displacement_px": motion.compensated_displacement_px,
        "stationary_ms": motion.stationary_ms,
        "motion_onset_ms": motion.motion_onset_ms,
        "reason": motion.reason,
    }

# 복수 경로 선택 결과를 직렬화 사전으로 변환
def selectionDict(selection: PathSelection) -> dict[str, Any]:
    # 경로 선택 필드를 평탄 사전으로 반환
    return {
        "candidate": candidateDict(selection.candidate),
        "track_id": selection.track_id,
        "support": selection.support,
        "active_paths": selection.active_paths,
        "reason": selection.reason,
    }

# 원시 신호·추적 진단 기록과 영상 작업의 구간 요약만 서버 전달
def inspection(
    source: Path | str,
    output: Path | str,
    *,
    check_cancelled: Callable[[], None] | None = None,
    progress: Callable[[int, int], None] | None = None,
    fast: bool = False,
) -> Path:
    # 원본 영상의 기본 메타데이터 읽음
    metadata = videoMeta(source)
    # 진단 출력 폴더의 절대 경로 계산
    root = Path(output).resolve()
    # 진단 출력 폴더 생성
    root.mkdir(parents=True, exist_ok=True)
    # 프레임별 관측 기록 파일 경로 생성
    samples_path = root / "context.jsonl"
    # 전체 진단 요약 파일 경로 생성
    summary_path = root / "context-summary.json"
    # 이전 측정 결과를 덮어쓰지 않아 서로 다른 설정의 평가 기록을 보존
    if samples_path.exists() or summary_path.exists():
        # 기존 진단 기록의 덮어쓰기 오류 전달
        raise FileExistsError("context-output-already-exists")
    # 원본 영상 프레임을 읽을 디코더 생성
    capture = cv2.VideoCapture(str(metadata.source))
    # 디코더의 원본 열기 성공 여부 확인
    if not capture.isOpened():
        # 실패한 디코더 자원 해제
        capture.release()
        # 원본 영상을 열지 못한 오류 전달
        raise RuntimeError("video-open-failed")

    # 빠른 팬과 공 이동이 긴 샘플 간격에서 끊기지 않도록 약 15헤르츠로 측정
    stride = max(1, round(metadata.fps / 15.0))
    # 읽은 원본 프레임 번호 초기화
    index = 0
    # 실제 측정한 표본 수 초기화
    count = 0
    # 카메라 이동 보정이 가능한 표본 쌍 수 초기화
    registered = 0
    # 연속 화면 구간 번호 초기화
    continuity_id = 0
    # 이전 표본 축소 이미지 초기화
    previous = None
    # 이전 표본 잔디 마스크 초기화
    previous_grass = None
    # 이전 표본 회색조 이미지 초기화
    previous_gray = None
    # 이전 표본의 색상 분포 초기화
    previous_histogram = None
    # 운영 빠른 경로에서 프레임 간 특징점을 재사용할 추적 상태 초기화
    klt_state: dict[str, Any] | None = {} if fast else None
    # 예상 전체 표본 수 계산
    expected_samples = max(1, (metadata.frame_count + stride - 1) // stride)
    # 마지막 진행 보고 시각 초기화
    last_reported = 0.0
    # 원본 시각 증가 검사용 이전 시각 초기화
    last_time = -1
    # 이전 측정 프레임 번호 초기화
    last_source_index = None
    # 명목 프레임률로 시각을 대체한 횟수 초기화
    nominal_times = 0
    # 화면 후보 경로와 보정 움직임 추적기 생성
    tracker = CandidateTracker()
    # 후보 위치가 추적된 표본 수 초기화
    ball_tracked_samples = 0
    # 정지 뒤 움직임 시작 기록 목록 생성
    motion_onsets: list[dict[str, object]] = []
    # 코너 출발 영상 패턴 관측기 생성
    corners = CornerRecognizer()
    # 영상 패턴 사건 목록 생성
    scene_events: list[dict[str, object]] = []
    # 득점 방송 표시 관측기 생성
    broadcast = BroadcastCueRecognizer()
    # 방송 표시 단서 목록 생성
    broadcast_cues: list[dict[str, object]] = []
    # 과다 스레드 분배 오버헤드를 줄이기 위한 기존 스레드 수 보존
    previous_threads = cv2.getNumThreads()
    # 소형 연산에 과도한 스레드 호출이 생기지 않도록 상한 설정
    cv2.setNumThreads(min(4, previous_threads or 4))
    # 오류가 나도 디코더를 해제할 분석 구간 시작
    try:
        # 기존 파일을 덮어쓰지 않는 관측 기록 파일 생성
        with samples_path.open("x", encoding="utf-8") as stream:
            # 원본 프레임을 끝까지 순서대로 넘김
            while capture.grab():
                # 현재 프레임 번호 보존
                frame_index = index
                # 읽은 프레임 수 증가
                index += 1
                # 표본 추출 간격에 해당하는지 확인
                if frame_index % stride:
                    # 측정하지 않을 중간 프레임 건너뜀
                    continue
                # 표본 경계마다 작업 취소 확인
                if check_cancelled is not None:
                    # 임대 상실 시 남은 디코딩과 관측 중단
                    check_cancelled()
                # 선택 프레임의 실제 픽셀 이미지 읽음
                ok, image = capture.retrieve()
                # 이미지 디코딩 성공 여부 확인
                if not ok:
                    # 선택 프레임 읽기 오류 전달
                    raise RuntimeError("context-frame-read-failed")
                # 디코더가 제공한 원본 밀리초 시각 읽음
                decoder_time = capture.get(cv2.CAP_PROP_POS_MSEC)
                # 시각의 출처를 디코더로 지정
                time_source = "DECODER"
                # 디코더 시각의 유한성 및 증가 여부 확인
                if (
                    not math.isfinite(decoder_time)
                    or decoder_time < 0
                    or round(decoder_time) <= last_time
                ):
                    # 명목 프레임률을 사용하되 이전보다 증가하는 시각 계산
                    timestamp_ms = max(last_time + 1, round(frame_index * 1000 / metadata.fps))
                    # 시각의 출처를 명목 프레임률로 변경
                    time_source = "NOMINAL_FPS"
                    # 대체 시각 사용 횟수 증가
                    nominal_times += 1
                # 디코더 시각이 유효하고 증가하는 경우 분기
                else:
                    # 유효한 디코더 시각을 밀리초 정수로 변환
                    timestamp_ms = round(decoder_time)

                # 분석 해상도로 한 번만 축소하고 색상 공간을 공유
                small = frameImage(image)
                # 히스토그램과 잔디·공 탐색이 공유할 색상 공간 계산
                small_hsv = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)
                # 색상 분포가 크게 바뀌면 같은 카메라의 연속 움직임으로 연결 금지
                current_histogram = (
                    histogram(small[::4, ::4], hsv=small_hsv[::4, ::4])
                    if small.shape[0] >= 180 and small.shape[1] >= 320
                    else histogram(small, hsv=small_hsv)
                )
                # 이전과 현재의 색상 분포 차이로 전환 후보 확인
                cut = (
                    previous_histogram is not None
                    and cv2.compareHist(
                        previous_histogram,
                        current_histogram,
                        cv2.HISTCMP_BHATTACHARYYA,
                    )
                    >= 0.45
                )
                # 화면 전환 후보의 존재 확인
                if cut:
                    # 새로운 연속 화면 구간 번호 생성
                    continuity_id += 1
                    # 전환 전 이미지 연결 초기화
                    previous = None
                    # 전환 전 잔디 마스크 연결 초기화
                    previous_grass = None
                    # 전환 전 회색조 이미지 연결 초기화
                    previous_gray = None
                    # 전환 전 프레임 번호 연결 초기화
                    last_source_index = None
                    # 전환 전 추적 특징점 캐시 초기화
                    if klt_state is not None:
                        klt_state.clear()
                # 현재 축소 화면의 잔디와 인접 흰선 마스크 한 번만 계산
                current_field = field(small, hsv=small_hsv, need_white=not fast)
                # 현재 축소 화면의 잔디 마스크 추출
                current_grass = current_field[0]
                # 다음 표본과 공유할 회색조 이미지 계산
                current_gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
                # 현재와 이전 이미지의 기하와 움직임 맥락 계산
                context = frameContext(
                    small,
                    previous,
                    current_hsv=small_hsv,
                    current_field=current_field,
                    current_gray=current_gray,
                    previous_grass=previous_grass,
                    previous_gray=previous_gray,
                    compute_lines=not fast,
                    compute_residual=not fast,
                    klt_state=klt_state,
                )
                # 카메라 가로 이동 보정값 존재 확인
                if context.camera_dx is not None:
                    # 보정 가능한 표본 쌍 수 증가
                    registered += 1
                # 진단용 후보 추적과 실제 경기 중단·킥 의미 분리
                candidates = ballCandidates(small, hsv=small_hsv, grass=current_grass)
                # 후보 경로와 움직임 측정 및 대체 시각의 카메라 보정 제외
                selection, motion = tracker.frame(
                    timestamp_ms,
                    continuity_id,
                    context.width,
                    context.height,
                    candidates,
                    context.camera_affine if time_source == "DECODER" else None,
                )
                # 현재 화면의 코너 출발 패턴 관측
                scene_event = (
                    corners.frame(
                        image,
                        timestamp_ms,
                        continuity_id,
                        grass_ratio=context.grass_ratio,
                        small_hsv=small_hsv,
                        probe_interval=3,
                    )
                    if fast
                    else corners.frame(image, timestamp_ms, continuity_id)
                )
                # 코너 영상 패턴 사건 존재 확인
                if scene_event is not None:
                    # 관측된 코너 패턴 사건 보존
                    scene_events.append(scene_event)
                # 현재 화면의 득점 방송 표시 관측
                broadcast_cue = broadcast.frame(image, timestamp_ms, continuity_id)
                # 득점 방송 표시 단서 존재 확인
                if broadcast_cue is not None:
                    # 방송 표시 단서 보존과 득점 인정 해석 제외
                    broadcast_cues.append(broadcast_cue)
                # 선택된 공 후보 위치 존재 확인
                if motion.candidate is not None:
                    # 후보가 추적된 표본 수 증가
                    ball_tracked_samples += 1
                # 정지 뒤 움직임 시작 시각 존재 확인
                if motion.motion_onset_ms is not None:
                    # 후보 움직임 시작 진단 기록 추가
                    motion_onsets.append(
                        {
                            # 첫 움직임이 관측된 원본 시각 기록
                            "timestamp_ms": motion.motion_onset_ms,
                            # 연속 이동을 확인한 현재 시각 기록
                            "confirmed_at_ms": timestamp_ms,
                            # 움직인 후보의 경로 식별 번호 기록
                            "track_id": motion.track_id,
                            # 해당 후보의 연속 화면 구간 기록
                            "continuity_id": continuity_id,
                            # 의미를 후보의 정지 후 움직임으로만 제한
                            "meaning": "CANDIDATE_STILL_TO_MOVING",
                        }
                    )
                # 한 표본의 원시 신호와 미확인 의미 자료 조립
                sample = {
                    # 원본 프레임 번호 기록
                    "frame_index": frame_index,
                    # 표본의 원본 밀리초 시각 기록
                    "timestamp_ms": timestamp_ms,
                    # 디코더 또는 명목 프레임률 시각 출처 기록
                    "time_source": time_source,
                    # 연결에 사용한 이전 표본 번호 기록
                    "previous_frame_index": last_source_index,
                    # 표본이 속한 연속 화면 구간 기록
                    "continuity_id": continuity_id,
                    # 화면 전환 후보 여부 기록
                    "cut_candidate": bool(cut),
                    **contextDict(context),
                    # 원형 물체 후보들의 화면 좌표 기록
                    "ball_candidates": [candidateDict(candidate) for candidate in candidates],
                    # 선택 후보의 보정 움직임 기록
                    "ball_track": motionDict(motion),
                    # 복수 후보 경로의 선택 근거 기록
                    "path_selection": selectionDict(selection),
                    # 코너 영상 패턴 사건 기록
                    "scene_event": scene_event,
                    # 득점 방송 표시 단서 기록
                    "broadcast_cue": broadcast_cue,
                    # 코너 패턴이 있을 때 출발 경로 진단 보존
                    "corner_departure_path": (
                        corners.last_departure if scene_event is not None else None
                    ),
                    # 아래 의미 정보는 원시 영상 차이로 대체 금지
                    "ball_position": None,
                    # 확인되지 않은 실제 선수 위치를 빈 값으로 보존
                    "player_positions": None,
                    # 확인되지 않은 경기 중단 사실을 빈 값으로 보존
                    "dead_ball": None,
                    # 확인되지 않은 공 재개 사실을 빈 값으로 보존
                    "ball_restarted": None,
                    # 확인되지 않은 리플레이 여부를 빈 값으로 보존
                    "is_replay": None,
                    # 규정 근거가 없는 재개 유형 목록을 비워 둠
                    "restart_candidates": [],
                }
                # 한 표본을 비유한 수 없는 한 줄 자료로 기록
                stream.write(json.dumps(sample, ensure_ascii=False, allow_nan=False) + "\n")
                # 기록한 표본 수 증가
                count += 1
                # 다음 표본 비교용 원본 시각 갱신
                last_time = timestamp_ms
                # 다음 표본 연결용 프레임 번호 갱신
                last_source_index = frame_index
                # 다음 표본과 비교할 축소 이미지와 마스크 보존
                previous = small
                previous_grass = current_grass
                previous_gray = current_gray
                # 다음 화면 전환 비교용 색상 분포 보존
                previous_histogram = current_histogram
                # 진행 보고 수신자가 있으면 일정 주기로 처리량 전달
                if progress is not None:
                    now = time.monotonic()
                    if count == 1 or now - last_reported >= 4.0:
                        last_reported = now
                        progress(count, expected_samples)
    # 영상 읽기 성공과 실패 모두의 자원 정리
    finally:
        # 기존 스레드 수 설정 복원
        cv2.setNumThreads(previous_threads)
        # 성공과 실패에 관계없이 디코더 자원 해제
        capture.release()

    # 관측한 표본이 하나라도 있는지 확인
    if count == 0:
        # 측정 가능한 프레임 부재 오류 전달
        raise RuntimeError("context-no-frames")
    # 원본 바이트 해시 계산을 위한 파일 열기
    with metadata.source.open("rb") as source_file:
        # 진단과 원본을 연결할 파일 해시 계산
        source_sha256 = hashlib.file_digest(source_file, "sha256").hexdigest()
    # 메타데이터·실제 프레임 수 불일치 시 전체 검사 완료 금지
    summary = {
        # 진단 요약 구조 판본 기록
        "schema_version": 1,
        # 원시 신호 추출기 판본 기록
        "extractor_version": "broadcast-corner-context-v1",
        # 원본 파일 이름 기록
        "source_name": metadata.source.name,
        # 메타데이터 재생 길이 기록
        "duration_ms": metadata.duration_ms,
        # 원본 바이트 해시 기록
        "source_sha256": source_sha256,
        # 실제 읽은 원본 프레임 수 기록
        "decoded_frames": index,
        # 메타데이터의 예상 프레임 수 기록
        "expected_frames": metadata.frame_count,
        # 실제 프레임 수와 예상 수의 일치 여부만 기록
        "coverage_status": "MATCHES_METADATA" if index == metadata.frame_count else "UNVERIFIED",
        # 측정 표본 사이 원본 프레임 간격 기록
        "sample_stride": stride,
        # 실제 측정 표본 수 기록
        "sample_count": count,
        # 카메라 보정 가능 표본 쌍 수 기록
        "registered_pairs": registered,
        # 명목 시각으로 대체한 표본 수 기록
        "nominal_timestamp_count": nominal_times,
        # 후보 위치를 추적한 표본 수 기록
        "ball_tracked_samples": ball_tracked_samples,
        # 후보 정지 후 움직임 시작 목록 보존
        "candidate_motion_onsets": motion_onsets,
        # 코너 영상 패턴 관측 상태 기록과 적법 재개 판단 제외
        "set_piece_status": "OBSERVED" if scene_events else "UNKNOWN",
        # 관측된 영상 패턴 사건 목록 보존
        "scene_events": scene_events,
        # 득점 방송 표시 단서 목록 보존
        "broadcast_cues": broadcast_cues,
        # 진단으로 확인하지 못한 의미 입력 목록 기록
        "missing_inputs": [
            "ball_position",
            "player_positions",
            "dead_ball",
            "ball_restarted",
            "is_replay",
            "restart_candidates",
        ],
        # 프레임별 관측 파일 이름 기록
        "samples_file": samples_path.name,
    }
    # 한글을 보존한 진단 요약 파일 저장
    summary_path.write_text(
        json.dumps(summary, ensure_ascii=False, indent=2, allow_nan=False), encoding="utf-8"
    )
    # 생성한 진단 요약 경로 반환
    return summary_path

# PyAV 없는 기본 워커 환경과 선택 복호화 도구 경계 분리
def optionalAv() -> tuple[Any, Any]:
    try:
        # 선택적 하드웨어 가속 복호화 도구 지연 읽음
        import av
        from av.codec.hwaccel import HWAccel
        return av, HWAccel
    except ImportError:
        return None, None

# 표지 그림을 제외한 첫 실제 영상 스트림 선택
def _videoStream(container: Any) -> Any:
    for stream in container.streams:
        if stream.type != "video":
            continue
        disposition = getattr(stream, "disposition", 0)
        disposition = getattr(disposition, "value", disposition)
        if not int(disposition) & 1024:
            return stream
    raise RuntimeError("video-stream-missing")

# PyAV 프레임에서 원본 시작점 기준 밀리초 시각 계산
def _frameTimeMs(frame: Any, origin_pts: int | None, origin_base: Any) -> float:
    if frame.pts is None or frame.time_base is None or origin_pts is None or origin_base is None:
        return float("nan")
    return float((frame.pts * frame.time_base - origin_pts * origin_base) * 1000)

# OpenCV 기반 비동기 540p 프레임 생성기 폴백
def _cv2Frames(
    source: Path,
    stride_insp: int,
    stride_sig: int,
    target_w: int,
    target_h: int,
    stop_event: threading.Event,
    sink: queue.Queue[tuple[str, Any]],
) -> None:
    capture = cv2.VideoCapture(str(source))
    if not capture.isOpened():
        capture.release()
        sink.put(("ERROR", RuntimeError("video-open-failed")))
        return
    frame_index = 0
    try:
        while not stop_event.is_set() and capture.grab():
            need_insp = (frame_index % stride_insp) == 0
            need_sig = (frame_index % stride_sig) == 0
            if need_insp or need_sig:
                ok, raw = capture.retrieve()
                if not ok:
                    raise RuntimeError("context-frame-read-failed")
                decoder_ms = capture.get(cv2.CAP_PROP_POS_MSEC)
                if raw.shape[1] > target_w or raw.shape[0] > target_h:
                    bgr = cv2.resize(raw, (target_w, target_h), interpolation=cv2.INTER_AREA)
                else:
                    bgr = raw
                payload = (frame_index, decoder_ms, bgr, need_insp, need_sig)
                while not stop_event.is_set():
                    try:
                        sink.put(("FRAME", payload), timeout=0.05)
                        break
                    except queue.Full:
                        continue
            frame_index += 1
        sink.put(("EOF", frame_index))
    except Exception as error:
        sink.put(("ERROR", error))
    finally:
        capture.release()

# AV1 하드웨어 가속 우선 선택과 소프트웨어 폴백을 지원하는 비동기 PyAV 프레임 생성기
def _avFrames(
    source: Path,
    stride_insp: int,
    stride_sig: int,
    target_w: int,
    target_h: int,
    stop_event: threading.Event,
    sink: queue.Queue[tuple[str, Any]],
) -> None:
    av_mod, hwaccel_cls = optionalAv()
    if av_mod is None:
        _cv2Frames(source, stride_insp, stride_sig, target_w, target_h, stop_event, sink)
        return
    container = None
    try:
        container = av_mod.open(str(source), mode="r", timeout=(10, 20))
        stream = _videoStream(container)
        origin_pts = stream.start_time
        origin_base = stream.time_base
        codec_name = getattr(stream.codec_context, "name", "")
        hw_codec = None
        # macOS VideoToolbox 가능 시 AV1은 libdav1d 대신 네이티브 av1 하드웨어 디코더 사용
        if codec_name == "av1" and hwaccel(encoder=False):
            try:
                hw = hwaccel_cls("videotoolbox", allow_software_fallback=True)
                candidate = av_mod.CodecContext.create("av1", "r", hwaccel=hw)
                if stream.codec_context.extradata:
                    candidate.extradata = stream.codec_context.extradata
                if stream.time_base is not None:
                    candidate.time_base = stream.time_base
                candidate.open()
                hw_codec = candidate
            except Exception:
                hw_codec = None

        # 디코딩된 프레임을 필요한 표본 주기에서만 540p BGR로 변환해 큐에 적재
        def frameSink(frame_iter: Any) -> int:
            nonlocal origin_pts, origin_base
            frame_index = 0
            for frame in frame_iter:
                if stop_event.is_set():
                    break
                if origin_pts is None and frame.pts is not None and frame.time_base is not None:
                    origin_pts, origin_base = frame.pts, frame.time_base
                need_insp = (frame_index % stride_insp) == 0
                need_sig = (frame_index % stride_sig) == 0
                if need_insp or need_sig:
                    decoder_ms = _frameTimeMs(frame, origin_pts, origin_base)
                    if frame.width > target_w or frame.height > target_h:
                        bgr = frame.to_ndarray(
                            width=target_w,
                            height=target_h,
                            format="bgr24",
                            interpolation="FAST_BILINEAR",
                        )
                    else:
                        bgr = frame.to_ndarray(format="bgr24")
                    payload = (frame_index, decoder_ms, bgr, need_insp, need_sig)
                    while not stop_event.is_set():
                        try:
                            sink.put(("FRAME", payload), timeout=0.05)
                            break
                        except queue.Full:
                            continue
                frame_index += 1
            return frame_index

        if hw_codec is not None:
            # AV1 하드웨어 디코더로 패킷 디먹스 시도 후 첫 프레임 전 실패 시 소프트웨어 폴백
            emitted = 0
            try:
                def hwFrames():
                    nonlocal emitted
                    for packet in container.demux(stream):
                        if stop_event.is_set():
                            return
                        for decoded in hw_codec.decode(packet):
                            emitted += 1
                            yield decoded
                    if not stop_event.is_set():
                        for decoded in hw_codec.decode(None):
                            emitted += 1
                            yield decoded

                total_frames = frameSink(hwFrames())
            except Exception:
                if emitted > 0:
                    raise
                container.close()
                container = av_mod.open(str(source), mode="r", timeout=(10, 20))
                stream = _videoStream(container)
                origin_pts = stream.start_time
                origin_base = stream.time_base
                stream.codec_context.thread_count = min(8, max(2, os.cpu_count() or 2))
                stream.codec_context.thread_type = "AUTO"
                total_frames = frameSink(container.decode(stream))
        else:
            stream.codec_context.thread_count = min(8, max(2, os.cpu_count() or 2))
            stream.codec_context.thread_type = "AUTO"
            total_frames = frameSink(container.decode(stream))
        sink.put(("EOF", total_frames))
    except Exception as error:
        sink.put(("ERROR", error))
    finally:
        if container is not None:
            container.close()

# 단일 비동기 540p 디코딩 패스로 2Hz 변화 신호와 15Hz 빠른 추적·코너·득점 관측 동시 수행
def visualScan(
    source: Path | str,
    metadata: VideoMetadata,
    *,
    sample_fps: float = 2.0,
    check_cancelled: Callable[[], None] | None = None,
    progress: Callable[[int, int], None] | None = None,
    source_sha256: str | None = None,
) -> ScanResult:
    # 원본 절대 경로 정규화
    source_path = Path(source).expanduser().resolve()
    # 15Hz 추적 주기와 2Hz 변화 신호 주기 계산
    stride_insp = max(1, round(metadata.fps / 15.0))
    stride_sig = max(1, round(metadata.fps / max(sample_fps, 1.0)))
    # 코너·방송 표시에 필요한 최대 960p 가로 해상도 계산
    target_w = min(960, metadata.width)
    target_h = max(16, round(metadata.height * target_w / max(1, metadata.width)))
    # 2Hz 변화 신호 누적 상태 초기화
    signals_out: list[Signal] = []
    previous_sig_hist: np.ndarray | None = None
    previous_sig_frame: np.ndarray | None = None
    # 15Hz 추적·코너·방송 관측 상태 초기화
    count = 0
    registered = 0
    continuity_id = 0
    previous = None
    previous_grass = None
    previous_gray = None
    previous_histogram = None
    klt_state: dict[str, Any] = {}
    expected_samples = max(1, (metadata.frame_count + stride_insp - 1) // stride_insp)
    last_reported = 0.0
    last_time = -1
    nominal_times = 0
    tracker = CandidateTracker()
    ball_tracked_samples = 0
    motion_onsets: list[dict[str, object]] = []
    corners = CornerRecognizer()
    scene_events: list[dict[str, object]] = []
    broadcast = BroadcastCueRecognizer()
    broadcast_cues: list[dict[str, object]] = []
    track_points: list[TrackPoint] = []
    decoded_frames = 0
    # OpenCV 스레드 과다 디스패치 방지
    previous_threads = cv2.getNumThreads()
    cv2.setNumThreads(min(4, previous_threads or 4))
    # 비동기 디코더 스레드와 유한 버퍼 큐 구성
    stop_event = threading.Event()
    frame_queue: queue.Queue[tuple[str, Any]] = queue.Queue(maxsize=12)
    producer = threading.Thread(
        target=_avFrames,
        args=(source_path, stride_insp, stride_sig, target_w, target_h, stop_event, frame_queue),
        daemon=True,
    )
    producer.start()
    try:
        while True:
            kind, value = frame_queue.get()
            if kind == "EOF":
                decoded_frames = int(value)
                break
            if kind == "ERROR":
                raise value
            if check_cancelled is not None:
                check_cancelled()
            frame_index, decoder_time, image, need_insp, need_sig = value
            # 2Hz 변화 신호 갱신
            if need_sig:
                small_sig = cv2.resize(image, (96, 54), interpolation=cv2.INTER_AREA)
                current_sig_hist = histogram(small_sig)
                if previous_sig_hist is not None and previous_sig_frame is not None:
                    motion_score = float(cv2.absdiff(previous_sig_frame, small_sig).mean() / 255.0)
                    hist_distance = float(
                        cv2.compareHist(
                            previous_sig_hist, current_sig_hist, cv2.HISTCMP_BHATTACHARYYA
                        )
                    )
                    signals_out.append(
                        Signal(
                            frame_index,
                            round(frame_index * 1000 / metadata.fps),
                            max(motion_score, hist_distance),
                        )
                    )
                previous_sig_hist = current_sig_hist
                previous_sig_frame = small_sig
            # 15Hz 빠른 추적·코너·득점 표시 관측 갱신
            if need_insp:
                time_source = "DECODER"
                if (
                    not math.isfinite(decoder_time)
                    or decoder_time < 0
                    or round(decoder_time) <= last_time
                ):
                    timestamp_ms = max(last_time + 1, round(frame_index * 1000 / metadata.fps))
                    time_source = "NOMINAL_FPS"
                    nominal_times += 1
                else:
                    timestamp_ms = round(decoder_time)
                small = frameImage(image)
                small_hsv = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)
                current_histogram = (
                    histogram(small[::4, ::4], hsv=small_hsv[::4, ::4])
                    if small.shape[0] >= 180 and small.shape[1] >= 320
                    else histogram(small, hsv=small_hsv)
                )
                cut = (
                    previous_histogram is not None
                    and cv2.compareHist(
                        previous_histogram, current_histogram, cv2.HISTCMP_BHATTACHARYYA
                    )
                    >= 0.45
                )
                if cut:
                    continuity_id += 1
                    previous = None
                    previous_grass = None
                    previous_gray = None
                    klt_state.clear()
                current_field = field(small, hsv=small_hsv, need_white=False)
                current_grass = current_field[0]
                current_gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
                context = frameContext(
                    small,
                    previous,
                    current_hsv=small_hsv,
                    current_field=current_field,
                    current_gray=current_gray,
                    previous_grass=previous_grass,
                    previous_gray=previous_gray,
                    compute_lines=False,
                    compute_residual=False,
                    klt_state=klt_state,
                )
                if context.camera_dx is not None:
                    registered += 1
                candidates = ballCandidates(small, hsv=small_hsv, grass=current_grass)
                _selection, motion = tracker.frame(
                    timestamp_ms,
                    continuity_id,
                    context.width,
                    context.height,
                    candidates,
                    context.camera_affine if time_source == "DECODER" else None,
                )
                scene_event = corners.frame(
                    image,
                    timestamp_ms,
                    continuity_id,
                    grass_ratio=context.grass_ratio,
                    small_hsv=small_hsv,
                    probe_interval=3,
                )
                if scene_event is not None:
                    scene_events.append(scene_event)
                broadcast_cue = broadcast.frame(image, timestamp_ms, continuity_id)
                if broadcast_cue is not None:
                    broadcast_cues.append(broadcast_cue)
                if motion.candidate is not None:
                    ball_tracked_samples += 1
                if motion.motion_onset_ms is not None:
                    motion_onsets.append(
                        {
                            "timestamp_ms": motion.motion_onset_ms,
                            "confirmed_at_ms": timestamp_ms,
                            "track_id": motion.track_id,
                            "continuity_id": continuity_id,
                            "meaning": "CANDIDATE_STILL_TO_MOVING",
                        }
                    )
                track_points.append(
                    (
                        timestamp_ms,
                        motion.candidate is not None,
                        motion.compensated_displacement_px is not None,
                        motion.motion_onset_ms,
                    )
                )
                count += 1
                last_time = timestamp_ms
                previous = small
                previous_grass = current_grass
                previous_gray = current_gray
                previous_histogram = current_histogram
                if progress is not None:
                    now = time.monotonic()
                    if count == 1 or now - last_reported >= 3.0:
                        last_reported = now
                        progress(count, expected_samples)
    finally:
        # 취소·예외 시에도 비동기 디코더 스레드를 안전하게 종료
        stop_event.set()
        while not frame_queue.empty():
            try:
                frame_queue.get_nowait()
            except queue.Empty:
                break
        producer.join(timeout=3.0)
        cv2.setNumThreads(previous_threads)
    if count == 0:
        raise RuntimeError("context-no-frames")
    if source_sha256 is None:
        with source_path.open("rb") as source_file:
            source_sha256 = hashlib.file_digest(source_file, "sha256").hexdigest()
    summary = {
        "schema_version": 1,
        "extractor_version": "broadcast-corner-context-v1",
        "source_name": metadata.source.name,
        "duration_ms": metadata.duration_ms,
        "source_sha256": source_sha256,
        "decoded_frames": decoded_frames,
        "expected_frames": metadata.frame_count,
        "coverage_status": (
            "MATCHES_METADATA" if decoded_frames == metadata.frame_count else "UNVERIFIED"
        ),
        "sample_stride": stride_insp,
        "sample_count": count,
        "registered_pairs": registered,
        "nominal_timestamp_count": nominal_times,
        "ball_tracked_samples": ball_tracked_samples,
        "candidate_motion_onsets": motion_onsets,
        "set_piece_status": "OBSERVED" if scene_events else "UNKNOWN",
        "scene_events": scene_events,
        "broadcast_cues": broadcast_cues,
        "missing_inputs": [
            "ball_position",
            "player_positions",
            "dead_ball",
            "ball_restarted",
            "is_replay",
            "restart_candidates",
        ],
        "samples_file": None,
    }
    return ScanResult(tuple(signals_out), summary, tuple(track_points))
