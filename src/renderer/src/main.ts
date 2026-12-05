import './style.css'
import { kindLabel, type Place } from './domain/place'
import type { CalendarDay } from './domain/time'
import { platform } from './platform'
import { cacheClear, cacheStats } from './services/cache'
import { checkPointInFrance } from './services/geocoding'
import { prepareZone } from './services/offlineZone'
import { loadLastPlace, loadPreferences, saveLastPlace } from './services/storage'
import { setupCalendar } from './ui/calendar'
import { createMap } from './ui/map'
import { setupPhoneLayout } from './ui/mobile/phoneLayout'
import { setupSearch } from './ui/search'
import { setupSidebar } from './ui/sidebar'
import { setupSkyView, type Observer } from './ui/sky/skyView'

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id)
  if (!el) throw new Error(`Élément #${id} introuvable`)
  return el as T
}

const currentLabel = byId<HTMLParagraphElement>('current-label')
const currentMeta = byId<HTMLParagraphElement>('current-meta')
const mapEl = byId('map')
const mapHint = byId('map-hint')
const HINT = platform.touch
  ? 'Touchez pour choisir le point · appui long ou double appui pour voir le ciel en 3D.'
  : 'Cliquez pour choisir le point · double-cliquez pour voir le ciel en 3D.'
mapHint.textContent = HINT
byId('open-sky-hint').textContent = platform.touch
  ? 'À la nuit choisie dans le calendrier. Appui long sur la carte pour un autre point.'
  : 'À la nuit choisie dans le calendrier. Double-cliquez sur la carte pour un autre point.'
byId('sky-export').hidden = !platform.canExportImage

function showCurrent(place: Place): void {
  currentLabel.textContent = place.label
  currentMeta.textContent = [
    kindLabel(place.kind),
    `${place.lat.toFixed(5)}° N, ${place.lon.toFixed(5)}° ${place.lon >= 0 ? 'E' : 'O'}`
  ].join(' · ')
}

let currentPlace = loadLastPlace()
showCurrent(currentPlace)

// --- Panneau de gauche : largeur réglable, onglets en vue 3D ---
const sidebar = setupSidebar({
  app: document.querySelector<HTMLElement>('.app')!,
  resizer: byId('panel-resizer'),
  toggle: byId('panel-toggle'),
  tabs: byId('panel-tabs'),
  tabPlace: byId('tab-place'),
  tabSettings: byId('tab-settings'),
  panePlace: byId('pane-place'),
  paneSettings: byId('pane-settings')
})

// --- Vue du ciel ---
const sky = setupSkyView(
  {
    root: byId('sky'),
    back: byId('sky-back'),
    pole: byId('sky-pole'),
    moon: byId('sky-moon'),
    aim: byId('sky-aim'),
    exportButton: byId('sky-export'),
    place: byId('sky-place'),
    coords: byId('sky-coords'),
    terrain: byId('sky-terrain'),
    stage: byId('sky-stage'),
    frame: byId('sky-frame'),
    canvas: byId('sky-canvas'),
    frameMark: byId('sky-frame-mark'),
    hud: byId('sky-hud'),
    warnings: byId('sky-warnings'),
    focal: byId('focal'),
    focalNum: byId('focal-num'),
    duration: byId('duration'),
    durationNum: byId('duration-num'),
    starsOut: byId('stars-out'),
    starsLp: byId('stars-lp'),
    starsDelta: byId('stars-delta'),
    skyClass: byId('sky-class'),
    skyGaugeMark: byId('sky-gauge-mark'),
    procHelp: byId('proc-help'),
    focalEq: byId('focal-eq'),
    eye: byId('eye'),
    eyeNum: byId('eye-num'),
    roll: byId('roll'),
    rollNum: byId('roll-num'),
    treesOn: byId('trees-on'),
    hdOn: byId('hd-on'),
    nightOn: byId('night-on'),
    awakeOn: byId('awake-on'),
    inertiaOn: byId('inertia-on'),
    lpOn: byId('lp-on'),
    procRaw: byId('proc-raw'),
    procStandard: byId('proc-standard'),
    procPushed: byId('proc-pushed'),
    reliefOn: byId('relief-on'),
    reliefDist: byId('relief-dist'),
    reliefDistNum: byId('relief-dist-num'),
    busy: byId('sky-busy'),
    busyText: byId('sky-busy-text'),
    radius50: byId('radius-50'),
    radius150: byId('radius-150'),
    radius500: byId('radius-500'),
    sensor: byId('sensor'),
    landscape: byId('orient-landscape'),
    portrait: byId('orient-portrait'),
    date: byId('sky-date'),
    time: byId('sky-time'),
    miniMapBox: byId('minimap-box'),
    miniMap: byId('minimap'),
    miniMapToggle: byId('minimap-toggle'),
    panel: document.querySelector<HTMLElement>('.app')!,
    panelToggle: byId('panel-toggle'),
    panelSummary: byId('sky-panel-summary')
  },
  (observer) => {
    skyOpen = false
    phone.show(phone.current === 'sky' ? 'map' : phone.current)
    mapEl.hidden = false
    mapHint.hidden = false
    sidebar.setSkyMode(false)
    // Le point de la carte reprend le dernier emplacement du point de vue en 3D.
    const place: Place = { label: observer.label, lat: observer.lat, lon: observer.lon, kind: 'point' }
    placeMap.movePoint(place)
    setCurrentPlace(place)
  }
)

