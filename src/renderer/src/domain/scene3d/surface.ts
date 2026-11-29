/** Nature d'un point de la surface 3D, pour la couleur. */
export const SurfaceKind = {
  Ground: 0,
  Building: 1,
  Vegetation: 2,
  /** Volume BD TOPO de repli (pas de LiDAR à cet endroit). */
  Fallback: 3
} as const
