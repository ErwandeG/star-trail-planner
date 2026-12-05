/**
 * Bâtiments HD de Strasbourg : maquette 3D 2022 de l'Eurométropole de Strasbourg (LoD2, licence
 * Etalab 2.0), en dalles de 409,6 m. Chaque dalle est un zip d'OBJ en CC48 décalé ; on n'en lit que le
 * sommaire et les bâtiments détaillés, sans les textures (93 % du poids d'une dalle), par lecture partielle.
 * Catalogue des dalles et archives avec CORS : lisible aussi sur Android.
 */
import { fromCC48, toLambert93 } from '../domain/geo/lambert93'
import { HD_OFFSET_X, HD_OFFSET_Y, HD_TILE_M, tileOrigin, type HdTileFrame } from '../domain/scene3d/hdModel'
import { cacheGet, cachePut, fetchCached } from './cache'
import { zipObjTriangles, type HdCounter, type HdGeometry } from './hdService'

/** Catalogue des dalles de la maquette. */
const CATALOG = 'https://data.strasbourg.eu/api/explore/v2.1/catalog/datasets/odata3d_maquette_2022/records'
/** Bâtiments détaillés de la dalle, sans texture. */
const LOD2 = /\/BATI3D_LOD2\/[^/]+\.obj$/i
const CACHE_KEY = 'hd-lod2-v1:'

/** Triangles LoD2 d'une dalle, dans le repère des OBJ (CC48 décalé), depuis le cache ou le réseau. */
async function tileTriangles(name: string, url: string, counter?: HdCounter): Promise<Float32Array> {
  const hit = await cacheGet(CACHE_KEY + name)
  if (hit) return new Float32Array(hit)
  const out = await zipObjTriangles(url, LOD2, counter)
  void cachePut(CACHE_KEY + name, out.buffer)
  return out
}

/**
 * Bâtiments HD des dalles qui touchent le cercle de rayon `radius` autour du point, ou null hors de la
 * maquette. Dernier recours de l'aiguillage : interrogé pour tout lieu hors des autres villes.
 */
export async function loadStrasbourgBuildings(
  lat: number,
  lon: number,
  radius: number,
  onProgress?: (done: number, total: number) => void
): Promise<HdGeometry | null> {
  // Dalles dont le centre est à moins du rayon plus une demi-diagonale de dalle.
  const reach = Math.ceil(radius + HD_TILE_M * 0.75)
  const url =
    `${CATALOG}?select=dalle,url&limit=100&where=` +
    encodeURIComponent(`within_distance(geo_point_2d, geom'POINT(${lon} ${lat})', ${reach}m)`)
  const list = JSON.parse(new TextDecoder().decode(await fetchCached(url))) as {
    results?: { dalle: string; url: string }[]
  }
  const tiles = list.results ?? []
  if (tiles.length === 0) return null

  const anchor = toLambert93(lat, lon)
  // Passage CC48 → Lambert 93 par dalle : transformation affine calée sur trois coins (écart < 1 mm sur 410 m).
  const toL93 = (x: number, y: number) => {
    const g = fromCC48(x, y)
    return toLambert93(g.lat, g.lon)
  }
  const counter: HdCounter = { done: 0, total: 0, report: () => onProgress?.(counter.done, counter.total) }
  const loaded = await Promise.all(
    tiles.map(async (t) => {
      const tri = await tileTriangles(t.dalle, t.url, counter)
      const o = tileOrigin(t.dalle)
      const p0 = toL93(o.x, o.y)
      const px = toL93(o.x + HD_TILE_M, o.y)
      const py = toL93(o.x, o.y + HD_TILE_M)
      const ax = { x: (px.x - p0.x) / HD_TILE_M, y: (px.y - p0.y) / HD_TILE_M }
      const ay = { x: (py.x - p0.x) / HD_TILE_M, y: (py.y - p0.y) / HD_TILE_M }
      return { tri, o, p0, ax, ay }
    })
  )
  const withData = loaded.filter((t) => t.tri.length > 0)
  if (withData.length === 0) return null

  const triangles = new Float32Array(withData.reduce((s, t) => s + t.tri.length, 0))
  let w = 0
  for (const t of withData) {
    for (let i = 0; i < t.tri.length; i += 3) {
      const dx = t.tri[i] + HD_OFFSET_X - t.o.x
      const dy = t.tri[i + 1] + HD_OFFSET_Y - t.o.y
      triangles[w++] = t.p0.x + dx * t.ax.x + dy * t.ay.x - anchor.x
      triangles[w++] = t.p0.y + dx * t.ax.y + dy * t.ay.y - anchor.y
      triangles[w++] = t.tri[i + 2]
    }
  }

  const frames: HdTileFrame[] = withData.map((t) => ({
    p0x: t.p0.x,
    p0y: t.p0.y,
    axx: t.ax.x,
    axy: t.ax.y,
    ayx: t.ay.x,
    ayy: t.ay.y
  }))
  return { anchorX: anchor.x, anchorY: anchor.y, triangles, tiles: frames, tileCount: withData.length }
}