// --- Cache disque : taille affichée dans l'onglet Réglages, bouton pour le vider ---
const cacheSize = byId('cache-size')
const formatBytes = (b: number) =>
  b >= 1e9 ? `${(b / 1e9).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Go` : `${Math.round(b / 1e6)} Mo`
async function showCacheSize(): Promise<void> {
  cacheSize.textContent = formatBytes((await cacheStats()).bytes)
}
byId('cache-clear').addEventListener('click', async () => {
  const { bytes } = await cacheStats()
  if (!window.confirm(`Vider le cache (${formatBytes(bytes)}) ? Les zones déjà vues seront de nouveau téléchargées.`)) return
  await cacheClear()
  void showCacheSize()
})
byId('tab-settings').addEventListener('click', () => void showCacheSize())

let skyOpen = false
function openSky(observer: Observer, night: CalendarDay): void {
  skyOpen = true
  phone.show('sky')
  void showCacheSize()
  mapEl.hidden = true
  mapHint.hidden = true
  sidebar.setSkyMode(true)
  sky.open(observer, night)
}

// --- Calendrier ---
const calendar = setupCalendar(
  {
    title: byId('cal-month'),
    prev: byId('cal-prev'),
    next: byId('cal-next'),
    today: byId('cal-today'),
    grid: byId('cal-grid'),
    detail: byId('night-detail'),
    ideal: byId('ideal-nights')
  },
  currentPlace
)

// Bouton sous le lieu de calcul : vue 3D depuis ce lieu, à la nuit choisie dans le calendrier.
const openSkyHere = () =>
  openSky({ lat: currentPlace.lat, lon: currentPlace.lon, label: currentPlace.label }, calendar.selectedNight())
byId('open-sky').addEventListener('click', openSkyHere)
const closeSky = () => byId('sky-back').click()

// --- Téléphone : onglets Carte / Calendrier / Ciel en bas de l'écran ---
// L'onglet Ciel ouvre la vue 3D depuis le lieu de calcul ; quitter cet onglet referme la vue.
const phone = setupPhoneLayout(
  {
    root: document.documentElement,
    tabBar: byId('phone-tabs'),
    tabs: { map: byId('phone-tab-map'), calendar: byId('phone-tab-calendar'), sky: byId('phone-tab-sky') },
    openSheet: byId('sky-settings'),
    closeSheet: byId('sheet-close'),
    sheet: document.querySelector<HTMLElement>('.panel')!,
    sheetHandle: document.querySelector<HTMLElement>('.sheet-head')!,
    moves: [{ node: byId('search-box'), phoneParent: byId('map-search') }]
  },
  (tab) => {
    if (tab === 'sky') {
      if (skyOpen) phone.show('sky')
      else openSkyHere()
      return
    }
    if (skyOpen) closeSky()
    phone.show(tab)
  }
)

// Bouton retour (Android) : tiroir, puis vue 3D, puis onglet Carte ; sinon l'app se ferme.
platform.onBack(() => {
  if (phone.closeSheet()) return true
  if (skyOpen) {
    closeSky()
    return true
  }
  if (phone.isPhone() && phone.current !== 'map') {
    phone.show('map')
    return true
  }
  return false
})

// --- Carte : un clic choisit le point, un double clic ouvre la vue 3D depuis ce point ---
let hintTimer: ReturnType<typeof setTimeout> | undefined
function flashHint(text: string, tone: 'info' | 'error'): void {
  mapHint.textContent = text
  mapHint.dataset.tone = tone
  clearTimeout(hintTimer)
  hintTimer = setTimeout(() => {
    mapHint.textContent = HINT
    delete mapHint.dataset.tone
  }, 4000)
}

/** Change le lieu de calcul : point de la carte, libellé, calendrier et météo, lieu mémorisé. */
function setCurrentPlace(place: Place): void {
  currentPlace = place
  showCurrent(place)
  calendar.setPlace(place)
  saveLastPlace(place)
}

