/**
 * Cache disque des réponses (IndexedDB) : une zone déjà chargée ne repart pas sur le réseau.
 * Taille bornée : au-delà de CACHE_LIMIT_BYTES, les réponses inutilisées depuis le plus longtemps
 * sont supprimées. Tout échec du cache est silencieux : on retombe sur le réseau.
 */
const DB_NAME = 'circumpolaire'
const STORE = 'responses'
/** Taille et dernière utilisation de chaque réponse, pour choisir quoi supprimer. */
const META = 'meta'
export const CACHE_LIMIT_BYTES = 1_000_000_000
/** Après un nettoyage, on redescend à 80 % de la limite pour ne pas nettoyer à chaque ajout. */
const CACHE_TARGET = 0.8

interface Meta {
  size: number
  /** Dernière utilisation (ms depuis 1970) ; 0 pour les réponses d'avant ce suivi. */
  t: number
  /** Téléchargements de volumes 3D qui se servent de cette réponse (voir cacheTagged). */
  z?: string[]
}

/** Téléchargements en cours : chaque réponse lue ou écrite pendant ce temps porte leur marque. */
const activeTags = new Set<string>()
/** Marques protégées (volumes 3D de Mes spots) : le nettoyage automatique n'y touche pas. */
let protectedTags: ReadonlySet<string> = new Set()

const isProtected = (m: Meta, keep: ReadonlySet<string>) => m.z?.some((t) => keep.has(t)) === true

/** Les réponses marquées de ces marques sont gardées par le nettoyage automatique. */
export function cacheProtect(tags: Iterable<string>): void {
  protectedTags = new Set(tags)
}

/** Marques d'une réponse, avec celles à ajouter ; undefined s'il n'y en a aucune. */
export function mergeTags(old: readonly string[] | undefined, add: readonly string[]): string[] | undefined {
  if (!add.length) return old?.length ? [...old] : undefined
  const all = new Set([...(old ?? []), ...add])
  return [...all]
}

/** Met à jour taille, dernière utilisation et marques d'une réponse, sans perdre ses marques. */
function touchMeta(meta: IDBObjectStore, key: string, size: number, tags: readonly string[]): void {
  const req = meta.get(key)
  req.onsuccess = () => {
    const z = mergeTags((req.result as Meta | undefined)?.z, tags)
    meta.put({ size, t: Date.now(), ...(z ? { z } : {}) } satisfies Meta, key)
  }
}

/**
 * Exécute fn en marquant toutes les réponses du cache qu'elle lit ou écrit avec `tag` : le poids
 * d'un téléchargement de volumes 3D se mesure ensuite avec cacheTagUsage, même si deux téléchargements
 * partagent des données, et il suit les suppressions du cache.
 */
export async function cacheTagged<T>(tag: string, fn: () => Promise<T>): Promise<T> {
  activeTags.add(tag)
  try {
    return await fn()
  } finally {
    activeTags.delete(tag)
  }
}

/**
 * Retire les marques `tags` du cache et supprime les réponses dont plus aucun téléchargement de `keep`
 * ne se sert (une réponse partagée avec un autre téléchargement reste). Renvoie les octets libérés.
 */
export async function cacheUntag(tags: ReadonlySet<string>, keep: ReadonlySet<string>): Promise<number> {
  const db = await openDb()
  if (!db) return 0
  return new Promise((resolve) => {
    let freed = 0
    try {
      const tx = db.transaction([STORE, META], 'readwrite')
      const store = tx.objectStore(STORE)
      tx.objectStore(META).openCursor().onsuccess = (ev) => {
        const cur = (ev.target as IDBRequest<IDBCursorWithValue | null>).result
        if (!cur) return
        const m = cur.value as Meta
        if (m.z?.some((z) => tags.has(z))) {
          const z = m.z.filter((t) => !tags.has(t))
          if (z.some((t) => keep.has(t))) {
            cur.update({ ...m, z } satisfies Meta)
          } else {
            freed += m.size
            store.delete(cur.primaryKey)
            cur.delete()
          }
        }
        cur.continue()
      }
      tx.oncomplete = () => resolve(freed)
      tx.onerror = () => resolve(freed)
    } catch {
      resolve(freed)
    }
  })
}

/**
 * Place occupée par les réponses marquées : `total` compte une fois chaque réponse portant au moins
 * une des marques, `byTag` la place de chaque marque. null si le cache est indisponible.
 */
