/**
 * Activité de l'agent dans le navigateur du PC (`GET /api/plugins/mbiling_mains/ecran/activite`) :
 * dès qu'un agent se sert du navigateur, une fenêtre flottante montre l'onglet en direct sur toutes
 * les pages. Même règle que Mbiling Desktop et mobile ; réglages dans Management (Console) :
 * `mains.ecran_flottant` et `mains.ecran_actif_secondes`.
 */
export const ROUTE_ACTIVITE = "/api/plugins/mbiling_mains/ecran/activite";
export const RYTHME_ACTIVITE_MS = 4_000;
/** Pages qui montrent déjà l'écran (Centre de contrôle, tableau de bord) : la fenêtre flottante s'y efface. */
export const PAGES_ECRAN = new Set(["/controle", "/"]);
/** Clé de session du navigateur : série d'actions pour laquelle l'utilisateur a fermé la fenêtre. */
export const CLE_FERMEE = "mbiling.ecran.fermeePour";

export interface Activite {
  actif: boolean;
  flottant: boolean;
  /** Début de la série d'actions en cours : une fenêtre fermée reste fermée jusqu'à la suivante. */
  debut: number | null;
}

export const ACTIVITE_NULLE: Activite = { actif: false, flottant: false, debut: null };

export function lireActivite(corps: unknown): Activite {
  if (!corps || typeof corps !== "object") return ACTIVITE_NULLE;
  const brut = corps as Record<string, unknown>;
  return {
    actif: brut.actif === true && brut.vue !== false,
    flottant: brut.flottant !== false,
    debut: typeof brut.debut === "number" ? brut.debut : null,
  };
}

export function fenetreVisible(activite: Activite, fermeePour: number | null, chemin: string): boolean {
  if (!activite.actif || !activite.flottant) return false;
  if (PAGES_ECRAN.has(chemin.replace(/\/+$/, "") || "/")) return false;
  return activite.debut === null || activite.debut !== fermeePour;
}

export function lireFermeePour(): number | null {
  try {
    const v = Number(window.sessionStorage.getItem(CLE_FERMEE));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

export function noterFermeePour(debut: number | null): void {
  try {
    if (debut === null) window.sessionStorage.removeItem(CLE_FERMEE);
    else window.sessionStorage.setItem(CLE_FERMEE, String(debut));
  } catch {
    /* navigation privée : la fenêtre se rouvrira seulement au prochain rechargement */
  }
}
