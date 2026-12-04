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
  /** L'image du cadre peut être enregistrée ou partagée. */
  readonly canExportImage: boolean
  /** Position GPS disponible (« Je suis ici »). */
  readonly canLocate: boolean
  /**
   * L'app lit les serveurs qui n'envoient pas d'en-têtes CORS (ordinateur : Electron les ajoute).
   * Sert aux bâtiments HD de Montpellier.
   */
  readonly readsWithoutCors: boolean
  /** Enregistre (ordinateur) ou partage (téléphone : galerie, messagerie…) une image PNG. */
  saveImage(canvas: HTMLCanvasElement, fileName: string): Promise<void>
  /**
   * Bouton retour du système. Le gestionnaire renvoie true s'il a fait quelque chose (fermer un tiroir,
   * revenir à la carte) ; sinon l'app se ferme. Sans effet sur ordinateur.
   */
  onBack(handler: () => boolean): void
  /** Écran maintenu allumé (téléphone) ; sans effet sur ordinateur. */
  keepAwake(on: boolean): void
  /**
   * Position actuelle. La permission est demandée à ce moment-là seulement, jamais en arrière-plan.
   * Échec : une erreur avec un message à afficher tel quel.
   */
  locate(): Promise<{ lat: number; lon: number; accuracyM: number }>
}

export const platform: Platform = Capacitor.getPlatform() === 'android' ? androidPlatform() : desktopPlatform()
