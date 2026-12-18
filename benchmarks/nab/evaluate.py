#!/usr/bin/env python3
"""Evaluate NAB result JSON against the official Numenta scorer and AP/AUC/F1.

Usage:
  python3 benchmarks/nab/evaluate.py \
    --results nab-results.json \
    --nab-dir /path/to/NAB \
    --score percentile

The official NAB score requires the NAB repository (labels/config/nab package)
and Python packages numpy, pandas, scikit-learn. Only the causal percentile
output is used for the official score; raw scores are still reported for AP.
"""
import argparse
import json
import os
import sys

import numpy as np
import pandas as pd
from sklearn.metrics import average_precision_score, roc_auc_score


def ranges(binary):
    arr = np.asarray(binary, dtype=int)
    diff = np.diff(np.r_[0, arr, 0])
    return list(zip(np.where(diff == 1)[0], np.where(diff == -1)[0] - 1))


def range_recall(all_true, pred, alpha):
    true_ranges = ranges(all_true)
    if not true_ranges:
        return 0.0
    pred_ranges = ranges(pred)
    existence = sum(1 for start, end in true_ranges if pred[start : end + 1].any())
    overlap = 0.0
    for start, end in true_ranges:
        cover = pred[start : end + 1].mean()
        fragments = max(1, sum(1 for a, b in pred_ranges if not (b < start or a > end)))
        overlap += cover / fragments
    return (alpha * existence + (1 - alpha) * overlap) / len(true_ranges)


def range_f1(y_true, pred):
    recall = range_recall(y_true, pred, 0.2)
    precision = range_recall(pred, y_true, 0.0)
    return 0.0 if recall + precision == 0 else 2 * recall * precision / (recall + precision)


def point_adjust(y_true, pred):
    adjusted = pred.copy()
    for start, end in ranges(y_true):
        if pred[start : end + 1].any():
            adjusted[start : end + 1] = 1
    return adjusted


def self_metrics(y_true, scores):
    y_true = np.asarray(y_true, dtype=int)
    scores = np.asarray(scores, dtype=float)
    positive = y_true.sum()
    if positive == 0 or positive == len(y_true):
        return None
    ap = average_precision_score(y_true, scores)
    auc = roc_auc_score(y_true, scores)
    thresholds = np.unique(np.quantile(scores, np.linspace(0.5, 1.0, 50)))
    best_f1 = best_rf1 = best_pa = 0.0
    for threshold in thresholds:
        pred = (scores > threshold).astype(int)
        tp = int((pred & y_true).sum())
        fp = int((pred & (1 - y_true)).sum())
        fn = positive - tp
        if tp + fp == 0:
            continue
        precision = tp / (tp + fp)
        recall = tp / positive
        f1 = 0.0 if precision + recall == 0 else 2 * precision * recall / (precision + recall)
        best_f1 = max(best_f1, f1)
        best_rf1 = max(best_rf1, range_f1(y_true, pred))
        adjusted = point_adjust(y_true, pred)
        tp2 = int((adjusted & y_true).sum())
        fp2 = int((adjusted & (1 - y_true)).sum())
        precision2 = tp2 / (tp2 + fp2) if tp2 + fp2 else 0.0
        recall2 = tp2 / positive
        pa = 0.0 if precision2 + recall2 == 0 else 2 * precision2 * recall2 / (precision2 + recall2)
        best_pa = max(best_pa, pa)
    return dict(ap=ap, auc=auc, f1=best_f1, rf1=best_rf1, pa=best_pa)


def label_window_index(timestamps, start, end):
    ts = pd.to_datetime(timestamps)
    return (ts >= pd.Timestamp(start)) & (ts <= pd.Timestamp(end))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--results', required=True)
    parser.add_argument('--nab-dir', default=os.environ.get('NAB_DIR', 'NAB'))
    parser.add_argument('--score', choices=['percentile', 'score'], default='percentile')
    parser.add_argument('--fast', action='store_true', help='Skip F1/RF1/PA-F1 sweep')
    args = parser.parse_args()

    nab_dir = os.path.abspath(args.nab_dir)
    sys.path.insert(0, nab_dir)
    from nab.sweeper import Sweeper  # noqa: E402

    with open(os.path.join(nab_dir, 'labels', 'combined_windows.json')) as handle:
        windows = json.load(handle)
    with open(os.path.join(nab_dir, 'config', 'profiles.json')) as handle:
        profiles = json.load(handle)
    with open(args.results) as handle:
        results = json.load(handle)

    sweepers = {
        name: Sweeper(probationPercent=0.15, costMatrix=profile['CostMatrix'])
        for name, profile in profiles.items()
    }
    official_points = {name: [] for name in sweepers}
    rows = []

    for rel in sorted(windows):
        if rel not in results:
            continue
        record = results[rel]
        key = 'percentiles' if args.score == 'percentile' else 'scores'
        scores = np.asarray(record[key], dtype=float)
        frame = pd.read_csv(os.path.join(nab_dir, 'data', rel))
        timestamps = list(pd.to_datetime(frame.iloc[:, 0]))
        if len(timestamps) != len(scores):
            continue
        limits = [[pd.Timestamp(a), pd.Timestamp(b)] for a, b in windows[rel]]
        for name, sweeper in sweepers.items():
            official_points[name].extend(
                sweeper.calcSweepScore(timestamps, list(map(float, scores)), limits, rel)
            )
        labels = np.zeros(len(scores), dtype=int)
        for start, end in windows[rel]:
            labels[label_window_index(timestamps, start, end)] = 1
        metrics = self_metrics(labels, scores) if not args.fast else None
        if metrics:
            rows.append(metrics)

    print(f'Series evaluated: {len(results)} (self-metric rows: {len(rows)})')
    if rows:
        df = pd.DataFrame(rows)
        print(
            f"self-metrics  n={len(df):2d} AP={df.ap.mean():.4f} AUC={df.auc.mean():.4f} "
            f"F1best={df.f1.mean():.4f} RF1={df.rf1.mean():.4f} PA-F1={df.pa.mean():.4f}"
        )
    for name, sweeper in sweepers.items():
        thresholds = sweeper.calcScoreByThreshold(official_points[name])
        best = max(thresholds, key=lambda row: row.score)
        fn_weight = profiles[name]['CostMatrix']['fnWeight']
        tp_weight = profiles[name]['CostMatrix']['tpWeight']
        base = -fn_weight * 120
        perfect = tp_weight * 120
        normalized = 100 * (best.score - base) / (perfect - base)
        print(
            f"NAB {name:8s} score={normalized:6.2f} raw={best.score:8.2f} "
            f"tp={best.tp:5d} fp={best.fp:5d} threshold={best.threshold:.6f}"
        )


if __name__ == '__main__':
    main()
