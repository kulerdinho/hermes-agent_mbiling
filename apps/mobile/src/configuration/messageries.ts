/**
 * Messageries : la page Messageries de Mbiling Web (ChannelsPage, messageries-fr,
 * AllowlistInput) — liste des messageries de la cellule, interrupteur, test, configuration
 * (formulaire construit à partir des champs envoyés par le serveur), redémarrage de la
 * passerelle, création du bot Telegram par QR code et appairage WhatsApp.
 */
import { langueActuelle, t, type CleTexte } from '@/i18n';

import { corpsJson, demander, ErreurApi, etatAction, liste, objet, seg, texte, type AppelCellule } from './api';

export type ChampMessagerie = {
  cle: string;
  requis: boolean;
  defini: boolean;
  valeurMasquee: string;
  description: string;
  libelle: string;
  aide: string;
  url: string;
  secret: boolean;
  liste: boolean;
  valeur: string;
  avance: boolean;
};

export type EtapeGuide = { texte: string; lien: string; libelleLien: string };

export type Messagerie = {
  id: string;
  nom: string;
  description: string;
  documentation: string;
  guide: { titre: string; intro: string; etapes: EtapeGuide[]; note: string } | null;
  active: boolean;
  configuree: boolean;
  passerelleActive: boolean;
  etat: string;
  erreur: string;
  urlRappel: string;
  coupeeParRelais: boolean;
  viaRelais: boolean;
  relaisExclusif: boolean;
  whatsapp: { mode: string; autorisesDefinis: boolean } | null;
  champs: ChampMessagerie[];
};

export type ListeMessageries = { messageries: Messagerie[]; fichierEnv: string; commandeDemarrage: string };

// --- Lecture ---------------------------------------------------------------------------------

function lireChamp(brut: unknown): ChampMessagerie {
  const v = objet(brut);
  return {
    cle: texte(v.key),
    requis: v.required === true,
    defini: v.is_set === true,
    valeurMasquee: texte(v.redacted_value),
    description: texte(v.description),
    libelle: texte(v.prompt),
    aide: texte(v.help),
    url: texte(v.url),
    secret: v.is_password === true,
    liste: v.is_list === true,
    valeur: texte(v.value),
    avance: v.advanced === true,
  };
}

export function lireMessagerie(brut: unknown): Messagerie {
  const p = objet(brut);
  const guide = p.assistant ? objet(p.assistant) : null;
  const wa = p.whatsapp_setup ? objet(p.whatsapp_setup) : null;
  return {
    id: texte(p.id),
    nom: texte(p.name) || texte(p.id),
    description: texte(p.description),
    documentation: texte(p.docs_url),
    guide: guide
      ? {
          titre: texte(guide.titre),
          intro: texte(guide.intro),
          etapes: liste(guide.etapes)
            .map(objet)
            .map((e) => ({ texte: texte(e.texte), lien: texte(e.lien), libelleLien: texte(e.libelle_lien) })),
          note: texte(guide.note),
        }
      : null,
    active: p.enabled === true,
    configuree: p.configured === true,
    passerelleActive: p.gateway_running === true,
    etat: texte(p.state),
    erreur: texte(p.error_message),
    urlRappel: texte(p.ingress_url),
    coupeeParRelais: p.disabled_by_relay === true,
    viaRelais: p.relay_fronted === true,
    relaisExclusif: p.relay_exclusive === true,
    whatsapp: wa ? { mode: texte(wa.mode), autorisesDefinis: wa.allowed_users_set === true } : null,
    champs: liste(p.env_vars).map(lireChamp).filter((c) => c.cle),
  };
}

export function lireMessageries(corps: unknown): ListeMessageries {
  const r = objet(corps);
  return {
    messageries: liste(r.platforms).map(lireMessagerie).filter((m) => m.id),
    fichierEnv: texte(r.env_path) || '~/.mbiling/.env',
    commandeDemarrage: texte(r.gateway_start_command) || 'mbiling gateway start',
  };
}

