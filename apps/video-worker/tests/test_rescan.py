"""공 추적 1단계 독립 진단 실행기 경계와 오류 격리 시험"""
from __future__ import annotations
import json
from pathlib import Path
from types import SimpleNamespace
import numpy as np
import pytest
from replay_video.rescan import (
    JOINT_MAP,
    REPO_ROOT,
    frameStride,
    keypointMap,
    main,
    rescanWindows,
    runRescan,
    safeOutput,
    videoLoader,
    whistleAnchor,
)

# 저장소 내부 출력 경로 거부 확인
def test_rejects_output_inside_repo():
    with pytest.raises(ValueError, match="RESCAN_OUTPUT_IN_REPO"):
        safeOutput(REPO_ROOT / "docs" / "forbidden.json")

# 프레임 간격 계산 확인
def test_frame_stride():
    assert frameStride(60.0) == 2
    assert frameStride(30.0) == 1
    assert frameStride(31.0) == 1

# 13번째 구간과 시간 초과가 BUDGET 사유로 건너뛰어지는지 확인
def test_budget_limit_skips_overflow(tmp_path: Path):
    candidates = [
        {"anchorMs": 5_000 + idx * 10_000, "reason": "PITCH_HOTSPOT_FALL", "rank": 20 - idx}
        for idx in range(13)
    ]
    selected, skipped = rescanWindows(candidates, 200_000)
    assert len(selected) == 12
    assert len(skipped) == 1
    assert skipped[0]["skipReason"] == "BUDGET"
    # 48초 이하 영상의 후보 없는 전체 클립 선택 확인
    full, empty = rescanWindows([], 30_000)
    assert len(full) == 1 and full[0]["startMs"] == 0 and full[0]["endMs"] == 30_000
    assert empty == []
    # 시간 초과 시 남은 구간만 BUDGET 건너뜀 확인
    clock_vals = iter([0.0, 1.0, 130.0, 130.0])
    report = runRescan(
        tmp_path / "clip.mp4",
        tmp_path / "report.json",
        duration_ms=200_000,
        fps=60.0,
        candidates=candidates[:3],
        window_loader=lambda _w, _s: {"ballFrames": (), "frameHeight": 720.0},
        clock=lambda: next(clock_vals, 130.0),
    )
    assert report["stride"] == 2
    assert len(report["results"]) == 1
    assert len(report["skipped"]) == 2
    assert all(item["skipReason"] == "BUDGET" for item in report["skipped"])

# 한 구간 예외가 나머지 구간 결과에 영향을 주지 않고 UNKNOWN으로 격리되는지 확인
def test_window_error_isolation(tmp_path: Path):
    flight = pytest.importorskip("replay_perception.flight")
    candidates = [
        {"anchorMs": 10_000, "reason": "PITCH_HOTSPOT_FALL", "rank": 10},
        {"anchorMs": 30_000, "reason": "PITCH_HOTSPOT_BALL_DUEL", "rank": 5},
    ]

    # 첫 구간만 예외를 일으키고 둘째 구간은 정상 공 프레임 반환
    def loader(window, _stride):
        if window["anchorMs"] == 10_000:
            raise RuntimeError("decode-failed")
        return {
            "frameHeight": 720.0,
            "ballFrames": [
                flight.BallFrame(window["startMs"] + idx * 33, 720.0, (flight.BallBox(100.0 + idx * 10.0, 200.0, 12.0),))
                for idx in range(8)
            ],
        }

    report = runRescan(
        tmp_path / "match.mp4",
        tmp_path / "out.json",
        duration_ms=60_000,
        fps=30.0,
        candidates=candidates,
        window_loader=loader,
    )
    assert len(report["results"]) == 2
    assert report["results"][0]["status"] == "UNKNOWN"
    assert report["results"][0]["contact"] == "UNKNOWN"
    assert report["results"][1]["status"] == "COMPLETE"
    assert report["results"][1]["contact"] == "UNKNOWN"
    assert (tmp_path / "out.json").is_file()

# 17개 관절 이름을 소문자 COCO 형식으로 변환하는지 확인
def test_keypoint_map_converts_all_joints():
    obs = pytest.importorskip("replay_perception.observations")
    assert set(obs.KEYPOINT_NAMES) == set(JOINT_MAP)
    keypoints = tuple(
        obs.Keypoint(idx, name, float(idx), float(idx * 2), 0.9)
        for idx, name in enumerate(obs.KEYPOINT_NAMES)
    )
    mapped = keypointMap(SimpleNamespace(keypoints=keypoints))
    assert len(mapped) == 17
    assert mapped["nose"] == (0.0, 0.0, 0.9)
    assert mapped["left_shoulder"] == (5.0, 10.0, 0.9)
    assert mapped["right_ankle"] == (16.0, 32.0, 0.9)

