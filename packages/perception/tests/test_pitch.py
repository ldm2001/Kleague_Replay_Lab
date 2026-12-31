from __future__ import annotations
from copy import deepcopy
from fractions import Fraction
import gzip
import json
import math
from types import SimpleNamespace
import cv2
import numpy as np
import pytest
import torch
from replay_perception import operational, pitch
from replay_perception.media import VideoSample
from replay_perception.operational import ObserverModels, observations
from replay_perception.pitch import (
    PitchCalibrator,
    PitchEstimate,
    _KEYPOINT_WORLD_M,
    homographyFit,
    boxMargin,
    pitchPoint,
    propagatePitch,
)


# 합성 직교 원근 카메라 호모그래피 행렬 생성
def syntheticHomography(width: int = 1920, height: int = 1080) -> np.ndarray:
    world = np.array(
        [[0.0, 0.0], [105.0, 0.0], [105.0, 68.0], [0.0, 68.0]],
        dtype=np.float64,
    )
    image = np.array(
        [[280.0, 220.0], [1640.0, 220.0], [1820.0, 960.0], [100.0, 960.0]],
        dtype=np.float64,
    )
    matrix, _ = cv2.findHomography(world, image, 0)
    assert matrix is not None
    return matrix

# 표준 FIFA 페널티박스 안팎 및 경계선 부호 거리 계산 확인
def test_box_margin() -> None:
    # 왼쪽 페널티박스 내부는 음수
    assert boxMargin(10.0, 34.0) == pytest.approx(-6.5)
    # 오른쪽 페널티박스 내부는 음수
    assert boxMargin(95.0, 34.0) == pytest.approx(-6.5)
    # 페널티박스 경계선 위는 0
    assert boxMargin(16.5, 34.0) == pytest.approx(0.0)
    # 중앙선 부근 바깥쪽은 양수
    assert boxMargin(52.5, 34.0) == pytest.approx(36.0)
    # 좌측 터치라인 쪽 박스 밖 7미터 확인
    assert boxMargin(10.0, 61.16) == pytest.approx(7.0)

    # 사영 변환과 퇴화 행렬 차단 확인
    h_w2i = syntheticHomography()
    h_i2w = np.linalg.inv(h_w2i)
    mapped = pitchPoint(h_i2w, 960.0, 540.0)
    assert mapped is not None
    assert 40.0 <= mapped[0] <= 65.0 and 20.0 <= mapped[1] <= 50.0
    assert pitchPoint(np.zeros((3, 3)), 100.0, 100.0) is None

# 클린룸 OpenCV 호모그래피 추정과 공선 점 및 고오차 기각 확인
def test_homography_guards() -> None:
    h_w2i = syntheticHomography()
    world_pts = []
    image_pts = []
    for idx in (0, 2, 4, 5, 24, 25, 27, 29, 50):
        wx, wy = _KEYPOINT_WORLD_M[idx]
        vec = h_w2i @ np.array([wx, wy, 1.0], dtype=np.float64)
        world_pts.append((wx, wy))
        image_pts.append((float(vec[0] / vec[2]), float(vec[1] / vec[2])))

    est = homographyFit(world_pts, image_pts, 1920, 1080, "kp_only")
    assert est is not None
    assert est.inlier_count == len(world_pts)
    assert est.reproj_error_px < 0.05
    rec = est.record()
    assert rec["status"] == "CALIBRATED" and rec["source"] == "kp_only"

    # 동일 직선 위 4점은 볼록 껍질 면적 부족으로 기각
    collinear_w = [(0.0, 0.0), (20.0, 0.0), (50.0, 0.0), (100.0, 0.0)]
    collinear_i = [(100.0, 200.0), (400.0, 200.0), (900.0, 200.0), (1500.0, 200.0)]
    assert homographyFit(collinear_w, collinear_i, 1920, 1080, "kp_only") is None

# 카메라 평행이동 아핀 변환을 통한 피치 호모그래피 중간 프레임 전파 확인
def test_propagate_pitch_affine() -> None:
    h_w2i = syntheticHomography()
    h_i2w = np.linalg.inv(h_w2i)
    base = PitchEstimate(
        i2w=tuple(tuple(float(v) for v in row) for row in h_i2w),
        w2i=tuple(tuple(float(v) for v in row) for row in h_w2i),
        reproj_error_px=1.5,
        inlier_count=8,
        source="kp_only",
    )
    # 카메라가 오른쪽으로 12px 이동한 경우 같은 지면 점은 현재 프레임에서 u+12에 위치
    shifted = propagatePitch(base, [1.0, 0.0, 12.0, 0.0, 1.0, -4.0], 1920, 1080)
    assert shifted is not None
    assert shifted.source == "propagated"
    p_orig = pitchPoint(base.i2w, 960.0, 540.0)
    p_next = pitchPoint(shifted.i2w, 972.0, 536.0)
    assert p_orig is not None and p_next is not None
    assert p_next == pytest.approx(p_orig, abs=1e-4)

    # 특이 아핀 행렬은 안전 기각
    assert propagatePitch(base, [0.0, 0.0, 0.0, 0.0, 0.0, 0.0], 1920, 1080) is None

