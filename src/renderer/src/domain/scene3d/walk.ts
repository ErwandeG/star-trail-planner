/**
 * Marche dans une scène chargée : altitude du sol, façades infranchissables, position de l'œil.
 */
import type { Building } from '../geo/buildings'
import { contains } from '../geo/buildings'
import { toLambert93 } from '../geo/lambert93'
import { toLocal, type LocalFrame } from '../geo/local'
import { sampleGrid, type ElevationGrid } from './elevationGrid'

export const EYE_HEIGHT_M = 1.7
/** Hauteur d'œil réglable, du ras du sol à un point haut (toit, colline). */
export const EYE_HEIGHT_MIN_M = 0.2
export const EYE_HEIGHT_MAX_M = 100

/**
 * Ce qu'il faut pour marcher dans une scène chargée : sol (MNT) et emprises de bâtiments.
 * Origine du repère = point d'où la scène a été chargée.
 */
export interface WalkContext {
  frame: LocalFrame
  eyeAltitude: number
  mnt: ElevationGrid
  /** Surface (toits) : au-dessus d'un toit, on peut passer au-dessus du bâtiment. */
  mns: ElevationGrid
  buildings: readonly Building[]
}

/** Altitude du sol (m) en un point, NaN hors de la zone chargée ou sans donnée. */
export function groundAt(ctx: WalkContext, lat: number, lon: number): number {
  const p = toLambert93(lat, lon)
  const g = ctx.mnt
  const inside =
    p.x >= g.minX && p.x <= g.minX + g.cols * g.res && p.y <= g.maxY && p.y >= g.maxY - g.rows * g.res
  return inside ? sampleGrid(g, p.x, p.y) : Number.NaN
}

/**
 * Vrai si l'œil entrerait dans un bâtiment : on ne traverse pas les façades.
 * Un œil placé plus haut que le toit (au moins 0,5 m au-dessus) passe au-dessus du bâtiment.
 */
export function isBlocked(ctx: WalkContext, lat: number, lon: number, eyeHeight: number = EYE_HEIGHT_M): boolean {
  const p = toLambert93(lat, lon)
  if (!ctx.buildings.some((b) => contains(b, p.x, p.y))) return false
  const ground = groundAt(ctx, lat, lon)
  const roof = sampleGrid(ctx.mns, p.x, p.y)
  if (Number.isNaN(ground) || Number.isNaN(roof)) return true
  return ground + eyeHeight < roof + 0.5
}

/**
 * Position de l'œil dans le repère de la scène (x = Est, y = haut, z = Sud),
 * à la hauteur d'œil choisie au-dessus du sol du point où l'on se trouve.
 */
export function eyePosition(
  ctx: WalkContext,
  lat: number,
  lon: number,
  lastGround: number,
  eyeHeight: number = EYE_HEIGHT_M
): { x: number; y: number; z: number; ground: number } {
  const local = toLocal(ctx.frame, lat, lon)
  const g = groundAt(ctx, lat, lon)
  const ground = Number.isNaN(g) ? lastGround : g
  return { x: local.e, y: ground + eyeHeight - ctx.eyeAltitude, z: -local.n, ground }
}
