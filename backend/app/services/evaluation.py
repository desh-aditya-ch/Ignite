"""Evaluation metrics (blueprint p.17). Undefined ratios are reported as None (N/A), never invented."""
from __future__ import annotations

import numpy as np


def _ratio(a, b):
    return None if b == 0 else a / b


def pixel_metrics(pred_water: np.ndarray, ref_water: np.ndarray, valid: np.ndarray) -> dict:
    p, r = pred_water & valid, ref_water & valid
    tp = int((p & r).sum()); fp = int((p & ~r).sum()); fn = int((~p & r).sum())
    prec, rec = _ratio(tp, tp + fp), _ratio(tp, tp + fn)
    f1 = None if prec is None or rec is None or (prec + rec) == 0 else 2 * prec * rec / (prec + rec)
    return {"tp": tp, "fp": fp, "fn": fn, "precision": prec, "recall": rec, "f1": f1,
            "iou": _ratio(tp, tp + fp + fn), "valid_coverage": float(valid.mean())}


def _avg_ranks(values: list[float]) -> list[float]:
    order = sorted(range(len(values)), key=lambda i: values[i])
    ranks = [0.0] * len(values)
    i = 0
    while i < len(order):
        j = i
        while j + 1 < len(order) and values[order[j + 1]] == values[order[i]]:
            j += 1
        for k in range(i, j + 1):
            ranks[order[k]] = (i + j) / 2 + 1
        i = j + 1
    return ranks


def spearman(reference_order: list[str], predicted_order: list[str]) -> dict:
    """Tie-aware Spearman (Pearson on average ranks) over the zones present in both lists."""
    common = [z for z in reference_order if z in predicted_order]
    n = len(common)
    if n < 2:
        return {"n": n, "rho": None, "note": "need at least 2 common zones"}
    ref = _avg_ranks([reference_order.index(z) for z in common])
    pred = _avg_ranks([predicted_order.index(z) for z in common])
    a, b = np.array(ref), np.array(pred)
    if a.std() == 0 or b.std() == 0:
        return {"n": n, "rho": None, "note": "zero variance"}
    rho = float(np.corrcoef(a, b)[0, 1])
    d2 = float(((a - b) ** 2).sum())
    return {"n": n, "rho": round(rho, 4), "sum_d2": d2, "zones": common}


def top_k_overlap(reference_order: list[str], predicted_order: list[str], k: int) -> dict:
    ref, pred = set(reference_order[:k]), set(predicted_order[:k])
    return {"k": k, "overlap": len(ref & pred), "fraction": _ratio(len(ref & pred), k)}
