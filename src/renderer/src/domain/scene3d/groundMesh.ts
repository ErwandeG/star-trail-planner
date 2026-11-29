/**
 * Maillage du sol et des arbres, à partir de la grille de sommets préparée par buildTerrain.
 *
 * Sol (arbres compris) et dessus des cimes : quadtree équilibré (voir quadMesh). Arbres : cimes
 * flottantes (dessus, dessous près de l'œil, côtés) avec le sol en dessous, pour qu'un observateur sous
 * un arbre voie l'horizon et la cime au-dessus de lui.
 */
import { TOLERANCE_PER_M } from './lod'
import { quadLevels, quadTriangulate, type QuadGrid } from './quadMesh'
import { SurfaceKind } from './surface'

/** Sol plat : côté maximal d'un bloc fusionné (cellules) et écart toléré au plan. */
const FLAT_BLOCK = 32
const FLAT_TOLERANCE_M = 0.05
/** Au-delà de cette distance (m), les cimes n'ont plus de dessous. */
const TREE_UNDERSIDE_MAX_M = 60
/** Dessus des cimes : blocs de 16 cases au plus, 15 cm plus 3 mm par mètre (60 cm à 200 m, 1,5 m à 500 m). */
const CROWN_BLOCK = 16
const CROWN_TOLERANCE_M = 0.15
const CROWN_TOLERANCE_PER_M = 0.003

/** Bas des cimes : 40 % de la hauteur de l'arbre, au plus 5 m au-dessus du sol. */
export function crownBottom(groundY: number, topY: number): number {
  const h = topY - groundY
  return groundY + Math.min(5, Math.max(0, 0.4 * h))
}

/** Sommets de la grille (rows × cols, ligne 0 au nord), tels que préparés par buildTerrain. */
export interface GroundGrid {
  cols: number
  rows: number
  /** Position de chaque sommet (x, y, z de la scène) : sol, ou dessus de la cime pour un arbre. */
  top: Float32Array
  /** SurfaceKind de chaque sommet. */
  kinds: Uint8Array
  /** Hauteur du sol (MNT) de chaque sommet, dans le repère de la scène. */
  groundRel: Float32Array
  /** Sommets à garder au pas fin (abords des bâtiments : ombres de contact). */
  lock: Uint8Array
  /** Sommets cachés sous un bâtiment : les cases dont les 4 coins le sont ne sont pas construites. */
  hidden: Uint8Array
  /** Distance horizontale (m) entre le point (r, c) de la grille et l'œil. */
  distanceAt(r: number, c: number): number
  /** Taille de bloc imposée au loin (niveau de détail), même si le bloc n'est pas plan. */
  lodSize(r: number, c: number): number
}

export interface GroundMesh {
  positions: Float32Array
  kinds: Uint8Array
  indices: Uint32Array
  /** Hauteur de chaque sommet au-dessus du sol (m). */
  elevation: Float32Array
}

/** Sommes cumulées des cases cachées : un bloc entier se teste en temps constant. */
function hiddenBlocks(g: GroundGrid): (r: number, c: number, s: number) => boolean {
  const { cols, rows, hidden } = g
  const sum = new Int32Array(rows * cols)
  for (let r = 0; r < rows - 1; r++)
    for (let c = 0; c < cols - 1; c++) {
      const i = r * cols + c
      const h = hidden[i] && hidden[i + 1] && hidden[i + cols] && hidden[i + cols + 1] ? 1 : 0
      sum[(r + 1) * cols + c + 1] = h + sum[r * cols + c + 1] + sum[(r + 1) * cols + c] - sum[r * cols + c]
    }
  return (r, c, s) => sum[(r + s) * cols + c + s] - sum[r * cols + c + s] - sum[(r + s) * cols + c] + sum[r * cols + c] === s * s
}

