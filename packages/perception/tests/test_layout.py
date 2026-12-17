# 구문 트리 분석 도구 읽음
import ast
# 시험 파일 경로 도구 읽음
from pathlib import Path

# 인식 실증 패키지 뿌리 경로
ROOT = Path(__file__).resolve().parents[1]
# 가져오기 배치를 검사할 원본과 시험 폴더
FOLDERS = ("src", "tests")
# 실행 중 모듈을 불러오는 호출 이름
LOADERS = {"__import__", "import_module"}
# 대형 실행 환경과 오프라인 환경 변수 고정 뒤에만 읽어야 하는 문서화한 함수 안 가져오기 위치
DEFERRED = {
    # 추론 시점에만 필요한 검출 모델 대형 실행 환경 분리
    ("src/replay_perception/detector.py", "runtimeBundle"),
    # 추론 시점에만 필요한 자세 모델 대형 실행 환경 분리
    ("src/replay_perception/pose.py", "runtimeBundle"),
    # 자세 모델 실행 환경에 속한 처리기 좌표 변환 함수 분리
    ("src/replay_perception/pose.py", "cropTransform"),
    # 추론 시점에만 필요한 피치 보정 HRNet 모델 실행 환경 분리
    ("src/replay_perception/hrnet.py", "hrnetModel"),
    # 추론 시점에만 필요한 피치 보정 텐서 실행 환경 분리
    ("src/replay_perception/pitch.py", "runtimeBundle"),
    # 환경 변수 고정 뒤에만 읽어야 하는 역할 검출 모델 실행 환경
    ("src/replay_perception/roles.py", "lockedRuntime"),
    # macOS 선택 CoreML 가속 변환 실행 환경 경계 분리
    ("src/replay_perception/roles.py", "coremlRuntime"),
    # 가중치 검사 시점에만 필요한 텐서 실행 환경 내부 객체
    ("src/replay_perception/roles.py", "lockedCheckpoint"),
}
# 인식 실증 패키지 이름
PACKAGE = "replay_perception"
# 다른 원본 모듈이 가져오지 않는 사용자 명령행 진입 모듈
COMMANDS = {"cache", "inspection", "observer", "observercache"}
# 같은 모듈의 부모 처리가 띄우는 자식 프로세스 진입 모듈
CHILDREN = {"transport"}

# 뿌리 기준 경로별 원본과 시험 파일 원문 생성
def sources():
    # 폴더별 파이썬 파일을 경로 순서로 읽음
    return {
        path.relative_to(ROOT).as_posix(): path.read_text(encoding="utf-8")
        for folder in FOLDERS
        for path in sorted((ROOT / folder).rglob("*.py"))
    }

# 실행 중 모듈을 불러오는 호출 대상 여부 확인
def import_call(func):
    # 이름 호출은 식별자로 판별
    if isinstance(func, ast.Name):
        return func.id in LOADERS
    # 속성 호출은 마지막 속성 이름으로 판별
    return isinstance(func, ast.Attribute) and func.attr in LOADERS

