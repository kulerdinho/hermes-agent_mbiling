/** Les agents de l'organisation (un agent = un profil de la cellule), lus par `GET /api/profiles`. */

export type Agent = {
  nom: string;
  nomAffiche: string;
  description: string;
  parDefaut: boolean;
  modele: string;
};

function texte(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** Nom lisible d'un profil : le nom donné, sinon le nom technique avec une majuscule. */
export function nomAgent(nom: string, nomAffiche?: string): string {
  const donne = (nomAffiche ?? '').trim();
  if (donne) return donne;
  const brut = nom.replace(/[-_]+/g, ' ').trim();
  return brut ? brut[0].toUpperCase() + brut.slice(1) : nom;
}

export function lireAgents(corps: unknown): Agent[] {
  const brut = Array.isArray(corps) ? corps : ((corps ?? {}) as { profiles?: unknown[] }).profiles ?? [];
  return (brut as Record<string, unknown>[])
    .map((p) => ({
      nom: texte(p?.name),
      nomAffiche: nomAgent(texte(p?.name), texte(p?.display_name) || texte(p?.bot_title)),
      description: texte(p?.description) || texte(p?.description_auto),
      parDefaut: p?.is_default === true,
      modele: texte(p?.model),
    }))
    .filter((a) => a.nom)
    .sort((a, b) => Number(b.parDefaut) - Number(a.parDefaut) || a.nomAffiche.localeCompare(b.nomAffiche, 'fr'));
}

/** Initiales pour l'avatar : deux lettres (« Comptable » → « CO », « Juriste senior » → « JS »). */
export function initiales(nom: string): string {
  const mots = nom.trim().split(/\s+/).filter(Boolean);
  if (mots.length >= 2) return (mots[0][0] + mots[1][0]).toUpperCase();
  return (mots[0] ?? '?').slice(0, 2).toUpperCase();
}
