#!/usr/bin/env python3
"""Telemanom-style point-level P/R/F1 report on TSB-AD-M score streams.

The Hundman et al. (KDD 2018) spacecraft telemetry protocol reports
point-level precision/recall/F1 with a per-telemetry-channel threshold, plus
the point-adjusted variant that credits the whole labeled anomaly segment when
any point inside it is detected. This script reuses the TSB-AD-M harness
outputs (interleaved little-endian Float64 ``[score, percentile]`` pairs
written by ``benchmarks/tsb-ad-m/run.mjs``) and reports, per family in
``SMAP, MSL, SMD, PSM, SWaT``:

- ``best_f1``: exact point-wise best F1 over a per-series threshold sweep,
  with its precision and recall at the maximizing threshold.
- ``pa_f1``: exact point-adjusted best F1 over the same sweep, where a
  detection anywhere inside a contiguous labeled anomaly range marks the whole
  range as detected. Run with ``--field score`` and ``--field percentile`` to
  report both the unbounded causal score and the calibrated causal
  percentile.

The report is evaluation-only: it does not score labels during streaming and
never feeds future observations into the detector.

Usage:
  python3 benchmarks/telemanom/evaluate.py \
    --scores /tmp/tsb-ad-m-results \
    --data-dir /path/to/TSB-AD-M \
    --file-list /path/to/TSB-AD-M-Eva.csv \
    --field score \
    --out /tmp/telemanom-score.json \
    --csv /tmp/telemanom-score.csv
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

DEFAULT_FAMILIES = ('SMAP', 'MSL', 'SMD', 'PSM', 'SWaT')


def dataset_family(name: str) -> str:
    parts = name.split('_')
    return parts[1] if len(parts) > 1 else name


def anomaly_ranges(labels: np.ndarray) -> list[tuple[int, int]]:
    """Return inclusive ``(start, end)`` index pairs of contiguous 1-runs."""
    padded = np.concatenate(([0], labels.astype(np.int8), [0]))
    diff = np.diff(padded)
    starts = np.where(diff == 1)[0]
    ends = np.where(diff == -1)[0] - 1
    return [(int(a), int(b)) for a, b in zip(starts, ends)]


def best_point_and_pa_f1(labels: np.ndarray, scores: np.ndarray) -> dict[str, float]:
    """Exact point-wise and point-adjusted best-F1 sweeps.

    Points are visited in descending score order. Ties are resolved by keeping
    an entire equal-score group together before evaluating the threshold so the
    sweep matches a strict ``score >= threshold`` prediction rule. For
    point-adjusted F1, the first point reaching a labeled range credits the
    full range length once.
    """
    positive = int(labels.sum())
    total = int(len(labels))
    if positive == 0 or positive == total:
        return {
            'best_f1': float('nan'),
            'best_precision': float('nan'),
            'best_recall': float('nan'),
            'pa_f1': float('nan'),
        }
    order = np.argsort(-scores, kind='stable')
    sorted_scores = scores[order]
    sorted_labels = labels[order]
    ranges = anomaly_ranges(labels)
    range_id = np.full(total, -1, dtype=np.int32)
    range_len = np.zeros(len(ranges), dtype=np.int64)
    for rid, (start, end) in enumerate(ranges):
        range_id[start : end + 1] = rid
        range_len[rid] = end - start + 1
    range_seen = np.zeros(len(ranges), dtype=bool)

    tp = 0
    fp = 0
    tp_pa = 0
    best = {'best_f1': 0.0, 'best_precision': 0.0, 'best_recall': 0.0, 'pa_f1': 0.0}
    i = 0
    while i < total:
        score = sorted_scores[i]
        j = i
        while j < total and sorted_scores[j] == score:
            if sorted_labels[j] == 1:
                tp += 1
            else:
                fp += 1
            rid = range_id[order[j]]
            if rid >= 0 and not range_seen[rid]:
                range_seen[rid] = True
                tp_pa += int(range_len[rid])
            j += 1
        pred_positive = tp + fp
        if pred_positive > 0:
            precision = tp / pred_positive
            recall = tp / positive
            f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
            if f1 > best['best_f1']:
                best['best_f1'] = float(f1)
                best['best_precision'] = float(precision)
                best['best_recall'] = float(recall)
            pa_positive = tp_pa + fp
            if pa_positive == 0:
                i = j
                continue
            precision_pa = tp_pa / pa_positive
            recall_pa = tp_pa / positive
            pa_f1 = (
                2 * precision_pa * recall_pa / (precision_pa + recall_pa)
                if precision_pa + recall_pa
                else 0.0
            )
            if pa_f1 > best['pa_f1']:
                best['pa_f1'] = float(pa_f1)
        i = j
    return best


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--scores', required=True)
    parser.add_argument('--data-dir', required=True)
    parser.add_argument('--file-list', required=True)
    parser.add_argument('--field', choices=['score', 'percentile'], default='score')
    parser.add_argument('--families', default=','.join(DEFAULT_FAMILIES))
    parser.add_argument('--out', default=None)
    parser.add_argument('--csv', default=None)
    args = parser.parse_args()

    scores_dir = Path(args.scores)
    data_dir = Path(args.data_dir)
    families = {name.strip() for name in args.families.split(',') if name.strip()}
    files = pd.read_csv(args.file_list)['file_name'].tolist()
    rows = []
    for name in files:
        family = dataset_family(name)
        if family not in families:
            continue
        stem = name.rsplit('.', 1)[0]
        score_path = scores_dir / f'{stem}.f64'
        if not score_path.exists():
            print(f'warning: missing scores for {name}')
            continue
        frame = pd.read_csv(data_dir / name).dropna()
        labels = frame['Label'].astype(int).to_numpy()
        raw = np.fromfile(score_path, dtype='<f8')
        if len(raw) != len(labels) * 2:
            raise ValueError(
                f'{name}: score length {len(raw) // 2} does not match dropped rows {len(labels)}'
            )
        scores = raw[0::2] if args.field == 'score' else raw[1::2]
        metrics = best_point_and_pa_f1(labels, np.asarray(scores, dtype=float))
        rows.append(
            {
                'file': name,
                'family': family,
                'n': int(len(labels)),
                'positive': int(labels.sum()),
                'field': args.field,
                **metrics,
            }
        )
    frame = pd.DataFrame(rows)
    if frame.empty:
        raise SystemExit('no matching series evaluated')
    summary = {
        'field': args.field,
        'families': sorted(families),
        'series_evaluated': int(len(frame)),
        'best_f1': float(frame['best_f1'].mean()),
        'best_precision': float(frame['best_precision'].mean()),
        'best_recall': float(frame['best_recall'].mean()),
        'pa_f1': float(frame['pa_f1'].mean()),
        'per_family': {
            family: {
                'series': int(group.shape[0]),
                'best_f1': float(group['best_f1'].mean()),
                'best_precision': float(group['best_precision'].mean()),
                'best_recall': float(group['best_recall'].mean()),
                'pa_f1': float(group['pa_f1'].mean()),
            }
            for family, group in frame.groupby('family')
        },
    }
    print(json.dumps(summary, indent=2))
    if args.out:
        Path(args.out).write_text(json.dumps(summary, indent=2) + '\n')
    if args.csv:
        frame.to_csv(args.csv, index=False)


if __name__ == '__main__':
    main()