# 문서 문자열 뒤 선두 묶음에 모듈마다 한 번만 선언하는 가져오기 배치의 위반 항목 목록 생성
def layout(text):
    # 구문 트리
    tree = ast.parse(text)
    # 원문 줄 목록
    lines = text.splitlines()
    # 위반 사유와 줄 번호 및 대상 이름
    found = []
    # 이미 선언한 가져오기 모듈
    seen = set()
    # 최상위 가져오기로 묶은 이름별 모듈 경로
    modules = {}
    # 이름으로 가져온 모듈과 대상 쌍
    named = set()
    # 파일 첫머리 문서 문자열 구간 여부
    prologue = True
    # 가져오기가 아닌 본문 시작 여부
    body = False
    # 직전 가져오기 선언의 끝 줄 번호
    end = 0
    # 최상위 문장 순회
    for statement in tree.body:
        # 첫머리의 연속된 문자열 문장 구간 유지
        prologue = (
            prologue
            and isinstance(statement, ast.Expr)
            and isinstance(statement.value, ast.Constant)
            and isinstance(statement.value.value, str)
        )
        # 문서 문자열은 가져오기 앞에 허용
        if prologue:
            continue
        # 가져오기가 아닌 문장은 본문으로 처리
        if not isinstance(statement, (ast.Import, ast.ImportFrom)):
            body = True
            continue
        # 본문 뒤 가져오기 거부
        if body:
            found.append(("LATE", statement.lineno, ""))
        # 선두 묶음 안에서 빈 줄로 떨어진 가져오기 거부
        elif end and not all(line.strip() for line in lines[end:statement.lineno - 1]):
            found.append(("GAP", statement.lineno, ""))
        # 이름 가져오기의 모듈 경로와 대상 기록
        if isinstance(statement, ast.ImportFrom):
            # 상대 수준을 포함한 모듈 경로
            base = "." * statement.level + (statement.module or "")
            # 형태까지 구분한 중복 판별 열쇠
            keys = [f"from {base}"]
            # 대상 이름 앞에 붙일 모듈 경로
            prefix = f"{base}." if statement.module else base
            # 대상별 묶인 경로와 이름 가져오기 쌍 기록
            for alias in statement.names:
                modules[alias.asname or alias.name] = prefix + alias.name
                named.add((base, alias.name))
        # 모듈 가져오기의 묶인 이름 기록
        else:
            # 모듈 이름을 중복 판별 열쇠로 사용
            keys = [alias.name for alias in statement.names]
            # 별칭 없는 점 경로는 최상위 패키지에 묶임
            for alias in statement.names:
                bound = alias.name if alias.asname else alias.name.split(".")[0]
                modules[alias.asname or bound] = bound
        # 같은 형태로 같은 모듈을 다시 선언한 가져오기 거부
        found += [("DUPLICATE", statement.lineno, key) for key in keys if key in seen]
        # 선언한 모듈 기록
        seen.update(keys)
        # 직전 가져오기 끝 줄 기록
        end = statement.end_lineno

    # 함수와 클래스 이름을 이은 위치 이름으로 하위 노드 방문
    def nodes(node, scope):
        # 직계 하위 노드 순회
        for child in ast.iter_child_nodes(node):
            # 모듈 본문 바로 아래가 아닌 가져오기 거부
            if isinstance(child, (ast.Import, ast.ImportFrom)) and node is not tree:
                found.append(("NESTED", child.lineno, scope))
            # 실행 중 모듈을 불러오는 호출 거부
            if isinstance(child, ast.Call) and import_call(child.func):
                found.append(("DYNAMIC", child.lineno, scope))
            # 이름으로 가져온 대상을 모듈 별칭으로 다시 참조하는 경로 거부
            if (
                isinstance(child, ast.Attribute)
                and isinstance(child.value, ast.Name)
                and (modules.get(child.value.id), child.attr) in named
            ):
                found.append(("REDUNDANT", child.lineno, f"{child.value.id}.{child.attr}"))
            # 함수와 클래스 안의 위치 이름
            inner = scope
            # 함수와 클래스는 바깥 위치 이름 뒤에 자기 이름을 이어 붙임
            if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                inner = f"{scope}.{child.name}" if scope else child.name
            # 하위 노드 방문
            nodes(child, inner)

    # 파일 전체 방문
    nodes(tree, "")
    # 줄 번호 순서의 위반 항목 반환
    return sorted(found, key=lambda item: item[1])

# 함수 안까지 가져오는 패키지 안 모듈의 줄 번호와 이름 목록 생성
def imports(text):
    # 줄 번호와 모듈 이름
    found = []
    # 함수 안 가져오기까지 모든 노드 순회
    for node in ast.walk(ast.parse(text)):
        # 모듈 가져오기의 패키지 안 모듈 이름 기록
        if isinstance(node, ast.Import):
            found += [
                (node.lineno, alias.name.split(".")[1])
                for alias in node.names
                if alias.name.startswith(f"{PACKAGE}.")
            ]
            continue
        # 이름 가져오기가 아니거나 패키지 위로 올라가는 상대 경로 제외
        if not isinstance(node, ast.ImportFrom) or node.level > 1:
            continue
        # 패키지 기준 모듈 경로
        module = node.module or ""
        # 절대 경로는 패키지 이름을 뗀 경로로 정리
        if node.level == 0:
            # 패키지 밖 가져오기 제외
            if module != PACKAGE and not module.startswith(f"{PACKAGE}."):
                continue
            module = module[len(PACKAGE) + 1:]
        # 모듈 경로가 없으면 대상 이름을 하위 모듈로 간주
        names = [module.split(".")[0]] if module else [alias.name for alias in node.names]
        found += [(node.lineno, name) for name in names]
    # 줄 번호 순서의 가져오기 목록 반환
    return sorted(found)

