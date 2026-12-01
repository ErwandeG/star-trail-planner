import { describe, expect, it } from 'vitest'
import { fillFromFallback } from './elevationGrid'

describe('relief de secours', () => {
  it('comble les trous avec des valeurs plausibles, sans les valeurs absurdes ni leurs voisines', () => {
    const n = 9
    const main = new Float32Array(n * n).fill(Number.NaN)
    main[0] = 100
    // Secours : 300 m partout, sauf une valeur aberrante au centre (ex. 12 000 m en mer).
    const fallback = new Float32Array(n * n).fill(300)
    fallback[4 * n + 4] = 12_000
    fillFromFallback(main, fallback, n, n)
    // Le relief principal est gardé, les trous loin de l'aberration sont comblés.
    expect(main[0]).toBe(100)
    expect(main[1]).toBe(300)
    expect(main[8 * n + 8]).toBe(300)
    // L'aberration et ses voisines (2 pixels) restent vides.
    expect(main[4 * n + 4]).toBeNaN()
    expect(main[2 * n + 6]).toBeNaN()
    expect(main[1 * n + 4]).toBe(300)
  })
})
