import { describe, expect, it } from 'vitest'
import type { Place } from './place'
import {
  addSpot,
  distanceM,
  editSpot,
  preparedAt,
  recordPrepared,
  removeSpot,
  sanitizePrepared,
  sanitizeSpots,
  sanitizeView,
  saveSpot,
  spotAt,
  spotPlace,
  updateSpot,
  zonesAt,
  type Decor,
  type SpotView
} from './spots'

const KLEBER: Place = { label: 'Place Kléber', lat: 48.58351, lon: 7.74578, kind: 'housenumber', context: '67, Bas-Rhin' }
const decor = (radius: 50 | 150 | 500): Decor => ({ radius, showTrees: true, hdBuildings: false, reliefOn: false, reliefDistanceM: 5000 })
const VIEW: SpotView = { azimuth: -20, altitude: 45, roll: 2, focalMm: 14, orientation: 'portrait', durationMin: 90, eyeHeight: 1.6 }
let n = 0
const newId = () => `id${++n}`

describe('distanceM', () => {
  it('mesure quelques mètres à Strasbourg', () => {
    expect(distanceM(48.58, 7.74, 48.58009, 7.74)).toBeCloseTo(10, 0)
    expect(distanceM(48.58, 7.74, 48.58, 7.740135)).toBeCloseTo(10, 0)
  })
})

describe('saveSpot', () => {
  it('ajoute un spot en tête, nommé comme le lieu', () => {
    const { spots, spot, added } = saveSpot([], KLEBER, undefined, 1000, newId)
    expect(added).toBe(true)
    expect(spots).toEqual([spot])
    expect(spot).toMatchObject({ name: 'Place Kléber', note: '', lat: 48.58351, kind: 'housenumber', context: '67, Bas-Rhin', savedAt: 1000 })
    expect(spot.view).toBeUndefined()
    const second = saveSpot(spots, { label: 'Ailleurs', lat: 48.6, lon: 7.7, kind: 'point' }, VIEW, 2000, newId)
    expect(second.spots.map((s) => s.name)).toEqual(['Ailleurs', 'Place Kléber'])
  })

  it('met à jour le spot à moins de 10 m : position exacte, vue, nom et note gardés', () => {
    const first = saveSpot([], KLEBER, undefined, 1000, newId)
    const named = editSpot(first.spots, first.spot.id, 'Mon spot', 'Garer rue X')
    const moved = { ...KLEBER, lat: KLEBER.lat + 0.00005 }
    const again = saveSpot(named, moved, VIEW, 2000, newId)
    expect(again.added).toBe(false)
    expect(again.spots).toHaveLength(1)
    expect(again.spot).toMatchObject({ id: first.spot.id, name: 'Mon spot', note: 'Garer rue X', lat: moved.lat, view: VIEW, savedAt: 2000 })
    // Sans vue fournie : l'ancienne est gardée.
    expect(saveSpot(again.spots, KLEBER, undefined, 3000, newId).spot.view).toEqual(VIEW)
  })
})

describe('spotAt', () => {
  it('trouve le spot le plus proche à moins de 10 m', () => {
    const a = saveSpot([], KLEBER, undefined, 1, newId).spots
    expect(spotAt(a, KLEBER.lat + 0.00005, KLEBER.lon)?.name).toBe('Place Kléber')
    expect(spotAt(a, KLEBER.lat + 0.0002, KLEBER.lon)).toBeUndefined()
  })
})

describe('editSpot et removeSpot', () => {
  it('renomme (un nom vide garde l’ancien), borne la note, supprime', () => {
    const { spots, spot } = saveSpot([], KLEBER, undefined, 1, newId)
    const e = editSpot(spots, spot.id, '   ', '  note  ')
    expect(e[0]).toMatchObject({ name: 'Place Kléber', note: 'note' })
    expect(editSpot(e, spot.id, '  Toit   du parking ', '')[0].name).toBe('Toit du parking')
    expect(removeSpot(e, spot.id)).toEqual([])
  })

  it('le lieu de calcul d’un spot porte son nom', () => {
    const { spot } = saveSpot([], KLEBER, undefined, 1, newId)
    expect(spotPlace({ ...spot, name: 'Kléber' })).toEqual({ ...KLEBER, label: 'Kléber' })
  })
})

