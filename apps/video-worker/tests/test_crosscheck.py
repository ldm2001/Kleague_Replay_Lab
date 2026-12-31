from __future__ import annotations
import json
from pathlib import Path
import re
import cv2
import numpy as np
import pytest
from replay_video.domain.models import Candidate, VideoMetadata
from replay_video.infrastructure.crosscheck import (
    CROSSCHECK_SCHEMA_VERSION,
    DEFAULT_MAX_CANDIDATES,
    contactSheet,
    crosscheckCandidates,
    localHintText,
    parseCrossCheckItems,
    sampleTimestamps,
    sweepVideo,
)
from replay_video.infrastructure.enrich import enrichment
from replay_video.runner import report as runnerReport


# 테스트용 합성 짧은 MP4 파일 생성
def makeVideo(path: Path, *, frames: int = 30, fps: int = 10) -> Path:
    writer = cv2.VideoWriter(
        str(path),
        cv2.VideoWriter_fourcc(*"mp4v"),
        float(fps),
        (320, 180),
    )
    for idx in range(frames):
        frame = np.full((180, 320, 3), (30 + idx * 4, 120, 40), dtype=np.uint8)
        writer.write(frame)
    writer.release()
    return path


# 테스트용 후보 생성
def makeCandidate(index: int, start_ms: int, end_ms: int, reasons: tuple[str, ...]) -> Candidate:
    return Candidate(
        index=index,
        category="OTHER",
        start_ms=start_ms,
        end_ms=end_ms,
        anchor_ms=(start_ms + end_ms) // 2,
        confidence=0.8,
        camera_sufficiency="MEDIUM",
        reasons=reasons,
        shot_indices=(0,),
    )


def test_sample_timestamps_and_contact_sheet_clamp(tmp_path: Path) -> None:
    ts = sampleTimestamps(1000, 1500, 1200, count=6)
    assert ts[0] == 1000 and ts[-1] == 1500
    assert all(1000 <= item <= 1500 for item in ts)
    assert 1200 in ts

    video = makeVideo(tmp_path / "sample.mp4", frames=20, fps=10)
    sheet = contactSheet(video, 0, 5000, 1200, label="C#1")
    assert sheet is not None
    jpeg, kept_ts = sheet
    assert jpeg.startswith(b"\xff\xd8")
    assert 1 <= len(kept_ts) <= 6
    assert all(0 <= item < 2000 for item in kept_ts)


def test_parse_crosscheck_items_filters_vocabulary_and_bounds() -> None:
    raw = """```json
    {"items": [
        {"candidateIndex": 1, "verdict": "AGREE", "sceneType": "OFFSIDE_FLAG", "cues": ["ASSISTANT_FLAG", "BAD_CUE"], "confidence": 1.4, "summary": "  부심 깃발\\n상승 \\"확인\\"  "},
        {"candidateIndex": 2, "verdict": "INVALID", "sceneType": "UNKNOWN_TYPE", "cues": [], "confidence": -0.2, "summary": "흐릿한 화면"},
        {"candidateIndex": 99, "verdict": "AGREE", "sceneType": "VAR_REVIEW", "cues": [], "confidence": 0.9, "summary": "없는 후보"}
    ]}
    ```"""
    parsed = parseCrossCheckItems(raw, "gemini-3.5-flash-lite", {1: [100, 200], 2: [500]})
    assert set(parsed.keys()) == {1, 2}
    assert parsed[1]["schemaVersion"] == CROSSCHECK_SCHEMA_VERSION
    assert parsed[1]["cues"] == ["ASSISTANT_FLAG"]
    assert parsed[1]["confidence"] == 1.0
    assert '"' not in parsed[1]["summary"]
    assert "\n" not in parsed[1]["summary"]
    assert parsed[2]["verdict"] == "UNCERTAIN"
    assert parsed[2]["sceneType"] == "UNCLEAR"
    assert parsed[2]["confidence"] == 0.0


