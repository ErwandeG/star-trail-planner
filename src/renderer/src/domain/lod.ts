/**
 * Simplification selon la distance : tolérance ajoutée par mètre de distance à l'œil.
 * 1 mm/m, soit 5 cm à 50 m et 50 cm à 500 m : un angle d'environ 0,06°, de l'ordre du pixel à l'écran.
 */
export const TOLERANCE_PER_M = 0.001
