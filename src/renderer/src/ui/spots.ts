/**
 * Mes spots : étoile du lieu de calcul, volet dépliable entre le panneau et la carte (ordinateur) ou
 * onglet Spots avec une fiche par spot (téléphone), étoiles sur la carte, et enregistrement du point
 * de vue depuis la vue 3D.
 */
import L from 'leaflet'
import { kindLabel, type Place } from '../domain/place'
import {
  SPOT_NAME_MAX,
  SPOT_NOTE_MAX,
  addSpot,
  editSpot,
  preparedAt,
  zonesAt,
  recordPrepared,
  removeSpot,
  saveSpot,
  spotAt,
  spotPlace,
  updateSpot,
  type Decor,
  type Spot,
  type SpotView
} from '../domain/spots'
import { cacheProtect, cacheTagUsage, cacheUntag } from '../services/cache'
import { loadPreparedZones, loadSpots, savePreparedZones, saveSpots } from '../services/storage'
import { askConfirm } from './confirm'
import { askDecor } from './decorDialog'
import { cachedPlanLayer, type MapSpot } from './map'

export interface SpotsElements {
  /** Grille de l'appli : la classe `spots-shown` y déplie le volet (ordinateur). */
  app: HTMLElement
  /** Étoile à côté du lieu de calcul. */
  toggle: HTMLButtonElement
  /** Étoile de la carte (téléphone) : même rôle, puis l'onglet Spots pour nommer le spot. */
  mapToggle: HTMLButtonElement
  /** Bouton « Mes spots » du panneau (ordinateur) et nombre de spots. */
  openButton: HTMLButtonElement
  count: HTMLElement
  add: HTMLButtonElement
  close: HTMLButtonElement
  head: HTMLElement
  list: HTMLUListElement
  empty: HTMLElement
  /** Poids en cache des volumes 3D des spots, en haut de la liste. */
  weight: HTMLElement
  /** Bouton et message du lieu de calcul : télécharger ses volumes 3D, ou les supprimer du cache. */
  placeCache: HTMLButtonElement
  placeCacheStatus: HTMLElement
  /** Fiche d'un spot (téléphone). */
  detail: HTMLElement
}

export interface SpotsDeps {
  current(): Place
  isPhone(): boolean
  /** Le spot devient le lieu de calcul, montré sur la carte. */
  show(place: Place): void
  /** Téléphone : affiche l'onglet Spots. */
  showTab(): void
  /** Vue 3D depuis le spot, avec son point de vue s'il en a un. */
  openSky(spot: Spot, decor?: Decor): void
  /** Télécharge les volumes 3D du lieu (sans la météo) ; renvoie les octets ajoutés au cache. */
  prepare(place: Place, decor: Decor, report: (text: string) => void): Promise<number>
  /** Décor proposé dans la boîte de téléchargement : celui de la vue 3D. */
  defaultDecor(): Decor
  formatBytes(bytes: number): string
  /** Des volumes 3D viennent d'être téléchargés ou supprimés : les tailles du cache sont à recalculer. */
  cacheChanged(): void
  /** Étoiles des spots sur la carte. */
  showOnMap(spots: readonly MapSpot[]): void
}

