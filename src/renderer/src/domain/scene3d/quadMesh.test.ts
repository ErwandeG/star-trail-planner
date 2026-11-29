import { describe, expect, it } from 'vitest'
import { quadLevels, quadTriangulate, type QuadGrid } from './quadMesh'

/** Grille de n × n cases : plan incliné, avec une bosse et une zone exclue. */
function scene(n: number): QuadGrid {
  return {
    rows: n,
    cols: n,
    height: (r, c) => 0.01 * c + (Math.hypot(r - 40, c - 20) < 6 ? 2 : 0),
    cellOk: (r, c) => !(r > 50 && r < 55 && c > 10 && c < 30),
    tolerance: 0.05,
    maxSize: 32
  }
}

function mesh(g: QuadGrid): number[] {
  const out: number[] = []
  const v = (r: number, c: number) => r * (g.cols + 1) + c
  quadTriangulate(g, quadLevels(g), v, (r, c) => out.push(v(r, c), v(r + 1, c), v(r, c + 1), v(r, c + 1), v(r + 1, c), v(r + 1, c + 1)), out)
  return out
}

describe('quadtree équilibré', () => {
  it('réduit fortement un plan', () => {
    const g: QuadGrid = { rows: 64, cols: 64, height: (_r, c) => 0.02 * c, cellOk: () => true, tolerance: 0.05, maxSize: 32 }
    expect(mesh(g).length / 3).toBe(8) // 4 blocs de 32 × 32, 2 triangles chacun
  })

  it('ne laisse ni fissure ni jonction en T', () => {
    const g = scene(96)
    const idx = mesh(g)
    expect(idx.length / 3).toBeLessThan(96 * 96 * 2 * 0.5)
    // Chaque arête intérieure est partagée par exactement deux triangles, dans des sens opposés.
    const edges = new Map<string, number>()
    for (let t = 0; t < idx.length; t += 3)
      for (let k = 0; k < 3; k++) {
        const a = idx[t + k]
        const b = idx[t + ((k + 1) % 3)]
        edges.set(`${a}>${b}`, (edges.get(`${a}>${b}`) ?? 0) + 1)
      }
    const n = g.cols + 1
    const onBorder = (v: number) => v % n === 0 || v % n === g.cols || v < n || v >= g.rows * n
    for (const [key, count] of edges) {
      expect(count).toBe(1)
      const [a, b] = key.split('>').map(Number)
      if (onBorder(a) && onBorder(b)) continue
      expect(edges.has(`${b}>${a}`), `arête ${key} sans voisine`).toBe(true)
    }
  })

  it('garde deux blocs voisins dans un rapport de taille d’au plus 2', () => {
    const g = scene(96)
    const levels = quadLevels(g)
    for (let r = 0; r < g.rows; r++)
      for (let c = 0; c + 1 < g.cols; c++) expect(Math.abs(levels[r * g.cols + c] - levels[r * g.cols + c + 1])).toBeLessThanOrEqual(1)
  })

  it('impose des blocs au loin même sur un sol irrégulier, sans fissure', () => {
    const g: QuadGrid = {
      rows: 64,
      cols: 64,
      height: (r, c) => Math.sin(r * 1.3) * Math.cos(c * 0.7),
      cellOk: () => true,
      tolerance: 0.05,
      maxSize: 32,
      forcedSize: (_r, c) => (c > 32 ? 4 : 1)
    }
    const idx = mesh(g)
    expect(idx.length / 3).toBeLessThan(64 * 64 * 2 * 0.7)
    const edges = new Set<string>()
    for (let t = 0; t < idx.length; t += 3) for (let k = 0; k < 3; k++) edges.add(`${idx[t + k]}>${idx[t + ((k + 1) % 3)]}`)
    const n = g.cols + 1
    const onBorder = (v: number) => v % n === 0 || v % n === g.cols || v < n || v >= g.rows * n
    for (const key of edges) {
      const [a, b] = key.split('>').map(Number)
      if (onBorder(a) && onBorder(b)) continue
      expect(edges.has(`${b}>${a}`), `arête ${key} sans voisine`).toBe(true)
    }
  })
})