# 피치 보정기 장치 검증과 적응형 키포인트 우선 및 라인 폴백 확인
def test_calibrator_fallback(monkeypatch, tmp_path) -> None:
    h_w2i = syntheticHomography()
    metadata = {
        "manifest_version": 1,
        "model_key": "pitch",
        "model_id": "mguti97/PnLCalib",
        "revision": "v1.0.0",
        "license": "CC-BY-4.0",
        "architecture": "HRNetV2-W48",
        "pitch_size": [105.0, 68.0],
        "files": {
            "SV_kp": "7ea78fa76aaf94976a8eca428d6e3c59697a93430cba1a4603e20284b61f5113",
            "SV_lines": "d72f4ed71734a2e3df9fa084f666e9b8adaef21bf69bac8952d6d3f970ff7455",
        },
    }
    monkeypatch.setattr(pitch, "verification", lambda key, directory: deepcopy(metadata))
    monkeypatch.setattr(pitch, "stateDict", lambda path, sha, torch_mod: {"dummy": torch.zeros(1)})

    # 지정 채널에 가우시안 피크 히트맵을 출력하는 모의 신경망 선언
    class FakeNet(torch.nn.Module):

        # 호출 횟수와 출력 채널 설정
        def __init__(self, channels: int) -> None:
            super().__init__()
            self.channels = channels
            self.calls = 0
            self.peaks: list[tuple[int, float, float, float]] = []

        # 상태 사전 로드 무연산 유지
        def load_state_dict(self, state_dict, strict=True):
            return None

        # 설정된 피크 좌표로 히트맵 텐서 반환
        def forward(self, tensor):
            self.calls += 1
            out = torch.zeros((1, self.channels, 270, 480), dtype=torch.float32)
            for ch, hx, hy, val in self.peaks:
                ix = max(0, min(479, int(round(hx))))
                iy = max(0, min(269, int(round(hy))))
                out[0, ch, iy, ix] = val
            return out

    nets = []

    # 키포인트와 라인용 모의 신경망 순차 생성
    def fakeHrnet(channels: int, *, sigmoid: bool = False):
        net = FakeNet(channels)
        nets.append(net)
        return net

    monkeypatch.setattr(pitch, "hrnetModel", fakeHrnet)
    monkeypatch.setattr(pitch, "runtimeBundle", lambda: SimpleNamespace(torch=torch, functional=None))

    with pytest.raises(ValueError, match="PITCH_DEVICE_INVALID"):
        PitchCalibrator(tmp_path, device="cuda")

    cal = PitchCalibrator(tmp_path, device="cpu")
    kp_net, ln_net = nets[0], nets[1]

    # 7개 지면 키포인트가 충분하면 SV_lines 호출 없이 kp_only로 즉시 반환
    for ch in (0, 2, 4, 5, 24, 25, 27, 29):
        wx, wy = _KEYPOINT_WORLD_M[ch]
        vec = h_w2i @ np.array([wx, wy, 1.0], dtype=np.float64)
        kp_net.peaks.append((ch, float(vec[0] / vec[2]) * 480.0 / 1920.0, float(vec[1] / vec[2]) * 270.0 / 1080.0, 0.9))

    rgb = np.zeros((1080, 1920, 3), dtype=np.uint8)
    fast = cal.predict(rgb)
    assert fast is not None and fast.source == "kp_only"
    assert kp_net.calls == 1 and ln_net.calls == 0

    # 키포인트가 3개로 부족하면 SV_lines 폴백이 실행되어 직교 직선 교차점으로 보강
    kp_net.peaks = kp_net.peaks[:3]
    for ch, seg in ((0, ((0.0, 54.16), (16.5, 54.16))), (1, ((16.5, 13.84), (16.5, 54.16))), (13, ((0.0, 68.0), (105.0, 68.0))), (14, ((0.0, 0.0), (0.0, 68.0)))):
        for wx, wy in seg:
            vec = h_w2i @ np.array([wx, wy, 1.0], dtype=np.float64)
            ln_net.peaks.append((ch, float(vec[0] / vec[2]) * 480.0 / 1920.0, float(vec[1] / vec[2]) * 270.0 / 1080.0, 0.95))

    fallback = cal.predict(rgb)
    assert fallback is not None and fallback.source == "kp_and_lines"
    assert ln_net.calls == 1

    # 잘못된 RGB 입력 차단 확인
    with pytest.raises(ValueError, match="PITCH_RGB_INVALID"):
        cal.predict(np.zeros((10, 10), dtype=np.uint8))

