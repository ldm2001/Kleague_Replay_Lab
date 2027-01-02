from __future__ import annotations
import json
from pathlib import Path
import re
import cv2
import numpy as np
import pytest
from replay_video.domain.models import Candidate, Shot, VideoMetadata
from replay_video.infrastructure.crosscheck import (
    CROSSCHECK_SCHEMA_VERSION,
    DEFAULT_MAX_CANDIDATES,
    SWEEP_REASON,
    callGemini,
    contactSheet,
    crosscheckCandidates,
    crosscheckPriority,
    extractSheets,
    localHintText,
    mergeSweepCandidates,
    parseCrossCheckItems,
    sampleTimestamps,
    shotSweepTimestamps,
    sweepShots,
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


def test_shot_sweep_timestamps_and_sweep_shots(tmp_path: Path) -> None:
    shots = [
        Shot(index=0, start_ms=0, end_ms=300, is_replay=False, camera_angle="PITCH_WIDE"),
        Shot(index=1, start_ms=300, end_ms=1_500, is_replay=False, camera_angle="NON_PITCH"),
        Shot(index=2, start_ms=1_500, end_ms=2_800, is_replay=False, camera_angle="PITCH_WIDE"),
    ]
    picked = shotSweepTimestamps(shots, duration_ms=3_000)
    assert [idx for idx, _ in picked] == [1, 2]
    assert all(300 <= ts <= 2_800 for _, ts in picked)

    video = makeVideo(tmp_path / "shot_sweep.mp4", frames=30, fps=10)

    def fakeShotSweep(_url: str, _body: dict, _key: str, _timeout: float):
        text = json.dumps({
            "moments": [
                {"timeText": "00:01", "sceneType": "HANDBALL_APPEAL", "summary": "핸드볼 어필 제스처"},
                {"timeText": "00:01", "sceneType": "HANDBALL_APPEAL", "summary": "중복 시각"},
            ]
        })
        return 200, {}, json.dumps({"candidates": [{"content": {"parts": [{"text": text}]}}]})

    res = sweepShots(
        video,
        shots,
        api_key="test-key",
        models=("gemini-3.5-flash-lite",),
        transport=fakeShotSweep,
    )
    assert res["status"] == "COMPLETED"
    assert res["calls"] == 1
    assert len(res["moments"]) == 1
    assert res["moments"][0]["sceneType"] == "HANDBALL_APPEAL"


def test_merge_sweep_candidates_extends_existing_and_injects_new() -> None:
    shots = [
        Shot(index=0, start_ms=406_000, end_ms=424_000, is_replay=False, camera_angle="PITCH_WIDE"),
        Shot(index=1, start_ms=424_000, end_ms=428_000, is_replay=False, camera_angle="NON_PITCH"),
        Shot(index=2, start_ms=444_000, end_ms=448_000, is_replay=False, camera_angle="NON_PITCH"),
        Shot(index=3, start_ms=608_000, end_ms=628_000, is_replay=False, camera_angle="PITCH_WIDE"),
        Shot(index=4, start_ms=628_000, end_ms=630_000, is_replay=False, camera_angle="NON_PITCH"),
    ]
    existing = makeCandidate(59, 622_000, 628_000, ("PITCH_HOTSPOT_BALL_DUEL",))
    moments = [
        {"timestampMs": 629_000, "sceneType": "HANDBALL_APPEAL", "summary": "핸드볼 어필"},
        {"timestampMs": 446_000, "sceneType": "FACE_STRIKE_OR_INJURY", "summary": "의료진 투입"},
    ]
    merged = mergeSweepCandidates((existing,), shots, moments, duration_ms=740_000)
    assert len(merged) == 2
    extended = next(item for item in merged if item.index == 59)
    assert extended.end_ms >= 630_000
    assert SWEEP_REASON in extended.reasons
    injected = next(item for item in merged if item.index != 59)
    assert injected.start_ms <= 436_000
    assert injected.end_ms >= 448_000
    assert SWEEP_REASON in injected.reasons


def test_enrich_runs_sweeper_before_evidence_and_crosschecker(tmp_path: Path) -> None:
    source = tmp_path / "src_sweep.mp4"
    source.write_bytes(b"video")
    sha = "b" * 64
    meta = VideoMetadata(source=source, duration_ms=60_000, width=1280, height=720, fps=30.0, frame_count=1800, codec="h264")
    context = {
        "shots": [
            {"index": 0, "startMs": 0, "endMs": 20_000, "playbackSpeed": "NORMAL", "isReplay": False, "cameraAngle": "PITCH_WIDE"},
            {"index": 1, "startMs": 20_000, "endMs": 24_000, "playbackSpeed": "NORMAL", "isReplay": False, "cameraAngle": "NON_PITCH"},
        ],
        "candidates": [],
        "evidence": [],
    }
    order: list[str] = []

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
                "audio": {"schemaVersion": "audio-observations-v1", "sourceSha256": sha, "durationMs": 60_000, "cues": []},
            }

    def fakeSweeper(_src, _shots, **_kw):
        order.append("sweep")
        return {"status": "COMPLETED", "calls": 1, "moments": [{"timestampMs": 22_000, "sceneType": "FACE_STRIKE_OR_INJURY", "summary": "의료진 투입"}]}

    def fakeEvidence(_src, _root, _meta, missing, **_kw):
        order.append(f"evidence:{len(missing)}")
        return ()

    def fakeChecker(_src, cands, **_kw):
        order.append(f"check:{len(cands)}")
        return tuple(cands), {"status": "COMPLETED", "checked": len(cands), "calls": 1, "model": "test"}

    enrichment(
        source,
        tmp_path / "out_sweep",
        context,
        probe_fn=lambda _p: meta,
        perception_adapter=lambda _src, _root, _meta, cands, _shots: FakeObserved(cands),
        evidence_builder=fakeEvidence,
        private_observations=lambda _root, artifact, *_args, **_kw: artifact,
        source_has_audio=True,
        sweeper=fakeSweeper,
        crosschecker=fakeChecker,
    )
    assert order == ["sweep", "evidence:1", "check:1"]


