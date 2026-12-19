/**
 * Connecteurs MCP : la page MCP de Mbiling Web (McpPage, mcp-server-create,
 * mcp-dashboard-oauth) — vos connecteurs (s'authentifier, activer/désactiver, tester,
 * supprimer), le catalogue (installation, variables demandées) et l'ajout à la main.
 */
import { t } from '@/i18n';

import { corpsJson, demander, liste, objet, seg, texte, textes, type AppelCellule } from './api';

export type Transport = 'http' | 'stdio';
export type AuthHttp = 'none' | 'header' | 'oauth';

export type Connecteur = {
  nom: string;
  transport: 'http' | 'stdio' | 'unknown';
  url: string;
  commande: string;
  arguments: string[];
  variables: number;
  auth: 'header' | 'oauth' | null;
  actif: boolean;
};

export type VariableRequise = { nom: string; libelle: string; requise: boolean };

export type EntreeCatalogue = {
  nom: string;
  description: string;
  source: string;
  transport: Transport;
  auth: string;
  variables: VariableRequise[];
  commande: string;
  arguments: string[];
  url: string;
  installeDepuis: string;
  reference: string;
  initialisation: string[];
  notes: string;
  installe: boolean;
  actif: boolean;
};

export type Diagnostic = { nom: string; message: string };

export type ResultatTest = { ok: boolean; erreur: string; outils: string[] };

export type Brouillon = {
  nom: string;
  transport: Transport;
  url: string;
  auth: AuthHttp;
  jeton: string;
  commande: string;
  arguments: string;
  variables: string;
};

export type CorpsConnecteur = {
  name: string;
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  auth?: AuthHttp;
  bearer_token?: string;
};

export const brouillonVide = (): Brouillon => ({
  nom: '',
  transport: 'http',
  url: '',
  auth: 'none',
  jeton: '',
  commande: '',
  arguments: '',
  variables: '',
});

// --- Lecture ---------------------------------------------------------------------------------

export function lireConnecteurs(corps: unknown): Connecteur[] {
  return liste(objet(corps).servers)
    .map(objet)
    .filter((s) => texte(s.name))
    .map((s) => {
      const transport = texte(s.transport);
      const auth = texte(s.auth);
      return {
        nom: texte(s.name),
        transport: (transport === 'http' || transport === 'stdio' ? transport : 'unknown') as Connecteur['transport'],
        url: texte(s.url),
        commande: texte(s.command),
        arguments: textes(s.args),
        variables: Object.keys(objet(s.env)).length,
        auth: auth === 'header' || auth === 'oauth' ? auth : null,
        actif: s.enabled !== false,
      };
    });
}

export function lireCatalogue(corps: unknown): { entrees: EntreeCatalogue[]; diagnostics: Diagnostic[] } {
  const r = objet(corps);
  return {
    entrees: liste(r.entries)
      .map(objet)
      .filter((e) => texte(e.name))
      .map((e) => ({
        nom: texte(e.name),
        description: texte(e.description),
        source: texte(e.source),
        transport: (texte(e.transport) === 'stdio' ? 'stdio' : 'http') as Transport,
        auth: texte(e.auth_type),
        variables: liste(e.required_env)
          .map(objet)
          .filter((v) => texte(v.name))
          .map((v) => ({ nom: texte(v.name), libelle: texte(v.prompt) || texte(v.name), requise: v.required === true })),
        commande: texte(e.command),
        arguments: textes(e.args),
        url: texte(e.url),
        installeDepuis: texte(e.install_url),
        reference: texte(e.install_ref),
        initialisation: textes(e.bootstrap),
        notes: texte(e.post_install).trim(),
        installe: e.installed === true,
        actif: e.enabled === true,
      })),
    diagnostics: liste(r.diagnostics)
      .map(objet)
      .map((d) => ({ nom: texte(d.name), message: texte(d.message) }))
      .filter((d) => d.nom && d.message),
  };
}

export function lireTest(corps: unknown): ResultatTest {
  const r = objet(corps);
  return {
    ok: r.ok === true,
    erreur: texte(r.error),
    outils: liste(r.tools)
      .map((o) => texte(objet(o).name))
      .filter(Boolean),
  };
}

