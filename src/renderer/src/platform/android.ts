import { App } from '@capacitor/app'
import { registerPlugin } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { Geolocation } from '@capacitor/geolocation'
import { Share } from '@capacitor/share'
import type { Platform } from './index'

/** Plugin de l'app (android/.../ScreenPlugin.java) : écran maintenu allumé. */
const Screen = registerPlugin<{ keepAwake(options: { on: boolean }): Promise<void> }>('Screen')

/** Téléphone ou tablette Android (Capacitor). */
export function androidPlatform(): Platform {
  return {
    kind: 'android',
    touch: true,
    canExportImage: true,
    /** Image écrite dans le cache de l'app, puis feuille de partage d'Android (galerie, messagerie…). */
    async saveImage(canvas, fileName) {
      const data = canvas.toDataURL('image/png').split(',')[1]
      if (!data) throw new Error('Image impossible à produire')
      const file = await Filesystem.writeFile({ path: fileName, data, directory: Directory.Cache })
      try {
        await Share.share({ title: 'Star Trail Planner France', files: [file.uri], dialogTitle: 'Partager l’image' })
      } catch (e) {
        // Partage annulé par l'utilisateur : rien à signaler.
        if (!/cancel/i.test((e as Error).message)) throw e
      }
    },
    onBack(handler) {
      void App.addListener('backButton', () => {
        if (!handler()) void App.exitApp()
      })
    },
    keepAwake(on) {
      void Screen.keepAwake({ on })
    },
    canLocate: true,
    readsWithoutCors: false,
    async locate() {
      let perm = await Geolocation.checkPermissions()
      if (perm.location !== 'granted') perm = await Geolocation.requestPermissions({ permissions: ['location'] })
      if (perm.location !== 'granted') {
        throw new Error('Localisation refusée : autorisez-la dans les réglages du téléphone pour utiliser « Je suis ici ».')
      }
      try {
        const p = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 })
        return { lat: p.coords.latitude, lon: p.coords.longitude, accuracyM: p.coords.accuracy }
      } catch {
        throw new Error('Position introuvable : vérifiez que la localisation du téléphone est activée.')
      }
    }
  }
}
