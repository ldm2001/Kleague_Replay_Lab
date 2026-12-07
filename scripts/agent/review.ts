// 외부 명령 실행 도구 가져오기
import { execFileSync } from "node:child_process";
// 해시 계산 도구 가져오기
import { createHash } from "node:crypto";
// 파일 읽기 흐름 도구 가져오기
import { createReadStream } from "node:fs";
// 파일 내용과 실제 경로와 파일 정보 읽기 도구 가져오기
import { readFile, realpath, stat } from "node:fs/promises";
// 경로 처리 도구 가져오기
import { dirname, resolve, sep } from "node:path";
// 배포 보정 가져오기
import { agentCalibration } from "../../apps/web/src/application/use-cases/agent/calibration";
// 관측 산출물 보관 읽기 함수 가져오기
import { incidentArchive } from "../../apps/web/src/application/use-cases/incidents/archive";
// 판본별 진단 묶음 생성 함수 가져오기
import { agentBundles } from "./bundle";

// 명령 사용법 정의
const USAGE = "Usage: agent:review -- SOURCE_VIDEO ARTIFACT_GZIP CASE_INPUT_JSON";

// 근거 파일 크기 상한 정의
const LIMIT = 50 * 1024 * 1024;

// 해석 경로별 근거 해시 결과 보관 생성
const cache = new Map<string, string | null>();

// 파일 전체를 메모리에 올리지 않는 내용 해시 계산
async function digest(path: string): Promise<string> {
    // 해시 계산기 생성
    const hash = createHash("sha256");
    // 파일 조각별 해시 갱신
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    // 16진 해시 반환
    return hash.digest("hex");
}

// 산출물 루트 안 근거 파일의 내용 해시와 읽지 않는 파일의 빈 값 계산
async function measure(root: string, target: string): Promise<string | null> {
    // 루트 밖 해석 경로 거절
    if (!target.startsWith(root + sep)) return null;
    // 실제 경로와 크기 확인 뒤 해시 계산
    try {
        // 심볼릭 링크를 따른 실제 경로 참조
        const path = await realpath(target);
        // 링크로 루트를 벗어난 경로와 상한 초과 파일 거절
        if (!path.startsWith(root + sep) || (await stat(path)).size > LIMIT) return null;
        // 근거 파일 내용 해시 반환
        return await digest(path);
    } catch {
        // 읽기 실패의 빈 값 반환
        return null;
    }
}

// 근거 경로의 산출물 루트 기준 해석 경로별 한 번 계산한 해시 반환
async function evidence(root: string, path: string): Promise<string | null> {
    // 산출물 루트 기준 해석 경로 생성
    const target = resolve(root, path);
    // 처음 보는 해석 경로의 해시 계산 기록
    if (!cache.has(target)) cache.set(target, await measure(root, target));
    // 기록한 해시 반환
    return cache.get(target) ?? null;
}

// 원본 영상과 관측 산출물과 판례 입력 경로 인자 참조
const [video, gzip, json] = process.argv.slice(2);
// 인자 누락 거절
if (!video || !gzip || !json) throw new Error(USAGE);
// 원본 영상 실제 경로 참조
const source = await realpath(video);
// 관측 산출물 실제 경로 참조
const artifact = await realpath(gzip);
// 판례 입력 실제 경로 참조
const file = await realpath(json);
// 산출물 상위 폴더의 실제 경로 참조
const root = await realpath(resolve(dirname(artifact), ".."));
// 원본 영상 형식 정보 읽음
const metadata = JSON.parse(
    execFileSync("ffprobe", ["-v", "error", "-show_format", "-of", "json", source], {
        encoding: "utf8",
        timeout: 30_000
    })
);
// 원본 영상 길이의 밀리초 계산
const durationMs = Math.round(Number(metadata.format.duration) * 1000);
// 원본 영상 내용 해시 계산
const sourceSha256 = await digest(source);
// 관측 산출물 내용 해시 계산
const artifactSha256 = await digest(artifact);
// 원본과 산출물 해시와 산출물 크기와 영상 길이의 보관 읽기 문맥 생성
const context: Parameters<typeof incidentArchive>[1] = {
    sourceSha256,
    artifactSha256,
    artifactSizeBytes: (await stat(artifact)).size,
    durationMs
};
// 관측 산출물 보관 읽음
const archive = await incidentArchive(createReadStream(artifact), context);
// 판례 입력 파일 내용 읽음
const bytes = await readFile(file);
// 같은 내용의 판례 입력과 입력 해시와 배포 보정의 판본별 진단 묶음 생성
const bundles = await agentBundles({
    archive,
    input: JSON.parse(bytes.toString("utf8")),
    inputSha256: createHash("sha256").update(bytes).digest("hex"),
    calibration: agentCalibration,
    hash: (path) => evidence(root, path)
});
// 판본별 진단 묶음 목록 출력
console.log(JSON.stringify(bundles, null, 2));
