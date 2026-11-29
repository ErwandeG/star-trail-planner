import { describe, expect, it } from 'vitest'
import { tileOf, tileUrlsAround } from './mapTiles'

describe('tuiles du Plan IGN', () => {
  it('trouve la tuile d’un point (Strasbourg, zoom 12)', () => {
    // Web Mercator : x = ⌊(7,7521 + 180) / 360 × 4096⌋ = 2136 ; y = ⌊(1 − ln(tan φ + sec φ) / π) / 2 × 4096⌋ = 1414.
    expect(tileOf(48.5734, 7.7521, 12)).toEqual({ x: 2136, y: 1414 })
  })

  it('prépare quelques centaines de tuiles autour d’un point, sans doublon', () => {
    const urls = tileUrlsAround(48.5734, 7.7521)
    expect(urls.length).toBe(4 * 9 + 2 * 25 + 49 + 81)
    expect(new Set(urls).size).toBe(urls.length)
  })
})
