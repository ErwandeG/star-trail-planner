/**
 * Maillage 3D Tiles (Cesium) : choix des tuiles selon la distance, lecture des fichiers b3dm et passage
 * des coordonnées géocentriques (ECEF) au Lambert 93. Sans réseau ni interface.
 * Sert au maillage photogrammétrique 2020 de la Métropole européenne de Lille (tuiles à sphères
 * englobantes) et à la maquette 3D 2024 de Clermont-Ferrand (tuiles à boîtes, repères par matrices).
 */
import { toLambert93 } from '../geo/lambert93'

export interface TileNode {
  /** Sphère [x, y, z, rayon] ou boîte [centre, trois demi-axes], dans le repère de la tuile. */
  boundingVolume: { sphere?: number[]; box?: number[] }
  geometricError: number
  content?: { uri: string }
  children?: TileNode[]
  /** Matrice 4 × 4 (par colonnes) du repère de la tuile vers celui de son parent. */
  transform?: number[]
}

/** Matrice identité 4 × 4, par colonnes. */
export const IDENTITY: readonly number[] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

/** Produit de deux matrices 4 × 4 par colonnes : a × b. */
export function mulMatrix(a: ArrayLike<number>, b: ArrayLike<number>): number[] {
  const out = new Array<number>(16)
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]
    }
  }
  return out
}

/** Distance (m) d'un point à une boîte 3D Tiles [centre, trois demi-axes orthogonaux] ; 0 dedans. */
export function boxDistance(box: ArrayLike<number>, p: readonly [number, number, number]): number {
  const d = [p[0] - box[0], p[1] - box[1], p[2] - box[2]]
  const q = [box[0], box[1], box[2]]
  for (let a = 0; a < 3; a++) {
    const u = [box[3 + 3 * a], box[4 + 3 * a], box[5 + 3 * a]]
    const l2 = u[0] * u[0] + u[1] * u[1] + u[2] * u[2]
    if (l2 === 0) continue
    const t = Math.max(-1, Math.min(1, (d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / l2))
    for (let k = 0; k < 3; k++) q[k] += t * u[k]
  }
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
}

/** Boîte passée dans un autre repère par une matrice 4 × 4 (centre déplacé, demi-axes tournés). */
function transformBox(m: ArrayLike<number>, b: ArrayLike<number>): number[] {
  const lin = (x: number, y: number, z: number) => [m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z]
  const c = lin(b[0], b[1], b[2])
  return [c[0] + m[12], c[1] + m[13], c[2] + m[14], ...lin(b[3], b[4], b[5]), ...lin(b[6], b[7], b[8]), ...lin(b[9], b[10], b[11])]
}

/** Tuile retenue : adresse du b3dm (relative au tileset) et matrice de son repère vers l'ECEF. */
export interface PlacedTile {
  uri: string
  matrix: number[]
}

/**
 * Tuiles à boîtes englobantes (maquettes de bâtiments) jusqu'à `reach` mètres d'un point (ECEF) :
 * on descend jusqu'à la première tuile dont l'erreur géométrique est sous `maxError`, partout au même
 * niveau. Les matrices des tuiles sont composées au passage.
 */
export function selectBoxTiles(
  root: TileNode,
  center: readonly [number, number, number],
  reach: number,
  maxError: number
): PlacedTile[] {
  const out: PlacedTile[] = []
  function walk(t: TileNode, parent: readonly number[]): void {
    const m = t.transform ? mulMatrix(parent, t.transform) : (parent as number[])
    const box = t.boundingVolume.box
    if (!box || boxDistance(transformBox(m, box), center) > reach) return
    const kids = t.children ?? []
    if (t.content?.uri && (t.geometricError <= maxError || kids.length === 0)) {
      out.push({ uri: t.content.uri, matrix: m })
      return
    }
    for (const c of kids) walk(c, m)
  }
  walk(root, IDENTITY)
  return out
}

/**
 * Finesse retenue : une tuile suffit quand son erreur géométrique (m) est sous `k` × sa distance (m).
 * 5 mm par mètre : le « maillage moyen » (0,3 million de triangles environ à 500 m).
 */
export const MESH_ERROR_PER_M = 0.005

/** Géodésique (degrés, hauteur sur l'ellipsoïde) → ECEF (m), ellipsoïde GRS80/WGS84. */
export function toEcef(lat: number, lon: number, h = 0): [number, number, number] {
  const a = 6378137
  const e2 = 6.69438002290e-3
  const p = (lat * Math.PI) / 180
  const l = (lon * Math.PI) / 180
  const n = a / Math.sqrt(1 - e2 * Math.sin(p) ** 2)
  return [(n + h) * Math.cos(p) * Math.cos(l), (n + h) * Math.cos(p) * Math.sin(l), (n * (1 - e2) + h) * Math.sin(p)]
}

/** ECEF (m) → géodésique (degrés, hauteur sur l'ellipsoïde), méthode de Bowring (précision millimétrique). */
export function fromEcef(x: number, y: number, z: number): { lat: number; lon: number; h: number } {
  const a = 6378137
  const e2 = 6.69438002290e-3
  const b = a * Math.sqrt(1 - e2)
  const ep2 = (a * a - b * b) / (b * b)
  const p = Math.hypot(x, y)
  const th = Math.atan2(z * a, p * b)
  const lat = Math.atan2(z + ep2 * b * Math.sin(th) ** 3, p - e2 * a * Math.cos(th) ** 3)
  const n = a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2)
  return { lat: (lat * 180) / Math.PI, lon: (Math.atan2(y, x) * 180) / Math.PI, h: p / Math.cos(lat) - n }
}

