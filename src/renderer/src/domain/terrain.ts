import { TOLERANCE_PER_M } from './lod'
import { quadLevels, quadTriangulate, type QuadGrid } from './quadMesh'
import { buildBuildingGeometry } from './buildings3d'
import { bbox, contains, distanceToBuilding, type Building } from './geo/buildings'
import { fromLambert93, toLambert93 } from './geo/lambert93'
import { localFrame, toLocal, type LocalFrame } from './geo/local'

/** Rayons proposés pour les volumes 3D autour de l'observateur. */
export const SCENE_RADII_M = [50, 150, 500] as const
export type SceneRadius = (typeof SCENE_RADII_M)[number]
export const SCENE_RADIUS_M: SceneRadius = 50
/** Pas des modèles LiDAR HD. */
export const GRID_RES_M = 0.5

/**
 * Pas de grille selon le rayon : 0,5 m (pas natif du LiDAR HD) jusqu'à 150 m,
 * 1 m à 500 m pour garder un maillage affichable (~1,2 million de pixels au lieu de 5).
 */
/**
 * Niveau de détail : distance (m) au-delà de laquelle la scène est construite plus grossièrement
 * (pas doublé, puis quadruplé au-delà du double). 200 m pour un rayon de 500 m ; rien en deçà de 80 m.
 */
export function lodFarFrom(radius: number): number {
  return Math.max(80, radius * 0.4)
}

export function gridResFor(radius: number): number {
  return radius > 200 ? 1 : GRID_RES_M
}
export const EYE_HEIGHT_M = 1.7
/** Hauteur d'œil réglable, du ras du sol à un point haut (toit, colline). */
export const EYE_HEIGHT_MIN_M = 0.2
export const EYE_HEIGHT_MAX_M = 100
/** Au-delà de cette hauteur au-dessus du sol, hors emprise de bâtiment : végétation. */
const VEGETATION_MIN_M = 1

export interface TerrainOptions {
  /** Arbres affichés (par défaut) ou ramenés au niveau du sol. */
  trees?: boolean
  /**
   * Bâtiments HD (maquette 3D LoD2) : là où ils existent, ils remplacent les bâtiments
   * reconstruits (murs BD TOPO et toits LiDAR).
   */
  hd?: HdBuildings
}

/** Bâtiments HD en Lambert 93, relatifs à un point d'ancrage (voir services/hdService). */
export interface HdBuildings {
  anchorX: number
  anchorY: number
  /** Triangles [x − anchorX, y − anchorY, altitude] à la suite. */
  triangles: Float32Array
  covers(x: number, y: number): boolean
}

/** Côté maximal de la zone chargée : le cercle plus 60 m de marge pour les bâtiments qu'il touche. */
export function maxExtent(radius: number): number {
  return 2 * radius + 120
}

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

export function cleanNoData(values: Float32Array): Float32Array {
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    if (!Number.isFinite(v) || v < -1000 || v > 9000) values[i] = Number.NaN
  }
  return values
}

/** Zone à charger : carré de 2 × rayon, élargi aux bâtiments touchés par le cercle, aligné sur la grille. */
export function sceneExtent(
  cx: number,
  cy: number,
  buildings: readonly Building[],
  radius: number = SCENE_RADIUS_M
): { minX: number; minY: number; maxX: number; maxY: number; touched: Building[] } {
  const touched = buildings.filter((b) => distanceToBuilding(b, cx, cy) <= radius)
  let minX = cx - radius
  let minY = cy - radius
  let maxX = cx + radius
  let maxY = cy + radius
  for (const b of touched) {
    const bb = bbox(b)
    minX = Math.min(minX, bb.minX)
    minY = Math.min(minY, bb.minY)
    maxX = Math.max(maxX, bb.maxX)
    maxY = Math.max(maxY, bb.maxY)
  }
  const half = maxExtent(radius) / 2
  minX = Math.max(minX, cx - half)
  minY = Math.max(minY, cy - half)
  maxX = Math.min(maxX, cx + half)
  maxY = Math.min(maxY, cy + half)
  const res = gridResFor(radius)
  const snap = (v: number, f: (n: number) => number) => f(v / res) * res
  return {
    minX: snap(minX, Math.floor),
    minY: snap(minY, Math.floor),
    maxX: snap(maxX, Math.ceil),
    maxY: snap(maxY, Math.ceil),
    touched
  }
}

