/**
 * Connexions fournisseurs (OAuth) : la carte « Connexions fournisseurs » et la fenêtre de
 * connexion de Mbiling Web (OAuthProvidersCard, OAuthLoginModal). La liste des fournisseurs,
 * leur méthode de connexion et leur état viennent de la cellule (`/api/providers/oauth`).
 */
import { t } from '@/i18n';

import { corpsJson, demander, liste, nombre, objet, seg, texte, type AppelCellule } from './api';

export type MethodeOAuth = 'pkce' | 'device_code' | 'external';

export type FournisseurOAuth = {
  id: string;
  nom: string;
  methode: MethodeOAuth;
  commande: string;
  documentation: string;
  connecte: boolean;
  apercuJeton: string;
  origine: string;
  expireLe: string;
  erreur: string;
};

/** Début de connexion : PKCE (page du fournisseur + code à coller) ou code d'appareil. */
export type DebutOAuth =
  | { session: string; methode: 'pkce'; url: string; expireDans: number }
  | { session: string; methode: 'device_code'; code: string; url: string; expireDans: number; intervalle: number };

export type EtatSondage = { statut: 'pending' | 'approved' | 'denied' | 'expired' | 'error' | string; erreur: string };

export function lireFournisseursOAuth(corps: unknown): FournisseurOAuth[] {
  return liste(objet(corps).providers)
    .map(objet)
    .filter((p) => texte(p.id))
    .map((p) => {
      const s = objet(p.status);
      const methode = texte(p.flow);
      return {
        id: texte(p.id),
        nom: texte(p.name) || texte(p.id),
        methode: (methode === 'pkce' || methode === 'device_code' ? methode : 'external') as MethodeOAuth,
        commande: texte(p.cli_command),
        documentation: texte(p.docs_url),
        connecte: s.logged_in === true,
        apercuJeton: texte(s.token_preview),
        origine: texte(s.source_label),
        expireLe: texte(s.expires_at),
        erreur: texte(s.error),
      };
    });
}

export function lireDebutOAuth(corps: unknown): DebutOAuth {
  const r = objet(corps);
  if (texte(r.flow) === 'device_code') {
    return {
      session: texte(r.session_id),
      methode: 'device_code',
      code: texte(r.user_code),
      url: texte(r.verification_url),
      expireDans: nombre(r.expires_in),
      intervalle: nombre(r.poll_interval),
    };
  }
  return { session: texte(r.session_id), methode: 'pkce', url: texte(r.auth_url), expireDans: nombre(r.expires_in) };
}

/** « expire dans 12 min / 3 h / 2 j », « expired » si dépassé, null si inconnu. */
export function expiration(expireLe: string, maintenantMs = Date.now()): string | null {
  if (!expireLe) return null;
  const ms = Date.parse(expireLe);
  if (Number.isNaN(ms)) return null;
  const ecart = ms - maintenantMs;
  if (ecart < 0) return 'expired';
  const minutes = Math.floor(ecart / 60_000);
  const modele = t('configuration.oauth.expireDans');
  if (minutes < 60) return modele.replace('{temps}', `${minutes} min`);
  const heures = Math.floor(minutes / 60);
  if (heures < 24) return modele.replace('{temps}', `${heures} h`);
  return modele.replace('{temps}', `${Math.floor(heures / 24)} j`);
}

/** Compte à rebours « m:ss ». */
export function minuterie(secondes: number | null): string {
  if (secondes === null) return '';
  const m = Math.floor(secondes / 60);
  return `${m}:${String(secondes % 60).padStart(2, '0')}`;
}

export const libelleMethode = (m: MethodeOAuth): string =>
  t(m === 'pkce' ? 'configuration.oauth.methodePkce' : m === 'device_code' ? 'configuration.oauth.methodeCode' : 'configuration.oauth.methodeExterne');

/** « {connectés} sur {total} fournisseurs OAuth connectés… » */
export function resumeOAuth(fournisseurs: readonly FournisseurOAuth[]): string {
  return t('configuration.oauth.resume')
    .replace('{connectes}', String(fournisseurs.filter((f) => f.connecte).length))
    .replace('{total}', String(fournisseurs.length));
}

// --- Réseau ----------------------------------------------------------------------------------

export async function chargerFournisseursOAuth(appel: AppelCellule): Promise<FournisseurOAuth[]> {
  return lireFournisseursOAuth(await demander(appel, '/api/providers/oauth'));
}

export async function deconnecterOAuth(appel: AppelCellule, id: string): Promise<void> {
  await demander(appel, `/api/providers/oauth/${seg(id)}`, corpsJson('DELETE'));
}

export async function demarrerOAuth(appel: AppelCellule, id: string): Promise<DebutOAuth> {
  return lireDebutOAuth(await demander(appel, `/api/providers/oauth/${seg(id)}/start`, corpsJson('POST', {})));
}

/** Échange du code collé (PKCE) contre un jeton : vrai si approuvé, sinon le message du serveur. */
export async function envoyerCodeOAuth(
  appel: AppelCellule,
  id: string,
  session: string,
  code: string,
): Promise<{ approuve: boolean; message: string }> {
  const r = objet(
    await demander(appel, `/api/providers/oauth/${seg(id)}/submit`, corpsJson('POST', { session_id: session, code: code.trim() })),
  );
  return { approuve: r.ok === true && r.status === 'approved', message: texte(r.message) };
}

export async function sonderOAuth(appel: AppelCellule, id: string, session: string): Promise<EtatSondage> {
  const r = objet(await demander(appel, `/api/providers/oauth/${seg(id)}/poll/${seg(session)}`));
  return { statut: texte(r.status) || 'pending', erreur: texte(r.error_message) };
}

export async function annulerOAuth(appel: AppelCellule, session: string): Promise<void> {
  await demander(appel, `/api/providers/oauth/sessions/${seg(session)}`, corpsJson('DELETE'));
}
