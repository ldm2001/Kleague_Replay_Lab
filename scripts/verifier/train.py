from __future__ import annotations
import argparse
from collections.abc import Mapping, Sequence
import importlib.util
import json
import math
from pathlib import Path
from typing import Any
import numpy as np
from scipy.optimize import minimize
from . import DEFAULT_DATA_DIR
from .features import FEATURE_LABELS, FEATURE_NAMES, featureVector
from .tree import convertLgbmNode, predict, saveModel, sigmoid

# 운영 승격 게이트 기준 상수 정의
GATE_MIN_MATCHES = 10
GATE_MIN_AUROC = 0.85
GATE_MAX_FPR = 0.15
GATE_MIN_RECALL = 0.80
GATE_MAX_ECE = 0.10

# 라벨과 관측 피처를 원본 해시 일치 검증과 함께 로드
def loadLabeledDataset(data_dir: Path) -> list[dict[str, Any]]:
    labels_dir = data_dir / "labels"
    matches_dir = data_dir / "matches"
    samples: list[dict[str, Any]] = []
    if not labels_dir.is_dir():
        return samples
    for label_file in sorted(labels_dir.glob("*.json")):
        doc = json.loads(label_file.read_text(encoding="utf-8"))
        match_id = str(doc.get("matchId") or label_file.stem)
        source_sha = str(doc.get("sourceSha256") or "")
        items = doc.get("items")
        if not isinstance(items, Mapping):
            continue
        obs_dir = matches_dir / match_id / "observations"
        for cid, rec in sorted(items.items()):
            if not isinstance(rec, Mapping):
                continue
            code = rec.get("label")
            if code not in ("INCIDENT_REVIEW", "CLEAN_PLAY"):
                continue
            obs_path = obs_dir / f"{cid}.json"
            if not obs_path.is_file():
                continue
            obs = json.loads(obs_path.read_text(encoding="utf-8"))
            if obs.get("sourceSha256") != source_sha:
                raise ValueError(f"SOURCE_HASH_MISMATCH:{match_id}:{cid}")
            feats = obs.get("features")
            if not isinstance(feats, Mapping):
                continue
            samples.append(
                {
                    "matchId": match_id,
                    "sourceSha256": source_sha,
                    "candidateId": cid,
                    "startMs": int(obs.get("startMs", 0)),
                    "endMs": int(obs.get("endMs", 0)),
                    "y": 1 if code == "INCIDENT_REVIEW" else 0,
                    "detailTag": rec.get("detailTag"),
                    "features": feats,
                    "vector": featureVector(feats),
                }
            )
    return samples

