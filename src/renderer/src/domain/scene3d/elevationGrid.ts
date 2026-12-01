import { bbox, contains, type Building } from '../geo/buildings'

/** Grille d'altitudes, ligne 0 = bord nord, colonne 0 = bord ouest (convention WMS). */
export interface ElevationGrid {
  minX: number
  maxY: number
  res: number
  cols: number
  rows: number
  /** Altitudes en mètres, NaN = pas de donnée. */
  values: Float32Array
}

/** Remplace les valeurs hors de toute altitude plausible (« pas de donnée » du service) par NaN. */
export function cleanNoData(values: Float32Array): Float32Array {
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    if (!Number.isFinite(v) || v < -1000 || v > 9000) values[i] = Number.NaN
  }
  return values
}

/** Altitudes plausibles pour le relief de secours (SRTM), du littoral au Mont Blanc (m). */
const FALLBACK_MIN_M = -50
const FALLBACK_MAX_M = 4810
/** Rayon (pixels) autour d'une valeur aberrante où le relief de secours est aussi écarté. */
const FALLBACK_GUARD_PX = 2

/**
 * Comble les trous de `main` (NaN) avec le relief de secours, sans ses valeurs douteuses.
 * Le service rééchantillonne SRTM sans tenir compte de ses propres trous (surtout en mer) : on y
 * trouve des altitudes absurdes (−110 000 m, 12 000 m) et, juste autour, des valeurs faussées mais
 * vraisemblables qui dessineraient de fausses montagnes au large. On écarte donc les valeurs hors de
 * [−50 m, 4 810 m] et leurs voisines à 2 pixels près ; ces trous restent vides (mer, pas de relief).
 */
export function fillFromFallback(main: Float32Array, fallback: Float32Array, cols: number, rows: number): void {
  const k = FALLBACK_GUARD_PX
  const rejected = new Uint8Array(cols * rows)
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const v = fallback[r * cols + c]
      if (Number.isFinite(v) && v >= FALLBACK_MIN_M && v <= FALLBACK_MAX_M) continue
      for (let rr = Math.max(0, r - k); rr <= Math.min(rows - 1, r + k); rr++)
        for (let cc = Math.max(0, c - k); cc <= Math.min(cols - 1, c + k); cc++) rejected[rr * cols + cc] = 1
    }
  for (let i = 0; i < main.length; i++) if (Number.isNaN(main[i]) && !rejected[i]) main[i] = fallback[i]
}

/** Altitude en (x, y) Lambert 93 : bilinéaire sur les centres de pixels, moyenne des voisins valides près d'un trou. */
export function sampleGrid(g: ElevationGrid, x: number, y: number): number {
  const fx = (x - g.minX) / g.res - 0.5
  const fy = (g.maxY - y) / g.res - 0.5
  const c0 = Math.max(0, Math.min(g.cols - 1, Math.floor(fx)))
  const r0 = Math.max(0, Math.min(g.rows - 1, Math.floor(fy)))
  const c1 = Math.min(g.cols - 1, c0 + 1)
  const r1 = Math.min(g.rows - 1, r0 + 1)
  const tx = Math.max(0, Math.min(1, fx - c0))
  const ty = Math.max(0, Math.min(1, fy - r0))
  const v = (r: number, c: number) => g.values[r * g.cols + c]
  const vals = [v(r0, c0), v(r0, c1), v(r1, c0), v(r1, c1)]
  if (vals.some(Number.isNaN)) {
    const ok = vals.filter((x) => !Number.isNaN(x))
    return ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : Number.NaN
  }
  return (vals[0] * (1 - tx) + vals[1] * tx) * (1 - ty) + (vals[2] * (1 - tx) + vals[3] * tx) * ty
}

/** Grille deux fois plus grossière : moyenne des 4 cellules (sans les trous), pour les bâtiments lointains. */
export function downsample(g: ElevationGrid): ElevationGrid {
  const cols = Math.floor(g.cols / 2)
  const rows = Math.floor(g.rows / 2)
  const values = new Float32Array(cols * rows)
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      let s = 0
      let n = 0
      for (const i of [2 * r * g.cols + 2 * c, 2 * r * g.cols + 2 * c + 1, (2 * r + 1) * g.cols + 2 * c, (2 * r + 1) * g.cols + 2 * c + 1]) {
        const v = g.values[i]
        if (!Number.isNaN(v)) {
          s += v
          n++
        }
      }
      values[r * cols + c] = n ? s / n : Number.NaN
    }
  return { minX: g.minX, maxY: g.maxY, res: g.res * 2, cols, rows, values }
}

/** Pour chaque cellule de la grille, l'indice du bâtiment qui la contient (−1 sinon). */
export function buildingIndex(buildings: readonly Building[], g: ElevationGrid): Int32Array {
  const { cols, rows } = g
  const at = new Int32Array(cols * rows).fill(-1)
  buildings.forEach((b, k) => {
    const bb = bbox(b)
    const c0 = Math.max(0, Math.floor((bb.minX - g.minX) / g.res))
    const c1 = Math.min(cols - 1, Math.ceil((bb.maxX - g.minX) / g.res))
    const r0 = Math.max(0, Math.floor((g.maxY - bb.maxY) / g.res))
    const r1 = Math.min(rows - 1, Math.ceil((g.maxY - bb.minY) / g.res))
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        const x = g.minX + (c + 0.5) * g.res
        const y = g.maxY - (r + 0.5) * g.res
        if (at[r * cols + c] < 0 && contains(b, x, y)) at[r * cols + c] = k
      }
  })
  return at
}
