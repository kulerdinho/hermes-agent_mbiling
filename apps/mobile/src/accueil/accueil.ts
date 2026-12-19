/**
 * Premiers pas d'un nouvel espace Mbiling (après la première connexion, avant le tableau de bord),
 * comme la page `/accueil` de Mbiling Web : 1. Votre organisation · 2. Votre agent principal ·
 * 3. Son cerveau · 4. Discussion avec l'agent, puis la mise en place.
 *
 * Tout ce qui est métier (textes, agent proposé, rôles, modèles, fournisseurs, consigne de
 * l'entretien) vient du réglage de Management, servi par `GET /api/accueil`. Fonctions pures,
 * réseau injecté.
 */
import { t } from '@/i18n';

/** Appel authentifié au Cloud (`useGestionSession().appel`). */
export type AppelCellule = (chemin: string, init?: RequestInit) => Promise<Response>;

// --- Types (mêmes formes que Mbiling Web, lib/accueil.ts) ----------------------------------------

export type ModeleMbiling = { id: string; libelle: string; description?: string };
export type IdFournisseur = 'openai' | 'anthropic' | 'qwen' | 'deepseek';
export type ModeConnexion = 'abonnement' | 'api';

export type ReglageAccueil = {
  actif: boolean;
  autre_api: boolean;
  textes: Record<string, string>;
  agent: { nom: string; role: string; roles: string[]; instructions: string };
  modeles_mbiling: ModeleMbiling[];
  fournisseurs: { id: IdFournisseur; modes: ModeConnexion[] }[];
  entretien: { questions: number | string; consigne: string };
  mise_en_place: { creer_taches: boolean };
};

export type EtatAccueil = {
  actif: boolean;
  fait: boolean;
  reglages?: ReglageAccueil;
  agent?: { nom: string; role: string; photo: boolean };
  rappel?: boolean;
};

export type ReponseCerveau = {
  ok: boolean;
  applique?: boolean;
  modeles?: string[];
  adresse?: string;
  message?: string;
};

export type Mission = {
  mission: string;
  taches: { titre: string }[];
  agents: { nom: string; role: string }[];
};

export type DebutAppareil = { session: string; code: string; adresse: string; intervalle: number };
export type SondageAppareil = { statut: 'pending' | 'approved' | 'denied' | 'expired' | 'error'; message: string };

// --- Lecture des réponses -------------------------------------------------------------------------

const texte = (v: unknown): string => (typeof v === 'string' ? v : '');
const objet = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const liste = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const FOURNISSEURS_CONNUS: readonly IdFournisseur[] = ['openai', 'anthropic', 'qwen', 'deepseek'];

/** Lit le réglage de l'accueil tel que Management le sert (rien n'est inventé ici). */
export function lireReglage(brut: unknown): ReglageAccueil | undefined {
  if (!brut || typeof brut !== 'object') return undefined;
  const r = objet(brut);
  const textes: Record<string, string> = {};
  for (const [cle, valeur] of Object.entries(objet(r.textes))) if (typeof valeur === 'string') textes[cle] = valeur;
  const agent = objet(r.agent);
  const entretien = objet(r.entretien);
  const questions = entretien.questions;
  return {
    actif: r.actif !== false,
    autre_api: r.autre_api === true,
    textes,
    agent: {
      nom: texte(agent.nom),
      role: texte(agent.role),
      roles: liste(agent.roles).filter((x): x is string => typeof x === 'string' && !!x),
      instructions: texte(agent.instructions),
    },
    modeles_mbiling: liste(r.modeles_mbiling)
      .map(objet)
      .filter((m) => texte(m.id))
      .map((m) => ({
        id: texte(m.id),
        libelle: texte(m.libelle) || texte(m.id),
        ...(texte(m.description) ? { description: texte(m.description) } : {}),
      })),
    fournisseurs: liste(r.fournisseurs)
      .map(objet)
      .filter((f) => FOURNISSEURS_CONNUS.includes(f.id as IdFournisseur))
      .map((f) => ({
        id: f.id as IdFournisseur,
        modes: liste(f.modes).filter((m): m is ModeConnexion => m === 'abonnement' || m === 'api'),
      }))
      .filter((f) => f.modes.length > 0),
    entretien: {
      questions: typeof questions === 'number' || typeof questions === 'string' ? questions : 4,
      consigne: texte(entretien.consigne),
    },
    mise_en_place: { creer_taches: objet(r.mise_en_place).creer_taches === true },
  };
}

