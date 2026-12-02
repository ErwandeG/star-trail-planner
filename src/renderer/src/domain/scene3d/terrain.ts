/**
 * Scène 3D autour de l'observateur : sol, arbres et bâtiments réunis dans un seul maillage.
 *
 * MNS LiDAR dans le cercle et dans les bâtiments qu'il touche, MNT ailleurs. Le sol et les arbres sont
 * maillés par groundMesh, les bâtiments par buildings3d (ou la maquette HD, hdGeometry).
 */
import { bbox, distanceToBuilding, type Building } from '../geo/buildings'
import { fromLambert93 } from '../geo/lambert93'
import { localFrame, toLocal, type LocalFrame } from '../geo/local'
import { buildBuildingGeometry, type BuildingGeometry } from './buildings3d'
import { buildingIndex, downsample, sampleGrid, type ElevationGrid } from './elevationGrid'
import { buildGroundMesh } from './groundMesh'
import { hdGeometry, type HdBuildings } from './hdGeometry'
import { lodBlockSize, lodFarFrom } from './lod'
import { reliefShade, streetLight } from './shading'
import { SurfaceKind } from './surface'
import { EYE_HEIGHT_M } from './walk'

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
export function gridResFor(radius: number): number {
  return radius > 200 ? 1 : GRID_RES_M
}

/** Au-delà de cette hauteur au-dessus du sol, hors emprise de bâtiment : végétation. */
const VEGETATION_MIN_M = 1
/** Assombrissement du sol au pied des bâtiments (ombre de contact). */
const CONTACT_SHADE = 0.72

export interface TerrainOptions {
  /** Arbres affichés (par défaut) ou ramenés au niveau du sol. */
  trees?: boolean
  /**
   * Bâtiments HD (maquette 3D LoD2) : là où ils existent, ils remplacent les bâtiments
   * reconstruits (murs BD TOPO et toits LiDAR).
   */
  hd?: HdBuildings
}