function sample(g: ElevationGrid, x: number, y: number): number {
  // Bilinéaire sur les centres de pixels.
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

export function groundAltitude(mnt: ElevationGrid, x: number, y: number): number {
  return sample(mnt, x, y)
}

/** Nature d'un point de la surface, pour la couleur. */
export const SurfaceKind = {
  Ground: 0,
  Building: 1,
  Vegetation: 2,
  /** Volume BD TOPO de repli (pas de LiDAR à cet endroit). */
  Fallback: 3
} as const

export interface TerrainMesh {
  /** x = Est, y = haut (par rapport à l'œil), z = Sud, en mètres. */
  positions: Float32Array
  kinds: Uint8Array
  indices: Uint32Array
  /** Hauteur de chaque sommet au-dessus du sol (m) : lueur de l'éclairage public, ombres de contact. */
  elevation: Float32Array
  /** Assombrissement par sommet (1 = aucun) : sol au pied des bâtiments. */
  contact: Float32Array
  /** Arêtes des bâtiments à souligner : paires de points (x, y, z). */
  outline: Float32Array
  /** Part de la zone sans LiDAR, couverte par BD TOPO (0 à 1). */
  fallbackShare: number
  eyeAltitude: number
}

/**
 * Construit la surface : MNS dans le cercle et dans les bâtiments qu'il touche, MNT ailleurs.
 * Les sommets passent de Lambert 93 au repère local par la projection inverse,
 * ce qui corrige la convergence des méridiens (le nord vrai, pas le nord du quadrillage).
 */
/**
 * Lambert 93 → repère local (Est, Nord) par une transformation affine calée autour de l'observateur :
 * la projection inverse exacte coûte cher et, à l'échelle de la scène (moins d'1 km), l'écart reste de
 * quelques centimètres au plus loin, sans aucune discontinuité entre sommets voisins.
 */
export function affineLambertToLocal(frame: LocalFrame, x0: number, y0: number): (x: number, y: number) => { e: number; n: number } {
  const exact = (x: number, y: number) => {
    const g = fromLambert93(x, y)
    return toLocal(frame, g.lat, g.lon)
  }
  const H = 100
  const o = exact(x0, y0)
  const px = exact(x0 + H, y0)
  const mx = exact(x0 - H, y0)
  const py = exact(x0, y0 + H)
  const my = exact(x0, y0 - H)
  const eX = (px.e - mx.e) / (2 * H)
  const eY = (py.e - my.e) / (2 * H)
  const nX = (px.n - mx.n) / (2 * H)
  const nY = (py.n - my.n) / (2 * H)
  return (x, y) => {
    const dx = x - x0
    const dy = y - y0
    return { e: o.e + eX * dx + eY * dy, n: o.n + nX * dx + nY * dy }
  }
}

/**
 * Retire les sommets qu'aucun triangle n'utilise (sol fusionné en grands blocs ou caché sous les
 * bâtiments) et renumérote les triangles : autant de mémoire en moins, ici et sur la carte graphique.
 */
export function compactVertices(
  indices: Uint32Array,
  positions: Float32Array,
  kinds: Uint8Array,
  elevation: Float32Array,
  contact: Float32Array
): { positions: Float32Array; kinds: Uint8Array; indices: Uint32Array; elevation: Float32Array; contact: Float32Array } {
  const remap = new Int32Array(kinds.length).fill(-1)
  let n = 0
  for (let t = 0; t < indices.length; t++) if (remap[indices[t]] < 0) remap[indices[t]] = n++
  const out = {
    positions: new Float32Array(n * 3),
    kinds: new Uint8Array(n),
    indices: new Uint32Array(indices.length),
    elevation: new Float32Array(n),
    contact: new Float32Array(n)
  }
  for (let i = 0; i < kinds.length; i++) {
    const j = remap[i]
    if (j < 0) continue
    out.positions[j * 3] = positions[i * 3]
    out.positions[j * 3 + 1] = positions[i * 3 + 1]
    out.positions[j * 3 + 2] = positions[i * 3 + 2]
    out.kinds[j] = kinds[i]
    out.elevation[j] = elevation[i]
    out.contact[j] = contact[i]
  }
  for (let t = 0; t < indices.length; t++) out.indices[t] = remap[indices[t]]
  return out
}

/** Pour chaque cellule de la grille, l'indice du bâtiment qui la contient (−1 sinon). */
function buildingIndex(buildings: readonly Building[], g: ElevationGrid): Int32Array {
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

export function buildTerrain(
  observer: { x: number; y: number; lat: number; lon: number },
  mns: ElevationGrid,
  mnt: ElevationGrid,
  buildings: readonly Building[],
  radius: number = SCENE_RADIUS_M,
  options: TerrainOptions = {}
): TerrainMesh {
  const showTrees = options.trees !== false
  const cols = mns.cols
  const rows = mns.rows
  const ground0 = sample(mnt, observer.x, observer.y)
  const eyeAltitude = (Number.isNaN(ground0) ? sample(mns, observer.x, observer.y) : ground0) + EYE_HEIGHT_M
  const touched = buildings.filter((b) => distanceToBuilding(b, observer.x, observer.y) <= radius)
  // Bâtiments couverts par la maquette HD : leur emprise reste au sol (MNT), sans murs ni toit LiDAR.
  const hd = options.hd
  const replaced = touched.map((b) => {
    if (!hd) return false
    const bb = bbox(b)
    return hd.covers((bb.minX + bb.maxX) / 2, (bb.minY + bb.maxY) / 2)
  })

  const positions = new Float32Array(cols * rows * 3)
  const kinds = new Uint8Array(cols * rows)
  const groundRel = new Float32Array(cols * rows)
  const frame = localFrame(observer.lat, observer.lon)
  const lambertToLocal = affineLambertToLocal(frame, observer.x, observer.y)
  let fallbackCells = 0
  let maskedCells = 0

  // Index des bâtiments par cellule, calculé une fois sur l'emprise de chacun :
  // indispensable à 150 m (jusqu'à ~700 000 cellules).
  const buildingAt = buildingIndex(touched, mns)

  // Abords des bâtiments (1 m) : débords de toit et décalages entre LiDAR et emprise.
  // Le sol y reste au niveau du MNT, sinon ces pixels deviendraient de faux arbres collés aux façades.
  const NEAR_CELLS = Math.max(1, Math.round(1 / mns.res))
  const nearBuilding = new Uint8Array(cols * rows)
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      if (buildingAt[r * cols + c] < 0) continue
      for (let dr = -NEAR_CELLS; dr <= NEAR_CELLS; dr++)
        for (let dc = -NEAR_CELLS; dc <= NEAR_CELLS; dc++) {
          const rr = r + dr
          const cc = c + dc
          if (rr >= 0 && cc >= 0 && rr < rows && cc < cols) nearBuilding[rr * cols + cc] = 1
        }
    }

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c
      const x = mns.minX + (c + 0.5) * mns.res
      const y = mns.maxY - (r + 0.5) * mns.res
      const inCircle = Math.hypot(x - observer.x, y - observer.y) <= radius
      const inBuilding = buildingAt[i] >= 0
      let ground = mnt.values[i]
      if (Number.isNaN(ground)) ground = eyeAltitude - EYE_HEIGHT_M
      let h = ground
      let kind: number = SurfaceKind.Ground
      // Dans les emprises, le sol passe sous le bâtiment reconstruit à part.
      if (inCircle && !inBuilding) {
        maskedCells++
        const s = mns.values[i]
        if (Number.isNaN(s)) {
          fallbackCells++
        } else if (!nearBuilding[i]) {
          if (s - ground <= VEGETATION_MIN_M) h = s
          // Ce qui dépasse du sol hors des emprises : surtout des arbres (aussi kiosques, abribus…).
          else if (showTrees) {
            h = s
            kind = SurfaceKind.Vegetation
          }
        }
      }
      const local = lambertToLocal(x, y)
      positions[i * 3] = local.e
      positions[i * 3 + 1] = h - eyeAltitude
      groundRel[i] = ground - eyeAltitude
      positions[i * 3 + 2] = -local.n
      kinds[i] = kind
    }
  }

  // Pas fin gardé seulement autour des façades (ombres de contact) ; sous les bâtiments, le sol est caché.
  // Au loin (niveau de détail), plus de pas fin imposé : l'ombre de contact ne s'y voit pas.
  const far = lodFarFrom(radius)
  const lock = new Uint8Array(cols * rows)
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c
      const x = mns.minX + (c + 0.5) * mns.res
      const y = mns.maxY - (r + 0.5) * mns.res
      lock[i] = nearBuilding[i] && buildingAt[i] < 0 && Math.hypot(x - observer.x, y - observer.y) <= far ? 1 : 0
    }
  // Sol caché : sommets à l'intérieur d'un bâtiment, loin de ses murs (voisins tous dans l'emprise).
  const deep = new Uint8Array(cols * rows)
  for (let r = 1; r < rows - 1; r++)
    for (let c = 1; c < cols - 1; c++) {
      let ok = 1
      for (let dr = -1; dr <= 1 && ok; dr++) for (let dc = -1; dc <= 1 && ok; dc++) if (buildingAt[(r + dr) * cols + c + dc] < 0) ok = 0
      deep[r * cols + c] = ok
    }
  const distanceAt = (r: number, c: number) =>
    Math.hypot(mns.minX + (c + 0.5) * mns.res - observer.x, mns.maxY - (r + 0.5) * mns.res - observer.y)
  // Niveau de détail : blocs d'au moins 2 cases au-delà de `far`, 4 cases au-delà de 2 × far.
  const lodSize = (r: number, c: number) => {
    const d = distanceAt(r, c)
    return d > 2 * far ? 4 : d > far ? 2 : 1
  }
  const ground = assembleMesh(positions, kinds, groundRel, cols, rows, 0, 0, eyeAltitude, lock, deep, distanceAt, lodSize)

  // Bâtiments reconstruits : murs verticaux des emprises BD TOPO, toits LiDAR.
  const toScene = (x: number, y: number, h: number): [number, number, number] => {
    const local = lambertToLocal(x, y)
    return [local.e, h - eyeAltitude, -local.n]
  }
  const groundAltitude = (x: number, y: number) => sample(mnt, x, y)
  const kept: Building[] = []
  const keptIndex = touched.map((b, k) => (replaced[k] ? -1 : kept.push(b) - 1))
  // Niveau de détail : les bâtiments entièrement au-delà de `far` sont construits sur une grille deux
  // fois plus grossière (toits, découpe des bords et des murs).
  // Un bâtiment trop petit pour couvrir une cellule de la grille grossière reste sur la grille fine
  // (sinon il deviendrait un volume de repli).
  const coarse = downsample(mns)
  const farCandidates = kept.map((b) => distanceToBuilding(b, observer.x, observer.y) > far)
  const coarseAt = buildingIndex(kept.filter((_b, k) => farCandidates[k]), coarse)
  const candidateIndex = kept.map((_b, k) => k).filter((k) => farCandidates[k])
  const coarseCells = new Int32Array(kept.length)
  for (let i = 0; i < coarseAt.length; i++) if (coarseAt[i] >= 0) coarseCells[candidateIndex[coarseAt[i]]]++
  const isFar = kept.map((_b, k) => farCandidates[k] && coarseCells[k] > 0)
  const near = kept.filter((_b, k) => !isFar[k])
  const distant = kept.filter((_b, k) => isFar[k])
  // Index grossier renuméroté pour les seuls bâtiments lointains retenus.
  const distantIndex = new Int32Array(kept.length).fill(-1)
  let distantCount = 0
  kept.forEach((_b, k) => {
    if (isFar[k]) distantIndex[k] = distantCount++
  })
  const coarseAtDistant = coarseAt.map((j) => (j >= 0 ? distantIndex[candidateIndex[j]] : -1))
  const nearIndex = new Int32Array(kept.length).fill(-1)
  let nearCount = 0
  kept.forEach((_b, k) => {
    if (!isFar[k]) nearIndex[k] = nearCount++
  })
  const buildingAtNear = buildingAt.map((k) => (k >= 0 && keptIndex[k] >= 0 ? nearIndex[keptIndex[k]] : -1))
  const bld = buildBuildingGeometry(near, buildingAtNear, mns, groundAltitude, toScene, observer)
  if (distant.length > 0) {
    const farGeom = buildBuildingGeometry(distant, coarseAtDistant, coarse, groundAltitude, toScene, observer)
    const n0 = bld.kinds.length
    for (let i = 0; i < farGeom.positions.length; i++) bld.positions.push(farGeom.positions[i])
    for (let i = 0; i < farGeom.kinds.length; i++) {
      bld.kinds.push(farGeom.kinds[i])
      bld.elevations.push(farGeom.elevations[i])
    }
    for (let i = 0; i < farGeom.indices.length; i++) bld.indices.push(farGeom.indices[i] + n0)
    for (let i = 0; i < farGeom.lines.length; i++) bld.lines.push(farGeom.lines[i])
    bld.fallbackCells += farGeom.fallbackCells * 4
    bld.footprintCells += farGeom.footprintCells * 4
  }
  const hdMesh = hd ? hdGeometry(hd, observer, radius, toScene, groundAltitude) : null
  if (hdMesh) {
    // Les triangles HD s'ajoutent aux bâtiments reconstruits restants (hors maquette).
    const n0 = bld.kinds.length
    for (let i = 0; i < hdMesh.count; i++) {
      bld.positions.push(hdMesh.positions[i * 3], hdMesh.positions[i * 3 + 1], hdMesh.positions[i * 3 + 2])
      bld.kinds.push(SurfaceKind.Building)
      bld.elevations.push(hdMesh.elevations[i])
      bld.indices.push(n0 + i)
    }
    for (let i = 0; i < hdMesh.lines.length; i++) bld.lines.push(hdMesh.lines[i])
  }

  // Assemblage sol + bâtiments dans un seul maillage.
  const nGround = ground.kinds.length
  const allPositions = new Float32Array(ground.positions.length + bld.positions.length)
  allPositions.set(ground.positions)
  allPositions.set(bld.positions, ground.positions.length)
  const allKinds = new Uint8Array(nGround + bld.kinds.length)
  allKinds.set(ground.kinds)
  allKinds.set(bld.kinds, nGround)
  const allIndices = new Uint32Array(ground.indices.length + bld.indices.length)
  allIndices.set(ground.indices)
  for (let i = 0; i < bld.indices.length; i++) allIndices[ground.indices.length + i] = bld.indices[i] + nGround

  const elevation = new Float32Array(nGround + bld.kinds.length)
  elevation.set(ground.elevation)
  elevation.set(bld.elevations, nGround)
  // Ombre de contact : le sol s'assombrit au pied des bâtiments.
  const contact = new Float32Array(nGround + bld.kinds.length).fill(1)
  for (let i = 0; i < cols * rows; i++) if (nearBuilding[i]) contact[i] = 0.72

  const total = maskedCells + bld.footprintCells
  const compact = compactVertices(allIndices, allPositions, allKinds, elevation, contact)
  return {
    ...compact,
    outline: Float32Array.from(bld.lines),
    fallbackShare: total ? (fallbackCells + bld.fallbackCells) / total : 0,
    eyeAltitude
  }
}