/** Lit `GET /api/accueil`. */
export function lireEtatAccueil(corps: unknown): EtatAccueil {
  const c = objet(corps);
  const etat: EtatAccueil = { actif: c.actif === true, fait: c.fait === true, rappel: c.rappel === true };
  const reglages = lireReglage(c.reglages);
  if (reglages) etat.reglages = reglages;
  if (c.agent && typeof c.agent === 'object') {
    const a = objet(c.agent);
    etat.agent = { nom: texte(a.nom), role: texte(a.role), photo: a.photo === true };
  }
  return etat;
}

/** Lit la réponse de `POST /api/accueil/cerveau`. */
export function lireReponseCerveau(corps: unknown): ReponseCerveau {
  const c = objet(corps);
  const r: ReponseCerveau = { ok: c.ok === true };
  if (typeof c.applique === 'boolean') r.applique = c.applique;
  if (Array.isArray(c.modeles)) r.modeles = c.modeles.filter((m): m is string => typeof m === 'string');
  if (texte(c.adresse)) r.adresse = texte(c.adresse);
  if (texte(c.message)) r.message = texte(c.message);
  return r;
}

/** Message d'erreur d'une réponse refusée : `detail` (cellule), `erreur` (orchestrateur), sinon HTTP. */
export function messageErreur(statut: number, corps: unknown): string {
  const c = objet(corps);
  if (typeof c.detail === 'string' && c.detail) return c.detail;
  if (Array.isArray(c.detail)) {
    const msg = c.detail.map((d) => texte(objet(d).msg)).filter(Boolean).join(' ');
    if (msg) return msg;
  }
  if (texte(c.erreur)) return texte(c.erreur);
  if (texte(c.message)) return texte(c.message);
  return t('premiersPas.erreurHttp').replace('{n}', String(statut));
}

// --- Appels (mêmes chemins et corps que Mbiling Web) ---------------------------------------------

const JSON_ENTETES = { 'Content-Type': 'application/json', Accept: 'application/json' };
const json = (corps: unknown, methode = 'POST'): RequestInit => ({ method: methode, headers: JSON_ENTETES, body: JSON.stringify(corps) });

async function lireJson(r: Response): Promise<unknown> {
  const corps: unknown = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(messageErreur(r.status, corps));
  return corps;
}

export type CorpsAgent = { nom: string; role: string; instructions: string };
export type CorpsTerminer = {
  passe?: boolean;
  organisation?: string;
  mission?: string;
  taches?: Mission['taches'];
  agents?: Mission['agents'];
};

/** Fournisseur OAuth de l'abonnement ChatGPT (comme `api.startOAuthLogin("openai-codex")` du web). */
export const OAUTH_ABONNEMENT = 'openai-codex';