// --- État et compteurs -----------------------------------------------------------------------

export type TonEtat = 'succes' | 'alerte' | 'danger' | 'secondaire' | 'contour';

const ETATS: Record<string, [TonEtat, CleTexte]> = {
  connected: ['succes', 'configuration.messageries.etat.connectee'],
  pending_restart: ['alerte', 'configuration.messageries.etat.redemarrage'],
  gateway_stopped: ['alerte', 'configuration.messageries.etat.passerelleArretee'],
  startup_failed: ['danger', 'configuration.messageries.etat.echecDemarrage'],
  disconnected: ['alerte', 'configuration.messageries.etat.deconnectee'],
  not_configured: ['contour', 'configuration.messageries.etat.nonConfiguree'],
  disabled: ['secondaire', 'configuration.messageries.etat.desactivee'],
  fatal: ['danger', 'configuration.messageries.etat.erreur'],
};

/** Pastille d'état d'une messagerie, avec les cas du relais (Team Gateway) d'abord. */
export function pastilleEtat(m: Pick<Messagerie, 'etat' | 'relaisExclusif' | 'coupeeParRelais'>): { ton: TonEtat; libelle: string } {
  if (m.relaisExclusif) return { ton: 'secondaire', libelle: t('configuration.messageries.etat.viaRelais') };
  if (m.coupeeParRelais) return { ton: 'secondaire', libelle: t('configuration.messageries.etat.gereeRelais') };
  const e = ETATS[m.etat];
  return e ? { ton: e[0], libelle: t(e[1]) } : { ton: 'contour', libelle: m.etat };
}

export const nombreConfigurees = (l: readonly Messagerie[]) => l.filter((m) => m.configuree).length;
export const nombreConnectees = (l: readonly Messagerie[]) => l.filter((m) => m.etat === 'connected').length;

// --- Textes français des messageries (le serveur les envoie en anglais) ----------------------

const DESCRIPTIONS_FR: Record<string, string> = {
  telegram: 'Utilisez Mbiling depuis Telegram : messages privés, groupes et sujets.',
  discord: 'Connectez Mbiling à Discord : messages privés, salons et fils.',
  slack: 'Utilisez Mbiling depuis Slack (Socket Mode). Ajoutez les identifiants des membres autorisés pour que le bot leur réponde.',
  mattermost: 'Connectez Mbiling aux canaux et messages privés Mattermost.',
  matrix: 'Utilisez Mbiling dans les salons et messages privés Matrix.',
  whatsapp: 'Utilisez Mbiling sur WhatsApp grâce au pont intégré, appairé par QR code.',
  signal: 'Connectez Mbiling à Signal via un pont REST signal-cli.',
  bluebubbles: 'Utilisez Mbiling sur iMessage via un serveur BlueBubbles.',
  email: 'Écrivez à Mbiling depuis une boîte e-mail (IMAP/SMTP).',
  sms: 'Envoyez et recevez des SMS via Twilio.',
  dingtalk: 'Connectez Mbiling aux groupes DingTalk (钉钉).',
  feishu: 'Utilisez Mbiling dans Feishu / Lark.',
  google_chat: 'Connectez Mbiling à Google Chat via Cloud Pub/Sub.',
  wecom: 'Bot de groupe WeCom en envoi seul, par webhook.',
  wecom_callback: 'Intégration WeCom dans les deux sens, par application de rappel.',
  weixin: "Connectez un compte WeChat personnel via l'API iLink Bot de Tencent.",
  qqbot: 'Connectez Mbiling à un bot QQ de la QQ Open Platform.',
  yuanbao: 'Connectez Mbiling à Tencent Yuanbao.',
  api_server: 'Exposez Mbiling comme une API HTTP compatible OpenAI, pour des outils comme Open WebUI.',
  webhook: "Recevez des événements de GitHub, GitLab et d'autres sources de webhooks.",
  a2a: 'Aucun paquet supplémentaire nécessaire.',
  buzz: "Nécessite l'outil en ligne de commande buzz (https://github.com/block/buzz), dans le PATH ou dans BUZZ_CLI_PATH.",
  photon: 'Utilisez Mbiling sur iMessage via la plateforme gérée Spectrum de Photon.',
  irc: 'Relayez les messages entre un canal IRC (ou des messages privés) et Mbiling.',
  line: 'Utilisez Mbiling depuis LINE via le webhook de la LINE Messaging API.',
  msgraph_webhook: 'Recevez les notifications de Microsoft Graph (réunions Teams, Outlook…).',
  teams: 'Connectez Mbiling aux discussions Microsoft Teams via le Bot Framework.',
  ntfy: 'Discutez avec Mbiling via des sujets ntfy (ntfy.sh ou auto-hébergé).',
  raft: "Rejoignez un espace Raft en tant qu'agent externe.",
  relay: 'Adaptateur générique, relayé par le connecteur Relais de Mbiling.',
  simplex: 'Discutez avec Mbiling sur SimpleX Chat via un service simplex-chat local.',
  whatsapp_cloud: "Utilisez Mbiling via l'API WhatsApp Cloud hébergée par Meta (sans pont local).",
};

