import { App } from '@capacitor/app'
import { registerPlugin } from '@capacitor/core'
import type { Platform } from './index'

/** Plugin de l'app (android/.../ScreenPlugin.java) : écran maintenu allumé. */
const Screen = registerPlugin<{ keepAwake(options: { on: boolean }): Promise<void> }>('Screen')

/** Téléphone ou tablette Android (Capacitor). */
export function androidPlatform(): Platform {
  return {
    kind: 'android',
    touch: true,
    // Un lien de téléchargement ne fait rien dans la WebView : l'export arrivera avec le partage (jalon 4).
    canExportImage: false,
    onBack(handler) {
      void App.addListener('backButton', () => {
        if (!handler()) void App.exitApp()
      })
    },
    keepAwake(on) {
      void Screen.keepAwake({ on })
    }
  }
}