// --- Affichage -------------------------------------------------------------------------------

/** « auth : bearer » ou « auth : oauth ». */
export const libelleAuth = (auth: Connecteur['auth']) => (auth === 'header' ? 'bearer' : auth ?? '');

/** Ce à quoi le connecteur se relie : son URL, ou sa commande et ses arguments. */
export function cibleConnecteur(c: Connecteur): string {
  if (c.transport === 'http') return c.url || '—';
  return [c.commande, ...c.arguments].filter(Boolean).join(' ') || '—';
}

/** Résultat du test en une ligne, ou null s'il n'y a pas encore eu de test. */
export function texteTest(r: ResultatTest | undefined): { ok: boolean; texte: string } | null {
  if (!r) return null;
  if (!r.ok) return { ok: false, texte: r.erreur || t('configuration.mcp.echecConnexion') };
  return {
    ok: true,
    texte: r.outils.length === 0 ? t('configuration.mcp.aucunOutil') : `${t('configuration.mcp.outils')} ${r.outils.join(', ')}`,
  };
}

export function diagnosticsParNom(diagnostics: readonly Diagnostic[]): Record<string, string[]> {
  const sortie: Record<string, string[]> = {};
  for (const d of diagnostics) (sortie[d.nom] ??= []).push(d.message);
  return sortie;
}

export const estUrlWeb = (v: string) => /^https?:\/\//i.test(v.trim());

export function tronquer(v: string, max: number): string {
  return v.length > max ? `${v.slice(0, max)}...` : v;
}

// --- Formulaire d'ajout ----------------------------------------------------------------------

function lireArguments(brut: string): string[] {
  return brut
    .split(/[\s,]+/)
    .map((v) => v.trim())
    .filter(Boolean);
}

function lireVariables(brut: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const ligneBrute of brut.split('\n')) {
    const ligne = ligneBrute.trim();
    if (!ligne) continue;
    const i = ligne.indexOf('=');
    if (i === -1) continue;
    const cle = ligne.slice(0, i).trim();
    if (cle) env[cle] = ligne.slice(i + 1).trim();
  }
  return env;
}

/** Corps de `POST /api/mcp/servers` ; lève une erreur lisible si un champ manque. */
export function corpsConnecteur(b: Brouillon): CorpsConnecteur {
  const nom = b.nom.trim();
  if (!nom) throw new Error(t('configuration.mcpAjout.nomRequis'));
  if (b.transport === 'http') {
    const url = b.url.trim();
    if (!url) throw new Error(t('configuration.mcpAjout.urlRequise'));
    if (b.auth === 'header' && !b.jeton.trim()) throw new Error(t('configuration.mcpAjout.jetonRequis'));
    const corps: CorpsConnecteur = { name: nom, url };
    if (b.auth !== 'none') corps.auth = b.auth;
    if (b.auth === 'header') corps.bearer_token = b.jeton;
    return corps;
  }
  const commande = b.commande.trim();
  if (!commande) throw new Error(t('configuration.mcpAjout.commandeRequise'));
  const corps: CorpsConnecteur = { name: nom, command: commande };
  const args = lireArguments(b.arguments);
  if (args.length) corps.args = args;
  const env = lireVariables(b.variables);
  if (Object.keys(env).length) corps.env = env;
  return corps;
}

/** Installation depuis le catalogue : le premier champ obligatoire vide, sinon les valeurs remplies. */
export function variablesInstallation(
  entree: EntreeCatalogue,
  saisies: Record<string, string>,
): { manquant: string } | { env: Record<string, string> } {
  const manquant = entree.variables.find((v) => v.requise && !(saisies[v.nom] ?? '').trim());
  if (manquant) return { manquant: manquant.libelle };
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(saisies)) if (v.trim()) env[k] = v.trim();
  return { env };
}

// --- Réseau ----------------------------------------------------------------------------------

export async function chargerConnecteurs(appel: AppelCellule): Promise<Connecteur[]> {
  return lireConnecteurs(await demander(appel, '/api/mcp/servers'));
}

