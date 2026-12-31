from __future__ import annotations
from concurrent.futures import Future, ThreadPoolExecutor
from functools import partial
import hashlib
import json
import os
from pathlib import Path
from typing import Any, Callable
from ..application.ports import PipelinePorts
from ..domain.models import Candidate, Shot, VideoMetadata
from .candidates import candidates
from .editorial import annotateShots, editorialEvents
from .evidence import evidence
from .inspection import ScanResult, visualScan
from .interactions import enrichment
from .perception import PerceptionAdapter
from .pitch import shotAngles
from .probe import videoMeta
from .shots import shots
from .signals import Signal, sampler
from .sounds import observations as source_audio_observations
from .tracking import observations, pointSummaries, tracking


# 운영 파이프라인에서 단일 시각 스캔과 병렬 음향 관측을 조율하는 세션 선언
class ScanSession:

    # 초기 상태와 작업 취소·진행 콜백 구성
    def __init__(
        self,
        *,
        progress: Callable[[str, int, str], None] | None = None,
        check_cancelled: Callable[[], None] | None = None,
        start_audio: bool = True,
    ) -> None:
        self.progress = progress
        self.check_cancelled = check_cancelled
        self.start_audio = start_audio
        self._scan_cache: dict[tuple[str, VideoMetadata, float], ScanResult] = {}
        self._latest_scan: ScanResult | None = None
        self._latest_shots: tuple[Shot, ...] = ()
        self._source_sha256: dict[Path, str] = {}
        self._audio_pool: ThreadPoolExecutor | None = None
        self._audio_future: Future[dict[str, Any]] | None = None
        self._audio_source: Path | None = None

    # 백그라운드 음향 스레드 풀을 안전하게 종료하고 참조 정리
    def close(self) -> None:
        pool = self._audio_pool
        self._audio_pool = None
        self._audio_future = None
        if pool is not None:
            pool.shutdown(wait=False, cancel_futures=True)

    # 문맥 관리자 진입 시 세션 자신 반환
    def __enter__(self) -> ScanSession:
        return self

    # 문맥 관리자 종료 시 예외 여부와 무관하게 배경 자원 정리
    def __exit__(self, _exc_type, _exc_value, _traceback) -> None:
        self.close()

    # 동일 원본 영상의 내용 해시를 작업당 1회만 계산해 공유
    def digest(self, source: Path) -> str:
        resolved = source.expanduser().resolve()
        cached = self._source_sha256.get(resolved)
        if cached is None:
            with resolved.open("rb") as stream:
                cached = hashlib.file_digest(stream, "sha256").hexdigest()
            self._source_sha256[resolved] = cached
        return cached

    # 메타데이터 조회 직후 백그라운드에서 음향 DSP 관측 선행 시작
    def videoMeta(self, source: Path | str) -> VideoMetadata:
        metadata = videoMeta(source)
        if self.start_audio and self._audio_future is None:
            self._audio_source = metadata.source
            self._audio_pool = ThreadPoolExecutor(max_workers=1)
            self._audio_future = self._audio_pool.submit(
                source_audio_observations,
                metadata.source,
                duration_ms=metadata.duration_ms,
                check_cancelled=self.check_cancelled,
                source_sha256=self.digest(metadata.source),
            )
        return metadata

    # 단일 비동기 540p 패스를 한 번만 실행해 2Hz 변화 신호와 15Hz 추적 결과를 함께 생성
    def scan(
        self, source: Path | str, metadata: VideoMetadata, sample_fps: float = 2.0
    ) -> ScanResult:
        # 같은 원본과 메타데이터와 표본 간격의 스캔 결과 재사용
        key = (str(source), metadata, float(sample_fps))
        cached = self._scan_cache.get(key)
        if cached is not None:
            return cached
        last_percent: int | None = None

        # 단일 시각 스캔 진행률을 10에서 27 구간으로 사상해 보고
        def status(done: int, total: int) -> None:
            nonlocal last_percent
            if self.progress is None:
                return
            percent = 10 + min(17, int(17 * done / max(1, total)))
            if percent != last_percent:
                last_percent = percent
                stage = "SEGMENTING" if percent < 15 else "EXTRACTING_FACTS"
                self.progress(stage, percent, "visual-scan")

        # 시각 스캔 실행과 실패 시 음향 작업 풀 정리
        try:
            result = visualScan(
                source,
                metadata,
                sample_fps=sample_fps,
                check_cancelled=self.check_cancelled,
                progress=status if self.progress is not None else None,
                source_sha256=self.digest(Path(source)),
            )
        except Exception:
            if self._audio_pool is not None:
                self._audio_pool.shutdown(wait=False)
                self._audio_pool = None
                self._audio_future = None
            raise
        # 결과를 캐시와 최근 스캔으로 보관
        self._scan_cache[key] = result
        self._latest_scan = result
        return result

    # 샷과 후보 탐색에 공유할 2Hz 변화 신호 반환
    def signals(
        self, source: Path | str, metadata: VideoMetadata, sample_fps: float = 2.0
    ) -> tuple[Signal, ...]:
        return self.scan(source, metadata, sample_fps).signals

    # 단일 시각 스캔의 잔디 비율과 중계 편집 관측으로 샷 각도·리플레이 분류
    def shots(self, source: Path | str, metadata: VideoMetadata) -> tuple[Shot, ...]:
        scanned = self.scan(source, metadata, 2.0)
        raw = shots(source, metadata, sampler=self.signals)
        tagged = shotAngles(raw, scanned.turf_samples)
        annotated = annotateShots(tagged, scanned.editorial, scanned.scoreboard)
        self._latest_shots = annotated
        return annotated

    # 선행 단일 스캔의 추적 요약과 코너·득점 단서를 후보 목록에 연결
    def tracking(
        self,
        source: Path | str,
        output: Path | str,
        metadata: VideoMetadata,
        candidate_list: tuple[Candidate, ...],
    ) -> tuple[Candidate, ...]:
        scanned = self.scan(source, metadata, 2.0)
        tracking_dir = Path(output).resolve() / "tracking"
        tracking_dir.mkdir(parents=True, exist_ok=True)
        summary_path = tracking_dir / "context-summary.json"
        if not summary_path.exists():
            summary_path.write_text(
                json.dumps(scanned.summary, ensure_ascii=False, indent=2, allow_nan=False),
                encoding="utf-8",
            )
        events, replay_spans = editorialEvents(
            self._latest_shots,
            scanned.editorial,
            scanned.scoreboard,
            scanned.summary.get("broadcast_cues", ()),
            metadata.duration_ms,
        )
        obs_summary = {
            **scanned.summary,
            "editorial_events": events,
            "replay_spans": replay_spans,
        }
        merged = observations(
            candidate_list, metadata, obs_summary, shots=self._latest_shots
        )
        return pointSummaries(
            scanned.track_points,
            merged,
            scanned.summary["coverage_status"] == "MATCHES_METADATA",
        )

    # 선행 백그라운드 음향 관측 결과 합류 및 스레드 풀 정리
    def audio(self, source: Path, metadata: VideoMetadata) -> dict[str, Any]:
        future = self._audio_future
        pool = self._audio_pool
        if future is not None and self._audio_source == source.expanduser().resolve():
            self._audio_future = None
            self._audio_pool = None
            try:
                return future.result()
            finally:
                if pool is not None:
                    pool.shutdown(wait=False, cancel_futures=True)
        return source_audio_observations(
            source,
            duration_ms=metadata.duration_ms,
            check_cancelled=self.check_cancelled,
            source_sha256=self.digest(source),
        )

    # 선행 단일 스캔에서 함께 얻은 점수판 관측 반환
    def scoreboard(self) -> dict[str, Any] | None:
        return None if self._latest_scan is None else self._latest_scan.scoreboard

    # 메모리 추적 표본 튜플과 완결 상태 및 원본 해시 반환
    def trace(
        self,
    ) -> tuple[tuple[tuple[int, bool, bool, int | None], ...], bool, str] | None:
        scanned = self._latest_scan
        if scanned is None:
            return None
        return (
            scanned.track_points,
            scanned.summary["coverage_status"] == "MATCHES_METADATA",
            str(scanned.summary["source_sha256"]),
        )


