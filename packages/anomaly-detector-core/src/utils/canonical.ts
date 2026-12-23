/**
 * Reproducible result helpers — stable key ordering, numeric rounding and
 * volatile-field stripping for detection and forecast outputs.
 *
 * Hosts that persist or compare evidence records can serialise any plain
 * result object with {@link canonicalJson} after optionally removing
 * wall-clock fields with {@link stripVolatile}. Output is compact JSON: object
 * keys sorted lexicographically at every depth, arrays kept in order, numbers
 * rounded to a fixed number of significant digits (default 15, the IEEE-754
 * decimal precision that collapses floating-point noise while preserving
 * millisecond timestamps).
 *
 * @module utils/canonical
 */

/** Default significant-digit precision used by `canonicalJson`. */
export const DEFAULT_CANONICAL_PRECISION = 15

/** Options for `canonicalJson`. */
export interface CanonicalJsonOptions {
  /**
   * Significant digits kept per number (integer in [1, 21], default 15).
   * Values are rounded with `Number(value.toPrecision(precision))`.
   */
  precision?: number
}

/**
 * Fields added by wall-clock or runtime timing rather than the input stream.
 * They are stable in deterministic mode (set from the point/context
 * timestamps) and removed by {@link stripVolatile} for reproducible digests.
 */
export type VolatileField = 'detectedAt' | 'analyzedAt' | 'predictedAt'

/** Result type with volatile wall-clock fields removed. */
export type WithoutVolatile<T> = Omit<T, VolatileField>

/**
 * Return a shallow copy of a result without `detectedAt`, `analyzedAt` and
 * `predictedAt`. The input object is never mutated; nested objects are kept
 * by reference.
 */
export function stripVolatile<T extends object>(result: T): WithoutVolatile<T> {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new TypeError('stripVolatile expects a result object')
  }
  const copy: Record<string, unknown> = { ...(result as Record<string, unknown>) }
  delete copy['detectedAt']
  delete copy['analyzedAt']
  delete copy['predictedAt']
  return copy as WithoutVolatile<T>
}

function normaliseNumber(value: number, precision: number): number | null {
  if (!Number.isFinite(value)) return null
  if (value === 0) return 0
  return Number(value.toPrecision(precision))
}

function normaliseValue(
  value: unknown,
  precision: number,
  seen: WeakSet<object>
): unknown {
  if (value === null) return null
  const type = typeof value
  if (type === 'boolean' || type === 'string') return value
  if (type === 'number') return normaliseNumber(value as number, precision)
  if (type === 'bigint') {
    throw new TypeError('canonicalJson cannot serialize BigInt values')
  }
  if (type === 'undefined' || type === 'function' || type === 'symbol') {
    return undefined
  }
  const object = value as object
  if (seen.has(object)) {
    throw new TypeError('canonicalJson cannot serialize circular structures')
  }
  seen.add(object)
  try {
    if (Array.isArray(object)) {
      return object.map((item) => {
        const normalised = normaliseValue(item, precision, seen)
        return normalised === undefined ? null : normalised
      })
    }
    const output: Record<string, unknown> = {}
    for (const key of Object.keys(object).sort()) {
      const normalised = normaliseValue(
        (object as Record<string, unknown>)[key],
        precision,
        seen
      )
      if (normalised !== undefined) output[key] = normalised
    }
    return output
  } finally {
    seen.delete(object)
  }
}

/**
 * Serialise a plain result object to canonical compact JSON.
 *
 * Object keys are sorted at every depth, arrays preserve their order,
 * floating-point noise is rounded to `precision` significant digits (default
 * 15), `-0` becomes `0`, non-finite numbers become `null`, and object
 * properties whose values are `undefined`, functions or symbols are omitted
 * (array slots become `null`), matching `JSON.stringify` semantics. Shared
 * references are allowed; circular references, BigInt values and
 * non-serialisable roots throw `TypeError`.
 */
export function canonicalJson(value: unknown, options?: CanonicalJsonOptions): string {
  const precision = options?.precision ?? DEFAULT_CANONICAL_PRECISION
  if (!Number.isInteger(precision) || precision < 1 || precision > 21) {
    throw new RangeError('canonical precision must be an integer in [1, 21]')
  }
  const normalised = normaliseValue(value, precision, new WeakSet<object>())
  if (normalised === undefined) {
    throw new TypeError('canonicalJson requires a JSON-serializable value')
  }
  return JSON.stringify(normalised)
}