export async function chargerCatalogueMcp(appel: AppelCellule) {
  return lireCatalogue(await demander(appel, '/api/mcp/catalog'));
}

export async function ajouterConnecteur(appel: AppelCellule, corps: CorpsConnecteur): Promise<void> {
  await demander(appel, '/api/mcp/servers', corpsJson('POST', corps));
}

export async function supprimerConnecteur(appel: AppelCellule, nom: string): Promise<void> {
  await demander(appel, `/api/mcp/servers/${seg(nom)}`, corpsJson('DELETE'));
}

export async function testerConnecteur(appel: AppelCellule, nom: string): Promise<ResultatTest> {
  return lireTest(await demander(appel, `/api/mcp/servers/${seg(nom)}/test`, corpsJson('POST')));
}

export async function activerConnecteur(appel: AppelCellule, nom: string, actif: boolean): Promise<void> {
  await demander(appel, `/api/mcp/servers/${seg(nom)}/enabled`, corpsJson('PUT', { enabled: actif }));
}

export async function installerConnecteur(
  appel: AppelCellule,
  nom: string,
  env: Record<string, string>,
): Promise<{ arrierePlan: boolean }> {
  const r = objet(await demander(appel, '/api/mcp/catalog/install', corpsJson('POST', { name: nom, env, enable: true })));
  return { arrierePlan: r.background === true };
}

export type FluxOAuthMcp = {
  id: string;
  statut: 'starting' | 'authorization_required' | 'approved' | 'error' | string;
  url: string;
  erreur: string;
  outils: string[];
};

export function lireFlux(corps: unknown): FluxOAuthMcp {
  const r = objet(corps);
  return {
    id: texte(r.flow_id),
    statut: texte(r.status),
    url: texte(r.authorization_url),
    erreur: texte(r.error),
    outils: liste(r.tools)
      .map((o) => texte(objet(o).name))
      .filter(Boolean),
  };
}

/**
 * Authentification OAuth d'un connecteur, comme le site : la cellule démarre le flux, on ouvre
 * la page d'autorisation, puis on interroge l'état chaque seconde jusqu'à l'accord (ou l'erreur).
 * `fenetreFermee` : vrai quand l'utilisateur a fermé le navigateur avant d'avoir terminé.
 */
export async function authentifierConnecteur(o: {
  appel: AppelCellule;
  nom: string;
  ouvrir: (url: string) => Promise<void>;
  fenetreFermee: () => boolean;
  attendre?: (ms: number) => Promise<void>;
  echecsMax?: number;
}): Promise<FluxOAuthMcp> {
  const attendre = o.attendre ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const echecsMax = o.echecsMax ?? 3;
  const debut = lireFlux(await demander(o.appel, `/api/mcp/servers/${seg(o.nom)}/auth`, corpsJson('POST')));
  if (debut.statut === 'error') throw new Error(debut.erreur || t('configuration.mcp.oauthDemarrage'));
  if (!debut.url) throw new Error(t('configuration.mcp.oauthSansUrl'));
  await o.ouvrir(debut.url);
  let echecs = 0;
  for (;;) {
    let courant: FluxOAuthMcp;
    try {
      courant = lireFlux(await demander(o.appel, `/api/mcp/oauth/flows/${seg(debut.id)}`));
      echecs = 0;
    } catch (e) {
      echecs += 1;
      if (echecs >= echecsMax) throw e;
      await attendre(1000);
      continue;
    }
    if (courant.statut === 'approved') return courant;
    if (courant.statut === 'error') throw new Error(courant.erreur || t('configuration.mcp.oauthRefuse'));
    if (o.fenetreFermee()) throw new Error(t('configuration.mcp.oauthFerme'));
    await attendre(1000);
  }
}

// Message à montrer sur la liste au retour du formulaire d'ajout (le toast du site).
let avisEnAttente: string | null = null;
export function deposerAvis(message: string): void {
  avisEnAttente = message;
}
export function prendreAvis(): string | null {
  const m = avisEnAttente;
  avisEnAttente = null;
  return m;
}
