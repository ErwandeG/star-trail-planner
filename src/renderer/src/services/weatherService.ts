import { FORECAST_NIGHTS, type HourlyForecast } from '../domain/weather'
import { cacheGet, cachePut } from './cache'

// Prévisions Open-Meteo (CC BY 4.0), modèles de Météo-France en priorité sur la France.

/** Durée de validité d'une prévision en mémoire. */
const TTL_MS = 3600_000
const cache = new Map<string, { at: number; data: Promise<HourlyForecast> }>()

const HOURLY = [
  'cloud_cover',
  'cloud_cover_low',
  'cloud_cover_mid',
  'cloud_cover_high',
  'temperature_2m',
  'precipitation_probability',
  'snowfall'
] as const

function forecastUrl(lat: number, lon: number): string {
  const q = new URLSearchParams({
    // Position arrondie à environ 1 km : la maille du modèle météo, et rien de plus précis ne part.
    latitude: lat.toFixed(2),
    longitude: lon.toFixed(2),
    hourly: HOURLY.join(','),
    // Une journée de plus : la dernière nuit déborde sur le lendemain matin.
    forecast_days: String(FORECAST_NIGHTS + 1),
    timeformat: 'unixtime',
    timezone: 'Europe/Paris'
  })
  return `https://api.open-meteo.com/v1/forecast?${q}`
}

/**
 * Prévisions en ligne ; la dernière réponse reçue pour ce point est gardée sur le disque et sert sans
 * réseau (sur le terrain), tant qu'elle couvre encore des nuits à venir.
 */
async function download(lat: number, lon: number): Promise<HourlyForecast> {
  const key = `meteo:${lat.toFixed(2)},${lon.toFixed(2)}`
  try {
    const forecast = await downloadOnline(lat, lon)
    void cachePut(key, new TextEncoder().encode(JSON.stringify(forecast)).buffer as ArrayBuffer)
    return forecast
  } catch (e) {
    const saved = await cacheGet(key)
    if (saved) return JSON.parse(new TextDecoder().decode(saved)) as HourlyForecast
    throw e
  }
}

async function downloadOnline(lat: number, lon: number): Promise<HourlyForecast> {
  const res = await fetch(forecastUrl(lat, lon), { signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const json = (await res.json()) as { hourly?: Record<string, (number | null)[]> }
  const h = json.hourly
  if (!h || !Array.isArray(h.time)) throw new Error('réponse inattendue')
  const col = (k: string) => (Array.isArray(h[k]) ? h[k] : h.time.map(() => null))
  return {
    time: (h.time as number[]).map((s) => s * 1000),
    cloud: col('cloud_cover'),
    cloudLow: col('cloud_cover_low'),
    cloudMid: col('cloud_cover_mid'),
    cloudHigh: col('cloud_cover_high'),
    temperature: col('temperature_2m'),
    precipProbability: col('precipitation_probability'),
    snowfall: col('snowfall')
  }
}

/**
 * Prévisions heure par heure pour les 10 prochaines nuits. Gardées une heure en mémoire pour un même
 * point (arrondi à environ 1 km) ; une erreur n'est pas gardée.
 */
export function loadForecast(lat: number, lon: number): Promise<HourlyForecast> {
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.data
  const data = download(lat, lon)
  cache.set(key, { at: Date.now(), data })
  data.catch(() => cache.delete(key))
  return data
}
