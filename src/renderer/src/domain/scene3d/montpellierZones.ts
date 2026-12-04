/**
 * Zones de la maquette 3D 2020 de Montpellier Méditerranée Métropole : l'archive en compte 15
 * (« Batch0 » à « Batch14 »), chacune un fichier CityGML. Contours en Lambert 93 tirés de l'index
 * fourni avec l'archive (bati_2020_Batchs.shp), simplifiés à 40 m près (data/montpellier-zones.json).
 */
import zones from '../../data/montpellier-zones.json'

/** Contours de chaque zone, par numéro de zone : anneaux [x, y] en Lambert 93. */
export const MONTPELLIER_ZONES = zones as number[][][][]

function inside(x: number, y: number, ring: number[][]): boolean {
  let c = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x1, y1] = ring[i]
    const [x2, y2] = ring[j]
    if (y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) c = !c
  }
  return c
}

function distanceToRing(x: number, y: number, ring: number[][]): number {
  let best = Infinity
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x1, y1] = ring[j]
    const [x2, y2] = ring[i]
    const dx = x2 - x1
    const dy = y2 - y1
    const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1)))
    best = Math.min(best, Math.hypot(x - x1 - t * dx, y - y1 - t * dy))
  }
  return best
}

/** Le point (Lambert 93) est-il dans la zone ? */
export function inZone(zone: number, x: number, y: number): boolean {
  return MONTPELLIER_ZONES[zone].some((r) => inside(x, y, r))
}

/**
 * Zones à charger pour un cercle de rayon `reach` autour du point (Lambert 93). La « zone pilote » (0)
 * n'est retenue que si le point n'est dans aucune autre : elle recoupe la zone Est.
 */
export function zonesNear(x: number, y: number, reach: number): number[] {
  const near = MONTPELLIER_ZONES.map((_, k) => k).filter((k) =>
    MONTPELLIER_ZONES[k].some((r) => inside(x, y, r) || distanceToRing(x, y, r) <= reach)
  )
  return near.length > 1 ? near.filter((k) => k !== 0) : near
}
