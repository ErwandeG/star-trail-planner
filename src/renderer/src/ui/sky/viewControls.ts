/**
 * Commandes de la vue au doigt et au téléphone : gestes sur la vue (regarder, focale, tonneau, marcher,
 * viser le pôle) et visée en suivant l'orientation de l'appareil.
 */
import { franceDeclination } from '../../domain/deviceAim'
import { FOCAL_MAX_MM, FOCAL_MIN_MM } from '../../domain/optics'
import { setupDeviceAim } from './deviceAim'
import { setupGestures } from './gestures'
import { unwrapAzimuth, type SkyState } from './skyState'

/** Marche à deux doigts : mètres par pixel de glissement. */
const PAN_M_PER_PX = 0.05

export interface ViewControlsContext {
  canvas: HTMLCanvasElement
  /** Bouton « Viser avec le téléphone ». */
  aimButton: HTMLButtonElement
  /** Boutons qui reprennent la main sur le téléphone (viser le pôle, la Lune). */
  takeOverButtons: HTMLElement[]
  state: SkyState
  /** Champ vertical affiché à l'écran (degrés). */
  viewFovV(): number
  draw(): void
  syncInputs(): void
  renderHud(): void
  scheduleSky(): void
  rememberSettings(): void
  setRoll(deg: number): void
  walk(forward: number, right: number): void
  stopWalking(): void
  aimAtPole(): void
  showError(message: string): void
}

export function setupViewControls(ctx: ViewControlsContext): { stopAim(): void } {
  const { state } = ctx

  // Le focus quitte les curseurs : les flèches du clavier servent alors à marcher.
  ctx.canvas.tabIndex = 0
  ctx.canvas.addEventListener('pointerdown', () => ctx.canvas.focus())

  // --- Gestes : glisser pour tourner (on « attrape » le ciel) ; à deux doigts, pincer pour la focale,
  // tourner pour le tonneau, glisser pour marcher ; double toucher pour viser le pôle.
  let lookFrom = { az: 0, alt: 0 }
  let focalFrom = state.focalMm
  let rollFrom = state.roll
  setupGestures(
    ctx.canvas,
    {
      lookStart: () => {
        lookFrom = { az: state.azimuth, alt: state.altitude }
      },
      look: (dx, dy) => {
        if (aim.active) return // la vue suit le téléphone
        const degPerPx = ctx.viewFovV() / ctx.canvas.clientHeight
        state.azimuth = lookFrom.az - dx * degPerPx
        state.altitude = Math.max(-30, Math.min(90, lookFrom.alt + dy * degPerPx))
        ctx.draw()
      },
      pinchStart: () => {
        focalFrom = state.focalMm
      },
      pinch: (scale) => {
        // Écarter les doigts rapproche (focale plus longue), comme un zoom.
        const focal = Math.round(Math.min(FOCAL_MAX_MM, Math.max(FOCAL_MIN_MM, focalFrom * scale)))
        if (focal === state.focalMm) return
        state.focalMm = focal
        ctx.syncInputs()
        ctx.scheduleSky()
        ctx.rememberSettings()
        ctx.draw()
      },
      rotateStart: () => {
        rollFrom = state.roll
      },
      rotate: (deg) => {
        if (aim.active) return
        // L'image tourne avec les doigts, par degré entier (tonneau positif = image tournée dans le sens
        // horaire, comme un angle positif des doigts à l'écran).
        ctx.setRoll(Math.round(rollFrom + deg))
        ctx.syncInputs()
        ctx.renderHud()
      },
      // Doigts vers le haut : avancer ; vers la droite : pas de côté à droite.
      pan: (dx, dy) => ctx.walk(-dy * PAN_M_PER_PX, dx * PAN_M_PER_PX),
      panEnd: () => ctx.stopWalking(),
      doubleTap: () => ctx.aimAtPole()
    },
    () => state.inertia
  )

  // --- Viser avec le téléphone : la vue (azimut, hauteur, tonneau) suit l'appareil ---
  const aim = setupDeviceAim(
    (v) => {
      state.azimuth = unwrapAzimuth(v.azimuth, state.azimuth)
      state.altitude = Math.max(-30, Math.min(90, v.altitude))
      state.roll = Math.round(Math.max(-90, Math.min(90, v.roll)) * 2) / 2
      ctx.draw()
    },
    () => {
      showAim()
      ctx.showError('Boussole indisponible sur cet appareil : visez au doigt.')
    },
    () => franceDeclination(state.observer.lon)
  )
  function showAim(): void {
    ctx.aimButton.setAttribute('aria-pressed', String(aim.active))
    ctx.aimButton.classList.toggle('sky-btn-accent', aim.active)
  }
  const stopAim = () => {
    aim.stop()
    showAim()
  }
  for (const b of ctx.takeOverButtons) b.addEventListener('click', stopAim)
  ctx.aimButton.addEventListener('click', () => {
    if (aim.active) aim.stop()
    else aim.start()
    showAim()
    ctx.syncInputs()
  })

  return { stopAim }
}