def test_parse_crosscheck_normalizes_contradictory_agree_noise_and_bare_disallowed() -> None:
    raw = json.dumps({
        "items": [
            {
                "candidateIndex": 1,
                "verdict": "AGREE",
                "sceneType": "GOAL_NORMAL",
                "cues": ["GOAL_CELEBRATION"],
                "confidence": 0.95,
                "summary": "득점 후 동료들과 세리머니",
            },
            {
                "candidateIndex": 2,
                "verdict": "AGREE",
                "sceneType": "GOAL_NORMAL",
                "cues": ["PLAYER_DOWN", "PLAYER_PROTEST"],
                "confidence": 0.9,
                "summary": "박스 안 충돌 뒤 항의",
            },
            {
                "candidateIndex": 3,
                "verdict": "AGREE",
                "sceneType": "GOAL_DISALLOWED_SUSPECT",
                "cues": ["PLAYER_PROTEST"],
                "confidence": 0.9,
                "summary": "박스 안 경합 후 선수 항의",
            },
        ]
    })
    parsed = parseCrossCheckItems(raw, "gemini-3.5-flash-lite", {1: [100], 2: [200], 3: [300]})
    assert parsed[1]["verdict"] == "DISAGREE"
    assert parsed[1]["sceneType"] == "GOAL_NORMAL"
    assert parsed[2]["verdict"] == "UNCERTAIN"
    assert parsed[2]["sceneType"] == "UNCLEAR"
    assert parsed[3]["verdict"] == "AGREE"
    assert parsed[3]["sceneType"] == "PROTEST_CONFRONTATION"


