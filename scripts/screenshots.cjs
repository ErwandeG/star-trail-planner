// Capture d'écran de la carte pour le README (docs/carte.webp), en 1440 × 900, place de la Cathédrale
// à Strasbourg, pollution lumineuse coupée. Les vues 3D du README sont des captures faites à la main.
// Il faut l'interface en route (npm run dev, ou le serveur « interface » sur le port 5199).
// Usage : npx electron scripts/screenshots.cjs [adresse de l'interface]
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const URL = process.argv.find((a) => a.startsWith('http')) ?? 'http://localhost:5199'
const W = 1440
const H = 900
const DOCS = path.join(__dirname, '..', 'docs')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
// Profil à part : ni les réglages ni le cache de l'utilisateur ne sont touchés.
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'stp-captures-')))

async function capture(win, name) {
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: W, height: H })
  // PNG ici ; le README utilise la version WebP, plus légère (conversion à part).
  fs.writeFileSync(path.join(DOCS, name), image.toPNG())
  console.log(`Écrit : docs/${name}`)
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: W, height: H, useContentSize: true, show: false, webPreferences: { offscreen: true } })
  const js = (code) => win.webContents.executeJavaScript(code)
  await win.loadURL(URL)
  await sleep(3000)
  fs.mkdirSync(DOCS, { recursive: true })

  // Lieu : place de la Cathédrale, choisie dans les résultats de la recherche.
  await js(`document.getElementById('search-input').value = 'Place de la Cathédrale Strasbourg';
    document.getElementById('search-button').click()`)
  await sleep(3000)
  await js(`document.querySelector('#search-results .result').click()`)
  await sleep(2000)
  // Pollution lumineuse coupée, carte du quartier.
  await js(`const s = document.querySelector('.leaflet-control .switch'); if (s.getAttribute('aria-checked') === 'true') s.click()`)
  for (let i = 0; i < 2; i++) {
    await js(`document.querySelector('.leaflet-control-zoom-out').click()`)
    await sleep(700)
  }
  await sleep(5000)
  await capture(win, 'carte.png')

  app.quit()
})
