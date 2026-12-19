/**
 * French copy for the messaging platforms. The server sends each platform's description and
 * each configuration field's prompt/description in English (they live in the platform
 * plugins); the Messageries page shows these instead when we have them, and the server's
 * text otherwise. Keyed by platform id and by environment-variable name.
 */

export const DESCRIPTIONS_MESSAGERIES: Record<string, string> = {
  telegram: "Utilisez Mbiling depuis Telegram : messages privés, groupes et sujets.",
  discord: "Connectez Mbiling à Discord : messages privés, salons et fils.",
  slack: "Utilisez Mbiling depuis Slack (Socket Mode). Ajoutez les identifiants des membres autorisés pour que le bot leur réponde.",
  mattermost: "Connectez Mbiling aux canaux et messages privés Mattermost.",
  matrix: "Utilisez Mbiling dans les salons et messages privés Matrix.",
  whatsapp: "Utilisez Mbiling sur WhatsApp grâce au pont intégré, appairé par QR code.",
  signal: "Connectez Mbiling à Signal via un pont REST signal-cli.",
  bluebubbles: "Utilisez Mbiling sur iMessage via un serveur BlueBubbles.",
  email: "Écrivez à Mbiling depuis une boîte e-mail (IMAP/SMTP).",
  sms: "Envoyez et recevez des SMS via Twilio.",
  dingtalk: "Connectez Mbiling aux groupes DingTalk (钉钉).",
  feishu: "Utilisez Mbiling dans Feishu / Lark.",
  google_chat: "Connectez Mbiling à Google Chat via Cloud Pub/Sub.",
  wecom: "Bot de groupe WeCom en envoi seul, par webhook.",
  wecom_callback: "Intégration WeCom dans les deux sens, par application de rappel.",
  weixin: "Connectez un compte WeChat personnel via l'API iLink Bot de Tencent.",
  qqbot: "Connectez Mbiling à un bot QQ de la QQ Open Platform.",
  yuanbao: "Connectez Mbiling à Tencent Yuanbao.",
  api_server: "Exposez Mbiling comme une API HTTP compatible OpenAI, pour des outils comme Open WebUI.",
  webhook: "Recevez des événements de GitHub, GitLab et d'autres sources de webhooks.",
  a2a: "Aucun paquet supplémentaire nécessaire.",
  buzz: "Nécessite l'outil en ligne de commande buzz (https://github.com/block/buzz), dans le PATH ou dans BUZZ_CLI_PATH.",
  photon: "Utilisez Mbiling sur iMessage via la plateforme gérée Spectrum de Photon.",
  irc: "Relayez les messages entre un canal IRC (ou des messages privés) et Mbiling.",
  line: "Utilisez Mbiling depuis LINE via le webhook de la LINE Messaging API.",
  msgraph_webhook: "Recevez les notifications de Microsoft Graph (réunions Teams, Outlook…).",
  teams: "Connectez Mbiling aux discussions Microsoft Teams via le Bot Framework.",
  ntfy: "Discutez avec Mbiling via des sujets ntfy (ntfy.sh ou auto-hébergé).",
  raft: "Rejoignez un espace Raft en tant qu'agent externe.",
  relay: "Adaptateur générique, relayé par le connecteur Relais de Mbiling.",
  simplex: "Discutez avec Mbiling sur SimpleX Chat via un service simplex-chat local.",
  whatsapp_cloud: "Utilisez Mbiling via l'API WhatsApp Cloud hébergée par Meta (sans pont local).",
};

interface TexteChamp {
  prompt: string;
  description?: string;
}