def test_call_gemini_retries_503_once_before_fallback(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("replay_video.infrastructure.crosscheck.time.sleep", lambda _s: None)
    seen: list[str] = []

    def retrySucceeds(url: str, _body: dict, _key: str, _timeout: float):
        model = url.split("/models/")[1].split(":")[0]
        seen.append(model)
        if len(seen) == 1:
            return 503, {}, "{}"
        return 200, {}, json.dumps({"candidates": [{"content": {"parts": [{"text": "{}"}]}}]})

    text, chosen, limited = callGemini(
        [{"text": "hi"}],
        ("gemini-3.5-flash-lite", "gemini-3.1-flash-lite"),
        "key",
        transport=retrySucceeds,
    )
    assert text == "{}"
    assert chosen == "gemini-3.5-flash-lite"
    assert limited is False
    assert seen == ["gemini-3.5-flash-lite", "gemini-3.5-flash-lite"]

    seen_fb: list[str] = []

    def double503(url: str, _body: dict, _key: str, _timeout: float):
        model = url.split("/models/")[1].split(":")[0]
        seen_fb.append(model)
        if model == "gemini-3.5-flash-lite":
            return 503, {}, "{}"
        return 200, {}, json.dumps({"candidates": [{"content": {"parts": [{"text": "{}"}]}}]})

    text2, chosen2, _ = callGemini(
        [{"text": "hi"}],
        ("gemini-3.5-flash-lite", "gemini-3.1-flash-lite"),
        "key",
        transport=double503,
    )
    assert text2 == "{}"
    assert chosen2 == "gemini-3.1-flash-lite"
    assert seen_fb == ["gemini-3.5-flash-lite", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]


def test_merge_sweep_candidates_consolidates_contiguous_aftermath_without_live_restart() -> None:
    shots_no_live = [
        Shot(index=0, start_ms=337_000, end_ms=349_400, is_replay=False, camera_angle="PITCH_WIDE"),
        Shot(index=1, start_ms=349_400, end_ms=363_000, is_replay=False, camera_angle="NON_PITCH"),
        Shot(index=2, start_ms=363_000, end_ms=375_000, is_replay=False, camera_angle="NON_PITCH"),
    ]
    existing = makeCandidate(9, 337_000, 349_400, ("BROADCAST_REPLAY_ORIGIN", "WHISTLE_CUE"))
    moments = [
        {"timestampMs": 358_000, "sceneType": "PROTEST_CONFRONTATION", "summary": "항의 1"},
        {"timestampMs": 372_000, "sceneType": "PROTEST_CONFRONTATION", "summary": "항의 2"},
    ]
    merged = mergeSweepCandidates((existing,), shots_no_live, moments, duration_ms=400_000)
    assert len(merged) == 1
    assert merged[0].start_ms == 337_000
    assert merged[0].end_ms - merged[0].start_ms <= 28_000
    assert SWEEP_REASON in merged[0].reasons

    shots_with_live = [
        Shot(index=0, start_ms=337_000, end_ms=349_400, is_replay=False, camera_angle="PITCH_WIDE"),
        Shot(index=1, start_ms=349_400, end_ms=353_400, is_replay=False, camera_angle="PITCH_WIDE"),
        Shot(index=2, start_ms=353_000, end_ms=375_000, is_replay=False, camera_angle="NON_PITCH"),
    ]
    split = mergeSweepCandidates((existing,), shots_with_live, moments, duration_ms=400_000)
    assert len(split) == 2

# 시트 시각 배지가 좌상단 점수판을 가리지 않고 끝 프레임까지 6컷을 유지하는지 확인
def test_contact_sheet_places_stamp_bottom_right_and_keeps_all_six_tiles(tmp_path: Path) -> None:
    path = tmp_path / "scoreboard_top_left.mp4"
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), 10.0, (320, 180))
    for _ in range(30):
        frame = np.full((180, 320, 3), (40, 90, 40), dtype=np.uint8)
        cv2.rectangle(frame, (8, 6), (88, 26), (40, 220, 40), -1)
        writer.write(frame)
    writer.release()

    sheet = contactSheet(path, 0, 5000, 1500, label="C#72")
    assert sheet is not None
    jpeg, kept_ts = sheet
    assert len(kept_ts) == 6
    decoded = cv2.imdecode(np.frombuffer(jpeg, dtype=np.uint8), cv2.IMREAD_COLOR)
    assert decoded is not None
    # 헤더(28px) 아래 첫 타일의 좌상단 점수판 영역이 어두운 시각 배지로 덮이지 않는지 확인
    top_left_patch = decoded[28 + 8 : 28 + 22, 10:70]
    assert float(top_left_patch[:, :, 1].mean()) > 150.0
    # 우하단 모서리에 어두운 시각 배지가 찍혔는지 확인
    bottom_right_patch = decoded[28 + 180 - 20 : 28 + 180 - 6, 320 - 68 : 320 - 8]
    assert float(bottom_right_patch.mean()) < 100.0

# 단독 중단 패턴보다 휘슬·낙상 열점이 대조 우선순위를 먼저 받는지 확인
def test_crosscheck_priority_ranks_whistle_fall_above_bare_stop_pattern() -> None:
    bare_stop = makeCandidate(1, 0, 4000, ("BROADCAST_STOP_PATTERN",))
    whistle = makeCandidate(2, 10000, 16000, ("WHISTLE_CUE",))
    fall = makeCandidate(3, 20000, 26000, ("PITCH_HOTSPOT_FALL",))
    corrob_stop = makeCandidate(4, 30000, 36000, ("BROADCAST_STOP_PATTERN", "PITCH_HOTSPOT_FALL"))
    ordered = [
        item.index
        for item in sorted((bare_stop, whistle, fall, corrob_stop), key=crosscheckPriority)
    ]
    assert ordered[0] == 4
    assert ordered.index(2) < ordered.index(1)
    assert ordered.index(3) < ordered.index(1)

