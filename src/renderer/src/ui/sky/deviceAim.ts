/**
 * Viser avec le téléphone : la vue 3D suit l'orientation de l'appareil (boussole et gyroscope, sans
 * permission). Mesures lissées pour que l'image ne tremble pas.
 */
import { deviceVectors, viewFromVectors, type Vec3 } from '../../domain/deviceAim'

/** Part de chaque nouvelle mesure dans la moyenne glissante (lissage). */
const SMOOTHING = 0.2
/** Sans mesure dans ce délai, l'appareil n'a pas de boussole utilisable. */
const NO_SENSOR_MS = 2000

export interface DeviceAim {
  readonly active: boolean
  start(): void
  stop(): void
}

export function setupDeviceAim(
  onView: (v: { azimuth: number; altitude: number; roll: number }) => void,
  onUnavailable: () => void,
  /** Déclinaison magnétique du lieu (degrés vers l'est), ajoutée à l'azimut. */
  declination: () => number
): DeviceAim {
  let active = false
  let view: Vec3 | null = null
  let up: Vec3 | null = null
  let watchdog: ReturnType<typeof setTimeout> | undefined

  const blend = (s: Vec3, v: Vec3): Vec3 => [
    s[0] + SMOOTHING * (v[0] - s[0]),
    s[1] + SMOOTHING * (v[1] - s[1]),
    s[2] + SMOOTHING * (v[2] - s[2])
  ]

  const onOrientation = (e: DeviceOrientationEvent) => {
    if (e.alpha === null || e.beta === null || e.gamma === null) return
    clearTimeout(watchdog)
    const v = deviceVectors(e.alpha, e.beta, e.gamma)
    view = view ? blend(view, v.view) : v.view
    up = up ? blend(up, v.up) : v.up
    const r = viewFromVectors(view, up)
    onView({ ...r, azimuth: (r.azimuth + declination() + 360) % 360 })
  }

  const stop = () => {
    active = false
    clearTimeout(watchdog)
    window.removeEventListener('deviceorientationabsolute', onOrientation as EventListener)
  }
  const start = () => {
    if (active) return
    active = true
    view = null
    up = null
    window.addEventListener('deviceorientationabsolute', onOrientation as EventListener)
    watchdog = setTimeout(() => {
      stop()
      onUnavailable()
    }, NO_SENSOR_MS)
  }
  return {
    get active() {
      return active
    },
    start,
    stop
  }
}
