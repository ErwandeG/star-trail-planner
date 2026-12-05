/**
 * Bâtiments HD, sans réseau ni interface : forme commune des maquettes de toutes les villes, couverture
 * (dalles, cercle ou masque de cases), lecture d'archives zip et de fichiers OBJ (Strasbourg, Brest,
 * Montpellier), dalles de la maquette de Strasbourg (CC48).
 */

/**
 * Bâtiments HD autour d'un point, en Lambert 93 relatif à l'ancre (précision des flottants 32 bits).
 * Données simples, transmissibles à une tâche de fond. Une seule des trois couvertures sert :
 * `coverMask`, sinon `coverRadius`, sinon `tiles` (voir hdCoverage).
 */
export interface HdData {
  anchorX: number
  anchorY: number
  /** Triangles : [x − anchorX, y − anchorY, altitude] à la suite, trois sommets par triangle. */
  triangles: Float32Array
  /** Emprises des dalles qui ont des bâtiments HD (Strasbourg). */
  tiles: HdTileFrame[]
  /** Maillage d'un seul tenant autour du point (Lille, Montpellier) : couvert jusqu'à ce rayon. */
  coverRadius?: number
  /** Maquette qui ne couvre qu'une partie de la ville (Clermont-Ferrand, Brest) : cases qui ont des bâtiments HD. */
  coverMask?: HdCoverMask
  /** Hauteurs sur l'ellipsoïde plutôt qu'altitudes : calées sur le sol à la construction (Lille). */
  alignToGround?: boolean
  /** Maillage de toute la surface : on n'en garde que les bâtiments, sur les emprises BD TOPO (Lille). */
  clipToFootprints?: boolean
}

/** Strasbourg : les OBJ sont exprimés en CC48 (EPSG:3948) moins ce décalage, en mètres ; z = altitude. */
export const HD_OFFSET_X = 2_035_000
export const HD_OFFSET_Y = 7_255_000
/** Côté d'une dalle de la maquette (m). Son nom donne son coin sud-ouest en millimètres CC48. */
export const HD_TILE_M = 409.6

export interface ZipEntry {
  name: string
  /** 0 = stocké, 8 = compressé (deflate). */
  method: number
  compressedSize: number
  /** Position de l'en-tête local dans l'archive. */
  localHeaderOffset: number
}

/**
 * Sommaire d'une archive zip à partir de sa fin (qui doit contenir le répertoire central entier).
 * Renvoie null si le répertoire central commence avant le morceau fourni : il faut lire plus loin.
 * tailStart = position dans l'archive du premier octet de `tail`.
 */
