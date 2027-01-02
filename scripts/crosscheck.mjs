#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import postgres from "postgres";

// 로컬 Python 실행기 경로 선택
function pickPython() {
    const configured = process.env.WORKER_PYTHON || process.env.TEST_PYTHON;
    if (configured && configured.trim()) return configured.trim();
    const venv = resolve("experiments/perception/.venv-referee/bin/python");
    return existsSync(venv) ? venv : "python3";
}

// 명령행에서 analysis-id 옵션 추출
function splitArgs(argv) {
    let analysisId = null;
    const forwarded = [];
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === "--analysis-id" && argv[i + 1]) {
            analysisId = argv[i + 1];
            i += 1;
            continue;
        }
        forwarded.push(arg);
    }
    return { analysisId, forwarded };
}

// DB에서 읽기 전용으로 후보와 휘슬 단서를 읽어 임시 JSON 생성
async function exportAnalysis(analysisId) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL-required");
    const sql = postgres(url, { max: 1, prepare: false });
    try {
        const candidates = await sql`
            select candidate_index as index,
                   review_scenario::text as category,
                   start_ms as "startMs",
                   end_ms as "endMs",
                   anchor_ms as "anchorMs",
                   coalesce(detection_confidence, 0)::double precision as confidence,
                   camera_sufficiency::text as "cameraSufficiency",
                   reasons,
                   shot_indices as "shotIndices",
                   tracking,
                   scene_event as "sceneEvent",
                   broadcast_cue as "broadcastCue"
            from incident_candidates
            where analysis_id = ${analysisId}::uuid
            order by candidate_index
        `;
        const shots = await sql`
            select shot_index as index,
                   start_ms as "startMs",
                   end_ms as "endMs",
                   playback_speed::text as "playbackSpeed",
                   is_replay as "isReplay",
                   camera_angle_label as "cameraAngle"
            from shots
            where analysis_id = ${analysisId}::uuid
            order by shot_index
        `;
        const perceptionRows = await sql`
            select summary->'audio'->'cues' as cues
            from analysis_perception_runs
            where analysis_id = ${analysisId}::uuid
            order by created_at desc
            limit 1
        `;
        const audioCues = Array.isArray(perceptionRows[0]?.cues) ? perceptionRows[0].cues : [];
        const dir = mkdtempSync(join(tmpdir(), "replay-lab-cc-"));
        const file = join(dir, "input.json");
        writeFileSync(file, JSON.stringify({ candidates, shots, audioCues }, null, 2), "utf8");
        return { dir, file };
    } finally {
        await sql.end();
    }
}

// 오프라인 교차 대조 CLI 실행
async function main() {
    const { analysisId, forwarded } = splitArgs(process.argv.slice(2));
    let temp = null;
    try {
        const pyArgs = [resolve("scripts/crosscheck.py"), ...forwarded];
        if (analysisId) {
            temp = await exportAnalysis(analysisId);
            pyArgs.push("--input", temp.file);
        }
        const result = spawnSync(pickPython(), pyArgs, {
            stdio: "inherit",
            env: process.env
        });
        if (result.error) throw result.error;
        process.exitCode = result.status ?? 1;
    } finally {
        if (temp) rmSync(temp.dir, { recursive: true, force: true });
    }
}

main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
});
