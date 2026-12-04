import type { Platform } from './index'

/** Ordinateur (Electron, ou navigateur en développement). */
export function desktopPlatform(): Platform {
  return {
    kind: 'desktop',
    touch: window.matchMedia('(pointer: coarse)').matches,
    canExportImage: true,
    /** Propose l'enregistrement du PNG (Electron ouvre la boîte « Enregistrer sous »). */
    async saveImage(canvas, fileName) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!blob) throw new Error('Image impossible à produire')
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = fileName
      document.body.append(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    },
    onBack() {
      // Pas de bouton retour : Échap est géré par la vue 3D.
    },
    keepAwake() {
      // L'ordinateur gère sa mise en veille lui-même.
    },
    canLocate: false,
    readsWithoutCors: true,
    locate() {
      return Promise.reject(new Error('Position indisponible sur ordinateur.'))
    }
  }
}
