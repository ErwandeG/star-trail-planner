/**
 * Maillage 3D Tiles (Cesium) : choix des tuiles selon la distance, lecture des fichiers b3dm et passage
 * des coordonnées géocentriques (ECEF) au Lambert 93. Sans réseau ni interface.
 * Sert à la maquette 3D 2020 de la Métropole européenne de Lille (maillage photogrammétrique).
 */
import { toLambert93 } from '../geo/lambert93'

export interface TileNode {
  boundingVolume: { sphere?: number[] }
  geometricError: number
  content?: { uri: string }
  children?: TileNode[]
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
 * (Float32 suffit à moins d'un kilomètre). Les textures sont ignorées. glTF « Y vers le haut » → Z.
 */
export function b3dmTriangles(buf: ArrayBuffer, origin: [number, number, number]): Float32Array {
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
  const parts: number[] = []
  const dx = rtc[0] - origin[0]
  const dy = rtc[1] - origin[1]
  const dz = rtc[2] - origin[2]
  for (const mesh of gltf.meshes) {
    for (const prim of mesh.primitives) {
      const pos = read(prim.attributes.POSITION, 3)
      const idx = prim.indices !== undefined ? read(prim.indices, 1) : Array.from({ length: pos.length / 3 }, (_, i) => i)
      for (let i = 0; i < idx.length; i++) {
        const k = idx[i] * 3
        parts.push(dx + pos[k], dy - pos[k + 2], dz + pos[k + 1])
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
