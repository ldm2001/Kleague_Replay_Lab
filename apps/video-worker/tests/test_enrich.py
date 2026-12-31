from __future__ import annotations
import base64
from dataclasses import replace
import gzip
import hashlib
import json
from pathlib import Path
from types import SimpleNamespace
import pytest
from replay_video.application.pipeline import pipeline
from replay_video.domain.models import (
    AV_OBSERVER_PIPELINE_VERSION,
    FAST_CUES_PIPELINE_VERSION,
    Candidate,
    Evidence,
    PerceptionOutput,
    Shot,
    VideoMetadata,
)
from replay_video.infrastructure.enrich import enrichment
from replay_video.infrastructure import interactions, perception as worker_perception
from replay_video.infrastructure.perception import (
    DEFAULT_ENRICH_MAX_RUNTIME_SECONDS,
    PerceptionAdapter,
    enrichRuntimeLimitSeconds,
)
from replay_video.infrastructure.ports import ScanSession, fastCues, operating
from replay_video.runner import artifacts
from replay_video import worker

# 1단계 빠른 시각 단서 포트가 모델 관측 없이 추적과 증거만 조립하는지 확인
def test_fast_cues_ports() -> None:
    ports = fastCues()
    assert ports.perception is None
    assert ports.private_observations is None
    assert ports.tracking is not None
    assert ports.evidence is not None

# 단계적 보강 플래그가 켜진 분석 작업만 빠른 큐 판본으로 실행되는지 확인
def test_progressive_flag(tmp_path: Path, monkeypatch) -> None:
    recorded: dict[str, object] = {}

    # 빠른 큐 포트 대역
    def cuePorts(**_kwargs):
        recorded["factory"] = "fastCues"
        return SimpleNamespace(perception=None)

    # 파이프라인 대역
    def stubPipeline(source, output, *, ports, pipeline_version, progress=None):
        recorded["pipeline_version"] = pipeline_version
        report = Path(output) / "report.json"
        return SimpleNamespace(report_path=report, candidates=(), evidence=())

    monkeypatch.setattr(worker, "fastCues", cuePorts)
    monkeypatch.setattr(worker, "pipeline", stubPipeline)
    result = worker.job(
        {
            "job_id": "job-phase1",
            "job_type": "ANALYZE_VIDEO",
            "source_path": str(tmp_path / "source.mp4"),
            "output_path": str(tmp_path / "out"),
            "progressive": True,
        }
    )
    assert result.status == "SUCCEEDED"
    assert recorded["factory"] == "fastCues"
    assert recorded["pipeline_version"] == FAST_CUES_PIPELINE_VERSION