export function parseZipDirectory(tail: Uint8Array, tailStart: number): ZipEntry[] | null {
  const v = new DataView(tail.buffer, tail.byteOffset, tail.byteLength)
  let eocd = -1
  for (let i = tail.length - 22; i >= Math.max(0, tail.length - 66_000); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('Archive zip illisible (fin introuvable)')
  const size = v.getUint32(eocd + 12, true)
  const offset = v.getUint32(eocd + 16, true)
  let p = offset - tailStart
  if (p < 0) return null
  const end = p + size
  const dec = new TextDecoder()
  const out: ZipEntry[] = []
  while (p < end && v.getUint32(p, true) === 0x02014b50) {
    const nameLen = v.getUint16(p + 28, true)
    const extraLen = v.getUint16(p + 30, true)
    const commentLen = v.getUint16(p + 32, true)
    out.push({
      name: dec.decode(tail.subarray(p + 46, p + 46 + nameLen)),
      method: v.getUint16(p + 10, true),
      compressedSize: v.getUint32(p + 20, true),
      localHeaderOffset: v.getUint32(p + 42, true)
    })
    p += 46 + nameLen + extraLen + commentLen
  }
  return out
}

/** Données d'une entrée, à partir de son en-tête local (encore compressées si method = 8). */
export function entryData(local: Uint8Array, entry: ZipEntry): Uint8Array {
  const v = new DataView(local.buffer, local.byteOffset, local.byteLength)
  if (v.getUint32(0, true) !== 0x04034b50) throw new Error('Entrée zip illisible')
  const start = 30 + v.getUint16(26, true) + v.getUint16(28, true)
  return local.subarray(start, start + entry.compressedSize)
}

/**
 * Triangles d'un fichier OBJ : [x, y, z] à la suite, trois sommets par triangle, dans le repère du fichier.
 * Les faces à plus de trois sommets sont découpées en éventail.
 */
export function parseObjTriangles(text: string): Float32Array {
  const verts: number[] = []
  const tris: number[] = []
  for (const line of text.split('\n')) {
    if (line.startsWith('v ')) {
      const p = line.trim().split(/\s+/)
      verts.push(+p[1], +p[2], +p[3])
    } else if (line.startsWith('f ')) {
      const idx = line
        .trim()
        .split(/\s+/)
        .slice(1)
        .map((s) => {
          const k = parseInt(s, 10)
          return k < 0 ? verts.length / 3 + k : k - 1
        })
      for (let i = 1; i + 1 < idx.length; i++) {
        for (const k of [idx[0], idx[i], idx[i + 1]]) tris.push(verts[k * 3], verts[k * 3 + 1], verts[k * 3 + 2])
      }
    }
  }
  return Float32Array.from(tris)
}

/** Coin sud-ouest CC48 (m) d'une dalle à partir de son nom « 2049974400_7275240000 » (millimètres). */
export function tileOrigin(name: string): { x: number; y: number } {
  const [x, y] = name.split('_').map((s) => Number(s) / 1000)
  return { x, y }
}

/**
 * Emprise d'une dalle en Lambert 93 : coin p0 et vecteurs d'un mètre le long des côtés de la dalle
 * (transformation affine CC48 → Lambert 93). Données simples, transmissibles à une tâche de fond.
 */
export interface HdTileFrame {
  p0x: number
  p0y: number
  axx: number
  axy: number
  ayx: number
  ayy: number
}

/** Le point (Lambert 93) est-il dans l'une des dalles ? */
export function hdCovers(tiles: readonly HdTileFrame[], x: number, y: number): boolean {
  for (const t of tiles) {
    const det = t.axx * t.ayy - t.ayx * t.axy
    const rx = x - t.p0x
    const ry = y - t.p0y
    const u = (rx * t.ayy - ry * t.ayx) / det
    const v = (t.axx * ry - t.axy * rx) / det
    if (u >= 0 && u <= HD_TILE_M && v >= 0 && v <= HD_TILE_M) return true
  }
  return false
}

/**
 * Cases carrées (Lambert 93) qui ont des bâtiments HD : pour une maquette qui ne couvre qu'une partie
 * de la ville (Clermont-Ferrand, Brest), seuls les bâtiments reconstruits de ces cases sont remplacés.
 */
export interface HdCoverMask {
  x0: number
  y0: number
  cell: number
  cols: number
  rows: number
  bits: Uint8Array
}

/** Taille des cases du masque de couverture (m). */
export const COVER_CELL_M = 20

/**
 * Masque des cases touchées par les triangles ([x − ax, y − ay, z] à la suite) jusqu'à `reach` de
 * l'ancre, élargi d'une case : un bâtiment reconstruit dont le centre tombe juste à côté est remplacé.
 */
export function coverMaskFrom(t: ArrayLike<number>, ax: number, ay: number, reach: number, cell = COVER_CELL_M): HdCoverMask {
  const x0 = ax - reach - cell
  const y0 = ay - reach - cell
  const cols = Math.ceil((2 * (reach + cell)) / cell)
  const rows = cols
  const hit = new Uint8Array(cols * rows)
  for (let k = 0; k + 8 < t.length; k += 9) {
    const i = Math.floor((ax + (t[k] + t[k + 3] + t[k + 6]) / 3 - x0) / cell)
    const j = Math.floor((ay + (t[k + 1] + t[k + 4] + t[k + 7]) / 3 - y0) / cell)
    if (i >= 0 && i < cols && j >= 0 && j < rows) hit[j * cols + i] = 1
  }
  const bits = new Uint8Array(cols * rows)
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      if (!hit[j * cols + i]) continue
      for (let b = Math.max(0, j - 1); b <= Math.min(rows - 1, j + 1); b++) {
        for (let a = Math.max(0, i - 1); a <= Math.min(cols - 1, i + 1); a++) bits[b * cols + a] = 1
      }
    }
  }
  return { x0, y0, cell, cols, rows, bits }
}

/** Le point (Lambert 93) est-il dans une case du masque ? */
export function maskCovers(m: HdCoverMask, x: number, y: number): boolean {
  const i = Math.floor((x - m.x0) / m.cell)
  const j = Math.floor((y - m.y0) / m.cell)
  return i >= 0 && i < m.cols && j >= 0 && j < m.rows && m.bits[j * m.cols + i] === 1
}

/**
 * Couverture des bâtiments HD : cases du masque (Clermont-Ferrand, Brest), un cercle autour de l'ancre
 * (Lille, Montpellier) ou des dalles (Strasbourg). Seuls les bâtiments reconstruits couverts sont remplacés.
 */
export function hdCoverage(
  hd: Pick<HdData, 'anchorX' | 'anchorY' | 'tiles' | 'coverRadius' | 'coverMask'>
): (x: number, y: number) => boolean {
  const mask = hd.coverMask
  if (mask) return (x, y) => maskCovers(mask, x, y)
  const r = hd.coverRadius
  return r !== undefined ? (x, y) => Math.hypot(x - hd.anchorX, y - hd.anchorY) <= r : (x, y) => hdCovers(hd.tiles, x, y)
}