export function buildGroundMesh(g: GroundGrid): GroundMesh {
  const { cols, rows, top, kinds, groundRel, lock, distanceAt, lodSize } = g
  const n = cols * rows
  const isVeg = (i: number) => kinds[i] === SurfaceKind.Vegetation
  // Sommets supplémentaires des arbres : bas de cime et sol sous l'arbre.
  const extra = new Int32Array(n).fill(-1)
  let count = n
  for (let i = 0; i < n; i++)
    if (isVeg(i)) {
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

  // Couche de sol (sous les arbres compris) : un bloc plan à 5 cm près, plus 1 mm par mètre de distance,
  // ne coûte que 2 triangles ; seuls les abords de façade gardent le pas fin. Sous un arbre, le sol est
  // celui du MNT.
  const groundGrid: QuadGrid = {
    rows: rows - 1,
    cols: cols - 1,
    height: (r, c) => {
      const i = r * cols + c
      return isVeg(i) ? groundRel[i] : top[i * 3 + 1]
    },
    cellOk: (r, c) => {
      for (const i of [r * cols + c, r * cols + c + 1, (r + 1) * cols + c, (r + 1) * cols + c + 1])
        if ((kinds[i] !== SurfaceKind.Ground && kinds[i] !== SurfaceKind.Vegetation) || lock[i]) return false
      return true
    },
    // Tolérance croissante avec la distance à l'œil : l'écart reste de l'ordre d'un pixel à l'écran.
    tolerance: (r, c, s) => Math.max(FLAT_TOLERANCE_M, distanceAt(r + s / 2, c + s / 2) * TOLERANCE_PER_M),
    maxSize: FLAT_BLOCK,
    forcedSize: lodSize
  }
  quadTriangulate(
    groundGrid,
    quadLevels(groundGrid),
    (r, c) => groundOf(r * cols + c),
    (r, c) => {
      const a = r * cols + c
      idx.push(groundOf(a), groundOf(a + cols), groundOf(a + 1), groundOf(a + 1), groundOf(a + cols), groundOf(a + cols + 1))
    },
    idx,
    hiddenBlocks(g)
  )

  // Dessus des cimes : même quadtree, avec une tolérance plus large (une cime est floue par nature).
  const crownGrid: QuadGrid = {
    rows: rows - 1,
    cols: cols - 1,
    height: (r, c) => top[(r * cols + c) * 3 + 1],
    cellOk: (r, c) => isVeg(r * cols + c) && isVeg(r * cols + c + 1) && isVeg((r + 1) * cols + c) && isVeg((r + 1) * cols + c + 1),
    tolerance: (r, c, s) => Math.max(CROWN_TOLERANCE_M, distanceAt(r + s / 2, c + s / 2) * CROWN_TOLERANCE_PER_M),
    maxSize: CROWN_BLOCK,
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

  // Dessous des cimes seulement près de l'œil (au loin on ne le voit pas, l'intérieur du dessus, de la
  // même couleur, en tient lieu), côtés au bord de la cime ; case par case.
  const treeSides = (a: number, b: number, c: number, underside: boolean) => {
    if (isVeg(a) && isVeg(b) && isVeg(c)) {
      if (underside) idx.push(bottomOf(a), bottomOf(c), bottomOf(b))
      return
    }
    // Bord de cime : côtés entre dessus et dessous sur les arêtes arbre-arbre.
    for (const [p, q] of [[a, b], [b, c], [c, a]] as const) {
      if (isVeg(p) && isVeg(q)) idx.push(p, q, bottomOf(q), p, bottomOf(q), bottomOf(p))
    }
  }
  for (let r = 0; r < rows - 1; r++)
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c
      if (!isVeg(a) && !isVeg(a + 1) && !isVeg(a + cols) && !isVeg(a + cols + 1)) continue
      const underside = distanceAt(r + 0.5, c + 0.5) <= TREE_UNDERSIDE_MAX_M
      treeSides(a, a + cols, a + 1, underside)
      treeSides(a + 1, a + cols, a + cols + 1, underside)
    }

  return { positions, kinds: outKinds, indices: Uint32Array.from(idx), elevation }
}