def test_crosscheck_batches_and_model_fallback_on_404_503(tmp_path: Path) -> None:
    video = makeVideo(tmp_path / "batch.mp4", frames=30, fps=10)
    candidates = [
        makeCandidate(i, i * 300, i * 300 + 800, ("WHISTLE_CUE",))
        for i in range(5)
    ]
    seen_models: list[str] = []

    def fakeTransport(url: str, body: dict, _key: str, _timeout: float):
        model = url.split("/models/")[1].split(":")[0]
        seen_models.append(model)
        if model == "gemini-3.5-flash-lite":
            return 404, {}, "{}"
        if model == "gemini-3.1-flash-lite":
            return 503, {}, "{}"
        prompt_text = body["contents"][0]["parts"][0]["text"]
        idxs = [int(m) for m in re.findall(r"^- C#(\d+)\b", prompt_text, re.MULTILINE)]
        items = [
            {
                "candidateIndex": idx,
                "verdict": "DISAGREE" if idx == 0 else "AGREE",
                "sceneType": "ORDINARY_PLAY" if idx == 0 else "FOUL_CONTEST",
                "cues": [] if idx == 0 else ["PLAYER_DOWN"],
                "confidence": 0.9,
                "summary": "테스트 관찰",
            }
            for idx in idxs
        ]
        envelope = {"candidates": [{"content": {"parts": [{"text": json.dumps({"items": items})}]}}]}
        return 200, {}, json.dumps(envelope)

    updated, status = crosscheckCandidates(
        video,
        candidates,
        batch_size=3,
        api_key="test-key",
        models=("gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3-flash-preview"),
        transport=fakeTransport,
    )
    assert status["status"] == "COMPLETED"
    assert status["checked"] == 5
    assert status["calls"] == 2
    assert status["model"] == "gemini-3-flash-preview"
    assert "gemini-3.5-flash-lite" in seen_models
    assert "gemini-3.1-flash-lite" in seen_models
    assert updated[0].observation is not None
    assert updated[0].observation["verdict"] == "DISAGREE"