# 운영 관측 파이프라인의 500ms 희소 피치 키프레임과 아핀 중간 전파 확인
def test_pitch_propagation(monkeypatch, tmp_path) -> None:
    source = tmp_path / "clip.mp4"
    source.write_bytes(b"synthetic-video-payload")
    h_w2i = syntheticHomography()
    h_i2w = np.linalg.inv(h_w2i)
    base_est = PitchEstimate(
        i2w=tuple(tuple(float(v) for v in row) for row in h_i2w),
        w2i=tuple(tuple(float(v) for v in row) for row in h_w2i),
        reproj_error_px=1.9,
        inlier_count=8,
        source="kp_only",
    )

    # 고정 7프레임 표본을 순차 반환하는 모의 영상 판독기 선언
    class FakeReader:

        # 초기화 인자 무시 및 7개 표본 생성
        def __init__(self, *_args, **_kwargs) -> None:
            rgb = np.zeros((1080, 1920, 3), dtype=np.uint8)
            self._samples = [
                VideoSample(
                    decoded_index=i,
                    stream_index=0,
                    pts=i * 100,
                    time_base=Fraction(1, 1000),
                    origin_pts=0,
                    origin_time_base=Fraction(1, 1000),
                    timestamp_ms=i * 100,
                    rgb=rgb,
                )
                for i in range(7)
            ]

        # 문맥 진입 반환
        def __enter__(self):
            return self

        # 문맥 종료 무연산
        def __exit__(self, *_args):
            return False

        # 표본 순차 반복 반환
        def __iter__(self):
            return iter(self._samples)

    # 최소 출처를 제공하는 모의 검출·역할·자세·피치 모델 생성
    def fakeProv(filename: str) -> dict:
        return {"model_id": "test/model", "revision": "v1", "files": {filename: "a" * 64}}

    det = SimpleNamespace(provenance=fakeProv("model.safetensors"), predict=lambda _rgb: ())
    role = SimpleNamespace(
        provenance=fakeProv("yolo-football-player-detection.pt"),
        transform=None,
        predict=lambda _rgb: (),
    )
    pose = SimpleNamespace(provenance=fakeProv("model.safetensors"), predict=lambda _r, _d: ())
    pitch_calls = []
    pitch_model = SimpleNamespace(
        provenance=fakeProv("SV_kp"),
        predict=lambda _rgb: (pitch_calls.append(1) or base_est),
    )

    monkeypatch.setattr(operational, "VideoReader", FakeReader)
    out = tmp_path / "out"
    res = observations(
        source,
        out,
        ObserverModels(det, role, pose, pitch=pitch_model),
        duration_ms=700,
        sample_interval_ms=100,
        frame_observer=lambda _rgb, _ctx, ts: {
            "state": "MEASURED",
            "reason": None,
            "fromTimestampMs": ts - 100 if ts > 0 else None,
            "affine": [1.0, 0.0, 2.0, 0.0, 1.0, 0.0],
        },
    )
    assert res["coverage"]["failedSamples"] == 0
    assert res["coverage"]["processedSamples"] == 7
    # 0ms와 500ms 두 번만 피치 키프레임 추론을 실행하고 중간 5프레임은 아핀 전파 확인
    assert len(pitch_calls) == 2
    rows = [json.loads(line) for line in gzip.open(res["artifact"]["path"], "rt", encoding="utf-8")]
    frames = [r for r in rows if r.get("kind") == "FRAME"]
    assert [f["pitch"]["source"] for f in frames] == [
        "kp_only",
        "propagated",
        "propagated",
        "propagated",
        "propagated",
        "kp_only",
        "propagated",
    ]

