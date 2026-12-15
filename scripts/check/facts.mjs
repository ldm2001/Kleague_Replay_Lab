#!/usr/bin/env node
// 다유형 라벨 사실 키와 승인 어휘의 일치 검증
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { INCIDENT_OBSERVATION_KEYS } from "../../apps/web/src/shared/incident.ts";

// 검사할 코드의 기준 폴더 지정
const ROOT = new URL("../../", import.meta.url).pathname;
// 승인 계층이 관측 사실에 붙이는 접두어 지정
const PREFIX = "observations.";
// 검증 대상 행위 유형별 파일 및 문서 접두어 정의
const ACTIONS = [
    { action: "HOLDING_MOTION", slug: "holding", readmePrefix: "- `factKey`:" },
    { action: "PUSHING_MOTION", slug: "pushing", readmePrefix: "- `factKey (PUSHING_MOTION)`:" },
    { action: "TACKLE_MOTION", slug: "tackle", readmePrefix: "- `factKey (TACKLE_MOTION)`:" },
    {
        action: "HAND_ARM_BALL_CONTACT",
        slug: "handball",
        readmePrefix: "- `factKey (HAND_ARM_BALL_CONTACT)`:"
    }
];
// 확인된 자료 오류 목록 초기화
const problems = [];

// 검사 대상 파일 읽음
const source = (path) => readFileSync(join(ROOT, path), "utf8");

// 라벨 실행 검사의 유형별 사실 목록 읽음
function runtimeFacts(path, action) {
    // 유형별 사실 사전 선언 구간 확인
    const dict = source(path).match(/^ACTION_FACTS = \{([\s\S]*?)^\}/m);
    // 사전 선언을 찾지 못하면 미확인 반환
    if (dict === null) return null;
    // 대상 행위 유형의 튜플 선언 확인
    const block = dict[1].match(new RegExp(`"${action}"\\s*:\\s*\\(([\\s\\S]*?)\\)`));
    // 유형 항목을 찾지 못하면 미확인 반환
    if (block === null) return null;
    // 튜플 구간 안의 문자열 값 반환
    return [...block[1].matchAll(/"([^"]*)"/g)].map((match) => match[1]);
}

// 입력 스키마가 참조하는 사실 키 목록 읽음
function schemaFacts(path) {
    // 사실 키 정의의 허용 값 확인
    const values = JSON.parse(source(path)).$defs?.fact?.enum;
    // 목록이 아니면 미확인 반환
    return Array.isArray(values) ? values : null;
}

// 라벨 계약 문서의 유형별 사실 키 나열 읽음
function contractFacts(path, prefix) {
    // 사실 키를 나열한 줄 확인
    const line = source(path).split("\n").find((entry) => entry.startsWith(prefix));
    // 나열을 찾지 못하면 미확인 반환
    if (line === undefined) return null;
    // 필드 이름 뒤의 강조 문자열 값 반환
    return [...line.slice(line.indexOf(":") + 1).matchAll(/`([^`]*)`/g)].map((match) => match[1]);
}

// 기준 집합과 어긋난 사실 키를 사유와 함께 수집
function compare(action, path, expected, keys) {
    // 목록을 찾지 못한 경우 보고
    if (keys === null) {
        // 확인된 자료 오류 목록에 현재 항목 추가
        problems.push(`[${action}] ${path}  사실 키 목록을 찾지 못함`);
        // 현재 처리 종료
        return;
    }
    // 승인 어휘에 없는 키 수집
    for (const key of keys) {
        // 기준 집합에 없는 키 기록
        if (!expected.includes(key)) {
            problems.push(`[${action}] ${path}  승인 어휘에 없는 사실 키 "${key}"`);
        }
    }
    // 승인 어휘에 있으나 라벨에서 빠진 키 수집
    for (const key of expected) {
        // 라벨 목록에 빠진 키 기록
        if (!keys.includes(key)) {
            problems.push(`[${action}] ${path}  라벨에서 빠진 승인 사실 키 "${key}"`);
        }
    }
}

// 검사한 총 사실 수와 총 지점 수 누적
let totalFacts = 0;
let totalChecks = 0;

// 네 행위 유형별 네 라벨 지점 일치 검사 실행
for (const { action, slug, readmePrefix } of ACTIONS) {
    // 승인 접두어를 붙인 기준 집합 생성
    const expected = INCIDENT_OBSERVATION_KEYS[action].map((key) => `${PREFIX}${key}`);
    // 유형별 검사 지점 목록 생성
    const targets = [
        [
            "apps/video-worker/src/replay_video/validation.py",
            (path) => runtimeFacts(path, action)
        ],
        [`datasets/labeled-cases/${slug}-labels.schema.json`, schemaFacts],
        [`datasets/labeled-cases/${slug}-predictions.schema.json`, schemaFacts],
        ["datasets/labeled-cases/README.md", (path) => contractFacts(path, readmePrefix)]
    ];
    // 지점별 사실 어휘 일치 비교
    for (const [path, read] of targets) compare(action, path, expected, read(path));
    // 누적 수치 갱신
    totalFacts += expected.length;
    totalChecks += targets.length;
}

// 오류 존재 시 실패 보고와 종료
if (problems.length > 0) {
    // 실패 내용을 오류 출력으로 전달
    console.error("라벨 사실 키가 승인 어휘와 어긋났습니다. 소유자는 incident.ts의 관측 키입니다.\n");
    // 오류 목록 순서대로 출력
    for (const problem of problems) console.error(`  ${problem}`);
    // 검사 실패를 실행 종료 코드로 전달
    process.exit(1);
}

// 처리 결과 출력
console.log(
    `사실 어휘 확인 — ${ACTIONS.length}개 유형 사실 ${totalFacts}개, ` +
        `라벨 쪽 지점 ${totalChecks}개, 기준은 ` +
        `${relative(ROOT, join(ROOT, "apps/web/src/shared/incident.ts"))}`
);
