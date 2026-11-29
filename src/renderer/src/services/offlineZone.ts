/**
 * Préparer un lieu pour le terrain : tout ce que la vue a besoin de télécharger est chargé d'avance dans
 * le cache disque (carte, contours et LiDAR des bâtiments, relief lointain, météo). Sur place, sans
 * réseau, la carte, le calendrier et la vue 3D de ce lieu fonctionnent.
 */
import type { ViewPreferences } from '../domain/preferences'
import { cacheStats, fetchCached } from './cache'
import { tileUrlsAround } from './mapTiles'
import { loadReliefGrids } from './reliefService'
import { loadTerrain } from './terrainService'
import { loadForecast } from './weatherService'

/** Téléchargements de tuiles en parallèle. */
const TILE_CONCURRENCY = 6

/** Prépare le lieu ; renvoie la place prise dans le cache (octets). Lève une erreur si la vue 3D ne peut pas être préparée. */
export async function prepareZone(
  lat: number,
  lon: number,
  prefs: ViewPreferences,
  onStep: (text: string) => void
): Promise<number> {
  const before = (await cacheStats()).bytes

  const tiles = tileUrlsAround(lat, lon)
  let done = 0
  const queue = [...tiles]
  onStep(`Carte : 0 / ${tiles.length} tuiles`)
  await Promise.all(
    Array.from({ length: TILE_CONCURRENCY }, async () => {
      for (let url = queue.shift(); url; url = queue.shift()) {
        await fetchCached(url, 15_000).catch(() => null) // une tuile manquante n'empêche rien
        onStep(`Carte : ${++done} / ${tiles.length} tuiles`)
      }
    })
  )

  onStep('Bâtiments et relief LiDAR…')
  const terrain = await loadTerrain(lat, lon, prefs.radius, {
    hdBuildings: prefs.hdBuildings,
    trees: prefs.showTrees,
    onProgress: (f, label) => onStep(`${label} (${Math.round(f * 100)} %)`)
  })
  if (terrain.status === 'error') throw new Error(terrain.message)

  if (prefs.reliefOn && prefs.reliefDistanceM > prefs.radius) {
    await loadReliefGrids(terrain.lat, terrain.lon, prefs.reliefDistanceM, (d, t) => onStep(`Relief lointain : ${d} / ${t}`))
  }

  onStep('Météo…')
  await loadForecast(lat, lon).catch(() => null) // sans prévision, le reste reste utilisable

  return Math.max(0, (await cacheStats()).bytes - before)
}
