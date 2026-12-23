import { describe, it, expect } from 'vitest'
import {
  canonicalJson,
  stripVolatile,
  DEFAULT_CANONICAL_PRECISION,
} from '../../../src/utils/canonical.js'
import * as root from '../../../src/index.js'
import * as utils from '../../../src/utils/index.js'

describe('canonicalJson', () => {
  it('sorts object keys recursively while preserving array order', () => {
    const value = {
      z: 1,
      a: [{ d: 4, b: 2 }, 'x', true, null],
      m: { y: 'y', x: 'x' },
    }
    expect(canonicalJson(value)).toBe(
      '{"a":[{"b":2,"d":4},"x",true,null],"m":{"x":"x","y":"y"},"z":1}',
    )
  })

  it('rounds floating-point noise to significant digits and normalises zero', () => {
    expect(DEFAULT_CANONICAL_PRECISION).toBe(15)
    expect(canonicalJson({ x: 0.1 + 0.2 })).toBe('{"x":0.3}')
    expect(canonicalJson({ x: 1 / 3 })).toBe('{"x":0.333333333333333}')
    expect(canonicalJson({ x: -0 })).toBe('{"x":0}')
    expect(canonicalJson({ ts: 1_700_000_000_000 })).toBe('{"ts":1700000000000}')
    expect(canonicalJson({ x: 0.30000000000000004, y: 2.5 })).toBe('{"x":0.3,"y":2.5}')
  })

  it('honours a custom precision and validates the option', () => {
    expect(canonicalJson({ x: 1 / 3 }, { precision: 3 })).toBe('{"x":0.333}')
    expect(canonicalJson({ x: 1234.5678 }, { precision: 5 })).toBe('{"x":1234.6}')
    expect(canonicalJson({ x: 0.5 }, { precision: 1 })).toBe('{"x":0.5}')
    for (const precision of [0, -1, 1.5, 22, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => canonicalJson({ x: 1 }, { precision })).toThrow(RangeError)
    }
  })

  it('maps non-finite numbers and unsupported array members like JSON', () => {
    const value = {
      nan: Number.NaN,
      inf: Number.POSITIVE_INFINITY,
      ninf: Number.NEGATIVE_INFINITY,
      skip: undefined,
      fn: () => 1,
      sym: Symbol('s'),
      arr: [undefined, Number.NaN, () => 1, 1],
    }
    expect(canonicalJson(value)).toBe(
      '{"arr":[null,null,null,1],"inf":null,"nan":null,"ninf":null}',
    )
  })

  it('rejects non-serializable roots, bigints and circular structures', () => {
    expect(() => canonicalJson(undefined)).toThrow(TypeError)
    expect(() => canonicalJson(() => 1)).toThrow(TypeError)
    expect(() => canonicalJson(Symbol('x'))).toThrow(TypeError)
    expect(() => canonicalJson({ n: 1n })).toThrow(TypeError)
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(() => canonicalJson(cyclic)).toThrow(TypeError)
    const nested: Record<string, unknown> = { a: [1, 2] }
    nested['b'] = nested.a
    // Shared references are not cycles and stay serialisable.
    expect(canonicalJson(nested)).toBe('{"a":[1,2],"b":[1,2]}')
  })
})

describe('stripVolatile', () => {
  it('removes top-level wall-clock fields without mutating the input', () => {
    const input = {
      score: 1.5,
      detectedAt: 10,
      analyzedAt: 20,
      predictedAt: 30,
      nested: { detectedAt: 'kept' },
    }
    const stripped = stripVolatile(input)
    expect(stripped).toEqual({ score: 1.5, nested: { detectedAt: 'kept' } })
    expect('detectedAt' in stripped).toBe(false)
    expect('analyzedAt' in stripped).toBe(false)
    expect('predictedAt' in stripped).toBe(false)
    expect(input.detectedAt).toBe(10)
    expect(stripped).not.toBe(input)
  })

  it('returns a copy for objects without volatile fields and rejects non-objects', () => {
    const input = { score: 2 }
    const out = stripVolatile(input)
    expect(out).toEqual({ score: 2 })
    expect(out).not.toBe(input)
    expect(() => stripVolatile(null as unknown as object)).toThrow(TypeError)
    expect(() => stripVolatile([] as unknown as object)).toThrow(TypeError)
    expect(() => stripVolatile('x' as unknown as object)).toThrow(TypeError)
  })

  it('is re-exported from the root and utils entry points', () => {
    expect(root.canonicalJson).toBe(canonicalJson)
    expect(root.stripVolatile).toBe(stripVolatile)
    expect(utils.canonicalJson).toBe(canonicalJson)
    expect(utils.stripVolatile).toBe(stripVolatile)
  })
})
