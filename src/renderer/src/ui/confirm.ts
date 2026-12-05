/**
 * Boîte de confirmation aux couleurs de l'appli, à la place de window.confirm (fenêtre du système).
 * Échap, « Annuler » ou un clic hors de la boîte : refus.
 */
export interface ConfirmOptions {
  title: string
  message: string
  /** Libellé du bouton qui confirme (« Supprimer », « Vider »…). */
  confirm: string
  /** Action destructrice : le bouton qui confirme passe dans la couleur des erreurs. */
  danger?: boolean
}

export function askConfirm({ title, message, confirm, danger = false }: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog')
    dialog.className = 'confirm-dialog'
    dialog.setAttribute('aria-labelledby', 'confirm-title')
    dialog.setAttribute('aria-describedby', 'confirm-message')

    const h = document.createElement('h2')
    h.id = 'confirm-title'
    h.className = 'confirm-title'
    h.textContent = title
    const p = document.createElement('p')
    p.id = 'confirm-message'
    p.className = 'confirm-message'
    p.textContent = message

    const cancel = document.createElement('button')
    cancel.type = 'button'
    cancel.className = 'confirm-cancel'
    cancel.textContent = 'Annuler'
    const ok = document.createElement('button')
    ok.type = 'button'
    ok.className = danger ? 'confirm-ok is-danger' : 'confirm-ok'
    ok.textContent = confirm
    const actions = document.createElement('div')
    actions.className = 'confirm-actions'
    actions.append(cancel, ok)
    dialog.append(h, p, actions)

    let answered = false
    const close = (answer: boolean) => {
      if (answered) return
      answered = true
      dialog.close()
      dialog.remove()
      resolve(answer)
    }
    cancel.addEventListener('click', () => close(false))
    ok.addEventListener('click', () => close(true))
    // Échap : l'événement cancel du dialogue.
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault()
      close(false)
    })
    // Clic sur le fond (hors de la boîte) : refus.
    dialog.addEventListener('click', (e) => {
      if (e.target !== dialog) return
      const r = dialog.getBoundingClientRect()
      const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
      if (!inside) close(false)
    })

    document.body.append(dialog)
    dialog.showModal()
    // Le bouton sûr reçoit le focus : Entrée par réflexe n'efface rien.
    cancel.focus()
  })
}
