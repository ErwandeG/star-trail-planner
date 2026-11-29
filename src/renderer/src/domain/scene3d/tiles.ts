/**
 * Découpage du maillage en tuiles carrées (vue de dessus) pour que la carte graphique ignore celles
 * qui sont hors du champ de l'appareil. Les tuiles partagent les mêmes sommets : seuls les triangles
 * sont répartis, selon la position de leur centre.
 */
export interface Tile {
  indices: Uint32Array
  /** Sphère englobante des triangles de la tuile (repère de la scène). */
  center: [number, number, number]
  radius: number
}

/** Taille des tuiles (m) selon le rayon de la scène : une vingtaine de tuiles par côté au plus. */
export function tileSizeFor(radius: number): number {
  return Math.max(25, Math.ceil((2 * radius) / 16))
}

export function splitIntoTiles(positions: ArrayLike<number>, indices: ArrayLike<number>, size: number): Tile[] {
  const key = (t: number) => {
    const a = indices[t] * 3
    const b = indices[t + 1] * 3
    const c = indices[t + 2] * 3
    const x = (positions[a] + positions[b] + positions[c]) / 3
    const z = (positions[a + 2] + positions[b + 2] + positions[c + 2]) / 3
    return `${Math.floor(x / size)},${Math.floor(z / size)}`
  }
  // Deux passes : compter, puis remplir des tableaux à la bonne taille.
  const counts = new Map<string, number>()
  for (let t = 0; t < indices.length; t += 3) {
    const k = key(t)
    counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  const buckets = new Map<string, { idx: Uint32Array; n: number; min: number[]; max: number[] }>()
  for (const [k, n] of counts)
    buckets.set(k, { idx: new Uint32Array(n * 3), n: 0, min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] })
  for (let t = 0; t < indices.length; t += 3) {
    const b = buckets.get(key(t))!
    for (let k = 0; k < 3; k++) {
      const v = indices[t + k]
      b.idx[b.n++] = v
      for (let d = 0; d < 3; d++) {
        const p = positions[v * 3 + d]
        if (p < b.min[d]) b.min[d] = p
        if (p > b.max[d]) b.max[d] = p
      }
    }
  }
  return [...buckets.values()].map((b) => {
    const center: [number, number, number] = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2]
    const radius = Math.hypot(b.max[0] - center[0], b.max[1] - center[1], b.max[2] - center[2])
    return { indices: b.idx, center, radius }
  })
}
