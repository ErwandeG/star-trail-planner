import { describe, expect, it } from 'vitest'
import { reliefShade, streetLight } from './shading'

const N = 40
const RES = 1
/** Grille N × N (ligne 0 au nord, colonne 0 à l'ouest) remplie par f(est, nord) en mètres. */
function grid(f: (e: number, n: number) => number): Float32Array {
  const g = new Float32Array(N * N)
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) g[r * N + c] = f(c * RES, (N - 1 - r) * RES)
  return g
}
const mid = (a: Float32Array) => a[(N / 2) * N + N / 2]

describe('éclairage fixe du sol', () => {
  it('laisse un sol plat à 1', () => {
    const flat = grid(() => 0)
    expect(mid(reliefShade(flat, flat, N, N, RES))).toBeCloseTo(1, 5)
  })

  it('éclaircit un versant tourné vers le nord-ouest, assombrit celui tourné vers le sud-est', () => {
    // Pente de 30 % qui monte vers le sud-est : le versant regarde le nord-ouest, d'où vient la lumière.
    const towardLight = grid((e, n) => 0.3 * (e - n) * Math.SQRT1_2)
    const away = grid((e, n) => -0.3 * (e - n) * Math.SQRT1_2)
    expect(mid(reliefShade(towardLight, towardLight, N, N, RES))).toBeGreaterThan(1.1)
    expect(mid(reliefShade(away, away, N, N, RES))).toBeLessThan(0.8)
  })

  it('assombrit un creux et éclaircit une bosse', () => {
    const hole = grid((e, n) => (Math.hypot(e - 20, n - 19) < 3 ? -2 : 0))
    const bump = grid((e, n) => (Math.hypot(e - 20, n - 19) < 3 ? 2 : 0))
    expect(mid(reliefShade(hole, hole, N, N, RES))).toBeLessThan(0.9)
    expect(mid(reliefShade(bump, bump, N, N, RES))).toBeGreaterThan(1.05)
  })

  it('allume les lampadaires dans les rues, pas en rase campagne', () => {
    // Rangée de bâtiments à l'ouest (colonnes 0 à 9).
    const lamp = streetLight((i) => i % N < 10, N, N, RES)
    expect(lamp[(N / 2) * N + 12]).toBeGreaterThan(0.8)
    expect(lamp[(N / 2) * N + 39]).toBe(0)
  })
})