// Simple clic : choisit le point (vérifié en France). Double clic : ouvre la vue 3D depuis ce point,
// une fois le point du premier clic vérifié.
let lastPick: Promise<Place | null> = Promise.resolve(null)
async function pickPoint(lat: number, lon: number): Promise<Place | null> {
  flashHint('Vérification du point…', 'info')
  const check = await checkPointInFrance(lat, lon)
  if (check.status === 'outside') {
    flashHint('Ce point est hors de France métropolitaine : choisissez un point en France.', 'error')
    placeMap.setPoint(currentPlace)
    return null
  }
  mapHint.textContent = HINT
  delete mapHint.dataset.tone
  const label = check.status === 'inside' && check.label ? `Près de ${check.label}` : 'Point choisi sur la carte'
  const place: Place = { label, lat, lon, kind: 'point' }
  placeMap.setPoint(place)
  setCurrentPlace(place)
  return place
}

const placeMap = createMap(
  mapEl,
  currentPlace,
  (lat, lon) => {
    // Le point bouge tout de suite ; le libellé suit après vérification.
    placeMap.setPoint({ ...currentPlace, lat, lon })
    lastPick = pickPoint(lat, lon)
  },
  async () => {
    const place = await lastPick
    if (place) openSky({ lat: place.lat, lon: place.lon, label: place.label }, calendar.selectedNight())
  }
)

// --- Préparer le lieu de calcul pour le terrain (sans réseau sur place) ---
const prepareButton = byId<HTMLButtonElement>('prepare-offline')
const prepareStatus = byId('prepare-status')
prepareButton.addEventListener('click', async () => {
  prepareButton.disabled = true
  delete prepareStatus.dataset.tone
  const place = currentPlace
  try {
    // Réglages de la vue 3D enregistrés : rayon, bâtiments HD, arbres, relief lointain.
    const bytes = await prepareZone(place.lat, place.lon, loadPreferences(), (text) => (prepareStatus.textContent = text))
    prepareStatus.textContent = `Prêt pour le terrain : ${place.label} (${formatBytes(bytes)} ajoutés au cache).`
  } catch (e) {
    prepareStatus.textContent = `Préparation impossible : ${(e as Error).message}`
    prepareStatus.dataset.tone = 'error'
  } finally {
    prepareButton.disabled = false
  }
})

// --- Je suis ici (téléphone) : la position GPS devient le point de vue et le lieu de calcul ---
const locateButton = byId<HTMLButtonElement>('locate')
locateButton.hidden = !platform.canLocate
locateButton.addEventListener('click', async () => {
  locateButton.disabled = true
  flashHint('Recherche de votre position…', 'info')
  try {
    const { lat, lon, accuracyM } = await platform.locate()
    placeMap.showPlace({ label: 'Ma position', lat, lon, kind: 'point' })
    lastPick = pickPoint(lat, lon)
    const place = await lastPick
    if (place) flashHint(`Position trouvée (à ${Math.round(accuracyM)} m près).`, 'info')
  } catch (e) {
    flashHint((e as Error).message, 'error')
  } finally {
    locateButton.disabled = false
  }
})

// --- Recherche ---
setupSearch(
  {
    form: byId('search-form'),
    input: byId('search-input'),
    button: byId('search-button'),
    message: byId('search-message'),
    results: byId('search-results')
  },
  (place) => {
    // Le lieu de calcul d'abord : il ne dépend pas de l'affichage de la carte.
    setCurrentPlace(place)
    placeMap.showPlace(place)
  }
)

// Montpellier et Brest ne sont disponibles en HD que sur ordinateur (serveurs sans CORS) : ni dans la
// liste ni dans les crédits du téléphone.
if (!platform.readsWithoutCors) {
  for (const id of ['hd-city-montpellier', 'hd-city-brest', 'credit-montpellier', 'credit-brest']) byId(id).remove()
}

// Étiquette « WIP » des bâtiments HD : la liste des villes s'ouvre d'un appui (téléphone) ou au survol.
for (const wrap of document.querySelectorAll<HTMLElement>('.wip-wrap')) {
  const button = wrap.querySelector<HTMLButtonElement>('.wip')!
  const setOpen = (open: boolean) => {
    wrap.classList.toggle('is-open', open)
    button.setAttribute('aria-expanded', String(open))
  }
  button.addEventListener('click', (e) => {
    e.stopPropagation()
    setOpen(!wrap.classList.contains('is-open'))
  })
  document.addEventListener('click', (e) => {
    if (!wrap.contains(e.target as Node)) setOpen(false)
  })
}