/**
 * Ce qu'il faut pour marcher dans une scène chargée : sol (MNT) et emprises de bâtiments.
 * Origine du repère = point d'où la scène a été chargée.
 */
export interface WalkContext {
  frame: LocalFrame
  eyeAltitude: number
  mnt: ElevationGrid
  /** Surface (toits) : au-dessus d'un toit, on peut passer au-dessus du bâtiment. */
  mns: ElevationGrid
  buildings: readonly Building[]
}

/** Altitude du sol (m) en un point, NaN hors de la zone chargée ou sans donnée. */
export function groundAt(ctx: WalkContext, lat: number, lon: number): number {
  const p = toLambert93(lat, lon)
  const g = ctx.mnt
  const inside =
    p.x >= g.minX && p.x <= g.minX + g.cols * g.res && p.y <= g.maxY && p.y >= g.maxY - g.rows * g.res
  return inside ? sample(g, p.x, p.y) : Number.NaN
}

/**
 * Vrai si l'œil entrerait dans un bâtiment : on ne traverse pas les façades.
 * Un œil placé plus haut que le toit (au moins 0,5 m au-dessus) passe au-dessus du bâtiment.
 */
export function isBlocked(ctx: WalkContext, lat: number, lon: number, eyeHeight: number = EYE_HEIGHT_M): boolean {
  const p = toLambert93(lat, lon)
  if (!ctx.buildings.some((b) => contains(b, p.x, p.y))) return false
  const ground = groundAt(ctx, lat, lon)
  const roof = sample(ctx.mns, p.x, p.y)
  if (Number.isNaN(ground) || Number.isNaN(roof)) return true
  return ground + eyeHeight < roof + 0.5
}

