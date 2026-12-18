"""Exact, vectorized VUS-PR / VUS-ROC compatible with TSB-AD official code.

This module reimplements ``RangeAUC_volume_opt`` from
``TSB_AD/evaluation/basic_metrics.py`` without per-threshold Python scans.
The algebra is identical: inside original anomaly ranges the label is forced
to 1, outside them the extended label is multiplied by the binary prediction,
and the range curves are swept over the same 250 quantile thresholds and all
sliding windows from 0 to windowSize. It is verified against the official
implementation to floating-point tolerance by ``evaluate.py --verify``.
"""
from __future__ import annotations

import numpy as np


def ranges_from_binary(label: np.ndarray) -> list[tuple[int, int]]:
    arr = np.asarray(label, dtype=int)
    diff = np.diff(np.r_[0, arr, 0])
    starts = np.where(diff == 1)[0]
    ends = np.where(diff == -1)[0] - 1
    return list(zip(starts.tolist(), ends.tolist()))


def new_sequence(seq: list[tuple[int, int]], n: int, window: int) -> list[tuple[int, int]]:
    if not seq:
        return []
    half = window // 2
    start = max(seq[0][0] - half, 0)
    out: list[tuple[int, int]] = []
    for i in range(len(seq) - 1):
        if seq[i][1] + half < seq[i + 1][0] - half:
            out.append((start, seq[i][1] + half))
            start = seq[i + 1][0] - half
    out.append((start, min(seq[-1][1] + half, n - 1)))
    return out


def fast_vus(labels, score, window_size: int, thre: int = 250) -> tuple[float, float]:
    """Return ``(average_vus_roc, average_vus_pr)`` matching TSB-AD."""
    label = np.asarray(labels, dtype=int)
    score = np.asarray(score, dtype=float)
    n = len(score)
    seq = ranges_from_binary(label)
    if not seq or n == 0:
        return 0.0, 0.0
    positive = int(label.sum())
    score_sorted = -np.sort(-score)
    idxs = np.linspace(0, n - 1, thre).astype(int)
    thresholds = score_sorted[idxs]
    pred_counts = np.searchsorted(-score_sorted, -thresholds, side='right')

    seq_mask = np.zeros(n, dtype=bool)
    for s, e in seq:
        seq_mask[s : e + 1] = True
    seq_scores = np.sort(score[seq_mask])
    pred_seq = np.array(
        [len(seq_scores) - np.searchsorted(seq_scores, t, side='left') for t in thresholds],
        dtype=int,
    )

    auc_sum = 0.0
    ap_sum = 0.0
    for window in range(window_size + 1):
        half = window // 2
        if half > 0:
            idx_parts: list[np.ndarray] = []
            weight_parts: list[np.ndarray] = []
            for s, e in seq:
                if e + 1 < n:
                    x = np.arange(e + 1, min(e + half + 1, n))
                    if len(x):
                        idx_parts.append(x)
                        weight_parts.append(np.sqrt(np.maximum(0.0, 1 - (x - e) / window)))
                if s > 0:
                    x = np.arange(max(s - half, 0), s)
                    if len(x):
                        idx_parts.append(x)
                        weight_parts.append(np.sqrt(np.maximum(0.0, 1 - (s - x) / window)))
            shell_sum = np.zeros(thre, dtype=float)
            if idx_parts:
                idx = np.concatenate(idx_parts)
                weights = np.concatenate(weight_parts)
                keep = ~seq_mask[idx]
                idx = idx[keep]
                weights = weights[keep]
                if len(idx):
                    uniq, inv = np.unique(idx, return_inverse=True)
                    acc = np.zeros(len(uniq), dtype=float)
                    np.add.at(acc, inv, weights)
                    acc = np.minimum(1.0, acc)
                    shell_scores = score[uniq]
                    order = np.argsort(-shell_scores, kind='stable')
                    shell_scores = shell_scores[order]
                    acc = acc[order]
                    prefix = np.r_[0.0, np.cumsum(acc)]
                    pos = np.searchsorted(-shell_scores, -thresholds, side='right')
                    shell_sum = prefix[pos]
        else:
            shell_sum = np.zeros(thre, dtype=float)

        tp = pred_seq.astype(float) + shell_sum
        n_labels = positive + shell_sum
        extended_segments = new_sequence(seq, n, window)
        segment_max = np.sort(
            np.asarray([score[s : e + 1].max() for s, e in extended_segments], dtype=float)
        )
        existence = np.array(
            [len(segment_max) - np.searchsorted(segment_max, t, side='left') for t in thresholds],
            dtype=float,
        )
        existence_ratio = existence / len(extended_segments)
        p_new = (positive + n_labels) / 2.0
        recall = np.minimum(tp / p_new, 1.0)
        tpr_vals = recall * existence_ratio
        fpr_vals = (pred_counts - tp) / (n - p_new)
        precision_vals = tp / pred_counts

        tpr = np.empty(thre + 2, dtype=float)
        fpr = np.empty(thre + 2, dtype=float)
        precision = np.empty(thre + 1, dtype=float)
        tpr[0] = 0.0
        fpr[0] = 0.0
        precision[0] = 1.0
        tpr[1 : thre + 1] = tpr_vals
        fpr[1 : thre + 1] = fpr_vals
        precision[1:] = precision_vals
        tpr[thre + 1] = 1.0
        fpr[thre + 1] = 1.0

        width = fpr[1:] - fpr[:-1]
        height = (tpr[1:] + tpr[:-1]) / 2
        auc_sum += float(np.dot(width, height))
        ap_sum += float(np.dot(tpr[1:-1] - tpr[:-2], precision[1:]))

    return auc_sum / (window_size + 1), ap_sum / (window_size + 1)
