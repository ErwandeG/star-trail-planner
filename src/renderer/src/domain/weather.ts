/**
 * Météo des nuits : des prévisions heure par heure (Open-Meteo) au résumé d'une nuit.
 *
 * Pour une photo de nuit, seul compte le ciel pendant la nuit : on résume les heures comprises dans
 * la fenêtre de nuit du calendrier (nuit astronomique, ou nautique à défaut).
 */

/** Prévisions heure par heure ; chaque tableau a la même longueur que `time`. */
export interface HourlyForecast {
  /** Instants (millisecondes UTC). */
  time: number[]
  /** Couverture nuageuse totale et par étage (%). */
  cloud: (number | null)[]
  cloudLow: (number | null)[]
  cloudMid: (number | null)[]
  cloudHigh: (number | null)[]
  /** Température à 2 m (°C). */
  temperature: (number | null)[]
  /** Probabilité de précipitation (%). */
  precipProbability: (number | null)[]
  /** Neige tombée dans l'heure (cm). */
  snowfall: (number | null)[]
}

export interface NightWeather {
  /** Couverture nuageuse moyenne sur la nuit (%), totale et par étage. */
  cloud: number
  cloudLow: number
  cloudMid: number
  cloudHigh: number
  /** Température en début et en fin de nuit, minimum (°C). */
  tempStart: number
  tempEnd: number
  tempMin: number
  /** Probabilité de précipitation la plus forte de la nuit (%). */
  precipProbability: number
  /** Précipitation attendue sous forme de neige plutôt que de pluie. */
  snow: boolean
  /** Couverture nuageuse heure par heure, pour la frise du détail. */
  hours: { time: number; cloud: number }[]
}

/** Nombre de nuits prévues, à partir de ce soir. */
export const FORECAST_NIGHTS = 10
/** À partir de cette nuit (0 = ce soir), la prévision est peu fiable. */
export const UNCERTAIN_FROM_NIGHT = 5
/** Seuil de probabilité à partir duquel l'icône annonce de la pluie ou de la neige (%). */
export const PRECIP_ICON_THRESHOLD = 40

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length

/**
 * Résumé de la nuit [start, end] : null si les prévisions ne couvrent aucune heure de la nuit.
 * Neige : de la neige est annoncée, ou il fait moins de 1 °C.
 */
export function summarizeNight(f: HourlyForecast, start: Date, end: Date): NightWeather | null {
  const from = start.getTime()
  const to = end.getTime()
  const idx: number[] = []
  for (let i = 0; i < f.time.length; i++) {
    if (f.time[i] >= from - 30 * 60_000 && f.time[i] <= to + 30 * 60_000 && f.cloud[i] !== null) idx.push(i)
  }
  if (idx.length === 0) return null
  const pick = (a: (number | null)[]) => idx.map((i) => a[i]).filter((v): v is number => v !== null)
  const temps = pick(f.temperature)
  const probs = pick(f.precipProbability)
  const snowfall = pick(f.snowfall)
  const tempMin = temps.length ? Math.min(...temps) : NaN
  const precipProbability = probs.length ? Math.max(...probs) : 0
  return {
    cloud: mean(pick(f.cloud)),
    cloudLow: pick(f.cloudLow).length ? mean(pick(f.cloudLow)) : NaN,
    cloudMid: pick(f.cloudMid).length ? mean(pick(f.cloudMid)) : NaN,
    cloudHigh: pick(f.cloudHigh).length ? mean(pick(f.cloudHigh)) : NaN,
    tempStart: temps[0] ?? NaN,
    tempEnd: temps[temps.length - 1] ?? NaN,
    tempMin,
    precipProbability,
    snow: snowfall.some((s) => s > 0) || tempMin < 1,
    hours: idx.map((i) => ({ time: f.time[i], cloud: f.cloud[i] as number }))
  }
}

/**
 * Icône du ciel de la nuit : pluie ou neige dès que le risque atteint 40 %, sinon selon les nuages :
 * ✨ dégagé (< 20 %), 🌤 peu nuageux (< 45 %), ⛅ nuageux (< 75 %), ☁ couvert.
 */
export function weatherIcon(w: NightWeather): string {
  if (w.precipProbability >= PRECIP_ICON_THRESHOLD) return w.snow ? '🌨' : '🌧'
  if (w.cloud < 20) return '✨'
  if (w.cloud < 45) return '🌤'
  if (w.cloud < 75) return '⛅'
  return '☁'
}

const deg = (t: number) => `${Math.round(t)}°`.replace('-', '−')

/** Résumé d'une ligne, pour l'info-bulle de la case. */
export function weatherSummary(w: NightWeather): string {
  return (
    `Nuages ${Math.round(w.cloud)} % · ${deg(w.tempStart)} → ${deg(w.tempEnd)} · ` +
    `${w.snow ? 'neige' : 'pluie'} ${Math.round(w.precipProbability)} %`
  )
}

/** Lignes du détail de la nuit. */
export function weatherLines(w: NightWeather): string[] {
  const layers = [w.cloudLow, w.cloudMid, w.cloudHigh].every((v) => Number.isFinite(v))
    ? ` (bas ${Math.round(w.cloudLow)} %, moyens ${Math.round(w.cloudMid)} %, hauts ${Math.round(w.cloudHigh)} %)`
    : ''
  return [
    `Nuages : ${Math.round(w.cloud)} % en moyenne${layers}.`,
    `Température : ${deg(w.tempStart)} → ${deg(w.tempEnd)} (minimum ${deg(w.tempMin)}).`,
    `Risque de ${w.snow ? 'neige' : 'pluie'} : ${Math.round(w.precipProbability)} %.`
  ]
}
