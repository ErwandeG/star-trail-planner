/**
 * Tuiles du Plan IGN : adresse et liste des tuiles autour d'un point (préparation hors ligne).
 * Les tuiles passent par le cache disque (voir ui/map.ts) : une zone vue reste lisible sans réseau.
 */

/** Plan IGN v2, servi par la Géoplateforme en WMTS (gratuit, sans clé). */
export const PLAN_IGN_URL =
  'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0' +
  '&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&TILEMATRIXSET=PM' +
  '&FORMAT=image/png&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}'

export function tileUrl(z: number, x: number, y: number): string {
  return PLAN_IGN_URL.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y))
}

/** Tuile (Web Mercator) qui contient le point. */
export function tileOf(lat: number, lon: number, z: number): { x: number; y: number } {
  const n = 2 ** z
  const r = (lat * Math.PI) / 180
  return {
    x: Math.floor(((lon + 180) / 360) * n),
    y: Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)
  }
}

/**
 * Tuiles à garder pour se repérer autour d'un point sans réseau : de la vue d'ensemble (zoom 11) au
 * détail de la rue (zoom 18), sur un carré de plus en plus large en tuiles (environ 1 km au zoom 18).
 */
export const OFFLINE_TILE_SPAN: Record<number, number> = { 11: 1, 12: 1, 13: 1, 14: 1, 15: 2, 16: 2, 17: 3, 18: 4 }

export function tileUrlsAround(lat: number, lon: number): string[] {
  const urls: string[] = []
  for (const [zs, span] of Object.entries(OFFLINE_TILE_SPAN)) {
    const z = Number(zs)
    const c = tileOf(lat, lon, z)
    for (let dx = -span; dx <= span; dx++) for (let dy = -span; dy <= span; dy++) urls.push(tileUrl(z, c.x + dx, c.y + dy))
  }
  return urls
}
