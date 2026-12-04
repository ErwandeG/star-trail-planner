import { describe, expect, it } from 'vitest'
import { cellServes, cellsAround, decodeCell, encodeCell, joinCells, splitByCell } from './cellCache'

describe('cases de 100 m', () => {
  it('liste les cases touchées par le cercle, pas les coins hors du cercle', () => {
    const keys = cellsAround(1050, 2050, 60)
    expect(keys).toContain('10_20')
    expect(keys).toContain('9_20')
    // Rayon 60 m depuis le centre d'une case : les quatre voisines par un côté (à 50 m) sont prises,
    // les quatre voisines par un coin (à 70,7 m) ne le sont pas.
    expect(keys).toHaveLength(5)
    expect(keys).not.toContain('9_19')
    expect(cellsAround(1050, 2050, 45)).toEqual(['10_20'])
  })

  it('range les triangles par case puis les rassemble autour de l’ancre, sans perte de précision', () => {
    // Deux triangles relatifs à l'ancre (770 000, 6 279 000) : l'un tout près, l'autre à 300 m à l'est.
    const ax = 770_000
    const ay = 6_279_000
    const t = [1, 1, 10, 3, 1, 10, 1, 3, 12, 301, 1, 10, 303, 1, 10, 301, 3, 12]
    const cells = splitByCell(t, ax, ay)
    expect([...cells.keys()].sort()).toEqual(['7700_62790', '7703_62790'])
    const joined = joinCells(
      [...cells].map(([k, v]) => [k, Float32Array.from(v)]),
      ax,
      ay,
      100
    )
    // Seul le triangle proche est gardé, aux mêmes coordonnées.
    expect(Array.from(joined)).toEqual([1, 1, 10, 3, 1, 10, 1, 3, 12])
  })

  it('marque partielles les cases du bord, qui ne resservent que pour un cercle contenu dans celui lu', () => {
    // Cercle lu : centre (1050, 2050), rayon 120 m. La case du centre est complète, une case à 150 m non.
    const inner = decodeCell('10_20', encodeCell('10_20', [1, 2, 3], 1050, 2050, 120))
    expect(inner.partial).toBeNull()
    expect(Array.from(inner.triangles)).toEqual([1, 2, 3])
    const edge = decodeCell('11_20', encodeCell('11_20', [], 1050, 2050, 120))
    expect(edge.partial).not.toBeNull()
    expect(cellServes(edge, 1050, 2050, 120)).toBe(true)
    expect(cellServes(edge, 1050, 2050, 100)).toBe(true)
    expect(cellServes(edge, 1080, 2050, 120)).toBe(false)
  })
})
