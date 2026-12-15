// 규정 에이전트 진단 경로의 범위 지정 검사 시험
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// 저장소 루트 경로 정의
const REPO = resolve(".");

// 에이전트 폴더 경로 정의
const AGENT = join(REPO, "apps/web/src/application/use-cases/agent");

// 오심 단어 검사 대상 경로 목록 정의
const SCOPE = [
    AGENT,
    join(REPO, "scripts/agent"),
    join(REPO, "apps/web/src/rules/engine/incidents/comparison.ts"),
    join(REPO, "apps/web/test/fixtures/agent.ts")
];

// 숫자 문자 검사 대상 기술 파일 경로 목록 정의
const SKILLS = [
    ...["action", "contact", "direction", "grip", "pulling", "impeded"].map((name) =>
        join(AGENT, "skills", `${name}.ts`)
    ),
    ...["action", "contact", "extension", "motion"].map((name) =>
        join(AGENT, "skills", "pushing", `${name}.ts`)
    ),
    ...["action", "leg", "foot", "challenge", "ball", "contact", "order"].map((name) =>
        join(AGENT, "skills", "tackle", `${name}.ts`)
    ),
    ...["action", "contact", "move", "view", "goal"].map((name) =>
        join(AGENT, "skills", "handball", `${name}.ts`)
    )
];

// 경로 아래 파일 목록 반환
function files(path: string): string[] {
    // 없는 경로의 빈 목록 반환
    if (!existsSync(path)) return [];
    // 파일 하나의 목록 반환
    if (statSync(path).isFile()) return [path];
    // 하위 항목의 파일 목록 반환
    return readdirSync(path).flatMap((entry) => files(join(path, entry)));
}

// 파일 목록 안 패턴 일치 줄 위치 반환
function hits(paths: string[], pattern: RegExp): string[] {
    // 파일별 일치 줄의 상대 경로와 줄 번호 반환
    return paths.flatMap((path) =>
        readFileSync(path, "utf8")
            .split("\n")
            .flatMap((line, index) =>
                pattern.test(line) ? [`${relative(REPO, path)}:${index + 1}`] : []
            )
    );
}

// 기술 파일 안 0과 1 외 숫자 문자 위치 반환
function numbers(path: string): string[] {
    // 기술 파일 구문 트리 생성
    const source = ts.createSourceFile(
        path,
        readFileSync(path, "utf8"),
        ts.ScriptTarget.Latest,
        true
    );
    // 허용 밖 숫자 문자 위치 목록 정의
    const found: string[] = [];
    // 구문 노드별 숫자 문자 검사
    const visitor = (node: ts.Node): void => {
        // 0과 1 외 숫자 문자 확인
        if (ts.isNumericLiteral(node) && !["0", "1"].includes(node.getText(source))) {
            // 숫자 문자의 줄 번호 생성
            const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
            // 숫자 문자 위치 기록
            found.push(`${relative(REPO, path)}:${line} ${node.getText(source)}`);
        }
        // 하위 노드 방문
        ts.forEachChild(node, visitor);
    };
    // 파일 전체 방문
    visitor(source);
    // 허용 밖 숫자 문자 위치 반환
    return found;
}

describe("agent diagnostic path scope", () => {
    it("absent misjudgment term in agent paths", () => {
        // 검사 대상 파일 목록 생성
        const paths = SCOPE.flatMap((path) => files(path));
        // 오심 단어 위치 없음 확인
        expect(hits(paths, /오심/)).toEqual([]);
    });

    it("pure deterministic agent folder", () => {
        // 에이전트 폴더 TS 파일 목록 생성
        const sources = files(AGENT).filter((path) => path.endsWith(".ts"));
        // 난수와 현재 시각과 네트워크 호출 위치 없음 확인
        expect(hits(sources, /Math\.random|Date\.now|new Date\(|fetch\(/)).toEqual([]);
    });

    it("absent diagnostic-only marker in web src", () => {
        // 웹 원본 파일 목록 생성
        const sources = files(join(REPO, "apps/web/src"));
        // 진단 전용 표시 위치 없음 확인
        expect(hits(sources, /diagnostic-only/)).toEqual([]);
    });

    it("absent VERIFIED literal in agent folder", () => {
        // 따옴표 경계 검증 완료 문자열 위치 없음 확인
        expect(hits(files(AGENT), /["'`]VERIFIED["'`]/)).toEqual([]);
    });

    it("absent incidentPublic in agent folder", () => {
        // 공개 변환 참조 위치 없음 확인
        expect(hits(files(AGENT), /incidentPublic/)).toEqual([]);
    });

    it("skill files 0 1 literals only", () => {
        // 존재하는 기술 파일 목록 생성
        const skills = SKILLS.filter((path) => existsSync(path));
        // 허용 밖 숫자 문자 위치 없음 확인
        expect(skills.flatMap((path) => numbers(path))).toEqual([]);
    });

    it("agent folder edition script coverage", () => {
        // 에이전트 폴더 존재 확인
        expect(existsSync(AGENT) && statSync(AGENT).isDirectory()).toBe(true);
        // 판본 검사 실행 결과 생성
        const run = spawnSync(process.execPath, ["scripts/check/edition.mjs"], {
            cwd: REPO,
            encoding: "utf8"
        });
        // 판본 검사 성공 종료 확인
        expect(run.status).toBe(0);
        // 성공 줄의 에이전트 폴더 포함 확인
        expect(run.stdout).toContain("apps/web/src/application/use-cases/agent");
    });

    it("agent folder public index exclusion", () => {
        // 응용 계층 공개 목록 경로 정의
        const index = join(REPO, "apps/web/src/application/index.ts");
        // 공개 목록의 에이전트 폴더 참조 줄 없음 확인
        expect(hits([index], /use-cases\/agent/)).toEqual([]);
    });

    it("single factKey line in label README", () => {
        // 라벨 README 줄 목록 읽음
        const lines = readFileSync(join(REPO, "datasets/labeled-cases/README.md"), "utf8")
            .split("\n");
        // 사실 키 나열 줄 1개 확인
        expect(lines.filter((line) => line.startsWith("- `factKey`:"))).toHaveLength(1);
    });
});