const CHAMPS_FR: Record<string, { libelle: string; description?: string }> = {
  TELEGRAM_BOT_TOKEN: {
    libelle: 'Jeton du bot Telegram',
    description: 'Jeton complet du bot créé avec @BotFather (identifiant numérique, deux-points, puis le secret).',
  },
  TELEGRAM_ALLOWED_USERS: {
    libelle: 'Identifiants Telegram autorisés (séparés par des virgules)',
    description:
      "Facultatif : identifiants numériques autorisés d'emblée. Laissez vide pour approuver les nouveaux utilisateurs par appairage en message privé.",
  },
  TELEGRAM_WEBHOOK_SECRET: {
    libelle: 'Secret du webhook',
    description: 'Jeton secret envoyé par Telegram avec chaque mise à jour (obligatoire avec TELEGRAM_WEBHOOK_URL).',
  },
  DISCORD_BOT_TOKEN: { libelle: 'Jeton du bot Discord', description: 'Jeton du bot, depuis le Developer Portal de Discord.' },
  DISCORD_ALLOWED_USERS: {
    libelle: 'Identifiants Discord autorisés (séparés par des virgules)',
    description: 'Identifiants des utilisateurs Discord autorisés à utiliser le bot.',
  },
  SLACK_BOT_TOKEN: {
    libelle: 'Jeton du bot Slack (xoxb-…)',
    description: "Jeton du bot (xoxb-), dans « OAuth & Permissions » après l'installation de votre application.",
  },
  SLACK_APP_TOKEN: {
    libelle: "Jeton d'application Slack (xapp-…)",
    description: "Jeton d'application (xapp-) pour le Socket Mode, dans « Basic Information → App-Level Tokens ».",
  },
  SLACK_ALLOWED_USERS: {
    libelle: 'Identifiants des membres Slack autorisés',
    description: 'Identifiants séparés par des virgules (ex. U01ABC2DEF3). Sans eux, Slack peut se connecter mais refuser les messages.',
  },
  WHATSAPP_ENABLED: { libelle: 'Activer WhatsApp ? (true/false)', description: 'Active la messagerie WhatsApp (le pont Node.js doit tourner).' },
  WHATSAPP_MODE: { libelle: 'Mode WhatsApp', description: 'Mode du pont WhatsApp.' },
  WHATSAPP_DM_POLICY: { libelle: 'Règle des messages privés WhatsApp', description: 'Comment les messages privés WhatsApp sont autorisés.' },
  WHATSAPP_ALLOWED_USERS: {
    libelle: 'Utilisateurs autorisés (séparés par des virgules)',
    description: 'Identifiants WhatsApp autorisés à parler au bot.',
  },
  WHATSAPP_CLOUD_ACCESS_TOKEN: { libelle: "Jeton d'accès WhatsApp Cloud", description: "Jeton d'accès permanent d'un utilisateur système." },
  WHATSAPP_CLOUD_ALLOWED_USERS: {
    libelle: 'Numéros autorisés (séparés par des virgules)',
    description: 'Numéros WhatsApp autorisés à parler au bot.',
  },
  WHATSAPP_CLOUD_API_VERSION: { libelle: "Version de l'API Graph", description: "Version de l'API Graph (par défaut : v20.0)." },
  WHATSAPP_CLOUD_APP_ID: { libelle: "Identifiant de l'application WhatsApp Cloud", description: "Identifiant de l'application Meta (facultatif)." },
  WHATSAPP_CLOUD_APP_SECRET: {
    libelle: "Secret de l'application WhatsApp Cloud",
    description: 'Clé HMAC qui vérifie la signature des webhooks (X-Hub-Signature-256).',
  },
  WHATSAPP_CLOUD_DM_POLICY: {
    libelle: 'Règle des messages privés',
    description: "open, allowlist ou disabled (à défaut, la règle WHATSAPP_DM_POLICY s'applique).",
  },
  WHATSAPP_CLOUD_PHONE_NUMBER_ID: {
    libelle: 'Identifiant du numéro WhatsApp Cloud',
    description: 'Identifiant du numéro, dans le tableau de bord Meta (WhatsApp → API Setup).',
  },
  WHATSAPP_CLOUD_VERIFY_TOKEN: {
    libelle: 'Jeton de vérification WhatsApp Cloud',
    description: 'Secret partagé pour la vérification du webhook (hub.verify_token).',
  },
  WHATSAPP_CLOUD_WABA_ID: {
    libelle: 'Identifiant du compte WhatsApp Business',
    description: 'Une fois renseigné, les webhooks reçus doivent correspondre à ce compte.',
  },
  WHATSAPP_CLOUD_WEBHOOK_HOST: { libelle: 'Hôte du webhook', description: "Adresse d'écoute du webhook (vide = toutes les interfaces)." },
  WHATSAPP_CLOUD_WEBHOOK_PATH: { libelle: 'Chemin du webhook', description: 'Chemin du webhook (par défaut : /whatsapp/webhook).' },
  WHATSAPP_CLOUD_WEBHOOK_PORT: { libelle: 'Port du webhook', description: "Port d'écoute du webhook (par défaut : 8090)." },
};

