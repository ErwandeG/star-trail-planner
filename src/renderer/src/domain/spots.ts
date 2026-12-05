/**
 * Mes spots : lieux favoris, avec un nom, une note et, s'ils ont été enregistrés depuis la vue 3D,
 * le point de vue exact (visée, focale, cadrage, durée de pose, hauteur de l'œil). Aussi : les volumes 3D
 * téléchargés (avec leur décor), pour signaler les spots utilisables sans réseau.
 */
import { DURATION_MAX, DURATION_MIN, FOCAL_MAX_MM, FOCAL_MIN_MM, type FrameOrientation } from './optics'
import { isPlace, type Place, type PlaceKind } from './place'
import { DEFAULT_PREFERENCES, clampEyeHeight, clampReliefDistance, type ViewPreferences } from './preferences'
import { SCENE_RADII_M, type SceneRadius } from './scene3d/terrain'

/** Point de vue enregistré depuis la vue 3D. */
export interface SpotView {
  /** Visée (degrés) : azimut depuis le nord, hauteur au-dessus de l'horizon, rotation du cadre. */
  azimuth: number
  altitude: number
  roll: number
  focalMm: number
  orientation: FrameOrientation
  durationMin: number
  /** Hauteur de l'œil au-dessus du sol (m). */
  eyeHeight: number
}

export interface Spot {
  id: string
  name: string
  note: string
  lat: number
  lon: number
  kind: PlaceKind
  context?: string
  view?: SpotView
  /** Dernier enregistrement (ms depuis 1970). */
  savedAt: number
}

/** Réglages « Décor » de la vue 3D : ce que contiennent les volumes 3D téléchargés. */
export type Decor = Pick<ViewPreferences, 'radius' | 'showTrees' | 'hdBuildings' | 'reliefOn' | 'reliefDistanceM'>

export function decorOf(p: Decor): Decor {
  return { radius: p.radius, showTrees: p.showTrees, hdBuildings: p.hdBuildings, reliefOn: p.reliefOn, reliefDistanceM: p.reliefDistanceM }
}

/** Volumes 3D d'un lieu téléchargés dans le cache (carte, bâtiments, LiDAR, relief lointain). */
export interface PreparedZone {
  /** Marque des réponses du cache utilisées par ce téléchargement (voir cacheTagged). */
  id: string
  lat: number
  lon: number
  /** Réglages du décor choisis au téléchargement ; la vue 3D du spot les reprend. */
  decor: Decor
  /** Date du téléchargement (ms depuis 1970). */
  at: number
}

/** Deux points à moins de cette distance sont le même spot. */
export const SAME_SPOT_M = 10
/** Des volumes 3D téléchargés servent à un spot à moins de cette distance de leur centre. */
const PREPARED_REACH_M = 30
export const SPOT_NAME_MAX = 80
export const SPOT_NOTE_MAX = 1000
const PREPARED_MAX = 100

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))

/** Distance au sol entre deux points proches (m), assez précise à quelques kilomètres. */
export function distanceM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const k = Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180)
  return Math.hypot((lat2 - lat1) * 111_195, (lon2 - lon1) * 111_195 * k)
}

/** Spot le plus proche du point, s'il est à moins de SAME_SPOT_M. */
export function spotAt(spots: readonly Spot[], lat: number, lon: number): Spot | undefined {
  let best: Spot | undefined
  let bestD = SAME_SPOT_M
  for (const s of spots) {
    const d = distanceM(s.lat, s.lon, lat, lon)
    if (d <= bestD) {
      best = s
      bestD = d
    }
  }
  return best
}

/** Lieu de calcul correspondant au spot. */
export function spotPlace(s: Spot): Place {
  return { label: s.name, lat: s.lat, lon: s.lon, kind: s.kind, ...(s.context ? { context: s.context } : {}) }
}

function cleanName(name: string, fallback: string): string {
  const n = name.replace(/\s+/g, ' ').trim().slice(0, SPOT_NAME_MAX)
  return n || fallback
}

