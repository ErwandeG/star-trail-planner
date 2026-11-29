/**
 * Gestes sur la vue 3D : un doigt (ou la souris) pour regarder autour ; à deux doigts, pincer pour la
 * focale, tourner pour le tonneau, glisser pour marcher ; double toucher pour viser le pôle.
 *
 * À deux doigts, le premier geste qui dépasse nettement son seuil est retenu jusqu'au relâchement : un
 * pincement ne fait pas tourner la vue, un glissement ne change pas la focale.
 */

export interface Pt {
  x: number
  y: number
}

/** Position relative de deux doigts. */
export interface TwoFinger {
  distance: number
  /** Angle du segment entre les doigts (degrés, sens des aiguilles d'une montre à l'écran). */
  angleDeg: number
  center: Pt
}

export type TwoFingerMode = 'pinch' | 'rotate' | 'pan'

/** Seuils de reconnaissance : 10 % d'écart, 10° de rotation, 30 px de glissement. */
export const PINCH_THRESHOLD = Math.log(1.1)
export const ROTATE_THRESHOLD_DEG = 10
export const PAN_THRESHOLD_PX = 30

export function twoFinger(a: Pt, b: Pt): TwoFinger {
  return {
    distance: Math.hypot(b.x - a.x, b.y - a.y),
    angleDeg: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI,
    center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  }
}

/** Écart entre deux angles, ramené dans ]−180°, 180°]. */
export function angleDiff(to: number, from: number): number {
  let d = (to - from) % 360
  if (d <= -180) d += 360
  if (d > 180) d -= 360
  return d
}

/**
 * Geste reconnu entre la pose des deux doigts et maintenant : celui qui dépasse le plus son seuil,
 * ou null tant qu'aucun ne le dépasse.
 */
export function pickMode(start: TwoFinger, now: TwoFinger): TwoFingerMode | null {
  const scores: [TwoFingerMode, number][] = [
    ['pinch', Math.abs(Math.log(now.distance / Math.max(1, start.distance))) / PINCH_THRESHOLD],
    ['rotate', Math.abs(angleDiff(now.angleDeg, start.angleDeg)) / ROTATE_THRESHOLD_DEG],
    ['pan', Math.hypot(now.center.x - start.center.x, now.center.y - start.center.y) / PAN_THRESHOLD_PX]
  ]
  const [mode, score] = scores.reduce((best, s) => (s[1] > best[1] ? s : best))
  return score >= 1 ? mode : null
}

export interface GestureHandlers {
  /** Un doigt (ou la souris) se pose : point de départ du regard. */
  lookStart(): void
  /** Déplacement depuis le départ (px). */
  look(dx: number, dy: number): void
  pinchStart(): void
  /** Rapport des écarts entre les doigts depuis le début du pincement. */
  pinch(scale: number): void
  rotateStart(): void
  /** Rotation des doigts depuis le début du geste (degrés, sens des aiguilles d'une montre). */
  rotate(deg: number): void
  /** Glissement à deux doigts depuis le dernier appel (px). */
  pan(dx: number, dy: number): void
  panEnd(): void
  /** Double toucher (au doigt seulement : le double clic de la souris ne change rien). */
  doubleTap(): void
}

/** Inertie : vitesse minimale au lâcher (px/ms) et temps d'amortissement (ms). */
const INERTIA_MIN_SPEED = 0.3
const INERTIA_DECAY_MS = 300
const INERTIA_STOP_SPEED = 0.02

/**
 * Vitesse du doigt (px/ms) d'après ses dernières positions (80 dernières ms), pour l'inertie.
 * null s'il n'y a pas assez de mouvement récent.
 */
export function releaseVelocity(samples: { t: number; x: number; y: number }[], now: number): Pt | null {
  const recent = samples.filter((s) => now - s.t <= 80)
  if (recent.length < 2) return null
  const a = recent[0]
  const b = recent[recent.length - 1]
  const dt = b.t - a.t
  if (dt <= 0) return null
  return { x: (b.x - a.x) / dt, y: (b.y - a.y) / dt }
}

const TAP_MAX_MS = 250
const TAP_MAX_MOVE_PX = 12
const DOUBLE_TAP_MS = 320
const DOUBLE_TAP_PX = 40