export function creerAccueilApi(appel: AppelCellule) {
  const agentChemin = (agent: string, suite: string) => `/api/profiles/${encodeURIComponent(agent)}/${suite}`;
  return {
    etat: async () => lireEtatAccueil(await lireJson(await appel('/api/accueil', { headers: { Accept: 'application/json' } }))),
    agent: async (corps: CorpsAgent) => {
      await lireJson(await appel('/api/accueil/agent', json(corps)));
    },
    poserPhoto: async (image: string, agent = 'default') => {
      await lireJson(await appel(agentChemin(agent, 'photo'), json({ image }, 'PUT')));
    },
    retirerPhoto: async (agent = 'default') => {
      await lireJson(await appel(agentChemin(agent, 'photo'), { method: 'DELETE', headers: { Accept: 'application/json' } }));
    },
    /** La photo actuelle, en adresse `data:` (l'image du Cloud demande le jeton de l'utilisateur). */
    lirePhoto: async (agent = 'default'): Promise<string | null> => {
      const r = await appel(agentChemin(agent, 'photo'));
      if (!r.ok) return null;
      const type = (r.headers.get('content-type') ?? 'image/jpeg').split(';')[0].trim();
      return `data:${type};base64,${base64DepuisOctets(new Uint8Array(await r.arrayBuffer()))}`;
    },
    cerveau: async (corps: Record<string, string>) =>
      lireReponseCerveau(await lireJson(await appel('/api/accueil/cerveau', json(corps)))),
    terminer: async (corps: CorpsTerminer) => {
      const c = objet(await lireJson(await appel('/api/accueil/terminer', json(corps))));
      return { ok: c.ok === true, taches: liste(c.taches).filter((x): x is string => typeof x === 'string') };
    },
    /** Nom affiché du compte connecté (`/api/auth/me`), ou '' . */
    moi: async (): Promise<string> => {
      try {
        const r = await appel('/api/auth/me', { headers: { Accept: 'application/json' } });
        return r.ok ? texte(objet(await r.json()).display_name) : '';
      } catch {
        return '';
      }
    },
    /** Organisation du compte connecté (service de l'orchestrateur, hors de la cellule). */
    organisation: async (): Promise<{ nom: string; utilisateur: string } | null> => {
      try {
        const r = await appel('/mbiling/compte', { headers: { Accept: 'application/json' } });
        if (!r.ok) return null;
        const c = objet(await r.json());
        return { nom: texte(objet(c.organisation).nom), utilisateur: texte(c.nom) };
      } catch {
        return null;
      }
    },
    nommerOrganisation: async (nom: string): Promise<string> => {
      const r = await appel('/mbiling/organisation', json({ nom }));
      const corps = objet(await r.json().catch(() => ({})));
      if (!r.ok) throw new Error(texte(corps.erreur) || t('premiersPas.erreurEnregistrement').replace('{n}', String(r.status)));
      return texte(corps.nom) || nom;
    },
    debutAbonnement: async (): Promise<DebutAppareil> => {
      const c = objet(await lireJson(await appel(`/api/providers/oauth/${OAUTH_ABONNEMENT}/start`, { method: 'POST', headers: JSON_ENTETES, body: '{}' })));
      return lireDebutAppareil(c);
    },
    sonderAbonnement: async (session: string): Promise<SondageAppareil> => {
      const c = objet(await lireJson(await appel(`/api/providers/oauth/${OAUTH_ABONNEMENT}/poll/${encodeURIComponent(session)}`, { headers: { Accept: 'application/json' } })));
      return lireSondage(c);
    },
    annulerAbonnement: async (session: string) => {
      await appel(`/api/providers/oauth/sessions/${encodeURIComponent(session)}`, { method: 'DELETE' });
    },
  };
}

export type AccueilApi = ReturnType<typeof creerAccueilApi>;

/** Début de la connexion par code ; seul le parcours « device_code » convient ici (comme le web). */
export function lireDebutAppareil(corps: unknown): DebutAppareil {
  const c = objet(corps);
  if (c.flow !== 'device_code' || !texte(c.session_id) || !texte(c.user_code)) throw new Error(t('premiersPas.cerveau.codeIndispo'));
  return {
    session: texte(c.session_id),
    code: texte(c.user_code),
    adresse: texte(c.verification_url),
    intervalle: typeof c.poll_interval === 'number' ? c.poll_interval : 5,
  };
}

export function lireSondage(corps: unknown): SondageAppareil {
  const c = objet(corps);
  const s = c.status;
  const statut = s === 'pending' || s === 'approved' || s === 'denied' || s === 'expired' ? s : 'error';
  return { statut, message: texte(c.error_message) };
}

