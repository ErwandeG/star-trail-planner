import { app, BrowserWindow, session, shell } from 'electron'
import { join } from 'node:path'

// Ancien nom de l'appli (« Circumpolaire ») : on garde son dossier de données pour conserver
// les réglages, le dernier lieu et le cache des zones déjà chargées.
app.setPath('userData', join(app.getPath('appData'), 'circumpolaire'))

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 800,
    minHeight: 560,
    title: 'Star Trail Planner France',
    autoHideMenuBar: true,
    // Une fois empaquetée, l'appli prend l'icône de l'exécutable ; en développement, celle du dépôt.
    ...(app.isPackaged ? {} : { icon: join(__dirname, '../../build/icon.png') }),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  // Les liens externes (attributions de la carte) s'ouvrent dans le navigateur.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) {
    void win.loadURL(devUrl)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

/**
 * Maquettes 3D de Montpellier et de Brest : les serveurs des métropoles n'envoient pas d'en-têtes CORS.
 * On les ajoute à leurs réponses (et on répond à la vérification préalable) pour que l'appli puisse lire
 * les archives par morceaux. Seuls les dossiers de ces maquettes sont concernés.
 */
function allowHdArchives(): void {
  const filter = {
    urls: [
      'https://data.montpellier3m.fr/sites/default/files/ressources/*',
      'https://echanges.brest-metropole.fr/VIPDU72/3D/*'
    ]
  }
  session.defaultSession.webRequest.onHeadersReceived(filter, (details, callback) => {
    const headers = { ...details.responseHeaders }
    headers['Access-Control-Allow-Origin'] = ['*']
    headers['Access-Control-Allow-Headers'] = ['Range']
    headers['Access-Control-Expose-Headers'] = ['Content-Range, Content-Length']
    const preflight = details.method === 'OPTIONS'
    callback({ responseHeaders: headers, ...(preflight ? { statusLine: 'HTTP/1.1 204 No Content' } : {}) })
  })
}

app.whenReady().then(() => {
  allowHdArchives()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