def test_crosscheck_returns_unavailable_on_rate_limit_or_network_error(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("replay_video.infrastructure.crosscheck.time.sleep", lambda _s: None)
    video = makeVideo(tmp_path / "fail.mp4", frames=20, fps=10)
    candidates = [makeCandidate(0, 0, 1000, ("WHISTLE_CUE",))]

    def rateLimited(_url: str, _body: dict, _key: str, _timeout: float):
        return 429, {"retry-after": "0"}, "{}"

    updated, status = crosscheckCandidates(
        video, candidates, api_key="test-key", models=("gemini-3.5-flash-lite",), transport=rateLimited
    )
    assert status["status"] == "UNAVAILABLE"
    assert updated[0].observation is None

    def boom(_url: str, _body: dict, _key: str, _timeout: float):
        raise OSError("network-down")

    updated2, status2 = crosscheckCandidates(
        video, candidates, api_key="test-key", models=("gemini-3.5-flash-lite",), transport=boom
    )
    assert status2["status"] == "UNAVAILABLE"
    assert updated2[0].observation is None


def test_sweep_video_parses_moments(tmp_path: Path) -> None:
    video = makeVideo(tmp_path / "sweep.mp4", frames=20, fps=10)

    def fakeSweep(_url: str, _body: dict, _key: str, _timeout: float):
        text = json.dumps({"moments": [{"timeText": "00:01", "sceneType": "VAR_REVIEW", "summary": "VAR 배너 노출"}]})
        return 200, {}, json.dumps({"candidates": [{"content": {"parts": [{"text": text}]}}]})

    res = sweepVideo(video, interval_sec=4, api_key="test-key", models=("gemini-3.5-flash-lite",), transport=fakeSweep)
    assert res["status"] == "COMPLETED"
    assert res["calls"] == 1
    assert res["moments"][0]["timestampMs"] == 1000
    assert res["moments"][0]["sceneType"] == "VAR_REVIEW"


def test_enrich_hooks_crosschecker_and_records_unavailable_limitation(tmp_path: Path) -> None:
    source = tmp_path / "src.mp4"
    source.write_bytes(b"video")
    sha = "a" * 64
    meta = VideoMetadata(source=source, duration_ms=5000, width=1280, height=720, fps=30.0, frame_count=150, codec="h264")
    context = {
        "shots": [{"index": 0, "startMs": 0, "endMs": 5000, "playbackSpeed": "NORMAL", "isReplay": False, "cameraAngle": "WIDE"}],
        "candidates": [
            {
                "index": 0,
                "category": "OTHER",
                "startMs": 1000,
                "endMs": 3000,
                "anchorMs": 2000,
                "confidence": 0.8,
                "cameraSufficiency": "MEDIUM",
                "reasons": ["WHISTLE_CUE"],
                "shotIndices": [0],
            }
        ],
        "evidence": [],
    }

    class FakeObserved:
        def __init__(self, cands):
            self.candidates = cands
            self.track_teams = None
            self.verified_artifact_sha256 = None
            self.perception = {
                "schemaVersion": "perception-run-v2",
                "sourceSha256": sha,
                "processingStatus": "COMPLETE",
                "artifact": {"path": "artifact.jsonl.gz", "contentType": "application/gzip", "contentSha256": sha, "sizeBytes": 10},
                "incidents": [],
                "audio": {"schemaVersion": "audio-observations-v1", "sourceSha256": sha, "durationMs": 5000, "cues": []},
            }

    def fakeAdapter(_src, _root, _meta, cands, _shots):
        return FakeObserved(cands)

    def failingChecker(*_args, **_kwargs):
        raise RuntimeError("boom")

    res = enrichment(
        source,
        tmp_path / "out",
        context,
        probe_fn=lambda _p: meta,
        perception_adapter=fakeAdapter,
        evidence_builder=lambda *_args, **_kw: (),
        private_observations=lambda _root, artifact, *_args, **_kw: artifact,
        source_has_audio=True,
        crosschecker=failingChecker,
    )
    saved = json.loads(res.report_path.read_text(encoding="utf-8"))
    assert "gemini_crosscheck_unavailable" in saved["limitations"]


def test_runner_report_includes_observation_only_when_present(tmp_path: Path) -> None:
    report_path = tmp_path / "report.json"
    obs = {
        "schemaVersion": CROSSCHECK_SCHEMA_VERSION,
        "model": "gemini-3.5-flash-lite",
        "verdict": "AGREE",
        "sceneType": "OFFSIDE_FLAG",
        "cues": ["ASSISTANT_FLAG"],
        "confidence": 0.9,
        "summary": "부심 깃발 상승",
        "timestamps": [1000],
    }
    report_path.write_text(
        json.dumps({
            "pipeline_version": "video-baseline-v1",
            "limitations": [],
            "shots": [],
            "candidates": [
                {"index": 0, "category": "OTHER", "start_ms": 0, "end_ms": 2000, "anchor_ms": 1000, "confidence": 0.5, "camera_sufficiency": "LOW", "reasons": [], "shot_indices": []},
                {"index": 1, "category": "OTHER", "start_ms": 1000, "end_ms": 3000, "anchor_ms": 2000, "confidence": 0.8, "camera_sufficiency": "MEDIUM", "reasons": [], "shot_indices": [], "observation": obs},
            ],
            "evidence": [],
        }),
        encoding="utf-8",
    )

    class DummyApi:
        pass

    result = runnerReport(DummyApi(), {"analysisId": "00000000-0000-4000-8000-000000000001"}, report_path)
    assert "observation" not in result["candidates"][0]
    assert result["candidates"][1]["observation"] == obs


def test_local_hint_reads_audio_start_ms_and_default_limit_is_28() -> None:
    assert DEFAULT_MAX_CANDIDATES == 28
    item = makeCandidate(7, 139_000, 147_000, ("WHISTLE_CUE",))
    audio_cues = [
        {"startMs": 144_000, "endMs": 144_600},
        {"startMs": 10_000, "endMs": 10_500},
        {"startMs": True, "endMs": 145_000},
    ]
    hint = localHintText(item, audio_cues)
    assert "휘슬=02:24" in hint
    assert "00:10" not in hint
