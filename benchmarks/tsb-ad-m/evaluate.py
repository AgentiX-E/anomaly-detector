#!/usr/bin/env python3
"""Evaluate TSB-AD-M multivariate scores with official VUS-PR / VUS-ROC.

Usage:
  python3 benchmarks/tsb-ad-m/evaluate.py \
    --scores /tmp/tsb-ad-m-results \
    --data-dir /path/to/TSB-AD-M \
    --file-list /path/to/TSB-AD-M-Eva.csv \
    --tsb-repo /path/to/TSB-AD \
    --field score \
    --verify 3 \
    --out /tmp/tsb-ad-m-summary.json \
    --csv /tmp/tsb-ad-m-per-series.csv

The runner stores interleaved Float64 ``[score, percentile]`` pairs per series
using the multivariate max/mean fusion of the public detector. The official
window selection is ``find_length_rank(first_feature, rank=1)`` exactly as in
``benchmark_exp/Run_Detector_M.py``. ``--verify`` cross-checks ``fast_vus``
against the official ``TSB_AD.evaluation.metrics.get_metrics`` implementation.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.metrics import average_precision_score, roc_auc_score

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'tsb-ad'))
from vus_pr import fast_vus  # noqa: E402


def dataset_family(name: str) -> str:
    parts = name.split('_')
    return parts[1] if len(parts) > 1 else name


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--scores', required=True)
    parser.add_argument('--data-dir', required=True)
    parser.add_argument('--file-list', required=True)
    parser.add_argument('--tsb-repo', required=True)
    parser.add_argument('--field', choices=['score', 'percentile'], default='score')
    parser.add_argument('--out', default=None)
    parser.add_argument('--csv', default=None)
    parser.add_argument('--verify', type=int, default=0)
    args = parser.parse_args()

    scores_dir = Path(args.scores)
    data_dir = Path(args.data_dir)
    tsb_repo = Path(args.tsb_repo)
    sys.path.insert(0, str(tsb_repo))
    from TSB_AD.evaluation.metrics import get_metrics  # noqa: E402
    from TSB_AD.utils.slidingWindows import find_length_rank  # noqa: E402

    files = pd.read_csv(args.file_list)['file_name'].tolist()
    rows = []
    verified = 0
    for index, name in enumerate(files):
        stem = name.rsplit('.', 1)[0]
        score_path = scores_dir / f'{stem}.f64'
        if not score_path.exists():
            print(f'warning: missing scores for {name}', file=sys.stderr)
            continue
        frame = pd.read_csv(data_dir / name).dropna()
        labels = frame['Label'].astype(int).to_numpy()
        values = frame.iloc[:, 0:-1].to_numpy(dtype=float)
        raw = np.fromfile(score_path, dtype='<f8')
        if len(raw) != len(labels) * 2:
            raise ValueError(
                f'{name}: score length {len(raw) // 2} does not match dropped rows {len(labels)}'
            )
        scores = raw[0::2]
        percentiles = raw[1::2]
        field_scores = scores if args.field == 'score' else percentiles
        window = int(find_length_rank(values[:, 0].reshape(-1, 1), rank=1))
        vus_roc, vus_pr = fast_vus(labels, field_scores, window_size=window)
        if args.verify and verified < args.verify:
            official = get_metrics(field_scores, labels, slidingWindow=window)
            if abs(official['VUS-PR'] - vus_pr) > 1e-9 or abs(official['VUS-ROC'] - vus_roc) > 1e-9:
                raise AssertionError(
                    f'{name}: fast VUS mismatch PR {official["VUS-PR"]} vs {vus_pr}, '
                    f'ROC {official["VUS-ROC"]} vs {vus_roc}'
                )
            verified += 1
        has_both = 0 < labels.sum() < len(labels)
        ap = float(average_precision_score(labels, field_scores)) if has_both else float('nan')
        auc = float(roc_auc_score(labels, field_scores)) if has_both else float('nan')
        rows.append(
            {
                'file': name,
                'family': dataset_family(name),
                'dims': values.shape[1],
                'n': len(labels),
                'sliding_window': window,
                'VUS-PR': vus_pr,
                'VUS-ROC': vus_roc,
                'AUC-PR': ap,
                'AUC-ROC': auc,
            }
        )
        if (index + 1) % 10 == 0:
            print(f'evaluated {index + 1}/{len(files)}', flush=True)

    frame = pd.DataFrame(rows)
    summary = {
        'files_evaluated': len(frame),
        'field': args.field,
        'VUS-PR': float(frame['VUS-PR'].mean()),
        'VUS-ROC': float(frame['VUS-ROC'].mean()),
        'AUC-PR': float(frame['AUC-PR'].mean()),
        'AUC-ROC': float(frame['AUC-ROC'].mean()),
    }
    print(json.dumps(summary, indent=2))
    if args.out:
        Path(args.out).write_text(json.dumps(summary, indent=2) + '\n')
    if args.csv:
        frame.to_csv(args.csv, index=False)
    if args.verify:
        print(f'verified fast VUS against official code on {verified} series')


if __name__ == '__main__':
    main()
