import { describe, expect, it } from 'vitest'
import { ecefToLambertAffine, fromEcef, selectTiles, toEcef, type TileNode } from './meshTiles'
import { toLambert93 } from '../geo/lambert93'

describe('maillage 3D Tiles', () => {
  it('passe du géodésique à l’ECEF et retour au millimètre', () => {
    const [x, y, z] = toEcef(50.6375, 3.06419, 65)
    const g = fromEcef(x, y, z)
    expect(g.lat).toBeCloseTo(50.6375, 8)
    expect(g.lon).toBeCloseTo(3.06419, 8)
    expect(g.h).toBeCloseTo(65, 3)
  })

  it('place un point à 300 m dans le bon Lambert 93, à quelques centimètres près', () => {
    const origin = toEcef(50.6375, 3.06419, 60)
    const anchor = toLambert93(50.6375, 3.06419)
    const toL93 = ecefToLambertAffine(origin, anchor)
    const p = toEcef(50.64, 3.067, 70)
    const [x, y, h] = toL93(p[0] - origin[0], p[1] - origin[1], p[2] - origin[2])
    const exact = toLambert93(50.64, 3.067)
    expect(Math.hypot(x - (exact.x - anchor.x), y - (exact.y - anchor.y))).toBeLessThan(0.05)
    expect(h).toBeCloseTo(70, 1)
  })

  it('garde une tuile grossière au loin, descend vers les fines près du point', async () => {
    const at = (lat: number, lon: number) => toEcef(lat, lon, 60)
    const leaf = (lat: number, lon: number, uri: string): TileNode => ({
      boundingVolume: { sphere: [...at(lat, lon), 60] },
      geometricError: 0.25,
      content: { uri }
    })
    const parent = (lat: number, lon: number, uri: string, kids: TileNode[]): TileNode => ({
      boundingVolume: { sphere: [...at(lat, lon), 120] },
      geometricError: 2,
      content: { uri },
      children: kids
    })
    // Un groupe sur le point, un autre à 2 km au nord.
    const root: TileNode = {
      boundingVolume: { sphere: [...at(50.65, 3.064), 3000] },
      geometricError: 64,
      children: [
        parent(50.6375, 3.064, 'pres.b3dm', [leaf(50.6375, 3.064, 'pres-fin.b3dm')]),
        parent(50.6555, 3.064, 'loin.b3dm', [leaf(50.6555, 3.064, 'loin-fin.b3dm')])
      ]
    }
    const tiles = await selectTiles(root, at(50.6375, 3.064), 2500, async () => root)
    expect(tiles.sort()).toEqual(['loin.b3dm', 'pres-fin.b3dm'])
  })
})
