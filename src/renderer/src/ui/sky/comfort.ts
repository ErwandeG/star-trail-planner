/**
 * Confort d'usage de nuit : mode nuit rouge (tout l'écran), écran maintenu allumé pendant la vue 3D
 * (téléphone), inertie du regard au doigt. Réglages enregistrés avec ceux de la vue.
 */
import { platform } from '../../platform'
import type { SkyState } from './skyState'

export function setupComfort(
  el: { nightOn: HTMLButtonElement; awakeOn: HTMLButtonElement; inertiaOn: HTMLButtonElement },
  state: SkyState,
  isOpen: () => boolean,
  rememberSettings: () => void
): { apply(): void } {
  const apply = () => {
    document.documentElement.classList.toggle('night-red', state.nightRed)
    el.nightOn.setAttribute('aria-checked', String(state.nightRed))
    el.awakeOn.setAttribute('aria-checked', String(state.keepAwake))
    el.inertiaOn.setAttribute('aria-checked', String(state.inertia))
    platform.keepAwake(isOpen() && state.keepAwake)
  }
  const toggle = (key: 'nightRed' | 'keepAwake' | 'inertia') => () => {
    state[key] = !state[key]
    apply()
    rememberSettings()
  }
  el.nightOn.addEventListener('click', toggle('nightRed'))
  el.awakeOn.addEventListener('click', toggle('keepAwake'))
  el.inertiaOn.addEventListener('click', toggle('inertia'))
  apply()
  return { apply }
}
