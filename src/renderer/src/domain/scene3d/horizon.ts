/**
 * Relief lointain : profil d'horizon et lignes de crête vus depuis l'observateur.
 *
 * On lance un rayon par direction (0,1° par défaut) et on lit l'altitude du terrain à distance
 * croissante. L'angle sous lequel on voit chaque point tient compte de la rotondité de la Terre
 * et de la réfraction terrestre. La crête principale est l'angle maximal ; les crêtes
 * intermédiaires sont les sommets visibles suivis d'un creux (une vallée derrière).
 * Chaque point de terrain vu reçoit aussi un estompage et une part de brume selon sa distance :
 * c'est l'image du relief sous la crête. La lumière vient de la gauche de l'observateur, un peu en
 * arrière, et suit la direction regardée : les versants tournés vers lui sont modelés quelle que
 * soit la direction (une lumière fixe laisserait dans l'ombre tous les versants face au sud vus du sud).
 */
import { hillshade } from './shading'

export interface ReliefGrid {
  minX: number
  maxY: number
  res: number
  cols: number
  rows: number
  /** Altitudes (m), NaN = pas de donnée. */
  values: Float32Array
  /**
   * Modèle de surface (MNS : bâtiments et arbres compris) plutôt que sol nu (MNT).
   * Sert à la silhouette de la ville ; les crêtes et l'altitude de l'œil se lisent sur le sol nu.
   */
  surface?: boolean
}

export interface HorizonParams {
  /** Grilles de la plus fine à la plus grossière ; la première qui couvre le point est utilisée. */
  grids: ReliefGrid[]
  /** Position de l'observateur en Lambert 93. */
  x: number
  y: number
  /** Altitude de l'œil (m). */
  eyeAltitude: number
  /** Angle (rad) du nord vrai dans le quadrillage Lambert : correction de la convergence des méridiens. */
  gridNorth: number
  minDistance: number
  maxDistance: number
  /** Nombre de directions sur 360°. */
  azimuths?: number
}

export interface HorizonProfile {
  azimuths: number
  /** Hauteur angulaire de la crête principale (degrés), par direction. NaN = pas de relief. */
  skyline: Float32Array
  /** Distance de la crête principale (m). */
  skylineDistance: Float32Array
  /** Crêtes intermédiaires : [direction, hauteur angulaire (°), distance (m)] à la suite. */
  ridges: Float32Array
  /**
   * Ce que l'on voit sous la crête, direction par direction : bandes [hauteur basse (°),
   * hauteur haute (°), distance (m)] de bas en haut. Sert à dessiner la masse du relief.
   */
  layers: Float32Array
  /** Début des bandes de chaque direction dans `layers` (en bandes) ; n + 1 valeurs. */
  layerStart: Uint32Array
  /**
   * Image du terrain vu, une colonne par direction, une ligne par pas de hauteur angulaire,
   * de `minAlt` (ligne 0) à `maxAlt` : deux octets par pixel, estompage / 2 (1 = plat → 128) puis brume (0 à 255).
   * Sous `minAlt`, la ligne 0 se prolonge.
   */
  shading: { rows: number; minAlt: number; maxAlt: number; data: Uint8Array }
}

/** Part de brume d'un plan à la distance d (m), de 0 (proche) à 0,94 (presque fondu dans le ciel). */
export function hazeAt(d: number): number {
  // ≈ 8 % à 1 km, 30 % à 5 km, 60 % à 15 km, presque fondu au-delà de 50 km.
  return 0.94 * (1 - Math.exp(-Math.max(0, d) / 14_000))
}

/** Image d'estompage : 40 lignes par degré, au plus 1 536 lignes ; pas plus bas que −60°. */
const SHADING_ROWS_PER_DEG = 40
const SHADING_MAX_ROWS = 1536
const SHADING_FLOOR_DEG = -60
/**
 * Pente mesurée sur ± max(20 m, 0,6 % de la distance) : assez large pour lisser le grain des grilles
 * et les changements de pas d'un anneau à l'autre, assez court pour garder ravins et éperons.
 */
const SLOPE_SPAN_MIN_M = 20
const SLOPE_SPAN_PER_M = 0.006
/** Deux points vus à la suite sont fondus l'un dans l'autre si leur brume diffère de moins de ça. */
const SHADING_BLEND_HAZE = 0.04