export interface SpotsUi {
  /** Le lieu de calcul a changé : étoile et spot sélectionné. */
  refresh(): void
  /** Clic sur l'étoile d'un spot (carte) : le volet ou la fiche du spot. */
  focus(id: string): void
  /** Vue 3D ouverte depuis ce spot (lié jusqu'à la fermeture), ou d'ailleurs (null). */
  link(id: string | null): void
  /** Nom du spot de la vue 3D : celui d'où elle a été ouverte, sinon un spot à moins de 10 m. */
  skySpot(lat: number, lon: number): string | null
  /** Met à jour ce spot avec le point de vue ; renvoie le message à afficher. */
  updateFromSky(place: Place, view: SpotView): string
  /** Nouveau spot avec ce point de vue (lié ensuite à la vue 3D) ; renvoie le message à afficher. */
  createFromSky(place: Place, view: SpotView): string
  /** Volumes 3D d'un lieu téléchargés avec ce décor ; `id` marque leurs réponses dans le cache. */
  markPrepared(lat: number, lon: number, decor: Decor, id: string): void
  /** Volumes 3D téléchargés pour Mes spots : leurs marques dans le cache. */
  spotZoneIds(): Set<string>
  /** Place des volumes 3D de Mes spots dans le cache (octets). */
  spotsCacheBytes(): Promise<number>
  /** Le cache vient d'être vidé, sauf les marques `kept` : les autres téléchargements sont oubliés. */
  cacheCleared(kept: ReadonlySet<string>): void
  /** Supprime du cache les volumes 3D de tous les spots ; renvoie les octets libérés. */
  clearSpotsCache(): Promise<number>
  /** Ferme la fiche ouverte (téléphone) ; false s'il n'y en avait pas. */
  closeDetail(): boolean
}

const OPEN_KEY = 'circumpolaire.spotsOpen'
/** Clé des messages du lieu de calcul (bouton du panneau), à côté de ceux des spots. */
const HERE = '#lieu'
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

/** « 150 m · arbres · HD · relief 20 km » : le décor de volumes 3D téléchargés. */
function describeDecor(d: Decor): string {
  const parts = [`${d.radius} m`]
  if (d.showTrees) parts.push('arbres')
  if (d.hdBuildings) parts.push('HD')
  if (d.reliefOn) parts.push(`relief ${(Math.round(d.reliefDistanceM / 100) / 10).toLocaleString('fr-FR')} km`)
  return parts.join(' · ')
}

function formatDuration(min: number): string {
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (className) e.className = className
  if (text !== undefined) e.textContent = text
  return e
}

function button(label: string, onClick: () => void, className = ''): HTMLButtonElement {
  const b = make('button', className, label)
  b.type = 'button'
  b.addEventListener('click', onClick)
  return b
}

function readOpen(): boolean {
  try {
    return window.localStorage.getItem(OPEN_KEY) === '1'
  } catch {
    return false
  }
}

function writeOpen(open: boolean): void {
  try {
    window.localStorage.setItem(OPEN_KEY, open ? '1' : '0')
  } catch {
    // Stockage indisponible : le volet garde son état pour cette session.
  }
}

