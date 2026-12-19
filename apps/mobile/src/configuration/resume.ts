/**
 * Résumé de la configuration pour le groupe « Configuration » du profil : modèle principal,
 * compétences activées, connecteurs MCP, messageries connectées. Chaque valeur est chargée
 * à part : une route en panne n'empêche pas les autres de s'afficher.
 *
 * Contient aussi le petit état partagé « la passerelle doit redémarrer » entre la liste des
 * messageries et l'écran de configuration d'une messagerie (comme le bandeau du site).
 */
import { t } from '@/i18n';

import type { AppelCellule } from './api';
import { chargerCompetences, compteurCompetences } from './competences';
import { chargerConnecteurs } from './mcp';
import { chargerMessageries, nombreConnectees } from './messageries';
import { chargerAuxiliaires, nomCourtModele } from './modeles';

export type ResumeConfiguration = {
  modele: string | null;
  competences: { actives: number; total: number } | null;
  connecteurs: number | null;
  messageries: number | null;
};

export const RESUME_VIDE: ResumeConfiguration = { modele: null, competences: null, connecteurs: null, messageries: null };

const ou = <T>(p: Promise<T>): Promise<T | null> => p.catch(() => null);

export async function chargerResume(appel: AppelCellule): Promise<ResumeConfiguration> {
  const [aux, competences, connecteurs, messageries] = await Promise.all([
    ou(chargerAuxiliaires(appel)),
    ou(chargerCompetences(appel)),
    ou(chargerConnecteurs(appel)),
    ou(chargerMessageries(appel)),
  ]);
  return {
    modele: aux ? nomCourtModele(aux.principal.modele) : null,
    competences: competences ? compteurCompetences(competences) : null,
    connecteurs: connecteurs ? connecteurs.length : null,
    messageries: messageries ? nombreConnectees(messageries.messageries) : null,
  };
}

/** Les textes de droite des quatre lignes (« … » tant que rien n'est chargé). */
export function textesResume(r: ResumeConfiguration): { modele: string; competences: string; connecteurs: string; messageries: string } {
  return {
    modele: r.modele || '…',
    competences: r.competences
      ? t('configuration.profil.competences').replace('{n}', String(r.competences.actives)).replace('{total}', String(r.competences.total))
      : '…',
    connecteurs: r.connecteurs === null ? '…' : String(r.connecteurs),
    messageries:
      r.messageries === null
        ? '…'
        : t(r.messageries > 1 ? 'configuration.profil.connecteesPluriel' : 'configuration.profil.connectees').replace('{n}', String(r.messageries)),
  };
}

// --- « Redémarrez la passerelle » : état partagé entre les écrans des messageries -----------

let redemarrage = false;
const abonnes = new Set<() => void>();

export const redemarrageRequis = () => redemarrage;

export function signalerRedemarrage(requis: boolean): void {
  if (redemarrage === requis) return;
  redemarrage = requis;
  for (const a of abonnes) a();
}

export function abonnerRedemarrage(rappel: () => void): () => void {
  abonnes.add(rappel);
  return () => abonnes.delete(rappel);
}
