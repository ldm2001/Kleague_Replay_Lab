// 해시 계산 도구 가져오기
import { createHash } from "node:crypto";
// 파일 내용 읽기 도구 가져오기
import { readFile } from "node:fs/promises";
// 잡기 예측 자료 변환 함수 가져오기
import { agentPredictions } from "../../apps/web/src/application/use-cases/agent/predictions";

// 명령 사용법 정의
const USAGE =
    "Usage: agent:predictions -- CASE_INPUT_JSON REVIEW_JSON [CASE_INPUT_JSON REVIEW_JSON ...]";

// 판례 입력 경로와 진단 묶음 경로의 차례별 짝 목록 생성
function pairs(list: readonly string[]): (readonly [string, string])[] {
    // 첫 짝과 나머지 경로 참조
    const [input, review, ...rest] = list;
    // 짝을 이루지 못한 끝의 빈 목록 반환
    if (input === undefined || review === undefined) return [];
    // 첫 짝과 나머지 짝 목록 반환
    return [[input, review], ...pairs(rest)];
}

// 판례 입력 파일과 진단 묶음 파일의 변환 항목 읽음
async function item(input: string, review: string) {
    // 판례 입력 파일 내용 읽음
    const bytes = await readFile(input);
    // 진단 묶음 파일 내용 읽음
    const reviews: unknown = JSON.parse(await readFile(review, "utf8"));
    // 같은 내용의 판례 입력과 입력 해시와 묶음 목록의 항목 반환
    return {
        input: JSON.parse(bytes.toString("utf8")) as unknown,
        inputSha256: createHash("sha256").update(bytes).digest("hex"),
        reviews
    };
}

// 판례 입력과 진단 묶음 경로 인자 목록 참조
const args = process.argv.slice(2);
// 인자 없음과 짝 없는 인자 거절
if (args.length === 0 || args.length % 2 !== 0) throw new Error(USAGE);
// 짝별 변환 항목 읽음
const items = await Promise.all(pairs(args).map(([input, review]) => item(input, review)));
// 잡기 예측 자료 출력
console.log(JSON.stringify(agentPredictions(items), null, 2));