# 2단계 보강이 1단계 증거와 추적을 재사용하고 재인코딩 없이 관측·음향 보고서를 생성하는지 확인
def test_enrichment_cache(tmp_path: Path) -> None:
    # 원본 영상과 출력 위치와 1단계 식별자 준비
    source = tmp_path / "source.mp4"
    source.write_bytes(b"video-bytes")
    source_sha = hashlib.sha256(b"video-bytes").hexdigest()
    output = tmp_path / "enrich-out"
    frame_sha = "a" * 64
    clip_sha = "b" * 64
    analysis_id = "11111111-1111-4111-8111-111111111111"
    phase1_job_id = "22222222-2222-4222-8222-222222222222"
    # 1단계가 저장한 추적 요약
    tracking_summary = {
        "schema_version": 1,
        "status": "TRACKED",
        "method": "ball-pitch-context-v1",
        "sample_count": 30,
        "ball_detected_count": 10,
        "pitch_visible_count": 30,
        "track_count": 1,
        "longest_track_samples": 10,
    }
    # 1단계 장면과 득점 그래픽 후보와 프레임·클립 근거를 담은 문맥
    context = {
        "phase1JobId": phase1_job_id,
        "shots": [
            {
                "index": 0,
                "startMs": 0,
                "endMs": 10_000,
                "playbackSpeed": "UNKNOWN",
                "isReplay": None,
                "cameraAngle": None,
            }
        ],
        "candidates": [
            {
                "index": 0,
                "category": "OTHER",
                "startMs": 1_000,
                "endMs": 7_000,
                "anchorMs": 4_000,
                "confidence": 0.9,
                "cameraSufficiency": "MEDIUM",
                "reasons": ["BROADCAST_GOAL_GRAPHIC"],
                "shotIndices": [0],
                "tracking": tracking_summary,
                "sceneEvent": None,
                "broadcastCue": {
                    "kind": "GOAL_GRAPHIC",
                    "method": "broadcast-goal-glyphs-v1",
                    "startMs": 4_000,
                    "endMs": 4_600,
                    "evidenceTimestampsMs": [4_000, 4_300, 4_600],
                },
            }
        ],
        "evidence": [
            {
                "candidateIndex": 0,
                "kind": "FRAME",
                "objectKey": f"evidence/{analysis_id}/{phase1_job_id}/1/{frame_sha}/candidate-0000-frame-01.jpg",
                "contentSha256": frame_sha,
                "startMs": 4_000,
                "endMs": 4_000,
                "width": None,
                "height": None,
            },
            {
                "candidateIndex": 0,
                "kind": "CLIP",
                "objectKey": f"evidence/{analysis_id}/{phase1_job_id}/1/{clip_sha}/candidate-0000.mp4",
                "contentSha256": clip_sha,
                "startMs": 1_000,
                "endMs": 7_000,
                "width": None,
                "height": None,
            },
        ],
    }

    # 로컬 관측기 모형
    def stubScan(_source: Path, dest: Path, **_kwargs):
        # 머리 행만 있는 압축 관측 파일 기록
        dest.mkdir(parents=True, exist_ok=True)
        raw_path = dest / "perception.jsonl.gz"
        with gzip.open(raw_path, "wt", encoding="utf-8") as stream:
            stream.write(json.dumps({"kind": "HEADER", "sourceSha256": source_sha}) + "\n")
        raw_bytes = raw_path.read_bytes()
        # 파일 해시와 크기를 담은 완료 상태 실행 요약 반환
        return {
            "schemaVersion": "perception-run-v2",
            "sourceSha256": source_sha,
            "processingStatus": "COMPLETE",
            "coverage": {
                "durationMs": 10_000,
                "expectedSamples": 10,
                "processedSamples": 10,
                "failedSamples": 0,
                "missingSampleIntervals": [],
            },
            "models": [],
            "artifact": {
                "path": str(raw_path),
                "contentType": "application/gzip",
                "contentSha256": hashlib.sha256(raw_bytes).hexdigest(),
                "sizeBytes": len(raw_bytes),
            },
            "summary": {"truncated": False, "reasons": []},
            "links": [],
            "observations": [],
            # 3초 부근의 근접 상호작용 한 건
            "interactions": [
                {
                    "id": "interaction-1",
                    "continuityId": 0,
                    "startMs": 3_000,
                    "endMs": 3_600,
                    "supportFrameCount": 4,
                    "reasons": ["PROXIMITY_ONLY"],
                }
            ],
            # 같은 구간의 휘슬 유사음 단서 한 건
            "audio": {
                "schemaVersion": "audio-observations-v1",
                "sourceSha256": source_sha,
                "durationMs": 10_000,
                "streamStatus": "PRESENT",
                "processingStatus": "COMPLETE",
                "cues": [
                    {
                        "id": "whistle-1",
                        "kind": "WHISTLE_LIKE_TONE",
                        "startMs": 3_100,
                        "endMs": 3_500,
                    }
                ],
                "associations": [],
                "truncated": False,
                "reasons": ["AUDIO_CUE_METHOD_NOT_VERIFIED"],
            },
        }

    # 음향 관측기 모형
    def stubAudio(_source: Path, *, duration_ms: int, check_cancelled=None):
        return {"observations": {"sourceSha256": source_sha, "durationMs": duration_ms}}

    evidence_calls: list[object] = []

    # 증거 생성기 호출 감지 대역
    def stubEvidence(*args, **kwargs):
        evidence_calls.append((args, kwargs))
        return ()

    # 모형 관측기를 연결한 인식 어댑터와 영상 메타데이터 구성
    adapter = PerceptionAdapter(
        observe=stubScan,
        audio_enabled=True,
        observe_audio=stubAudio,
        preserve_existing_tracking=True,
    )
    metadata = VideoMetadata(source, 10_000, 1920, 1080, 30.0, 300, "h264")
    # 1단계 문맥으로 2단계 보강 실행
    result = enrichment(
        source,
        output,
        context,
        probe_fn=lambda _src: metadata,
        perception_adapter=adapter,
        evidence_builder=stubEvidence,
        source_has_audio=True,
    )
    # 근거 재생성 없이 기존 추적 요약과 근거 두 건 재사용 확인
    assert result.pipeline_version == AV_OBSERVER_PIPELINE_VERSION
    assert evidence_calls == []
    assert result.candidates[0].tracking == tracking_summary
    report = json.loads(result.report_path.read_text(encoding="utf-8"))
    # 1단계가 저장한 점수판 관측을 2단계가 다시 싣지 않는지 확인
    assert "scoreboard" not in report
    assert len(report["evidence"]) == 2
    assert all(item["reused"] is True for item in report["evidence"])
    # 인식 사건과 음향 연결이 재사용 클립 근거를 가리키는지 확인
    assert report["perception"]["incidents"][0]["evidenceIndices"] == [1]
    assert report["perception"]["audio"]["associations"][0]["evidenceIndices"] == [1]

# 2단계 보강이 정밀 관측 표시가 없는 열점 후보의 클립 근거를 요청하는지 확인
def test_enrichment_hotspot_clip(tmp_path: Path) -> None:
    # 원본 영상과 1단계 장면·후보 한 건씩을 담은 문맥 준비
    source = tmp_path / "source.mp4"
    source.write_bytes(b"video-bytes")
    source_sha = hashlib.sha256(b"video-bytes").hexdigest()
    context = {
        "phase1JobId": "22222222-2222-4222-8222-222222222222",
        "shots": [{"index": 0, "startMs": 0, "endMs": 600_000}],
        "candidates": [
            {
                "index": 0,
                "category": "OTHER",
                "startMs": 409_412,
                "endMs": 415_412,
                "anchorMs": 412_000,
                "confidence": 0.39,
                "cameraSufficiency": "MEDIUM",
                "reasons": [],
                "shotIndices": [0],
            }
        ],
        "evidence": [],
    }

    # 열점 사유만 붙이고 관측 근거 필수 표시는 붙이지 않는 인식 대역
    def stubAdapter(_source, _root, _metadata, items, _shots):
        spots = tuple(
            replace(item, reasons=("PITCH_HOTSPOT", "PITCH_HOTSPOT_FALL")) for item in items
        )
        perception = {
            "schemaVersion": "perception-run-v2",
            "sourceSha256": source_sha,
            "processingStatus": "COMPLETE",
            "incidents": [],
            "artifact": {"path": "perception.jsonl.gz"},
            "audio": {"cues": [], "associations": [], "reasons": [], "truncated": False},
        }
        return SimpleNamespace(candidates=spots, perception=perception, track_teams=None)

    requested: list[int] = []

    # 증거 요청 후보 번호 기록 대역
    def stubEvidence(_source, _root, _metadata, items, **_kwargs):
        requested.extend(item.index for item in items)
        return ()

    metadata = VideoMetadata(source, 600_000, 1920, 1080, 30.0, 18_000, "h264")
    enrichment(
        source,
        tmp_path / "enrich-out",
        context,
        probe_fn=lambda _src: metadata,
        perception_adapter=stubAdapter,
        evidence_builder=stubEvidence,
        private_observations=lambda _root, artifact, *_args, **_kwargs: artifact,
        source_has_audio=True,
    )
    # 요약 절단과 무관하게 열점 후보가 증거 생성 대상에 포함되는지 확인
    assert requested == [0]

