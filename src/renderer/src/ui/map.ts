import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { zoomFor, type Place } from '../domain/place'
import {
  LP_BOUNDS,
  LP_CREDIT,
  LP_MAP_IMAGE,
  isLightPollutionOn,
  onLightPollutionChange,
  setLightPollutionOn
} from '../services/lightPollutionMap'
import { fetchCached } from '../services/cache'
import { PLAN_IGN_URL } from '../services/mapTiles'

/**
 * Couche Plan IGN dont les tuiles passent par le cache disque : une zone déjà vue (ou préparée pour le
 * terrain) reste lisible sans réseau.
 */
export function cachedPlanLayer(options: L.TileLayerOptions): L.TileLayer {
  const Layer = L.TileLayer.extend({
    createTile(this: L.TileLayer, coords: L.Coords, done: L.DoneCallback): HTMLElement {
      const img = document.createElement('img')
      img.alt = ''
      img.setAttribute('role', 'presentation')
      fetchCached(this.getTileUrl(coords), 15_000)
        .then((buf) => {
          const url = URL.createObjectURL(new Blob([buf], { type: 'image/png' }))
          img.onload = () => {
            URL.revokeObjectURL(url)
            done(undefined, img)
          }
          img.onerror = () => {
            URL.revokeObjectURL(url)
            done(new Error('Tuile illisible'), img)
          }
          img.src = url
        })
        .catch((e: Error) => done(e, img))
      return img
    }
  })
  return new (Layer as unknown as new (url: string, o: L.TileLayerOptions) => L.TileLayer)(PLAN_IGN_URL, options)
}

export interface PlaceMap {
  showPlace(place: Place): void
  /** Déplace le point sans changer le zoom (retour de la vue 3D). */
  movePoint(place: Place): void
  /** Place le point sans bouger la carte (clic sur la carte). */
  setPoint(place: Place): void
  /** Étoiles de Mes spots ; un clic sur l'une la signale à `onSpot`. */
  setSpots(spots: readonly MapSpot[]): void
}

export interface MapSpot {
  id: string
  name: string
  lat: number
  lon: number
}

const STAR_ICON = L.divIcon({
  className: 'spot-marker',
  html: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"/></svg>',
  iconSize: [22, 22],
  iconAnchor: [11, 12]
})