/**
 * Tuiles à charger autour d'un point (ECEF) jusqu'à `reach` mètres : on descend dans l'arbre tant que
 * la tuile est trop grossière pour sa distance. `load` lit un tileset externe (fichier .json) à la demande.
 * Renvoie les adresses des b3dm, relatives à la racine du tileset.
 */
export async function selectTiles(
  root: TileNode,
  center: [number, number, number],
  reach: number,
  load: (uri: string) => Promise<TileNode>,
  k = MESH_ERROR_PER_M
): Promise<string[]> {
  const out: string[] = []
  async function walk(t: TileNode, base: string): Promise<void> {
    const s = t.boundingVolume.sphere
    if (!s) return
    const d = Math.hypot(center[0] - s[0], center[1] - s[1], center[2] - s[2])
    if (d > s[3] + reach) return
    const uri = t.content?.uri ? base + t.content.uri : null
    if (uri && uri.endsWith('.json')) {
      const sub = await load(uri)
      await walk(sub, uri.slice(0, uri.lastIndexOf('/') + 1))
      return
    }
    const kids = t.children ?? []
    if (uri && (kids.length === 0 || t.geometricError <= k * Math.max(1, d - s[3]))) {
      out.push(uri)
      return
    }
    await Promise.all(kids.map((c) => walk(c, base)))
  }
  await walk(root, '')
  return out
}

/**
 * Triangles d'un b3dm (glTF binaire) en ECEF, trois sommets par triangle à la suite, relatifs à `origin`
 * (Float32 suffit à moins d'un kilomètre). Les textures sont ignorées. Matrices des nœuds glTF, puis
 * glTF « Y vers le haut » → Z, décalage RTC_CENTER et enfin `tile`, la matrice de la tuile vers l'ECEF.
 */