/** Bas des bandes : presque à la verticale, pour les vues plongeantes depuis un sommet ou une falaise. */
const LAYER_FLOOR_DEG = -89
/** Deux points du terrain vu sont dans la même bande si leurs distances diffèrent de moins de 30 %. */
const LAYER_BIN = Math.log(1.3)

const EARTH_RADIUS_M = 6_371_000
/** Coefficient de réfraction terrestre usuel : la lumière suit une courbe qui « relève » l'horizon. */
const REFRACTION_K = 0.13
/** Une crête intermédiaire n'est retenue que si le terrain replonge d'au moins cet angle derrière elle. */
const RIDGE_DIP_DEG = 0.25
const MAX_RIDGES_PER_RAY = 8
const DEG = Math.PI / 180

/** Abaissement apparent d'un point à distance d (rotondité moins réfraction), en mètres. */
export function curvatureDrop(d: number): number {
  return ((d * d) / (2 * EARTH_RADIUS_M)) * (1 - REFRACTION_K)
}

function sampleGrid(g: ReliefGrid, x: number, y: number): number {
  const fx = (x - g.minX) / g.res - 0.5
  const fy = (g.maxY - y) / g.res - 0.5
  if (fx < 0 || fy < 0 || fx > g.cols - 1 || fy > g.rows - 1) return Number.NaN
  const c0 = Math.floor(fx)
  const r0 = Math.floor(fy)
  const c1 = Math.min(g.cols - 1, c0 + 1)
  const r1 = Math.min(g.rows - 1, r0 + 1)
  const tx = fx - c0
  const ty = fy - r0
  const v = g.values
  const a = v[r0 * g.cols + c0]
  const b = v[r0 * g.cols + c1]
  const c = v[r1 * g.cols + c0]
  const d = v[r1 * g.cols + c1]
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty
}

/**
 * Altitude en un point : la grille la plus fine qui a une valeur.
 * withSurface = false : sol nu seulement (les grilles MNS sont ignorées).
 */
export function reliefAt(
  grids: readonly ReliefGrid[],
  x: number,
  y: number,
  withSurface = true
): { h: number; res: number; surface: boolean } {
  for (const g of grids) {
    if (g.surface && !withSurface) continue
    const h = sampleGrid(g, x, y)
    if (!Number.isNaN(h)) return { h, res: g.res, surface: g.surface === true }
  }
  return { h: Number.NaN, res: grids.at(-1)?.res ?? 50, surface: false }
}