/**
 * Position de l'œil dans le repère de la scène (x = Est, y = haut, z = Sud),
 * à la hauteur d'œil choisie au-dessus du sol du point où l'on se trouve.
 */
export function eyePosition(
  ctx: WalkContext,
  lat: number,
  lon: number,
  lastGround: number,
  eyeHeight: number = EYE_HEIGHT_M
): { x: number; y: number; z: number; ground: number } {
  const local = toLocal(ctx.frame, lat, lon)
  const g = groundAt(ctx, lat, lon)
  const ground = Number.isNaN(g) ? lastGround : g
  return { x: local.e, y: ground + eyeHeight - ctx.eyeAltitude, z: -local.n, ground }
}

/** Sol plat : côté maximal d'un bloc fusionné (cellules) et écart toléré au plan. */
const FLAT_BLOCK = 32
const FLAT_TOLERANCE_M = 0.05
/** Au-delà de cette distance (m), les cimes n'ont plus de dessous. */
const TREE_UNDERSIDE_MAX_M = 60
/** Dessus des cimes : 15 cm, plus 3 mm par mètre de distance (60 cm à 200 m, 1,5 m à 500 m). */
const CROWN_TOLERANCE_M = 0.15
const CROWN_TOLERANCE_PER_M = 0.003

/** Bas des cimes : 40 % de la hauteur de l'arbre, au plus 5 m au-dessus du sol. */
export function crownBottom(groundY: number, topY: number): number {
  const h = topY - groundY
  return groundY + Math.min(5, Math.max(0, 0.4 * h))
}