# 센터서클 채널 51 좌표와 반지름 9점15미터 정합 확인
def test_center_circle_channel_51() -> None:
    center = _KEYPOINT_WORLD_M[50]
    assert center == (52.5, 34.0)
    assert _KEYPOINT_WORLD_M[51] == (61.65, 34.0)
    # 센터서클 동서남북 네 기준점의 반지름이 모두 9점15미터인지 확인
    for channel in (31, 34, 49, 51):
        wx, wy = _KEYPOINT_WORLD_M[channel]
        assert math.hypot(wx - center[0], wy - center[1]) == pytest.approx(9.15, abs=1e-6)

# 비경기장 프레임 피치 추론 생략과 쿨다운 및 컷·미측정 시 이전 호모그래피 초기화 확인
def test_pitch_guards_non_pitch_and_stale_homography(monkeypatch, tmp_path) -> None:
    source = tmp_path / "clip.mp4"
    source.write_bytes(b"synthetic-video-payload")
    h_w2i = syntheticHomography()
    h_i2w = np.linalg.inv(h_w2i)
    base_est = PitchEstimate(
        i2w=tuple(tuple(float(v) for v in row) for row in h_i2w),
        w2i=tuple(tuple(float(v) for v in row) for row in h_w2i),
        reproj_error_px=1.9,
        inlier_count=8,
        source="kp_only",
    )

    # 프레임별 색상으로 컷 경계를 제어하는 모의 영상 판독기 선언
    class SequenceReader:

        # 표본 목록 보관
        def __init__(self, samples) -> None:
            self._samples = samples

        # 문맥 진입 반환
        def __enter__(self):
            return self

        # 문맥 종료 무연산
        def __exit__(self, *_args):
            return False

        # 표본 순차 반복 반환
        def __iter__(self):
            return iter(self._samples)

    # 표본 한 장 생성
    def makeSample(index: int, rgb: np.ndarray) -> VideoSample:
        return VideoSample(
            decoded_index=index,
            stream_index=0,
            pts=index * 100,
            time_base=Fraction(1, 1000),
            origin_pts=0,
            origin_time_base=Fraction(1, 1000),
            timestamp_ms=index * 100,
            rgb=rgb,
        )

    # 최소 출처를 제공하는 모의 모델 출처 생성
    def fakeProv(filename: str) -> dict:
        return {"model_id": "test/model", "revision": "v1", "files": {filename: "a" * 64}}

    det = SimpleNamespace(provenance=fakeProv("model.safetensors"), predict=lambda _rgb: ())
    role = SimpleNamespace(
        provenance=fakeProv("yolo-football-player-detection.pt"),
        transform=None,
        predict=lambda _rgb: (),
    )
    pose = SimpleNamespace(provenance=fakeProv("model.safetensors"), predict=lambda _r, _d: ())

    # 시나리오 1: 비경기장 프레임은 HRNet 호출 0회 확인
    green = np.full((360, 640, 3), (30, 140, 30), dtype=np.uint8)
    crowd = np.full((360, 640, 3), (180, 40, 40), dtype=np.uint8)
    non_pitch_samples = [makeSample(i, crowd) for i in range(5)]
    monkeypatch.setattr(operational, "VideoReader", lambda *_a, **_k: SequenceReader(non_pitch_samples))
    non_pitch_calls = []
    non_pitch_model = SimpleNamespace(
        provenance=fakeProv("SV_kp"),
        predict=lambda _rgb: (non_pitch_calls.append(1) or base_est),
    )
    non_pitch_cameras = [
        {"state": "UNAVAILABLE", "reason": "NO_PREVIOUS_FRAME", "grassRatio": 0.05, "affine": None},
        {"state": "UNAVAILABLE", "reason": "LOW_GRASS_COVERAGE", "affine": None},
        {"state": "MEASURED", "reason": None, "grass_ratio": 0.12, "affine": [1.0, 0.0, 0.0, 0.0, 1.0, 0.0]},
        {"state": "UNAVAILABLE", "reason": "LOW_GRASS_COVERAGE", "grassRatio": 0.0, "affine": None},
        {"state": "UNAVAILABLE", "reason": "LOW_GRASS_COVERAGE", "grassRatio": 0.19, "affine": None},
    ]
    res_non_pitch = observations(
        source,
        tmp_path / "out-non-pitch",
        ObserverModels(det, role, pose, pitch=non_pitch_model),
        duration_ms=500,
        sample_interval_ms=100,
        frame_observer=lambda _rgb, _ctx, ts: non_pitch_cameras[ts // 100],
    )
    assert non_pitch_calls == []
    non_pitch_frames = [
        r for r in (json.loads(line) for line in gzip.open(res_non_pitch["artifact"]["path"], "rt", encoding="utf-8"))
        if r.get("kind") == "FRAME"
    ]
    assert all("pitch" not in f for f in non_pitch_frames)

    # 시나리오 2: 피치 추론 None 반환 시 500ms 쿨다운 준수 확인
    cooldown_samples = [makeSample(i, green) for i in range(7)]
    monkeypatch.setattr(operational, "VideoReader", lambda *_a, **_k: SequenceReader(cooldown_samples))
    cooldown_calls = []
    none_model = SimpleNamespace(
        provenance=fakeProv("SV_kp"),
        predict=lambda _rgb: (cooldown_calls.append(1) and None),
    )
    observations(
        source,
        tmp_path / "out-cooldown",
        ObserverModels(det, role, pose, pitch=none_model),
        duration_ms=700,
        sample_interval_ms=100,
        frame_observer=lambda _rgb, _ctx, ts: {
            "state": "MEASURED",
            "reason": None,
            "grassRatio": 0.8,
            "affine": [1.0, 0.0, 1.0, 0.0, 1.0, 0.0],
        },
    )
    assert len(cooldown_calls) == 2

    # 시나리오 3: 카메라 미측정 또는 컷 전환 또는 관측기 부재 시 이전 호모그래피 폐기 확인
    cut_samples = [
        makeSample(0, green),
        makeSample(1, green),
        makeSample(2, green),
        makeSample(3, crowd),
    ]
    monkeypatch.setattr(operational, "VideoReader", lambda *_a, **_k: SequenceReader(cut_samples))
    cut_calls = []
    cut_model = SimpleNamespace(
        provenance=fakeProv("SV_kp"),
        predict=lambda _rgb: (cut_calls.append(1) or base_est),
    )
    cut_cameras = [
        {"state": "MEASURED", "reason": None, "grassRatio": 0.8, "affine": [1.0, 0.0, 1.0, 0.0, 1.0, 0.0]},
        {"state": "UNAVAILABLE", "reason": "UNRELIABLE_REGISTRATION", "grassRatio": 0.8, "affine": None},
        {"state": "MEASURED", "reason": None, "grassRatio": 0.8, "affine": [1.0, 0.0, 1.0, 0.0, 1.0, 0.0]},
        {"state": "UNAVAILABLE", "reason": "NO_PREVIOUS_FRAME", "grassRatio": 0.05, "affine": None},
    ]
    res_cut = observations(
        source,
        tmp_path / "out-cut",
        ObserverModels(det, role, pose, pitch=cut_model),
        duration_ms=400,
        sample_interval_ms=100,
        frame_observer=lambda _rgb, _ctx, ts: cut_cameras[ts // 100],
    )
    cut_frames = [
        r for r in (json.loads(line) for line in gzip.open(res_cut["artifact"]["path"], "rt", encoding="utf-8"))
        if r.get("kind") == "FRAME"
    ]
    assert "pitch" in cut_frames[0] and cut_frames[0]["pitch"]["source"] == "kp_only"
    # 100ms 미측정에서 이전 호모그래피 폐기 확인
    assert "pitch" not in cut_frames[1]
    # 200ms는 이미 폐기되었고 500ms 미만이라 오염 재전파 없음 확인
    assert "pitch" not in cut_frames[2]
    # 300ms 컷 전환 후 비경기장 프레임은 이전 호모그래피 미재사용 확인
    assert "pitch" not in cut_frames[3]
    assert len(cut_calls) == 1

    # 시나리오 4: frame_observer가 없을 때 중간 프레임에 이전 호모그래피 미복사 확인
    no_cam_samples = [makeSample(i, green) for i in range(6)]
    monkeypatch.setattr(operational, "VideoReader", lambda *_a, **_k: SequenceReader(no_cam_samples))
    no_cam_calls = []
    no_cam_model = SimpleNamespace(
        provenance=fakeProv("SV_kp"),
        predict=lambda _rgb: (no_cam_calls.append(1) or base_est),
    )
    res_no_cam = observations(
        source,
        tmp_path / "out-no-cam",
        ObserverModels(det, role, pose, pitch=no_cam_model),
        duration_ms=600,
        sample_interval_ms=100,
        frame_observer=None,
    )
    no_cam_frames = [
        r for r in (json.loads(line) for line in gzip.open(res_no_cam["artifact"]["path"], "rt", encoding="utf-8"))
        if r.get("kind") == "FRAME"
    ]
    assert ["pitch" in f for f in no_cam_frames] == [True, False, False, False, False, True]
    assert len(no_cam_calls) == 2