export function computeHorizon(p: HorizonParams): HorizonProfile {
  const n = p.azimuths ?? 3600
  const skyline = new Float32Array(n).fill(Number.NaN)
  const skylineDistance = new Float32Array(n).fill(Number.NaN)
  const ridges: number[] = []
  const layers: number[] = []
  const layerStart = new Uint32Array(n + 1)
  // Terrain vu, direction par direction : [hauteur haute (°), brume, estompage] à la suite ; le bas
  // de chaque morceau est le haut du précédent (le premier descend jusqu'au bas de l'image).
  const seen: number[][] = []
  let lowest = Infinity
  const angleAt = (h: number, d: number) => Math.atan2(h - curvatureDrop(d) - p.eyeAltitude, d) / DEG

  for (let i = 0; i < n; i++) {
    layerStart[i] = layers.length / 3
    const az = (i / n) * 2 * Math.PI + p.gridNorth
    const dx = Math.sin(az)
    const dy = Math.cos(az)
    // best : crête de la surface vue (bâtiments compris) ; les crêtes se cherchent sur le sol nu.
    let best = -Infinity
    let bestD = Number.NaN
    let bestBefore = -Infinity
    let prev = -Infinity
    let prevD = 0
    let rising = false
    // Crête candidate : sommet visible, en attente de savoir si le terrain replonge derrière.
    let cand: { ang: number; d: number } | null = null
    let dipMin = Infinity
    const rayRidges: { ang: number; d: number }[] = []
    // Bande en cours de ce que l'on voit : de `lo` à `hi`, à la distance `ld`.
    let lo = LAYER_FLOOR_DEG
    let hi = Number.NaN
    let ld = 0
    let bin = Number.NaN

    // Lumière : de côté, à gauche et un peu en arrière de l'observateur (azimut regardé − 105°) :
    // assez rasante sur les versants qui lui font face pour en dessiner ravins et éperons.
    const lightAz = ((i / n) * 360 - 105 + 360) % 360
    const raySeen: number[] = []
    seen.push(raySeen)
    let d = p.minDistance
    while (d <= p.maxDistance) {
      const x = p.x + dx * d
      const y = p.y + dy * d
      const top = reliefAt(p.grids, x, y)
      // Dans la ville (MNS), pas fin : une flèche de clocher ne fait que quelques mètres.
      // Ailleurs, pas qui grandit avec la distance : ~1 700 échantillons par direction jusqu'à 200 km.
      const step = top.surface ? top.res : Math.max(top.res * 0.8, d * 0.004)
      if (!Number.isNaN(top.h)) {
        const surfAng = angleAt(top.h, d)
        bestBefore = best
        if (surfAng > best) {
          // Un nouveau morceau de terrain apparaît au-dessus de ce que l'on voyait déjà.
          const b = Math.floor(Math.log(Math.max(1, d)) / LAYER_BIN)
          if (b === bin) {
            hi = surfAng
          } else {
            if (!Number.isNaN(hi)) layers.push(lo, hi, ld)
            lo = Number.isFinite(best) ? best : LAYER_FLOOR_DEG
            hi = surfAng
            ld = d
            bin = b
          }
          if (!Number.isFinite(best)) lowest = Math.min(lowest, surfAng)
          // Estompage lu sur le sol nu, même dans la ville (MNS) : pentes des collines, pas grain des toits.
          raySeen.push(surfAng, hazeAt(d), slopeShade(p.grids, x, y, Math.max(SLOPE_SPAN_MIN_M, d * SLOPE_SPAN_PER_M), lightAz))
          best = surfAng
          bestD = d
        }
        const bare = top.surface ? reliefAt(p.grids, x, y, false).h : top.h
        if (Number.isNaN(bare)) {
          d += step
          continue
        }
        const ang = angleAt(bare, d)
        if (cand) dipMin = Math.min(dipMin, ang)
        // Sommet du sol nu, visible s'il dépasse tout ce qui est devant (bâtiments compris).
        if (ang < prev && rising && prev >= bestBefore - 1e-9) {
          // On vient de passer un sommet visible : il devient candidat.
          if (cand && cand.ang - dipMin >= RIDGE_DIP_DEG) rayRidges.push(cand)
          cand = { ang: prev, d: prevD }
          dipMin = ang
        }
        if (cand && ang > cand.ang) {
          // Le terrain remonte plus haut que le candidat : on décide pour ce dernier.
          if (cand.ang - dipMin >= RIDGE_DIP_DEG) rayRidges.push(cand)
          cand = null
          dipMin = Infinity
        }
        rising = ang >= prev
        prev = ang
        prevD = d
      }
      d += step
    }
    if (!Number.isNaN(hi)) layers.push(lo, hi, ld)
    if (best > -Infinity) {
      skyline[i] = best
      skylineDistance[i] = bestD
    }
    // Les crêtes intermédiaires ne doublent pas la crête principale.
    const kept = rayRidges.filter((r) => Math.abs(r.d - bestD) > Math.max(50, bestD * 0.02))
    for (const r of kept.slice(-MAX_RIDGES_PER_RAY)) ridges.push(i, r.ang, r.d)
  }
  layerStart[n] = layers.length / 3
  return {
    shading: shadingImage(seen, lowest, skyline),
    azimuths: n,
    skyline,
    skylineDistance,
    ridges: Float32Array.from(ridges),
    layers: Float32Array.from(layers),
    layerStart
  }
}

/** Estompage du sol nu au point (x, y), pente mesurée sur ± `res` mètres (axes Lambert ≈ est, nord). */
function slopeShade(grids: readonly ReliefGrid[], x: number, y: number, res: number, lightAz: number): number {
  const e = reliefAt(grids, x + res, y, false).h
  const w = reliefAt(grids, x - res, y, false).h
  const nn = reliefAt(grids, x, y + res, false).h
  const s = reliefAt(grids, x, y - res, false).h
  if ([e, w, nn, s].some(Number.isNaN)) return 1
  return hillshade((e - w) / (2 * res), (nn - s) / (2 * res), lightAz)
}

