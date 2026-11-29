/**
 * Niveau de détail selon la distance à l'œil.
 *
 * Deux leviers : une tolérance de simplification qui croît avec la distance, et au-delà d'une
 * distance « lointaine », une grille simplement plus espacée (blocs imposés, bâtiments sur une grille
 * deux fois plus grossière).
 */

/**
 * Tolérance ajoutée par mètre de distance à l'œil.
 * 1 mm/m, soit 5 cm à 50 m et 50 cm à 500 m : un angle d'environ 0,06°, de l'ordre du pixel à l'écran.
 */
export const TOLERANCE_PER_M = 0.001

/**
 * Distance (m) au-delà de laquelle la scène est construite plus grossièrement : 40 % du rayon,
 * soit 200 m pour un rayon de 500 m ; jamais en deçà de 80 m.
 */
export function lodFarFrom(radius: number): number {
  return Math.max(80, radius * 0.4)
}

/** Taille de bloc imposée (cases) à cette distance : 1 en deçà de `far`, 2 au-delà, 4 au-delà de 2 × far. */
export function lodBlockSize(distance: number, far: number): number {
  return distance > 2 * far ? 4 : distance > far ? 2 : 1
}