# 불일치 판정과 쟁점 장면 유형의 모순 응답이 비쟁점으로 정규화되는지 확인
def test_disagree_with_issue_type_and_no_cues_normalizes_to_ordinary() -> None:
    raw = json.dumps({
        "items": [{
            "candidateIndex": 25,
            "verdict": "DISAGREE",
            "sceneType": "PENALTY_NON_CALL",
            "cues": [],
            "confidence": 0.8,
            "summary": "평이하게 진행되는 장면",
        }]
    })
    parsed = parseCrossCheckItems(raw, "gemini-3.5-flash-lite", {25: (1000, 2000)})
    assert parsed[25]["verdict"] == "DISAGREE"
    assert parsed[25]["sceneType"] == "ORDINARY_PLAY"

# 영상 끝 후보의 시각 표본이 OpenCV 길이 추정 오차로 start_ms 미만으로 내려가지 않는지 확인
def test_extract_sheets_keeps_timestamps_within_candidate_bounds(tmp_path: Path) -> None:
    path = tmp_path / "short_tail.mp4"
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), 10.0, (160, 90))
    for _ in range(15):
        writer.write(np.full((90, 160, 3), 80, dtype=np.uint8))
    writer.release()

    tail = makeCandidate(99, 2500, 3200, ("BROADCAST_STOP_PATTERN",))
    sheets = extractSheets(path, (tail,))
    assert 99 in sheets
    _, ts_list = sheets[99]
    assert ts_list
    assert all(2500 <= ts <= 3200 for ts in ts_list)

# 1차 모델 실패 뒤 다음 배치가 성공한 폴백 모델을 고정 재사용하는지 확인
def test_crosscheck_pins_working_fallback_model(tmp_path: Path) -> None:
    path = tmp_path / "pin_model.mp4"
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), 10.0, (160, 90))
    for _ in range(20):
        writer.write(np.full((90, 160, 3), 60, dtype=np.uint8))
    writer.release()

    called_models: list[str] = []

    def fakeTransport(url: str, _body: dict, _key: str, _timeout: float):
        model = url.split("/models/")[1].split(":")[0]
        called_models.append(model)
        if model == "bad-model":
            return (404, {}, "not found")
        idx = 1 if len(called_models) == 2 else 2
        text = json.dumps({
            "items": [{
                "candidateIndex": idx,
                "verdict": "AGREE",
                "sceneType": "FOUL_CONTEST",
                "cues": ["REFEREE_WHISTLE_OR_STOP"],
                "confidence": 0.9,
                "summary": "경합 장면",
            }]
        })
        return (200, {}, json.dumps({"candidates": [{"content": {"parts": [{"text": text}]}}]}))

    c1 = makeCandidate(1, 0, 800, ("WHISTLE_CUE",))
    c2 = makeCandidate(2, 900, 1700, ("WHISTLE_CUE",))
    _, status = crosscheckCandidates(
        path,
        (c1, c2),
        batch_size=1,
        transport=fakeTransport,
        api_key="test-key",
        models=("bad-model", "good-model"),
    )
    assert status["model"] == "good-model"
    assert called_models == ["bad-model", "good-model", "good-model"]

# 다중 신호와 클립 보유 여부가 교차 대조 우선순위에 반영되는지 확인
def test_crosscheck_priority_multi_signal_and_evidence_tier() -> None:
    bare_clip_less = makeCandidate(1, 0, 4000, ("BROADCAST_VAR_OVERLAY",))
    multi_local = makeCandidate(2, 10000, 16000, ("WHISTLE_CUE", "PITCH_HOTSPOT_FALL"))
    single_whistle = makeCandidate(3, 20000, 26000, ("WHISTLE_CUE",))
    ordered = [
        item.index
        for item in sorted(
            (bare_clip_less, multi_local, single_whistle),
            key=lambda c: crosscheckPriority(c, has_evidence=c.index != 1),
        )
    ]
    assert ordered == [2, 3, 1]
