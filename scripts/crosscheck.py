#!/usr/bin/env python3
from __future__ import annotations
import argparse
import json
from pathlib import Path
import sys
import time
from typing import Any

# Worker 공용 모듈 경로 등록
REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "apps" / "video-worker" / "src"))

from replay_video.domain.models import Candidate, Shot
from replay_video.infrastructure.crosscheck import (
    clockText,
    crosscheckCandidates,
    mergeSweepCandidates,
    sweepShots,
    sweepVideo,
)
from replay_video.infrastructure.probe import videoMeta

# JSON 샷 항목을 도메인 Shot으로 복원
def loadShots(raw_items: list[dict[str, Any]]) -> list[Shot]:
    loaded: list[Shot] = []
    for entry in raw_items:
        loaded.append(
            Shot(
                index=int(entry.get("index", len(loaded))),
                start_ms=int(entry.get("startMs", entry.get("start_ms", 0))),
                end_ms=int(entry.get("endMs", entry.get("end_ms", 0))),
                playback_speed=str(entry.get("playbackSpeed") or entry.get("playback_speed") or "UNKNOWN"),
                is_replay=entry.get("isReplay") if "isReplay" in entry else entry.get("is_replay"),
                camera_angle=entry.get("cameraAngle") if "cameraAngle" in entry else entry.get("camera_angle"),
            )
        )
    return loaded

# JSON 후보 항목을 도메인 Candidate로 복원
def loadCandidates(raw_items: list[dict[str, Any]]) -> list[Candidate]:
    loaded: list[Candidate] = []
    for entry in raw_items:
        reasons = entry.get("reasons") or ()
        shot_indices = entry.get("shotIndices") or entry.get("shot_indices") or ()
        loaded.append(
            Candidate(
                index=int(entry.get("index", len(loaded))),
                category=str(entry.get("category") or "OTHER"),
                start_ms=int(entry.get("startMs", entry.get("start_ms", 0))),
                end_ms=int(entry.get("endMs", entry.get("end_ms", 0))),
                anchor_ms=int(entry.get("anchorMs", entry.get("anchor_ms", 0))),
                confidence=float(entry.get("confidence", 0.0) or 0.0),
                camera_sufficiency=str(entry.get("cameraSufficiency") or entry.get("camera_sufficiency") or "LOW"),
                reasons=tuple(str(item) for item in reasons),
                shot_indices=tuple(int(item) for item in shot_indices),
                tracking=entry.get("tracking") if isinstance(entry.get("tracking"), dict) else None,
                scene_event=(entry.get("sceneEvent") or entry.get("scene_event")) if isinstance(entry.get("sceneEvent") or entry.get("scene_event"), dict) else None,
                broadcast_cue=(entry.get("broadcastCue") or entry.get("broadcast_cue")) if isinstance(entry.get("broadcastCue") or entry.get("broadcast_cue"), dict) else None,
            )
        )
    return loaded

# 대조 결과와 스윕 결과를 마크다운 보고서로 변환
def renderMarkdown(
    video_path: Path,
    cc_status: dict[str, object] | None,
    checked: list[dict[str, Any]],
    sweep: dict[str, Any] | None,
    elapsed_sec: float,
) -> str:
    lines = [
        "# 오프라인 Gemini 교차 대조 리포트",
        "",
        f"- 영상: `{video_path.name}`",
        f"- 소요 시간: {elapsed_sec:.1f}초",
    ]
    if cc_status is not None:
        agree = sum(1 for item in checked if item["observation"]["verdict"] == "AGREE")
        disagree = sum(1 for item in checked if item["observation"]["verdict"] == "DISAGREE")
        uncertain = sum(1 for item in checked if item["observation"]["verdict"] == "UNCERTAIN")
        lines.extend([
            f"- 후보 대조 상태: `{cc_status.get('status')}` (모델: `{cc_status.get('model')}`, 호출: {cc_status.get('calls')}회, 확인: {cc_status.get('checked')}건)",
            f"- 대조 집계: 일치 {agree}건 · 오탐 의심 {disagree}건 · 불확실 {uncertain}건",
            "",
            "## 후보별 대조 결과",
            "",
            "| 후보 | 구간 | 로컬 사유 | 대조 | 유형 | 확신도 | 단서 | 요약 |",
            "| --- | --- | --- | --- | --- | --- | --- | --- |",
        ])
        for item in sorted(checked, key=lambda x: x["startMs"]):
            obs = item["observation"]
            span = f"{clockText(item['startMs'])}~{clockText(item['endMs'])}"
            reasons = ", ".join(item["reasons"][:3]) or "-"
            cues = ", ".join(obs["cues"]) or "-"
            lines.append(
                f"| C#{item['index']} | {span} | {reasons} | `{obs['verdict']}` | `{obs['sceneType']}` | {obs['confidence']:.2f} | {cues} | {obs['summary']} |"
            )
        false_pos = [item for item in checked if item["observation"]["verdict"] == "DISAGREE"]
        if false_pos:
            lines.extend(["", "## 오탐 의심 목록 (DISAGREE)", ""])
            for item in sorted(false_pos, key=lambda x: x["startMs"]):
                obs = item["observation"]
                lines.append(
                    f"- C#{item['index']} `{clockText(item['startMs'])}~{clockText(item['endMs'])}` `{obs['sceneType']}` ({obs['confidence']:.2f}): {obs['summary']}"
                )
    if sweep is not None:
        lines.extend([
            "",
            f"## 전체 영상 누락 점검 스윕 (`{sweep.get('status')}`, 호출: {sweep.get('calls')}회, 모델: `{sweep.get('model')}`)",
            "",
        ])
        moments = sweep.get("moments") or []
        if not moments:
            lines.append("- 포착된 추가 쟁점 시각 없음")
        else:
            lines.append("| 시각 | 유형 | 요약 | 로컬 후보 중첩 |")
            lines.append("| --- | --- | --- | --- |")
            for m in moments:
                ts = int(m["timestampMs"])
                overlap = any(item["startMs"] - 8000 <= ts <= item["endMs"] + 8000 for item in checked)
                lines.append(
                    f"| `{m['timeText']}` | `{m['sceneType']}` | {m['summary']} | {'있음' if overlap else '누락 의심'} |"
                )
    return "\n".join(lines) + "\n"

