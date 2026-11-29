import { describe, expect, it } from 'vitest'
import { angleDiff, pickMode, twoFinger } from './gestures'

describe('gestes à deux doigts', () => {
  const start = twoFinger({ x: 100, y: 300 }, { x: 300, y: 300 })

  it('mesure écart, angle et centre', () => {
    expect(start.distance).toBe(200)
    expect(start.angleDeg).toBe(0)
    expect(start.center).toEqual({ x: 200, y: 300 })
  })

  it('ramène les écarts d’angle dans ]−180°, 180°]', () => {
    expect(angleDiff(10, 350)).toBe(20)
    expect(angleDiff(350, 10)).toBe(-20)
    expect(angleDiff(180, 0)).toBe(180)
  })

  it('ne reconnaît rien sous les seuils', () => {
    expect(pickMode(start, twoFinger({ x: 95, y: 302 }, { x: 305, y: 298 }))).toBeNull()
  })

  it('reconnaît un pincement', () => {
    expect(pickMode(start, twoFinger({ x: 60, y: 300 }, { x: 340, y: 300 }))).toBe('pinch')
  })

  it('reconnaît une rotation, même avec un léger écart', () => {
    const r = (deg: number, d: number) => {
      const a = (deg * Math.PI) / 180
      return twoFinger({ x: 200 - d * Math.cos(a), y: 300 - d * Math.sin(a) }, { x: 200 + d * Math.cos(a), y: 300 + d * Math.sin(a) })
    }
    expect(pickMode(start, r(25, 105))).toBe('rotate')
  })

  it('reconnaît un glissement à deux doigts, qui ne change ni l’écart ni l’angle', () => {
    expect(pickMode(start, twoFinger({ x: 100, y: 250 }, { x: 300, y: 250 }))).toBe('pan')
  })
})

describe('inertie', () => {
  it('mesure la vitesse sur les 80 dernières ms', async () => {
    const { releaseVelocity } = await import('./gestures')
    const s = [
      { t: 0, x: 0, y: 0 },
      { t: 100, x: 10, y: 0 },
      { t: 150, x: 40, y: -10 },
      { t: 180, x: 70, y: -20 }
    ]
    expect(releaseVelocity(s, 180)).toEqual({ x: 0.75, y: -0.25 })
  })

  it('ne relance rien sans mouvement récent', async () => {
    const { releaseVelocity } = await import('./gestures')
    expect(releaseVelocity([{ t: 0, x: 0, y: 0 }, { t: 10, x: 5, y: 0 }], 500)).toBeNull()
  })
})
