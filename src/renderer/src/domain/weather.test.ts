import { describe, expect, it } from 'vitest'
import { summarizeNight, weatherIcon, weatherLines, weatherSummary, type HourlyForecast } from './weather'

const H = 3600_000
const t0 = Date.UTC(2026, 10, 29, 12)

/** 24 heures à partir de midi UTC, valeurs données par une fonction de l'heure. */
function forecast(f: (h: number) => Partial<Record<keyof HourlyForecast, number | null>>): HourlyForecast {
  const out: HourlyForecast = {
    time: [],
    cloud: [],
    cloudLow: [],
    cloudMid: [],
    cloudHigh: [],
    temperature: [],
    precipProbability: [],
    snowfall: []
  }
  for (let h = 0; h < 24; h++) {
    const v = f(h)
    out.time.push(t0 + h * H)
    out.cloud.push(v.cloud ?? 0)
    out.cloudLow.push(v.cloudLow ?? 0)
    out.cloudMid.push(v.cloudMid ?? 0)
    out.cloudHigh.push(v.cloudHigh ?? 0)
    out.temperature.push(v.temperature ?? 10)
    out.precipProbability.push(v.precipProbability ?? 0)
    out.snowfall.push(v.snowfall ?? 0)
  }
  return out
}

describe('météo de la nuit', () => {
  // Nuit de 19 h à 5 h UTC.
  const start = new Date(t0 + 7 * H)
  const end = new Date(t0 + 17 * H)

  it('ne retient que les heures de la nuit', () => {
    const f = forecast((h) => ({ cloud: h >= 7 && h <= 17 ? 10 : 100, temperature: 20 - h, precipProbability: h === 3 ? 90 : 5 }))
    const w = summarizeNight(f, start, end)!
    expect(w.cloud).toBeCloseTo(10)
    expect(w.tempStart).toBe(13)
    expect(w.tempEnd).toBe(3)
    expect(w.tempMin).toBe(3)
    expect(w.precipProbability).toBe(5)
    expect(w.hours).toHaveLength(11)
    expect(weatherIcon(w)).toBe('✨')
  })

  it('annonce la pluie ou la neige dès 40 % de risque', () => {
    const rain = summarizeNight(forecast(() => ({ cloud: 100, precipProbability: 60 })), start, end)!
    expect(weatherIcon(rain)).toBe('🌧')
    const snow = summarizeNight(forecast(() => ({ cloud: 100, precipProbability: 60, temperature: -2 })), start, end)!
    expect(weatherIcon(snow)).toBe('🌨')
    expect(weatherSummary(snow)).toBe('Nuages 100 % · −2° → −2° · neige 60 %')
  })

  it('choisit l’icône selon les nuages', () => {
    const icon = (cloud: number) => weatherIcon(summarizeNight(forecast(() => ({ cloud })), start, end)!)
    expect(icon(30)).toBe('🌤')
    expect(icon(60)).toBe('⛅')
    expect(icon(90)).toBe('☁')
  })

  it('rend null hors de la période prévue, et détaille les étages', () => {
    const f = forecast(() => ({ cloud: 50, cloudLow: 10, cloudMid: 20, cloudHigh: 40 }))
    expect(summarizeNight(f, new Date(t0 + 40 * H), new Date(t0 + 50 * H))).toBeNull()
    expect(weatherLines(summarizeNight(f, start, end)!)).toEqual([
      'Température : 10° → 10° (minimum 10°).',
      'Risque de pluie : 0 %.'
    ])
  })
})