/** Remplit l'image d'estompage à partir du terrain vu, direction par direction. */
function shadingImage(seen: number[][], lowest: number, skyline: Float32Array): HorizonProfile['shading'] {
  let top = -Infinity
  for (const a of skyline) if (a > top) top = a
  const minAlt = Number.isFinite(lowest) ? Math.max(SHADING_FLOOR_DEG, lowest) : 0
  const maxAlt = Math.max(minAlt + 1, Number.isFinite(top) ? top : minAlt + 1)
  const rows = Math.min(SHADING_MAX_ROWS, Math.ceil((maxAlt - minAlt) * SHADING_ROWS_PER_DEG))
  const n = seen.length
  const data = new Uint8Array(n * rows * 2)
  const rowAt = (a: number) => ((a - minAlt) / (maxAlt - minAlt)) * rows
  for (let i = 0; i < n; i++) {
    const ray = seen[i]
    let from = 0
    let lo = minAlt
    for (let k = 0; k < ray.length; k += 3) {
      const hi = ray[k]
      const to = Math.max(0, Math.min(rows, Math.round(rowAt(hi))))
      const haze = ray[k + 1]
      const shade = ray[k + 2]
      // Terrain continu depuis le point vu précédent (même plan) : dégradé de l'un à l'autre,
      // plutôt qu'un aplat par point. Après une crête (plan plus lointain) : pas de fondu.
      const blend = k > 0 && Math.abs(haze - ray[k - 2]) < SHADING_BLEND_HAZE
      const span = Math.max(1e-6, rowAt(hi) - rowAt(lo))
      // Au moins une ligne par morceau vu, sinon un versant très fin disparaîtrait.
      for (let r = from; r < Math.max(to, from + 1) && r < rows; r++) {
        const t = blend ? Math.min(1, Math.max(0, (r + 0.5 - rowAt(lo)) / span)) : 1
        const sh = blend ? ray[k - 1] + (shade - ray[k - 1]) * t : shade
        const hz = blend ? ray[k - 2] + (haze - ray[k - 2]) * t : haze
        const o = (r * n + i) * 2
        data[o] = Math.round(Math.min(255, (sh / 2) * 255))
        data[o + 1] = Math.round(hz * 255)
      }
      from = Math.max(from, to)
      lo = hi
    }
    // Au-dessus de la crête, la colonne reprend la teinte de son dernier point vu : le lissage entre
    // colonnes voisines ne doit pas mêler du noir (pixels vides) aux versants d'une crête qui monte.
    const last = (Math.max(0, Math.min(rows, from) - 1) * n + i) * 2
    for (let r = from; r < rows; r++) {
      const o = (r * n + i) * 2
      data[o] = data[last]
      data[o + 1] = data[last + 1]
    }
  }
  return { rows, minAlt, maxAlt, data }
}

/**
 * Relie les crêtes de directions voisines quand elles sont à une distance proche :
 * segments [direction1, angle1, direction2, angle2, distance] prêts à dessiner.
 */
export function ridgeSegments(profile: HorizonProfile): Float32Array {
  const byAz = new Map<number, { ang: number; d: number }[]>()
  const r = profile.ridges
  for (let k = 0; k < r.length; k += 3) {
    const list = byAz.get(r[k]) ?? []
    list.push({ ang: r[k + 1], d: r[k + 2] })
    byAz.set(r[k], list)
  }
  const out: number[] = []
  const n = profile.azimuths
  for (const [az, list] of byAz) {
    const next = byAz.get((az + 1) % n)
    if (!next) continue
    for (const a of list) {
      let best: { ang: number; d: number } | null = null
      for (const b of next) {
        const close = Math.abs(a.d - b.d) < Math.max(80, a.d * 0.08) && Math.abs(a.ang - b.ang) < 0.6
        if (close && (!best || Math.abs(a.d - b.d) < Math.abs(a.d - best.d))) best = b
      }
      if (best) out.push(az, a.ang, az + 1, best.ang, (a.d + best.d) / 2)
    }
  }
  return Float32Array.from(out)
}
