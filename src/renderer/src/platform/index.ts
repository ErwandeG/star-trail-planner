/**
 * Ce qui dépend de l'appareil (ordinateur ou téléphone Android). Le reste de l'interface passe par
 * `platform` et ne teste jamais lui-même sur quoi il tourne.
 */
import { Capacitor } from '@capacitor/core'
import { androidPlatform } from './android'
import { desktopPlatform } from './desktop'

export interface Platform {
  readonly kind: 'desktop' | 'android'
  /** Écran tactile comme pointeur principal : textes « touchez » plutôt que « cliquez ». */
  readonly touch: boolean
  /** L'image du cadre peut être enregistrée (sur Android : avec le partage, au jalon 4). */
  readonly canExportImage: boolean
  /**
   * Bouton retour du système. Le gestionnaire renvoie true s'il a fait quelque chose (fermer un tiroir,
   * revenir à la carte) ; sinon l'app se ferme. Sans effet sur ordinateur.
   */
  onBack(handler: () => boolean): void
  /** Écran maintenu allumé (téléphone) ; sans effet sur ordinateur. */
  keepAwake(on: boolean): void
}

export const platform: Platform = Capacitor.getPlatform() === 'android' ? androidPlatform() : desktopPlatform()