# 명령행 인자 해석과 오프라인 대조 실행
def main() -> int:
    parser = argparse.ArgumentParser(description="Offline Gemini crosscheck audit CLI")
    parser.add_argument("--video", required=True, help="Path to local mp4 highlight video")
    parser.add_argument("--report", help="Path to worker report.json")
    parser.add_argument("--input", help="Path to extracted candidates JSON")
    parser.add_argument("--sweep", action="store_true", help="Run full-video shot sweep")
    parser.add_argument("--merge-sweep", action="store_true", help="Merge sweep moments into candidates before crosscheck")
    parser.add_argument("--sweep-only", action="store_true", help="Run sweep only without candidate crosscheck")
    parser.add_argument("--max-candidates", type=int, default=28, help="Max candidates to check")
    parser.add_argument("--out", default="/tmp/replay-lab-crosscheck/audit", help="Output file prefix")
    args = parser.parse_args()

    video_path = Path(args.video).expanduser()
    if not video_path.exists():
        print(f"ERROR: video not found: {video_path}", file=sys.stderr)
        return 1

    started = time.monotonic()
    cc_status: dict[str, object] | None = None
    checked: list[dict[str, Any]] = []
    sweep_result: dict[str, Any] | None = None

    input_path = Path(args.input or args.report).expanduser() if (args.input or args.report) else None
    raw_data: dict[str, Any] = {}
    candidates: list[Candidate] = []
    shots: list[Shot] = []
    audio_cues: list[dict[str, Any]] = []
    if input_path is not None:
        loaded_json = json.loads(input_path.read_text(encoding="utf-8"))
        if isinstance(loaded_json, dict):
            raw_data = loaded_json
        cand_items = raw_data.get("candidates")
        if isinstance(cand_items, list):
            candidates = loadCandidates(cand_items)
        shot_items = raw_data.get("shots")
        if isinstance(shot_items, list):
            shots = loadShots(shot_items)
        if isinstance(raw_data.get("audioCues"), list):
            audio_cues = raw_data["audioCues"]
        elif isinstance(raw_data.get("perception"), dict):
            audio_block = raw_data["perception"].get("audio")
            if isinstance(audio_block, dict) and isinstance(audio_block.get("cues"), list):
                audio_cues = audio_block["cues"]

    if args.sweep or args.sweep_only or args.merge_sweep:
        sweep_result = sweepShots(video_path, shots) if shots else sweepVideo(video_path)

    if not args.sweep_only and input_path is not None:
        target_candidates: list[Candidate] | tuple[Candidate, ...] = candidates
        if args.merge_sweep and sweep_result is not None and sweep_result.get("moments"):
            try:
                duration_ms = videoMeta(video_path).duration_ms
            except Exception:
                duration_ms = max((s.end_ms for s in shots), default=0)
            target_candidates = mergeSweepCandidates(
                candidates, shots, sweep_result["moments"], duration_ms
            )
        updated, cc_status = crosscheckCandidates(
            video_path,
            target_candidates,
            audio_cues=audio_cues,
            max_candidates=args.max_candidates,
        )
        for item in updated:
            if item.observation is not None:
                checked.append({
                    "index": item.index,
                    "startMs": item.start_ms,
                    "endMs": item.end_ms,
                    "reasons": list(item.reasons),
                    "observation": item.observation,
                })

    elapsed = time.monotonic() - started
    out_prefix = Path(args.out).expanduser()
    out_prefix.parent.mkdir(parents=True, exist_ok=True)
    json_path = out_prefix.with_suffix(".json")
    md_path = out_prefix.with_suffix(".md")

    payload = {
        "video": str(video_path),
        "elapsedSec": round(elapsed, 2),
        "crosscheck": cc_status,
        "candidates": checked,
        "sweep": sweep_result,
    }
    json_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    md_text = renderMarkdown(video_path, cc_status, checked, sweep_result, elapsed)
    md_path.write_text(md_text, encoding="utf-8")
    print(md_text)
    print(f"Saved: {json_path}")
    print(f"Saved: {md_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
