/**
 * Bâtiments HD (maquette 3D LoD2) placés dans la scène, et arêtes à souligner d'une soupe de triangles.
 */
import { SurfaceKind } from './surface'

/** Bâtiments HD en Lambert 93, relatifs à un point d'ancrage (voir services/hdService). */
export interface HdBuildings {
  anchorX: number
  anchorY: number
  /** Triangles [x − anchorX, y − anchorY, altitude] à la suite. */
  triangles: Float32Array
  covers(x: number, y: number): boolean
  /** Hauteurs sur l'ellipsoïde (maillage de Lille) : décalage calé sur le sol de la scène. */
  alignToGround?: boolean
  /** Maillage de toute la surface : seuls les triangles posés sur un bâtiment sont gardés. */
  clipToFootprints?: boolean
}

/** Hauteur minimale au-dessus du sol d'un triangle gardé dans un maillage de surface (rue, trottoir exclus). */
const CLIP_MIN_HEIGHT_M = 0.8

/**
 * Décalage entre les hauteurs du maillage et les altitudes du sol : le sol est la part la plus basse
 * des triangles presque horizontaux (rues, cours, places), dont on prend le 10e centile de l'écart.
 */
function groundOffset(hd: HdBuildings, groundAltitude: (x: number, y: number) => number): number {
  const t = hd.triangles
  const diffs: number[] = []
  const step = Math.max(9, Math.floor(t.length / 9 / 20_000) * 9)
  for (let i = 0; i < t.length; i += step) {
    const ux = t[i + 3] - t[i], uy = t[i + 4] - t[i + 1], uz = t[i + 5] - t[i + 2]
    const vx = t[i + 6] - t[i], vy = t[i + 7] - t[i + 1], vz = t[i + 8] - t[i + 2]
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    if (Math.abs(nz) < 0.95 * Math.hypot(nx, ny, nz)) continue
    const g = groundAltitude(hd.anchorX + (t[i] + t[i + 3] + t[i + 6]) / 3, hd.anchorY + (t[i + 1] + t[i + 4] + t[i + 7]) / 3)
    if (!Number.isNaN(g)) diffs.push((t[i + 2] + t[i + 5] + t[i + 8]) / 3 - g)
  }
  if (diffs.length === 0) return 0
  diffs.sort((a, b) => a - b)
  return diffs[Math.floor(diffs.length * 0.1)]
}

/**
 * Triangles HD dans le repère de la scène, limités au cercle (plus 60 m pour les bâtiments qu'il touche).
 * Passage Lambert 93 → scène par une transformation affine autour de l'observateur (écart de quelques mm à 500 m).
 */
export function hdGeometry(
  hd: HdBuildings,
  observer: { x: number; y: number },
  radius: number,
  toScene: (x: number, y: number, h: number) => [number, number, number],
  groundAltitude: (x: number, y: number) => number,
  /** Le point (Lambert 93) est-il sur un bâtiment ? Sert au tri d'un maillage de surface. */
  onBuilding?: (x: number, y: number) => boolean
): { positions: Float32Array; kinds: Uint8Array; elevations: Float32Array; count: number; lines: number[] } {
  const o = toScene(observer.x, observer.y, 0)
  const ex = toScene(observer.x + 100, observer.y, 0)
  const ey = toScene(observer.x, observer.y + 100, 0)
  const reach = radius + 60
  const t = hd.triangles
  const offset = hd.alignToGround ? groundOffset(hd, groundAltitude) : 0
  const clip = hd.clipToFootprints && onBuilding
  const positions: number[] = []
  const elevations: number[] = []
  for (let i = 0; i < t.length; i += 9) {
    const cx = hd.anchorX + (t[i] + t[i + 3] + t[i + 6]) / 3
    const cy = hd.anchorY + (t[i + 1] + t[i + 4] + t[i + 7]) / 3
    if (Math.hypot(cx - observer.x, cy - observer.y) > reach) continue
    const ground = groundAltitude(cx, cy)
    if (clip) {
      const above = (t[i + 2] + t[i + 5] + t[i + 8]) / 3 - offset - ground
      if (!onBuilding(cx, cy) || !(above > CLIP_MIN_HEIGHT_M)) continue
    }
    for (let k = i; k < i + 9; k += 3) {
      const h = t[k + 2] - offset
      const dx = (hd.anchorX + t[k] - observer.x) / 100
      const dy = (hd.anchorY + t[k + 1] - observer.y) / 100
      const [, y0] = toScene(observer.x, observer.y, h)
      positions.push(o[0] + dx * (ex[0] - o[0]) + dy * (ey[0] - o[0]), y0, o[2] + dx * (ex[2] - o[2]) + dy * (ey[2] - o[2]))
      elevations.push(Number.isNaN(ground) ? 10 : Math.max(0, h - ground))
    }
  }
  const count = positions.length / 3
  return {
    positions: Float32Array.from(positions),
    kinds: new Uint8Array(count).fill(SurfaceKind.Building),
    elevations: Float32Array.from(elevations),
    count,
    // Maillage photogrammétrique : surface irrégulière, ses plis souligneraient chaque pierre.
    lines: hd.clipToFootprints ? [] : featureEdges(positions)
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
