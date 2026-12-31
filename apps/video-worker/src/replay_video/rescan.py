"""공 추적과 관절 움직임 1단계 독립 진단 실행기"""
from __future__ import annotations
import argparse
import json
import math
import os
from pathlib import Path
import time
from typing import Any, Callable, Mapping, Sequence
from .domain.handball import HAND_EXTEND_RATIO, SLEEVE_RATIO
from .infrastructure.audio import audioCues
from .infrastructure.camera import CameraAdapter
from .infrastructure.hotspots import pitchHotspots
from .infrastructure.ports import ScanSession
from .infrastructure.probe import videoMeta

# 저장소 루트 경로 계산
REPO_ROOT = Path(__file__).resolve().parents[4]
# 진단 실행 예산 상한 정의
MAX_WINDOWS = 12
MAX_TOTAL_MS = 48_000
MAX_FRAMES = 1_500
MAX_RUNTIME_SECONDS = 120.0
PAD_MS = 2_000
# 열점 사유 우선 대상 정의
HOTSPOT_REASONS = ("PITCH_HOTSPOT_BALL_DUEL", "PITCH_HOTSPOT_CLASH", "PITCH_HOTSPOT_FALL")
# 휘슬 앞 쌍 탐색 최대 길이 밀리초 정의
WHISTLE_LOOKBACK_MS = 5_000
# 관절명 계약 변환 표 정의
JOINT_MAP = {
    "Nose": "nose",
    "L_Eye": "left_eye",
    "R_Eye": "right_eye",
    "L_Ear": "left_ear",
    "R_Ear": "right_ear",
    "L_Shoulder": "left_shoulder",
    "R_Shoulder": "right_shoulder",
    "L_Elbow": "left_elbow",
    "R_Elbow": "right_elbow",
    "L_Wrist": "left_wrist",
    "R_Wrist": "right_wrist",
    "L_Hip": "left_hip",
    "R_Hip": "right_hip",
    "L_Knee": "left_knee",
    "R_Knee": "right_knee",
    "L_Ankle": "left_ankle",
    "R_Ankle": "right_ankle",
}

# 공 추적 순수 규칙 모듈 지연 적재
def rules():
    from replay_perception.flight import METHOD as FLIGHT_METHOD, ballPaths, ballTurns
    from replay_perception.posture import METHOD as POSTURE_METHOD, closestPair, pairTilt
    from replay_perception.touch import METHOD as TOUCH_METHOD, touchPart
    return (
        FLIGHT_METHOD,
        ballPaths,
        ballTurns,
        POSTURE_METHOD,
        closestPair,
        pairTilt,
        TOUCH_METHOD,
        touchPart,
    )

# 실영상 재판독용 모델·판독기·추적기 지연 적재
def runtimeTools():
    from replay_perception.assets import directory as detectorDirectory
    from replay_perception.continuity import AppearanceContinuity
    from replay_perception.detector import RtdetrDetector
    from replay_perception.flight import BallBox, BallFrame
    from replay_perception.media import VideoReader
    from replay_perception.operational import personPoses
    from replay_perception.pose import VitPoseEstimator
    from replay_perception.posture import PairFrame, PlayerBox, TiltSample
    from replay_perception.touch import PoseCandidate
    from replay_perception.tracking import TrackAssociator
    from replay_perception.weights import directory as observerDirectory
    return {
        "detectorDirectory": detectorDirectory,
        "observerDirectory": observerDirectory,
        "AppearanceContinuity": AppearanceContinuity,
        "RtdetrDetector": RtdetrDetector,
        "VitPoseEstimator": VitPoseEstimator,
        "VideoReader": VideoReader,
        "TrackAssociator": TrackAssociator,
        "BallBox": BallBox,
        "BallFrame": BallFrame,
        "PairFrame": PairFrame,
        "PlayerBox": PlayerBox,
        "TiltSample": TiltSample,
        "PoseCandidate": PoseCandidate,
        "personPoses": personPoses,
    }