/**
 * Triangule la grille. Bâtiments et sol : surface pleine (murs compris).
 * Arbres : cimes flottantes (dessus, dessous, côtés) avec le sol en dessous,
 * pour qu'un observateur sous un arbre voie l'horizon et la cime au-dessus de lui.
 */
function assembleMesh(
  top: Float32Array,
  kinds: Uint8Array,
  groundRel: Float32Array,
  cols: number,
  rows: number,
  fallbackCells: number,
  maskedCells: number,
  eyeAltitude: number,
  /** Sommets à garder au pas fin (abords des bâtiments : ombres de contact). */
  lock?: Uint8Array,
  /** Sommets cachés sous un bâtiment : les cases dont les 4 coins le sont ne sont pas construites. */
  hidden?: Uint8Array,
  /** Distance horizontale (m) entre le sommet (r, c) et l'œil, pour la tolérance de simplification. */
  distanceAt?: (r: number, c: number) => number,
  /** Taille de bloc imposée au loin (niveau de détail), même si le bloc n'est pas plan. */
  lodSize?: (r: number, c: number) => number
): TerrainMesh {
  const n = cols * rows
  const isVeg = (i: number) => kinds[i] === SurfaceKind.Vegetation
  // Sommets supplémentaires des arbres : bas de cime et sol sous l'arbre.
  const extra = new Int32Array(n).fill(-1)
  let count = n
  for (let i = 0; i < n; i++) if (isVeg(i)) {
    extra[i] = count
    count += 2
  }
  const positions = new Float32Array(count * 3)
  positions.set(top)
  const outKinds = new Uint8Array(count)
  outKinds.set(kinds)
  const elevation = new Float32Array(count)
  for (let i = 0; i < n; i++) elevation[i] = Math.max(0, top[i * 3 + 1] - groundRel[i])
  for (let i = 0; i < n; i++) {
    const j = extra[i]
    if (j < 0) continue
    const x = top[i * 3]
    const z = top[i * 3 + 2]
    const bottom = crownBottom(groundRel[i], top[i * 3 + 1])
    positions.set([x, bottom, z], j * 3)
    outKinds[j] = SurfaceKind.Vegetation
    elevation[j] = bottom - groundRel[i]
    positions.set([x, groundRel[i], z], (j + 1) * 3)
    outKinds[j + 1] = SurfaceKind.Ground
  }
  const bottomOf = (i: number) => extra[i]
  const groundOf = (i: number) => (extra[i] >= 0 ? extra[i] + 1 : i)

  const idx: number[] = []
  // Arbres : dessous de cime seulement près de l'œil (au loin on ne le voit pas, l'intérieur du dessus,
  // de la même couleur, en tient lieu), côtés au bord de la cime. Le dessus est simplifié plus bas, et le
  // sol sous les arbres fait partie de la couche de sol.
  const treeSides = (a: number, b: number, c: number, underside: boolean) => {
    if (isVeg(a) && isVeg(b) && isVeg(c)) {
      if (underside) idx.push(bottomOf(a), bottomOf(c), bottomOf(b)) // dessous
      return
    }
    // Bord de cime : côtés entre dessus et dessous sur les arêtes arbre-arbre.
    for (const [p, q] of [[a, b], [b, c], [c, a]] as const) {
      if (isVeg(p) && isVeg(q)) idx.push(p, q, bottomOf(q), p, bottomOf(q), bottomOf(p))
    }
  }
  // Couche de sol (sous les arbres compris) : quadtree équilibré (voir quadMesh). Un bloc plan à 5 cm
  // près, plus 1 mm par mètre de distance, ne coûte que 2 triangles ; seuls les abords de façade gardent
  // le pas fin. Sous un arbre, le sol est celui du MNT.
  const groundVertex = (r: number, c: number) => groundOf(r * cols + c)
  const groundHeight = (r: number, c: number) => {
    const i = r * cols + c
    return isVeg(i) ? groundRel[i] : top[i * 3 + 1]
  }
  const groundCell = (r: number, c: number): boolean => {
    for (const i of [r * cols + c, r * cols + c + 1, (r + 1) * cols + c, (r + 1) * cols + c + 1])
      if ((kinds[i] !== SurfaceKind.Ground && kinds[i] !== SurfaceKind.Vegetation) || lock?.[i]) return false
    return true
  }
  // Tolérance croissante avec la distance à l'œil : l'écart reste de l'ordre d'un pixel à l'écran.
  const tolerance = (r: number, c: number, s: number) =>
    Math.max(FLAT_TOLERANCE_M, (distanceAt?.(r + s / 2, c + s / 2) ?? 0) * TOLERANCE_PER_M)
  const grid: QuadGrid = {
    rows: rows - 1,
    cols: cols - 1,
    height: groundHeight,
    cellOk: groundCell,
    tolerance,
    maxSize: FLAT_BLOCK,
    forcedSize: lodSize
  }
  // Cases cachées comptées par sommes cumulées : un bloc entier se teste en temps constant.
  const cw = cols - 1
  const hiddenSum = new Int32Array(rows * cols)
  if (hidden)
    for (let r = 0; r < rows - 1; r++)
      for (let c = 0; c < cw; c++) {
        const i = r * cols + c
        const h = hidden[i] && hidden[i + 1] && hidden[i + cols] && hidden[i + cols + 1] ? 1 : 0
        hiddenSum[(r + 1) * cols + c + 1] = h + hiddenSum[r * cols + c + 1] + hiddenSum[(r + 1) * cols + c] - hiddenSum[r * cols + c]
      }
  const isHidden = (r: number, c: number, s: number) =>
    !!hidden &&
    hiddenSum[(r + s) * cols + c + s] - hiddenSum[r * cols + c + s] - hiddenSum[(r + s) * cols + c] + hiddenSum[r * cols + c] === s * s
  quadTriangulate(
    grid,
    quadLevels(grid),
    groundVertex,
    (r, c) => {
      const a = r * cols + c
      idx.push(groundOf(a), groundOf(a + cols), groundOf(a + 1), groundOf(a + 1), groundOf(a + cols), groundOf(a + cols + 1))
    },
    idx,
    isHidden
  )
  // Dessus des cimes : même quadtree, avec une tolérance plus large (une cime est floue par nature).
  const vegCell = (r: number, c: number) =>
    isVeg(r * cols + c) && isVeg(r * cols + c + 1) && isVeg((r + 1) * cols + c) && isVeg((r + 1) * cols + c + 1)
  const crownGrid: QuadGrid = {
    rows: rows - 1,
    cols: cw,
    height: (r, c) => top[(r * cols + c) * 3 + 1],
    cellOk: vegCell,
    tolerance: (r, c, s) => Math.max(CROWN_TOLERANCE_M, (distanceAt?.(r + s / 2, c + s / 2) ?? 0) * CROWN_TOLERANCE_PER_M),
    maxSize: 16,
    forcedSize: lodSize
  }
  quadTriangulate(
    crownGrid,
    quadLevels(crownGrid),
    (r, c) => r * cols + c,
    (r, c) => {
      const a = r * cols + c
      if (isVeg(a) && isVeg(a + cols) && isVeg(a + 1)) idx.push(a, a + cols, a + 1)
      if (isVeg(a + 1) && isVeg(a + cols) && isVeg(a + cols + 1)) idx.push(a + 1, a + cols, a + cols + 1)
    },
    idx
  )
  // Dessous et côtés des cimes, case par case.
  for (let r = 0; r < rows - 1; r++)
    for (let c = 0; c < cw; c++) {
      const a = r * cols + c
      if (!isVeg(a) && !isVeg(a + 1) && !isVeg(a + cols) && !isVeg(a + cols + 1)) continue
      const underside = (distanceAt?.(r + 0.5, c + 0.5) ?? 0) <= TREE_UNDERSIDE_MAX_M
      treeSides(a, a + cols, a + 1, underside)
      treeSides(a + 1, a + cols, a + cols + 1, underside)
    }

  return {
    positions,
    kinds: outKinds,
    indices: Uint32Array.from(idx),
    elevation,
    contact: new Float32Array(count).fill(1),
    outline: new Float32Array(0),
    fallbackShare: maskedCells ? fallbackCells / maskedCells : 0,
    eyeAltitude
  }
}