# 작업 취소를 공유하는 모델 없는 기본 영상 포트 조립
def media(
    *,
    progress: Callable[[str, int, str], None] | None = None,
    check_cancelled: Callable[[], None] | None = None,
) -> PipelinePorts:
    # 샷과 후보가 한 번 디코딩한 변화 신호를 공유할 작업 단위 재사용기 생성
    sample = sampler(check_cancelled)
    # 원본 전체를 디코딩하거나 외부 추출을 반복하는 단계에 작업 취소 연결
    return PipelinePorts(
        probe=videoMeta,
        shots=partial(shots, sampler=sample),
        candidates=partial(candidates, sampler=sample),
        evidence=partial(evidence, check_cancelled=check_cancelled, progress=progress),
        tracking=partial(tracking, check_cancelled=check_cancelled, progress=progress),
    )

# 승인 관측기·영상 포트의 운영 파이프라인 조립
def operating(*, progress=None, check_cancelled=None) -> PipelinePorts:
    # 다중 코어 환경에서 증거 인코딩 병렬 작업자 수 계산
    evidence_workers = min(3, max(1, (os.cpu_count() or 2) // 4))
    # 단일 비동기 시각 스캔과 선행 음향 관측을 공유할 작업 세션 생성
    session = ScanSession(
        progress=progress, check_cancelled=check_cancelled, start_audio=True
    )
    adapter = PerceptionAdapter(
        progress=progress,
        check_cancelled=check_cancelled,
        audio_enabled=True,
        audio_provider=session.audio,
        trace_provider=session.trace,
    )
    last_teams: dict[str, dict[str, str] | None] = {"value": None}
    last_artifact_sha: dict[str, str | None] = {"value": None}

    # 관측 결과의 팀 표지와 검증 산출물 해시를 보관해 비공개 측정 확장에 전달
    def perceive(source, root, metadata, candidate_list, shot_list):
        observed = adapter(source, root, metadata, candidate_list, shot_list)
        last_teams["value"] = observed.track_teams
        last_artifact_sha["value"] = observed.verified_artifact_sha256
        return observed

    perceive.pipeline_version = adapter.pipeline_version

    # 확장 측정 호출에 rich와 수집된 팀 표지 및 검증 산출물 해시를 일관되게 전달
    def enrich(root, artifact, source_sha256, shot_list, evidence_list):
        return enrichment(
            root,
            artifact,
            source_sha256,
            shot_list,
            evidence_list,
            check_cancelled=check_cancelled,
            rich=True,
            track_teams=last_teams["value"],
            artifact_sha256=last_artifact_sha["value"],
        )

    # 단일 스캔과 병렬 증거 및 승인 모델 관측을 연결한 운영 파이프라인 반환
    return PipelinePorts(
        probe=session.videoMeta,
        shots=session.shots,
        candidates=partial(candidates, sampler=session.signals),
        evidence=partial(
            evidence,
            check_cancelled=check_cancelled,
            progress=progress,
            clip_frames_only=True,
            workers=evidence_workers,
        ),
        tracking=session.tracking,
        perception=perceive,
        private_observations=enrich,
        scoreboard=session.scoreboard,
        close=session.close,
    )

# 1단계 빠른 시각 단서와 증거 클립만 생성하는 운영 파이프라인 조립
def fastCues(*, progress=None, check_cancelled=None) -> PipelinePorts:
    # 다중 코어 환경에서 증거 인코딩 병렬 작업자 수 계산
    evidence_workers = min(3, max(1, (os.cpu_count() or 2) // 4))
    # 음향·모델 관측 없이 단일 시각 스캔만 수행할 세션 생성
    session = ScanSession(
        progress=progress, check_cancelled=check_cancelled, start_audio=False
    )
    # 빠른 1단계 공개용 시각 단서·추적·증거 포트 반환
    return PipelinePorts(
        probe=session.videoMeta,
        shots=session.shots,
        candidates=partial(candidates, sampler=session.signals),
        evidence=partial(
            evidence,
            check_cancelled=check_cancelled,
            progress=progress,
            clip_frames_only=True,
            workers=evidence_workers,
        ),
        tracking=session.tracking,
        scoreboard=session.scoreboard,
    )