# 자세 관측 관절명을 소문자 COCO 이름으로 변환
def keypointMap(pose: Any) -> dict[str, tuple[float, float, float]]:
    mapped: dict[str, tuple[float, float, float]] = {}
    for kp in getattr(pose, "keypoints", ()):
        name = JOINT_MAP.get(kp.name)
        if name is not None:
            mapped[name] = (float(kp.x), float(kp.y), float(kp.score))
    return mapped

# 표본 시각이 속한 샷 순번 조회
def shotIndexAt(timestamp_ms: int, shots: Sequence[Any]) -> int:
    for item in shots:
        if item.start_ms <= timestamp_ms < item.end_ms:
            return int(item.index)
    return 0

# 두 상자 사이의 최단 2차원 거리 계산
def rectGap(
    first: tuple[float, float, float, float],
    second: tuple[float, float, float, float],
) -> float:
    dx = max(first[0] - second[2], second[0] - first[2], 0.0)
    dy = max(first[1] - second[3], second[1] - first[3], 0.0)
    return math.hypot(dx, dy)

# 승인 검출·자세 모델의 1회 지연 적재
def localModels(device: str | None, tools: Mapping[str, Any]) -> tuple[Any, Any]:
    chosen = device or os.environ.get("WORKER_PERCEPTION_DEVICE", "cpu")
    if chosen not in ("cpu", "mps"):
        raise ValueError("WORKER_PERCEPTION_DEVICE_INVALID")
    det_path = Path(tools["detectorDirectory"]()).expanduser().resolve(strict=False)
    pose_path = Path(tools["observerDirectory"]("pose")).expanduser().resolve(strict=False)
    return (
        tools["RtdetrDetector"](det_path, device=chosen),
        tools["VitPoseEstimator"](pose_path, device=chosen),
    )

# 휘슬 앞 5초 초당 1장 표본에서 가장 가까운 선수 쌍 시각 탐색
def whistleAnchor(
    video: Path,
    whistle_ms: int,
    detector: Any,
    *,
    fps: float = 30.0,
) -> int | None:
    del fps
    tools = runtimeTools()
    start_ms = max(0, int(whistle_ms) - WHISTLE_LOOKBACK_MS)
    end_ms = max(start_ms + 1, int(whistle_ms))
    with_ball: list[tuple[float, int]] = []
    without_ball: list[tuple[float, int]] = []
    with tools["VideoReader"](video, start_ms=start_ms, end_ms=end_ms, interval_ms=1000) as reader:
        for sample in reader:
            frame_h = float(sample.rgb.shape[0])
            dets = detector.predict(sample.rgb)
            people = [det for det in dets if det.label == "person"]
            balls = [
                ((det.box[0] + det.box[2]) / 2.0, (det.box[1] + det.box[3]) / 2.0)
                for det in dets
                if det.label == "sports ball"
            ]
            ball = balls[0] if balls else None
            for idx in range(len(people)):
                for jdx in range(idx + 1, len(people)):
                    a_box, b_box = people[idx].box, people[jdx].box
                    h1 = max(a_box[3] - a_box[1], 0.0)
                    h2 = max(b_box[3] - b_box[1], 0.0)
                    avg_h = (h1 + h2) / 2.0
                    if avg_h <= 0 or avg_h < 0.1 * frame_h:
                        continue
                    if rectGap(a_box, b_box) > 0.08 * avg_h:
                        continue
                    scale = max(
                        1.0,
                        (max(a_box[2] - a_box[0], h1) + max(b_box[2] - b_box[0], h2)) / 2.0,
                    )
                    ax, ay = (a_box[0] + a_box[2]) / 2.0, a_box[3]
                    bx, by = (b_box[0] + b_box[2]) / 2.0, b_box[3]
                    dist = math.hypot(ax - bx, ay - by) / scale
                    if ball is not None:
                        cx = (a_box[0] + a_box[2] + b_box[0] + b_box[2]) / 4.0
                        cy = (a_box[1] + a_box[3] + b_box[1] + b_box[3]) / 4.0
                        if math.hypot(ball[0] - cx, ball[1] - cy) <= 1.5 * avg_h:
                            with_ball.append((dist, sample.timestamp_ms))
                            continue
                    without_ball.append((dist, sample.timestamp_ms))
    pool = with_ball if with_ball else without_ball
    if not pool:
        return None
    pool.sort(key=lambda item: (item[0], item[1]))
    return pool[0][1]

