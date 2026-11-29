/**
 * Simplification d'une grille de hauteurs par quadtree équilibré.
 *
 * Les zones planes (à une tolérance près) sont regroupées en blocs carrés alignés de 2, 4, 8… cases.
 * Deux blocs voisins diffèrent au plus d'un facteur 2 (équilibrage) : un bloc ajoute alors le milieu
 * de chaque côté qui touche des blocs plus fins, et les arêtes coïncident exactement de part et
 * d'autre. Pas de jonction en T, donc pas de fissure. Un bloc entouré de blocs de même taille ne
 * coûte que 2 triangles, quelle que soit sa taille.
 */

export interface QuadGrid {
  /** Nombre de cases (les sommets vont de 0 à rows et de 0 à cols). */
  rows: number
  cols: number
  /** Hauteur au sommet (r, c). */
  height(r: number, c: number): number
  /** Case simplifiable (sinon elle reste à part, construite par emitCell). */
  cellOk(r: number, c: number): boolean
  /** Écart toléré au plan des deux triangles du bloc (m), éventuellement selon le bloc (distance à l'œil). */
  tolerance: number | ((r: number, c: number, size: number) => number)
  /** Taille maximale d'un bloc, puissance de 2. */
  maxSize: number
  /**
   * Taille de bloc acceptée même si le bloc n'est pas plan (niveau de détail au loin : la grille est
   * alors simplement sous-échantillonnée). 1 par défaut.
   */
  forcedSize?: (r: number, c: number) => number
}

/** Niveau (log2 de la taille du bloc) de chaque case. */
export function quadLevels(g: QuadGrid): Uint8Array {
  const { rows, cols } = g
  const levels = new Uint8Array(rows * cols)
  // Sommes cumulées des cases simplifiables : test d'un bloc entier en temps constant.
  const sum = new Int32Array((rows + 1) * (cols + 1))
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      sum[(r + 1) * (cols + 1) + c + 1] =
        (g.cellOk(r, c) ? 1 : 0) + sum[r * (cols + 1) + c + 1] + sum[(r + 1) * (cols + 1) + c] - sum[r * (cols + 1) + c]
  const allOk = (r: number, c: number, s: number) =>
    sum[(r + s) * (cols + 1) + c + s] - sum[r * (cols + 1) + c + s] - sum[(r + s) * (cols + 1) + c] + sum[r * (cols + 1) + c] ===
    s * s
  const planar = (r0: number, c0: number, s: number): boolean => {
    const tol = typeof g.tolerance === 'number' ? g.tolerance : g.tolerance(r0, c0, s)
    const hA = g.height(r0, c0)
    const hB = g.height(r0, c0 + s)
    const hC = g.height(r0 + s, c0)
    const hD = g.height(r0 + s, c0 + s)
    for (let r = r0; r <= r0 + s; r++)
      for (let c = c0; c <= c0 + s; c++) {
        const u = (c - c0) / s
        const v = (r - r0) / s
        const p = u + v <= 1 ? hA + u * (hB - hA) + v * (hC - hA) : hD + (1 - u) * (hC - hD) + (1 - v) * (hB - hD)
        if (!(Math.abs(g.height(r, c) - p) <= tol)) return false
      }
    return true
  }
  const setLevel = (r0: number, c0: number, s: number, level: number) => {
    for (let r = r0; r < r0 + s; r++) levels.fill(level, r * cols + c0, r * cols + c0 + s)
  }
  const decide = (r: number, c: number, s: number, level: number): void => {
    if (r >= rows || c >= cols) return
    if (
      s > 1 &&
      r + s <= rows &&
      c + s <= cols &&
      allOk(r, c, s) &&
      (s <= (g.forcedSize?.(r + s / 2, c + s / 2) ?? 1) || planar(r, c, s))
    ) {
      setLevel(r, c, s, level)
      return
    }
    if (s === 1) return // niveau 0 par défaut
    const h = s / 2
    decide(r, c, h, level - 1)
    decide(r, c + h, h, level - 1)
    decide(r + h, c, h, level - 1)
    decide(r + h, c + h, h, level - 1)
  }
  const top = Math.round(Math.log2(g.maxSize))
  for (let r = 0; r < rows; r += g.maxSize) for (let c = 0; c < cols; c += g.maxSize) decide(r, c, g.maxSize, top)

  // Équilibrage : un bloc deux fois (ou plus) plus grand qu'un voisin est coupé en quatre.
  const at = (r: number, c: number) => levels[r * cols + c]
  for (let changed = true; changed; ) {
    changed = false
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const l = at(r, c)
        if (l === 0) continue
        const s = 1 << l
        if (r % s !== 0 || c % s !== 0) continue
        let split = false
        for (let k = 0; k < s && !split; k++) {
          if (r > 0 && at(r - 1, c + k) < l - 1) split = true
          else if (r + s < rows && at(r + s, c + k) < l - 1) split = true
          else if (c > 0 && at(r + k, c - 1) < l - 1) split = true
          else if (c + s < cols && at(r + k, c + s) < l - 1) split = true
        }
        if (split) {
          setLevel(r, c, s, l - 1)
          changed = true
        }
      }
  }
  return levels
}

/**
 * Triangule la grille : les blocs simplifiés directement (indices poussés dans `out`), les cases
 * restantes par emitCell. Orientation : (NO, SO, NE) et (NE, SO, SE), comme une case pleine.
 */
export function quadTriangulate(
  g: QuadGrid,
  levels: Uint8Array,
  vertex: (r: number, c: number) => number,
  emitCell: (r: number, c: number) => void,
  out: { push(...v: number[]): unknown },
  /** Bloc entièrement caché (sous un bâtiment) : aucun triangle. */
  hidden?: (r: number, c: number, size: number) => boolean
): void {
  const { rows, cols } = g
  const at = (r: number, c: number) => levels[r * cols + c]
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const l = at(r, c)
      if (l === 0) {
        if (!hidden?.(r, c, 1)) emitCell(r, c)
        continue
      }
      const s = 1 << l
      if (r % s !== 0 || c % s !== 0) continue
      if (hidden?.(r, c, s)) continue
      const finer = [
        r > 0 && at(r - 1, c) < l, // nord
        c + s < cols && at(r, c + s) < l, // est
        r + s < rows && at(r + s, c) < l, // sud
        c > 0 && at(r, c - 1) < l // ouest
      ]
      const nw = vertex(r, c)
      const ne = vertex(r, c + s)
      const se = vertex(r + s, c + s)
      const sw = vertex(r + s, c)
      if (!finer.some(Boolean)) {
        out.push(nw, sw, ne, ne, sw, se)
        continue
      }
      // Éventail depuis le centre, avec le milieu des côtés qui touchent des blocs plus fins.
      const h = s / 2
      const ring = [nw]
      if (finer[0]) ring.push(vertex(r, c + h))
      ring.push(ne)
      if (finer[1]) ring.push(vertex(r + h, c + s))
      ring.push(se)
      if (finer[2]) ring.push(vertex(r + s, c + h))
      ring.push(sw)
      if (finer[3]) ring.push(vertex(r + h, c))
      const center = vertex(r + h, c + h)
      for (let k = 0; k < ring.length; k++) out.push(center, ring[(k + 1) % ring.length], ring[k])
    }
}
