/**
 * Bâtiments HD de la métropole lilloise : maquette 3D 2020 de la Métropole européenne de Lille
 * (maillage photogrammétrique 3D Tiles, Licence Ouverte 2.0). Seule la géométrie est lue, au niveau
 * de détail « moyen » (plus grossier avec la distance) ; le tri des bâtiments se fait à la construction
 * de la scène, sur les emprises BD TOPO (voir hdGeometry).
 */
import { toLambert93 } from '../domain/geo/lambert93'
import { b3dmTriangles, ecefToLambertAffine, selectTiles, toEcef, type TileNode } from '../domain/scene3d/meshTiles'
import { cachePut, fetchCached } from './cache'
import type { HdGeometry } from './hdService'

const BASE = 'https://webimaging.lillemetropole.fr/externe/maillage/2020_mel_5cm/'
const ROOT = 'Cesium_Global.json'
const PARALLEL = 8

async function json(uri: string): Promise<TileNode> {
  const doc = JSON.parse(new TextDecoder().decode(await fetchCached(BASE + uri))) as { root: TileNode }
  return doc.root
}

/**
 * Triangles d'une tuile ; une copie en cache incomplète (téléchargement interrompu) est retéléchargée.
 * Une tuile illisible est ignorée plutôt que de priver la vue de tout le maillage.
 */
async function tileTriangles(url: string, origin: [number, number, number]): Promise<Float32Array> {
  try {
    return b3dmTriangles(await fetchCached(url), origin)
  } catch {
    try {
      const res = await fetch(url)
      const buf = await res.arrayBuffer()
      const tri = b3dmTriangles(buf, origin)
      void cachePut(url, buf)
      return tri
    } catch {
      return new Float32Array(0)
    }
  }
}

/** Maillage autour du point jusqu'au rayon (plus 60 m), ou null hors de la métropole lilloise. */
export async function loadLilleMesh(
  lat: number,
  lon: number,
  radius: number,
  onProgress?: (done: number, total: number) => void
): Promise<HdGeometry | null> {
  const origin = toEcef(lat, lon, 60)
  const root = await json(ROOT)
  const tiles = await selectTiles(root, origin, radius + 60, json)
  if (tiles.length === 0) return null
  onProgress?.(0, tiles.length)
  const parts: Float32Array[] = new Array(tiles.length)
  let next = 0
  let done = 0
  async function worker(): Promise<void> {
    while (next < tiles.length) {
      const k = next++
      parts[k] = await tileTriangles(BASE + tiles[k], origin)
      onProgress?.(++done, tiles.length)
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, tiles.length) }, worker))

  const anchor = toLambert93(lat, lon)
  const toL93 = ecefToLambertAffine(origin, anchor)
  const triangles = new Float32Array(parts.reduce((s, p) => s + p.length, 0))
  let w = 0
  for (const p of parts) {
    for (let i = 0; i < p.length; i += 3) {
      const [x, y, h] = toL93(p[i], p[i + 1], p[i + 2])
      triangles[w++] = x
      triangles[w++] = y
      triangles[w++] = h
    }
  }
  if (triangles.length === 0) return null
  const reach = radius + 60
  return {
    anchorX: anchor.x,
    anchorY: anchor.y,
    triangles,
    tiles: [],
    coverRadius: reach,
    // Hauteurs sur l'ellipsoïde, maillage de toute la surface : calage sur le sol et tri par emprise.
    alignToGround: true,
    clipToFootprints: true,
    tileCount: tiles.length,
    covers: (x, y) => Math.hypot(x - anchor.x, y - anchor.y) <= reach
  }
}