/** Pause entre deux sondages de l'abonnement : l'intervalle du serveur, 3 s au moins. */
export function delaiSondageMs(intervalle: number): number {
  return Math.max(3, intervalle) * 1000;
}

// --- Textes -------------------------------------------------------------------------------------

/** Remplace {organisation}, {agent}, {role}, {utilisateur}, {questions} dans un texte du réglage. */
export function remplir(modele: string, valeurs: Record<string, string | number>): string {
  return modele.replace(/\{(\w+)\}/g, (tout, cle: string) => (cle in valeurs ? String(valeurs[cle]) : tout));
}

export function initiale(nom: string): string {
  return (nom.trim()[0] ?? 'A').toUpperCase();
}

/** Prénom de l'utilisateur : nom affiché du compte, sinon celui de l'orchestrateur. */
export function prenomUtilisateur(affiche: string, duCompte: string): string {
  const qui = affiche || duCompte || '';
  return qui.split(' ')[0] || qui;
}

export function nombreQuestions(r: ReglageAccueil): number {
  return Number(r.entretien.questions) || 4;
}

// --- Étape 1 : l'organisation ------------------------------------------------------------------

export const ORGANISATION_MAX = 60;

export function nettoyerOrganisation(nom: string): string {
  return nom.trim().replace(/\s+/g, ' ');
}

/** Le message d'erreur à montrer, ou null si le nom convient (2 à 60 caractères). */
export function erreurOrganisation(nom: string): string | null {
  const propre = nettoyerOrganisation(nom);
  return propre.length < 2 || propre.length > ORGANISATION_MAX ? t('premiersPas.erreurOrganisation') : null;
}

// --- Étape 2 : l'agent principal ---------------------------------------------------------------

export const AUTRE_ROLE = '__autre__';
export const INSTRUCTIONS_MAX = 4000;
export const NOM_AGENT_MAX = 64;
export const ROLE_LIBRE_MAX = 120;

/** Rôles proposés : ceux du réglage, précédés du rôle actuel s'il n'en fait pas partie. */
export function rolesProposes(roles: string[], roleChoisi: string): string[] {
  return roles.includes(roleChoisi) || !roleChoisi || roleChoisi === AUTRE_ROLE ? roles : [roleChoisi, ...roles];
}

export function roleEffectif(roleChoisi: string, roleLibre: string): string {
  return roleChoisi === AUTRE_ROLE ? roleLibre.trim() : roleChoisi;
}

export function erreurAgent(nom: string, role: string): string | null {
  return !nom.trim() || !role ? t('premiersPas.erreurAgent') : null;
}

export function corpsAgent(nom: string, role: string, instructions: string): CorpsAgent {
  return { nom: nom.trim(), role, instructions: instructions.trim() };
}

/** Valeurs de départ de l'étape 2 : brouillon, sinon agent existant, sinon réglage. */
export function departAgent(
  etat: EtatAccueil,
  r: ReglageAccueil,
  organisation: string,
  brouillon: Brouillon,
): { nom: string; role: string; instructions: string } {
  return {
    nom: brouillon.nom || etat.agent?.nom || r.agent.nom,
    role: brouillon.role || etat.agent?.role || r.agent.role,
    instructions: brouillon.instructions || remplir(r.agent.instructions, { organisation }),
  };
}

// --- Photo --------------------------------------------------------------------------------------

/** Côté du carré envoyé (comme le web : 320 px, JPEG). */
export const PHOTO_COTE = 320;
const TYPES_PHOTO = /^image\/(png|jpeg|webp)$/;

