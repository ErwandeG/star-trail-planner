/**
 * Bâtiments HD de Brest métropole : maquette 3D de la métropole (LoD2 photogrammétrique, base 2017
 * reprise à chaque prise de vue aérienne, Licence Ouverte 2.0), en dalles de 819,2 m. Chaque dalle est
 * un zip OBJ (jusqu'à 40 Mo, surtout des textures) : on n'en lit que le sommaire et `complet_blanc.obj`,
 * tous les bâtiments sans texture (0,2 à 2,5 Mo compressés), par lecture partielle.
 * Le serveur des zips n'envoie pas d'en-tête CORS : lisible seulement sur ordinateur, où le processus
 * principal les ajoute (voir src/main/index.ts).
 */
import { toLambert93 } from '../domain/geo/lambert93'
import { coverMaskFrom } from '../domain/scene3d/hdModel'
import { cacheGet, cachePut, fetchCached } from './cache'
import { zipObjTriangles, type HdCounter, type HdGeometry } from './hdService'

/** Dalles de 819,2 m de la maquette, avec l'adresse de leur zip OBJ (service cartographique, avec CORS). */
const TILES = 'https://geo.brest-metropole.fr/arcgis/rest/services/public/GPB_D3D/MapServer/1099002/query'
/** Bâtiments de la dalle, sans texture. */
const BUILDINGS = /complet_blanc\.obj$/i
const CACHE_KEY = 'brest-obj-v1:'
/**
 * Origine des coordonnées des OBJ, la même pour toute la métropole (Lambert 93, m) : retrouvée en
 * recalant les sommets sur les emprises des toits publiées, vérifiée sur six dalles. Altitudes NGF.
 */
export const BREST_OBJ_ORIGIN = { x: 145_168, y: 6_836_820 }

/** Brest métropole et ses abords (Plouzané à Plougastel-Daoulas, Le Relecq-Kerhuon à Guipavas). */
export function inBrest(lat: number, lon: number): boolean {
  return lat > 48.3 && lat < 48.5 && lon > -4.8 && lon < -4.25
}

/**
 * Triangles d'une dalle, dans le repère des OBJ, depuis le cache ou le réseau. Une dalle illisible
 * (zip remplacé ou absent) est ignorée plutôt que de priver la vue de toutes les autres.
 * Les dalles en cache ne sont pas comparées aux mises à jour de la maquette : vider le cache les relit.
 */
async function tileTriangles(name: string, url: string, counter: HdCounter): Promise<Float32Array> {
  const hit = await cacheGet(CACHE_KEY + name)
  if (hit) return new Float32Array(hit)
  try {
    const out = await zipObjTriangles(url, BUILDINGS, counter)
    void cachePut(CACHE_KEY + name, out.buffer)
    return out
  } catch {
    return new Float32Array(0)
  }
}

/** Bâtiments des dalles qui touchent le cercle de rayon `radius` (plus 60 m), ou null hors de la maquette. */
export async function loadBrestBuildings(
  lat: number,
  lon: number,
  radius: number,
  onProgress?: (done: number, total: number) => void
): Promise<HdGeometry | null> {
  const reach = radius + 60
  const query = new URLSearchParams({
    geometry: `${lon.toFixed(6)},${lat.toFixed(6)}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    distance: String(Math.ceil(reach)),
    units: 'esriSRUnit_Meter',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: 'NDALLE,URL_OBJ',
    returnGeometry: 'false',
    f: 'json'
  })
  const list = JSON.parse(new TextDecoder().decode(await fetchCached(`${TILES}?${query}`))) as {
    features?: { attributes: { NDALLE: string; URL_OBJ: string | null } }[]
  }
  const tiles = (list.features ?? []).map((f) => f.attributes).filter((a) => a.URL_OBJ)
  if (tiles.length === 0) return null

  const counter: HdCounter = { done: 0, total: 0, report: () => onProgress?.(counter.done, counter.total) }
  const parts = await Promise.all(tiles.map((t) => tileTriangles(t.NDALLE, t.URL_OBJ!, counter)))
  const anchor = toLambert93(lat, lon)
  const dx = BREST_OBJ_ORIGIN.x - anchor.x
  const dy = BREST_OBJ_ORIGIN.y - anchor.y
  const triangles = new Float32Array(parts.reduce((s, p) => s + p.length, 0))
  let w = 0
  for (const p of parts) {
    for (let i = 0; i < p.length; i += 3) {
      triangles[w++] = p[i] + dx
      triangles[w++] = p[i + 1] + dy
      triangles[w++] = p[i + 2]
    }
  }
  if (triangles.length === 0) return null
  // Dalles de la maquette qui débordent la métropole : seuls les bâtiments reconstruits des cases
  // qui ont des bâtiments HD sont remplacés.
  const coverMask = coverMaskFrom(triangles, anchor.x, anchor.y, reach)
  return {
    anchorX: anchor.x,
    anchorY: anchor.y,
    triangles,
    tiles: [],
    coverMask,
    tileCount: tiles.length
  }
}
