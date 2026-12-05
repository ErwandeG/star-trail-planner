/**
 * Bâtiments HD de Clermont-Ferrand : maquette 3D 2024 du CRAIG (LoD2.2, photos aériennes de 2022,
 * Licence Ouverte 2.0), publiée en 3D Tiles en six parties. Elle couvre le centre et le sud de
 * Clermont-Ferrand, Montferrand et le nord, Chamalières, Cournon-d'Auvergne et Gerzat, pas toute la
 * métropole : seuls les bâtiments reconstruits des cases qui ont des bâtiments HD sont remplacés.
 * Chaque tuile existe en cinq niveaux qui ne diffèrent presque que par leurs textures : on lit le plus
 * léger dont la géométrie est complète. Le serveur envoie les en-têtes CORS : lisible aussi sur Android.
 */
import parts from '../data/clermont-parts.json'
import { coverMaskFrom } from '../domain/scene3d/hdModel'
import { boxDistance, selectBoxTiles, toEcef, type TileNode } from '../domain/scene3d/meshTiles'
import { fetchCached } from './cache'
import type { HdGeometry } from './hdService'
import { b3dmToLambert } from './meshService'

const BASE = 'https://3d.craig.fr/datasets/bati3d_aura/63_clermont_auvergne_metropole/'
/**
 * Erreur géométrique (m) du niveau lu : 47,4 m, celui qui ne garde que 5 % des textures mais toute la
 * géométrie (≈ 3 000 triangles par tuile, contre ≈ 3 150 au plus fin), cinq fois plus léger.
 */
const MAX_ERROR_M = 50
/** Hauteur (m, ellipsoïde) prise pour le point : la ville est entre 320 et 600 m d'altitude. */
const ORIGIN_H = 450

/** Boîte englobante de chaque partie, en ECEF (tirée de la racine de son tileset). */
const PARTS = parts as { part: number; box: number[] }[]

/** Parties de la maquette à moins de `reach` mètres du point. */
function clermontPartsNear(lat: number, lon: number, reach: number): number[] {
  const p = toEcef(lat, lon, ORIGIN_H)
  return PARTS.filter((q) => boxDistance(q.box, p) <= reach).map((q) => q.part)
}

/** La maquette couvre-t-elle une partie du cercle de rayon `reach` autour du point ? */
export function inClermont(lat: number, lon: number, reach: number): boolean {
  return clermontPartsNear(lat, lon, reach).length > 0
}

/** Bâtiments autour du point jusqu'au rayon (plus 60 m), ou null hors de la maquette. */
export async function loadClermontBuildings(
  lat: number,
  lon: number,
  radius: number,
  onProgress?: (done: number, total: number) => void
): Promise<HdGeometry | null> {
  const reach = radius + 60
  const near = clermontPartsNear(lat, lon, reach)
  if (near.length === 0) return null
  const origin = toEcef(lat, lon, ORIGIN_H)
  const roots = await Promise.all(
    near.map(async (part) => {
      const base = `${BASE}2024_building_part${part}/`
      const doc = JSON.parse(new TextDecoder().decode(await fetchCached(base + 'tileset.json'))) as { root: TileNode }
      return { base, root: doc.root }
    })
  )
  const tiles = roots.flatMap(({ base, root }) =>
    selectBoxTiles(root, origin, reach, MAX_ERROR_M).map((t) => ({ url: base + t.uri, matrix: t.matrix }))
  )
  if (tiles.length === 0) return null
  const { anchor, triangles } = await b3dmToLambert(tiles, lat, lon, origin, onProgress)
  if (triangles.length === 0) return null
  // Hauteurs : altitudes NGF portées telles quelles comme hauteurs sur l'ellipsoïde par la maquette.
  const coverMask = coverMaskFrom(triangles, anchor.x, anchor.y, reach)
  return {
    anchorX: anchor.x,
    anchorY: anchor.y,
    triangles,
    tiles: [],
    coverMask,
    tileCount: tiles.length
  }
}