/** Adresse `data:` envoyée au Cloud ; refuse ce qui n'est pas PNG, JPEG ou WebP. */
export function adressePhotoData(type: string | null | undefined, base64: string): string {
  const mime = (type || 'image/jpeg').toLowerCase().replace('image/jpg', 'image/jpeg');
  if (!TYPES_PHOTO.test(mime)) throw new Error(t('premiersPas.photoFormat'));
  if (!base64) throw new Error(t('premiersPas.photoIllisible'));
  return `data:${mime};base64,${base64}`;
}

/** Type réel d'une image d'après ses premiers octets (le sélecteur peut annoncer HEIC pour un JPEG). */
export function typeImageBase64(base64: string): string | null {
  if (base64.startsWith('/9j/')) return 'image/jpeg';
  if (base64.startsWith('iVBORw0KGgo')) return 'image/png';
  if (base64.startsWith('UklGR') && debutDecode(base64.slice(0, 16)).slice(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** Décode quelques caractères base64 en texte latin-1 (pour lire une signature). */
function debutDecode(morceau: string): string {
  let bits = 0;
  let valeur = 0;
  let sortie = '';
  for (const car of morceau) {
    const n = ALPHABET.indexOf(car);
    if (n < 0) break;
    valeur = (valeur << 6) | n;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      sortie += String.fromCharCode((valeur >> bits) & 255);
    }
  }
  return sortie;
}

const ALPHABET ='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Base64 standard (avec remplissage). */
export function base64DepuisOctets(octets: Uint8Array): string {
  let sortie = '';
  for (let i = 0; i < octets.length; i += 3) {
    const a = octets[i];
    const b = i + 1 < octets.length ? octets[i + 1] : 0;
    const c = i + 2 < octets.length ? octets[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    sortie += ALPHABET[(n >> 18) & 63] + ALPHABET[(n >> 12) & 63];
    sortie += i + 1 < octets.length ? ALPHABET[(n >> 6) & 63] : '=';
    sortie += i + 2 < octets.length ? ALPHABET[n & 63] : '=';
  }
  return sortie;
}

// --- Étape 3 : le cerveau ----------------------------------------------------------------------

export type Choix = 'mbiling' | IdFournisseur | 'autre';

export type EtatFournisseur = {
  mode: ModeConnexion;
  cle: string;
  verifie: boolean;
  modeles: string[];
  modele: string;
  message: string;
  enCours: boolean;
  appareil?: DebutAppareil;
  guide: boolean;
};

export type EtatAutre = {
  adresse: string;
  cle: string;
  nom: string;
  modeles: string[];
  modele: string;
  message: string;
  enCours: boolean;
};

export const AUTRE_VIDE: EtatAutre = { adresse: '', cle: '', nom: '', modeles: [], modele: '', message: '', enCours: false };

export function fournisseurVide(mode: ModeConnexion): EtatFournisseur {
  return { mode, cle: '', verifie: false, modeles: [], modele: '', message: '', enCours: false, guide: false };
}

/** Un état par fournisseur proposé ; la clé API d'abord quand elle est proposée. */
export function etatsInitiaux(fournisseurs: ReglageAccueil['fournisseurs']): Record<string, EtatFournisseur> {
  return Object.fromEntries(fournisseurs.map((f) => [f.id, fournisseurVide(f.modes.includes('api') ? 'api' : 'abonnement')]));
}

/** « Continuer » s'ouvre quand un modèle est prêt. */
export function cerveauPret(choix: Choix, etats: Record<string, EtatFournisseur>, autre: EtatAutre): boolean {
  if (choix === 'mbiling') return true;
  if (choix === 'autre') return !!autre.modele;
  return !!etats[choix]?.verifie && !!etats[choix]?.modele;
}

export function corpsVerifierCle(id: IdFournisseur, cle: string): Record<string, string> {
  return { mode: 'cle', fournisseur: id, cle: cle.trim() };
}

export function corpsAbonnementModeles(id: IdFournisseur): Record<string, string> {
  return { mode: 'abonnement', fournisseur: id };
}

export function corpsListerAutre(autre: EtatAutre): Record<string, string> {
  return { mode: 'autre', adresse: autre.adresse.trim(), cle: autre.cle.trim() };
}

/** Le corps envoyé par « Continuer » à l'étape 3. */
export function corpsContinuer(
  choix: Choix,
  modeleMbiling: string,
  etats: Record<string, EtatFournisseur>,
  autre: EtatAutre,
): Record<string, string> {
  if (choix === 'mbiling') return { mode: 'mbiling', modele: modeleMbiling };
  if (choix === 'autre') {
    return { mode: 'autre', adresse: autre.adresse.trim(), cle: autre.cle.trim(), modele: autre.modele, nom: autre.nom.trim() };
  }
  const e = etats[choix];
  return { mode: e.mode === 'api' ? 'cle' : 'abonnement', fournisseur: choix, modele: e.modele };
}

/** Après « Vérifier » : clé effacée du téléphone, modèles proposés, le premier choisi. */
export function apresVerificationCle(r: ReponseCerveau): Partial<EtatFournisseur> {
  if (!r.ok) return { enCours: false, message: r.message || t('premiersPas.cerveau.cleRefusee') };
  const modeles = r.modeles ?? [];
  return { enCours: false, verifie: true, cle: '', modeles, modele: modeles[0] ?? '', message: '' };
}

export function apresListeAutre(autre: EtatAutre, r: ReponseCerveau): EtatAutre {
  if (!r.ok) return { ...autre, enCours: false, message: r.message || t('premiersPas.cerveau.verifImpossible') };
  const modeles = r.modeles ?? [];
  return { ...autre, enCours: false, adresse: r.adresse || autre.adresse, modeles, modele: modeles[0] ?? '' };
}

// --- Étape 4 : l'entretien ----------------------------------------------------------------------

const BLOC_MISSION = /```mission\s*([\s\S]*?)(```|$)/;

/**
 * Sépare le texte montré à l'utilisateur du bloc ```mission``` que l'agent ajoute en fin d'entretien.
 * `mission` vaut `null` tant que le bloc est absent, incomplet ou illisible.
 */
export function lireMission(texteAgent: string): { visible: string; mission: Mission | null } {
  const trouve = BLOC_MISSION.exec(texteAgent);
  if (!trouve) return { visible: texteAgent, mission: null };
  const visible = texteAgent.slice(0, trouve.index).trim();
  if (trouve[2] !== '```') return { visible, mission: null };
  try {
    const brut = JSON.parse(trouve[1].trim()) as Partial<Mission>;
    if (typeof brut.mission !== 'string' || !brut.mission.trim()) return { visible, mission: null };
    const taches = (Array.isArray(brut.taches) ? brut.taches : [])
      .filter((x): x is { titre: string } => !!x && typeof (x as { titre?: unknown }).titre === 'string')
      .map((x) => ({ titre: x.titre.trim().slice(0, 200) }))
      .filter((x) => x.titre)
      .slice(0, 5);
    const agents = (Array.isArray(brut.agents) ? brut.agents : [])
      .filter((a): a is { nom: string; role: string } => !!a && typeof (a as { nom?: unknown }).nom === 'string')
      .map((a) => ({ nom: a.nom.trim().slice(0, 64), role: String(a.role ?? '').trim().slice(0, 200) }))
      .filter((a) => a.nom)
      .slice(0, 5);
    return { visible, mission: { mission: brut.mission.trim().slice(0, 1000), taches, agents } };
  } catch {
    return { visible, mission: null };
  }
}

export type Bulle = { cle: string; role: 'agent' | 'moi' | 'systeme'; texte: string };

/** Pendant que l'agent écrit : sa bulle « en-cours » montre le texte reçu, sans le bloc mission. */
export function bullesPendant(bulles: Bulle[], recu: string): Bulle[] {
  const visible = lireMission(recu).visible;
  const dernier = bulles[bulles.length - 1];
  if (dernier?.cle === 'en-cours') return [...bulles.slice(0, -1), { ...dernier, texte: visible }];
  return [...bulles, { cle: 'en-cours', role: 'agent', texte: visible }];
}

/** Fin d'une réponse : la bulle « en-cours » devient définitive, l'erreur éventuelle s'ajoute. */
export function bullesFin(
  bulles: Bulle[],
  final: string,
  erreur: string,
  horodatage: number,
): { bulles: Bulle[]; mission: Mission | null } {
  const { visible, mission } = lireMission(final);
  const sans = bulles.filter((x) => x.cle !== 'en-cours');
  const suite: Bulle[] = visible ? [...sans, { cle: `a${horodatage}`, role: 'agent', texte: visible }] : sans;
  return { bulles: erreur ? [...suite, { cle: `e${horodatage}`, role: 'systeme', texte: erreur }] : suite, mission };
}

/** « Terminer l'entretien » apparaît après assez de réponses (questions + 2), quand l'agent a fini. */
export function peutTerminer(envoyes: number, questions: number, occupe: boolean): boolean {
  return envoyes >= questions + 2 && !occupe;
}

/** Paramètres JSON-RPC de l'entretien (mêmes que Mbiling Web). */
export const PARAMS_CREATION = { source: 'dashboard' } as const;
export function paramsConsigne(session: string, consigne: string) {
  return { session_id: session, text: consigne, surface: 'dashboard', display_kind: 'hidden' };
}
export function paramsReponse(session: string, texteMessage: string) {
  return { session_id: session, text: texteMessage, surface: 'dashboard' };
}

// --- Mise en place ------------------------------------------------------------------------------

export type Ligne = { texte: string; detail?: string; derniere?: boolean };

export function corpsTerminer(mission: Mission | null, passe: boolean, organisation: string): CorpsTerminer {
  return passe
    ? { passe: true, organisation }
    : { mission: mission?.mission ?? '', taches: mission?.taches ?? [], agents: mission?.agents ?? [], organisation };
}

export function lignesPrevues(mission: Mission | null): Ligne[] {
  return mission ? [{ texte: t('premiersPas.mise.missionNotee'), detail: mission.mission }] : [];
}

export function ligneAttente(): Ligne {
  return { texte: t('premiersPas.mise.preparation') };
}

/** La liste qui se coche une fois `terminer` revenu (ou en échec : sans les tâches). */
export function lignesFinales(mission: Mission | null, taches: string[] | null): Ligne[] {
  const suite = lignesPrevues(mission);
  if (taches) {
    for (const titre of taches) {
      suite.push({ texte: t('premiersPas.mise.tachePreparee'), detail: t('premiersPas.mise.enAttenteAccord').replace('{titre}', titre) });
    }
    for (const a of mission?.agents ?? []) {
      suite.push({
        texte: t('premiersPas.mise.agentPropose').replace('{nom}', a.nom),
        detail: `${a.role ? `${a.role} — ` : ''}${t('premiersPas.mise.aCreer')}`,
      });
    }
  }
  suite.push({ texte: t('premiersPas.mise.ouverture'), derniere: true });
  return suite;
}

// --- Brouillon (rien de secret : jamais de clé) -------------------------------------------------

export type Brouillon = { etape?: number; organisation?: string; nom?: string; role?: string; instructions?: string };

export function lireBrouillon(brut: string | null): Brouillon {
  if (!brut) return {};
  try {
    const b = objet(JSON.parse(brut));
    const sortie: Brouillon = {};
    if (typeof b.etape === 'number') sortie.etape = b.etape;
    for (const cle of ['organisation', 'nom', 'role', 'instructions'] as const) if (typeof b[cle] === 'string') sortie[cle] = b[cle] as string;
    return sortie;
  } catch {
    return {};
  }
}

/** Étape de reprise : de 1 à 3 (l'entretien recommence toujours depuis le cerveau). */
export function etapeDeReprise(b: Brouillon): number {
  return Math.min(Math.max(b.etape ?? 1, 1), 3);
}