# 최상위 직접 실행 분기의 존재 여부 확인
def entrypoint(text):
    # 모듈 이름을 비교하는 최상위 조건문 탐색
    return any(
        isinstance(node, ast.If)
        and isinstance(node.test, ast.Compare)
        and isinstance(node.test.left, ast.Name)
        and node.test.left.id == "__name__"
        for node in ast.parse(text).body
    )

# 원본과 시험 파일마다 선두 묶음에 한 번만 선언하는 가져오기 배치 확인
def test_import_block():
    # 뿌리 기준 경로별 원문
    texts = sources()
    # 파일별 가져오기 배치 위반 항목
    found = [(name, *item) for name, text in texts.items() for item in layout(text)]
    # 함수 안 가져오기를 둔 파일과 위치
    nested = {(name, scope) for name, reason, _, scope in found if reason == "NESTED"}

    # 원본과 시험 폴더 모두 읽음 확인
    assert {"src/replay_perception/roles.py", "tests/test_layout.py"} <= set(texts)
    # 함수 안 가져오기 외 배치 위반 없음 확인
    assert [item for item in found if item[1] != "NESTED"] == []
    # 함수 안 가져오기가 문서화한 실행 환경과 선택 의존성 경계와 정확히 일치함 확인
    assert nested == DEFERRED

# 빈 줄과 중복 및 두 경로 참조와 본문 뒤 및 함수 안 가져오기 판별 확인
def test_invalid_imports():
    # 위반 형태별 원본 문자열
    text = "\n".join(
        [
            '"""시험 모듈"""',
            "from __future__ import annotations",
            "import json",
            "",
            "import os",
            "import json as data",
            "from replay_perception import pose",
            "from replay_perception.pose import runtimeBundle",
            "VALUE = pose.runtimeBundle",
            "import sys",
            "try:",
            "    import resource",
            "except ImportError:",
            "    resource = None",
            "class Probe:",
            "    def load(self):",
            "        import cv2",
            "        return __import__('numpy')",
            "def probe():",
            "    return importlib.import_module('x')",
        ]
    )

    # 문서 문자열을 허용하고 위반 사유와 줄 번호 및 위치 기록 확인
    assert layout(text) == [
        ("GAP", 5, ""),
        ("DUPLICATE", 6, "json"),
        ("REDUNDANT", 9, "pose.runtimeBundle"),
        ("LATE", 10, ""),
        ("NESTED", 12, ""),
        ("NESTED", 17, "Probe.load"),
        ("DYNAMIC", 18, "Probe.load"),
        ("DYNAMIC", 20, "probe"),
    ]

# 가져오기 사이 주석과 패치 대상 모듈 별칭 및 선택 의존성 건너뛰기 허용 확인
def test_valid_imports():
    # 허용 형태별 원본 문자열
    text = "\n".join(
        [
            '"""시험 모듈"""',
            "# 예외 기대 도구 읽음",
            "import pytest",
            "# 패치 대상 모듈 읽음",
            "from replay_perception import media",
            "# 시험 대상 자료형 읽음",
            "from replay_perception.media import (",
            "    VideoSample,",
            ")",
            "# 패치 조회 위치와 비공개 내부 및 선택 의존성 사용",
            "def test_probe(monkeypatch):",
            "    av = pytest.importorskip('av')",
            "    monkeypatch.setattr(media, 'open', av.open)",
            "    return VideoSample(media._index)",
        ]
    )

    # 모듈 별칭과 이름 가져오기의 역할 분리와 건너뛰기 호출 허용 확인
    assert layout(text) == []