/** Côté maximal de la zone chargée : le cercle plus 60 m de marge pour les bâtiments qu'il touche. */
export function maxExtent(radius: number): number {
  return 2 * radius + 120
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

export interface TerrainMesh {
  /** x = Est, y = haut (par rapport à l'œil), z = Sud, en mètres. */
  positions: Float32Array
  kinds: Uint8Array
  indices: Uint32Array
  /** Hauteur de chaque sommet au-dessus du sol (m) : lueur de l'éclairage public, ombres de contact. */
  elevation: Float32Array
  /** Assombrissement par sommet (1 = aucun) : sol au pied des bâtiments. */
  contact: Float32Array
  /** Éclairage fixe du sol et des arbres (1 = sol plat) : estompage, creux et bosses. */
  shade: Float32Array
  /** Part de la lueur des lampadaires sur le sol (0 à 1) : rues oui, rase campagne non. */
  lamp: Float32Array
  /** Arêtes des bâtiments à souligner : paires de points (x, y, z). */
  outline: Float32Array
  /** Part de la zone sans LiDAR, couverte par BD TOPO (0 à 1). */
  fallbackShare: number
  eyeAltitude: number
}

/**
 * Lambert 93 → repère local (Est, Nord) par une transformation affine calée autour de l'observateur.
 * Elle corrige la convergence des méridiens (le nord vrai, pas le nord du quadrillage) : la projection
 * inverse exacte coûte cher et, à l'échelle de la scène (moins d'1 km), l'écart reste de quelques
 * centimètres au plus loin, sans aucune discontinuité entre sommets voisins.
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
function compactVertices(
  indices: Uint32Array,
  positions: Float32Array,
  kinds: Uint8Array,
  elevation: Float32Array,
  contact: Float32Array,
  shade: Float32Array,
  lamp: Float32Array
): Pick<TerrainMesh, 'positions' | 'kinds' | 'indices' | 'elevation' | 'contact' | 'shade' | 'lamp'> {
  const remap = new Int32Array(kinds.length).fill(-1)
  let n = 0
  for (let t = 0; t < indices.length; t++) if (remap[indices[t]] < 0) remap[indices[t]] = n++
  const out = {
    positions: new Float32Array(n * 3),
    kinds: new Uint8Array(n),
    indices: new Uint32Array(indices.length),
    elevation: new Float32Array(n),
    contact: new Float32Array(n),
    shade: new Float32Array(n),
    lamp: new Float32Array(n)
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
    out.shade[j] = shade[i]
    out.lamp[j] = lamp[i]
  }
  for (let t = 0; t < indices.length; t++) out.indices[t] = remap[indices[t]]
  return out
}

/** Ajoute `b` à la suite de `a` (indices décalés). */
function appendGeometry(a: BuildingGeometry, b: BuildingGeometry, cellScale = 1): void {
  const n0 = a.kinds.length
  for (let i = 0; i < b.positions.length; i++) a.positions.push(b.positions[i])
  for (let i = 0; i < b.kinds.length; i++) {
    a.kinds.push(b.kinds[i])
    a.elevations.push(b.elevations[i])
  }
  for (let i = 0; i < b.indices.length; i++) a.indices.push(b.indices[i] + n0)
  for (let i = 0; i < b.lines.length; i++) a.lines.push(b.lines[i])
  a.fallbackCells += b.fallbackCells * cellScale
  a.footprintCells += b.footprintCells * cellScale
}

/**
 * Bâtiments reconstruits (murs BD TOPO, toits LiDAR). Niveau de détail : ceux entièrement au-delà de
 * `far` sont construits sur une grille deux fois plus grossière (toits, découpe des bords et des murs).
 * Un bâtiment trop petit pour couvrir une cellule de la grille grossière reste sur la grille fine
 * (sinon il deviendrait un volume de repli).
 */
function reconstructedBuildings(
  kept: readonly Building[],
  /** Indice dans `kept` du bâtiment de chaque cellule de la grille fine (−1 sinon). */
  keptAt: Int32Array,
  mns: ElevationGrid,
  observer: { x: number; y: number },
  far: number,
  groundAltitude: (x: number, y: number) => number,
  toScene: (x: number, y: number, h: number) => [number, number, number]
): BuildingGeometry {
  const coarse = downsample(mns)
  const candidates = kept.map((_b, k) => k).filter((k) => distanceToBuilding(kept[k], observer.x, observer.y) > far)
  const coarseAt = buildingIndex(candidates.map((k) => kept[k]), coarse)
  const coarseCells = new Int32Array(kept.length)
  for (const j of coarseAt) if (j >= 0) coarseCells[candidates[j]]++
  const isFar = kept.map((_b, k) => coarseCells[k] > 0)
  // Renumérotation dans chacun des deux groupes.
  const groupIndex = new Int32Array(kept.length)
  let nearCount = 0
  let farCount = 0
  kept.forEach((_b, k) => {
    groupIndex[k] = isFar[k] ? farCount++ : nearCount++
  })
  const nearAt = keptAt.map((k) => (k >= 0 && !isFar[k] ? groupIndex[k] : -1))
  const farAt = coarseAt.map((j) => (j >= 0 && isFar[candidates[j]] ? groupIndex[candidates[j]] : -1))
  const near = kept.filter((_b, k) => !isFar[k])
  const distant = kept.filter((_b, k) => isFar[k])

  const geometry = buildBuildingGeometry(near, nearAt, mns, groundAltitude, toScene, observer)
  // Une cellule grossière vaut 4 cellules fines dans la part de repli.
  if (distant.length > 0) appendGeometry(geometry, buildBuildingGeometry(distant, farAt, coarse, groundAltitude, toScene, observer), 4)
  return geometry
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
  const { cols, rows } = mns
  const ground0 = sampleGrid(mnt, observer.x, observer.y)
  // Sans aucune donnée sous l'observateur (ni sol ni surface), un sol plat à 0 m : la vue reste utilisable.
  const ground00 = Number.isNaN(ground0) ? sampleGrid(mns, observer.x, observer.y) : ground0
  const eyeAltitude = (Number.isNaN(ground00) ? 0 : ground00) + EYE_HEIGHT_M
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
  const xOf = (c: number) => mns.minX + (c + 0.5) * mns.res
  const yOf = (r: number) => mns.maxY - (r + 0.5) * mns.res
  const distanceAt = (r: number, c: number) => Math.hypot(xOf(c) - observer.x, yOf(r) - observer.y)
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
      const inCircle = distanceAt(r, c) <= radius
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
      const local = lambertToLocal(xOf(c), yOf(r))
      positions[i * 3] = local.e
      positions[i * 3 + 1] = h - eyeAltitude
      positions[i * 3 + 2] = -local.n
      groundRel[i] = ground - eyeAltitude
      kinds[i] = kind
    }
  }

  // Pas fin gardé seulement autour des façades (ombres de contact) ; au loin (niveau de détail), plus de
  // pas fin imposé : l'ombre de contact ne s'y voit pas.
  const far = lodFarFrom(radius)
  const lock = new Uint8Array(cols * rows)
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c
      lock[i] = nearBuilding[i] && buildingAt[i] < 0 && distanceAt(r, c) <= far ? 1 : 0
    }
  // Sol caché : sommets à l'intérieur d'un bâtiment, loin de ses murs (voisins tous dans l'emprise).
  const hidden = new Uint8Array(cols * rows)
  for (let r = 1; r < rows - 1; r++)
    for (let c = 1; c < cols - 1; c++) {
      let ok = 1
      for (let dr = -1; dr <= 1 && ok; dr++) for (let dc = -1; dc <= 1 && ok; dc++) if (buildingAt[(r + dr) * cols + c + dc] < 0) ok = 0
      hidden[r * cols + c] = ok
    }
  const ground = buildGroundMesh({
    cols,
    rows,
    top: positions,
    kinds,
    groundRel,
    lock,
    hidden,
    distanceAt,
    lodSize: (r, c) => lodBlockSize(distanceAt(r, c), far)
  })

  // Bâtiments : reconstruits (hors maquette HD), puis triangles HD.
  const toScene = (x: number, y: number, h: number): [number, number, number] => {
    const local = lambertToLocal(x, y)
    return [local.e, h - eyeAltitude, -local.n]
  }
  const groundAltitude = (x: number, y: number) => sampleGrid(mnt, x, y)
  const kept: Building[] = []
  const keptIndex = touched.map((b, k) => (replaced[k] ? -1 : kept.push(b) - 1))
  const keptAt = buildingAt.map((k) => (k >= 0 ? keptIndex[k] : -1))
  const bld = reconstructedBuildings(kept, keptAt, mns, observer, far, groundAltitude, toScene)
  // Maillage de surface (Lille) : on n'en garde que ce qui est sur une emprise, ou à 1 m de ses murs.
  const onBuilding = (x: number, y: number) => {
    const c = Math.floor((x - mns.minX) / mns.res)
    const r = Math.floor((mns.maxY - y) / mns.res)
    if (c < 0 || r < 0 || c >= cols || r >= rows) return false
    const i = r * cols + c
    return buildingAt[i] >= 0 || nearBuilding[i] === 1
  }
  const hdMesh = hd ? hdGeometry(hd, observer, radius, toScene, groundAltitude, onBuilding) : null
  if (hdMesh) {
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
  const nAll = nGround + bld.kinds.length
  const allPositions = new Float32Array(nAll * 3)
  allPositions.set(ground.positions)
  allPositions.set(bld.positions, ground.positions.length)
  const allKinds = new Uint8Array(nAll)
  allKinds.set(ground.kinds)
  allKinds.set(bld.kinds, nGround)
  const allIndices = new Uint32Array(ground.indices.length + bld.indices.length)
  allIndices.set(ground.indices)
  for (let i = 0; i < bld.indices.length; i++) allIndices[ground.indices.length + i] = bld.indices[i] + nGround
  const elevation = new Float32Array(nAll)
  elevation.set(ground.elevation)
  elevation.set(bld.elevations, nGround)
  // Ombre de contact : le sol s'assombrit au pied des bâtiments (sommets de la grille, en tête du sol).
  const contact = new Float32Array(nAll).fill(1)
  for (let i = 0; i < cols * rows; i++) if (nearBuilding[i]) contact[i] = CONTACT_SHADE
  // Éclairage fixe du sol (même tête de maillage) ; les bâtiments gardent leur propre éclairage.
  const surfaceRel = new Float32Array(cols * rows)
  for (let i = 0; i < cols * rows; i++) surfaceRel[i] = positions[i * 3 + 1]
  const shade = new Float32Array(nAll).fill(1)
  shade.set(reliefShade(surfaceRel, groundRel, cols, rows, mns.res))
  // Hors grille (flancs des arbres, bâtiments) : lueur entière, atténuée par la hauteur dans scene.ts.
  const lamp = new Float32Array(nAll).fill(1)
  lamp.set(streetLight((i) => buildingAt[i] >= 0, cols, rows, mns.res))

  const total = maskedCells + bld.footprintCells
  return {
    ...compactVertices(allIndices, allPositions, allKinds, elevation, contact, shade, lamp),
    outline: Float32Array.from(bld.lines),
    fallbackShare: total ? (fallbackCells + bld.fallbackCells) / total : 0,
    eyeAltitude
  }
}