/** Description d'une messagerie : le texte français connu (en français), sinon celui du serveur. */
export function descriptionMessagerie(id: string, texteServeur: string): string {
  return (langueActuelle() === 'fr' ? DESCRIPTIONS_FR[id] : undefined) ?? texteServeur ?? '';
}

/** Libellé et description d'un champ : le texte français connu (en français), sinon ceux du serveur. */
export function texteChamp(c: Pick<ChampMessagerie, 'cle' | 'libelle' | 'description'>): { libelle: string; description: string } {
  const fr = langueActuelle() === 'fr' ? CHAMPS_FR[c.cle] : undefined;
  return { libelle: fr?.libelle ?? (c.libelle || c.cle), description: fr?.description ?? c.description };
}

// --- Formulaire de configuration -------------------------------------------------------------

const ID_TELEGRAM = /^\d+$/;
const JETON_TELEGRAM = /^\d+:[A-Za-z0-9_-]{30,}$/;
const MEMBRE_SLACK = /^[UW][A-Z0-9]{2,}$/;
const PREFIXES_SLACK: Record<string, string> = { SLACK_BOT_TOKEN: 'xoxb-', SLACK_APP_TOKEN: 'xapp-' };

export const estIdTelegram = (v: string) => ID_TELEGRAM.test(v);