# 샷·열점·음향 순서로 후보 목록과 미발견 휘슬 목록 생성
def discoverCandidates(
    video: Path,
    metadata: Any,
    *,
    detector: Any = None,
    device: str | None = None,
    shots: Sequence[Any] | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    if metadata.duration_ms <= MAX_TOTAL_MS:
        return ([], [])
    tools = runtimeTools()
    active_detector = detector
    if active_detector is None:
        active_detector, _ = localModels(device, tools)
    if shots is None:
        with ScanSession(start_audio=False) as session:
            shot_list = session.shots(video, metadata)
    else:
        shot_list = tuple(shots)
    scan = audioCues(video, duration_ms=metadata.duration_ms)
    cue_dicts = [
        {"startMs": cue.start_ms, "endMs": cue.end_ms, "kind": cue.kind}
        for cue in scan.cues
    ]
    hotspots = pitchHotspots(
        video,
        metadata,
        shot_list,
        active_detector,
        audio_cues=cue_dicts,
    )
    found: list[dict[str, Any]] = []
    for spot in hotspots:
        reason = next((item for item in spot.reasons if item in HOTSPOT_REASONS), "PITCH_HOTSPOT_CLASH")
        found.append({"anchorMs": spot.peak_ms, "reason": reason, "rank": float(spot.score)})
    unmatched: list[dict[str, Any]] = []
    for cue in scan.cues:
        if any(spot.start_ms <= cue.start_ms <= spot.end_ms for spot in hotspots):
            continue
        anchor = whistleAnchor(video, cue.start_ms, active_detector, fps=metadata.fps)
        if anchor is None:
            unmatched.append(
                {
                    "startMs": max(0, cue.start_ms - WHISTLE_LOOKBACK_MS),
                    "endMs": cue.start_ms,
                    "anchorMs": cue.start_ms,
                    "status": "UNKNOWN",
                    "reason": "PAIR_NOT_FOUND",
                }
            )
            continue
        found.append({"anchorMs": anchor, "reason": "WHISTLE_CUE", "rank": 0.0})
    return (found, unmatched)

# 구간별 실영상 재판독과 선택 자세 추론 로더 생성
def videoLoader(
    video: Path,
    *,
    fps: float,
    shots: Sequence[Any] = (),
    device: str | None = None,
    detector: Any = None,
    pose: Any = None,
) -> Callable[[Mapping[str, Any], int], dict[str, Any]]:
    state: dict[str, Any] = {"detector": detector, "pose": pose}

    # 단일 후보 구간을 원본 간격으로 재판독하고 필요한 선수만 자세 추정
    def load(window: Mapping[str, Any], stride: int) -> dict[str, Any]:
        tools = runtimeTools()
        if state["detector"] is None or state["pose"] is None:
            loaded_det, loaded_pose = localModels(device, tools)
            if state["detector"] is None:
                state["detector"] = loaded_det
            if state["pose"] is None:
                state["pose"] = loaded_pose
        active_det = state["detector"]
        active_pose = state["pose"]
        start_ms = int(window["startMs"])
        end_ms = max(start_ms + 1, int(window["endMs"]))
        step = max(1, int(stride))
        eff_fps = max(1.0, float(fps) / step)
        tracker = tools["TrackAssociator"](frame_rate=eff_fps)
        continuity = tools["AppearanceContinuity"]()
        camera = CameraAdapter()
        track_map: dict[str, int] = {}
        frames_by_ms: dict[int, Any] = {}
        people_by_ms: dict[int, dict[int, Any]] = {}
        shots_by_ms: dict[int, int] = {}
        ball_frames: list[Any] = []
        pair_frames: list[Any] = []
        affines: dict[int, Any] = {}
        frame_height = 720.0
        try:
            with tools["VideoReader"](video, start_ms=start_ms, end_ms=end_ms, interval_ms=1) as reader:
                kept_idx = 0
                for raw_idx, sample in enumerate(reader):
                    if raw_idx % step != 0:
                        continue
                    kept_idx += 1
                    ts = int(sample.timestamp_ms)
                    rgb = sample.rgb
                    frame_height = float(rgb.shape[0])
                    shot_idx = shotIndexAt(ts, shots)
                    cont_id = continuity.update(rgb)
                    cam_rec = camera.update(rgb, cont_id, ts)
                    affines[ts] = cam_rec["affine"] if cam_rec["state"] == "MEASURED" else None
                    dets = active_det.predict(rgb)
                    tracked = tracker.tracks(dets, ts, cont_id)
                    ball_boxes: list[Any] = []
                    players: list[Any] = []
                    person_map: dict[int, Any] = {}
                    ball_center: tuple[float, float] | None = None
                    for det in tracked:
                        x1, y1, x2, y2 = det.box
                        if det.label == "sports ball":
                            cx = (x1 + x2) / 2.0
                            cy = (y1 + y2) / 2.0
                            size = ((x2 - x1) + (y2 - y1)) / 2.0
                            ball_boxes.append(tools["BallBox"](cx, cy, size, float(det.score)))
                            if ball_center is None:
                                ball_center = (cx, cy)
                        elif det.label == "person" and det.track_id is not None:
                            tid = track_map.setdefault(det.track_id, len(track_map) + 1)
                            players.append(tools["PlayerBox"](tid, det.box))
                            person_map[tid] = det
                    ball_frames.append(
                        tools["BallFrame"](
                            ts,
                            frame_height,
                            tuple(ball_boxes),
                            continuity=cont_id,
                            shot_index=shot_idx,
                            camera_state=str(cam_rec["state"]),
                            affine=None if affines[ts] is None else tuple(affines[ts]),
                        )
                    )
                    pair_frames.append(tools["PairFrame"](ts, frame_height, tuple(players), ball_center))
                    frames_by_ms[ts] = rgb
                    people_by_ms[ts] = person_map
                    shots_by_ms[ts] = shot_idx
            _, ballPaths, ballTurns, _, closestPair, _, _, _ = rules()
            ordered_times = sorted(frames_by_ms)
            tilt_samples: dict[int, list[Any]] = {}
            choice = closestPair(pair_frames, int(window["anchorMs"]))
            if (
                choice.status == "SELECTED"
                and choice.timestamp_ms is not None
                and choice.track_a is not None
                and choice.track_b is not None
            ):
                pair_ids = (choice.track_a, choice.track_b)
                low_ms = choice.timestamp_ms - 1000
                high_ms = choice.timestamp_ms + 1500
                last_pose_ms: int | None = None
                for ts in ordered_times:
                    if not low_ms <= ts <= high_ms:
                        continue
                    if last_pose_ms is not None and ts - last_pose_ms < 95:
                        continue
                    last_pose_ms = ts
                    person_map = people_by_ms[ts]
                    selected_dets = tuple(person_map[tid] for tid in pair_ids if tid in person_map)
                    pose_map: dict[int, Any] = {}
                    if selected_dets:
                        poses = tools["personPoses"](active_pose, frames_by_ms[ts], selected_dets)
                        for det, obs in zip(selected_dets, poses):
                            tid = track_map[det.track_id]
                            pose_map[tid] = keypointMap(obs)
                    shot_idx = shots_by_ms[ts]
                    for tid in pair_ids:
                        tilt_samples.setdefault(tid, []).append(
                            tools["TiltSample"](ts, shot_idx, tid in person_map, pose_map.get(tid))
                        )
            poses_by_ms: dict[int, list[Any]] = {}
            tracks, _ = ballPaths(ball_frames)
            for track in tracks:
                for turn in ballTurns(track, frame_height, affines):
                    ts = turn.timestamp_ms
                    if ts not in frames_by_ms:
                        continue
                    candidates_near: list[tuple[float, int, Any]] = []
                    radius = turn.size / 2.0
                    for tid, det in people_by_ms[ts].items():
                        if det.score < 0.4:
                            continue
                        x1, y1, x2, y2 = det.box
                        size = max(x2 - x1, y2 - y1, 1.0)
                        dx = max(x1 - turn.x, 0.0, turn.x - x2)
                        dy = max(y1 - turn.y, 0.0, turn.y - y2)
                        dist = math.hypot(dx, dy)
                        if dist <= 0.15 * size + radius:
                            candidates_near.append((dist, tid, det))
                    candidates_near.sort(key=lambda item: (item[0], item[1]))
                    chosen = candidates_near[:3]
                    if not chosen:
                        continue
                    chosen_dets = tuple(item[2] for item in chosen)
                    poses = tools["personPoses"](active_pose, frames_by_ms[ts], chosen_dets)
                    entries = poses_by_ms.setdefault(ts, [])
                    for (_, tid, det), obs in zip(chosen, poses):
                        entries.append(
                            tools["PoseCandidate"](tid, det.box, float(det.score), keypointMap(obs))
                        )
            return {
                "frameHeight": frame_height,
                "frameCount": len(ball_frames),
                "ballFrames": ball_frames,
                "affines": affines,
                "posesByMs": poses_by_ms,
                "pairFrames": pair_frames,
                "tiltSamples": tilt_samples,
                "shotIndex": shots_by_ms.get(choice.timestamp_ms, 0)
                if choice.timestamp_ms is not None
                else 0,
            }
        finally:
            frames_by_ms.clear()

    return load

# 저장소 내부 출력 경로 거부
def safeOutput(path: Path) -> Path:
    resolved = path.expanduser().resolve(strict=False)
    if resolved.is_relative_to(REPO_ROOT):
        raise ValueError("RESCAN_OUTPUT_IN_REPO")
    return resolved

# 초당 31장 이하로 줄이는 원본 프레임 간격 계산
def frameStride(fps: float) -> int:
    if fps <= 0:
        return 1
    return max(1, math.ceil(fps / 31.0))

# 후보 목록에서 우선순위와 예산 상한을 적용해 재판독 구간 선정
def rescanWindows(
    candidates: Sequence[Mapping[str, Any]],
    duration_ms: int,
    *,
    max_windows: int = MAX_WINDOWS,
    max_total_ms: int = MAX_TOTAL_MS,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    # 전체 길이가 48초 이하이면 전체 구간을 한 번에 공 경로 탐색 대상으로 사용
    if 0 < duration_ms <= max_total_ms and not candidates:
        return (
            [{"startMs": 0, "endMs": duration_ms, "anchorMs": duration_ms // 2, "reason": "FULL_CLIP", "rank": 0}],
            [],
        )
    hotspots: list[dict[str, Any]] = []
    whistles: list[dict[str, Any]] = []
    for item in candidates:
        reason = str(item.get("reason") or "")
        anchor = int(item["anchorMs"])
        rank = float(item.get("rank") or 0.0)
        entry = {"anchorMs": anchor, "reason": reason, "rank": rank}
        if reason in HOTSPOT_REASONS:
            hotspots.append(entry)
        else:
            whistles.append(entry)
    hotspots.sort(key=lambda item: (-item["rank"], item["anchorMs"]))
    whistles.sort(key=lambda item: item["anchorMs"])
    ordered = [*hotspots, *whistles]
    selected: list[dict[str, Any]] = []
    skipped: list[dict[str, Any]] = []
    used_ms = 0
    for entry in ordered:
        start = max(0, entry["anchorMs"] - PAD_MS)
        end = min(duration_ms, entry["anchorMs"] + PAD_MS) if duration_ms > 0 else entry["anchorMs"] + PAD_MS
        length = max(0, end - start)
        if len(selected) >= max_windows or used_ms + length > max_total_ms:
            skipped.append({**entry, "startMs": start, "endMs": end, "status": "SKIPPED", "skipReason": "BUDGET"})
            continue
        selected.append({**entry, "startMs": start, "endMs": end})
        used_ms += length
    return (selected, skipped)

# 단일 구간 분석 결과 기록 생성
def analyzeWindow(
    window: Mapping[str, Any],
    data: Mapping[str, Any],
) -> dict[str, Any]:
    (
        flight_method,
        ballPaths,
        ballTurns,
        posture_method,
        closestPair,
        pairTilt,
        touch_method,
        touchPart,
    ) = rules()
    frames: Sequence[Any] = data.get("ballFrames", ())
    frame_height = float(data.get("frameHeight", 720.0))
    affines = data.get("affines", {})
    poses_by_ms: Mapping[int, Sequence[Any]] = data.get("posesByMs", {})
    pair_frames: Sequence[Any] = data.get("pairFrames", ())
    tilt_samples: Mapping[int, Sequence[Any]] = data.get("tiltSamples", {})
    tracks, states = ballPaths(frames)
    turns: list[dict[str, Any]] = []
    for track in tracks:
        for turn in ballTurns(track, frame_height, affines):
            hypothesis = touchPart(
                turn.x,
                turn.y,
                turn.size,
                poses_by_ms.get(turn.timestamp_ms, ()),
                sleeve_ratio=SLEEVE_RATIO,
                tip_ratio=HAND_EXTEND_RATIO,
            )
            turns.append(
                {
                    "trackId": turn.track_id,
                    "timestampMs": turn.timestamp_ms,
                    "deltaSpeed": round(turn.delta_speed, 3),
                    "part": hypothesis.part,
                    "reason": hypothesis.reason,
                    "playerTrackId": hypothesis.track_id,
                    "distance": None if hypothesis.distance is None else round(hypothesis.distance, 4),
                    "contact": "UNKNOWN",
                }
            )
    choice = closestPair(pair_frames, int(window["anchorMs"]))
    if choice.status == "SELECTED" and choice.timestamp_ms is not None and choice.track_a is not None and choice.track_b is not None:
        tilt = pairTilt(
            choice.track_a,
            tilt_samples.get(choice.track_a, ()),
            choice.track_b,
            tilt_samples.get(choice.track_b, ()),
            choice.timestamp_ms,
            int(data.get("shotIndex", 0)),
        )
        posture: dict[str, Any] = {
            "status": tilt.status,
            "reason": tilt.reason,
            "deltaDeg": None if tilt.delta_deg is None else round(tilt.delta_deg, 2),
            "contactMs": choice.timestamp_ms,
            "ballNear": choice.ball_near,
            "rangeEdge": choice.range_edge,
            "players": [
                {"trackId": tilt.player_a.track_id, "status": tilt.player_a.status, "reason": tilt.player_a.reason, "deltaDeg": tilt.player_a.delta_deg},
                {"trackId": tilt.player_b.track_id, "status": tilt.player_b.status, "reason": tilt.player_b.reason, "deltaDeg": tilt.player_b.delta_deg},
            ],
        }
    else:
        posture = {"status": "UNKNOWN", "reason": choice.reason, "deltaDeg": None, "ballNear": False, "rangeEdge": False}
    return {
        "startMs": window["startMs"],
        "endMs": window["endMs"],
        "anchorMs": window["anchorMs"],
        "status": "COMPLETE",
        "methods": {"flight": flight_method, "touch": touch_method, "posture": posture_method},
        "trackCount": len(tracks),
        "ballStateCount": len(states),
        "turns": turns,
        "posture": posture,
        "contact": "UNKNOWN",
    }

# 예산과 구간 오류 격리를 적용해 독립 진단 보고서 작성
def runRescan(
    video: Path,
    output: Path,
    *,
    duration_ms: int,
    fps: float,
    candidates: Sequence[Mapping[str, Any]] = (),
    window_loader: Callable[[Mapping[str, Any], int], Mapping[str, Any]] | None = None,
    max_windows: int = MAX_WINDOWS,
    max_total_ms: int = MAX_TOTAL_MS,
    max_frames: int = MAX_FRAMES,
    max_runtime_seconds: float = MAX_RUNTIME_SECONDS,
    clock: Callable[[], float] = time.monotonic,
    pre_skipped: Sequence[Mapping[str, Any]] = (),
) -> dict[str, Any]:
    target = safeOutput(output)
    stride = frameStride(fps)
    selected, skipped = rescanWindows(
        candidates,
        duration_ms,
        max_windows=max_windows,
        max_total_ms=max_total_ms,
    )
    if pre_skipped:
        skipped = [*pre_skipped, *skipped]
    started = clock()
    used_frames = 0
    results: list[dict[str, Any]] = []
    for window in selected:
        if clock() - started > max_runtime_seconds or used_frames >= max_frames:
            skipped.append({**window, "status": "SKIPPED", "skipReason": "BUDGET"})
            continue
        if window_loader is None:
            results.append(
                {
                    "startMs": window["startMs"],
                    "endMs": window["endMs"],
                    "anchorMs": window["anchorMs"],
                    "status": "UNKNOWN",
                    "reason": "LOADER_NOT_CONFIGURED",
                    "contact": "UNKNOWN",
                }
            )
            continue
        try:
            payload = window_loader(window, stride)
            used_frames += int(payload.get("frameCount", len(payload.get("ballFrames", ()))))
            results.append(analyzeWindow(window, payload))
        except Exception as error:
            results.append(
                {
                    "startMs": window["startMs"],
                    "endMs": window["endMs"],
                    "anchorMs": window["anchorMs"],
                    "status": "UNKNOWN",
                    "reason": type(error).__name__,
                    "contact": "UNKNOWN",
                }
            )
    report = {
        "schemaVersion": "rescan-diagnostic-v1",
        "videoName": Path(video).name,
        "stride": stride,
        "results": results,
        "skipped": skipped,
        "contact": "UNKNOWN",
    }
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return report

# 명령행 독립 진단 진입점
def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="공 추적과 관절 움직임 1단계 독립 진단")
    parser.add_argument("--video", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--candidates", type=Path)
    parser.add_argument("--duration-ms", type=int)
    parser.add_argument("--fps", type=float)
    args = parser.parse_args(argv)
    if args.duration_ms is None or args.fps is None:
        metadata = videoMeta(args.video)
        duration_ms = metadata.duration_ms if args.duration_ms is None else args.duration_ms
        fps = metadata.fps if args.fps is None else args.fps
    else:
        metadata = None
        duration_ms = args.duration_ms
        fps = args.fps
    pre_skipped: list[dict[str, Any]] = []
    if args.candidates is not None:
        loaded = json.loads(args.candidates.read_text(encoding="utf-8"))
    else:
        meta = metadata or videoMeta(args.video)
        loaded, pre_skipped = discoverCandidates(args.video, meta)
    loader = videoLoader(args.video, fps=fps)
    runRescan(
        args.video,
        args.output,
        duration_ms=duration_ms,
        fps=fps,
        candidates=loaded,
        window_loader=loader,
        pre_skipped=pre_skipped,
    )
    return 0
