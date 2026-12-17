from __future__ import annotations
from pathlib import Path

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
