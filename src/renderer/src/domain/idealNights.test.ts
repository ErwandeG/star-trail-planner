import { describe, expect, it } from 'vitest'
import type { NightInfo } from './calendar'
import { findIdealNights, usableSpan } from './idealNights'
import type { HourlyForecast } from './weather'

const H = 3600_000
const t0 = Date.UTC(2026, 11, 5, 12)
/** Heure h après midi UTC du 5 décembre. */
const at = (h: number) => new Date(t0 + h * H)

/** Nuit noire de 18 h à 6 h (UTC), Lune éclairée à `illumination`, levée sur les intervalles donnés. */
function night(illumination: number, ups: [number, number][], dayOffset = 0): NightInfo {
  const shift = dayOffset * 24
  const intervals = ups.map(([a, b]) => ({ from: at(a + shift), to: at(b + shift) }))
  const state = intervals.length === 0 ? 'absent' : ups.some(([a, b]) => a === 6 && b === 18) ? 'present' : 'partial'
  return {
    day: { year: 2026, month: 12, day: 5 + dayOffset },
    window: { kind: 'astronomical', start: at(6 + shift), end: at(18 + shift) },
    illumination,
    tranche: 'green',
    moon: { state, intervals, rises: [], sets: [] }
  }
}

/** Trois jours de prévisions heure par heure, valeurs données par une fonction de l'heure. */
function forecast(f: (h: number) => { cloud?: number; precip?: number }): HourlyForecast {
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
  for (let h = 0; h < 72; h++) {
    const v = f(h)
    out.time.push(t0 + h * H)
    out.cloud.push(v.cloud ?? 0)
    out.cloudLow.push(0)
    out.cloudMid.push(0)
    out.cloudHigh.push(0)
    out.temperature.push(2)
    out.precipProbability.push(v.precip ?? 0)
    out.snowfall.push(0)
  }
  return out
}

describe('période utilisable', () => {
  it('garde toute la nuit noire quand la Lune est éclairée à 25 % ou moins, même levée', () => {
    const span = usableSpan(night(0.2, [[6, 10]]))!
    expect(span.whole).toBe(true)
    expect(span.from).toEqual(at(6))
    expect(span.to).toEqual(at(18))
  })

  it('garde la plus longue période sans Lune quand elle est plus éclairée', () => {
    // Lune levée de 18 h à 21 h (début de nuit) : sans Lune de 21 h à 6 h.
    const span = usableSpan(night(0.6, [[6, 9]]))!
    expect(span.whole).toBe(false)
    expect(span.from).toEqual(at(9))
    expect(span.to).toEqual(at(18))
  })

  it('écarte une nuit où la Lune n’est couchée que moins de 2 h', () => {
    expect(usableSpan(night(0.6, [[6, 16.5]]))).toBeNull()
    expect(usableSpan(night(0.9, [[6, 18]]))).toBeNull()
  })

  it('garde toute la nuit quand la Lune, même pleine, reste couchée', () => {
    expect(usableSpan(night(0.95, []))!.whole).toBe(true)
  })
})

describe('nuits idéales', () => {
  it('ne juge les nuages que sur la période sans Lune', () => {
    // Couvert tant que la Lune est levée (18 h–21 h), dégagé ensuite.
    const f = forecast((h) => ({ cloud: h < 9 ? 100 : 5 }))
    const { ideal } = findIdealNights([night(0.6, [[6, 9]])], f)
    expect(ideal).toHaveLength(1)
  })

  it('écarte la pluie et les nuages, et propose la nuit la plus proche à défaut', () => {
    const nights = [night(0.1, [], 0), night(0.1, [], 1)]
    // Première nuit : couverte ; seconde : peu nuageuse mais 30 % de nuages.
    const f = forecast((h) => ({ cloud: h < 24 ? 90 : 30 }))
    const { ideal, closest } = findIdealNights(nights, f)
    expect(ideal).toHaveLength(0)
    expect(closest?.night.day.day).toBe(6)
    const rainy = findIdealNights([night(0.1, [])], forecast(() => ({ cloud: 0, precip: 50 })))
    expect(rainy.ideal).toHaveLength(0)
  })
})
