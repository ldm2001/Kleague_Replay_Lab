from __future__ import annotations
from pathlib import Path
import sys

# 오프라인 검증기 데이터 기본 저장 경로 정의
DEFAULT_DATA_DIR = Path.home() / ".cache" / "replay-lab" / "verifier-data"
# 피처 추출 계약 판본 정의
FEATURE_SCHEMA_VERSION = "verifier-features-v1"
# 순수 JSON 트리 모델 계약 판본 정의
TREE_SCHEMA_VERSION = "incident-verifier-tree-v1"
# 허용 라벨 코드 집합 정의
LABEL_CODES = ("INCIDENT_REVIEW", "CLEAN_PLAY", "AMBIGUOUS_SKIP")
# 선택 세부 태그 사전 정의
DETAIL_TAGS = {
    "t": "TACKLE",
    "p": "PUSHING",
    "h": "HOLDING",
    "b": "HANDBALL",
    "g": "GK_CLASH",
    "s": "SHOT_SAVE_FP",
    "c": "CORNER_FP",
}
# 저장소 루트 경로 정의
REPO_ROOT = Path(__file__).resolve().parents[2]
# 워커 원본 폴더 경로 정의
WORKER_SRC = REPO_ROOT / "apps" / "video-worker" / "src"
# 인식 패키지 원본 폴더 경로 정의
PERCEPTION_SRC = REPO_ROOT / "packages" / "perception" / "src"
# 수확 모듈 상단 임포트에 쓸 워커와 인식 패키지 경로를 탐색 경로 앞에 연결
sys.path[:0] = [
    str(path)
    for path in (WORKER_SRC, PERCEPTION_SRC)
    if str(path) not in sys.path
]