export function setupGestures(
  target: HTMLElement,
  h: GestureHandlers,
  /** Inertie du regard au doigt : la vue continue un peu après le lâcher, en ralentissant. */
  inertia: () => boolean = () => false
): void {
  const pointers = new Map<number, Pt>()
  let samples: { t: number; x: number; y: number }[] = []
  let glide = 0
  const stopGlide = () => {
    cancelAnimationFrame(glide)
    glide = 0
  }
  let lookOrigin: Pt | null = null
  let two: { start: TwoFinger; mode: TwoFingerMode | null; lastCenter: Pt } | null = null
  let tap: { t: number; p: Pt; touch: boolean } | null = null
  let lastTap: { t: number; p: Pt } | null = null

  const pair = (): [Pt, Pt] => {
    const [a, b] = [...pointers.values()]
    return [a, b]
  }
  const beginLook = (p: Pt) => {
    lookOrigin = { ...p }
    h.lookStart()
  }

  target.addEventListener('pointerdown', (e) => {
    stopGlide()
    try {
      target.setPointerCapture(e.pointerId)
    } catch {
      // Pointeur déjà relâché : sans importance.
    }
    const p = { x: e.clientX, y: e.clientY }
    pointers.set(e.pointerId, p)
    if (pointers.size === 1) {
      beginLook(p)
      samples = [{ t: performance.now(), x: p.x, y: p.y }]
      tap = { t: performance.now(), p, touch: e.pointerType === 'touch' }
    } else if (pointers.size === 2) {
      lookOrigin = null
      tap = null
      const start = twoFinger(...pair())
      two = { start, mode: null, lastCenter: start.center }
    }
  })

  target.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId)
    if (!p) return
    p.x = e.clientX
    p.y = e.clientY
    if (pointers.size === 1 && lookOrigin) {
      const dx = p.x - lookOrigin.x
      const dy = p.y - lookOrigin.y
      if (tap && Math.hypot(dx, dy) > TAP_MAX_MOVE_PX) tap = null
      const t = performance.now()
      samples.push({ t, x: p.x, y: p.y })
      if (samples.length > 12) samples.shift()
      h.look(dx, dy)
      return
    }
    if (pointers.size !== 2 || !two) return
    const now = twoFinger(...pair())
    if (!two.mode) {
      two.mode = pickMode(two.start, now)
      if (two.mode === 'pinch') h.pinchStart()
      else if (two.mode === 'rotate') h.rotateStart()
      else if (two.mode === 'pan') two.lastCenter = two.start.center
      if (!two.mode) return
    }
    if (two.mode === 'pinch') h.pinch(now.distance / Math.max(1, two.start.distance))
    else if (two.mode === 'rotate') h.rotate(angleDiff(now.angleDeg, two.start.angleDeg))
    else {
      h.pan(now.center.x - two.lastCenter.x, now.center.y - two.lastCenter.y)
      two.lastCenter = now.center
    }
  })

  const release = (e: PointerEvent) => {
    if (!pointers.delete(e.pointerId)) return
    if (two && pointers.size < 2) {
      if (two.mode === 'pan') h.panEnd()
      two = null
      // Il reste un doigt : il reprend le regard d'où il est, sans saut.
      if (pointers.size === 1) beginLook([...pointers.values()][0])
      return
    }
    if (pointers.size === 0) {
      const t = performance.now()
      // Inertie (au doigt) : le regard continue sur sa lancée et s'arrête en douceur.
      const v = e.pointerType === 'touch' && lookOrigin && inertia() ? releaseVelocity(samples, t) : null
      if (v && lookOrigin && Math.hypot(v.x, v.y) >= INERTIA_MIN_SPEED) {
        const origin = lookOrigin
        let dx = e.clientX - origin.x
        let dy = e.clientY - origin.y
        let vx = v.x
        let vy = v.y
        let last = t
        const step = (now: number) => {
          const dt = Math.min(50, now - last)
          last = now
          dx += vx * dt
          dy += vy * dt
          const k = Math.exp(-dt / INERTIA_DECAY_MS)
          vx *= k
          vy *= k
          h.look(dx, dy)
          glide = Math.hypot(vx, vy) > INERTIA_STOP_SPEED ? requestAnimationFrame(step) : 0
        }
        glide = requestAnimationFrame(step)
      }
      lookOrigin = null
      if (tap && tap.touch && t - tap.t <= TAP_MAX_MS) {
        if (lastTap && t - lastTap.t <= DOUBLE_TAP_MS && Math.hypot(tap.p.x - lastTap.p.x, tap.p.y - lastTap.p.y) <= DOUBLE_TAP_PX) {
          lastTap = null
          h.doubleTap()
        } else {
          lastTap = { t, p: tap.p }
        }
      }
      tap = null
    }
  }
  target.addEventListener('pointerup', release)
  target.addEventListener('pointercancel', release)
}
