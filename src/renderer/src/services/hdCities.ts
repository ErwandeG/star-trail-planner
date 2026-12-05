/**
 * Aiguillage des bâtiments HD : quelle maquette lire selon le lieu. Chaque ville a son service et son
 * test « le point est-il dans la maquette ? » ; Strasbourg vient en dernier, son catalogue répond null
 * hors de l'Eurométropole.
 */
import { inBrest, loadBrestBuildings } from './brestService'
import { inClermont, loadClermontBuildings } from './clermontService'
import type { HdLoader } from './hdService'
import { inLille, loadLilleBuildings } from './meshService'
import { inMontpellier, loadMontpellierBuildings } from './montpellierService'
import { loadStrasbourgBuildings } from './strasbourgService'

/** Pas de bâtiments HD ici : les bâtiments reconstruits restent. */
const none: HdLoader = async () => null

/**
 * Source des bâtiments HD pour le cercle de rayon `radius` autour du point. Montpellier et Brest ne sont
 * lisibles que si l'appli peut lire des serveurs sans CORS (ordinateur) ; sinon, aucune maquette.
 */
export function hdLoader(lat: number, lon: number, radius: number, readsWithoutCors: boolean): HdLoader {
  const reach = radius + 60
  if (inLille(lat, lon)) return loadLilleBuildings
  if (inClermont(lat, lon, reach)) return loadClermontBuildings
  if (inBrest(lat, lon)) return readsWithoutCors ? loadBrestBuildings : none
  if (inMontpellier(lat, lon, reach)) return readsWithoutCors ? loadMontpellierBuildings : none
  return loadStrasbourgBuildings
}