# 재사용 증거와 신규 로컬 증거 혼합 시 순번 유지와 재업로드 생략 확인
def test_artifacts_reused_order(tmp_path: Path) -> None:
    # 새 클립 파일과 재사용 클립의 해시 준비
    new_clip = tmp_path / "candidate-0001.mp4"
    new_clip.write_bytes(b"new-clip-bytes")
    new_sha = hashlib.sha256(b"new-clip-bytes").hexdigest()
    reused_sha = "c" * 64
    # 1단계와 2단계 작업 번호로 재사용 키와 새 업로드 기대 키 구성
    analysis_id = "11111111-1111-4111-8111-111111111111"
    phase1_job_id = "22222222-2222-4222-8222-222222222222"
    phase2_job_id = "33333333-3333-4333-8333-333333333333"
    reused_key = f"evidence/{analysis_id}/{phase1_job_id}/1/{reused_sha}/candidate-0000.mp4"
    expected_new_key = f"evidence/{analysis_id}/{phase2_job_id}/1/{new_sha}/candidate-0001.mp4"
    checksum = base64.b64encode(bytes.fromhex(new_sha)).decode("ascii")
    uploads: list[tuple[str, Path]] = []
    grant_requests: list[list[dict[str, object]]] = []

    # 업로드 호출 기록용 통신 대역
    class StubApi:

        # 권한 요청 기록과 신규 항목 권한 반환
        def evidence(self, _item, entries):
            grant_requests.append(entries)
            return {
                "kind": "GRANTED",
                "items": [
                    {
                        "name": "candidate-0001.mp4",
                        "objectKey": expected_new_key,
                        "uploadUrl": "http://storage.test/new",
                        "headers": {
                            "x-amz-checksum-sha256": checksum,
                            "if-none-match": "*",
                        },
                    }
                ],
            }

        # 신규 파일 업로드 기록
        def put(self, url, source, _content_type, _headers=None):
            uploads.append((url, source))

    # 재사용 근거 한 건과 새 근거 한 건을 2단계 작업으로 전달
    item = {
        "analysisId": analysis_id,
        "jobId": phase2_job_id,
        "jobRevision": 1,
    }
    output = artifacts(
        StubApi(),
        item,
        tmp_path,
        [
            {
                "candidate_index": 0,
                "kind": "CLIP",
                "reused": True,
                "object_key": reused_key,
                "content_sha256": reused_sha,
                "timestamp_ms": 1_000,
                "start_ms": 1_000,
                "end_ms": 5_000,
            },
            {
                "candidate_index": 1,
                "kind": "CLIP",
                "path": "candidate-0001.mp4",
                "timestamp_ms": 6_000,
                "start_ms": 6_000,
                "end_ms": 9_000,
            },
        ],
    )
    # 새 파일만 업로드 권한 요청과 업로드 대상인지 확인
    assert len(grant_requests) == 1
    assert [entry["name"] for entry in grant_requests[0]] == ["candidate-0001.mp4"]
    assert len(uploads) == 1
    # 재사용 근거의 기존 키 유지와 새 근거의 2단계 키 확인
    assert output[0]["objectKey"] == reused_key
    assert output[0]["contentSha256"] == reused_sha
    assert output[1]["objectKey"] == expected_new_key
    assert output[1]["contentSha256"] == new_sha

# 무음 원본의 2단계 보강 재사용 클립이 ABSENT로 기록되고 오탐 음향 한계를 만들지 않음 확인
def test_enrichment_silent_audio_status(tmp_path: Path) -> None:
    source = tmp_path / "silent.mp4"
    source.write_bytes(b"silent-video")
    source_sha = hashlib.sha256(b"silent-video").hexdigest()
    clip_sha = "d" * 64
    context = {
        "phase1JobId": "22222222-2222-4222-8222-222222222222",
        "shots": [{"index": 0, "startMs": 0, "endMs": 10_000}],
        "candidates": [
            {
                "index": 0,
                "category": "OTHER",
                "startMs": 1_000,
                "endMs": 6_000,
                "anchorMs": 3_000,
                "confidence": 0.8,
                "cameraSufficiency": "MEDIUM",
                "reasons": ["PITCH_HOTSPOT"],
                "shotIndices": [0],
            }
        ],
        "evidence": [
            {
                "candidateIndex": 0,
                "kind": "CLIP",
                "objectKey": f"evidence/a/b/1/{clip_sha}/candidate-0000.mp4",
                "contentSha256": clip_sha,
                "startMs": 1_000,
                "endMs": 6_000,
            }
        ],
    }

    # 빈 관측 대역
    def stubAdapter(_source, _root, _metadata, items, _shots):
        perception = {
            "schemaVersion": "perception-run-v2",
            "sourceSha256": source_sha,
            "processingStatus": "COMPLETE",
            "incidents": [],
            "artifact": {"path": "perception.jsonl.gz"},
            "audio": {"cues": [], "associations": [], "reasons": [], "truncated": False},
        }
        return SimpleNamespace(candidates=items, perception=perception, track_teams=None)

    metadata = VideoMetadata(source, 10_000, 1280, 720, 30.0, 300, "h264")
    result = enrichment(
        source,
        tmp_path / "out",
        context,
        probe_fn=lambda _src: metadata,
        perception_adapter=stubAdapter,
        evidence_builder=lambda *_args, **_kw: (),
        private_observations=lambda _root, artifact, *_args, **_kw: artifact,
        source_has_audio=False,
    )
    report = json.loads(result.report_path.read_text(encoding="utf-8"))
    assert report["evidence"][0]["audio_status"] == "ABSENT"
    assert "audio_evidence_incomplete" not in report["limitations"]