export async function cacheTagUsage(
  tags: ReadonlySet<string>
): Promise<{ total: number; byTag: Map<string, number> } | null> {
  const db = await openDb()
  if (!db) return null
  return new Promise((resolve) => {
    let total = 0
    const byTag = new Map<string, number>()
    try {
      const req = db.transaction(META, 'readonly').objectStore(META).openCursor()
      req.onsuccess = () => {
        const cur = req.result
        if (!cur) return resolve({ total, byTag })
        const m = cur.value as Meta
        let counted = false
        for (const z of m.z ?? []) {
          if (!tags.has(z)) continue
          byTag.set(z, (byTag.get(z) ?? 0) + m.size)
          if (!counted) total += m.size
          counted = true
        }
        cur.continue()
      }
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

let dbPromise: Promise<IDBDatabase | null> | null = null

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 2)
      req.onupgradeneeded = (e) => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE)
        if (!db.objectStoreNames.contains(META)) {
          const meta = db.createObjectStore(META)
          meta.createIndex('t', 't')
          // Réponses déjà en cache (version 1) : comptées, et premières à partir si besoin.
          if (e.oldVersion >= 1) {
            const tx = req.transaction!
            tx.objectStore(STORE).openCursor().onsuccess = (ev) => {
              const cur = (ev.target as IDBRequest<IDBCursorWithValue | null>).result
              if (!cur) return
              const size = cur.value instanceof ArrayBuffer ? cur.value.byteLength : 0
              tx.objectStore(META).put({ size, t: 0 } satisfies Meta, cur.key)
              cur.continue()
            }
          }
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbPromise
}

export async function cacheGet(key: string): Promise<ArrayBuffer | null> {
  const tags = [...activeTags] // relevées avant toute attente : le téléchargement peut finir entre-temps
  const db = await openDb()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE, META], 'readwrite')
      const req = tx.objectStore(STORE).get(key)
      req.onsuccess = () => {
        const value = req.result instanceof ArrayBuffer ? req.result : null
        // Utilisée à l'instant : elle passe en dernier dans l'ordre de suppression.
        if (value) touchMeta(tx.objectStore(META), key, value.byteLength, tags)
        resolve(value)
      }
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export async function cachePut(key: string, value: ArrayBuffer): Promise<void> {
  const tags = [...activeTags]
  const db = await openDb()
  if (!db) return
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([STORE, META], 'readwrite')
      tx.objectStore(STORE).put(value, key)
      touchMeta(tx.objectStore(META), key, value.byteLength, tags)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
  scheduleTrim()
}

/** Supprime toutes les entrées dont la clé commence par `prefix` (anciens formats d'une donnée). */
export async function cacheDeletePrefix(prefix: string): Promise<void> {
  const db = await openDb()
  if (!db) return
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([STORE, META], 'readwrite')
      const keys = IDBKeyRange.bound(prefix, prefix + '￿')
      tx.objectStore(STORE).delete(keys)
      tx.objectStore(META).delete(keys)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

let trimTimer: ReturnType<typeof setTimeout> | undefined
function scheduleTrim(): void {
  clearTimeout(trimTimer)
  trimTimer = setTimeout(() => void trimCache(), 2000)
}

/** Supprime les réponses les moins récemment utilisées tant que le cache dépasse la limite. */
export async function trimCache(limit = CACHE_LIMIT_BYTES): Promise<void> {
  const { bytes } = await cacheStats()
  if (bytes <= limit) return
  const db = await openDb()
  if (!db) return
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([STORE, META], 'readwrite')
      let total = bytes
      tx.objectStore(META).index('t').openCursor().onsuccess = (ev) => {
        const cur = (ev.target as IDBRequest<IDBCursorWithValue | null>).result
        if (!cur || total <= limit * CACHE_TARGET) return
        if (isProtected(cur.value as Meta, protectedTags)) return cur.continue() // volumes 3D d'un spot
        total -= (cur.value as Meta).size
        tx.objectStore(STORE).delete(cur.primaryKey)
        cur.delete()
        cur.continue()
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    } catch {
      resolve()
    }
  })
}

