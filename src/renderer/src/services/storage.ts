import { DEFAULT_PLACE, isPlace, type Place } from '../domain/place'
import { DEFAULT_PREFERENCES, sanitizePreferences, type ViewPreferences } from '../domain/preferences'
import { sanitizePrepared, sanitizeSpots, type PreparedZone, type Spot } from '../domain/spots'

const LAST_PLACE_KEY = 'circumpolaire.lastPlace'

/** Stockage minimal, injectable pour les tests. */
export interface KeyValueStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function defaultStore(): KeyValueStore | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/** Dernier lieu choisi, ou Strasbourg si rien de valide n'est mémorisé. */
export function loadLastPlace(store: KeyValueStore | null = defaultStore()): Place {
  if (!store) return DEFAULT_PLACE
  try {
    const raw = store.getItem(LAST_PLACE_KEY)
    if (!raw) return DEFAULT_PLACE
    const parsed: unknown = JSON.parse(raw)
    return isPlace(parsed) ? parsed : DEFAULT_PLACE
  } catch {
    return DEFAULT_PLACE
  }
}

export function saveLastPlace(place: Place, store: KeyValueStore | null = defaultStore()): void {
  if (!store) return
  try {
    store.setItem(LAST_PLACE_KEY, JSON.stringify(place))
  } catch {
    // Stockage indisponible : on garde simplement le lieu pour cette session.
  }
}

const PREFS_KEY = 'circumpolaire.viewPreferences'

/** Réglages de la vue du ciel, ou les valeurs par défaut. */
export function loadPreferences(store: KeyValueStore | null = defaultStore()): ViewPreferences {
  if (!store) return DEFAULT_PREFERENCES
  try {
    const raw = store.getItem(PREFS_KEY)
    return raw ? sanitizePreferences(JSON.parse(raw)) : DEFAULT_PREFERENCES
  } catch {
    return DEFAULT_PREFERENCES
  }
}

export function savePreferences(prefs: ViewPreferences, store: KeyValueStore | null = defaultStore()): void {
  if (!store) return
  try {
    store.setItem(PREFS_KEY, JSON.stringify(prefs))
  } catch {
    // Stockage indisponible : les réglages valent pour cette session seulement.
  }
}

/** Liste JSON relue et validée ; vide si absente ou abîmée. */
function loadList<T>(key: string, sanitize: (raw: unknown) => T[], store: KeyValueStore | null): T[] {
  if (!store) return []
  try {
    const raw = store.getItem(key)
    return raw ? sanitize(JSON.parse(raw)) : []
  } catch {
    return []
  }
}

function saveList<T>(key: string, list: readonly T[], store: KeyValueStore | null): void {
  if (!store) return
  try {
    store.setItem(key, JSON.stringify(list))
  } catch {
    // Stockage indisponible : la liste vaut pour cette session seulement.
  }
}

const SPOTS_KEY = 'circumpolaire.spots'
const PREPARED_KEY = 'circumpolaire.preparedZones'

/** Mes spots, du plus récemment ajouté au plus ancien. */
export function loadSpots(store: KeyValueStore | null = defaultStore()): Spot[] {
  return loadList(SPOTS_KEY, sanitizeSpots, store)
}

export function saveSpots(spots: readonly Spot[], store: KeyValueStore | null = defaultStore()): void {
  saveList(SPOTS_KEY, spots, store)
}

/** Volumes 3D téléchargés (lieu, décor, marque dans le cache), du plus récent au plus ancien. */
export function loadPreparedZones(store: KeyValueStore | null = defaultStore()): PreparedZone[] {
  return loadList(PREPARED_KEY, sanitizePrepared, store)
}

export function savePreparedZones(zones: readonly PreparedZone[], store: KeyValueStore | null = defaultStore()): void {
  saveList(PREPARED_KEY, zones, store)
}
