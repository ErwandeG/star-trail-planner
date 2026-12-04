/**
 * Lecture en flux d'un fichier CityGML 2.0 (bâtiments LoD2) : on n'en garde que les murs, toits et
 * surfaces de bâtiment proches du point, triangulés. Sans réseau ni interface.
 * Sert à la maquette 3D 2020 de Montpellier Méditerranée Métropole (Lambert 93, altitudes NGF).
 */
import { ShapeUtils, Vector2 } from 'three'

/** Surfaces ignorées : le sol des bâtiments, caché par définition. */
const SKIPPED = new Set(['GroundSurface'])
/** Morceau de texte gardé d'un passage à l'autre quand aucune surface n'est complète (octets). */
const MAX_CARRY = 2_000_000

const SURFACE = /<bldg:(\w+Surface)\b[^>]*>([\s\S]*?)<\/bldg:\1>/g
const POLYGON = /<gml:Polygon\b[\s\S]*?<\/gml:Polygon>/g
const EXTERIOR = /<gml:exterior>[\s\S]*?<gml:posList[^>]*>([^<]*)</
const INTERIOR = /<gml:interior>[\s\S]*?<gml:posList[^>]*>([^<]*)</g

function ring(text: string): number[] {
  const v = text.trim().split(/\s+/).map(Number)
  // Anneau fermé : le dernier point répète le premier.
  if (v.length >= 6 && v[0] === v[v.length - 3] && v[1] === v[v.length - 2] && v[2] === v[v.length - 1]) v.length -= 3
  return v
}

/**
 * Triangule un polygone plan en 3D (anneau extérieur et trous, [x, y, z] à la suite) : projection sur
 * le plan le plus proche (on écarte l'axe dominant de la normale), puis découpage de three.js.
 */
export function triangulatePolygon(outer: number[], holes: number[][], out: number[], dx: number, dy: number): void {
  if (outer.length < 9) return
  // Normale de Newell.
  let nx = 0
  let ny = 0
  let nz = 0
  const n = outer.length / 3
  for (let i = 0; i < n; i++) {
    const j = ((i + 1) % n) * 3
    const k = i * 3
    nx += (outer[k + 1] - outer[j + 1]) * (outer[k + 2] + outer[j + 2])
    ny += (outer[k + 2] - outer[j + 2]) * (outer[k] + outer[j])
    nz += (outer[k] - outer[j]) * (outer[k + 1] + outer[j + 1])
  }
  const ax = Math.abs(nx)
  const ay = Math.abs(ny)
  const az = Math.abs(nz)
  const [u, v] = az >= ax && az >= ay ? [0, 1] : ax >= ay ? [1, 2] : [0, 2]
  const to2 = (r: number[]) => {
    const pts: Vector2[] = []
    for (let i = 0; i < r.length; i += 3) pts.push(new Vector2(r[i + u], r[i + v]))
    return pts
  }
  const faces = ShapeUtils.triangulateShape(to2(outer), holes.filter((h) => h.length >= 9).map(to2))
  const all = [outer, ...holes.filter((h) => h.length >= 9)].flat()
  for (const f of faces) {
    for (const idx of f) out.push(all[idx * 3] - dx, all[idx * 3 + 1] - dy, all[idx * 3 + 2])
  }
}

/**
 * Lecteur en flux : `push` reçoit le texte morceau par morceau, `triangles` donne les triangles gardés,
 * [x − dx, y − dy, altitude] à la suite (trois sommets par triangle).
 */
export class CityGmlReader {
  private buffer = ''
  private readonly out: number[] = []
  polygons = 0

  constructor(
    /** Garde-t-on un polygone dont le premier sommet est en (x, y) ? */
    private readonly keep: (x: number, y: number) => boolean,
    private readonly dx: number,
    private readonly dy: number
  ) {}

  push(text: string): void {
    this.buffer += text
    SURFACE.lastIndex = 0
    let last = 0
    let m: RegExpExecArray | null
    while ((m = SURFACE.exec(this.buffer))) {
      last = SURFACE.lastIndex
      if (SKIPPED.has(m[1])) continue
      for (const poly of m[2].match(POLYGON) ?? []) this.polygon(poly)
    }
    this.buffer = last > 0 ? this.buffer.slice(last) : this.buffer.slice(-MAX_CARRY)
  }

  private polygon(text: string): void {
    const ext = EXTERIOR.exec(text)
    if (!ext) return
    // Tri rapide avant tout calcul : les deux premiers nombres sont le premier sommet.
    const head = ext[1].trimStart()
    const sp1 = head.indexOf(' ')
    const sp2 = head.indexOf(' ', sp1 + 1)
    if (!this.keep(Number(head.slice(0, sp1)), Number(head.slice(sp1 + 1, sp2)))) return
    this.polygons++
    const holes: number[][] = []
    INTERIOR.lastIndex = 0
    let h: RegExpExecArray | null
    while ((h = INTERIOR.exec(text))) holes.push(ring(h[1]))
    triangulatePolygon(ring(ext[1]), holes, this.out, this.dx, this.dy)
  }

  triangles(): Float32Array {
    return Float32Array.from(this.out)
  }
}