/**
 * Triangles HD dans le repère de la scène, limités au cercle (plus 60 m pour les bâtiments qu'il touche).
 * Passage Lambert 93 → scène par une transformation affine autour de l'observateur (écart de quelques mm à 500 m).
 */
function hdGeometry(
  hd: HdBuildings,
  observer: { x: number; y: number },
  radius: number,
  toScene: (x: number, y: number, h: number) => [number, number, number],
  groundAltitude: (x: number, y: number) => number
): { positions: Float32Array; kinds: Uint8Array; elevations: Float32Array; count: number; lines: number[] } {
  const o = toScene(observer.x, observer.y, 0)
  const ex = toScene(observer.x + 100, observer.y, 0)
  const ey = toScene(observer.x, observer.y + 100, 0)
  const reach = radius + 60
  const t = hd.triangles
  const positions: number[] = []
  const elevations: number[] = []
  for (let i = 0; i < t.length; i += 9) {
    const cx = hd.anchorX + (t[i] + t[i + 3] + t[i + 6]) / 3
    const cy = hd.anchorY + (t[i + 1] + t[i + 4] + t[i + 7]) / 3
    if (Math.hypot(cx - observer.x, cy - observer.y) > reach) continue
    const ground = groundAltitude(cx, cy)
    for (let k = i; k < i + 9; k += 3) {
      const dx = (hd.anchorX + t[k] - observer.x) / 100
      const dy = (hd.anchorY + t[k + 1] - observer.y) / 100
      const [, y0] = toScene(observer.x, observer.y, t[k + 2])
      positions.push(o[0] + dx * (ex[0] - o[0]) + dy * (ey[0] - o[0]), y0, o[2] + dx * (ex[2] - o[2]) + dy * (ey[2] - o[2]))
      elevations.push(Number.isNaN(ground) ? 10 : Math.max(0, t[k + 2] - ground))
    }
  }
  const count = positions.length / 3
  return {
    positions: Float32Array.from(positions),
    kinds: new Uint8Array(count).fill(SurfaceKind.Building),
    elevations: Float32Array.from(elevations),
    count,
    lines: featureEdges(positions)
  }
}

