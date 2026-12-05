/**
 * Bâtiments HD de la métropole montpelliéraine : maquette 3D 2020 de Montpellier Méditerranée Métropole
 * (CityGML LoD2.2, licence ODbL), en Lambert 93 et altitudes NGF. Une seule archive de 477 Mo qui contient
 * 15 zones ; on ne lit que les zones autour du point, par lecture partielle (requêtes « Range »).
 * Chaque zone est un seul fichier CityGML compressé (jusqu'à 43 Mo) : il faut le télécharger en entier,
 * mais on le lit en flux (jusqu'à 571 Mo de texte) et on ne garde en cache que les triangles des cases
 * de 100 m affichées, pas la zone : une vue déjà faite revient sans réseau ni lecture du XML.
 * On ne lit que le cercle affiché (première vue plus rapide) : les cases du bord ne sont que partielles
 * et ne resservent qu'au même endroit ; ailleurs, les zones sont relues.
 */
import { toLambert93 } from '../domain/geo/lambert93'
import { cellServes, cellsAround, decodeCell, encodeCell, joinCells, splitByCell } from '../domain/scene3d/cellCache'
import { CityGmlReader } from '../domain/scene3d/cityGml'
import { entryData, parseZipDirectory, type ZipEntry } from '../domain/scene3d/hdModel'
import { zonesNear } from '../domain/scene3d/montpellierZones'
import { cacheDeletePrefix, cacheGet, cachePut } from './cache'
import { fetchRange, type HdGeometry } from './hdService'

const ARCHIVE = 'https://data.montpellier3m.fr/sites/default/files/ressources/MMM_MMM_Bat3D.zip'
const CACHE_KEY = 'mtp-bati-2020-v3:'
/** Anciens formats (zones entières, puis cases sans cercle lu), supprimés au premier passage. */
const OLD_CACHE_KEYS = ['mtp-bati-2020-v1:', 'mtp-bati-2020-v2:']
/**
 * Un polygone est trié sur son premier sommet : on garde ceux qui commencent jusqu'à 60 m au-delà du
 * cercle, pour ne pas perdre un long mur qui y entre.
 */
const POLYGON_MARGIN_M = 60

let oldCacheCleared = false

/** La maquette couvre-t-elle une partie du cercle de rayon `reach` autour du point ? */
export function inMontpellier(lat: number, lon: number, reach: number): boolean {
  const p = toLambert93(lat, lon)
  return zonesNear(p.x, p.y, reach).length > 0
}

/** Morceau de l'archive (avec nouveaux essais) ; l'archive entière (477 Mo) n'est jamais téléchargée. */
function range(start: number, end: number | null): Promise<{ bytes: Uint8Array; total: number }> {
  return fetchRange(ARCHIVE, end === null ? `bytes=-${start}` : `bytes=${start}-${end}`, true)
}

/** Sommaire de l'archive (15 zones et l'index), depuis le cache ou sa fin. */
async function directory(): Promise<ZipEntry[]> {
  const hit = await cacheGet(CACHE_KEY + 'sommaire')
  if (hit) return JSON.parse(new TextDecoder().decode(hit)) as ZipEntry[]
  const { bytes, total } = await range(4096, null)
  const entries = parseZipDirectory(bytes, total - bytes.length)
  if (!entries) throw new Error('Maquette de Montpellier : sommaire illisible')
  void cachePut(CACHE_KEY + 'sommaire', new TextEncoder().encode(JSON.stringify(entries)).buffer)
  return entries
}

/** Fichier CityGML compressé (deflate) d'une zone, lu dans l'archive (jamais gardé en cache). */
async function zoneData(zone: number, entries: ZipEntry[]): Promise<Uint8Array> {
  const outer = entries.find((e) => e.name === `Batch${zone}_bati_2020.zip`)
  if (!outer) throw new Error(`Maquette de Montpellier : zone ${zone} absente`)
  // Zip de la zone, rangé sans compression dans l'archive ; il contient un seul fichier .gml compressé.
  const { bytes } = await range(outer.localHeaderOffset, outer.localHeaderOffset + 1024 + outer.compressedSize)
  const inner = entryData(bytes, outer)
  const gml = parseZipDirectory(inner, 0)?.find((e) => e.name.endsWith('.gml'))
  if (!gml) throw new Error(`Maquette de Montpellier : zone ${zone} illisible`)
  return entryData(inner.subarray(gml.localHeaderOffset), gml)
}

/** Lecture en flux d'une zone : décompression et texte passés au lecteur morceau par morceau. */
async function readZone(data: Uint8Array, reader: CityGmlReader): Promise<void> {
  const text = new Blob([data as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'))
    .pipeThrough(new TextDecoderStream())
  const r = text.getReader()
  for (;;) {
    const { done, value } = await r.read()
    if (done) break
    reader.push(value)
  }
}

/** Bâtiments autour du point jusqu'au rayon (plus 60 m), ou null hors de la maquette. */
export async function loadMontpellierBuildings(
  lat: number,
  lon: number,
  radius: number,
  onProgress?: (done: number, total: number) => void
): Promise<HdGeometry | null> {
  if (!oldCacheCleared) {
    oldCacheCleared = true
    for (const key of OLD_CACHE_KEYS) void cacheDeletePrefix(key)
  }
  const p = toLambert93(lat, lon)
  const reach = radius + 60
  const zones = zonesNear(p.x, p.y, reach)
  if (zones.length === 0) return null
  const geometry = (triangles: Float32Array): HdGeometry | null =>
    triangles.length === 0
      ? null
      : {
          anchorX: p.x,
          anchorY: p.y,
          triangles,
          tiles: [],
          coverRadius: reach,
          // Bâtiments remplacés : ceux du cercle, comme pour Lille.
          tileCount: zones.length
        }

  // Toutes les cases affichées déjà en cache et valables pour ce cercle : ni réseau ni lecture du XML.
  const keys = cellsAround(p.x, p.y, reach)
  const cached = await Promise.all(keys.map(async (k) => {
    const buf = await cacheGet(CACHE_KEY + k)
    return buf ? decodeCell(k, buf) : null
  }))
  if (cached.every((c) => c !== null && cellServes(c, p.x, p.y, reach))) {
    onProgress?.(zones.length, zones.length)
    return geometry(joinCells(keys.map((k, n) => [k, cached[n]!.triangles]), p.x, p.y, reach))
  }

  onProgress?.(0, zones.length)
  const entries = await directory()
  const reader = new CityGmlReader((x, y) => Math.hypot(x - p.x, y - p.y) <= reach + POLYGON_MARGIN_M, p.x, p.y)
  let done = 0
  for (const zone of zones) {
    await readZone(await zoneData(zone, entries), reader)
    onProgress?.(++done, zones.length)
  }
  const cells = splitByCell(reader.triangles(), p.x, p.y)
  const shown: [string, Float32Array][] = keys.map((k) => [k, Float32Array.from(cells.get(k) ?? [])])
  for (const [k, t] of shown) void cachePut(CACHE_KEY + k, encodeCell(k, t, p.x, p.y, reach))
  return geometry(joinCells(shown, p.x, p.y, reach))
}
