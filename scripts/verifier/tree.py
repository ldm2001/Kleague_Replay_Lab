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
def evalTree(
    node: Mapping[str, Any],
    values: Sequence[float],
    contribs: dict[int, float],
) -> float:
    curr = node
    while "leaf" not in curr:
        idx = int(curr["feature"])
        thr = float(curr["threshold"])
        default_left = bool(curr.get("defaultLeft", True))
        parent_val = float(curr.get("nodeValue", 0.0))
        val = values[idx]
        go_left = default_left if math.isnan(val) else (val <= thr)
        nxt = curr["left"] if go_left else curr["right"]
        child_val = float(nxt["leaf"]) if "leaf" in nxt else float(nxt.get("nodeValue", parent_val))
        contribs[idx] = contribs.get(idx, 0.0) + (child_val - parent_val)
        curr = nxt
    return float(curr["leaf"])

# 순수 JSON 트리 앙상블 모델 로드와 해시 및 스키마 검증
def loadModel(path: Path, expected_sha256: str | None = None) -> dict[str, Any]:
    resolved = path.expanduser().resolve()
    if expected_sha256 is not None and fileDigest(resolved) != expected_sha256:
        raise ValueError("VERIFIER_MODEL_HASH_MISMATCH")
    model = json.loads(resolved.read_text(encoding="utf-8"))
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
def predict(
    model: Mapping[str, Any],
    features: Mapping[str, float | None],
    *,
    top_k: int = 3,
) -> dict[str, Any]:
    values = [
        math.nan if (v := features.get(name)) is None or not math.isfinite(v) else float(v)
        for name in FEATURE_NAMES
    ]
    base_score = float(model.get("baseScore", 0.0))
    lr = float(model.get("learningRate", 1.0))
    contribs: dict[int, float] = {}
    margin = base_score
    for tree in model["trees"]:
        margin += lr * evalTree(tree, values, contribs)
    platt_a = float(model.get("plattA", 1.0))
    platt_b = float(model.get("plattB", 0.0))
    prob = sigmoid(platt_a * margin + platt_b)
    threshold = float(model.get("threshold", 0.5))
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
    return {
        "reviewScore": round(prob, 4),
        "rawMargin": round(margin, 4),
        "passGate": prob >= threshold,
        "threshold": threshold,
        "topReasons": reasons,
    }

# LightGBM dump_model 트리를 순수 JSON 노드 구조로 변환
def convertLgbmNode(raw: Mapping[str, Any]) -> dict[str, Any]:
    if "leaf_value" in raw:
        return {"leaf": round(float(raw["leaf_value"]), 6)}
    return {
        "feature": int(raw["split_feature"]),
        "threshold": round(float(raw["threshold"]), 6),
        "defaultLeft": bool(raw.get("default_left", True)),
        "nodeValue": round(float(raw.get("internal_value", 0.0)), 6),
        "left": convertLgbmNode(raw["left_child"]),
        "right": convertLgbmNode(raw["right_child"]),
    }

# 검증된 트리 앙상블을 순수 JSON 파일로 저장하고 SHA-256 해시 반환
def saveModel(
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
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False),
        encoding="utf-8",
    )
    return fileDigest(path)
