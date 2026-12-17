from __future__ import annotations
import argparse
from collections.abc import Mapping, Sequence
from dataclasses import asdict
import gzip
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from typing import Any
from . import DEFAULT_DATA_DIR, FEATURE_SCHEMA_VERSION
from .features import extractFeatures

# 저장소 루트와 워커·인식 패키지 경로 계산
REPO_ROOT = Path(__file__).resolve().parents[2]
WORKER_SRC = REPO_ROOT / "apps" / "video-worker" / "src"
PERCEPTION_SRC = REPO_ROOT / "packages" / "perception" / "src"
# 지원하는 영상 확장자 집합 정의
VIDEO_EXTS = frozenset({".mp4", ".mov", ".mkv", ".avi", ".webm"})

# 워커와 인식 패키지 임포트 경로 연결
def attachPaths() -> None:
    for item in (str(WORKER_SRC), str(PERCEPTION_SRC)):
        if item not in sys.path:
            sys.path.insert(0, item)

# 파일 전체의 SHA-256 해시 계산
def fileSha256(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()

# 문자열 시각이나 초 수치를 밀리초 정수로 변환
def parseTimestampMs(raw: str) -> int:
    text = raw.strip()
    if ":" in text:
        parts = text.split(":")
        if len(parts) == 2:
            return int(round((int(parts[0]) * 60 + float(parts[1])) * 1000))
        if len(parts) == 3:
            return int(round((int(parts[0]) * 3600 + int(parts[1]) * 60 + float(parts[2])) * 1000))
    return int(round(float(text) * 1000))

# 음향 보존 6초 구간 클립을 ffmpeg로 추출
def cutClip(source: Path, dest: Path, start_ms: int, end_ms: int) -> bool:
    dur_s = max(2.0, min(14.0, (end_ms - start_ms) / 1000.0))
    start_s = max(0.0, start_ms / 1000.0)
    cmd = [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-ss",
        f"{start_s:.3f}",
        "-i",
        str(source),
        "-t",
        f"{dur_s:.3f}",
        "-vf",
        "scale='min(1280,iw)':-2",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "22",
        "-c:a",
        "aac",
        "-b:a",
        "96k",
        "-movflags",
        "+faststart",
        str(dest),
    ]
    res = subprocess.run(cmd, check=False)
    return res.returncode == 0 and dest.is_file() and dest.stat().st_size > 0

# 압축 관측 파일에서 상호작용 행 목록 읽음
def readInteractions(gz_path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    if not gz_path.is_file():
        return rows
    with gzip.open(gz_path, "rt", encoding="utf-8") as stream:
        for line in stream:
            if '"INTERACTION_OBSERVATION"' not in line:
                continue
            item = json.loads(line)
            if item.get("kind") == "INTERACTION_OBSERVATION":
                rows.append(item)
    return rows

# 음향 단서 목록에서 휘슬 시각 밀리초 추출
def whistleTimes(audio: Mapping[str, Any] | None) -> list[int]:
    if not isinstance(audio, Mapping):
        return []
    cues = audio.get("cues")
    if not isinstance(cues, list):
        return []
    times: list[int] = []
    for cue in cues:
        if not isinstance(cue, Mapping):
            continue
        kind = str(cue.get("kind") or "WHISTLE").upper()
        if "WHISTLE" not in kind:
            continue
        s = cue.get("startMs")
        e = cue.get("endMs")
        if type(s) is int and type(e) is int and 0 <= s <= e:
            times.append((s + e) // 2)
    return sorted(times)

# 겹치는 후보 구간 중복 제거와 정렬
def selectCandidates(
    raw_candidates: Sequence[Mapping[str, Any]],
    rows: Sequence[Mapping[str, Any]],
    whistles: Sequence[int],
) -> list[dict[str, Any]]:
    kept: list[dict[str, Any]] = []
    ordered = sorted(raw_candidates, key=lambda c: (int(c["start_ms"]), int(c["end_ms"])))
    for cand in ordered:
        start_ms = int(cand["start_ms"])
        end_ms = int(cand["end_ms"])
        reasons = [str(r).upper() for r in (cand.get("reasons") or ())]
        c_rows = [
            r
            for r in rows
            if start_ms - 500 <= int(r.get("endMs", -1)) <= end_ms + 500
        ]
        near_w = any(start_ms - 1_000 <= w <= end_ms + 4_000 for w in whistles)
        is_manual = "MANUAL_SEED" in reasons
        is_hotspot = any("HOTSPOT" in r for r in reasons)
        # 관측 행·휘슬·열점·수동 시드 중 하나라도 있는 유의미 후보만 수집
        if not (c_rows or near_w or is_manual or is_hotspot):
            continue
        # 이미 채택된 후보와 70퍼센트 이상 겹치면 더 정보가 많은 쪽 유지
        merged = False
        for idx, prev in enumerate(kept):
            ov = min(end_ms, int(prev["end_ms"])) - max(start_ms, int(prev["start_ms"]))
            span = max(1, min(end_ms - start_ms, int(prev["end_ms"]) - int(prev["start_ms"])))
            if ov > 0 and (ov / span) >= 0.70 and not is_manual:
                if len(c_rows) > prev["_rowCount"]:
                    entry = dict(cand)
                    entry["_rowCount"] = len(c_rows)
                    kept[idx] = entry
                merged = True
                break
        if not merged:
            entry = dict(cand)
            entry["_rowCount"] = len(c_rows)
            kept.append(entry)
    return kept

# 저장된 원시 관측에서 경기별 44종 피처와 매니페스트 재계산
def buildMatchFeatures(match_dir: Path) -> dict[str, Any]:
    raw_dir = match_dir / "raw"
    meta_path = raw_dir / "source.json"
    if not meta_path.is_file():
        raise FileNotFoundError(f"missing raw/source.json in {match_dir}")
    source_meta = json.loads(meta_path.read_text(encoding="utf-8"))
    raw_cands = json.loads((raw_dir / "candidates.json").read_text(encoding="utf-8"))
    track_teams = json.loads((raw_dir / "track_teams.json").read_text(encoding="utf-8"))
    audio_data = json.loads((raw_dir / "audio.json").read_text(encoding="utf-8"))
    rows = readInteractions(raw_dir / "interaction-observations.jsonl.gz")
    whistles = whistleTimes(audio_data)

    goal_spans = [
        (int(c["start_ms"]), int(c["end_ms"]))
        for c in raw_cands
        if isinstance(c.get("broadcast_cue"), Mapping)
        and str(c["broadcast_cue"].get("kind") or "").upper() == "GOAL"
    ]
    selected = selectCandidates(raw_cands, rows, whistles)

    obs_dir = match_dir / "observations"
    obs_dir.mkdir(parents=True, exist_ok=True)
    clips_dir = match_dir / "clips"
    clips_dir.mkdir(parents=True, exist_ok=True)

    source_video = Path(source_meta["sourcePath"])
    items: list[dict[str, Any]] = []
    for idx, cand in enumerate(selected, start=1):
        start_ms = int(cand["start_ms"])
        end_ms = int(cand["end_ms"])
        cand_id = f"cand_{idx:03d}_{start_ms}_{end_ms}"
        c_rows = [
            r
            for r in rows
            if start_ms - 500 <= int(r.get("endMs", -1)) <= end_ms + 500
        ]
        has_goal = any(gs <= end_ms and ge >= start_ms for gs, ge in goal_spans)
        feats, feat_meta = extractFeatures(
            c_rows,
            start_ms=start_ms,
            end_ms=end_ms,
            track_teams=track_teams,
            whistle_times_ms=whistles,
            has_goal_cue=has_goal,
        )
        clip_path = clips_dir / f"{cand_id}.mp4"
        if not clip_path.is_file():
            # 기존 생성 증거 클립이 있으면 재사용하고 없으면 원본에서 6초 추출
            existing_clip = cand.get("_clipPath")
            if existing_clip and Path(existing_clip).is_file():
                shutil.copy2(existing_clip, clip_path)
            elif source_video.is_file():
                peak_ms = int(feat_meta.get("peakMs") or ((start_ms + end_ms) // 2))
                if end_ms - start_ms > 10_000:
                    clip_s = max(0, peak_ms - 3_000)
                    clip_e = peak_ms + 4_000
                else:
                    clip_s = max(0, min(start_ms, peak_ms - 2_500))
                    clip_e = max(end_ms, peak_ms + 3_500)
                cutClip(source_video, clip_path, clip_s, clip_e)

        obs_record = {
            "candidateId": cand_id,
            "sourceSha256": source_meta["sourceSha256"],
            "featureSchemaVersion": FEATURE_SCHEMA_VERSION,
            "startMs": start_ms,
            "endMs": end_ms,
            "anchorMs": int(cand.get("anchor_ms", (start_ms + end_ms) // 2)),
            "peakMs": int(feat_meta.get("peakMs") or ((start_ms + end_ms) // 2)),
            "category": str(cand.get("category") or "OTHER"),
            "reasons": [str(r) for r in (cand.get("reasons") or ())],
            "clipRelPath": f"clips/{cand_id}.mp4" if clip_path.is_file() else None,
            "rowCount": len(c_rows),
            "meta": feat_meta,
            "features": feats,
        }
        (obs_dir / f"{cand_id}.json").write_text(
            json.dumps(obs_record, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        items.append(
            {
                "candidateId": cand_id,
                "startMs": start_ms,
                "endMs": end_ms,
                "peakMs": obs_record["peakMs"],
                "category": obs_record["category"],
                "reasons": obs_record["reasons"],
                "clipRelPath": obs_record["clipRelPath"],
                "obsRelPath": f"observations/{cand_id}.json",
                "rowCount": len(c_rows),
                "summary": {
                    "minPitchM": feats.get("min_pitch_m"),
                    "contactTiltDeg": feats.get("contact_tilt_deg"),
                    "boxMarginM": feats.get("box_margin_m"),
                    "hasWhistle": feats.get("has_whistle"),
                    "hasOutlierTeam": feats.get("has_outlier_team"),
                    "closeFrames": feats.get("close_frames"),
                },
            }
        )

    manifest = {
        "sourceSha256": source_meta["sourceSha256"],
        "matchId": source_meta["sourceSha256"][:12],
        "sourceName": source_meta["sourceName"],
        "sourcePath": source_meta["sourcePath"],
        "durationMs": source_meta["durationMs"],
        "featureSchemaVersion": FEATURE_SCHEMA_VERSION,
        "candidateCount": len(items),
        "candidates": items,
    }
    tmp_path = match_dir / ".manifest.json.tmp"
    tmp_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp_path.replace(match_dir / "manifest.json")
    return manifest

# 단일 경기 영상에서 승인 워커 관측과 44종 피처·검수 클립 일괄 추출
def harvestMatch(
    video_path: Path,
    data_dir: Path,
    *,
    manual_ms: Sequence[int] = (),
    device: str = "mps",
    max_seconds: int = 120,
    force: bool = False,
) -> dict[str, Any]:
    resolved = video_path.expanduser().resolve()
    if not resolved.is_file():
        raise FileNotFoundError(resolved)
    source_sha = fileSha256(resolved)
    match_dir = data_dir / "matches" / source_sha[:12]
    manifest_path = match_dir / "manifest.json"
    if manifest_path.is_file() and not force and not manual_ms:
        existing = json.loads(manifest_path.read_text(encoding="utf-8"))
        print(f"[SKIP] {resolved.name} ({source_sha[:12]}): already harvested ({existing['candidateCount']} clips)")
        return existing

    attachPaths()
    from replay_video.domain.models import Candidate
    from replay_video.infrastructure.candidates import candidates as visual_candidates
    from replay_video.infrastructure.evidence import evidence as build_evidence
    from replay_video.infrastructure.interactions import enrichment as interaction_enrichment
    from replay_video.infrastructure.perception import PerceptionAdapter
    from replay_video.infrastructure.ports import ScanSession

    os.environ["WORKER_PERCEPTION_DEVICE"] = device
    os.environ["WORKER_PERCEPTION_MAX_SECONDS"] = str(max_seconds)
    os.environ["WORKER_PITCH_CALIB"] = "1"
    os.environ["WORKER_ROLE_COREML"] = "1" if (sys.platform == "darwin" and device == "mps") else "0"

    t0 = time.perf_counter()
    print(f"[HARVEST] {resolved.name} ({source_sha[:12]}) device={device} budget={max_seconds}s", flush=True)
    last_log = {"key": None}

    # 콘솔에 단계별 진행률을 중복 없이 실시간 출력
    def logProgress(stage: str, percent: int, detail: str) -> None:
        key = (stage, percent // 5)
        if key != last_log["key"]:
            last_log["key"] = key
            print(f"  [{stage}] {percent:3d}% {detail} ({time.perf_counter() - t0:.1f}s)", flush=True)

    raw_dir = match_dir / "raw"
    raw_dir.mkdir(parents=True, exist_ok=True)
    work_dir = Path(tempfile.mkdtemp(prefix=f"harvest-{source_sha[:8]}-"))
    try:
        session = ScanSession(progress=logProgress, start_audio=True)
        metadata = session.videoMeta(resolved)
        shot_list = session.shots(metadata.source, metadata)
        cand_list = visual_candidates(metadata.source, metadata, shot_list, sampler=session.signals)
        cand_list = session.tracking(metadata.source, work_dir, metadata, cand_list)

        # 사용자가 지정한 누락 반칙 시각을 수동 후보로 선주입
        if manual_ms:
            next_idx = max((c.index for c in cand_list), default=-1) + 1
            extra: list[Candidate] = []
            for ms in manual_ms:
                s_ms = max(0, ms - 2_500)
                e_ms = min(metadata.duration_ms, ms + 3_500)
                s_idxs = tuple(s.index for s in shot_list if s.end_ms >= s_ms and s.start_ms <= e_ms)
                extra.append(
                    Candidate(
                        index=next_idx,
                        category="FOUL_CANDIDATE",
                        start_ms=s_ms,
                        end_ms=e_ms,
                        anchor_ms=ms,
                        confidence=1.0,
                        camera_sufficiency="MEDIUM",
                        reasons=("MANUAL_SEED", "LOCAL_OBSERVER_EVIDENCE_REQUIRED"),
                        shot_indices=s_idxs,
                    )
                )
                next_idx += 1
            cand_list = (*cand_list, *extra)

        adapter = PerceptionAdapter(
            progress=logProgress,
            audio_enabled=True,
            audio_provider=session.audio,
            trace_provider=session.trace,
            preserve_existing_tracking=True,
        )
        observed = adapter(metadata.source, work_dir, metadata, cand_list, shot_list)
        cand_list = observed.candidates
        perception = observed.perception
        track_teams = dict(observed.track_teams or {})

        ev_list = build_evidence(
            metadata.source,
            work_dir,
            metadata,
            cand_list,
            clip_frames_only=True,
            workers=min(3, max(1, (os.cpu_count() or 2) // 4)),
        )
        enriched_art = interaction_enrichment(
            work_dir,
            perception["artifact"],
            perception["sourceSha256"],
            shot_list,
            ev_list,
            rich=True,
            track_teams=track_teams,
        )

        # 향후 피처 재계산용 원시 관측 산출물 보존
        gz_src = work_dir / enriched_art["path"]
        shutil.copy2(gz_src, raw_dir / "interaction-observations.jsonl.gz")

        clip_by_cand: dict[int, str] = {}
        for ev in ev_list:
            if ev.kind == "CLIP" and ev.candidate_index not in clip_by_cand:
                clip_by_cand[ev.candidate_index] = str(ev.path)

        serialized_cands = []
        for c in cand_list:
            d = asdict(c)
            d["reasons"] = list(c.reasons)
            d["shot_indices"] = list(c.shot_indices)
            d["_clipPath"] = clip_by_cand.get(c.index)
            serialized_cands.append(d)

        (raw_dir / "candidates.json").write_text(
            json.dumps(serialized_cands, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        (raw_dir / "track_teams.json").write_text(
            json.dumps(track_teams, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        (raw_dir / "audio.json").write_text(
            json.dumps(perception.get("audio") or {}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        (raw_dir / "source.json").write_text(
            json.dumps(
                {
                    "sourceSha256": source_sha,
                    "sourceName": resolved.name,
                    "sourcePath": str(resolved),
                    "durationMs": metadata.duration_ms,
                    "width": metadata.width,
                    "height": metadata.height,
                    "fps": metadata.fps,
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )
        manifest = buildMatchFeatures(match_dir)
        elapsed = time.perf_counter() - t0
        print(
            f"[DONE] {resolved.name} ({source_sha[:12]}): "
            f"{manifest['candidateCount']} clips in {elapsed:.1f}s -> {match_dir}"
        )
        return manifest
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)

# 입력 인자에서 대상 경기 영상 파일 목록 수집
def collectVideos(videos: Sequence[Path], videos_dir: Path | None) -> list[Path]:
    found: list[Path] = []
    for item in videos:
        found.append(item.expanduser().resolve())
    if videos_dir is not None:
        folder = videos_dir.expanduser().resolve()
        if not folder.is_dir():
            raise NotADirectoryError(folder)
        for child in sorted(folder.iterdir()):
            if child.is_file() and child.suffix.lower() in VIDEO_EXTS:
                found.append(child.resolve())
    seen: set[Path] = set()
    unique: list[Path] = []
    for item in found:
        if item not in seen:
            seen.add(item)
            unique.append(item)
    return unique

# 명령행 진입점 실행
def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Harvest Replay Lab verifier candidate clips and features")
    parser.add_argument("--video", type=Path, action="append", default=[], help="Target highlight video path")
    parser.add_argument("--videos-dir", type=Path, default=None, help="Directory of highlight videos")
    parser.add_argument("--data-dir", type=Path, default=DEFAULT_DATA_DIR, help="External dataset output directory")
    parser.add_argument("--add-ts", type=str, action="append", default=[], help="Extra seed timestamp (sec or MM:SS)")
    parser.add_argument("--device", type=str, default=("mps" if sys.platform == "darwin" else "cpu"))
    parser.add_argument("--max-seconds", type=int, default=120, help="Observation budget per match in seconds")
    parser.add_argument("--force", action="store_true", help="Re-harvest even if manifest already exists")
    parser.add_argument("--recompute-features", action="store_true", help="Recompute features from saved raw artifacts")
    args = parser.parse_args(argv)

    data_dir = args.data_dir.expanduser().resolve()
    if args.recompute_features:
        matches_root = data_dir / "matches"
        if not matches_root.is_dir():
            print(f"No matches found in {matches_root}")
            return 1
        for child in sorted(matches_root.iterdir()):
            if (child / "raw" / "source.json").is_file():
                manifest = buildMatchFeatures(child)
                print(f"[RECOMPUTED] {manifest['matchId']} ({manifest['sourceName']}): {manifest['candidateCount']} clips")
        return 0

    targets = collectVideos(args.video, args.videos_dir)
    if not targets:
        parser.error("provide at least one --video or --videos-dir")
    manual_ms = [parseTimestampMs(ts) for ts in args.add_ts]
    for target in targets:
        harvestMatch(
            target,
            data_dir,
            manual_ms=manual_ms,
            device=args.device,
            max_seconds=args.max_seconds,
            force=args.force,
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
