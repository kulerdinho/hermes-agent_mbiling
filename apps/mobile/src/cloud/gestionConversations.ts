/**
 * Renommer, supprimer et dupliquer une conversation, par les mêmes appels que Mbiling Web.
 *
 * La cellule refuse une modification « à l'aveugle » : on lit d'abord l'état de la conversation
 * (`mutation-snapshot`) et on joint à la demande son numéro de version, avec un identifiant de
 * demande unique. Dupliquer passe par le canal : `session.mutate` (dialecte canonique) ou
 * `session.branch_stored` (ancien). Fonctions pures, réseau injecté.
 */
import type { AppelCellule } from '@/voix/voix';

export type RequeteCanal = (methode: string, params: Record<string, unknown>) => Promise<unknown>;

type Identite = { request_id: string; expected_revision: number; expected_generation?: number };

export class ErreurConversation extends Error {
  constructor(
    message: string,
    /** `occupee` : l'agent y travaille encore ; `introuvable` : déjà supprimée ailleurs. */
    public readonly raison: 'occupee' | 'introuvable' | 'autre' = 'autre',
  ) {
    super(message);
  }
}

const json = { Accept: 'application/json' };
const chemin = (id: string) => `/api/sessions/${encodeURIComponent(id)}`;
const profilEn = (profil: string) => `profile=${encodeURIComponent(profil)}`;

async function lireReponse(r: Response): Promise<unknown> {
  if (r.ok) return r.json().catch(() => ({}));
  const corps = (await r.json().catch(() => ({}))) as { detail?: unknown };
  const detail = typeof corps.detail === 'string' ? corps.detail : JSON.stringify(corps.detail ?? '');
  if (/busy|active/i.test(detail) || r.status === 423) throw new ErreurConversation(detail, 'occupee');
  if (r.status === 404) throw new ErreurConversation(detail, 'introuvable');
  throw new ErreurConversation(detail || `Erreur ${r.status}`);
}

export async function identite(appel: AppelCellule, id: string, profil: string, nouvelId: () => string): Promise<Identite> {
  const r = (await lireReponse(await appel(`${chemin(id)}/mutation-snapshot?${profilEn(profil)}`, { headers: json }))) as {
    exists?: unknown;
    runtime_revision?: unknown;
    runtime_generation?: unknown;
  };
  if (r.exists !== true || typeof r.runtime_revision !== 'number') throw new ErreurConversation('not_found', 'introuvable');
  return {
    request_id: nouvelId(),
    expected_revision: r.runtime_revision,
    ...(typeof r.runtime_generation === 'number' ? { expected_generation: r.runtime_generation } : {}),
  };
}

export async function renommer(appel: AppelCellule, id: string, profil: string, titre: string, nouvelId: () => string): Promise<string> {
  const propre = titre.trim();
  if (!propre) throw new ErreurConversation('title required');
  const ident = await identite(appel, id, profil, nouvelId);
  const r = (await lireReponse(
    await appel(chemin(id), {
      method: 'PATCH',
      headers: { ...json, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: propre, ...ident, profile: profil }),
    }),
  )) as { title?: unknown };
  return typeof r.title === 'string' && r.title ? r.title : propre;
}

export async function supprimer(appel: AppelCellule, id: string, profil: string, nouvelId: () => string): Promise<void> {
  const ident = await identite(appel, id, profil, nouvelId);
  const params = new URLSearchParams({ profile: profil });
  for (const [cle, valeur] of Object.entries(ident)) params.set(cle, String(valeur));
  await lireReponse(await appel(`${chemin(id)}?${params.toString()}`, { method: 'DELETE', headers: json }));
}

/** Copie toute la conversation dans une nouvelle ; rend l'identifiant de la copie. */
export async function dupliquer(
  appel: AppelCellule,
  requete: RequeteCanal,
  canonique: boolean,
  id: string,
  profil: string,
  titre: string,
  nouvelId: () => string,
): Promise<string> {
  if (canonique) {
    const ident = await identite(appel, id, profil, nouvelId);
    const r = (await requete('session.mutate', {
      session_id: id,
      ...ident,
      operation: 'branch',
      payload: titre ? { title: titre } : {},
      profile: profil,
    })) as { branched_session_id?: unknown } | null;
    if (typeof r?.branched_session_id === 'string' && r.branched_session_id) return r.branched_session_id;
    throw new ErreurConversation('réponse inattendue');
  }
  const r = (await requete('session.branch_stored', { parent_session_id: id, title: titre, profile: profil })) as {
    stored_session_id?: unknown;
    session_id?: unknown;
  } | null;
  const nouvelle = typeof r?.stored_session_id === 'string' ? r.stored_session_id : '';
  if (!nouvelle) throw new ErreurConversation('réponse inattendue');
  return nouvelle;
}
