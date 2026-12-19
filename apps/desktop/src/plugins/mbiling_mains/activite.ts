/**
 * Activité de l'agent dans le navigateur du PC (`/ecran/activite` de la cellule) : la fenêtre flottante
 * s'ouvre sur toutes les pages du Desktop tant que l'agent s'en sert. Même règle que Mbiling Web et
 * mobile ; réglages dans Management (Console) : `mains.ecran_flottant`, `mains.ecran_actif_secondes`.
 */

export const CHEMIN = '/navigateur-pc'
export const RYTHME_ACTIVITE_MS = 4_000
/** Série d'actions pour laquelle l'utilisateur a fermé la fenêtre (portée : cette fenêtre du Desktop). */
export const CLE_FERMEE = 'mbiling_mains.fenetre.fermeePour'

export interface Activite {
  actif: boolean
  flottant: boolean
  /** Début de la série d'actions en cours : une fenêtre fermée reste fermée jusqu'à la suivante. */
  debut: null | number
}

export const ACTIVITE_NULLE: Activite = { actif: false, flottant: false, debut: null }

export function lireActivite(corps: unknown): Activite {
  if (!corps || typeof corps !== 'object') {
    return ACTIVITE_NULLE
  }

  const brut = corps as Record<string, unknown>

  return {
    actif: brut.actif === true && brut.vue !== false,
    flottant: brut.flottant !== false,
    debut: typeof brut.debut === 'number' ? brut.debut : null
  }
}

/** Chemin de la page affichée (routes du Desktop dans le fragment d'adresse : `#/navigateur-pc`). */
export function cheminDuFragment(fragment: string): string {
  const chemin = fragment.replace(/^#/, '').split('?')[0] || '/'

  return chemin.length > 1 ? chemin.replace(/\/+$/, '') : chemin
}

export function fenetreVisible(activite: Activite, fermeePour: null | number, chemin: string): boolean {
  if (!activite.actif || !activite.flottant || chemin === CHEMIN) {
    return false
  }

  return activite.debut === null || activite.debut !== fermeePour
}

export function lireFermeePour(): null | number {
  try {
    const v = Number(window.sessionStorage.getItem(CLE_FERMEE))

    return Number.isFinite(v) && v > 0 ? v : null
  } catch {
    return null
  }
}

export function noterFermeePour(debut: null | number): void {
  try {
    if (debut === null) {
      window.sessionStorage.removeItem(CLE_FERMEE)
    } else {
      window.sessionStorage.setItem(CLE_FERMEE, String(debut))
    }
  } catch {
    // Stockage indisponible : la fenêtre se rouvrira seulement au prochain démarrage.
  }
}