export function b3dmTriangles(buf: ArrayBuffer, origin: [number, number, number], tile?: ArrayLike<number>): Float32Array {
  const v = new DataView(buf)
  if (buf.byteLength < 28 || v.getUint32(0, true) !== 0x6d643362) throw new Error('Tuile b3dm illisible')
  if (v.getUint32(8, true) !== buf.byteLength) throw new Error('Tuile b3dm incomplète')
  const ftj = v.getUint32(12, true)
  const ftb = v.getUint32(16, true)
  const btj = v.getUint32(20, true)
  const btb = v.getUint32(24, true)
  const ft = ftj ? (JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 28, ftj))) as { RTC_CENTER?: number[] }) : {}
  const rtc = ft.RTC_CENTER ?? [0, 0, 0]
  const g0 = 28 + ftj + ftb + btj + btb
  const jsonLen = v.getUint32(g0 + 12, true)
  const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, g0 + 20, jsonLen))) as {
    meshes: { primitives: { attributes: { POSITION: number }; indices?: number }[] }[]
    accessors: { bufferView: number; byteOffset?: number; componentType: number; count: number }[]
    bufferViews: { byteOffset?: number; byteLength: number; byteStride?: number }[]
    nodes?: { mesh?: number; matrix?: number[]; children?: number[] }[]
    scenes?: { nodes: number[] }[]
    scene?: number
  }
  const bin = g0 + 20 + jsonLen + 8
  const read = (i: number, n: number): ArrayLike<number> => {
    const a = gltf.accessors[i]
    const bv = gltf.bufferViews[a.bufferView]
    const off = bin + (bv.byteOffset ?? 0) + (a.byteOffset ?? 0)
    const count = a.count * n
    if (a.componentType === 5126) return new Float32Array(buf.slice(off, off + count * 4))
    if (a.componentType === 5125) return new Uint32Array(buf.slice(off, off + count * 4))
    if (a.componentType === 5123) return new Uint16Array(buf.slice(off, off + count * 2))
    throw new Error(`Tuile b3dm : type de données ${a.componentType} non pris en charge`)
  }
  // Maillages à dessiner et matrice de chacun : nœuds de la scène, ou tous les maillages tels quels.
  const drawn: [number, readonly number[]][] = []
  const nodes = gltf.nodes ?? []
  const visit = (n: number, parent: readonly number[]): void => {
    const node = nodes[n]
    const m = node.matrix ? mulMatrix(parent, node.matrix) : parent
    if (node.mesh !== undefined) drawn.push([node.mesh, m])
    for (const c of node.children ?? []) visit(c, m)
  }
  const roots = gltf.scenes?.[gltf.scene ?? 0]?.nodes
  if (roots && nodes.length > 0) for (const n of roots) visit(n, IDENTITY)
  else gltf.meshes.forEach((_, i) => drawn.push([i, IDENTITY]))

  const parts: number[] = []
  const t = tile ?? IDENTITY
  for (const [mi, nm] of drawn) {
    for (const prim of gltf.meshes[mi].primitives) {
      const pos = read(prim.attributes.POSITION, 3)
      const idx = prim.indices !== undefined ? read(prim.indices, 1) : Array.from({ length: pos.length / 3 }, (_, i) => i)
      for (let i = 0; i < idx.length; i++) {
        const k = idx[i] * 3
        const px = pos[k]
        const py = pos[k + 1]
        const pz = pos[k + 2]
        // Nœud glTF, puis Y vers le haut → Z vers le haut, puis RTC_CENTER : repère de la tuile.
        const gx = nm[0] * px + nm[4] * py + nm[8] * pz + nm[12]
        const gy = nm[1] * px + nm[5] * py + nm[9] * pz + nm[13]
        const gz = nm[2] * px + nm[6] * py + nm[10] * pz + nm[14]
        const x = gx + rtc[0]
        const y = -gz + rtc[1]
        const z = gy + rtc[2]
        parts.push(
          t[0] * x + t[4] * y + t[8] * z + t[12] - origin[0],
          t[1] * x + t[5] * y + t[9] * z + t[13] - origin[1],
          t[2] * x + t[6] * y + t[10] * z + t[14] - origin[2]
        )
      }
    }
  }
  return Float32Array.from(parts)
}

/**
 * Passage ECEF (relatif à `origin`) → Lambert 93 relatif à l'ancre, et hauteur sur l'ellipsoïde :
 * transformation affine calée sur quatre points autour de l'origine (écart de quelques cm à 1 km).
 */
export function ecefToLambertAffine(
  origin: [number, number, number],
  anchor: { x: number; y: number }
): (x: number, y: number, z: number) => [number, number, number] {
  const at = (x: number, y: number, z: number) => {
    const g = fromEcef(origin[0] + x, origin[1] + y, origin[2] + z)
    const l = toLambert93(g.lat, g.lon)
    return [l.x - anchor.x, l.y - anchor.y, g.h]
  }
  const H = 200
  const o = at(0, 0, 0)
  const cols = [at(H, 0, 0), at(0, H, 0), at(0, 0, H)].map((p) => p.map((c, i) => (c - o[i]) / H))
  return (x, y, z) => [
    o[0] + cols[0][0] * x + cols[1][0] * y + cols[2][0] * z,
    o[1] + cols[0][1] * x + cols[1][1] * y + cols[2][1] * z,
    o[2] + cols[0][2] * x + cols[1][2] * y + cols[2][2] * z
  ]
}
