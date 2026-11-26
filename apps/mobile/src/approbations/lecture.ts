/**
 * Lecture des réponses de la cellule pour les approbations (fonctions pures).
 *
 * La cellule n'a pas de liste globale des approbations : on demande les conversations
 * « en attente » (`session.active_list`, statut `waiting`), puis les demandes de chacune
 * (`approval.pending`, ou l'instantané de `session.resume` dans le dialecte canonique).
 */
import { EMPREINTE_POUR_CHOIX } from '@/config/constantes';

import type { ApprobationEnAttente } from './types';

type Params = Record<string, unknown>;

export type SessionEnAttente = { id: string; titre: string };

function texte(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** `session.active_list` → conversations qui attendent l'utilisateur. */
export function lireEnAttente(resultat: unknown): SessionEnAttente[] {
  const lignes = ((resultat ?? {}) as { sessions?: unknown[] }).sessions ?? [];
  return (lignes as Params[])
    .filter((l) => l?.status === 'waiting' && texte(l.id))
    .map((l) => ({ id: texte(l.id), titre: texte(l.title) || texte(l.preview) }));
}

/**
 * Les choix possibles. Dialecte canonique : la liste `choices` est donnée. Dialecte ancien :
 * on la reconstitue d'après `allow_session` / `allow_permanent` (refusés si l'IA de contrôle a dit non).
 */
export function choixApprobation(a: Params): string[] {
  if (Array.isArray(a.choices) && a.choices.length) return a.choices.map(String);
  const prudente = a.smart_denied === true;
  const choix = ['once'];
  if (!prudente && a.allow_session !== false) choix.push('session');
  if (!prudente && a.allow_permanent === true) choix.push('always');
  choix.push('deny');
  return choix;
}

/** Une approbation est « critique » si l'IA de contrôle de Mbiling l'avait déconseillée. */
export function estCritique(a: Params): boolean {
  return a.smart_denied === true;
}

/** Faut-il l'empreinte pour donner ce choix ? Oui pour une action critique, et pour un accord durable. */
export function empreintePourChoix(carte: Pick<ApprobationEnAttente, 'critique'>, choix: string): boolean {
  if (choix === 'deny') return false;
  return carte.critique || EMPREINTE_POUR_CHOIX.includes(choix);
}

/** `approval.pending` (les deux dialectes) → cartes. */
export function lireDemandes(
  resultat: unknown,
  contexte: { sessionId: string; profil: string; titre: string; generation?: number; recueA: number },
): ApprobationEnAttente[] {
  const demandes = ((resultat ?? {}) as { approvals?: unknown[] }).approvals ?? [];
  return (demandes as Params[])
    .filter((a) => texte(a?.request_id))
    .map((a) => ({
      cle: `${contexte.sessionId}:${texte(a.request_id)}`,
      idQuestion: texte(a.request_id),
      sessionId: contexte.sessionId,
      profil: contexte.profil,
      titreConversation: contexte.titre,
      commande: texte(a.command),
      description: texte(a.description),
      choix: choixApprobation(a),
      recueA: contexte.recueA,
      generation: contexte.generation,
      critique: estCritique(a),
    }));
}

/** Dialecte canonique : les questions de l'instantané de `session.resume` (`prompts`). */
export function lireInstantane(
  resultat: unknown,
  contexte: { profil: string; titre: string; recueA: number },
): { sessionId: string; generation: number; cartes: ApprobationEnAttente[] } {
  const r = (resultat ?? {}) as Params;
  const sessionId = texte(r.session_id);
  const generation = typeof r.execution_generation === 'number' ? r.execution_generation : 0;
  const questions = (Array.isArray(r.prompts) ? r.prompts : []) as Params[];
  const cartes = questions
    .filter((q) => q?.kind === 'approval')
    .flatMap((q) =>
      lireDemandes(
        { approvals: [{ ...q, request_id: q.prompt_id }] },
        {
          sessionId,
          profil: contexte.profil,
          titre: contexte.titre,
          // Chaque question porte sa génération ; à défaut, celle de la conversation.
          generation: typeof q.execution_generation === 'number' ? q.execution_generation : generation,
          recueA: contexte.recueA,
        },
      ),
    );
  return { sessionId, generation, cartes };
}

/** Réponse à `approval.respond` : la nôtre l'a emporté, ou quelqu'un a répondu avant ? */
export function reponseRetenue(resultat: unknown): boolean {
  const r = (resultat ?? {}) as Params;
  if (typeof r.resolved === 'number') return r.resolved > 0;
  if (typeof r.resolved === 'boolean') return r.resolved;
  return r.status !== 'already_resolved';
}
