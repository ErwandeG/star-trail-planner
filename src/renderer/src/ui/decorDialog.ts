/**
 * Boîte « Télécharger les volumes 3D » : les réglages de l'espace Décor de la vue 3D (rayon des
 * volumes, arbres, bâtiments HD, relief lointain), choisis avant le téléchargement. Échap, « Annuler »
 * ou un clic hors de la boîte : rien n'est téléchargé.
 */
import type { Decor } from '../domain/spots'
import { RELIEF_DISTANCE_MAX_M, RELIEF_DISTANCE_MIN_M, clampReliefDistance } from '../domain/preferences'
import { SCENE_RADII_M, type SceneRadius } from '../domain/scene3d/terrain'

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (className) e.className = className
  if (text !== undefined) e.textContent = text
  return e
}

function switchButton(label: string, on: boolean, onChange: (on: boolean) => void): HTMLButtonElement {
  const b = el('button', 'switch')
  b.type = 'button'
  b.setAttribute('role', 'switch')
  b.setAttribute('aria-label', label)
  b.setAttribute('aria-checked', String(on))
  b.append(el('span', 'switch-knob'))
  b.addEventListener('click', () => {
    const next = b.getAttribute('aria-checked') !== 'true'
    b.setAttribute('aria-checked', String(next))
    onChange(next)
  })
  return b
}

function row(label: string, control: HTMLElement): HTMLElement {
  const r = el('div', 'decor-row')
  r.append(el('span', 'decor-label', label), control)
  return r
}

/** Demande le décor à télécharger pour `name` ; null si l'utilisateur renonce. */
export function askDecor(name: string, initial: Decor): Promise<Decor | null> {
  return new Promise((resolve) => {
    const decor: Decor = { ...initial }
    const dialog = el('dialog', 'confirm-dialog decor-dialog')
    dialog.setAttribute('aria-labelledby', 'decor-title')

    const title = el('h2', 'confirm-title', 'Télécharger les volumes 3D')
    title.id = 'decor-title'
    const intro = el(
      'p',
      'confirm-message',
      `« ${name} » : le décor choisi ici est gardé en cache pour la vue 3D sans réseau, et la vue 3D du spot reprendra ces réglages.`
    )

    // Volumes 3D jusqu'à : 50, 150 ou 500 m.
    const seg = el('div', 'seg')
    seg.setAttribute('role', 'group')
    seg.setAttribute('aria-label', 'Rayon des volumes 3D')
    const radiusButtons = SCENE_RADII_M.map((r) => {
      const b = el('button', '', `${r} m`)
      b.type = 'button'
      b.addEventListener('click', () => {
        decor.radius = r as SceneRadius
        showRadius()
      })
      seg.append(b)
      return b
    })
    const showRadius = () =>
      radiusButtons.forEach((b, i) => b.setAttribute('aria-pressed', String(SCENE_RADII_M[i] === decor.radius)))
    showRadius()

    // Relief lointain : interrupteur et distance en kilomètres.
    const km = el('input', 'num')
    km.type = 'number'
    km.min = String(RELIEF_DISTANCE_MIN_M / 1000)
    km.max = String(RELIEF_DISTANCE_MAX_M / 1000)
    km.step = '0.1'
    km.value = String(Math.round(decor.reliefDistanceM / 100) / 10)
    km.setAttribute('aria-label', 'Distance du relief en kilomètres')
    km.disabled = !decor.reliefOn
    km.addEventListener('change', () => {
      const v = Number(km.value)
      if (Number.isFinite(v)) decor.reliefDistanceM = clampReliefDistance(v * 1000)
      km.value = String(Math.round(decor.reliefDistanceM / 100) / 10)
    })
    const reliefBox = el('div', 'decor-relief')
    reliefBox.append(
      switchButton('Relief lointain', decor.reliefOn, (on) => {
        decor.reliefOn = on
        km.disabled = !on
      }),
      km,
      el('span', 'unit', 'km')
    )

    const cancel = el('button', 'confirm-cancel', 'Annuler')
    cancel.type = 'button'
    const ok = el('button', 'confirm-ok', 'Télécharger')
    ok.type = 'button'
    const actions = el('div', 'confirm-actions')
    actions.append(cancel, ok)

    dialog.append(
      title,
      intro,
      row('Volumes 3D jusqu’à', seg),
      row('Arbres', switchButton('Arbres', decor.showTrees, (on) => (decor.showTrees = on))),
      row('Bâtiments HD', switchButton('Bâtiments HD', decor.hdBuildings, (on) => (decor.hdBuildings = on))),
      row('Relief lointain', reliefBox),
      actions
    )

    let answered = false
    const close = (answer: Decor | null) => {
      if (answered) return
      answered = true
      dialog.close()
      dialog.remove()
      resolve(answer)
    }
    cancel.addEventListener('click', () => close(null))
    ok.addEventListener('click', () => {
      km.dispatchEvent(new Event('change')) // distance saisie sans quitter le champ
      close({ ...decor })
    })
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault()
      close(null)
    })
    dialog.addEventListener('click', (e) => {
      if (e.target !== dialog) return
      const r = dialog.getBoundingClientRect()
      const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
      if (!inside) close(null)
    })

    document.body.append(dialog)
    dialog.showModal()
    ok.focus()
  })
}