describe('relecture du stockage', () => {
  it('garde les spots valides, ignore les abîmés et les doublons', () => {
    const good = saveSpot([], KLEBER, VIEW, 5, newId).spot
    const raw = [
      good,
      { ...good }, // même identifiant
      { ...good, id: 'x', lat: 40 }, // hors de France
      { id: 'y', name: 'Sans coordonnées' },
      null,
      { ...good, id: 'z', view: { ...VIEW, focalMm: 'grand' }, note: 3 }
    ]
    const s = sanitizeSpots(raw)
    expect(s.map((x) => x.id)).toEqual([good.id, 'z'])
    expect(s[0]).toEqual(good)
    expect(s[1].view).toBeUndefined()
    expect(s[1].note).toBe('')
    expect(sanitizeSpots('n’importe quoi')).toEqual([])
  })

  it('borne le point de vue', () => {
    expect(sanitizeView({ ...VIEW, azimuth: 370, altitude: 120, focalMm: 1, durationMin: 1e6 })).toMatchObject({
      azimuth: 10,
      altitude: 90
    })
    expect(sanitizeView({ ...VIEW, orientation: 'carré' })).toBeUndefined()
  })
})

describe('zones préparées', () => {
  it('retrouve la préparation la plus récente à moins de 30 m', () => {
    let z = recordPrepared([], { id: 'a', lat: 48.58, lon: 7.74, decor: decor(150), at: 1 })
    z = recordPrepared(z, { id: 'b', lat: 48.6, lon: 7.7, decor: decor(500), at: 2 })
    expect(preparedAt(z, 48.5802, 7.74)?.at).toBe(1)
    expect(preparedAt(z, 48.59, 7.74)).toBeUndefined()
    expect(zonesAt(z, 48.5802, 7.74).map((x) => x.id)).toEqual(['a'])
    // Nouvelle préparation au même point : elle remplace l'ancienne.
    z = recordPrepared(z, { id: 'c', lat: 48.58, lon: 7.74, decor: { ...decor(500), reliefOn: true, reliefDistanceM: 200_000 }, at: 3 })
    expect(z).toHaveLength(2)
    expect(preparedAt(z, 48.58, 7.74)).toMatchObject({ decor: { radius: 500, reliefOn: true }, at: 3 })
    expect(sanitizePrepared([...z, { lat: 48.58, lon: 7.74, decor: { ...decor(150), radius: 42 }, at: 1 }, 'x'])).toEqual(z)
    // Préparation d'avant les marques : une marque tirée de sa date.
    // Ancien téléchargement (rayon seul, sans marque) : décor par défaut avec ce rayon.
    expect(sanitizePrepared([{ lat: 48.58, lon: 7.74, radius: 150, at: 7 }])[0]).toMatchObject({ id: 'p7', decor: { radius: 150 } })
  })
})

describe('addSpot et updateSpot (vue 3D liée à un spot)', () => {
  it('crée un nouveau spot même à côté d’un autre, avec un nom unique', () => {
    const first = saveSpot([], KLEBER, undefined, 1, newId)
    const b = addSpot(first.spots, KLEBER, VIEW, 2, newId)
    const c = addSpot(b.spots, KLEBER, VIEW, 3, newId)
    expect(c.spots.map((s) => s.name)).toEqual(['Place Kléber 3', 'Place Kléber 2', 'Place Kléber'])
  })

  it('met à jour le spot lié, même loin de sa position', () => {
    const { spots, spot } = saveSpot([], KLEBER, undefined, 1, newId)
    const far = { label: 'Plus loin', lat: KLEBER.lat + 0.01, lon: KLEBER.lon, kind: 'point' as const }
    const r = updateSpot(editSpot(spots, spot.id, 'Kléber', 'note'), spot.id, far, VIEW, 5)
    expect(r.spot).toMatchObject({ id: spot.id, name: 'Kléber', note: 'note', lat: far.lat, view: VIEW, savedAt: 5 })
    expect(updateSpot(spots, 'inconnu', far, VIEW, 5).spot).toBeUndefined()
  })
})