export function setupSpots(el: SpotsElements, deps: SpotsDeps): SpotsUi {
  let spots = loadSpots()
  let zones = loadPreparedZones()
  let drawerOpen = readOpen()
  /** Téléphone : spot dont la fiche est affichée. */
  let detailId: string | null = null
  /** Spot de la vue 3D ouverte depuis lui. */
  let linkedId: string | null = null
  /** Spot en cours de modification (nom et note). */
  let editing: string | null = null
  /**
   * Formulaire et mini-carte gardés d'un affichage à l'autre (un téléchargement qui avance redessine
   * la liste) : ni la saisie, ni le curseur, ni la carte ne sont perdus.
   */
  let openForm: { id: string; form: HTMLElement } | null = null
  let miniMap: { id: string; box: HTMLElement; map: L.Map } | null = null
  /** Téléchargement ou suppression en cours ou terminé : message affiché sous le spot. */
  const status = new Map<string, { text: string; tone?: 'error'; busy?: boolean }>()

  const byId = (id: string | null) => (id ? spots.find((s) => s.id === id) : undefined)

  function commit(next: Spot[]): void {
    spots = next
    saveSpots(spots)
    render()
  }

  function setDrawer(open: boolean): void {
    drawerOpen = open
    writeOpen(open)
    render()
  }

  function describe(s: Spot, long = false): string {
    if (s.view) {
      const v = s.view
      const parts = [`${Math.round(v.focalMm)} mm`, v.orientation === 'portrait' ? 'portrait' : 'paysage', formatDuration(v.durationMin)]
      if (long) parts.push(`œil à ${v.eyeHeight.toLocaleString('fr-FR')} m`)
      return `Point de vue · ${parts.join(' · ')}`
    }
    return `${kindLabel(s.kind)} · ${s.lat.toFixed(5)}° N, ${s.lon.toFixed(5)}° ${s.lon >= 0 ? 'E' : 'O'}`
  }

  /** « Volumes 3D en cache » ou l'avancement d'un téléchargement. */
  function statusLine(s: Spot, long: boolean): HTMLElement | null {
    const st = status.get(s.id)
    if (st) {
      // Un span (pas un p) : il peut aller dans le bouton de la tuile, qui reste cliquable partout.
      const p = make('span', 'spot-status', st.text)
      p.setAttribute('role', 'status')
      if (st.tone) p.dataset.tone = st.tone
      return p
    }
    const zone = preparedAt(zones, s.lat, s.lon)
    if (!zone) return null
    return make(
      'span',
      'spot-tag',
      long ? `Volumes 3D en cache · ${describeDecor(zone.decor)}` : 'Volumes 3D en cache'
    )
  }

  /** Télécharge les volumes 3D du lieu ; `key` : spot (ou HERE, le lieu de calcul) dont le message suit. */
  async function prepare(key: string, place: Place, name: string): Promise<void> {
    const decor = await askDecor(name, deps.defaultDecor())
    if (!decor) return
    status.set(key, { text: 'Téléchargement…', busy: true })
    render()
    try {
      await deps.prepare(place, decor, (text) => {
        status.set(key, { text, busy: true })
        render()
      })
      status.delete(key) // l'étiquette « Volumes 3D en cache » suffit
    } catch (e) {
      status.set(key, { text: `Téléchargement impossible : ${(e as Error).message}`, tone: 'error' })
    }
    render()
    deps.cacheChanged() // même un téléchargement interrompu a pu remplir le cache
  }

  /**
   * Supprime du cache les volumes 3D du lieu. Les données qu'un autre téléchargement utilise aussi
   * (relief lointain d'un spot voisin…) restent ; un spot à moins de 30 m, couvert par le même
   * téléchargement, perd les siennes aussi : la confirmation le dit.
   */
  async function dropCache(key: string, place: Place, name: string): Promise<void> {
    const mine = zonesAt(zones, place.lat, place.lon)
    if (!mine.length) return
    const ids = new Set(mine.map((z) => z.id))
    const self = key === HERE ? spotAt(spots, place.lat, place.lon)?.id : key
    const others = spots.filter((o) => o.id !== self && zonesAt(mine, o.lat, o.lon).length > 0)
    const shared = others.length
      ? ` Elles servent aussi à ${others.map((o) => `« ${o.name} »`).join(', ')}, qui les perdra aussi.`
      : ''
    const ok = await askConfirm({
      title: 'Supprimer les données 3D ?',
      message: `Les volumes 3D de « ${name} » seront supprimés du cache ; il faudra du réseau pour les télécharger de nouveau.${shared}`,
      confirm: 'Supprimer',
      danger: true
    })
    if (!ok) return
    status.set(key, { text: 'Suppression…', busy: true })
    render()
    const keep = new Set(zones.filter((z) => !ids.has(z.id)).map((z) => z.id))
    const freed = await cacheUntag(ids, keep)
    zones = zones.filter((z) => !ids.has(z.id))
    savePreparedZones(zones)
    status.set(key, { text: `Données 3D supprimées du cache (${deps.formatBytes(freed)} libérés).` })
    render()
    deps.cacheChanged()
  }

  /** Supprime le spot, et ses volumes 3D en cache s'ils ne servent à aucun autre spot. */
  async function remove(s: Spot): Promise<void> {
    const rest = spots.filter((o) => o.id !== s.id)
    const own = zonesAt(zones, s.lat, s.lon).filter((z) => !rest.some((o) => zonesAt([z], o.lat, o.lon).length))
    const ok = await askConfirm({
      title: 'Supprimer ce spot ?',
      message:
        `« ${s.name} » sera retiré de Mes spots.${s.note ? ' Sa note sera perdue.' : ''}` +
        (own.length ? ' Ses volumes 3D seront supprimés du cache.' : ''),
      confirm: 'Supprimer',
      danger: true
    })
    if (!ok) return
    status.delete(s.id)
    if (editing === s.id) editing = null
    if (detailId === s.id) detailId = null
    if (linkedId === s.id) linkedId = null
    commit(removeSpot(spots, s.id))
    if (!own.length) return
    const ids = new Set(own.map((z) => z.id))
    await cacheUntag(ids, new Set(zones.filter((z) => !ids.has(z.id)).map((z) => z.id)))
    zones = zones.filter((z) => !ids.has(z.id))
    savePreparedZones(zones)
    render()
    deps.cacheChanged()
  }

  function editForm(s: Spot): HTMLElement {
    if (openForm?.id === s.id) return openForm.form
    const form = make('form', 'spot-edit')
    const nameLabel = make('label', '', 'Nom')
    nameLabel.htmlFor = `spot-name-${s.id}`
    const name = make('input', '')
    name.id = nameLabel.htmlFor
    name.value = s.name
    name.maxLength = SPOT_NAME_MAX
    const noteLabel = make('label', '', 'Note (accès, stationnement, horaires…)')
    noteLabel.htmlFor = `spot-note-${s.id}`
    const note = make('textarea', '')
    note.id = noteLabel.htmlFor
    note.rows = 3
    note.maxLength = SPOT_NOTE_MAX
    note.value = s.note
    const save = make('button', '', 'Enregistrer')
    save.type = 'submit'
    const cancel = () => {
      editing = null
      render()
    }
    const actions = make('div', 'spot-actions')
    actions.append(save, button('Annuler', cancel))
    form.append(nameLabel, name, noteLabel, note, actions)
    form.addEventListener('submit', (e) => {
      e.preventDefault()
      editing = null
      commit(editSpot(spots, s.id, name.value, note.value))
    })
    form.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      cancel()
    })
    requestAnimationFrame(() => {
      name.focus()
      name.select()
    })
    openForm = { id: s.id, form }
    return form
  }

  /** Vue 3D du spot ; ses volumes 3D téléchargés imposent leur décor. */
  const openSkyOf = (s: Spot) => deps.openSky(s, preparedAt(zones, s.lat, s.lon)?.decor)
  const skyLabel = (s: Spot) => (s.view ? 'Voir le point de vue' : 'Voir le ciel')
  /** « Télécharger les volumes 3D », ou une fois faits « Supprimer les données 3D en cache ». */
  function cacheButton(s: Spot): HTMLButtonElement {
    const has = preparedAt(zones, s.lat, s.lon) !== undefined
    const b = has
      ? button('Supprimer les données 3D en cache', () => void dropCache(s.id, spotPlace(s), s.name), 'spot-drop')
      : button('Télécharger les volumes 3D', () => void prepare(s.id, spotPlace(s), s.name))
    b.disabled = status.get(s.id)?.busy === true
    return b
  }

  /** Ordinateur : une ligne par spot ; celui du lieu de calcul est déplié avec ses actions. */
  function desktopItem(s: Spot, selected: boolean): HTMLLIElement {
    const li = make('li', selected ? 'spot is-current' : 'spot')
    if (editing === s.id) {
      li.append(editForm(s))
      return li
    }
    const main = make('button', 'spot-main')
    main.type = 'button'
    main.title = 'Choisir ce spot comme lieu de calcul'
    main.append(make('span', 'spot-name', s.name), make('span', 'spot-meta', describe(s)))
    if (selected && s.note) main.append(make('span', 'spot-note', s.note))
    const st = statusLine(s, false)
    if (st) main.append(st)
    main.addEventListener('click', () => deps.show(spotPlace(s)))
    li.append(main)
    if (!selected) return li
    const actions = make('div', 'spot-actions')
    actions.append(
      button(skyLabel(s), () => openSkyOf(s)),
      cacheButton(s),
      button('Modifier', () => {
        editing = s.id
        render()
      }),
      button('Supprimer', () => void remove(s), 'spot-delete')
    )
    li.append(actions)
    return li
  }

  /** Téléphone : une ligne compacte par spot ; un appui ouvre sa fiche. */
  function phoneItem(s: Spot, selected: boolean): HTMLLIElement {
    const li = make('li', selected ? 'spot is-current' : 'spot')
    const main = make('button', 'spot-main')
    main.type = 'button'
    main.append(make('span', 'spot-name', s.name), make('span', 'spot-meta', describe(s)))
    const st = statusLine(s, false)
    if (st) main.append(st)
    main.addEventListener('click', () => {
      detailId = s.id
      render()
      el.detail.scrollIntoView({ block: 'start' })
    })
    li.append(main)
    return li
  }

  /** Mini-carte de la fiche, gardée tant que la fiche montre le même spot. */
  function detailMap(s: Spot): HTMLElement {
    if (miniMap?.id === s.id) {
      miniMap.map.setView([s.lat, s.lon], 17, { animate: false })
      return miniMap.box
    }
    miniMap?.map.remove()
    const box = make('div', 'spot-minimap')
    box.setAttribute('aria-hidden', 'true')
    const map = L.map(box, {
      center: [s.lat, s.lon],
      zoom: 17,
      zoomControl: false,
      attributionControl: false,
      dragging: false,
      touchZoom: false,
      scrollWheelZoom: false,
      doubleClickZoom: false,
      boxZoom: false,
      keyboard: false
    })
    cachedPlanLayer({ maxZoom: 19, tileSize: 256 }).addTo(map)
    L.circleMarker([s.lat, s.lon], { radius: 7, color: '#ffffff', weight: 2, fillColor: '#ef9f27', fillOpacity: 1 }).addTo(map)
    miniMap = { id: s.id, box, map }
    requestAnimationFrame(() => map.invalidateSize())
    return box
  }

  function renderDetail(s: Spot): void {
    if (editing === s.id) {
      el.detail.replaceChildren(
        button('← Mes spots', () => {
          editing = null
          render()
        }, 'spot-back'),
        editForm(s)
      )
      return
    }
    const back = button('← Mes spots', () => {
      detailId = null
      render()
    }, 'spot-back')
    const parts: HTMLElement[] = [back, make('h3', 'spot-detail-name', s.name), make('span', 'spot-meta', describe(s, true)), detailMap(s)]
    if (s.note) parts.push(make('div', 'spot-note-card', s.note))
    const st = statusLine(s, true)
    if (st) parts.push(st)
    const sky = button(skyLabel(s), () => openSkyOf(s), 'detail-action')
    const grid = make('div', 'spot-grid')
    grid.append(
      button('Sur la carte', () => deps.show(spotPlace(s))),
      cacheButton(s),
      button('Modifier', () => {
        editing = s.id
        render()
      }),
      button('Supprimer', () => void remove(s), 'spot-delete')
    )
    parts.push(sky, grid)
    el.detail.replaceChildren(...parts)
  }

  /**
   * Poids en cache des volumes 3D des spots, en haut de Mes spots. Un téléchargement dont plus rien
   * n'est en cache (cache vidé ou nettoyé) est oublié.
   */
  let weightTimer: ReturnType<typeof setTimeout> | undefined
  let weightRun = 0
  function refreshWeight(): void {
    clearTimeout(weightTimer)
    weightTimer = setTimeout(async () => {
      const run = ++weightRun
      const usage = await cacheTagUsage(new Set(zones.map((z) => z.id)))
      if (run !== weightRun || !usage) return
      const kept = zones.filter((z) => (usage.byTag.get(z.id) ?? 0) > 0)
      if (kept.length !== zones.length) {
        zones = kept
        savePreparedZones(zones)
        render()
        return
      }
      // Même calcul que la ligne des réglages de la vue 3D (spotsCacheBytes).
      const ready = spots.filter((s) => preparedAt(zones, s.lat, s.lon)).length
      const bytes = await spotsCacheBytes()
      if (run !== weightRun) return
      el.weight.textContent = ready
        ? `Volumes 3D de ${ready} spot${ready > 1 ? 's' : ''} : ${deps.formatBytes(bytes)} en cache`
        : ''
      showWeight()
    }, 300)
  }
  function showWeight(): void {
    el.weight.hidden = !el.weight.textContent || (deps.isPhone() && detailId !== null && byId(detailId) !== undefined)
  }

  /** Téléchargements qui servent à au moins un spot. */
  function spotZoneIds(): Set<string> {
    const ids = new Set<string>()
    for (const s of spots) for (const z of zonesAt(zones, s.lat, s.lon)) ids.add(z.id)
    return ids
  }

  /** Place des volumes 3D de Mes spots dans le cache, chaque donnée partagée comptée une fois. */
  async function spotsCacheBytes(): Promise<number> {
    const ids = spotZoneIds()
    return ids.size ? ((await cacheTagUsage(ids))?.total ?? 0) : 0
  }

  function render(): void {
    if (openForm && openForm.id !== editing) openForm = null
    cacheProtect(spotZoneIds()) // le nettoyage automatique du cache épargne les volumes 3D des spots
    const phone = deps.isPhone()
    const place = deps.current()
    const current = spotAt(spots, place.lat, place.lon)

    // Étoile du lieu de calcul.
    const label = current ? `Retirer « ${current.name} » de Mes spots` : 'Ajouter à Mes spots'
    for (const t of [el.toggle, el.mapToggle]) {
      t.setAttribute('aria-pressed', String(Boolean(current)))
      t.setAttribute('aria-label', label)
      t.title = label
    }

    // Bouton du panneau et volet (ordinateur).
    el.count.textContent = spots.length ? `(${spots.length})` : ''
    el.openButton.setAttribute('aria-expanded', String(drawerOpen))
    el.app.classList.toggle('spots-shown', drawerOpen)
    el.add.hidden = Boolean(current)

    // Fiche (téléphone) ou liste.
    const detail = phone ? byId(detailId) : undefined
    if (!detail && miniMap) {
      miniMap.map.remove()
      miniMap = null
    }
    el.detail.hidden = !detail
    el.head.hidden = Boolean(detail)
    el.list.hidden = Boolean(detail)
    el.empty.hidden = Boolean(detail) || spots.length > 0
    if (detail) renderDetail(detail)
    else el.list.replaceChildren(...spots.map((s) => (phone ? phoneItem : desktopItem)(s, s.id === current?.id)))

    deps.showOnMap(spots.map(({ id, name, lat, lon }) => ({ id, name, lat, lon })))
    renderPlaceCache(place)
    showWeight()
    // Pendant un téléchargement, le poids attend la fin (chaque étape redessine la liste).
    if (![...status.values()].some((st) => st.busy)) refreshWeight()
  }

  /** Bouton du lieu de calcul (panneau) : télécharger ses volumes 3D, ou les supprimer du cache. */
  const placeHint = el.placeCacheStatus.textContent ?? ''
  let placeKey = ''
  function renderPlaceCache(place: Place): void {
    const key = `${place.lat},${place.lon}`
    if (key !== placeKey && !status.get(HERE)?.busy) status.delete(HERE) // autre lieu : l'ancien message ne vaut plus
    placeKey = key
    const zone = preparedAt(zones, place.lat, place.lon)
    const st = status.get(HERE)
    el.placeCache.textContent = zone ? 'Supprimer les données 3D en cache' : 'Télécharger les volumes 3D'
    el.placeCache.disabled = st?.busy === true
    el.placeCacheStatus.textContent = st?.text ?? (zone ? `Volumes 3D en cache · ${describeDecor(zone.decor)}` : placeHint)
    if (st?.tone) el.placeCacheStatus.dataset.tone = st.tone
    else delete el.placeCacheStatus.dataset.tone
  }
  el.placeCache.addEventListener('click', () => {
    const place = deps.current()
    if (preparedAt(zones, place.lat, place.lon)) void dropCache(HERE, place, place.label)
    else void prepare(HERE, place, place.label)
  })

  /** Ajoute le lieu de calcul et propose tout de suite de le nommer. */
  function addCurrent(): void {
    const { spots: next, spot } = saveSpot(spots, deps.current(), undefined, Date.now(), newId)
    editing = spot.id
    if (deps.isPhone()) detailId = spot.id
    else drawerOpen = true
    commit(next)
  }

  el.toggle.addEventListener('click', () => {
    const place = deps.current()
    const current = spotAt(spots, place.lat, place.lon)
    if (current) void remove(current)
    else addCurrent()
  })
  el.mapToggle.addEventListener('click', () => {
    const place = deps.current()
    const current = spotAt(spots, place.lat, place.lon)
    if (current) return void remove(current)
    addCurrent()
    deps.showTab()
  })
  el.add.addEventListener('click', addCurrent)
  el.openButton.addEventListener('click', () => setDrawer(!drawerOpen))
  el.close.addEventListener('click', () => setDrawer(false))
  // Passage ordinateur ↔ téléphone (fenêtre redimensionnée) : liste ou fiche selon la mise en page.
  let lastPhone = deps.isPhone()
  window.addEventListener('resize', () => {
    const phone = deps.isPhone()
    if (phone !== lastPhone) {
      lastPhone = phone
      render()
    }
  })

  render()

  function skySpotOf(lat: number, lon: number): Spot | undefined {
    return byId(linkedId) ?? spotAt(spots, lat, lon)
  }

  function createFromSky(place: Place, view: SpotView): string {
    const { spots: next, spot } = addSpot(spots, place, view, Date.now(), newId)
    linkedId = spot.id
    commit(next)
    return `Nouveau spot dans Mes spots : ${spot.name}`
  }

  return {
    refresh: render,
    focus(id) {
      const s = byId(id)
      if (!s) return
      if (deps.isPhone()) {
        detailId = id
        editing = null
        render()
        deps.showTab()
      } else {
        drawerOpen = true
        writeOpen(true)
        deps.show(spotPlace(s))
      }
    },
    link(id) {
      linkedId = id
    },
    skySpot: (lat, lon) => skySpotOf(lat, lon)?.name ?? null,
    updateFromSky(place, view) {
      const target = skySpotOf(place.lat, place.lon)
      if (!target) return createFromSky(place, view)
      const { spots: next, spot } = updateSpot(spots, target.id, place, view, Date.now())
      linkedId = target.id
      commit(next)
      return `Point de vue mis à jour dans Mes spots : ${spot?.name ?? target.name}`
    },
    createFromSky,
    markPrepared(lat, lon, decor, id) {
      zones = recordPrepared(zones, { id, lat, lon, decor, at: Date.now() })
      savePreparedZones(zones)
      render()
    },
    spotZoneIds,
    spotsCacheBytes,
    cacheCleared(kept) {
      zones = zones.filter((z) => kept.has(z.id))
      savePreparedZones(zones)
      status.clear()
      render()
    },
    async clearSpotsCache() {
      const ids = spotZoneIds()
      if (!ids.size) return 0
      const keep = new Set(zones.filter((z) => !ids.has(z.id)).map((z) => z.id))
      const freed = await cacheUntag(ids, keep)
      zones = zones.filter((z) => !ids.has(z.id))
      savePreparedZones(zones)
      status.clear()
      el.weight.textContent = ''
      render()
      return freed
    },
    closeDetail() {
      if (!deps.isPhone() || detailId === null) return false
      detailId = null
      editing = null
      render()
      return true
    }
  }
}
