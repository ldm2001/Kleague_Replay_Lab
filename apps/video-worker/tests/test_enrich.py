from __future__ import annotations
import base64
from dataclasses import replace
import gzip
import hashlib
import json
from pathlib import Path
from types import SimpleNamespace
from replay_video.domain.models import (
    AV_OBSERVER_PIPELINE_VERSION,
    FAST_CUES_PIPELINE_VERSION,
    Evidence,
    VideoMetadata,
)
from replay_video.infrastructure.enrich import enrichment
from replay_video.infrastructure.perception import PerceptionAdapter
from replay_video.infrastructure.ports import fastCues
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
