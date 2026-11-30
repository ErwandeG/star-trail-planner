/**
 * Éclairage du terrain, sans réglage. `hillshade` sert aussi au relief lointain (horizon.ts).
 * Terrain proche, calculé une fois sur la grille LiDAR :
 * - estompage, comme sur les cartes topographiques : lumière venant du nord-ouest, assez rasante ;
 *   les versants tournés vers elle s'éclaircissent, les autres s'assombrissent ;
 * - creux plus sombres, bosses plus claires (fossés, talus, vallons) ;
 * - lueur des lampadaires seulement dans les rues : là où il y a des bâtiments autour.
 */

/** Direction de la lumière (vers elle) : nord-ouest, 35° au-dessus de l'horizon. Repère Est, Nord, Haut. */
const LIGHT_ALT = (35 * Math.PI) / 180
const LIGHT = {
  e: -Math.SQRT1_2 * Math.cos(LIGHT_ALT),
  n: Math.SQRT1_2 * Math.cos(LIGHT_ALT),
  u: Math.sin(LIGHT_ALT)
}
/** Pente mesurée sur ± 2 m : assez pour lisser le grain du LiDAR, assez court pour garder les talus. */
const SLOPE_HALF_SPAN_M = 2
/** Part de l'estompage gardée (1 = estompage cartographique franc). */
const SHADE_STRENGTH = 0.85
/** Creux et bosses : écart au relief moyen dans un carré de 2 × 10 m. */
const HOLLOW_HALF_SPAN_M = 10
const HOLLOW_PER_M = 0.07
/** Rues : densité de bâtiments dans un carré de 2 × 14 m. */
const STREET_HALF_SPAN_M = 14
const STREET_GAIN = 2.5

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))

/**
 * Estompage d'une pente (dz/dEst, dz/dNord, sans unité) : 1 pour un sol plat, plus pour un versant
 * tourné vers la lumière, moins (jusqu'à 0,3) pour un versant à l'ombre. Lumière à 35° de hauteur,
 * venant par défaut du nord-ouest ; `lightAzDeg` (azimut d'où elle vient) pour une autre direction.
 */
export function hillshade(dzdE: number, dzdN: number, lightAzDeg?: number): number {
  let le = LIGHT.e
  let ln = LIGHT.n
  if (lightAzDeg !== undefined) {
    const az = (lightAzDeg * Math.PI) / 180
    le = Math.sin(az) * Math.cos(LIGHT_ALT)
    ln = Math.cos(az) * Math.cos(LIGHT_ALT)
  }
  // Normale (−dz/dE, −dz/dN, 1), produit scalaire avec la lumière, ramené à 1 pour un sol plat.
  const lambert = Math.max(0, -dzdE * le - dzdN * ln + LIGHT.u) / Math.hypot(dzdE, dzdN, 1)
  return clamp(1 + SHADE_STRENGTH * (lambert / LIGHT.u - 1), 0.3, 1.6)
}

/** Table des sommes cumulées : moyenne d'un carré quelconque en temps constant. */
function summedArea(values: ArrayLike<number>, cols: number, rows: number): Float64Array {
  const w = cols + 1
  const s = new Float64Array(w * (rows + 1))
  for (let r = 0; r < rows; r++) {
    let line = 0
    for (let c = 0; c < cols; c++) {
      line += values[r * cols + c]
      s[(r + 1) * w + c + 1] = s[r * w + c + 1] + line
    }
  }
  return s
}

/** Moyenne du carré de demi-côté k cellules autour de (r, c), coupé aux bords de la grille. */
function boxMean(s: Float64Array, cols: number, rows: number, r: number, c: number, k: number): number {
  const w = cols + 1
  const r0 = Math.max(0, r - k)
  const r1 = Math.min(rows, r + k + 1)
  const c0 = Math.max(0, c - k)
  const c1 = Math.min(cols, c + k + 1)
  const sum = s[r1 * w + c1] - s[r0 * w + c1] - s[r1 * w + c0] + s[r0 * w + c0]
  return sum / ((r1 - r0) * (c1 - c0))
}

/**
 * Facteur d'éclairage du sol par cellule (1 = sol plat, sans creux) : estompage sur la surface
 * vue (sol, arbres), creux et bosses sur le sol nu.
 * Grille ligne par ligne, du nord au sud et d'ouest en est, au pas `res` (m).
 */
export function reliefShade(surface: Float32Array, ground: Float32Array, cols: number, rows: number, res: number): Float32Array {
  const out = new Float32Array(cols * rows)
  const k = Math.max(1, Math.round(SLOPE_HALF_SPAN_M / res))
  const hollowK = Math.max(1, Math.round(HOLLOW_HALF_SPAN_M / res))
  const groundSum = summedArea(ground, cols, rows)
  for (let r = 0; r < rows; r++) {
    const rn = Math.max(0, r - k)
    const rs = Math.min(rows - 1, r + k)
    for (let c = 0; c < cols; c++) {
      const cw = Math.max(0, c - k)
      const ce = Math.min(cols - 1, c + k)
      const dzdE = (surface[r * cols + ce] - surface[r * cols + cw]) / ((ce - cw) * res || 1)
      const dzdN = (surface[rn * cols + c] - surface[rs * cols + c]) / ((rs - rn) * res || 1)
      const i = r * cols + c
      const hollow = ground[i] - boxMean(groundSum, cols, rows, r, c, hollowK)
      out[i] = hillshade(dzdE, dzdN) * clamp(1 + HOLLOW_PER_M * hollow, 0.7, 1.2)
    }
  }
  return out
}

/** Part de la lueur des lampadaires par cellule (0 à 1) : forte dans les rues, nulle en rase campagne. */
export function streetLight(isBuilding: (i: number) => boolean, cols: number, rows: number, res: number): Float32Array {
  const mask = new Uint8Array(cols * rows)
  for (let i = 0; i < mask.length; i++) mask[i] = isBuilding(i) ? 1 : 0
  const s = summedArea(mask, cols, rows)
  const k = Math.max(1, Math.round(STREET_HALF_SPAN_M / res))
  const out = new Float32Array(cols * rows)
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) out[r * cols + c] = Math.min(1, STREET_GAIN * boxMean(s, cols, rows, r, c, k))
  return out
}