/** Nom libre parmi les spots : « Jaude », puis « Jaude 2 », « Jaude 3 »… */
function uniqueName(spots: readonly Spot[], name: string): string {
  const taken = new Set(spots.map((s) => s.name))
  if (!taken.has(name)) return name
  for (let k = 2; ; k++) {
    const n = `${name.slice(0, SPOT_NAME_MAX - 4)} ${k}`
    if (!taken.has(n)) return n
  }
}

/** Nouveau spot en tête de liste, même près d'un spot existant (nom rendu unique). */
export function addSpot(
  spots: readonly Spot[],
  place: Place,
  view: SpotView | undefined,
  now: number,
  newId: () => string
): { spots: Spot[]; spot: Spot } {
  const spot: Spot = {
    id: newId(),
    name: uniqueName(spots, cleanName(place.label, 'Spot')),
    note: '',
    lat: place.lat,
    lon: place.lon,
    kind: place.kind,
    ...(place.context ? { context: place.context } : {}),
    ...(view ? { view } : {}),
    savedAt: now
  }
  return { spots: [spot, ...spots], spot }
}

/**
 * Met à jour un spot : sa position devient exactement celle du lieu (où qu'il soit), et son point de vue
 * est remplacé s'il est fourni. Nom et note gardés.
 */
export function updateSpot(
  spots: readonly Spot[],
  id: string,
  place: Place,
  view: SpotView | undefined,
  now: number
): { spots: Spot[]; spot: Spot | undefined } {
  let spot: Spot | undefined
  const next = spots.map((s) => {
    if (s.id !== id) return s
    spot = { ...s, lat: place.lat, lon: place.lon, savedAt: now, ...(view ? { view } : {}) }
    return spot
  })
  return { spots: next, spot }
}

/**
 * Ajoute le lieu à Mes spots, ou met à jour le spot déjà là (à moins de SAME_SPOT_M) : sa position
 * devient exactement celle du lieu, et le point de vue est remplacé s'il est fourni. Nouveau spot en tête.
 */
export function saveSpot(
  spots: readonly Spot[],
  place: Place,
  view: SpotView | undefined,
  now: number,
  newId: () => string
): { spots: Spot[]; spot: Spot; added: boolean } {
  const existing = spotAt(spots, place.lat, place.lon)
  if (existing) {
    const r = updateSpot(spots, existing.id, place, view, now)
    return { spots: r.spots, spot: r.spot!, added: false }
  }
  return { ...addSpot(spots, place, view, now, newId), added: true }
}

/** Renomme un spot et change sa note ; un nom vide garde l'ancien. */
export function editSpot(spots: readonly Spot[], id: string, name: string, note: string): Spot[] {
  return spots.map((s) =>
    s.id === id ? { ...s, name: cleanName(name, s.name), note: note.trim().slice(0, SPOT_NOTE_MAX) } : s
  )
}

export function removeSpot(spots: readonly Spot[], id: string): Spot[] {
  return spots.filter((s) => s.id !== id)
}

/** Point de vue relu depuis le stockage, borné ; undefined s'il est abîmé. */
export function sanitizeView(raw: unknown): SpotView | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const v = raw as Record<string, unknown>
  const nums = [v.azimuth, v.altitude, v.roll, v.focalMm, v.durationMin, v.eyeHeight]
  if (!nums.every((n) => typeof n === 'number' && Number.isFinite(n))) return undefined
  if (v.orientation !== 'landscape' && v.orientation !== 'portrait') return undefined
  return {
    azimuth: ((((v.azimuth as number) % 360) + 540) % 360) - 180,
    altitude: clamp(v.altitude as number, -90, 90),
    roll: clamp(v.roll as number, -90, 90),
    focalMm: clamp(v.focalMm as number, FOCAL_MIN_MM, FOCAL_MAX_MM),
    orientation: v.orientation,
    durationMin: Math.round(clamp(v.durationMin as number, DURATION_MIN, DURATION_MAX)),
    eyeHeight: clampEyeHeight(v.eyeHeight as number)
  }
}

