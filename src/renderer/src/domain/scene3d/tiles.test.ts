import { describe, expect, it } from 'vitest'
import { splitIntoTiles, tileSizeFor } from './tiles'

describe('tuiles du maillage', () => {
  it('répartit chaque triangle dans une seule tuile, avec une sphère qui l’englobe', () => {
    // Grille de 10 × 10 cases de 10 m, deux triangles par case.
    const positions: number[] = []
    for (let r = 0; r <= 10; r++) for (let c = 0; c <= 10; c++) positions.push(c * 10 - 50, (r * c) % 3, r * 10 - 50)
    const indices: number[] = []
    for (let r = 0; r < 10; r++)
      for (let c = 0; c < 10; c++) {
        const a = r * 11 + c
        indices.push(a, a + 11, a + 1, a + 1, a + 11, a + 12)
      }
    const tiles = splitIntoTiles(positions, indices, 25)
    expect(tiles.length).toBe(16)
    expect(tiles.reduce((s, t) => s + t.indices.length, 0)).toBe(indices.length)
    for (const t of tiles)
      for (const v of t.indices) {
        const d = Math.hypot(positions[v * 3] - t.center[0], positions[v * 3 + 1] - t.center[1], positions[v * 3 + 2] - t.center[2])
        expect(d).toBeLessThanOrEqual(t.radius + 1e-9)
      }
  })

  it('adapte la taille des tuiles au rayon', () => {
    expect(tileSizeFor(50)).toBe(25)
    expect(tileSizeFor(500)).toBe(63)
  })
})