/** Vérifie un champ comme le site (jeton Telegram, identifiants, préfixes Slack). */
export function verifierChamp(c: Pick<ChampMessagerie, 'cle' | 'libelle' | 'description'>, valeur: string): string | null {
  const v = valeur.trim();
  if (!v) return null;
  if (c.cle === 'TELEGRAM_BOT_TOKEN' && !JETON_TELEGRAM.test(v)) return t('configuration.messagerie.jetonTelegram');
  if (c.cle === 'TELEGRAM_ALLOWED_USERS') {
    const faux = v
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)
      .find((x) => !ID_TELEGRAM.test(x));
    if (faux) return t('configuration.messagerie.idTelegram').replace('{id}', faux);
  }
  const prefixe = PREFIXES_SLACK[c.cle];
  if (prefixe && !v.startsWith(prefixe)) {
    return t('configuration.messagerie.prefixe').replace('{champ}', texteChamp(c).libelle).replace('{prefixe}', prefixe);
  }
  if (c.cle === 'SLACK_ALLOWED_USERS') {
    const faux = v
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)
      .find((x) => x !== '*' && !MEMBRE_SLACK.test(x));
    if (faux) return t('configuration.messagerie.membreSlack').replace('{id}', faux);
  }
  return null;
}

/** Valeurs de départ : les listes d'autorisation sont pré-remplies, les secrets restent vides. */
export function brouillonInitial(m: Messagerie): Record<string, string> {
  const b: Record<string, string> = {};
  for (const c of m.champs) b[c.cle] = c.liste ? c.valeur : '';
  return b;
}

export type MiseAJour = { env: Record<string, string>; enabled: true; clear_env?: string[] };

/**
 * Corps de l'enregistrement (`PUT /api/messaging/platforms/{id}`), ou l'erreur à montrer :
 * seuls les champs remplis sont envoyés ; une liste vidée est effacée ; les champs requis non
 * définis doivent être remplis ; chaque champ est vérifié.
 */
export function construireMiseAJour(
  m: Messagerie,
  brouillon: Record<string, string>,
): { corps: MiseAJour } | { erreur: string; erreursChamps?: Record<string, string> } {
  const env: Record<string, string> = {};
  const effacer: string[] = [];
  for (const c of m.champs) {
    const v = (brouillon[c.cle] || '').trim();
    if (c.liste) {
      if (v === (c.valeur || '')) continue;
      if (v) env[c.cle] = v;
      else if (c.defini) effacer.push(c.cle);
    } else if (v) {
      env[c.cle] = v;
    }
  }
  if (Object.keys(env).length === 0 && effacer.length === 0) return { erreur: t('configuration.messagerie.rien') };
  const manquant = m.champs.find((c) => c.requis && !c.defini && !env[c.cle]);
  if (manquant) return { erreur: t('configuration.messagerie.requis').replace('{champ}', texteChamp(manquant).libelle) };
  const erreursChamps: Record<string, string> = {};
  for (const c of m.champs) {
    const e = verifierChamp(c, brouillon[c.cle] || '');
    if (e) erreursChamps[c.cle] = e;
  }
  if (Object.keys(erreursChamps).length) return { erreur: t('configuration.messagerie.corriger'), erreursChamps };
  return { corps: { env, enabled: true, ...(effacer.length ? { clear_env: effacer } : {}) } };
}

/** Une liste d'autorisation est rangée en une valeur séparée par des virgules. */
export function separerListe(brut: string | null | undefined): string[] {
  return (brut || '')
    .split(/[,\n]/)
    .map((x) => x.trim())
    .filter(Boolean);
}

export function joindreListe(valeurs: string[]): string {
  return [...new Set(valeurs.map((x) => x.trim()).filter(Boolean))].join(',');
}

