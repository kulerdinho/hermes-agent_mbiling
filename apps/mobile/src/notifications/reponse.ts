import { t, type CleTexte } from '@/i18n';

import { ACTION_APPROUVER, repondreDepuisNotification, type DonneesNotification, type IssueAction } from './action';

/** Ce qu'il faut savoir d'un appui sur une notification (forme commune à Expo, avant ou arrière-plan). */
export type Appui = { action: string; idNotification: string; donnees: DonneesNotification };

export type DependancesReponse = {
  appel(chemin: string, init: RequestInit): Promise<Response>;
  /** Retire la notification d'origine du tiroir. */
  fermer(idNotification: string): Promise<void>;
  /** Affiche un court message de résultat (notification locale). */
  signaler(texte: string): Promise<void>;
};

const MESSAGES: Record<IssueAction, (action: string) => CleTexte> = {
  retenue: (action) => (action === ACTION_APPROUVER ? 'notif.retenueApprouvee' : 'notif.retenueRefusee'),
  deja_reglee: () => 'notif.dejaReglee',
  a_ouvrir: () => 'notif.aOuvrir',
  echec: () => 'notif.echec',
};

function objet(v: unknown): Record<string, unknown> {
  if (typeof v === 'string') {
    try {
      return objet(JSON.parse(v));
    } catch {
      return {};
    }
  }
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
}

/**
 * Lit un appui, qu'il vienne de l'écouteur (application ouverte) ou de la tâche d'arrière-plan
 * (où Android peut livrer les données sous forme de texte JSON).
 */
export function lireAppui(brut: unknown): Appui | null {
  const r = objet(brut);
  const action = typeof r.actionIdentifier === 'string' ? r.actionIdentifier : '';
  if (!action) return null;
  const demande = objet(objet(r.notification).request);
  const contenu = objet(demande.content);
  const donnees = objet(contenu.data ?? contenu.dataString ?? objet(r.notification).data);
  return {
    action,
    idNotification: typeof demande.identifier === 'string' ? demande.identifier : '',
    donnees: {
      type: typeof donnees.type === 'string' ? donnees.type : undefined,
      idDemande: typeof donnees.idDemande === 'string' ? donnees.idDemande : undefined,
      profil: typeof donnees.profil === 'string' ? donnees.profil : undefined,
      sessionId: typeof donnees.sessionId === 'string' ? donnees.sessionId : undefined,
      critique: donnees.critique === true,
    },
  };
}

/** Répond à la cellule, retire la notification et dit le résultat. */
export async function traiterAppui(appui: Appui, d: DependancesReponse): Promise<IssueAction> {
  const issue = await repondreDepuisNotification(appui.donnees, appui.action, d.appel);
  if (issue !== 'echec' && appui.idNotification) await d.fermer(appui.idNotification).catch(() => undefined);
  await d.signaler(t(MESSAGES[issue](appui.action))).catch(() => undefined);
  return issue;
}
