/**
 * Commandes « / » de la cellule, comme sur Telegram : la liste proposée pendant la frappe
 * (`complete.slash`) et l'exécution (`slash.exec`, puis `command.dispatch` pour les compétences
 * et les commandes qui envoient un message). Pur : la requête au canal est injectée.
 */

export type Requete = (methode: string, params: Record<string, unknown>) => Promise<unknown>;

export type Suggestion = {
  /** Ce qui va dans la saisie, « / » compris. */
  commande: string;
  libelle: string;
  description: string;
  competence: boolean;
};

/** Ce que produit une commande. */
export type Issue =
  /** Un texte à montrer (aide, état, réglage…). */
  | { type: 'sortie'; texte: string }
  /** Un message à envoyer à l'agent (compétence, commande qui lance un tour). */
  | { type: 'envoyer'; message: string }
  /** Un texte à remettre dans la saisie, à compléter. */
  | { type: 'brouillon'; message: string };

const texte = (v: unknown) => (typeof v === 'string' ? v : '');

/** La saisie appelle-t-elle la liste ? Seulement tant qu'on tape le nom (« /mo », pas « /model x »). */
export function enCoursDeCommande(saisie: string): boolean {
  return /^\/[^\s/]*$/.test(saisie);
}

/**
 * Le message est-il une commande ? « /aide » oui ; « /opt/data/x.pdf, tu l'as ? » non (un chemin
 * a une seconde « / » dans son premier mot).
 */
export function estCommande(saisie: string): boolean {
  return /^\/[A-Za-z][\w:.-]*(?:\s|$)/.test(saisie.trim());
}

export function lireSuggestions(r: unknown, max = 30): Suggestion[] {
  const items = ((r ?? {}) as { items?: unknown[] }).items ?? [];
  const vues = new Set<string>();
  const liste: Suggestion[] = [];
  for (const brut of items as Record<string, unknown>[]) {
    if (!brut || typeof brut !== 'object') continue;
    const nom = texte(brut.text).trim();
    if (!nom) continue;
    const commande = nom.startsWith('/') ? nom : `/${nom}`;
    if (vues.has(commande)) continue;
    vues.add(commande);
    liste.push({
      commande,
      libelle: texte(brut.display).trim() || commande,
      description: texte(brut.meta).trim(),
      competence: brut.kind === 'skill',
    });
    if (liste.length >= max) break;
  }
  return liste;
}

export function decouper(saisie: string): { nom: string; arg: string } {
  const sans = saisie.trim().replace(/^\/+/, '');
  const espace = sans.search(/\s/);
  return espace < 0 ? { nom: sans, arg: '' } : { nom: sans.slice(0, espace), arg: sans.slice(espace + 1).trim() };
}

/** Réponse de `command.dispatch` (ou d'un `slash.exec` qui en renvoie une), sinon null. */
function lireDirective(r: unknown): Issue | { type: 'alias'; cible: string } | null {
  if (!r || typeof r !== 'object') return null;
  const d = r as Record<string, unknown>;
  switch (d.type) {
    case 'exec':
    case 'plugin':
      return { type: 'sortie', texte: texte(d.output) };
    case 'send':
      return typeof d.message === 'string' ? { type: 'envoyer', message: d.message } : null;
    case 'skill':
      return typeof d.name === 'string' ? { type: 'envoyer', message: texte(d.message) || `/${d.name}` } : null;
    case 'prefill':
      return typeof d.message === 'string' ? { type: 'brouillon', message: d.message } : null;
    case 'alias':
      return typeof d.target === 'string' ? { type: 'alias', cible: d.target } : null;
    default:
      return null;
  }
}

/** Exécute une commande dans la conversation. Les erreurs du canal remontent telles quelles. */
export async function executerCommande(requete: Requete, sessionId: string, saisie: string, profondeur = 0): Promise<Issue> {
  const { nom, arg } = decouper(saisie);
  const commande = arg ? `${nom} ${arg}` : nom;
  let erreurExec: unknown = null;
  try {
    const r = await requete('slash.exec', { session_id: sessionId, command: commande });
    const directive = lireDirective(r);
    if (directive?.type === 'alias') return suivreAlias(requete, sessionId, directive.cible, arg, profondeur);
    if (directive) return directive;
    const sortie = (r ?? {}) as { output?: unknown; warning?: unknown };
    const corps = texte(sortie.output).trim();
    const avertissement = texte(sortie.warning).trim();
    return { type: 'sortie', texte: [avertissement, corps].filter(Boolean).join('\n') };
  } catch (e) {
    // Compétences, commandes qui envoient un message : c'est `command.dispatch` qui les sert.
    erreurExec = e;
  }
  try {
    const directive = lireDirective(await requete('command.dispatch', { session_id: sessionId, name: nom, arg }));
    if (directive?.type === 'alias') return suivreAlias(requete, sessionId, directive.cible, arg, profondeur);
    if (directive) return directive;
    throw new Error('réponse inattendue');
  } catch (e) {
    // « pas une commande rapide/compétence » : la vraie cause est l'échec de slash.exec.
    if (erreurExec && e instanceof Error && /not a quick\/plugin\/(?:bundle\/)?skill command/i.test(e.message)) throw erreurExec;
    throw e;
  }
}

function suivreAlias(requete: Requete, sessionId: string, cible: string, arg: string, profondeur: number): Promise<Issue> {
  if (profondeur >= 3) return Promise.resolve({ type: 'sortie', texte: '' });
  const nom = cible.replace(/^\/+/, '');
  return executerCommande(requete, sessionId, arg ? `/${nom} ${arg}` : `/${nom}`, profondeur + 1);
}
