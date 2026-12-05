import { describe, expect, it } from 'vitest'
import { inBrest, loadBrestBuildings } from './brestService'
import { inClermont, loadClermontBuildings } from './clermontService'
import { hdLoader } from './hdCities'
import { inLille, loadLilleBuildings } from './meshService'
import { inMontpellier, loadMontpellierBuildings } from './montpellierService'
import { loadStrasbourgBuildings } from './strasbourgService'

type LatLon = readonly [number, number]

const LILLE = [50.6366, 3.0635] as const
const CLERMONT = [45.7786, 3.0821] as const // place de Jaude
const BREST = [48.3904, -4.486] as const
const MONTPELLIER = [43.6085, 3.8797] as const // place de la Comédie
const STRASBOURG = [48.5818, 7.7508] as const
const PARIS = [48.8566, 2.3522] as const

describe('villes des bâtiments HD', () => {
  it('reconnaît chaque ville, et seulement elle', () => {
    expect(inLille(...LILLE)).toBe(true)
    expect(inClermont(...CLERMONT, 210)).toBe(true)
    expect(inBrest(...BREST)).toBe(true)
    expect(inMontpellier(...MONTPELLIER, 210)).toBe(true)
    for (const p of [STRASBOURG, PARIS] as LatLon[]) {
      expect(inLille(...p)).toBe(false)
      expect(inClermont(...p, 560)).toBe(false)
      expect(inBrest(...p)).toBe(false)
      expect(inMontpellier(...p, 560)).toBe(false)
    }
  })
})

describe('hdLoader', () => {
  it('choisit la maquette de la ville', () => {
    expect(hdLoader(...LILLE, 150, true)).toBe(loadLilleBuildings)
    expect(hdLoader(...CLERMONT, 150, true)).toBe(loadClermontBuildings)
    expect(hdLoader(...BREST, 150, true)).toBe(loadBrestBuildings)
    expect(hdLoader(...MONTPELLIER, 150, true)).toBe(loadMontpellierBuildings)
    expect(hdLoader(...STRASBOURG, 150, true)).toBe(loadStrasbourgBuildings)
  })

  it('interroge Strasbourg partout ailleurs (son catalogue répond null hors de la maquette)', () => {
    expect(hdLoader(...PARIS, 500, true)).toBe(loadStrasbourgBuildings)
  })

  it('sans lecture des serveurs sans CORS (Android), pas de HD à Brest ni à Montpellier', async () => {
    expect(hdLoader(...LILLE, 150, false)).toBe(loadLilleBuildings)
    expect(hdLoader(...CLERMONT, 150, false)).toBe(loadClermontBuildings)
    for (const p of [BREST, MONTPELLIER] as LatLon[]) {
      const loader = hdLoader(...p, 150, false)
      expect(loader).not.toBe(loadStrasbourgBuildings)
      expect(await loader(...p, 150)).toBeNull()
    }
  })
})
