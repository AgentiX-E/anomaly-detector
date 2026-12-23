/**
 * classifyByLevels — map confidence to caller-defined severity levels.
 *
 * Pure function. The caller defines level names and thresholds. Thresholds are
 * checked from highest to lowest; ties preserve insertion order. Returns null
 * when no threshold is met or the confidence is not finite.
 *
 * @example
 * classifyByLevels(0.93, { critical: 0.95, warning: 0.85, info: 0.70 })
 * // → 'warning'
 */
export function classifyByLevels(
  confidence: number,
  levels: Record<string, number>
): string | null {
  if (!Number.isFinite(confidence)) return null
  const sorted = Object.entries(levels)
    .filter(([, threshold]) => Number.isFinite(threshold))
    .sort((a, b) => b[1] - a[1])
  for (const [name, threshold] of sorted) {
    if (confidence >= threshold) return name
  }
  return null
}

export interface SuppressFlappingOptions {
  /**
   * Time window in minutes (legacy option, kept for compatibility).
   * Prefer `windowMs` for explicit millisecond control.
   */
  window?: number
  /** Time window in milliseconds. Takes precedence over `window`. */
  windowMs?: number
  /** Maximum alerts allowed inside the window before suppression. */
  maxInWindow: number
  /** Reference time in ms; defaults to Date.now(). */
  now?: number
  /** Alerts below this confidence are ignored (default 0). */
  minConfidence?: number
}

/**
 * suppressFlapping — detect alert fatigue.
 *
 * Returns true when the number of alerts within the trailing time window is at
 * least `maxInWindow`. Timestamps in the future relative to `now` are ignored.
 * Pure function when `now` is supplied.
 */
export function suppressFlapping(
  history: { confidence: number; timestamp: number }[],
  options: SuppressFlappingOptions
): boolean {
  if (history.length === 0) return false
  const windowMs = options.windowMs !== undefined
    ? options.windowMs
    : (options.window ?? 0) * 60_000
  if (!Number.isFinite(windowMs) || windowMs < 0) {
    throw new RangeError('Flapping window must be a non-negative finite number')
  }
  if (!Number.isFinite(options.maxInWindow) || options.maxInWindow < 1) {
    throw new RangeError('maxInWindow must be a finite number >= 1')
  }
  const now = options.now ?? Date.now()
  const minConfidence = options.minConfidence ?? 0
  const cutoff = now - windowMs

  let count = 0
  for (const entry of history) {
    if (!entry || !Number.isFinite(entry.timestamp) || !Number.isFinite(entry.confidence)) continue
    if (entry.timestamp > now || entry.timestamp < cutoff) continue
    if (entry.confidence < minConfidence) continue
    count++
  }
  return count >= options.maxInWindow
}

export {
  canonicalJson,
  stripVolatile,
  DEFAULT_CANONICAL_PRECISION,
} from './canonical.js'
export type {
  CanonicalJsonOptions,
  VolatileField,
  WithoutVolatile,
} from './canonical.js'