# 유음 원본의 1단계 실패 클립 오디오 상태가 2단계에서 PRESERVED로 덮어쓰이지 않음 확인
def test_enrichment_reused_audio_status(tmp_path: Path) -> None:
    source = tmp_path / "audio.mp4"
    source.write_bytes(b"audio-video")
    source_sha = hashlib.sha256(b"audio-video").hexdigest()
    clip_sha = "e" * 64
    context = {
        "phase1JobId": "22222222-2222-4222-8222-222222222222",
        "shots": [{"index": 0, "startMs": 0, "endMs": 10_000}],
        "candidates": [
            {
                "index": 0,
                "category": "OTHER",
                "startMs": 1_000,
                "endMs": 6_000,
                "anchorMs": 3_000,
                "confidence": 0.8,
                "cameraSufficiency": "MEDIUM",
                "reasons": ["PITCH_HOTSPOT"],
                "shotIndices": [0],
            }
        ],
        "evidence": [
            {
                "candidateIndex": 0,
                "kind": "CLIP",
                "objectKey": f"evidence/a/b/1/{clip_sha}/candidate-0000.mp4",
                "contentSha256": clip_sha,
                "startMs": 1_000,
                "endMs": 6_000,
                "audioStatus": "OMITTED_DECODE_FAILED",
                "audioReason": "AUDIO_OUTPUT_EMPTY",
            }
        ],
    }

    # 휘슬 단서 포함 관측 대역
    def stubAdapter(_source, _root, _metadata, items, _shots):
        perception = {
            "schemaVersion": "perception-run-v2",
            "sourceSha256": source_sha,
            "processingStatus": "COMPLETE",
            "incidents": [],
            "artifact": {"path": "perception.jsonl.gz"},
            "audio": {
                "cues": [{"id": "w1", "startMs": 2_000, "endMs": 2_400}],
                "associations": [],
                "reasons": [],
                "truncated": False,
            },
        }
        return SimpleNamespace(candidates=items, perception=perception, track_teams=None)

    metadata = VideoMetadata(source, 10_000, 1280, 720, 30.0, 300, "h264")
    result = enrichment(
        source,
        tmp_path / "out",
        context,
        probe_fn=lambda _src: metadata,
        perception_adapter=stubAdapter,
        evidence_builder=lambda *_args, **_kw: (),
        private_observations=lambda _root, artifact, *_args, **_kw: artifact,
        source_has_audio=True,
    )
    report = json.loads(result.report_path.read_text(encoding="utf-8"))
    assert report["evidence"][0]["audio_status"] == "OMITTED_DECODE_FAILED"
    assert report["evidence"][0]["audio_reason"] == "AUDIO_OUTPUT_EMPTY"
    assert report["perception"]["audio"]["associations"] == []
    assert "audio_evidence_incomplete" in report["limitations"]

# 2단계에서 확장된 후보의 신규 프레임·클립이 구형 1단계 재사용 근거를 교체하는지 확인
def test_enrichment_expanded_dedup(tmp_path: Path) -> None:
    source = tmp_path / "expand.mp4"
    source.write_bytes(b"expand-video")
    source_sha = hashlib.sha256(b"expand-video").hexdigest()
    old_frame_sha = "1" * 64
    old_clip_sha = "2" * 64
    keep_clip_sha = "3" * 64
    context = {
        "phase1JobId": "22222222-2222-4222-8222-222222222222",
        "shots": [{"index": 0, "startMs": 0, "endMs": 20_000}],
        "candidates": [
            {
                "index": 0,
                "category": "OTHER",
                "startMs": 2_000,
                "endMs": 5_000,
                "anchorMs": 3_000,
                "confidence": 0.8,
                "cameraSufficiency": "MEDIUM",
                "reasons": ["PITCH_HOTSPOT"],
                "shotIndices": [0],
            },
            {
                "index": 1,
                "category": "OTHER",
                "startMs": 10_000,
                "endMs": 14_000,
                "anchorMs": 12_000,
                "confidence": 0.7,
                "cameraSufficiency": "MEDIUM",
                "reasons": ["PITCH_HOTSPOT"],
                "shotIndices": [0],
            },
        ],
        "evidence": [
            {
                "candidateIndex": 0,
                "kind": "FRAME",
                "objectKey": f"evidence/a/b/1/{old_frame_sha}/candidate-0000-frame-01.jpg",
                "contentSha256": old_frame_sha,
                "startMs": 3_000,
                "endMs": 3_000,
            },
            {
                "candidateIndex": 0,
                "kind": "CLIP",
                "objectKey": f"evidence/a/b/1/{old_clip_sha}/candidate-0000.mp4",
                "contentSha256": old_clip_sha,
                "startMs": 2_000,
                "endMs": 5_000,
            },
            {
                "candidateIndex": 1,
                "kind": "CLIP",
                "objectKey": f"evidence/a/b/1/{keep_clip_sha}/candidate-0001.mp4",
                "contentSha256": keep_clip_sha,
                "startMs": 10_000,
                "endMs": 14_000,
            },
        ],
    }

    # 후보 0의 구간을 확장하는 인식 대역
    def stubAdapter(_source, _root, _metadata, items, _shots):
        expanded = (
            replace(items[0], start_ms=1_000, end_ms=7_000),
            items[1],
        )
        perception = {
            "schemaVersion": "perception-run-v2",
            "sourceSha256": source_sha,
            "processingStatus": "COMPLETE",
            "incidents": [],
            "artifact": {"path": "perception.jsonl.gz"},
            "audio": {"cues": [], "associations": [], "reasons": [], "truncated": False},
        }
        return SimpleNamespace(candidates=expanded, perception=perception, track_teams=None)

    # 확장 후보의 신규 프레임과 클립 생성 대역
    def stubEvidence(_source, root, _metadata, items, **_kw):
        built: list[Evidence] = []
        for item in items:
            frame_path = Path(root) / "frames" / f"candidate-{item.index:04d}-frame-01.jpg"
            clip_path = Path(root) / "clips" / f"candidate-{item.index:04d}.mp4"
            frame_path.parent.mkdir(parents=True, exist_ok=True)
            clip_path.parent.mkdir(parents=True, exist_ok=True)
            frame_path.write_bytes(b"fresh-frame")
            clip_path.write_bytes(b"fresh-clip")
            built.append(
                Evidence(item.index, "FRAME", frame_path, item.anchor_ms, item.anchor_ms, item.anchor_ms)
            )
            built.append(
                Evidence(
                    item.index,
                    "CLIP",
                    clip_path,
                    item.anchor_ms,
                    item.start_ms,
                    item.end_ms,
                    audio_status="PRESERVED",
                )
            )
        return tuple(built)

    metadata = VideoMetadata(source, 20_000, 1280, 720, 30.0, 600, "h264")
    result = enrichment(
        source,
        tmp_path / "out",
        context,
        probe_fn=lambda _src: metadata,
        perception_adapter=stubAdapter,
        evidence_builder=stubEvidence,
        private_observations=lambda _root, artifact, *_args, **_kw: artifact,
        source_has_audio=True,
    )
    report = json.loads(result.report_path.read_text(encoding="utf-8"))
    keys = [(item["candidate_index"], item["kind"]) for item in report["evidence"]]
    assert len(keys) == len(set(keys))
    cand0_clip = next(
        item for item in report["evidence"] if item["candidate_index"] == 0 and item["kind"] == "CLIP"
    )
    assert (cand0_clip["start_ms"], cand0_clip["end_ms"]) == (1_000, 7_000)
    assert cand0_clip.get("reused") is not True
    cand1_clip = next(
        item for item in report["evidence"] if item["candidate_index"] == 1 and item["kind"] == "CLIP"
    )
    assert cand1_clip["reused"] is True

