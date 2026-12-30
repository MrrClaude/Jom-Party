import { describe, expect, it } from 'vitest'
import { normalizePointerCoordinates } from '../lib/remoteBrowser/coordinates'

describe('normalizePointerCoordinates', () => {
  it('maps pointer client coordinates to clamped [0, 1] viewport ratios', () => {
    const rect = { left: 100, top: 50, width: 800, height: 450 }
    expect(normalizePointerCoordinates(500, 275, rect)).toEqual({ nx: 0.5, ny: 0.5 })
    expect(normalizePointerCoordinates(50, 10, rect)).toEqual({ nx: 0, ny: 0 })
    expect(normalizePointerCoordinates(1200, 900, rect)).toEqual({ nx: 1, ny: 1 })
  })

  it('returns origin safely for zero-sized rects', () => {
    expect(
      normalizePointerCoordinates(100, 100, { left: 0, top: 0, width: 0, height: 0 }),
    ).toEqual({ nx: 0, ny: 0 })
  })
})
