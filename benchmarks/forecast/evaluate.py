#!/usr/bin/env python3
"""Evaluate a rolling-origin forecast backtest produced by run.mjs.

Reports MASE (m=1 naive scale), Gaussian-approximation CRPS and pinball loss
normalised by the in-sample naive scale, 90% interval coverage and the
normalised interval score (Gneiting & Raftery, alpha=0.1).
"""
import json
import math
import sys
from collections import Counter

Z90 = 1.2815515655446004


def phi(z):
    return math.exp(-0.5 * z * z) / math.sqrt(2.0 * math.pi)


def cdf(z):
    return 0.5 * (1.0 + math.erf(z / math.sqrt(2.0)))


def crps_gaussian(y, mu, sigma):
    if sigma <= 0:
        return abs(y - mu)
    z = (y - mu) / sigma
    return sigma * (
        z * (2.0 * cdf(z) - 1.0) + 2.0 * phi(z) - 1.0 / math.sqrt(math.pi)
    )


def pinball(y, qhat, tau):
    diff = y - qhat
    return max(tau * diff, (tau - 1.0) * diff)


def interval_score(y, lo, hi, alpha=0.1):
    score = hi - lo
    if y < lo:
        score += (2.0 / alpha) * (lo - y)
    if y > hi:
        score += (2.0 / alpha) * (y - hi)
    return score


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else 'forecast-results.json'
    data = json.load(open(path))
    cfg = data['config']
    windows = data['windows']
    failures = data['failures']
    if not windows:
        print('no windows evaluated')
        sys.exit(1)

    mases = []
    crps_all = []
    pinball_all = []
    iscores = []
    widths = []
    cover_hits = 0
    points = 0
    per_h = [[] for _ in range(cfg['horizon'])]
    coverage_per_window = []
    models = Counter(w['model'] for w in windows)
    valid_windows = 0
    by_folder = {}

    for w in windows:
        fut = w['future']
        pred = w['pred']
        q10 = w['q10']
        q90 = w['q90']
        scale = w['scale']
        h = min(len(fut), len(pred), len(q10), len(q90), cfg['horizon'])
        if scale <= 1e-12 or h == 0:
            continue
        valid_windows += 1
        mae = sum(abs(fut[i] - pred[i]) for i in range(h)) / h
        mases.append(mae / scale)
        cov = 0
        for i in range(h):
            y = fut[i]
            lo = q10[i]
            hi = q90[i]
            if hi < lo:
                lo, hi = hi, lo
            inside = 1.0 if lo <= y <= hi else 0.0
            cov += inside
            cover_hits += int(inside)
            points += 1
            per_h[i].append(inside)
            sigma = max((hi - lo) / (2.0 * Z90), 1e-9)
            crps_all.append(crps_gaussian(y, pred[i], sigma) / scale)
            pinball_all.append((pinball(y, lo, 0.1) + pinball(y, hi, 0.9)) / (2.0 * scale))
            iscores.append(interval_score(y, lo, hi) / scale)
            widths.append((hi - lo) / scale)
        coverage_per_window.append(cov / h)
        folder = w['file'].split('/')[0]
        entry = by_folder.setdefault(folder, {'windows': 0, 'mase': [], 'coverage': [], 'is': [], 'width': []})
        entry['windows'] += 1
        entry['mase'].append(mae / scale)
        entry['coverage'].append(cov / h)
        entry['is'].append(sum(iscores[-h:]) / h)
        entry['width'].append(sum(widths[-h:]) / h)

    mases.sort()
    coverage_per_window.sort()

    def median(v):
        return v[len(v) // 2] if len(v) % 2 else (v[len(v) // 2 - 1] + v[len(v) // 2]) / 2

    print(json.dumps({
        'windows': len(windows),
        'validWindows': valid_windows,
        'failures': len(failures),
        'models': dict(models),
        'maseMean': sum(mases) / len(mases),
        'maseMedian': median(mases),
        'crpsNormalizedMean': sum(crps_all) / len(crps_all),
        'pinballNormalizedMean': sum(pinball_all) / len(pinball_all),
        'intervalScoreNormalizedMean': sum(iscores) / len(iscores),
        'intervalWidthNormalizedMean': sum(widths) / len(widths),
        'skippedZeroScale': len(windows) - valid_windows,
        'coveragePooled': cover_hits / points,
        'coverageWindowMean': sum(coverage_per_window) / len(coverage_per_window),
        'coverageByHorizon': [round(sum(v) / len(v), 4) for v in per_h],
        'coveragePercentiles': {
            'p10': round(coverage_per_window[len(coverage_per_window) // 10], 4),
            'p50': round(median(coverage_per_window), 4),
            'p90': round(coverage_per_window[(9 * len(coverage_per_window)) // 10], 4),
        },
        'byFolder': {
            folder: {
                'windows': entry['windows'],
                'maseMedian': round(median(sorted(entry['mase'])), 4),
                'coverage': round(sum(entry['coverage']) / entry['windows'], 4),
                'intervalScoreNormalizedMean': round(sum(entry['is']) / entry['windows'], 4),
                'intervalWidthNormalizedMean': round(sum(entry['width']) / entry['windows'], 4),
            }
            for folder, entry in sorted(by_folder.items())
        },
    }, indent=2))


if __name__ == '__main__':
    main()
