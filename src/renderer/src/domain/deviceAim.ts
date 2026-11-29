/**
 * Viser avec le téléphone : de l'orientation de l'appareil (événement deviceorientationabsolute du
 * navigateur) à la visée de la vue 3D, comme si l'on regardait à travers l'objectif arrière.
 *
 * Repère terrestre : x = Est, y = Nord (magnétique), z = haut. Repère de l'appareil : x vers la droite
 * de l'écran, y vers le haut de l'écran, z sortant de l'écran vers l'utilisateur.
 */

export type Vec3 = [number, number, number]

const RAD = Math.PI / 180

/**
 * Direction de visée de l'objectif arrière (−z de l'appareil) et haut de l'écran (+y), dans le repère
 * terrestre, d'après les angles alpha, bêta, gamma (degrés, convention W3C Z-X'-Y'').
 */
export function deviceVectors(alphaDeg: number, betaDeg: number, gammaDeg: number): { view: Vec3; up: Vec3 } {
  const cA = Math.cos(alphaDeg * RAD)
  const sA = Math.sin(alphaDeg * RAD)
  const cB = Math.cos(betaDeg * RAD)
  const sB = Math.sin(betaDeg * RAD)
  const cG = Math.cos(gammaDeg * RAD)
  const sG = Math.sin(gammaDeg * RAD)
  // Matrice de rotation appareil → Terre (spécification W3C DeviceOrientation).
  const m12 = -cB * sA
  const m13 = cG * sA * sB + cA * sG
  const m22 = cA * cB
  const m23 = sA * sG - cA * cG * sB
  const m32 = sB
  const m33 = cB * cG
  return { view: [-m13, -m23, -m33], up: [m12, m22, m32] }
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}

/**
 * Azimut (degrés depuis le nord, vers l'est), hauteur et tonneau de la vue 3D pour une direction de
 * visée et un haut d'écran. Tonneau positif = image tournée dans le sens horaire (le téléphone penché
 * vers la gauche), comme dans la vue 3D.
 */
export function viewFromVectors(view: Vec3, up: Vec3): { azimuth: number; altitude: number; roll: number } {
  const d = norm(view)
  const azimuth = (Math.atan2(d[0], d[1]) / RAD + 360) % 360
  const altitude = Math.asin(Math.max(-1, Math.min(1, d[2]))) / RAD
  // Repère de référence sans tonneau : la droite horizontale de la visée et le « haut » qui en découle.
  let right = cross(d, [0, 0, 1])
  if (Math.hypot(right[0], right[1], right[2]) < 1e-6) right = [1, 0, 0] // visée au zénith ou au nadir
  right = norm(right)
  const upRef = cross(right, d)
  const tilt = Math.atan2(dot(up, right), dot(up, upRef)) / RAD // téléphone penché vers la droite : positif
  return { azimuth, altitude, roll: -tilt }
}

/**
 * Déclinaison magnétique en France métropolitaine (degrés, positive vers l'est), approchée par la
 * longitude : environ −0,5° à Brest, +1,5° à Paris, +3° à Strasbourg (2025-2026). L'écart au modèle
 * mondial (WMM) reste inférieur à 1°, bien moins que l'imprécision d'une boussole de téléphone.
 */
export function franceDeclination(lonDeg: number): number {
  return 0.8 + 0.29 * lonDeg
}
