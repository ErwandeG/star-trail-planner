import { describe, expect, it } from 'vitest'
import { deviceVectors, franceDeclination, viewFromVectors } from './deviceAim'

const view = (a: number, b: number, g: number) => {
  const v = deviceVectors(a, b, g)
  return viewFromVectors(v.view, v.up)
}

describe('visée avec le téléphone', () => {
  it('téléphone debout face au nord : horizon nord, sans tonneau', () => {
    const v = view(0, 90, 0)
    expect(v.azimuth).toBeCloseTo(0, 6)
    expect(v.altitude).toBeCloseTo(0, 6)
    expect(v.roll).toBeCloseTo(0, 6)
  })

  it('téléphone incliné vers l’arrière : on vise plus haut (le pôle à 48,6°)', () => {
    const v = view(0, 90 + 48.6, 0)
    expect(v.azimuth).toBeCloseTo(0, 6)
    expect(v.altitude).toBeCloseTo(48.6, 6)
  })

  it('tourner le téléphone vers l’est (alpha diminue) fait tourner l’azimut vers l’est', () => {
    expect(view(-90, 90, 0).azimuth).toBeCloseTo(90, 6)
    expect(view(90, 90, 0).azimuth).toBeCloseTo(270, 6)
  })

  it('téléphone penché vers la droite : image tournée dans le sens antihoraire (tonneau négatif)', () => {
    // Haut de l'écran penché vers l'est en visant le nord.
    const r = viewFromVectors([0, 1, 0], [Math.sin(0.2), 0, Math.cos(0.2)])
    expect(r.roll).toBeCloseTo((-0.2 * 180) / Math.PI, 6)
  })

  it('déclinaison : faible à l’ouest, environ 3° à Strasbourg', () => {
    expect(franceDeclination(-4.5)).toBeLessThan(0)
    expect(franceDeclination(7.75)).toBeCloseTo(3, 0)
  })
})