/** Taille totale du cache (octets) et nombre de réponses. */
export async function cacheStats(): Promise<{ bytes: number; entries: number }> {
  const db = await openDb()
  if (!db) return { bytes: 0, entries: 0 }
  return new Promise((resolve) => {
    let bytes = 0
    let entries = 0
    try {
      const req = db.transaction(META, 'readonly').objectStore(META).openCursor()
      req.onsuccess = () => {
        const cur = req.result
        if (!cur) return resolve({ bytes, entries })
        bytes += (cur.value as Meta).size
        entries++
        cur.continue()
      }
      req.onerror = () => resolve({ bytes, entries })
    } catch {
      resolve({ bytes, entries })
    }
  })
}

/** Vide le cache, sauf les réponses marquées de `keep` (volumes 3D de Mes spots). Renvoie les octets libérés. */
export async function cacheClearExcept(keep: ReadonlySet<string>): Promise<number> {
  const db = await openDb()
  if (!db) return 0
  return new Promise((resolve) => {
    let freed = 0
    try {
      const tx = db.transaction([STORE, META], 'readwrite')
      const store = tx.objectStore(STORE)
      tx.objectStore(META).openCursor().onsuccess = (ev) => {
        const cur = (ev.target as IDBRequest<IDBCursorWithValue | null>).result
        if (!cur) return
        const m = cur.value as Meta
        if (!isProtected(m, keep)) {
          freed += m.size
          store.delete(cur.primaryKey)
          cur.delete()
        }
        cur.continue()
      }
      tx.oncomplete = () => resolve(freed)
      tx.onerror = () => resolve(freed)
    } catch {
      resolve(freed)
    }
  })
}

/** Réponse d'erreur du serveur (code HTTP). */
export class HttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`)
  }
}

/** Serveur surchargé ou en panne passagère : cela vaut la peine de réessayer. */
const TRANSIENT = new Set([429, 500, 502, 503, 504])
/** Attentes avant chaque nouvel essai. */
const RETRY_DELAYS_MS = [1500, 4000]

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Avancement d'un téléchargement : octets reçus et taille totale (0 si inconnue). */
export type ByteProgress = (loaded: number, total: number) => void

async function fetchOnce(url: string, timeoutMs: number, onProgress?: ByteProgress, expected = 0): Promise<ArrayBuffer> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: controller.signal })
    if (!res.ok) throw new HttpError(res.status)
    if (!onProgress || !res.body) return await res.arrayBuffer()
    // Lecture morceau par morceau pour suivre l'avancement.
    const total = Number(res.headers.get('content-length')) || expected
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let loaded = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      loaded += value.length
      onProgress(loaded, total)
    }
    const out = new Uint8Array(loaded)
    let o = 0
    for (const c of chunks) {
      out.set(c, o)
      o += c.length
    }
    return out.buffer
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Télécharge une ressource binaire, en passant par le cache.
 * Les pannes passagères (erreur 5xx, coupure réseau) sont réessayées deux fois ;
 * un délai dépassé ne l'est pas (le serveur est trop lent, réessayer doublerait l'attente).
 * onProgress suit les octets reçus (`expected` : taille attendue si le serveur ne la donne pas).
 */
export async function fetchCached(
  url: string,
  timeoutMs = 30_000,
  onProgress?: ByteProgress,
  expected = 0
): Promise<ArrayBuffer> {
  const hit = await cacheGet(url)
  if (hit) {
    onProgress?.(hit.byteLength, hit.byteLength)
    return hit
  }
  for (let attempt = 0; ; attempt++) {
    try {
      const buf = await fetchOnce(url, timeoutMs, onProgress, expected)
      void cachePut(url, buf)
      return buf
    } catch (e) {
      const transient = (e instanceof HttpError && TRANSIENT.has(e.status)) || e instanceof TypeError
      if (!transient || attempt >= RETRY_DELAYS_MS.length) throw e
      await sleep(RETRY_DELAYS_MS[attempt])
    }
  }
}

/** Message d'erreur compréhensible pour un chargement depuis l'IGN. */
export function describeFetchError(e: unknown, what: string): string {
  if (e instanceof HttpError && e.status >= 500) {
    return (
      `${what} : le service de l’IGN ne répond pas pour l’instant (erreur ${e.status}). ` +
      'Réessayez dans quelques minutes ; les lieux déjà consultés restent disponibles.'
    )
  }
  if (e instanceof TypeError || (e instanceof DOMException && e.name === 'AbortError')) {
    return `${what} : pas de connexion aux services de l’IGN.`
  }
  return `${what} : ${(e as Error).message}`
}
