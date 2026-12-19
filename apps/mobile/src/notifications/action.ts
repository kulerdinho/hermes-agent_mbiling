/**
 * Ce que fait un bouton de notification (« Approuver une fois », « Refuser »), sans ouvrir
 * l'application. Pur : l'appel au Cloud est injecté, pour être testé sans réseau.
 */

export const CHEMIN = '/api/plugins/mbiling_notifications';

/** Identifiants des boutons (pas de « - » ni de « : » : Expo les refuse dans les catégories). */
export const ACTION_APPROUVER = 'approuver_une_fois';
export const ACTION_REFUSER = 'refuser';

export type IssueAction = 'retenue' | 'deja_reglee' | 'a_ouvrir' | 'echec';

type Appel = (chemin: string, init: RequestInit) => Promise<Response>;

/** Données mises par la cellule dans chaque notification. */
export type DonneesNotification = {
  type?: string;
  idDemande?: string;
  profil?: string;
  sessionId?: string;
  critique?: boolean;
};

export function choixDeLAction(action: string): 'once' | 'deny' | null {
  if (action === ACTION_APPROUVER) return 'once';
  if (action === ACTION_REFUSER) return 'deny';
  return null;
}

/** Envoie la réponse à la cellule et dit ce qu'il en est advenu. */
export async function repondreDepuisNotification(
  donnees: DonneesNotification,
  action: string,
  appel: Appel,
): Promise<IssueAction> {
  const choix = choixDeLAction(action);
  if (!choix || donnees.type !== 'approbation' || !donnees.idDemande) return 'a_ouvrir';
  if (donnees.critique && choix !== 'deny') return 'a_ouvrir';
  try {
    const reponse = await appel(`${CHEMIN}/approbations/${encodeURIComponent(donnees.idDemande)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ choix }),
    });
    // 403 (action critique) ou 404 (tenue ailleurs que par l'interface web) : à régler dans l'application.
    if (reponse.status === 403 || reponse.status === 404) return 'a_ouvrir';
    if (!reponse.ok) return 'echec';
    const corps = (await reponse.json()) as { resultat?: string };
    return corps.resultat === 'deja_reglee' ? 'deja_reglee' : 'retenue';
  } catch {
    return 'echec';
  }
}

/** Où mène un toucher sur la notification. */
export function destination(donnees: DonneesNotification): { pathname: string; params?: Record<string, string> } {
  if (donnees.type === 'approbation') return { pathname: '/approbations' };
  if ((donnees.type === 'fin' || donnees.type === 'resultat' || donnees.type === 'echec') && donnees.profil && donnees.sessionId) {
    return { pathname: '/discussion/[profil]/[session]', params: { profil: donnees.profil, session: donnees.sessionId } };
  }
  return { pathname: '/' };
}
