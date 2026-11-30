// Génère le logo : la Polaire au centre et trois filés d'étoiles en arcs décalés, de plus en plus longs,
// en dégradé du bleu pâle au doré, sur une pastille ronde bleu nuit.
//   build/icon.png             512 × 512, pastille ronde (Windows, Linux, icônes Android classiques)
//   build/icon-foreground.png  432 × 432, filés et Polaire seuls, marges de l'icône adaptative Android
// Usage : npx electron scripts/make-icon.cjs
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const C = 256
/** Fond de la pastille (aussi fond de l'icône adaptative Android : res/values/ic_launcher_background.xml). */
const BACKGROUND = '#0f1d3d'
const rad = (d) => (d * Math.PI) / 180

/** Arc de rayon r, de l'angle a0 à a1 (degrés à l'écran : 0° à droite, 90° en bas). */
function arc(r, a0, a1) {
  const x0 = C + r * Math.cos(rad(a0))
  const y0 = C + r * Math.sin(rad(a0))
  const x1 = C + r * Math.cos(rad(a1))
  const y1 = C + r * Math.sin(rad(a1))
  return `M${x0.toFixed(1)} ${y0.toFixed(1)} A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`
}

// Trois filés : rayon, départ, arrivée.
const TRAILS = [
  [87, 120, 215],
  [141, 160, 285],
  [194, 165, 335]
]
const TRAIL_WIDTH = 36
/** Le dessin (filés compris) tient dans ce rayon autour du centre. */
const CONTENT_RADIUS = TRAILS[2][0] + TRAIL_WIDTH / 2

// Dégradé propre à chaque filé (boîte de l'arc) : chacun passe du bleu pâle, en bas à gauche, au doré.
const drawing = `
  <defs>
    <linearGradient id="trail" x1="0" y1="1" x2="1" y2="0">
      <stop offset="0" stop-color="#bfdbfe"/>
      <stop offset="1" stop-color="#fde68a"/>
    </linearGradient>
  </defs>
  ${TRAILS.map(([r, a, b]) => `<path d="${arc(r, a, b)}" stroke="url(#trail)" stroke-width="${TRAIL_WIDTH}" fill="none" stroke-linecap="round"/>`).join('\n  ')}
  <circle cx="${C}" cy="${C}" r="32" fill="#fdf6dc"/>`

const icon = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <circle cx="${C}" cy="${C}" r="248" fill="${BACKGROUND}"/>${drawing}
</svg>`

// Icône adaptative Android : 108 unités, dont seul le disque central de 66 est sûr d'être visible.
const side = (CONTENT_RADIUS * 2 * 108) / 66
const foreground = `<svg xmlns="http://www.w3.org/2000/svg" width="432" height="432" viewBox="${C - side / 2} ${C - side / 2} ${side} ${side}">${drawing}
</svg>`

async function render(win, svg, size, file) {
  const html = `<html><body style="margin:0;background:transparent">${svg}</body></html>`
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
  await new Promise((r) => setTimeout(r, 400))
  const image = (await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size })).resize({
    width: size,
    height: size,
    quality: 'best'
  })
  fs.writeFileSync(file, image.toPNG())
  console.log(`Écrit : ${file} (${size} × ${size})`)
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 512,
    height: 512,
    show: false,
    frame: false,
    transparent: true,
    webPreferences: { offscreen: true }
  })
  const dir = path.join(__dirname, '..', 'build')
  fs.mkdirSync(dir, { recursive: true })
  await render(win, icon, 512, path.join(dir, 'icon.png'))
  await render(win, foreground, 432, path.join(dir, 'icon-foreground.png'))
  app.quit()
})