/** Spots relus depuis le stockage : les entrées abîmées ou hors de France sont ignorées. */
export function sanitizeSpots(raw: unknown): Spot[] {
  if (!Array.isArray(raw)) return []
  const out: Spot[] = []
  const ids = new Set<string>()
  for (const r of raw) {
    if (typeof r !== 'object' || r === null) continue
    const s = r as Record<string, unknown>
    if (typeof s.id !== 'string' || !s.id || ids.has(s.id)) continue
    if (typeof s.name !== 'string') continue
    const place = { label: s.name, lat: s.lat, lon: s.lon, kind: s.kind }
    if (!isPlace(place)) continue
    ids.add(s.id)
    const view = sanitizeView(s.view)
    out.push({
      id: s.id,
      name: cleanName(s.name, 'Spot'),
      note: typeof s.note === 'string' ? s.note.slice(0, SPOT_NOTE_MAX) : '',
      lat: place.lat,
      lon: place.lon,
      kind: place.kind,
      ...(typeof s.context === 'string' && s.context ? { context: s.context } : {}),
      ...(view ? { view } : {}),
      savedAt: typeof s.savedAt === 'number' && Number.isFinite(s.savedAt) ? s.savedAt : 0
    })
  }
  return out
}

/** Ajoute un téléchargement ; celui qui couvrait déjà ce point est remplacé. Les plus anciens partent. */
export function recordPrepared(zones: readonly PreparedZone[], zone: PreparedZone): PreparedZone[] {
  const others = zones.filter((z) => distanceM(z.lat, z.lon, zone.lat, zone.lon) > SAME_SPOT_M)
  return [zone, ...others].slice(0, PREPARED_MAX)
}

/** Tous les téléchargements qui couvrent le point. */
export function zonesAt(zones: readonly PreparedZone[], lat: number, lon: number): PreparedZone[] {
  return zones.filter((z) => distanceM(z.lat, z.lon, lat, lon) <= PREPARED_REACH_M)
}

/** Téléchargement le plus récent qui couvre le point, s'il y en a un. */
export function preparedAt(zones: readonly PreparedZone[], lat: number, lon: number): PreparedZone | undefined {
  let best: PreparedZone | undefined
  for (const z of zones) {
    if (distanceM(z.lat, z.lon, lat, lon) > PREPARED_REACH_M) continue
    if (!best || z.at > best.at) best = z
  }
  return best
}

const isRadius = (r: unknown): r is SceneRadius => (SCENE_RADII_M as readonly unknown[]).includes(r)

/** Décor relu depuis le stockage ; les anciens téléchargements n'ont que leur rayon. */
function sanitizeDecor(raw: unknown, oldRadius: unknown): Decor | undefined {
  const d = DEFAULT_PREFERENCES
  if (typeof raw !== 'object' || raw === null) {
    return isRadius(oldRadius) ? { ...decorOf(d), radius: oldRadius } : undefined
  }
  const v = raw as Record<string, unknown>
  if (!isRadius(v.radius)) return undefined
  const bool = (x: unknown, fallback: boolean) => (typeof x === 'boolean' ? x : fallback)
  return {
    radius: v.radius,
    showTrees: bool(v.showTrees, d.showTrees),
    hdBuildings: bool(v.hdBuildings, d.hdBuildings),
    reliefOn: bool(v.reliefOn, d.reliefOn),
    reliefDistanceM:
      typeof v.reliefDistanceM === 'number' && Number.isFinite(v.reliefDistanceM)
        ? clampReliefDistance(v.reliefDistanceM)
        : d.reliefDistanceM
  }
}

export function sanitizePrepared(raw: unknown): PreparedZone[] {
  if (!Array.isArray(raw)) return []
  const out: PreparedZone[] = []
  for (const r of raw) {
    if (typeof r !== 'object' || r === null) continue
    const z = r as Record<string, unknown>
    if (!isPlace({ label: '', lat: z.lat, lon: z.lon, kind: 'point' })) continue
    if (typeof z.at !== 'number' || !Number.isFinite(z.at)) continue
    const decor = sanitizeDecor(z.decor, z.radius)
    if (!decor) continue
    out.push({
      id: typeof z.id === 'string' && z.id ? z.id : `p${z.at}`,
      lat: z.lat as number,
      lon: z.lon as number,
      decor,
      at: z.at
    })
  }
  return out.slice(0, PREPARED_MAX)
}