/** Pli au-delà duquel une arête est soulignée (cos 30°) : les diagonales d'une face plane ne le sont pas. */
const CREASE_COS = Math.cos((30 * Math.PI) / 180)

/**
 * Arêtes à souligner d'une soupe de triangles (trois sommets par triangle) : plis marqués entre deux faces
 * voisines, et bords libres. Sommets identifiés au centimètre ; l'orientation des faces est ignorée.
 * Renvoie des segments [x1, y1, z1, x2, y2, z2] à la suite, comme les arêtes des bâtiments reconstruits.
 */
export function featureEdges(p: ArrayLike<number>): number[] {
  const ids = new Map<string, number>()
  const vid = (k: number) => {
    const key = `${Math.round(p[k] * 100)},${Math.round(p[k + 1] * 100)},${Math.round(p[k + 2] * 100)}`
    let id = ids.get(key)
    if (id === undefined) {
      id = ids.size
      ids.set(key, id)
    }
    return id
  }
  // Arête → première face vue (normale) et ses extrémités ; null une fois l'arête tranchée.
  const edges = new Map<number, { nx: number; ny: number; nz: number; a: number; b: number; open: boolean } | null>()
  const out: number[] = []
  const push = (a: number, b: number) => out.push(p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2])
  for (let t = 0; t + 8 < p.length; t += 9) {
    const ux = p[t + 3] - p[t], uy = p[t + 4] - p[t + 1], uz = p[t + 5] - p[t + 2]
    const vx = p[t + 6] - p[t], vy = p[t + 7] - p[t + 1], vz = p[t + 8] - p[t + 2]
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz)
    if (len < 1e-9) continue
    nx /= len
    ny /= len
    nz /= len
    const v = [vid(t), vid(t + 3), vid(t + 6)]
    for (let e = 0; e < 3; e++) {
      const a = t + e * 3
      const b = t + ((e + 1) % 3) * 3
      const i = v[e]
      const j = v[(e + 1) % 3]
      if (i === j) continue
      const key = i < j ? i * 0x4000000 + j : j * 0x4000000 + i
      const seen = edges.get(key)
      if (seen === undefined) edges.set(key, { nx, ny, nz, a, b, open: true })
      else if (seen) {
        seen.open = false
        if (Math.abs(seen.nx * nx + seen.ny * ny + seen.nz * nz) < CREASE_COS) push(seen.a, seen.b)
        edges.set(key, null)
      }
    }
  }
  for (const e of edges.values()) if (e && e.open) push(e.a, e.b)
  return out
}
