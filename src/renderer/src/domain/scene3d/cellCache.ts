/**
 * Triangles rangés par cases carrées de 100 m (Lambert 93) : on ne garde en cache que les cases
 * affichées, pas les fichiers sources entiers. Sans réseau ni interface.
 *
 * Une case n'est complète que si elle a été lue en entier. Au bord du cercle lu, elle ne l'est qu'en
 * partie : elle garde alors le cercle lu, et ne resert que pour une vue dont le cercle tient dedans
 * (la même vue, ou un rayon plus petit au même endroit).
 */

export const CELL_M = 100

/** Clé d'une case : indices de colonne et de ligne (coin sud-ouest = i × 100 m, j × 100 m). */
export const cellKey = (i: number, j: number) => `${i}_${j}`

/** Cases qui touchent le cercle de rayon `reach` autour de (x, y). */
export function cellsAround(x: number, y: number, reach: number): string[] {
  const out: string[] = []
  for (let i = Math.floor((x - reach) / CELL_M); i <= Math.floor((x + reach) / CELL_M); i++) {
    for (let j = Math.floor((y - reach) / CELL_M); j <= Math.floor((y + reach) / CELL_M); j++) {
      // Point de la case le plus proche du centre.
      const cx = Math.max(i * CELL_M, Math.min(x, (i + 1) * CELL_M))
      const cy = Math.max(j * CELL_M, Math.min(y, (j + 1) * CELL_M))
      if (Math.hypot(cx - x, cy - y) <= reach) out.push(cellKey(i, j))
    }
  }
  return out
}

/**
 * Range des triangles ([x − ax, y − ay, z] à la suite) par case, d'après leur centre de gravité.
 * Dans chaque case, coordonnées relatives à son coin sud-ouest (flottants 32 bits précis au mm).
 */
export function splitByCell(t: ArrayLike<number>, ax: number, ay: number): Map<string, number[]> {
  const cells = new Map<string, number[]>()
  for (let k = 0; k + 8 < t.length; k += 9) {
    const cx = ax + (t[k] + t[k + 3] + t[k + 6]) / 3
    const cy = ay + (t[k + 1] + t[k + 4] + t[k + 7]) / 3
    const i = Math.floor(cx / CELL_M)
    const j = Math.floor(cy / CELL_M)
    const key = cellKey(i, j)
    let list = cells.get(key)
    if (!list) cells.set(key, (list = []))
    for (let v = k; v < k + 9; v += 3) list.push(ax + t[v] - i * CELL_M, ay + t[v + 1] - j * CELL_M, t[v + 2])
  }
  return cells
}

/**
 * Rassemble les triangles de cases ([clé, triangles relatifs à la case]) autour de l'ancre, en ne
 * gardant que ceux dont le centre est à moins de `reach` de (ax, ay).
 */
export function joinCells(cells: [string, Float32Array][], ax: number, ay: number, reach: number): Float32Array {
  const out: number[] = []
  for (const [key, t] of cells) {
    const [i, j] = key.split('_').map(Number)
    const ox = i * CELL_M - ax
    const oy = j * CELL_M - ay
    for (let k = 0; k + 8 < t.length; k += 9) {
      const cx = ox + (t[k] + t[k + 3] + t[k + 6]) / 3
      const cy = oy + (t[k + 1] + t[k + 4] + t[k + 7]) / 3
      if (Math.hypot(cx, cy) > reach) continue
      for (let v = k; v < k + 9; v += 3) out.push(ox + t[v], oy + t[v + 1], t[v + 2])
    }
  }
  return Float32Array.from(out)
}

/** Case en cache : triangles relatifs à son coin, et cercle lu (relatif au coin) si elle est partielle. */
export interface CachedCell {
  triangles: Float32Array
  /** null : case lue en entier. */
  partial: { x: number; y: number; r: number } | null
}

/** Case lue en entier si son coin le plus éloigné du centre est dans le cercle lu. */
export function cellComplete(key: string, x: number, y: number, r: number): boolean {
  const [i, j] = key.split('_').map(Number)
  const fx = Math.max(Math.abs(x - i * CELL_M), Math.abs(x - (i + 1) * CELL_M))
  const fy = Math.max(Math.abs(y - j * CELL_M), Math.abs(y - (j + 1) * CELL_M))
  return Math.hypot(fx, fy) <= r
}

/** Valeur mise en cache : [complète (1) ou non (0), x, y, r du cercle lu relatifs au coin, triangles…]. */
export function encodeCell(key: string, triangles: ArrayLike<number>, x: number, y: number, r: number): ArrayBuffer {
  const [i, j] = key.split('_').map(Number)
  const out = new Float32Array(4 + triangles.length)
  out.set([cellComplete(key, x, y, r) ? 1 : 0, x - i * CELL_M, y - j * CELL_M, r])
  out.set(triangles, 4)
  return out.buffer
}

export function decodeCell(key: string, buf: ArrayBuffer): CachedCell {
  const [i, j] = key.split('_').map(Number)
  const all = new Float32Array(buf)
  const triangles = all.subarray(4)
  if (all[0] === 1) return { triangles, partial: null }
  return { triangles, partial: { x: i * CELL_M + all[1], y: j * CELL_M + all[2], r: all[3] } }
}

/** La case en cache suffit-elle pour le cercle (x, y, r) ? Complète, ou lue pour un cercle qui le contient. */
export function cellServes(cell: CachedCell, x: number, y: number, r: number): boolean {
  const p = cell.partial
  return p === null || Math.hypot(x - p.x, y - p.y) + r <= p.r + 0.5
}
