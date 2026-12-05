/**
 * Mise en page téléphone : quatre onglets en bas (Carte, Spots, Calendrier, Ciel) au lieu du panneau latéral,
 * et les réglages de la vue 3D dans un tiroir qui monte depuis le bas.
 *
 * Elle s'active sur un écran étroit, ou tactile et peu haut (téléphone en paysage) : classe `phone` sur
 * <html>, onglet courant dans `data-tab`, tiroir ouvert avec la classe `sheet-open`. Tout le reste est
 * dans la feuille de style ; la version desktop n'est pas touchée.
 */

/** Écran de téléphone, en portrait ou en paysage. */
export const PHONE_QUERY = '(max-width: 760px), (pointer: coarse) and (max-height: 520px)'

export type PhoneTab = 'map' | 'spots' | 'calendar' | 'sky'

export interface PhoneLayout {
  /** La mise en page téléphone est active. */
  isPhone(): boolean
  readonly current: PhoneTab
  /** Affiche un onglet (sans rien ouvrir ni fermer : c'est le rôle de onSelect). */
  show(tab: PhoneTab): void
  /** Ferme le tiroir des réglages ; renvoie true s'il était ouvert. */
  closeSheet(): boolean
}

export function setupPhoneLayout(
  el: {
    root: HTMLElement
    tabBar: HTMLElement
    tabs: Record<PhoneTab, HTMLButtonElement>
    openSheet: HTMLButtonElement
    closeSheet: HTMLButtonElement
    /** Le tiroir (panneau des réglages) et sa poignée, qu'on fait glisser vers le bas pour le ranger. */
    sheet: HTMLElement
    sheetHandle: HTMLElement
    /** Éléments déplacés sur téléphone (par exemple la recherche, en haut de la carte), et remis en place sinon. */
    moves?: { node: HTMLElement; phoneParent: HTMLElement }[]
  },
  /** Toucher un onglet : à l'appelant d'ouvrir ou de fermer la vue 3D, puis d'appeler show. */
  onSelect: (tab: PhoneTab) => void
): PhoneLayout {
  const media = window.matchMedia(PHONE_QUERY)
  let current: PhoneTab = 'map'

  const setSheet = (open: boolean) => {
    el.root.classList.toggle('sheet-open', open)
    el.openSheet.setAttribute('aria-expanded', String(open))
  }

  const homes = (el.moves ?? []).map((m) => ({ ...m, parent: m.node.parentElement!, next: m.node.nextSibling }))
  const apply = () => {
    const phone = media.matches
    el.root.classList.toggle('phone', phone)
    for (const m of homes) {
      if (phone) m.phoneParent.append(m.node)
      else m.parent.insertBefore(m.node, m.next)
    }
    el.tabBar.hidden = !phone
    if (!phone) setSheet(false)
    // La carte (Leaflet) et la vue 3D se recalent sur le redimensionnement.
    window.dispatchEvent(new Event('resize'))
  }

  const show = (tab: PhoneTab) => {
    current = tab
    el.root.dataset.tab = tab
    for (const [name, button] of Object.entries(el.tabs)) button.setAttribute('aria-selected', String(name === tab))
    setSheet(false)
    window.dispatchEvent(new Event('resize'))
  }

  for (const [name, button] of Object.entries(el.tabs) as [PhoneTab, HTMLButtonElement][]) {
    button.addEventListener('click', () => {
      if (name !== current) onSelect(name)
    })
  }
  el.openSheet.addEventListener('click', () => setSheet(!el.root.classList.contains('sheet-open')))
  el.closeSheet.addEventListener('click', () => setSheet(false))

  // Glisser la poignée vers le bas : le tiroir suit le doigt ; au-delà de 70 px (ou d'un geste vif),
  // il se range, sinon il revient.
  let drag: { id: number; y0: number; t0: number; dy: number } | null = null
  el.sheetHandle.addEventListener('pointerdown', (e) => {
    if (e.target === el.closeSheet || !el.root.classList.contains('sheet-open')) return
    drag = { id: e.pointerId, y0: e.clientY, t0: performance.now(), dy: 0 }
    try {
      el.sheetHandle.setPointerCapture(e.pointerId)
    } catch {
      // Pointeur déjà relâché : sans importance.
    }
    el.sheet.classList.add('is-dragging')
  })
  el.sheetHandle.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return
    drag.dy = Math.max(0, e.clientY - drag.y0)
    el.sheet.style.transform = `translateY(${drag.dy}px)`
  })
  const endDrag = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return
    const speed = drag.dy / Math.max(1, performance.now() - drag.t0) // px/ms
    el.sheet.classList.remove('is-dragging')
    if (drag.dy > 70 || (drag.dy > 20 && speed > 0.5)) {
      // Rangé depuis la position du doigt (et non depuis le haut) : on retire le décalage une image après.
      setSheet(false)
      requestAnimationFrame(() => (el.sheet.style.transform = ''))
    } else {
      el.sheet.style.transform = ''
    }
    drag = null
  }
  el.sheetHandle.addEventListener('pointerup', endDrag)
  el.sheetHandle.addEventListener('pointercancel', endDrag)
  media.addEventListener('change', apply)

  show('map')
  apply()

  return {
    isPhone: () => media.matches,
    get current() {
      return current
    },
    show,
    closeSheet() {
      if (!el.root.classList.contains('sheet-open')) return false
      setSheet(false)
      return true
    }
  }
}
