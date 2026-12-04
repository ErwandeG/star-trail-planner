import { describe, expect, it } from 'vitest'
import { b3dmTriangles, boxDistance, ecefToLambertAffine, fromEcef, selectBoxTiles, selectTiles, toEcef, type TileNode } from './meshTiles'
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

  it('mesure la distance d’un point à une boîte orientée', () => {
    // Boîte de 20 × 10 × 4 m centrée en (100, 0, 0), tournée de 90° autour de Z.
    const box = [100, 0, 0, 0, 10, 0, -5, 0, 0, 0, 0, 2]
    expect(boxDistance(box, [100, 9, 1])).toBe(0)
    expect(boxDistance(box, [100, 13, 0])).toBeCloseTo(3)
    expect(boxDistance(box, [108, 0, 2])).toBeCloseTo(3)
  })

  it('choisit les tuiles à boîtes au premier niveau assez fin, matrices composées', () => {
    const leaf = (x: number, uri: string): TileNode => ({
      boundingVolume: { box: [x, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10] },
      geometricError: 40,
      content: { uri: uri + '-moyen.b3dm' },
      children: [{ boundingVolume: { box: [x, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10] }, geometricError: 2, content: { uri: uri + '-fin.b3dm' } }]
    })
    const root: TileNode = {
      transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1000, 0, 0, 1],
      boundingVolume: { box: [0, 0, 0, 500, 0, 0, 0, 500, 0, 0, 0, 50] },
      geometricError: 500,
      children: [leaf(0, 'pres'), leaf(400, 'loin')]
    }
    const tiles = selectBoxTiles(root, [1000, 0, 0], 100, 50)
    expect(tiles.map((t) => t.uri)).toEqual(['pres-moyen.b3dm'])
    expect(tiles[0].matrix[12]).toBe(1000)
  })

  it('lit un b3dm avec matrice de nœud glTF, RTC_CENTER et matrice de tuile', () => {
    // Un triangle déjà « Z vers le haut », compensé par le nœud glTF comme dans la maquette de Clermont.
    const pos = new Float32Array([0, 0, 1, 1, 0, 1, 0, 1, 1])
    const gltf = {
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0, matrix: [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1] }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
      bufferViews: [{ buffer: 0, byteLength: 36 }],
      buffers: [{ byteLength: 36 }]
    }
    let json = JSON.stringify(gltf)
    while (json.length % 4) json += ' '
    let ft = JSON.stringify({ BATCH_LENGTH: 0, RTC_CENTER: [10, 0, 0] })
    while ((28 + ft.length) % 8) ft += ' '
    const glbLen = 12 + 8 + json.length + 8 + 36
    const total = 28 + ft.length + glbLen
    const buf = new ArrayBuffer(total)
    const v = new DataView(buf)
    const u8 = new Uint8Array(buf)
    v.setUint32(0, 0x6d643362, true)
    v.setUint32(4, 1, true)
    v.setUint32(8, total, true)
    v.setUint32(12, ft.length, true)
    u8.set(new TextEncoder().encode(ft), 28)
    const g = 28 + ft.length
    v.setUint32(g, 0x46546c67, true)
    v.setUint32(g + 4, 2, true)
    v.setUint32(g + 8, glbLen, true)
    v.setUint32(g + 12, json.length, true)
    v.setUint32(g + 16, 0x4e4f534a, true)
    u8.set(new TextEncoder().encode(json), g + 20)
    v.setUint32(g + 20 + json.length, 36, true)
    v.setUint32(g + 24 + json.length, 0x004e4942, true)
    u8.set(new Uint8Array(pos.buffer), g + 28 + json.length)
    const tile = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 100, 200, 300, 1]
    const tri = b3dmTriangles(buf, [100, 200, 300], tile)
    expect(Array.from(tri)).toEqual([10, 0, 1, 11, 0, 1, 10, 1, 1])
  })
})
