import type { Platform } from './index'

/** Ordinateur (Electron, ou navigateur en développement). */
export function desktopPlatform(): Platform {
  return {
    kind: 'desktop',
    touch: window.matchMedia('(pointer: coarse)').matches,
    canExportImage: true,
    onBack() {
      // Pas de bouton retour : Échap est géré par la vue 3D.
    },
    keepAwake() {
      // L'ordinateur gère sa mise en veille lui-même.
    }
  }
}