export function createMap(
  container: HTMLElement,
  initial: Place,
  /** Simple clic : choisit le point. */
  onPick: (lat: number, lon: number) => void,
  /** Double clic : ouvre la vue 3D depuis ce point. */
  onOpen: (lat: number, lon: number) => void,
  /** Clic sur l'étoile d'un spot. */
  onSpot: (id: string) => void
): PlaceMap {
  const map = L.map(container, {
    center: [initial.lat, initial.lon],
    zoom: zoomFor(initial.kind),
    minZoom: 5,
    maxZoom: 19,
    // La métropole et un peu de marge : on ne se perd pas au milieu de l'océan.
    maxBounds: L.latLngBounds([39.5, -9], [53, 13]),
    maxBoundsViscosity: 0.8,
    // Le double clic ouvre la vue 3D : le zoom reste à la molette et aux boutons.
    doubleClickZoom: false
  })

  cachedPlanLayer({
    maxZoom: 19,
    tileSize: 256,
    attribution:
      '<a href="https://www.ign.fr/" target="_blank" rel="noopener">© IGN</a> — Plan IGN'
  }).addTo(map)

  L.control.scale({ imperial: false }).addTo(map)

  // La carte se recale quand son conteneur change de taille (fenêtre redimensionnée).
  new ResizeObserver(() => map.invalidateSize()).observe(container)

  // Un cercle plutôt qu'une icône image : pas de fichier à embarquer.
  // Au-dessus de la pollution lumineuse (couche 400) : les étoiles des spots (410), puis le point (420).
  map.createPane('spots').style.zIndex = '410'
  map.createPane('place').style.zIndex = '420'
  const marker = L.circleMarker([initial.lat, initial.lon], {
    pane: 'place',
    radius: 8,
    color: '#ffffff',
    weight: 2,
    fillColor: '#2563eb',
    fillOpacity: 1
  }).addTo(map)
  marker.bindTooltip(initial.label)

  // Mes spots : une étoile par spot, sous le point du lieu de calcul.
  const spotLayer = L.layerGroup().addTo(map)

  map.on('click', (e: L.LeafletMouseEvent) => onPick(e.latlng.lat, e.latlng.lng))
  map.on('dblclick', (e: L.LeafletMouseEvent) => onOpen(e.latlng.lat, e.latlng.lng))
  // Appui long au doigt (le navigateur le signale comme un menu contextuel) : choisit le point, puis ouvre
  // la vue 3D depuis celui-ci, comme le double appui. Le clic droit à la souris reste sans effet.
  map.on('contextmenu', (e: L.LeafletMouseEvent) => {
    const type = (e.originalEvent as Partial<PointerEvent>).pointerType
    const touch = type ? type === 'touch' : matchMedia('(pointer: coarse)').matches
    if (!touch) return
    onPick(e.latlng.lat, e.latlng.lng)
    onOpen(e.latlng.lat, e.latlng.lng)
  })

  // Pollution lumineuse : couche de l'atlas et interrupteur, en haut à droite de la carte.
  const lpLayer = L.imageOverlay(
    LP_MAP_IMAGE,
    L.latLngBounds([LP_BOUNDS.south, LP_BOUNDS.west], [LP_BOUNDS.north, LP_BOUNDS.east]),
    { opacity: 0.85, interactive: false, attribution: LP_CREDIT }
  )
  const LpControl = L.Control.extend({
    onAdd() {
      const box = L.DomUtil.create('div', 'lp-control')
      box.innerHTML =
        '<span class="lp-label">Pollution lumineuse</span>' +
        '<button class="switch" type="button" role="switch" aria-checked="false" aria-label="Pollution lumineuse" ' +
        'title="Atlas de David Lorenz (2025) : affiché sur la carte, et pris en compte dans la vue 3D (étoiles visibles, lueur à l’horizon)">' +
        '<span class="switch-knob"></span></button>'
      L.DomEvent.disableClickPropagation(box)
      const sw = box.querySelector('button')!
      sw.addEventListener('click', () => setLightPollutionOn(!isLightPollutionOn()))
      const show = (on: boolean) => {
        sw.setAttribute('aria-checked', String(on))
        if (on) lpLayer.addTo(map)
        else lpLayer.remove()
      }
      onLightPollutionChange(show)
      show(isLightPollutionOn())
      return box
    }
  })
  new LpControl({ position: 'topright' }).addTo(map)

  return {
    setSpots(spots) {
      spotLayer.clearLayers()
      for (const s of spots) {
        L.marker([s.lat, s.lon], { icon: STAR_ICON, keyboard: false, pane: 'spots' })
          .bindTooltip(s.name, { direction: 'top', offset: [0, -10] })
          .on('click', () => onSpot(s.id))
          .addTo(spotLayer)
      }
    },
    showPlace(place) {
      marker.setLatLng([place.lat, place.lon])
      marker.setTooltipContent(place.label)
      // Carte cachée (téléphone, autre onglet) : pas d'animation, elle échouerait sur une carte sans
      // taille ; la carte se recale quand elle réapparaît.
      const size = map.getSize()
      if (size.x === 0 || size.y === 0) map.setView([place.lat, place.lon], zoomFor(place.kind), { animate: false })
      else map.flyTo([place.lat, place.lon], zoomFor(place.kind), { duration: 0.8 })
    },
    setPoint(place) {
      marker.setLatLng([place.lat, place.lon])
      marker.setTooltipContent(place.label)
    },
    movePoint(place) {
      marker.setLatLng([place.lat, place.lon])
      marker.setTooltipContent(place.label)
      // La carte était cachée pendant la vue 3D : on lui redonne sa taille avant de la recentrer.
      map.invalidateSize()
      map.panTo([place.lat, place.lon], { animate: false })
    }
  }
}