# 원본 경기 해시 기준 데이터 누수 없는 교차검증 폴드 생성
def groupFolds(
    groups: Sequence[str],
    *,
    max_folds: int = 5,
    allow_single_match: bool = False,
) -> list[tuple[np.ndarray, np.ndarray]]:
    unique_groups = sorted(set(groups))
    n_groups = len(unique_groups)
    n_samples = len(groups)
    if n_groups < 2:
        if not allow_single_match:
            raise ValueError("MULTI_MATCH_REQUIRED_FOR_LOMO_CV")
        # 단일 경기 E2E 스모크 테스트용 3-폴드 시간순 분할
        k = min(3, max(2, n_samples // 4))
        idx = np.arange(n_samples)
        folds: list[tuple[np.ndarray, np.ndarray]] = []
        for f in range(k):
            val = idx[f::k]
            trn = np.setdiff1d(idx, val)
            if len(trn) > 0 and len(val) > 0:
                folds.append((trn, val))
        return folds
    # 15경기 미만은 완전 LOMO-CV 15경기 이상은 최대 5-폴드 그룹 분할
    k = n_groups if n_groups < 15 else min(max_folds, n_groups)
    group_to_fold = {g: i % k for i, g in enumerate(unique_groups)}
    fold_ids = np.array([group_to_fold[g] for g in groups], dtype=int)
    result: list[tuple[np.ndarray, np.ndarray]] = []
    for f in range(k):
        val = np.where(fold_ids == f)[0]
        trn = np.where(fold_ids != f)[0]
        if len(trn) > 0 and len(val) > 0:
            result.append((trn, val))
    return result

# 순위 기반 정확한 AUROC 계산
def computeAuroc(y_true: np.ndarray, scores: np.ndarray) -> float:
    pos = scores[y_true == 1]
    neg = scores[y_true == 0]
    if len(pos) == 0 or len(neg) == 0:
        return math.nan
    diff = pos[:, None] - neg[None, :]
    wins = float(np.sum(diff > 0) + 0.5 * np.sum(diff == 0))
    return wins / float(len(pos) * len(neg))

# 기대 보정 오차(ECE) 계산
def computeEce(y_true: np.ndarray, probs: np.ndarray, bins: int = 8) -> float:
    edges = np.linspace(0.0, 1.0, bins + 1)
    ece = 0.0
    n = max(1, len(y_true))
    for i in range(bins):
        lo, hi = edges[i], edges[i + 1]
        mask = (probs >= lo) & (probs <= hi if i == bins - 1 else probs < hi)
        cnt = int(np.sum(mask))
        if cnt == 0:
            continue
        acc = float(np.mean(y_true[mask]))
        conf = float(np.mean(probs[mask]))
        ece += (cnt / n) * abs(acc - conf)
    return ece

# 목표 오탐률 이하에서 재현율을 최대화하는 운영 임계값 선택
def chooseThreshold(
    y_true: np.ndarray,
    probs: np.ndarray,
    *,
    max_fpr: float = GATE_MAX_FPR,
) -> float:
    candidates = sorted(set(np.round(probs, 4).tolist() + [0.5]))
    best_thr = 0.5
    best_key = (-1.0, -1.0)
    n_pos = max(1, int(np.sum(y_true == 1)))
    n_neg = max(1, int(np.sum(y_true == 0)))
    for thr in candidates:
        pred = (probs >= thr).astype(int)
        tp = int(np.sum((pred == 1) & (y_true == 1)))
        fp = int(np.sum((pred == 1) & (y_true == 0)))
        recall = tp / n_pos
        fpr = fp / n_neg
        feasible = 1.0 if fpr <= max_fpr else 0.0
        key = (feasible, recall - 0.5 * fpr)
        if key > best_key:
            best_key = key
            best_thr = float(thr)
    return best_thr

# 예측 확률과 정답으로 종합 분류 지표 계산
def evaluateScores(
    y_true: np.ndarray,
    probs: np.ndarray,
    *,
    threshold: float | None = None,
) -> dict[str, Any]:
    thr = chooseThreshold(y_true, probs) if threshold is None else float(threshold)
    pred = (probs >= thr).astype(int)
    tp = int(np.sum((pred == 1) & (y_true == 1)))
    fp = int(np.sum((pred == 1) & (y_true == 0)))
    tn = int(np.sum((pred == 0) & (y_true == 0)))
    fn = int(np.sum((pred == 0) & (y_true == 1)))
    recall = tp / max(1, tp + fn)
    fpr = fp / max(1, fp + tn)
    precision = tp / max(1, tp + fp)
    f1 = (2.0 * precision * recall / (precision + recall)) if (precision + recall) > 0 else 0.0
    auroc = computeAuroc(y_true, probs)
    ece = computeEce(y_true, probs)
    return {
        "threshold": round(thr, 4),
        "auroc": None if math.isnan(auroc) else round(auroc, 4),
        "recall": round(recall, 4),
        "fpr": round(fpr, 4),
        "precision": round(precision, 4),
        "f1": round(f1, 4),
        "ece": round(ece, 4),
        "tp": tp,
        "fp": fp,
        "tn": tn,
        "fn": fn,
    }

# 현재 수작업 규칙 기준선 예측 점수 계산
def ruleBaseline(samples: Sequence[Mapping[str, Any]]) -> np.ndarray:
    scores = np.zeros(len(samples), dtype=float)
    for i, item in enumerate(samples):
        f = item["features"]
        close_f = float(f.get("close_frames") or 0.0)
        min_p = f.get("min_pitch_m")
        whistle = float(f.get("has_whistle") or 0.0)
        pitch_ok = min_p is None or float(min_p) <= 2.2
        if whistle >= 0.5:
            scores[i] = 0.85
        elif close_f >= 2.0 and pitch_ok:
            scores[i] = 0.70
        else:
            scores[i] = 0.15
    return scores

# 결측 지시자와 표준화 전처리기 학습 및 변환
def fitStandardizer(X: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    med = np.zeros(X.shape[1], dtype=np.float64)
    for col in range(X.shape[1]):
        valid = X[:, col]
        valid = valid[np.isfinite(valid)]
        if len(valid) > 0:
            med[col] = float(np.median(valid))
    filled = np.where(np.isnan(X), med[None, :], X)
    std = np.std(filled, axis=0)
    std = np.where(std > 1e-6, std, 1.0)
    return med, std

# 표준화 수치와 결측 여부 이진 지시자 결합
def transformLinear(X: np.ndarray, med: np.ndarray, std: np.ndarray) -> np.ndarray:
    missing = np.isnan(X).astype(np.float64)
    filled = np.where(np.isnan(X), med[None, :], X)
    normed = np.clip((filled - med[None, :]) / std[None, :], -6.0, 6.0)
    return np.hstack([normed, missing])

# L2 정칙화 로지스틱 회귀 학습과 확률 예측
def fitPredictLogreg(
    X_tr: np.ndarray,
    y_tr: np.ndarray,
    X_va: np.ndarray,
    *,
    reg: float = 2.0,
) -> np.ndarray:
    med, std = fitStandardizer(X_tr)
    Z_tr = transformLinear(X_tr, med, std)
    Z_va = transformLinear(X_va, med, std)
    n_pos = max(1.0, float(np.sum(y_tr == 1)))
    n_neg = max(1.0, float(np.sum(y_tr == 0)))
    w_s = np.where(y_tr == 1, 0.5 * len(y_tr) / n_pos, 0.5 * len(y_tr) / n_neg)
    d = Z_tr.shape[1]

    def lossGrad(params: np.ndarray) -> tuple[float, np.ndarray]:
        w, b = params[:d], params[d]
        logits = Z_tr @ w + b
        probs = 1.0 / (1.0 + np.exp(-np.clip(logits, -30.0, 30.0)))
        loss_vec = np.logaddexp(0.0, logits) - y_tr * logits
        loss = float(np.mean(w_s * loss_vec)) + 0.5 * reg * float(np.dot(w, w)) / len(y_tr)
        diff = w_s * (probs - y_tr) / len(y_tr)
        gw = Z_tr.T @ diff + reg * w / len(y_tr)
        gb = float(np.sum(diff))
        return loss, np.append(gw, gb)

    res = minimize(lossGrad, np.zeros(d + 1), jac=True, method="L-BFGS-B")
    w, b = res.x[:d], res.x[d]
    logits_va = Z_va @ w + b
    return 1.0 / (1.0 + np.exp(-np.clip(logits_va, -30.0, 30.0)))

# 단일 정칙화 뉴턴 의사결정 트리 재귀 적합 (결측치 최적 좌우 분기 지원)
def buildNewtonTree(
    X: np.ndarray,
    g: np.ndarray,
    h: np.ndarray,
    indices: np.ndarray,
    feat_subset: np.ndarray,
    *,
    depth: int,
    max_depth: int,
    min_child_weight: float,
    reg_lambda: float,
    min_gain: float = 0.05,
) -> dict[str, Any]:
    G = float(np.sum(g[indices]))
    H = float(np.sum(h[indices]))
    leaf_val = -G / (H + reg_lambda)
    if depth >= max_depth or len(indices) < 6 or H < 2.0 * min_child_weight:
        return {"leaf": round(leaf_val, 6)}

    parent_score = (G * G) / (H + reg_lambda)
    best_gain = min_gain
    best_split: tuple[int, float, bool, np.ndarray, np.ndarray] | None = None

    for f_idx in feat_subset:
        col = X[indices, f_idx]
        nan_mask = np.isnan(col)
        valid_mask = ~nan_mask
        valid_idx = indices[valid_mask]
        if len(valid_idx) < 4:
            continue
        nan_idx = indices[nan_mask]
        g_nan = float(np.sum(g[nan_idx])) if len(nan_idx) > 0 else 0.0
        h_nan = float(np.sum(h[nan_idx])) if len(nan_idx) > 0 else 0.0

        vals = col[valid_mask]
        order = np.argsort(vals)
        s_vals = vals[order]
        s_idx = valid_idx[order]
        s_g = g[s_idx]
        s_h = h[s_idx]
        cg = np.cumsum(s_g)
        ch = np.cumsum(s_h)
        tot_g_valid = float(cg[-1])
        tot_h_valid = float(ch[-1])

        # 값이 바뀌는 지점만 분할 후보로 검사
        change = np.where(s_vals[:-1] < s_vals[1:])[0]
        if len(change) == 0:
            continue
        if len(change) > 24:
            pick = np.linspace(0, len(change) - 1, 24).round().astype(int)
            change = change[pick]

        for pos in change:
            gl_base = float(cg[pos])
            hl_base = float(ch[pos])
            gr_base = tot_g_valid - gl_base
            hr_base = tot_h_valid - hl_base
            for default_left in (True, False):
                if len(nan_idx) == 0 and not default_left:
                    continue
                gl = gl_base + (g_nan if default_left else 0.0)
                hl = hl_base + (h_nan if default_left else 0.0)
                gr = gr_base + (0.0 if default_left else g_nan)
                hr = hr_base + (0.0 if default_left else h_nan)
                if hl < min_child_weight or hr < min_child_weight:
                    continue
                gain = 0.5 * ((gl * gl) / (hl + reg_lambda) + (gr * gr) / (hr + reg_lambda) - parent_score)
                if gain > best_gain:
                    best_gain = gain
                    thr = 0.5 * (float(s_vals[pos]) + float(s_vals[pos + 1]))
                    left_idx = np.concatenate([s_idx[: pos + 1], nan_idx]) if default_left else s_idx[: pos + 1]
                    right_idx = s_idx[pos + 1 :] if default_left else np.concatenate([s_idx[pos + 1 :], nan_idx])
                    best_split = (int(f_idx), thr, default_left, left_idx, right_idx)

    if best_split is None:
        return {"leaf": round(leaf_val, 6)}

    f_idx, thr, default_left, left_idx, right_idx = best_split
    return {
        "feature": f_idx,
        "threshold": round(thr, 6),
        "defaultLeft": default_left,
        "nodeValue": round(leaf_val, 6),
        "left": buildNewtonTree(
            X, g, h, left_idx, feat_subset,
            depth=depth + 1, max_depth=max_depth,
            min_child_weight=min_child_weight, reg_lambda=reg_lambda, min_gain=min_gain,
        ),
        "right": buildNewtonTree(
            X, g, h, right_idx, feat_subset,
            depth=depth + 1, max_depth=max_depth,
            min_child_weight=min_child_weight, reg_lambda=reg_lambda, min_gain=min_gain,
        ),
    }

# 순수 트리 배열로 행렬 로짓 예측 계산
def predictTreesMargin(
    trees: Sequence[Mapping[str, Any]],
    base_score: float,
    learning_rate: float,
    X: np.ndarray,
) -> np.ndarray:
    out = np.full(X.shape[0], base_score, dtype=np.float64)
    for tree in trees:
        for i in range(X.shape[0]):
            curr = tree
            row = X[i]
            while "leaf" not in curr:
                val = row[int(curr["feature"])]
                go_left = bool(curr.get("defaultLeft", True)) if math.isnan(val) else (val <= float(curr["threshold"]))
                curr = curr["left"] if go_left else curr["right"]
            out[i] += learning_rate * float(curr["leaf"])
    return out

# 순수 NumPy 정칙화 GBDT 모델 학습
def fitNumpyGbdt(
    X_tr: np.ndarray,
    y_tr: np.ndarray,
    *,
    n_trees: int = 50,
    learning_rate: float = 0.08,
    max_depth: int = 3,
    min_child_weight: float = 3.0,
    reg_lambda: float = 5.0,
    colsample: float = 0.7,
    subsample: float = 0.8,
    seed: int = 42,
) -> tuple[list[dict[str, Any]], float, float]:
    rng = np.random.default_rng(seed)
    n, d = X_tr.shape
    n_pos = max(1.0, float(np.sum(y_tr == 1)))
    n_neg = max(1.0, float(np.sum(y_tr == 0)))
    sample_w = np.where(y_tr == 1, 0.5 * n / n_pos, 0.5 * n / n_neg)
    pos_rate = np.clip(float(np.sum(sample_w * y_tr) / np.sum(sample_w)), 1e-4, 1.0 - 1e-4)
    base_score = float(math.log(pos_rate / (1.0 - pos_rate)))
    margin = np.full(n, base_score, dtype=np.float64)
    trees: list[dict[str, Any]] = []
    sub_n = max(4, int(round(n * subsample)))
    col_n = max(4, int(round(d * colsample)))
    eff_min_w = min(min_child_weight, max(1.0, n / 12.0))

    for _ in range(n_trees):
        probs = 1.0 / (1.0 + np.exp(-np.clip(margin, -30.0, 30.0)))
        g = sample_w * (probs - y_tr)
        h = sample_w * np.maximum(probs * (1.0 - probs), 1e-4)
        row_sub = rng.choice(n, size=sub_n, replace=False) if sub_n < n else np.arange(n)
        feat_sub = rng.choice(d, size=col_n, replace=False) if col_n < d else np.arange(d)
        tree = buildNewtonTree(
            X_tr, g, h, row_sub, feat_sub,
            depth=0, max_depth=max_depth,
            min_child_weight=eff_min_w, reg_lambda=reg_lambda,
        )
        trees.append(tree)
        margin = margin + learning_rate * (predictTreesMargin([tree], 0.0, 1.0, X_tr))
    return trees, base_score, learning_rate

# LightGBM 설치 시 공식 백엔드로 학습하고 순수 JSON 트리로 변환
def fitLightgbm(
    X_tr: np.ndarray,
    y_tr: np.ndarray,
    *,
    n_trees: int = 60,
    learning_rate: float = 0.06,
    max_depth: int = 3,
    seed: int = 42,
) -> tuple[list[dict[str, Any]], float, float]:
    import lightgbm as lgb

    n_pos = max(1.0, float(np.sum(y_tr == 1)))
    n_neg = max(1.0, float(np.sum(y_tr == 0)))
    clf = lgb.LGBMClassifier(
        n_estimators=n_trees,
        learning_rate=learning_rate,
        max_depth=max_depth,
        num_leaves=7,
        min_child_samples=max(5, min(15, len(y_tr) // 10)),
        subsample=0.8,
        subsample_freq=1,
        colsample_bytree=0.7,
        reg_lambda=5.0,
        scale_pos_weight=n_neg / n_pos,
        random_state=seed,
        verbose=-1,
    )
    clf.fit(X_tr, y_tr)
    dumped = clf.booster_.dump_model()
    trees = [convertLgbmNode(item["tree_structure"]) for item in dumped["tree_info"]]
    # LightGBM dump_model leaf_value에 학습률이 이미 곱해져 있어 learning_rate=1.0 사용
    return trees, 0.0, 1.0

# 경량 2층 PyTorch MLP 학습과 확률 예측
def fitPredictMlp(
    X_tr: np.ndarray,
    y_tr: np.ndarray,
    X_va: np.ndarray,
    *,
    seed: int = 42,
) -> np.ndarray:
    import torch
    import torch.nn as nn

    torch.manual_seed(seed)
    med, std = fitStandardizer(X_tr)
    Z_tr = torch.tensor(transformLinear(X_tr, med, std), dtype=torch.float32)
    Z_va = torch.tensor(transformLinear(X_va, med, std), dtype=torch.float32)
    y_t = torch.tensor(y_tr, dtype=torch.float32)
    n_pos = max(1.0, float(np.sum(y_tr == 1)))
    n_neg = max(1.0, float(np.sum(y_tr == 0)))

    net = nn.Sequential(
        nn.Linear(Z_tr.shape[1], 32),
        nn.ReLU(),
        nn.Dropout(0.3),
        nn.Linear(32, 1),
    )
    opt = torch.optim.AdamW(net.parameters(), lr=3e-3, weight_decay=1e-2)
    loss_fn = nn.BCEWithLogitsLoss(pos_weight=torch.tensor([n_neg / n_pos]))
    net.train()
    for _ in range(180):
        opt.zero_grad()
        out = net(Z_tr).squeeze(-1)
        loss = loss_fn(out, y_t)
        loss.backward()
        opt.step()
    net.eval()
    with torch.no_grad():
        logits = net(Z_va).squeeze(-1).numpy()
    return 1.0 / (1.0 + np.exp(-np.clip(logits, -30.0, 30.0)))

# Out-of-Fold 로짓에 Platt 확률 보정 파라미터 적합
def fitPlatt(margins: np.ndarray, y_true: np.ndarray) -> tuple[float, float]:
    def obj(params: np.ndarray) -> float:
        a, b = params[0], params[1]
        z = np.clip(a * margins + b, -30.0, 30.0)
        loss = float(np.mean(np.logaddexp(0.0, z) - y_true * z))
        return loss + 1e-2 * float((a - 1.0) ** 2 + b * b)

    res = minimize(obj, np.array([1.0, 0.0]), method="BFGS")
    a = max(0.1, float(res.x[0]))
    b = float(res.x[1])
    return a, b

# 트리 앙상블 내 피처 분할 빈도 기반 전역 중요도 요약
def treeImportances(trees: Sequence[Mapping[str, Any]], top_k: int = 10) -> list[dict[str, Any]]:
    counts: dict[int, int] = {}

    def walk(node: Mapping[str, Any]) -> None:
        if "leaf" in node:
            return
        idx = int(node["feature"])
        counts[idx] = counts.get(idx, 0) + 1
        walk(node["left"])
        walk(node["right"])

    for t in trees:
        walk(t)
    total = max(1, sum(counts.values()))
    ranked = sorted(counts.items(), key=lambda item: item[1], reverse=True)[:top_k]
    return [
        {
            "feature": FEATURE_NAMES[idx],
            "label": FEATURE_LABELS.get(FEATURE_NAMES[idx], FEATURE_NAMES[idx]),
            "splits": cnt,
            "share": round(cnt / total, 4),
        }
        for idx, cnt in ranked
    ]

# 전체 LOMO-CV 비교 학습·승격 게이트 평가·순수 JSON 모델 내보내기 실행
def runTraining(
    data_dir: Path,
    *,
    backend: str = "auto",
    output_model: Path | None = None,
    allow_single_match: bool = False,
    seed: int = 42,
) -> dict[str, Any]:
    samples = loadLabeledDataset(data_dir)
    if len(samples) < 6:
        raise ValueError(f"INSUFFICIENT_LABELED_SAMPLES:{len(samples)}")
    y = np.array([s["y"] for s in samples], dtype=int)
    if int(np.sum(y == 1)) < 2 or int(np.sum(y == 0)) < 2:
        raise ValueError("BOTH_CLASSES_REQUIRED")
    X = np.array([s["vector"] for s in samples], dtype=np.float64)
    groups = [str(s["sourceSha256"]) for s in samples]
    n_matches = len(set(groups))
    folds = groupFolds(groups, allow_single_match=allow_single_match)

    use_lgbm = (
        backend == "lightgbm"
        or (backend == "auto" and importlib.util.find_spec("lightgbm") is not None)
    )
    gbdt_name = "lightgbm" if use_lgbm else "numpy-gbdt"

    oof_logreg = np.zeros(len(samples), dtype=np.float64)
    oof_gbdt_margin = np.zeros(len(samples), dtype=np.float64)
    oof_mlp = np.zeros(len(samples), dtype=np.float64)
    has_torch = importlib.util.find_spec("torch") is not None

    for fold_idx, (tr, va) in enumerate(folds):
        if len(set(y[tr].tolist())) < 2:
            oof_logreg[va] = float(np.mean(y[tr]))
            oof_gbdt_margin[va] = 0.0
            oof_mlp[va] = float(np.mean(y[tr]))
            continue
        oof_logreg[va] = fitPredictLogreg(X[tr], y[tr], X[va])
        if use_lgbm:
            trees, base, lr = fitLightgbm(X[tr], y[tr], seed=seed + fold_idx)
        else:
            trees, base, lr = fitNumpyGbdt(X[tr], y[tr], seed=seed + fold_idx)
        oof_gbdt_margin[va] = predictTreesMargin(trees, base, lr, X[va])
        if has_torch:
            oof_mlp[va] = fitPredictMlp(X[tr], y[tr], X[va], seed=seed + fold_idx)

    platt_a, platt_b = fitPlatt(oof_gbdt_margin, y)
    oof_gbdt_prob = np.array([sigmoid(platt_a * m + platt_b) for m in oof_gbdt_margin], dtype=np.float64)
    base_scores = ruleBaseline(samples)

    metrics = {
        "rule_baseline": evaluateScores(y, base_scores, threshold=0.5),
        "logreg": evaluateScores(y, oof_logreg),
        gbdt_name: evaluateScores(y, oof_gbdt_prob),
    }
    if has_torch:
        metrics["mlp"] = evaluateScores(y, oof_mlp)

    gbdt_m = metrics[gbdt_name]
    gate = {
        "matchesOk": n_matches >= GATE_MIN_MATCHES,
        "aurocOk": (gbdt_m["auroc"] or 0.0) >= GATE_MIN_AUROC,
        "fprOk": gbdt_m["fpr"] <= GATE_MAX_FPR,
        "recallOk": gbdt_m["recall"] >= GATE_MIN_RECALL,
        "eceOk": gbdt_m["ece"] <= GATE_MAX_ECE,
    }
    gate["passed"] = all(gate.values())

    # 세부 태그별 오분류 집계
    thr = float(gbdt_m["threshold"])
    tag_stats: dict[str, dict[str, int]] = {}
    for i, item in enumerate(samples):
        tag = str(item.get("detailTag") or "UNTAGGED")
        st = tag_stats.setdefault(tag, {"total": 0, "correct": 0})
        st["total"] += 1
        pred_i = 1 if oof_gbdt_prob[i] >= thr else 0
        if pred_i == item["y"]:
            st["correct"] += 1

    # 전체 라벨 데이터로 최종 내보내기 트리 학습
    if use_lgbm:
        full_trees, full_base, full_lr = fitLightgbm(X, y, seed=seed)
    else:
        full_trees, full_base, full_lr = fitNumpyGbdt(X, y, seed=seed)

    model_path = output_model or (data_dir / "models" / "incident-verifier-v1.json")
    model_sha = saveModel(
        model_path,
        trees=full_trees,
        base_score=full_base,
        learning_rate=full_lr,
        threshold=thr,
        platt_a=platt_a,
        platt_b=platt_b,
        backend=gbdt_name,
        metrics={"oof": gbdt_m, "gate": gate, "matches": n_matches, "samples": len(samples)},
    )

    # 순수 추론기(tree.py) 정합성 자가 검증
    saved_model = json.loads(model_path.read_text(encoding="utf-8"))
    check_pred = predict(saved_model, samples[0]["features"])
    full_m0 = float(predictTreesMargin(full_trees, full_base, full_lr, X[:1])[0])
    expected_p0 = round(sigmoid(platt_a * full_m0 + platt_b), 4)
    if abs(check_pred["reviewScore"] - expected_p0) > 1e-3:
        raise RuntimeError("EXPORT_INFERENCE_PARITY_FAILED")

    report = {
        "dataDir": str(data_dir),
        "matches": n_matches,
        "folds": len(folds),
        "singleMatchDryRun": n_matches < 2,
        "samples": len(samples),
        "positives": int(np.sum(y == 1)),
        "negatives": int(np.sum(y == 0)),
        "backend": gbdt_name,
        "metrics": metrics,
        "promotionGate": gate,
        "topFeatures": treeImportances(full_trees, top_k=10),
        "tagBreakdown": tag_stats,
        "modelPath": str(model_path),
        "modelSha256": model_sha,
        "modelBytes": model_path.stat().st_size,
    }
    report_path = data_dir / "models" / "lomo_eval_report.json"
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return report

# 명령행 진입점 실행
def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Train and evaluate Replay Lab 2nd-stage verifier with LOMO-CV")
    parser.add_argument("--data-dir", type=Path, default=DEFAULT_DATA_DIR, help="External dataset directory")
    parser.add_argument("--backend", choices=("auto", "numpy-gbdt", "lightgbm"), default="auto")
    parser.add_argument("--output-model", type=Path, default=None, help="Output JSON tree model path")
    parser.add_argument("--dry-run-single-match", action="store_true", help="Allow 1-match E2E smoke test")
    args = parser.parse_args(argv)
    report = runTraining(
        args.data_dir.expanduser().resolve(),
        backend=args.backend,
        output_model=args.output_model,
        allow_single_match=args.dry_run_single_match,
    )
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