# 단일 패스 operating 포트가 비공개 측정 확장에 rich와 track_teams를 전달하는지 확인
def test_operating_rich_teams(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    captured: dict[str, object] = {}
    teams = {"t1": "A", "t2": "B"}

    # 비공개 확장 호출 인자 기록 대역
    def spyEnrichment(*args, **kwargs):
        captured["args"] = args
        captured["kwargs"] = kwargs
        return args[1]

    # 추적 팀 표지를 반환하는 모델 어댑터 대역
    class StubPerception:

        pipeline_version = AV_OBSERVER_PIPELINE_VERSION

        # 전달된 인자를 무시하고 팀 표지가 담긴 관측 출력 반환
        def __init__(self, **_kwargs) -> None:
            pass

        # 추적 팀 표지를 포함한 모형 관측 결과 반환
        def __call__(self, _source, _root, _meta, cands, _shots):
            return PerceptionOutput(
                cands,
                {
                    "schemaVersion": "perception-run-v2",
                    "sourceSha256": "a" * 64,
                    "processingStatus": "COMPLETE",
                    "artifact": {"path": "perception.jsonl.gz"},
                    "incidents": [],
                    "audio": {"cues": [], "associations": [], "reasons": [], "truncated": False},
                },
                track_teams=teams,
            )

    monkeypatch.setattr("replay_video.infrastructure.ports.enrichment", spyEnrichment)
    monkeypatch.setattr("replay_video.infrastructure.ports.PerceptionAdapter", StubPerception)
    ports = operating()
    meta = VideoMetadata(tmp_path / "src.mp4", 5_000, 640, 360, 30.0, 150, "h264")
    observed = ports.perception(meta.source, tmp_path, meta, (), (Shot(0, 0, 5_000),))
    assert observed.track_teams == teams
    ports.private_observations(
        tmp_path, observed.perception["artifact"], "a" * 64, (Shot(0, 0, 5_000),), ()
    )
    assert captured["kwargs"]["rich"] is True
    assert captured["kwargs"]["track_teams"] == teams

# ScanSession이 문맥 종료나 파이프라인 중도 예외 시 백그라운드 음향 스레드 풀을 정리하는지 확인
def test_scan_session_cleanup(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    source = tmp_path / "clip.mp4"
    source.write_bytes(b"video")
    meta = VideoMetadata(source, 5_000, 640, 360, 30.0, 150, "h264")
    shutdown_calls: list[dict[str, object]] = []

    # 종료 호출 인자만 기록하는 실행 풀 대역
    class SpyPool:

        # 작업자 수 보관
        def __init__(self, max_workers: int = 1) -> None:
            self.max_workers = max_workers

        # 가짜 비동기 결과 반환
        def submit(self, *_args, **_kwargs):
            return SimpleNamespace(result=lambda: {})

        # 풀 종료 호출 인자 기록
        def shutdown(self, **kwargs) -> None:
            shutdown_calls.append(kwargs)

    monkeypatch.setattr("replay_video.infrastructure.ports.videoMeta", lambda _src: meta)
    monkeypatch.setattr("replay_video.infrastructure.ports.ThreadPoolExecutor", SpyPool)
    # 문맥 매니저 중도 예외 시 자동 정리 확인
    with pytest.raises(RuntimeError, match="mid-step-boom"):
        with ScanSession(start_audio=True) as session:
            session.videoMeta(source)
            assert session._audio_pool is not None
            raise RuntimeError("mid-step-boom")
    assert session._audio_pool is None
    assert shutdown_calls == [{"wait": False, "cancel_futures": True}]
    # 파이프라인 중도 후보 단계 예외 시 포트 종료 훅 호출 확인
    shutdown_calls.clear()
    ports = operating()
    broken_ports = replace(
        ports,
        shots=lambda _src, _meta: (Shot(0, 0, 5_000),),
        candidates=lambda *_args: (_ for _ in ()).throw(RuntimeError("candidate-boom")),
    )
    with pytest.raises(RuntimeError, match="candidate-boom"):
        pipeline(source, tmp_path / "out", ports=broken_ports)
    assert shutdown_calls == [{"wait": False, "cancel_futures": True}]

# 2단계 보강 전체 벽시계 예산을 소진 시간만큼 차감해 localScan에 전달하는지 확인
def test_enrichment_runtime_budget(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    source = tmp_path / "budget.mp4"
    source.write_bytes(b"budget-video")
    source_sha = hashlib.sha256(b"budget-video").hexdigest()
    now = [100.0]
    monkeypatch.setattr("replay_video.infrastructure.enrich.time.monotonic", lambda: now[0])
    monkeypatch.setattr("replay_video.infrastructure.perception.time.monotonic", lambda: now[0])
    recorded: dict[str, object] = {}

    # 30초를 소비하는 음향 관측 대역
    def slowAudio(_src, *, duration_ms: int, check_cancelled=None):
        if check_cancelled is not None:
            check_cancelled()
        now[0] += 30.0
        return {
            "observations": {
                "sourceSha256": source_sha,
                "durationMs": duration_ms,
                "cues": [],
            }
        }

    # 20초를 소비하는 열점 탐색 대역
    def slowHotspots(*_args, check_cancelled=None, **_kwargs):
        if check_cancelled is not None:
            check_cancelled()
        now[0] += 20.0
        return ()

    # 전달된 남은 실행 예산을 기록하는 로컬 스캔 대역
    def spyObserve(_src, dest, **kwargs):
        recorded["max_runtime_seconds"] = kwargs.get("max_runtime_seconds")
        dest.mkdir(parents=True, exist_ok=True)
        raw_path = dest / "perception.jsonl.gz"
        with gzip.open(raw_path, "wt", encoding="utf-8") as stream:
            stream.write(json.dumps({"kind": "HEADER", "sourceSha256": source_sha}) + "\n")
        raw_bytes = raw_path.read_bytes()
        return {
            "schemaVersion": "perception-run-v2",
            "sourceSha256": source_sha,
            "processingStatus": "COMPLETE",
            "coverage": {},
            "models": [],
            "artifact": {
                "path": str(raw_path),
                "contentType": "application/gzip",
                "contentSha256": hashlib.sha256(raw_bytes).hexdigest(),
                "sizeBytes": len(raw_bytes),
            },
            "summary": {"truncated": False, "reasons": []},
            "links": [],
            "observations": [],
            "interactions": [],
            "audio": {
                "sourceSha256": source_sha,
                "cues": [],
                "associations": [],
                "reasons": [],
                "truncated": False,
            },
        }

    metadata = VideoMetadata(source, 10_000, 1280, 720, 30.0, 300, "h264")
    context = {
        "phase1JobId": "22222222-2222-4222-8222-222222222222",
        "shots": [{"index": 0, "startMs": 0, "endMs": 10_000}],
        "candidates": [],
        "evidence": [],
    }
    adapter = PerceptionAdapter(
        observe=spyObserve,
        audio_enabled=True,
        observe_audio=slowAudio,
        hotspot_scan=slowHotspots,
        preserve_existing_tracking=True,
        max_runtime_seconds=100.0,
        runtime_started=now[0],
    )
    enrichment(
        source,
        tmp_path / "out-ok",
        context,
        probe_fn=lambda _src: metadata,
        perception_adapter=adapter,
        evidence_builder=lambda *_args, **_kw: (),
        source_has_audio=True,
        max_runtime_seconds=100.0,
    )
    assert recorded["max_runtime_seconds"] == pytest.approx(50.0)
    # 예산 40초보다 음향+열점 소요 50초가 크면 로컬 스캔 전 중단 확인
    now[0] = 500.0
    expired_adapter = PerceptionAdapter(
        observe=spyObserve,
        audio_enabled=True,
        observe_audio=slowAudio,
        hotspot_scan=slowHotspots,
        preserve_existing_tracking=True,
        max_runtime_seconds=40.0,
        runtime_started=now[0],
    )
    with pytest.raises(ValueError, match="OBSERVATION_RUNTIME_LIMIT"):
        enrichment(
            source,
            tmp_path / "out-timeout",
            context,
            probe_fn=lambda _src: metadata,
            perception_adapter=expired_adapter,
            evidence_builder=lambda *_args, **_kw: (),
            source_has_audio=True,
            max_runtime_seconds=40.0,
        )

# 2단계 보강 실행 시간 상한 환경 변수 파싱과 검증 확인
def test_enrich_runtime_limit_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("WORKER_ENRICH_MAX_RUNTIME_SECONDS", raising=False)
    assert enrichRuntimeLimitSeconds() == DEFAULT_ENRICH_MAX_RUNTIME_SECONDS
    monkeypatch.setenv("WORKER_ENRICH_MAX_RUNTIME_SECONDS", "180.5")
    assert enrichRuntimeLimitSeconds() == pytest.approx(180.5)
    monkeypatch.setenv("WORKER_ENRICH_MAX_RUNTIME_SECONDS", "0")
    assert enrichRuntimeLimitSeconds() is None
    for bad in ("-1", "abc", "nan", "inf"):
        monkeypatch.setenv("WORKER_ENRICH_MAX_RUNTIME_SECONDS", bad)
        with pytest.raises(ValueError, match="WORKER_ENRICH_MAX_RUNTIME_SECONDS_INVALID"):
            enrichRuntimeLimitSeconds()

# 실제 localScan이 max_runtime_seconds를 operational.observations까지 전달하는지 확인
def test_local_scan_forwards_runtime_budget(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    perception_mod = pytest.importorskip("replay_perception.operational")
    source = tmp_path / "real-sig.mp4"
    source.write_bytes(b"real-sig")
    source_sha = hashlib.sha256(b"real-sig").hexdigest()
    captured: dict[str, object] = {}

    # 모델 의존성 없이 모델 캐시만 채움
    class FakeModel:
        def __init__(self, *_args, **_kwargs):
            pass

    monkeypatch.setattr("replay_perception.detector.RtdetrDetector", FakeModel)
    monkeypatch.setattr("replay_perception.roles.YoloRoleDetector", FakeModel)
    monkeypatch.setattr("replay_perception.pose.VitPoseEstimator", FakeModel)
    monkeypatch.setattr("replay_video.infrastructure.perception.cameraEnabled", lambda: False)
    monkeypatch.setattr("replay_video.infrastructure.perception.pitchCalibEnabled", lambda: False)

    # operational.observations 호출 인자 기록
    def spyObservations(_src, dest, _models, **kwargs):
        captured.update(kwargs)
        dest.mkdir(parents=True, exist_ok=True)
        raw_path = dest / "perception.jsonl.gz"
        with gzip.open(raw_path, "wt", encoding="utf-8") as stream:
            stream.write(json.dumps({"kind": "HEADER", "sourceSha256": source_sha}) + "\n")
        raw_bytes = raw_path.read_bytes()
        return {
            "schemaVersion": "perception-run-v2",
            "sourceSha256": source_sha,
            "processingStatus": "COMPLETE",
            "coverage": {},
            "models": [],
            "artifact": {
                "path": str(raw_path),
                "contentType": "application/gzip",
                "contentSha256": hashlib.sha256(raw_bytes).hexdigest(),
                "sizeBytes": len(raw_bytes),
            },
            "summary": {"truncated": False, "reasons": []},
            "links": [],
            "observations": [],
            "interactions": [],
            "audio": {
                "sourceSha256": source_sha,
                "cues": [],
                "associations": [],
                "reasons": [],
                "truncated": False,
            },
        }

    monkeypatch.setattr(perception_mod, "observations", spyObservations)
    worker_perception.cacheReset()
    raw = worker_perception.localScan(
        source,
        tmp_path / "scan-out",
        duration_ms=10_000,
        max_runtime_seconds=75.0,
    )
    assert captured["max_runtime_seconds"] == pytest.approx(75.0)
    assert raw["artifact"]["contentSha256"]
    worker_perception.cacheReset()

# worker.job ENRICH_PERCEPTION 분기가 기본 실행 예산을 보강 함수로 전달하는지 확인
def test_worker_enrich_passes_default_runtime_budget(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    recorded: dict[str, object] = {}

    # 보강 실행기 대역
    def stubEnricher(_source, output, _context, **kwargs):
        recorded["max_runtime_seconds"] = kwargs.get("max_runtime_seconds")
        return SimpleNamespace(
            report_path=Path(output) / "report.json",
            candidates=(),
            evidence=(),
        )

    monkeypatch.setenv("WORKER_ENRICH_MAX_RUNTIME_SECONDS", "240")
    monkeypatch.setattr("replay_video.infrastructure.enrich.enrichment", stubEnricher)
    result = worker.job(
        {
            "job_id": "job-enrich",
            "job_type": "ENRICH_PERCEPTION",
            "source_path": str(tmp_path / "in.mp4"),
            "output_path": str(tmp_path / "out"),
            "enrichment_context": {"shots": [], "candidates": [], "evidence": []},
        }
    )
    assert result.status == "SUCCEEDED"
    assert recorded["max_runtime_seconds"] == pytest.approx(240.0)

# ScanSession이 선계산 원본 해시를 음향 관측 호출에 전달하는지 확인
def test_scan_session_passes_source_sha256(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    source = tmp_path / "session.mp4"
    source.write_bytes(b"session-video")
    expected = hashlib.sha256(b"session-video").hexdigest()
    meta = VideoMetadata(source, 5_000, 1280, 720, 30.0, 150, "h264")
    seen: list[str | None] = []

    # 음향 관측 호출의 해시 인자 기록
    def spyAudio(_src, *, duration_ms: int, check_cancelled=None, source_sha256=None):
        seen.append(source_sha256)
        return {"observations": {"sourceSha256": source_sha256 or expected, "durationMs": duration_ms, "cues": []}}

    monkeypatch.setattr("replay_video.infrastructure.ports.videoMeta", lambda _src: meta)
    monkeypatch.setattr("replay_video.infrastructure.ports.source_audio_observations", spyAudio)
    with ScanSession(start_audio=True) as session:
        session.videoMeta(source)
        session.audio(source, meta)
        # 캐시 미적중 폴백 경로도 선계산 해시를 넘기는지 확인
        session.audio(source, meta)
    assert seen == [expected, expected]

# 미검증 관측 산출물 해시가 없으면 변조 파일을 거부하고 검증 해시는 전달 확인
def test_verified_artifact_sha256_trust_boundary(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    source = tmp_path / "trust.mp4"
    source.write_bytes(b"trust")
    source_sha = hashlib.sha256(b"trust").hexdigest()
    raw_dir = tmp_path / "out" / "perception"
    raw_dir.mkdir(parents=True)
    raw_path = raw_dir / "perception.jsonl.gz"
    with gzip.open(raw_path, "wt", encoding="utf-8") as stream:
        stream.write(json.dumps({"kind": "HEADER", "sourceSha256": source_sha}) + "\n")
    tampered_bytes = raw_path.read_bytes()
    wrong_sha = "0" * 64
    with pytest.raises(ValueError, match="OBSERVATION_ARTIFACT_UNVERIFIED"):
        interactions.enrichment(
            tmp_path / "out",
            {
                "path": "perception/perception.jsonl.gz",
                "contentType": "application/gzip",
                "sizeBytes": len(tampered_bytes),
                "contentSha256": wrong_sha,
            },
            source_sha,
            (),
            (),
            artifact_sha256=None,
        )
    # 모의 observe로 실행한 PerceptionAdapter는 verified_artifact_sha256을 비워 둠
    def mockObserve(_src, dest, **_kwargs):
        dest.mkdir(parents=True, exist_ok=True)
        path = dest / "perception.jsonl.gz"
        with gzip.open(path, "wt", encoding="utf-8") as stream:
            stream.write(json.dumps({"kind": "HEADER", "sourceSha256": source_sha}) + "\n")
        data = path.read_bytes()
        return {
            "schemaVersion": "perception-run-v1",
            "sourceSha256": source_sha,
            "processingStatus": "COMPLETE",
            "coverage": {},
            "models": [],
            "artifact": {
                "path": str(path),
                "contentType": "application/gzip",
                "contentSha256": hashlib.sha256(data).hexdigest(),
                "sizeBytes": len(data),
            },
            "summary": {"truncated": False, "reasons": []},
            "links": [],
            "observations": [],
            "interactions": [],
        }

    adapter = PerceptionAdapter(observe=mockObserve, scope="full")
    out = adapter(
        source,
        tmp_path / "mock-run",
        VideoMetadata(source, 5_000, 1280, 720, 30.0, 150, "h264"),
        (),
        (),
    )
    assert out.verified_artifact_sha256 is None

# 재사용 증거 포함 128개 상한 내에서 편집 역추적·휘슬 후보를 우선 유지하는지 확인
def test_enrichment_caps_evidence_with_priority(tmp_path: Path) -> None:
    source = tmp_path / "cap.mp4"
    source.write_bytes(b"cap-video")
    source_sha = hashlib.sha256(b"cap-video").hexdigest()
    meta = VideoMetadata(source, 300_000, 1280, 720, 30.0, 9_000, "h264")
    # 재사용 증거 122개(후보 61개×FRAME·CLIP)로 잔여 여유 6개(후보 3개) 구성
    reused = []
    for idx in range(61):
        reused.append(
            {
                "candidateIndex": idx,
                "kind": "FRAME",
                "objectKey": f"evidence/a/b/1/{source_sha}/c{idx}.jpg",
                "contentSha256": source_sha,
                "startMs": idx * 1_000,
                "endMs": idx * 1_000,
            }
        )
        reused.append(
            {
                "candidateIndex": idx,
                "kind": "CLIP",
                "objectKey": f"evidence/a/b/1/{source_sha}/c{idx}.mp4",
                "contentSha256": source_sha,
                "startMs": idx * 1_000,
                "endMs": idx * 1_000 + 500,
                "audioStatus": "PRESERVED",
            }
        )
    # 신규 후보 5개 중 우선순위가 높은 3개만 선택되는지 검증
    new_candidates = (
        Candidate(100, "OTHER", 100_000, 102_000, 101_000, 0.99, "HIGH", ("PITCH_HOTSPOT",), (0,)),
        Candidate(
            101,
            "OTHER",
            105_000,
            107_000,
            106_000,
            0.50,
            "HIGH",
            ("BROADCAST_VAR_OVERLAY", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"),
            (0,),
        ),
        Candidate(
            102,
            "OTHER",
            110_000,
            112_000,
            111_000,
            0.50,
            "HIGH",
            ("PENALTY_PRECEDING_PLAY", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"),
            (0,),
        ),
        Candidate(
            103,
            "OTHER",
            115_000,
            117_000,
            116_000,
            0.85,
            "MEDIUM",
            ("WHISTLE_CUE", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"),
            (0,),
        ),
        Candidate(
            104,
            "OTHER",
            120_000,
            122_000,
            121_000,
            0.70,
            "HIGH",
            ("PITCH_HOTSPOT_FALL", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"),
            (0,),
        ),
    )
    built_indices: list[int] = []

    # 관측 어댑터 대역
    def stubAdapter(_src, _root, _meta, _cands, _shots):
        return PerceptionOutput(
            new_candidates,
            {
                "schemaVersion": "perception-run-v2",
                "sourceSha256": source_sha,
                "processingStatus": "COMPLETE",
                "incidents": [],
                "artifact": {
                    "path": "perception/p.jsonl.gz",
                    "contentType": "application/gzip",
                    "contentSha256": source_sha,
                    "sizeBytes": 10,
                },
                "audio": {
                    "sourceSha256": source_sha,
                    "cues": [],
                    "associations": [],
                    "reasons": [],
                    "truncated": False,
                },
            },
        )

    # 증거 생성기 대역
    def stubBuilder(_src, root, _meta, targets, **_kwargs):
        items: list[Evidence] = []
        for item in targets:
            built_indices.append(item.index)
            items.append(
                Evidence(item.index, "FRAME", root / f"{item.index}.jpg", item.anchor_ms, item.anchor_ms, item.anchor_ms)
            )
            items.append(
                Evidence(item.index, "CLIP", root / f"{item.index}.mp4", item.anchor_ms, item.start_ms, item.end_ms, audio_status="PRESERVED")
            )
        return tuple(items)

    result = enrichment(
        source,
        tmp_path / "out-cap",
        {"shots": [], "candidates": [], "evidence": reused},
        probe_fn=lambda _src: meta,
        perception_adapter=stubAdapter,
        evidence_builder=stubBuilder,
        private_observations=lambda _root, artifact, *_args, **_kwargs: artifact,
        source_has_audio=True,
    )
    assert built_indices == [101, 102, 103]
    assert len(result.evidence) == 128