# 원본 모듈의 명령행 진입 모듈 가져오기 부재와 진입 모듈 분류 확인
def test_command_boundary():
    # 패키지 바로 아래 원본 모듈 이름별 원문
    modules = {
        Path(name).stem: text
        for name, text in sources().items()
        if Path(name).parent == Path("src", PACKAGE)
    }
    # 명령행 진입 모듈을 가져오는 원본 위치
    breaches = [
        (name, line, target)
        for name, text in modules.items()
        for line, target in imports(text)
        if target in COMMANDS
    ]

    # 직접 실행 분기를 둔 모듈과 진입 모듈 분류의 정확한 일치 확인
    assert {name for name, text in modules.items() if entrypoint(text)} == COMMANDS | CHILDREN
    # 원본 모듈의 명령행 진입 모듈 가져오기 없음 확인
    assert breaches == []

# 상대 경로와 절대 경로 및 패키지와 함수 안 가져오기의 모듈 이름 정리 확인
def test_package_imports():
    # 가져오기 형태별 원본 문자열
    text = "\n".join(
        [
            "import json",
            "from .runtime import versions",
            "from replay_perception.observer import main",
            "from . import cache, ports",
            "import replay_perception.observercache as store",
            "from numpy import ndarray",
            "from ..outside import value",
            "def load():",
            "    from .inspection import inspection",
        ]
    )

    # 패키지 안 모듈 이름만 줄 번호 순서로 기록 확인
    assert imports(text) == [
        (2, "runtime"),
        (3, "observer"),
        (4, "cache"),
        (4, "ports"),
        (5, "observercache"),
        (9, "inspection"),
    ]

# 다른 시험 모듈을 직접 가져오는 줄 번호와 모듈 이름 목록 생성
def siblings(text):
    # 줄 번호와 시험 모듈 이름
    found = []
    # 함수 안 가져오기까지 모든 노드 순회
    for node in ast.walk(ast.parse(text)):
        # 모듈 가져오기의 시험 모듈 이름 기록
        if isinstance(node, ast.Import):
            found += [
                (node.lineno, alias.name)
                for alias in node.names
                if any(part.startswith("test_") for part in alias.name.split("."))
            ]
            continue
        # 이름 가져오기가 아니면 건너뜀
        if not isinstance(node, ast.ImportFrom):
            continue
        # 모듈 경로에 시험 모듈이 있으면 기록
        if node.module and any(part.startswith("test_") for part in node.module.split(".")):
            found.append((node.lineno, node.module))
            continue
        # 모듈 경로 없이 시험 모듈을 이름으로 가져오면 기록
        found += [
            (node.lineno, alias.name)
            for alias in node.names
            if alias.name.startswith("test_")
        ]
    # 줄 번호 순서의 시험 모듈 가져오기 목록 반환
    return sorted(found)

# 시험 폴더 파일이 다른 시험 모듈을 직접 가져오지 않음 확인
def test_sibling_boundary():
    # 시험 폴더 파일별 다른 시험 모듈 가져오기 위치
    breaches = [
        (name, line, target)
        for name, text in sources().items()
        if name.startswith("tests/")
        for line, target in siblings(text)
    ]

    # 시험 모듈 사이 직접 가져오기 없음 확인
    assert breaches == []

# 시험 모듈 직접 가져오기와 공용 시험자료 가져오기의 판별 확인
def test_sibling_imports():
    # 시험 모듈 가져오기와 공용 시험자료 가져오기를 섞은 원본 문자열
    text = "\n".join(
        [
            "from fixtures.scene import scene",
            "from fixtures.pipeline import bundle",
            "from test_objects import scene",
            "import test_operational",
            "from . import test_assets",
            "from tests.test_weights import helper",
        ]
    )

    # 시험 모듈 가져오기만 줄 번호 순서로 기록 확인
    assert siblings(text) == [
        (3, "test_objects"),
        (4, "test_operational"),
        (5, "test_assets"),
        (6, "tests.test_weights"),
    ]
