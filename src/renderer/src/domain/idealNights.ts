/**
 * Nuits idéales parmi les nuits prévues : sans pluie, ciel dégagé, Lune faible ou couchée.
 *
 * Période utilisable d'une nuit :
 * - Lune éclairée à 25 % ou moins : sa lumière est négligeable, toute la nuit noire compte ;
 * - sinon, la plus longue période de nuit noire où la Lune est couchée.
 * Elle doit durer au moins 2 h (une pose longue doit y tenir). Nuages et pluie ne sont jugés que
 * sur cette période : une nuit couverte avant le coucher de la Lune, dégagée ensuite, convient.
 */
import type { NightInfo } from './calendar'
import { summarizeNight, type HourlyForecast, type NightWeather } from './weather'

/** Lune au plus éclairée à 25 % : même seuil que la tranche la plus favorable du calendrier. */
export const IDEAL_MAX_MOON = 0.25
export const IDEAL_MIN_DARK_MS = 2 * 3600_000
/** Couverture nuageuse moyenne (%) et probabilité de précipitation la plus forte (%) admises. */
export const IDEAL_MAX_CLOUD = 20
export const IDEAL_MAX_PRECIP = 20

export interface UsableSpan {
  from: Date
  to: Date
  /** Toute la nuit noire est utilisable (Lune faible, ou couchée toute la nuit). */
  whole: boolean
}

/** Période utilisable de la nuit, ou null (pas de nuit noire, ou Lune couchée moins de 2 h). */
export function usableSpan(night: NightInfo): UsableSpan | null {
  const w = night.window
  if (w.kind === 'none' || !night.moon) return null
  let span: UsableSpan
  if (night.illumination <= IDEAL_MAX_MOON || night.moon.state === 'absent') {
    span = { from: w.start, to: w.end, whole: true }
  } else {
    // Périodes sans Lune : les creux entre les intervalles où elle est levée.
    let best: UsableSpan | null = null
    const consider = (from: number, to: number) => {
      if (to - from > (best ? best.to.getTime() - best.from.getTime() : 0)) {
        best = { from: new Date(from), to: new Date(to), whole: false }
      }
    }
    let cursor = w.start.getTime()
    const ups = [...night.moon.intervals].sort((a, b) => a.from.getTime() - b.from.getTime())
    for (const up of ups) {
      consider(cursor, up.from.getTime())
      cursor = Math.max(cursor, up.to.getTime())
    }
    consider(cursor, w.end.getTime())
    if (!best) return null
    span = best
  }
  return span.to.getTime() - span.from.getTime() >= IDEAL_MIN_DARK_MS ? span : null
}

export interface CandidateNight {
  night: NightInfo
  span: UsableSpan
  /** Météo sur la seule période utilisable. */
  weather: NightWeather
  ideal: boolean
}

/**
 * Nuits idéales, dans l'ordre des dates ; à défaut, la nuit la plus proche des critères
 * (Lune favorable, le moins de nuages et de pluie).
 */
export function findIdealNights(
  nights: NightInfo[],
  forecast: HourlyForecast
): { ideal: CandidateNight[]; closest: CandidateNight | null } {
  const candidates: CandidateNight[] = []
  for (const night of nights) {
    const span = usableSpan(night)
    if (!span) continue
    const weather = summarizeNight(forecast, span.from, span.to)
    if (!weather) continue
    const ideal = weather.cloud <= IDEAL_MAX_CLOUD && weather.precipProbability < IDEAL_MAX_PRECIP
    candidates.push({ night, span, weather, ideal })
  }
  const ideal = candidates.filter((c) => c.ideal)
  if (ideal.length > 0 || candidates.length === 0) return { ideal, closest: null }
  const score = (c: CandidateNight) => c.weather.cloud + c.weather.precipProbability
  const closest = candidates.reduce((a, b) => (score(b) < score(a) ? b : a))
  return { ideal, closest }
}
