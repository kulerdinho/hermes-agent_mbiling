/**
 * Les deux dialectes de la cellule derrière une seule interface.
 *
 * - « canonique » (`gateway.ready.session_authority = true`) : identifiants d'idempotence
 *   (`request_id`, `submission_id`), génération d'exécution à rendre pour arrêter ou approuver,
 *   approbations par événement `approval.request` + appel `approval.respond`.
 * - « ancien » : pas de clé inconnue tolérée (erreur 4000), approbations par une demande du
 *   serveur (`approval`) à laquelle on répond directement.
 *
 * Les fonctions ici ne font que construire les paramètres et lire les réponses : elles sont pures.
 */

export type Dialecte = 'canonique' | 'ancien';

export type ResumeSession = {
  id: string;
  titre: string;
  apercu: string;
  /** Secondes depuis 1970 (0 = inconnu). */
  debut: number;
  /** Dernière activité, en secondes depuis 1970 (sinon le début). */
  activite: number;
  nbMessages: number;
};

export type MessageHistorique = {
  role: string;
  text?: string | null;
  content?: unknown;
  name?: string | null;
  context?: string | null;
  tool_call_id?: string | null;
  display_kind?: string | null;
};

/** Une conversation ouverte : `id` sert aux envois et aux événements, `idStocke` à la reprendre. */
export type SessionOuverte = {
  id: string;
  idStocke: string;
  messages: MessageHistorique[];
  enCours: boolean;
  /** Dialecte canonique seulement : à rendre pour arrêter ou approuver. */
  generation?: number;
};

type Params = Record<string, unknown>;

function texte(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function nombre(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/** Lit `GET /api/sessions` (ou `session.list`) : `{ sessions: [...] }`. */
export function lireListe(resultat: unknown): ResumeSession[] {
  const lignes = ((resultat ?? {}) as { sessions?: unknown[] }).sessions ?? [];
  return lignes
    .map((l) => (l ?? {}) as Params)
    .map((l) => ({
      id: texte(l.resolved_id) || texte(l.id) || texte(l.session_id),
      titre: texte(l.title) || texte(l.root_title),
      apercu: texte(l.preview),
      debut: nombre(l.started_at),
      activite: nombre(l.last_active) || nombre(l.started_at),
      nbMessages: nombre(l.message_count),
    }))
    .filter((s) => s.id);
}

export function parametresCreation(dialecte: Dialecte, profil: string, idDemande: string): Params {
  return dialecte === 'canonique'
    ? { request_id: idDemande, source: 'gui', profile: profil }
    : { source: 'desktop', idempotency_key: idDemande, profile: profil };
}

export function parametresReprise(idStocke: string, profil: string): Params {
  return { session_id: idStocke, profile: profil };
}

/** Lit la réponse de `session.create` ou `session.resume` (les deux dialectes). */
export function lireSessionOuverte(resultat: unknown): SessionOuverte {
  const r = (resultat ?? {}) as Params;
  const id = texte(r.session_id);
  if (!id) throw new Error('Réponse de session sans identifiant.');
  return {
    id,
    idStocke: texte(r.stored_session_id) || id,
    messages: Array.isArray(r.messages) ? (r.messages as MessageHistorique[]) : [],
    enCours: r.running === true,
    generation: typeof r.execution_generation === 'number' ? r.execution_generation : undefined,
  };
}

export function parametresEnvoi(
  dialecte: Dialecte,
  session: SessionOuverte,
  profil: string,
  texteMessage: string,
  idEnvoi: string,
): Params {
  return dialecte === 'canonique'
    ? { session_id: session.id, text: texteMessage, submission_id: idEnvoi, profile: profil }
    : { session_id: session.id, text: texteMessage, profile: profil };
}

export function parametresArret(dialecte: Dialecte, session: SessionOuverte, profil: string): Params {
  return dialecte === 'canonique'
    ? { session_id: session.id, execution_generation: session.generation ?? 0, profile: profil }
    : { session_id: session.id, profile: profil };
}

export function parametresApprobation(
  session: SessionOuverte,
  profil: string,
  idQuestion: string,
  choix: string,
  generation?: number,
): Params {
  return {
    session_id: session.id,
    execution_generation: generation ?? session.generation ?? 0,
    prompt_id: idQuestion,
    choice: choix,
    profile: profil,
  };
}

/** Réponse à une question de l'agent (dialecte canonique) ; '' = passée. */
export function parametresQuestion(session: SessionOuverte, profil: string, idQuestion: string, reponse: string): Params {
  return {
    session_id: session.id,
    execution_generation: session.generation ?? 0,
    prompt_id: idQuestion,
    answer: reponse,
    profile: profil,
  };
}
