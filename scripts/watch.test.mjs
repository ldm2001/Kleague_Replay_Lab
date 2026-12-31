import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { real } from "./watch.mjs";

// 임시 폴더 생성과 종료 정리 실행
const withTemp = (work) => {
    const dir = mkdtempSync(join(tmpdir(), "watch-real-"));
    try {
        work(dir);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
};

describe("watch real host smoke", () => {
    it("runs CLI round report and log tailing without TypeError", () => {
        withTemp((dir) => {
            const state = join(dir, "nested", "watch.json");
            const marker = join(dir, "quiet");
            const log = join(dir, "web.log");
            writeFileSync(log, "2026-11-12 08:59:00 boot\n", "utf8");

            // 첫 회차 실행이 상태 파일 생성과 정상 종료를 수행함 확인
            const first = spawnSync(
                process.execPath,
                [
                    "scripts/watch.mjs",
                    "--state", state,
                    "--marker", marker,
                    "--log", `web=${log}`,
                    "--service", "web=1:1:1:5",
                    "--grace", "95",
                    "--silent"
                ],
                { encoding: "utf8" }
            );
            assert.equal(first.status, 0, first.stderr);
            assert.match(first.stdout, /NOTE state - 상태 파일 없음 · 새로 시작/);
            const saved = JSON.parse(readFileSync(state, "utf8"));
            assert.equal(saved.version, 1);
            assert.equal(typeof saved.checkedAt, "string");

            // 멀티바이트 로그 추가 뒤 둘째 회차가 오프셋 이후 500 경보를 포착함 확인
            appendFileSync(
                log,
                "가나다 2026-11-12 08:59:30  POST /api/internal/jobs/claim 500 in 12ms\n미완성",
                "utf8"
            );
            const second = spawnSync(
                process.execPath,
                [
                    "scripts/watch.mjs",
                    "--state", state,
                    "--marker", marker,
                    "--log", `web=${log}`,
                    "--service", "web=1:1:1:5",
                    "--grace", "95",
                    "--silent"
                ],
                { encoding: "utf8" }
            );
            assert.equal(second.status, 0, second.stderr);
            assert.match(second.stdout, /ALERT claim web 가나다 2026-11-12 08:59:30  POST \/api\/internal\/jobs\/claim 500 in 12ms/);

            // 보고 모드가 표시 파일 유무를 정확히 출력함 확인
            const reportMissing = spawnSync(
                process.execPath,
                ["scripts/watch.mjs", "--report", "--state", state, "--marker", marker],
                { encoding: "utf8" }
            );
            assert.equal(reportMissing.status, 0, reportMissing.stderr);
            assert.equal(reportMissing.stdout, "표시 파일 없음\n");

            writeFileSync(marker, "", "utf8");
            const reportPresent = spawnSync(
                process.execPath,
                ["scripts/watch.mjs", "--report", "--state", state, "--marker", marker],
                { encoding: "utf8" }
            );
            assert.equal(reportPresent.status, 0, reportPresent.stderr);
            assert.equal(reportPresent.stdout, "표시 파일 있음\n");
        });
    });

    it("executes argv safely and handles errors timeouts and fs methods", () => {
        withTemp((dir) => {
            // 정상 실행과 셸 메타문자 미해석 확인
            const ok = real.run(
                process.execPath,
                ["-e", "process.stdout.write(process.argv[1])", "; echo injected"],
                5000
            );
            assert.deepEqual(ok, { code: 0, out: "; echo injected", err: "" });

            // 비정상 종료 코드와 표준 오류 수집 확인
            const bad = real.run(
                process.execPath,
                ["-e", "process.stderr.write('boom\\n'); process.exit(3)"],
                5000
            );
            assert.deepEqual(bad, { code: 3, out: "", err: "boom\n" });

            // 존재하지 않는 실행 파일과 시간 초과의 빈 종료 코드 반환 확인
            const missing = real.run("nonexistent-watch-binary-xyz", [], 1000);
            assert.equal(missing.code, null);
            const slow = real.run(
                process.execPath,
                ["-e", "setTimeout(() => {}, 5000)"],
                50
            );
            assert.equal(slow.code, null);

            // 실제 파일 저장과 메타데이터와 부분 읽기와 시계 동작 확인
            const target = join(dir, "sub", "sample.txt");
            assert.equal(real.stat(target), null);
            assert.equal(real.read(target), null);
            real.save(target, "가나다abc\n");
            const info = real.stat(target);
            assert.ok(info !== null);
            assert.equal(info.size, Buffer.byteLength("가나다abc\n"));
            assert.equal(real.read(target), "가나다abc\n");
            const slice = real.part(target, 9, info.size);
            assert.equal(new TextDecoder().decode(slice), "abc\n");
            assert.ok(real.now() instanceof Date);
        });
    });
});