# 질감과 기준선이 있는 짧은 시험 MP4 파일 생성
def makeClip(path: Path, frames: int = 12, fps: int = 10) -> None:
    av = pytest.importorskip("av")
    cv2 = pytest.importorskip("cv2")
    rng = np.random.default_rng(17)
    base = np.full((180, 320, 3), (35, 110, 35), dtype=np.uint8)
    base[:, :, 1] += rng.integers(0, 45, (180, 320), dtype=np.uint8)
    cv2.line(base, (20, 120), (300, 120), (240, 240, 240), 3)
    cv2.line(base, (160, 20), (160, 160), (240, 240, 240), 3)
    with av.open(str(path), mode="w") as container:
        stream = container.add_stream("libx264", rate=fps)
        stream.width, stream.height, stream.pix_fmt = 320, 180, "yuv420p"
        for idx in range(frames):
            rgb = np.roll(base, idx, axis=1)
            frame = av.VideoFrame.from_ndarray(rgb, format="rgb24")
            for packet in stream.encode(frame):
                container.mux(packet)
        for packet in stream.encode():
            container.mux(packet)

# 모의 검출·자세 모델과 실제 videoLoader로 끝까지 실행 및 원시 프레임 미포함 확인
def test_video_loader_end_to_end_and_whistle_anchor(tmp_path: Path):
    models = pytest.importorskip("replay_perception.models")
    obs = pytest.importorskip("replay_perception.observations")
    clip = tmp_path / "clip.mp4"
    makeClip(clip, frames=12, fps=10)
    counter = {"idx": 0}

    # 움직이는 공과 가까운 두 선수를 돌려주는 검출 대역
    class FakeDetector:
        def predict(self, _rgb):
            step = counter["idx"]
            counter["idx"] += 1
            ball_x = 100.0 + step * 12.0 if step <= 5 else 160.0 - (step - 5) * 12.0
            ball_y = 90.0 + (step - 5) * 8.0 if step > 5 else 90.0
            return (
                models.Detection(0, "person", (130.0, 60.0, 165.0, 140.0), 0.9),
                models.Detection(1, "person", (166.0, 60.0, 200.0, 140.0), 0.9),
                models.Detection(2, "sports ball", (ball_x - 4.0, ball_y - 4.0, ball_x + 4.0, ball_y + 4.0), 0.9),
            )

    # 입력 사람 상자에 맞춘 유효 자세 대역
    class FakePose:
        def predict(self, _rgb, people):
            results = []
            for person in people:
                x1, y1, x2, y2 = person.box
                cx, cy = (x1 + x2) / 2.0, (y1 + y2) / 2.0
                kps = tuple(
                    obs.Keypoint(idx, name, cx, y1 + 10.0 if "Shoulder" in name else (y2 - 5.0 if "Ankle" in name else cy), 0.95)
                    for idx, name in enumerate(obs.KEYPOINT_NAMES)
                )
                results.append(
                    obs.PoseObservation(
                        person.detection_id,
                        person.box,
                        kps,
                        ((1.0, 0.0, 0.0), (0.0, 1.0, 0.0)),
                    )
                )
            return tuple(results)

    # 휘슬 앞 쌍 존재 시 시각 반환과 부재 시 None 반환 확인
    assert whistleAnchor(clip, 1_100, FakeDetector(), fps=10.0) is not None
    assert whistleAnchor(clip, 1_100, SimpleNamespace(predict=lambda _rgb: ()), fps=10.0) is None

    counter["idx"] = 0
    loader = videoLoader(clip, fps=10.0, detector=FakeDetector(), pose=FakePose())
    out_path = tmp_path / "rescan-report.json"
    report = runRescan(
        clip,
        out_path,
        duration_ms=1_200,
        fps=10.0,
        candidates=[{"anchorMs": 500, "reason": "PITCH_HOTSPOT_CLASH", "rank": 5.0}],
        window_loader=loader,
    )
    assert report["results"][0]["status"] == "COMPLETE"
    assert report["results"][0]["contact"] == "UNKNOWN"
    saved = json.loads(out_path.read_text(encoding="utf-8"))
    assert "rgb" not in out_path.read_text(encoding="utf-8")
    assert saved["results"][0]["trackCount"] >= 1

# 명령행 진입점이 videoMeta와 videoLoader를 연결해 LOADER_NOT_CONFIGURED 없이 실행되는지 확인
def test_cli_main_wires_loader_and_metadata(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    clip = tmp_path / "cli.mp4"
    clip.write_bytes(b"cli")
    out = tmp_path / "cli-out.json"
    called: list[tuple[int, int]] = []
    monkeypatch.setattr(
        "replay_video.rescan.videoMeta",
        lambda _path: SimpleNamespace(duration_ms=5_000, fps=30.0),
    )
    monkeypatch.setattr(
        "replay_video.rescan.discoverCandidates",
        lambda _path, _meta: ([{"anchorMs": 2_500, "reason": "PITCH_HOTSPOT_CLASH", "rank": 3.0}], []),
    )

    # 재판독 로더 호출 구간을 기록하는 대역
    def stubLoader(_path, *, fps):
        assert fps == 30.0

        def load(window, _stride):
            called.append((window["startMs"], window["endMs"]))
            return {"ballFrames": (), "frameHeight": 720.0, "frameCount": 0}

        return load

    monkeypatch.setattr("replay_video.rescan.videoLoader", stubLoader)
    assert main(["--video", str(clip), "--output", str(out)]) == 0
    saved = json.loads(out.read_text(encoding="utf-8"))
    assert called == [(500, 4_500)]
    assert saved["results"][0].get("reason") != "LOADER_NOT_CONFIGURED"
    # 공용 인식 패키지 설치 환경에서는 정상 COMPLETE 확인
    if saved["results"][0].get("reason") != "ModuleNotFoundError":
        assert saved["results"][0]["status"] == "COMPLETE"
