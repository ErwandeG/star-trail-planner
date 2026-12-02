import type { CapacitorConfig } from '@capacitor/cli'

/**
 * Version Android (Capacitor) : la même interface que la version desktop, construite par
 * electron-vite dans out/renderer puis copiée dans android/ (npm run android:sync).
 */
const config: CapacitorConfig = {
  appId: 'io.github.erwandeg.startrailplanner',
  appName: 'Star Trail Planner France',
  webDir: 'out/renderer',
  server: {
    // Interface servie depuis l'APK uniquement, en https://localhost : aucune adresse distante
    // chargée, pas de trafic en clair.
    androidScheme: 'https',
    cleartext: false
  },
  android: {
    // Pas de ressource http dans une page https.
    allowMixedContent: false,
    // Débogage de la WebView : seulement dans les APK de développement (debug), jamais dans l'APK
    // publié (comportement par défaut de Capacitor, laissé explicite).
    webContentsDebuggingEnabled: undefined
  }
}

export default config
