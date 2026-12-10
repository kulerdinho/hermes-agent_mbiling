/**
 * Choix du modèle d'IA d'une conversation, comme dans Mbiling Desktop : la liste vient de la
 * cellule (`model.options`), les favoris du compte d'abord (clé partagée avec le Desktop,
 * `mbiling.desktop.favorite-models`, rangée sur la cellule). Le choix ne vaut que pour la
 * conversation (`--session`) : il ne change jamais le modèle par défaut de l'agent.
 */
export const CLE_FAVORIS = 'mbiling.desktop.favorite-models';

export type ChoixModele = { modele: string; fournisseur: string; nomFournisseur: string; favori: boolean };
export type Modeles = { actuel: { modele: string; fournisseur: string } | null; choix: ChoixModele[] };

const cleFavori = (fournisseur: string, modele: string) => `${fournisseur}::${modele}`;

export function favorisDepuisPreferences(corps: unknown): Set<string> {
  const brut = (corps as { values?: Record<string, unknown> } | null)?.values?.[CLE_FAVORIS];
  if (typeof brut !== 'string') return new Set();
  try {
    const liste: unknown = JSON.parse(brut);
    return new Set(Array.isArray(liste) ? liste.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

export function lireModeles(reponse: unknown, favoris: Set<string>): Modeles {
  const r = (reponse ?? {}) as { model?: unknown; provider?: unknown; providers?: unknown };
  const choix: ChoixModele[] = [];
  for (const f of Array.isArray(r.providers) ? r.providers : []) {
    const slug = typeof f?.slug === 'string' ? f.slug : '';
    if (!slug || f?.authenticated === false) continue;
    const nom = typeof f?.name === 'string' && f.name ? f.name : slug;
    for (const modele of Array.isArray(f?.models) ? f.models : []) {
      if (typeof modele === 'string' && modele) {
        choix.push({ modele, fournisseur: slug, nomFournisseur: nom, favori: favoris.has(cleFavori(slug, modele)) });
      }
    }
  }
  choix.sort((a, b) => Number(b.favori) - Number(a.favori));
  const actuel =
    typeof r.model === 'string' && r.model ? { modele: r.model, fournisseur: typeof r.provider === 'string' ? r.provider : '' } : null;
  return { actuel, choix };
}

export function parametresChoix(sessionId: string, profil: string, choix: ChoixModele, confirme: boolean): Record<string, unknown> {
  return {
    session_id: sessionId,
    profile: profil,
    key: 'model',
    value: `${choix.modele} --provider ${choix.fournisseur} --session`,
    ...(confirme ? { confirm_expensive_model: true } : {}),
  };
}

/** La cellule demande parfois une confirmation (modèle coûteux) : son message, sinon null. */
export function confirmationDemandee(reponse: unknown): string | null {
  const r = (reponse ?? {}) as { confirm_required?: unknown; confirm_message?: unknown };
  if (!r.confirm_required) return null;
  return typeof r.confirm_message === 'string' && r.confirm_message ? r.confirm_message : '?';
}
