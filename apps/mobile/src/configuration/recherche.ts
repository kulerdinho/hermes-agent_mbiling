/**
 * Recherche approximative du choix de modèle, reprise telle quelle de Mbiling Web
 * (`@mbiling/shared` : fuzzy.ts et model-search-text.ts) pour qu'une recherche classe les
 * fournisseurs et les modèles exactement comme sur le site.
 */
export type Correspondance = { score: number; positions: number[] };

const LIMITE_MOT = /[-_/.\s]/;

/** Pliage de recherche de même longueur : minuscules et `[-_.]` → espace. */
export function pliage(valeur: string): string {
  return valeur.toLowerCase().replace(/[-_.]/g, ' ');
}

function estLimite(cible: string, i: number): boolean {
  if (i === 0) return true;
  const avant = cible[i - 1];
  if (LIMITE_MOT.test(avant)) return true;
  const c = cible[i];
  return avant === avant.toLowerCase() && c !== c.toLowerCase() && c === c.toUpperCase();
}

export function scoreApproche(cible: string, requete: string): Correspondance | null {
  if (!requete) return { score: 0, positions: [] };
  const c = pliage(cible);
  const q = pliage(requete);
  const positions: number[] = [];
  let score = 0;
  let precedent = -1;
  let depuis = 0;
  for (const ch of q) {
    const i = c.indexOf(ch, depuis);
    if (i < 0) return null;
    positions.push(i);
    score += 1;
    if (precedent >= 0 && i === precedent + 1) score += 5;
    else if (precedent >= 0) score -= Math.min(i - precedent - 1, 3);
    if (estLimite(cible, i)) score += 3;
    if (i === 0) score += 5;
    precedent = i;
    depuis = i + 1;
  }
  if (positions.length && positions[0] === 0 && positions[positions.length - 1] === positions.length - 1) score += 8;
  if (c === q) score += 20;
  score -= c.length * 0.01;
  return { score, positions };
}

/** Plusieurs mots : chacun doit correspondre (ET). */
export function scoreApprocheMots(cible: string, requete: string): Correspondance | null {
  const mots = requete.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!mots.length) return { score: 0, positions: [] };
  let score = 0;
  const positions = new Set<number>();
  for (const mot of mots) {
    const m = scoreApproche(cible, mot);
    if (!m) return null;
    score += m.score;
    for (const p of m.positions) positions.add(p);
  }
  return { score, positions: [...positions].sort((a, b) => a - b) };
}

/** Filtre et classe une liste ; sans requête, tout, dans l'ordre d'origine. */
export function classer<T>(elements: readonly T[], requete: string, versTexte: (e: T) => string): T[] {
  const q = requete.trim();
  if (!q) return [...elements];
  const classes: { e: T; score: number; i: number }[] = [];
  elements.forEach((e, i) => {
    const m = scoreApprocheMots(versTexte(e), q);
    if (m) classes.push({ e, score: m.score, i });
  });
  classes.sort((a, b) => b.score - a.score || a.i - b.i);
  return classes.map((x) => x.e);
}

const ALIAS_MODELES: Record<string, readonly string[]> = {
  k3: ['kimi-k3', 'kimi'],
  'x-preview-f-free': ['ox-alpha', 'ox'],
};

/** Texte cherché pour un modèle : son identifiant, plus ses alias connus. */
export function texteRechercheModele(modele: string): string {
  const id = modele.trim();
  if (!id) return modele;
  const alias = ALIAS_MODELES[id.toLowerCase()];
  return alias?.length ? `${id} ${alias.join(' ')}` : id;
}

/**
 * Vrai quand la requête a trouvé le fournisseur choisi par son nom, mais aucun de ses modèles :
 * on montre alors tous ses modèles plutôt qu'une liste vide (comme le site).
 */
export function requeteTrouveSeulementFournisseur(
  fournisseur: { nom: string; slug: string } | null,
  modeles: readonly string[],
  requete: string,
): boolean {
  if (!requete || !fournisseur) return false;
  const surFournisseur = scoreApprocheMots(`${fournisseur.nom} ${fournisseur.slug}`, requete) != null;
  const surModele = modeles.some((m) => scoreApprocheMots(m, requete) != null);
  return surFournisseur && !surModele;
}