export const CHAMPS_MESSAGERIES: Record<string, TexteChamp> = {
  TELEGRAM_BOT_TOKEN: {
    prompt: "Jeton du bot Telegram",
    description: "Jeton complet du bot créé avec @BotFather (identifiant numérique, deux-points, puis le secret).",
  },
  TELEGRAM_ALLOWED_USERS: {
    prompt: "Identifiants Telegram autorisés (séparés par des virgules)",
    description: "Facultatif : identifiants numériques autorisés d'emblée. Laissez vide pour approuver les nouveaux utilisateurs par appairage en message privé.",
  },
  TELEGRAM_WEBHOOK_SECRET: {
    prompt: "Secret du webhook",
    description: "Jeton secret envoyé par Telegram avec chaque mise à jour (obligatoire avec TELEGRAM_WEBHOOK_URL).",
  },
  DISCORD_BOT_TOKEN: { prompt: "Jeton du bot Discord", description: "Jeton du bot, depuis le Developer Portal de Discord." },
  DISCORD_ALLOWED_USERS: {
    prompt: "Identifiants Discord autorisés (séparés par des virgules)",
    description: "Identifiants des utilisateurs Discord autorisés à utiliser le bot.",
  },
  SLACK_BOT_TOKEN: {
    prompt: "Jeton du bot Slack (xoxb-…)",
    description: "Jeton du bot (xoxb-), dans « OAuth & Permissions » après l'installation de votre application.",
  },
  SLACK_APP_TOKEN: {
    prompt: "Jeton d'application Slack (xapp-…)",
    description: "Jeton d'application (xapp-) pour le Socket Mode, dans « Basic Information → App-Level Tokens ».",
  },
  SLACK_ALLOWED_USERS: {
    prompt: "Identifiants des membres Slack autorisés",
    description: "Identifiants séparés par des virgules (ex. U01ABC2DEF3). Sans eux, Slack peut se connecter mais refuser les messages.",
  },
  WHATSAPP_ENABLED: { prompt: "Activer WhatsApp ? (true/false)", description: "Active la messagerie WhatsApp (le pont Node.js doit tourner)." },
  WHATSAPP_MODE: { prompt: "Mode WhatsApp", description: "Mode du pont WhatsApp." },
  WHATSAPP_DM_POLICY: { prompt: "Règle des messages privés WhatsApp", description: "Comment les messages privés WhatsApp sont autorisés." },
  WHATSAPP_ALLOWED_USERS: {
    prompt: "Utilisateurs autorisés (séparés par des virgules)",
    description: "Identifiants WhatsApp autorisés à parler au bot.",
  },
  WHATSAPP_CLOUD_ACCESS_TOKEN: { prompt: "Jeton d'accès WhatsApp Cloud", description: "Jeton d'accès permanent d'un utilisateur système." },
  WHATSAPP_CLOUD_ALLOWED_USERS: {
    prompt: "Numéros autorisés (séparés par des virgules)",
    description: "Numéros WhatsApp autorisés à parler au bot.",
  },
  WHATSAPP_CLOUD_API_VERSION: { prompt: "Version de l'API Graph", description: "Version de l'API Graph (par défaut : v20.0)." },
  WHATSAPP_CLOUD_APP_ID: { prompt: "Identifiant de l'application WhatsApp Cloud", description: "Identifiant de l'application Meta (facultatif)." },
  WHATSAPP_CLOUD_APP_SECRET: {
    prompt: "Secret de l'application WhatsApp Cloud",
    description: "Clé HMAC qui vérifie la signature des webhooks (X-Hub-Signature-256).",
  },
  WHATSAPP_CLOUD_DM_POLICY: {
    prompt: "Règle des messages privés",
    description: "open, allowlist ou disabled (à défaut, la règle WHATSAPP_DM_POLICY s'applique).",
  },
  WHATSAPP_CLOUD_PHONE_NUMBER_ID: {
    prompt: "Identifiant du numéro WhatsApp Cloud",
    description: "Identifiant du numéro, dans le tableau de bord Meta (WhatsApp → API Setup).",
  },
  WHATSAPP_CLOUD_VERIFY_TOKEN: {
    prompt: "Jeton de vérification WhatsApp Cloud",
    description: "Secret partagé pour la vérification du webhook (hub.verify_token).",
  },
  WHATSAPP_CLOUD_WABA_ID: {
    prompt: "Identifiant du compte WhatsApp Business",
    description: "Une fois renseigné, les webhooks reçus doivent correspondre à ce compte.",
  },
  WHATSAPP_CLOUD_WEBHOOK_HOST: { prompt: "Hôte du webhook", description: "Adresse d'écoute du webhook (vide = toutes les interfaces)." },
  WHATSAPP_CLOUD_WEBHOOK_PATH: { prompt: "Chemin du webhook", description: "Chemin du webhook (par défaut : /whatsapp/webhook)." },
  WHATSAPP_CLOUD_WEBHOOK_PORT: { prompt: "Port du webhook", description: "Port d'écoute du webhook (par défaut : 8090)." },
};

/** French description of a platform, or the server's text. */
export function descriptionMessagerie(id: string, texteServeur: string | null | undefined): string {
  return DESCRIPTIONS_MESSAGERIES[id] ?? texteServeur ?? "";
}

/** French prompt/description of a configuration field, or the server's text. */
export function texteChamp(cle: string, prompt: string | null | undefined, description: string | null | undefined): TexteChamp {
  const fr = CHAMPS_MESSAGERIES[cle];
  return { prompt: fr?.prompt ?? prompt ?? cle, description: fr?.description ?? description ?? undefined };
}