/** « 4:32 » avant l'expiration, ou « expiré ». */
export function tempsRestant(expireLe: string, maintenantMs = Date.now()): string {
  const ms = Date.parse(expireLe) - maintenantMs;
  if (!Number.isFinite(ms) || ms <= 0) return t('configuration.messagerie.expire');
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const estExpire = (expireLe: string, maintenantMs = Date.now()) => {
  const ms = Date.parse(expireLe);
  return Number.isFinite(ms) && maintenantMs >= ms;
};

/** Erreur définitive de l'appairage (410 : expiré, déjà utilisé) : inutile de réessayer. */
export function appairageTermine(e: unknown, mots: RegExp = /\b(expired|claimed|gone)\b/i): boolean {
  if (e instanceof ErreurApi) return e.statut === 410 && mots.test(e.message);
  const message = e instanceof Error ? e.message : String(e);
  return /\b410\b/.test(message) && mots.test(message);
}

// --- Réseau : liste, interrupteur, test ------------------------------------------------------

export async function chargerMessageries(appel: AppelCellule): Promise<ListeMessageries> {
  return lireMessageries(await demander(appel, '/api/messaging/platforms'));
}

/** Enregistre ; `immediat` : la cellule a déjà reconnecté la messagerie (pas de redémarrage). */
export async function mettreAJourMessagerie(
  appel: AppelCellule,
  id: string,
  corps: MiseAJour | { enabled: boolean },
): Promise<{ immediat: boolean }> {
  const r = objet(await demander(appel, `/api/messaging/platforms/${seg(id)}`, corpsJson('PUT', corps)));
  return { immediat: r.hot_served === true };
}

export async function testerMessagerie(appel: AppelCellule, id: string): Promise<{ ok: boolean; message: string }> {
  const r = objet(await demander(appel, `/api/messaging/platforms/${seg(id)}/test`, corpsJson('POST')));
  return { ok: r.ok === true, message: texte(r.message) };
}

// --- Telegram : création du bot par QR code --------------------------------------------------

export type AppairageTelegram = { id: string; nomSuggere: string; lien: string; qr: string; expireLe: string };

export async function demarrerTelegram(appel: AppelCellule): Promise<AppairageTelegram> {
  const r = objet(await demander(appel, '/api/messaging/telegram/onboarding/start', corpsJson('POST', { bot_name: 'Mbiling' })));
  return {
    id: texte(r.pairing_id),
    nomSuggere: texte(r.suggested_username),
    lien: texte(r.deep_link),
    qr: texte(r.qr_payload),
    expireLe: texte(r.expires_at),
  };
}

export async function etatTelegram(
  appel: AppelCellule,
  id: string,
): Promise<{ pret: false } | { pret: true; bot: string; proprietaire: string | null }> {
  const r = objet(await demander(appel, `/api/messaging/telegram/onboarding/${seg(id)}`));
  if (texte(r.status) !== 'ready') return { pret: false };
  const proprietaire = texte(r.owner_user_id);
  return { pret: true, bot: texte(r.bot_username), proprietaire: ID_TELEGRAM.test(proprietaire) ? proprietaire : null };
}

export type ResultatApplication = { redemarrageLance: boolean | undefined; redemarrageRequis: boolean; erreurRedemarrage: string };

function lireApplication(corps: unknown): ResultatApplication {
  const r = objet(corps);
  return {
    redemarrageLance: typeof r.restart_started === 'boolean' ? r.restart_started : undefined,
    redemarrageRequis: r.needs_restart === true,
    erreurRedemarrage: texte(r.restart_error),
  };
}

export async function appliquerTelegram(appel: AppelCellule, id: string, autorises: string[]): Promise<ResultatApplication> {
  return lireApplication(
    await demander(appel, `/api/messaging/telegram/onboarding/${seg(id)}/apply`, corpsJson('POST', { allowed_user_ids: autorises })),
  );
}

export async function annulerTelegram(appel: AppelCellule, id: string): Promise<void> {
  await demander(appel, `/api/messaging/telegram/onboarding/${seg(id)}`, corpsJson('DELETE'));
}

/** Ajoute un identifiant Telegram à la liste (numérique, sans doublon). */
export function ajouterIdTelegram(ids: string[], saisie: string): { ids: string[] } | { erreur: string } {
  const v = saisie.trim();
  if (!ID_TELEGRAM.test(v)) return { erreur: t('configuration.telegram.idNumerique') };
  return { ids: ids.includes(v) ? ids : [...ids, v] };
}

// --- WhatsApp : appairage par QR code --------------------------------------------------------

export type ModeWhatsApp = 'bot' | 'self-chat';

export type AppairageWhatsApp = {
  id: string;
  statut: string;
  qr: string;
  expireLe: string;
  mode: ModeWhatsApp;
  compteId: string;
  compteNom: string;
  compteTelephone: string;
  erreur: string;
};

export const modeWhatsApp = (m: unknown): ModeWhatsApp | null => (m === 'bot' || m === 'self-chat' ? m : null);

function lireWhatsApp(corps: unknown): AppairageWhatsApp {
  const r = objet(corps);
  return {
    id: texte(r.pairing_id),
    statut: texte(r.status),
    qr: texte(r.qr_payload),
    expireLe: texte(r.expires_at),
    mode: modeWhatsApp(r.mode) ?? 'bot',
    compteId: texte(r.account_id),
    compteNom: texte(r.account_name),
    compteTelephone: texte(r.account_phone),
    erreur: texte(r.error),
  };
}

export async function demarrerWhatsApp(
  appel: AppelCellule,
  o: { mode: ModeWhatsApp; autorises: string; reinitialiser: boolean },
): Promise<AppairageWhatsApp> {
  return lireWhatsApp(
    await demander(
      appel,
      '/api/messaging/whatsapp/onboarding/start',
      corpsJson('POST', { mode: o.mode, allowed_users: o.autorises, reset_session: o.reinitialiser }),
    ),
  );
}

export async function etatWhatsApp(appel: AppelCellule, id: string): Promise<AppairageWhatsApp> {
  return lireWhatsApp(await demander(appel, `/api/messaging/whatsapp/onboarding/${seg(id)}`));
}

export async function appliquerWhatsApp(
  appel: AppelCellule,
  id: string,
  o: { mode: ModeWhatsApp; autorises: string },
): Promise<ResultatApplication> {
  return lireApplication(
    await demander(appel, `/api/messaging/whatsapp/onboarding/${seg(id)}/apply`, corpsJson('POST', { mode: o.mode, allowed_users: o.autorises })),
  );
}

export async function annulerWhatsApp(appel: AppelCellule, id: string): Promise<void> {
  await demander(appel, `/api/messaging/whatsapp/onboarding/${seg(id)}`, corpsJson('DELETE'));
}

/** Le compte associé : « +33612… », ou son nom, ou son identifiant. */
export function compteWhatsApp(a: AppairageWhatsApp | null): string {
  if (!a) return '';
  return a.compteTelephone ? `+${a.compteTelephone}` : a.compteNom || a.compteId || '';
}

/**
 * Après « Enregistrer et redémarrer » : la cellule a lancé le redémarrage ; on suit l'action
 * `gateway-restart` quelques secondes et on renvoie son code d'échec s'il y en a un.
 */
export async function suivreRedemarrage(
  appel: AppelCellule,
  attendre: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<number | null> {
  for (let i = 0; i < 20; i++) {
    await attendre(1500);
    try {
      const e = await etatAction(appel, 'gateway-restart', 5);
      if (e.enCours) continue;
      return e.codeSortie !== 0 && e.codeSortie !== null ? e.codeSortie : null;
    } catch {
      // erreur passagère : on réessaie
    }
  }
  return null;
}
