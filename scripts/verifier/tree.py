from __future__ import annotations
from collections.abc import Mapping, Sequence
import hashlib
import json
import math
from pathlib import Path
from typing import Any
from . import FEATURE_SCHEMA_VERSION, TREE_SCHEMA_VERSION
from .features import FEATURE_LABELS, FEATURE_NAMES

# 로짓을 안전하게 0과 1 사이 확률로 변환
def sigmoid(logit: float) -> float:
    # 지수 넘침을 피하도록 부호별 식 분리
    if logit >= 0.0:
        z = math.exp(-min(logit, 60.0))
        return 1.0 / (1.0 + z)
    z = math.exp(max(logit, -60.0))
    return z / (1.0 + z)

# 모델 파일 바이트의 SHA-256 해시 계산
def fileDigest(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()

# 단일 의사결정 트리의 루트에서 잎까지 경로 추론과 피처별 기여도 누적
def leafValue(
    node: Mapping[str, Any],
    values: Sequence[float],
    contribs: dict[int, float],
) -> float:
    curr = node
    # 결측은 기본 방향 그 밖은 임계값 비교로 자식 선택
    while "leaf" not in curr:
        idx = int(curr["feature"])
        thr = float(curr["threshold"])
        default_left = bool(curr.get("defaultLeft", True))
        parent_val = float(curr.get("nodeValue", 0.0))
        val = values[idx]
        go_left = default_left if math.isnan(val) else (val <= thr)
        nxt = curr["left"] if go_left else curr["right"]
        # 부모와 자식 노드 값 차이를 분기 피처 기여도로 누적
        child_val = float(nxt["leaf"]) if "leaf" in nxt else float(nxt.get("nodeValue", parent_val))
        contribs[idx] = contribs.get(idx, 0.0) + (child_val - parent_val)
        curr = nxt
    return float(curr["leaf"])

# 순수 JSON 트리 앙상블 모델 읽음과 해시 및 스키마 확인
def storedModel(path: Path, expected_sha256: str | None = None) -> dict[str, Any]:
    resolved = path.expanduser().resolve()
    # 기대 해시 지정 시 파일 해시 일치 확인
    if expected_sha256 is not None and fileDigest(resolved) != expected_sha256:
        raise ValueError("VERIFIER_MODEL_HASH_MISMATCH")
    model = json.loads(resolved.read_text(encoding="utf-8"))
    # 모델과 피처 스키마와 피처 이름과 트리 존재 확인
    if model.get("schemaVersion") != TREE_SCHEMA_VERSION:
        raise ValueError("VERIFIER_MODEL_SCHEMA_INVALID")
    if model.get("featureSchemaVersion") != FEATURE_SCHEMA_VERSION:
        raise ValueError("VERIFIER_FEATURE_SCHEMA_MISMATCH")
    if tuple(model.get("featureNames") or ()) != FEATURE_NAMES:
        raise ValueError("VERIFIER_FEATURE_NAMES_MISMATCH")
    if not isinstance(model.get("trees"), list) or not model["trees"]:
        raise ValueError("VERIFIER_TREES_REQUIRED")
    return model

# 순수 JSON 트리 앙상블 모델로 검토 점수와 상위 근거 피처 계산
def prediction(
    model: Mapping[str, Any],
    features: Mapping[str, float | None],
    *,
    top_k: int = 3,
) -> dict[str, Any]:
    # 결측과 비유한 값을 NaN으로 둔 피처 벡터 구성
    values = [
        math.nan if (v := features.get(name)) is None or not math.isfinite(v) else float(v)
        for name in FEATURE_NAMES
    ]
    # 트리별 출력 합산과 피처 기여도 누적
    base_score = float(model.get("baseScore", 0.0))
    lr = float(model.get("learningRate", 1.0))
    contribs: dict[int, float] = {}
    margin = base_score
    for tree in model["trees"]:
        margin += lr * leafValue(tree, values, contribs)
    # Platt 보정 확률과 운영 임계값 읽음
    platt_a = float(model.get("plattA", 1.0))
    platt_b = float(model.get("plattB", 0.0))
    prob = sigmoid(platt_a * margin + platt_b)
    threshold = float(model.get("threshold", 0.5))
    # 보정 기울기를 반영한 기여도 상위 근거 선별
    scaled = {
        idx: delta * lr * platt_a
        for idx, delta in contribs.items()
        if abs(delta) > 1e-9
    }
    ranked = sorted(scaled.items(), key=lambda item: abs(item[1]), reverse=True)[:top_k]
    reasons = [
        {
            "feature": FEATURE_NAMES[idx],
            "label": FEATURE_LABELS.get(FEATURE_NAMES[idx], FEATURE_NAMES[idx]),
            "value": None if math.isnan(values[idx]) else round(values[idx], 4),
            "contribution": round(delta, 4),
        }
        for idx, delta in ranked
    ]
    # 검토 점수와 게이트 통과 여부와 상위 근거 반환
    return {
        "reviewScore": round(prob, 4),
        "rawMargin": round(margin, 4),
        "passGate": prob >= threshold,
        "threshold": threshold,
        "topReasons": reasons,
    }

# LightGBM dump_model 트리를 순수 JSON 노드 구조로 변환
def lgbmNode(raw: Mapping[str, Any]) -> dict[str, Any]:
    # 리프는 값만 담고 내부 노드는 분할 정보와 자식 재귀 변환
    if "leaf_value" in raw:
        return {"leaf": round(float(raw["leaf_value"]), 6)}
    return {
        "feature": int(raw["split_feature"]),
        "threshold": round(float(raw["threshold"]), 6),
        "defaultLeft": bool(raw.get("default_left", True)),
        "nodeValue": round(float(raw.get("internal_value", 0.0)), 6),
        "left": lgbmNode(raw["left_child"]),
        "right": lgbmNode(raw["right_child"]),
    }

# 검증된 트리 앙상블을 순수 JSON 파일로 저장하고 SHA-256 해시 반환
def modelFile(
    path: Path,
    *,
    trees: Sequence[Mapping[str, Any]],
    base_score: float,
    learning_rate: float,
    threshold: float,
    platt_a: float = 1.0,
    platt_b: float = 0.0,
    backend: str = "numpy-gbdt",
    metrics: Mapping[str, Any] | None = None,
) -> str:
    # 스키마 판본과 보정 계수와 트리를 담은 모델 문서 구성
    payload = {
        "schemaVersion": TREE_SCHEMA_VERSION,
        "featureSchemaVersion": FEATURE_SCHEMA_VERSION,
        "backend": backend,
        "featureNames": list(FEATURE_NAMES),
        "baseScore": round(float(base_score), 6),
        "learningRate": round(float(learning_rate), 6),
        "plattA": round(float(platt_a), 6),
        "plattB": round(float(platt_b), 6),
        "threshold": round(float(threshold), 4),
        "trees": list(trees),
        "metrics": dict(metrics or {}),
    }
    # NaN 금지와 공백 없는 JSON 저장 뒤 파일 해시 반환
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False),
        encoding="utf-8",
    )
    return fileDigest(path)
