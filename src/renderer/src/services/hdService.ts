/**
 * Bâtiments HD : ce que partagent les services des villes (strasbourgService, meshService pour Lille,
 * clermontService, brestService, montpellierService) : forme du résultat, avancement, lecture partielle
 * de fichiers distants et d'archives zip d'OBJ.
 */
import { entryData, parseObjTriangles, parseZipDirectory, type HdData, type ZipEntry } from '../domain/scene3d/hdModel'

/** Bâtiments HD d'une ville autour d'un point, et nombre de morceaux de maquette lus (dalles, tuiles, zones). */
export interface HdGeometry extends HdData {
  tileCount: number
}

/** Chargeur des bâtiments HD d'une ville : null hors de sa maquette. */
export type HdLoader = (
  lat: number,
  lon: number,
  radius: number,
  onProgress?: (done: number, total: number) => void
) => Promise<HdGeometry | null>

/** Avancement des bâtiments HD : fichiers lus sur le total connu (les dalles en cache comptent d'emblée). */
export interface HdCounter {
  done: number
  total: number
  report(): void
}

const PARALLEL = 16

/**
 * Lecture partielle d'un fichier distant (requête « Range »), avec deux nouveaux essais en cas d'échec.
 * `total` : taille du fichier entier, si le serveur la donne (NaN sinon). Avec `partialOnly`, un serveur
 * qui renverrait le fichier entier est refusé avant d'en rien télécharger.
 */
export async function fetchRange(
  url: string,
  header: string,
  partialOnly = false
): Promise<{ bytes: Uint8Array; total: number }> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { Range: header } }).catch((e: unknown) => e as Error)
    if (!(res instanceof Error) && res.status === 200 && partialOnly) {
      void res.body?.cancel()
      throw new Error('Lecture partielle refusée par le serveur')
    }
    try {
      if (res instanceof Error) throw res
      if (res.status !== 206 && !res.ok) throw new Error(`HTTP ${res.status}`)
      const total = Number(res.headers.get('content-range')?.split('/')[1])
      return { bytes: new Uint8Array(await res.arrayBuffer()), total }
    } catch (e) {
      if (attempt >= 2) throw e
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)))
    }
  }
}

async function inflate(data: Uint8Array): Promise<string> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new Response(stream).text()
}

/**
 * Triangles des fichiers OBJ d'une archive zip distante dont le nom correspond à `wanted`, par
 * lecture partielle : sommaire de l'archive, puis seulement ces fichiers. Coordonnées des OBJ telles quelles.
 */
export async function zipObjTriangles(
  url: string,
  wanted: RegExp,
  counter?: HdCounter
): Promise<Float32Array<ArrayBuffer>> {
  // Fin de l'archive : sommaire (répertoire central). On relit plus large s'il est coupé.
  let entries: ZipEntry[] | null = null
  for (const tailSize of [300_000, 3_000_000]) {
    const { bytes: tail } = await fetchRange(url, `bytes=-${tailSize}`)
    // Position du morceau reçu dans l'archive : la fiche de fin suit immédiatement le sommaire,
    // dont elle donne la position et la taille.
    const v = new DataView(tail.buffer, tail.byteOffset, tail.byteLength)
    let eocd = -1
    for (let i = tail.length - 22; i >= 0; i--) {
      if (v.getUint32(i, true) === 0x06054b50) {
        eocd = i
        break
      }
    }
    if (eocd < 0) continue
    const cdEnd = v.getUint32(eocd + 16, true) + v.getUint32(eocd + 12, true)
    const tailStart = cdEnd - eocd
    entries = parseZipDirectory(tail, tailStart)
    if (entries) break
  }
  if (!entries) throw new Error('Maquette 3D : sommaire de dalle illisible')

  const files = entries.filter((e) => wanted.test(e.name))
  if (counter) {
    counter.total += files.length
    counter.report()
  }
  const parts: Float32Array[] = new Array(files.length)
  let next = 0
  async function worker(): Promise<void> {
    while (next < files.length) {
      const k = next++
      const e = files[k]
      // En-tête local (30 octets + nom + champ extra, au plus quelques centaines d'octets) puis données.
      const { bytes: local } = await fetchRange(
        url,
        `bytes=${e.localHeaderOffset}-${e.localHeaderOffset + 1024 + e.compressedSize}`
      )
      const data = entryData(local, e)
      const text = e.method === 8 ? await inflate(data) : new TextDecoder().decode(data)
      parts[k] = parseObjTriangles(text)
      if (counter) {
        counter.done++
        counter.report()
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, files.length) }, worker))
  const out = new Float32Array(parts.reduce((s, p) => s + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}
