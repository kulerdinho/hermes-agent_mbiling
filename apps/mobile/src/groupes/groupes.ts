/**
 * Groupes : des salons où plusieurs agents discutent ensemble d'un sujet (comme la page
 * « Groupes » de Mbiling Web). La cellule parle le JSON-RPC des salons hébergés sur `/api/ws` :
 * groups.list / create / context / log / send / state / rename / archive / disband / stop et
 * groups.attachment.upload / download. Le fil est relu en interrogeant le journal du salon à
 * partir du dernier numéro vu.
 *
 * Ce fichier ne contient que des fonctions pures et des appels réseau injectés (`requete`) :
 * mêmes étapes, mêmes champs et mêmes corps de requête que Mbiling Web.
 */
import { t } from '@/i18n';

export type Membre = {
  member_id?: string | null;
  profile?: string | null;
  handle?: string | null;
  display_name?: string | null;
};

export type Salon = {
  room_id: string;
  name: string;
  members: Membre[];
  updated_at: number;
  archived_at?: number | null;
};

export type Acteur = { kind: string; id: string; profile?: string | null; display_name?: string | null };

export type EvenementGroupe = {
  seq: number;
  event_id: string;
  kind: string;
  actor: Acteur;
  payload: Record<string, unknown>;
  created_at: number;
};

/** Comment la cellule transporte un fichier : une image que l'agent voit, un PDF, ou un autre fichier. */
export type NaturePieceGroupe = 'image' | 'pdf' | 'file';

/** Un fichier d'un message du salon, tel que le salon l'enregistre. */
export type Joint = { attachment_id: string; kind: NaturePieceGroupe; name: string; mime: string; size: number };

/** Activité en direct d'un membre (le pilote du salon). */
export type Activite = { member_id: string; status: string; thread_id?: string | null };

/** Ce que les écrans savent d'un agent (un profil de la cellule). */
export type AgentConnu = { nom: string; nomAffiche: string };

/** Appel JSON-RPC à la cellule (le canal en direct, ou un faux dans les tests). */
export type Requete = (methode: string, params: Record<string, unknown>) => Promise<unknown>;

/** Le profil dont la voix de l'utilisateur est réglée (reconnaissance vocale) : l'agent principal. */
export const PROFIL_VOIX = 'default';

/** Couleurs des membres, dans l'ordre du salon (comme Mbiling Web). */
export const COULEURS = ['#e3ad6a', '#60a5fa', '#34d399', '#c084fc', '#f472b6', '#2dd4bf', '#fb923c'];

/** Le fil du salon est relu toutes les 1,5 s. */
export const INTERVALLE_MS = 1500;

// --- Noms ------------------------------------------------------------------------------------

export function nomAgentGroupe(profil: string | null | undefined, agents: AgentConnu[]): string {
  if (!profil) return t('groupes.agent');
  if (profil === 'default') return t('groupes.agentPrincipal');
  return agents.find((a) => a.nom === profil)?.nomAffiche || profil;
}

export function nomMembre(m: Membre, agents: AgentConnu[]): string {
  return m.display_name || nomAgentGroupe(m.profile, agents);
}

/** Le « @nom » qui vise un membre. */
export const tagMembre = (m: Membre): string => `@${m.handle || m.member_id}`;

/** Initiale d'un nom, pour la pastille du membre. */
export const initiale = (nom: string): string => nom.slice(0, 1).toUpperCase();

/** La couleur de chaque membre (par profil), selon son rang dans le salon. */
export function couleursMembres(salon: Salon | undefined): Map<string, string> {
  const m = new Map<string, string>();
  (salon?.members ?? []).forEach((mb, i) => m.set(mb.profile || mb.member_id || String(i), COULEURS[i % COULEURS.length]));
  return m;
}

// --- Lecture des réponses de la cellule -------------------------------------------------------

const texte = (v: unknown): string => (typeof v === 'string' ? v : '');

function lireMembre(brut: unknown): Membre {
  const m = (brut ?? {}) as Record<string, unknown>;
  const champ = (v: unknown) => (typeof v === 'string' ? v : null);
  return { member_id: champ(m.member_id), profile: champ(m.profile), handle: champ(m.handle), display_name: champ(m.display_name) };
}

export function lireSalon(brut: unknown): Salon | null {
  const s = (brut ?? {}) as Record<string, unknown>;
  if (typeof s.room_id !== 'string' || !s.room_id) return null;
  return {
    room_id: s.room_id,
    name: texte(s.name),
    members: Array.isArray(s.members) ? s.members.map(lireMembre) : [],
    updated_at: typeof s.updated_at === 'number' ? s.updated_at : 0,
    archived_at: typeof s.archived_at === 'number' ? s.archived_at : null,
  };
}

export function lireSalons(reponse: unknown): Salon[] {
  const rooms = ((reponse ?? {}) as { rooms?: unknown }).rooms;
  return Array.isArray(rooms) ? rooms.map(lireSalon).filter((s): s is Salon => s !== null) : [];
}

/** L'état d'un salon : son sujet et qui y travaille en ce moment. */
export function lireEtat(reponse: unknown): { sujet: string; activite: Activite[] } {
  const r = (reponse ?? {}) as { context?: { purpose?: unknown } | null; driver_status?: { member_activity?: unknown } | null };
  const activite = r.driver_status?.member_activity;
  return {
    sujet: texte(r.context?.purpose),
    activite: Array.isArray(activite) ? (activite as Activite[]).filter((a) => a && typeof a.member_id === 'string') : [],
  };
}

// --- Événements du salon ----------------------------------------------------------------------

/** Le texte porté par un événement, quel qu'il soit (message de l'utilisateur, réponse d'un agent…). */
export function texteEvenement(e: EvenementGroupe): string {
  const p = e.payload ?? {};
  for (const cle of ['text', 'content', 'message', 'body']) {
    const v = p[cle];
    if (typeof v === 'string' && v.trim()) return v;
  }
  return '';
}

export function jointsDe(e: EvenementGroupe): Joint[] {
  const a = e.payload?.attachments;
  return Array.isArray(a) ? (a as Joint[]).filter((x) => x && typeof x.attachment_id === 'string') : [];
}

/** Même message (un écho local et son événement du salon) : même texte et mêmes fichiers. */
export const signature = (e: EvenementGroupe): string =>
  `${texteEvenement(e)}\u0000${jointsDe(e)
    .map((j) => j.attachment_id)
    .join(',')}`;

export const estHumain = (e: EvenementGroupe): boolean => ['user', 'human', 'viewer', 'owner'].includes(e.actor?.kind);

/** Les événements qui s'affichent : ceux qui ont un texte ou des fichiers. */
export const messagesAffiches = (evenements: EvenementGroupe[]): EvenementGroupe[] =>
  evenements.filter((e) => texteEvenement(e) || jointsDe(e).length > 0);

/**
 * Ajoute les événements reçus du journal : sans doublon, et un vrai événement remplace son écho
 * local (même texte, envoyé d'ici).
 */
export function fusionnerEvenements(anciens: EvenementGroupe[], recus: EvenementGroupe[]): EvenementGroupe[] {
  const nouveaux = recus.filter((e) => !anciens.some((a) => a.seq === e.seq));
  const restants = anciens.filter((a) => a.seq > 0 || !nouveaux.some((n) => estHumain(n) && signature(n) === signature(a)));
  return [...restants, ...nouveaux];
}

/**
 * Les membres qui ont pris en compte un message de l'utilisateur (le « 👀 ») : tout événement du
 * salon qui s'y rattache (réponse, tour terminé, passage silencieux), plus l'activité en direct du
 * pilote sur son fil.
 */
export function vusPar(message: EvenementGroupe, evenements: EvenementGroupe[], activite: Activite[]): string[] {
  const ids = new Set<string>();
  for (const e of evenements) {
    const p = e.payload ?? {};
    if (p.discussion_event_id === message.event_id && typeof p.member_id === 'string') ids.add(p.member_id);
  }
  const fil = message.payload?.thread_id;
  for (const a of activite) if (fil && a.thread_id === fil) ids.add(a.member_id);
  return [...ids];
}

/** Les membres en train d'écrire. */
export const membresEnCours = (activite: Activite[]): string[] => activite.filter((a) => a.status === 'running').map((a) => a.member_id);

/**
 * Les agents travaillent sur le dernier message de l'utilisateur tant que le salon ne l'a pas
 * marqué réglé ou borné (room.activity), ou qu'un arrêt n'a pas été demandé après lui ; un message
 * en cours d'envoi compte.
 */
export function discussionEnCours(evenements: EvenementGroupe[]): boolean {
  if (evenements.some((e) => e.seq < 0)) return true;
  const derniere = [...evenements].reverse().find((e) => e.kind === 'message.user');
  if (!derniere) return false;
  return !evenements.some(
    (e) =>
      (e.kind === 'room.activity' && e.payload?.discussion_event_id === derniere.event_id) ||
      (e.kind === 'room.stop_requested' && e.seq > derniere.seq),
  );
}

// --- Texte et citations -----------------------------------------------------------------------

/** Texte brut (marques Markdown retirées). */
export function textePlat(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_`#>~]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim();
}

/** Première ligne non vide, raccourcie : la citation d'une réponse. */
export const citationDe = (texteMessage: string): string => {
  const l =
    textePlat(texteMessage)
      .split('\n')
      .map((x) => x.trim())
      .find(Boolean) ?? '';
  return l.length > 140 ? `${l.slice(0, 140)}…` : l;
};

/** Le message d'agent auquel répond un message de l'utilisateur : même fil, écrit avant par l'agent visé en « @ ». */
export function citationReponse(
  e: EvenementGroupe,
  evenements: EvenementGroupe[],
  salon: Salon | undefined,
  agents: AgentConnu[],
): { nom: string; citation: string } | null {
  const m = /^@([\w.-]+)/.exec(texteEvenement(e));
  const fil = e.payload?.thread_id;
  if (!m || !fil || !salon) return null;
  const membre = salon.members.find((x) => (x.handle || x.member_id) === m[1]);
  if (!membre) return null;
  const avant = evenements.filter(
    (x) =>
      !estHumain(x) &&
      x.payload?.thread_id === fil &&
      x.actor.id === membre.member_id &&
      (e.seq < 0 || x.seq < e.seq) &&
      texteEvenement(x),
  );
  const cible = avant[avant.length - 1];
  return cible ? { nom: nomMembre(membre, agents), citation: citationDe(texteEvenement(cible)) } : null;
}

/** Découpe un texte pour faire ressortir les « @nom ». */
export function decouperMentions(texteMessage: string): { mention: boolean; texte: string }[] {
  const morceaux: { mention: boolean; texte: string }[] = [];
  const motif = /(^|\s)(@[\w.-]+)/g;
  let curseur = 0;
  let m: RegExpExecArray | null;
  while ((m = motif.exec(texteMessage))) {
    const debut = m.index + m[1].length;
    if (debut > curseur) morceaux.push({ mention: false, texte: texteMessage.slice(curseur, debut) });
    morceaux.push({ mention: true, texte: m[2] });
    curseur = debut + m[2].length;
  }
  if (curseur < texteMessage.length) morceaux.push({ mention: false, texte: texteMessage.slice(curseur) });
  return morceaux;
}

// --- Mentions « @ » ---------------------------------------------------------------------------

/** « @… » en cours de frappe à la fin de la saisie : ce qui est tapé après « @ », sinon null. */
export function debutMention(saisie: string): string | null {
  const m = /(^|\s)@([\w.-]*)$/.exec(saisie);
  return m ? m[2] : null;
}

/** Les membres du salon qui correspondent au « @… » en cours. */
export function suggestionsMention(saisie: string, membres: Membre[], agents: AgentConnu[]): Membre[] {
  const debut = debutMention(saisie);
  if (debut === null) return [];
  const q = debut.toLowerCase();
  return membres.filter((m) => `${m.handle ?? ''} ${m.display_name ?? ''} ${nomAgentGroupe(m.profile, agents)}`.toLowerCase().includes(q));
}

/** Remplace le « @… » en cours par le « @nom » du membre choisi. */
export const insererMention = (saisie: string, m: Membre): string => saisie.replace(/@([\w.-]*)$/, `${tagMembre(m)} `);

/** Le bouton « @ » : ouvre une mention à la fin de la saisie, ou retire celle qui est ouverte. */
export function basculerMention(saisie: string): string {
  if (debutMention(saisie) !== null) return saisie.replace(/@([\w.-]*)$/, '').trimEnd();
  if (!saisie) return '@';
  return /\s$/.test(saisie) ? `${saisie}@` : `${saisie} @`;
}

/** Répondre à un agent : son « @nom » en tête de la saisie (une seule fois). */
export function prefixerReponse(saisie: string, m: Membre): string {
  const tag = tagMembre(m);
  return saisie.trimStart().startsWith(tag) ? saisie : `${tag} ${saisie.trimStart()}`;
}

/** Annuler la réponse : retire le « @nom » ajouté en tête. */
export function retirerReponse(saisie: string, m: Membre): string {
  const tag = `${tagMembre(m)} `;
  return saisie.startsWith(tag) ? saisie.slice(tag.length) : saisie;
}

/** Le membre auteur d'un message d'agent, et le fil à poursuivre pour lui répondre. */
export function cibleReponse(e: EvenementGroupe, salon: Salon | undefined): { membre: Membre; fil?: string } | null {
  const membre = salon?.members.find((m) => m.member_id === (e.actor.id || e.actor.profile));
  if (!membre) return null;
  return { membre, fil: typeof e.payload?.thread_id === 'string' ? e.payload.thread_id : undefined };
}

// --- Création ---------------------------------------------------------------------------------

/** Le groupe peut être créé : un nom et au moins deux agents. */
export const creationValide = (nom: string, choisis: string[]): boolean => !!nom.trim() && choisis.length >= 2;

export const basculerChoix = (choisis: string[], profil: string): string[] =>
  choisis.includes(profil) ? choisis.filter((x) => x !== profil) : [...choisis, profil];

/** Les membres d'un nouveau groupe : un agent local par profil choisi. */
export const membresCreation = (profils: string[]) =>
  profils.map((p) => ({ member_id: p, profile: p, handle: p, target: { kind: 'local', profile: p } }));

/** Crée le groupe, puis lui donne son sujet s'il y en a un. Rend l'identifiant du salon. */
export async function creerGroupe(requete: Requete, uuid: () => string, nom: string, sujet: string, profils: string[]): Promise<string> {
  const r = (await requete('groups.create', { room_id: uuid(), name: nom.trim(), members: membresCreation(profils) })) as {
    room?: { room_id?: unknown };
  };
  const roomId = r?.room?.room_id;
  if (typeof roomId !== 'string' || !roomId) throw new Error(t('groupes.reponseIllisible'));
  const propre = sujet.trim();
  if (propre) {
    await requete('groups.context', { room_id: roomId, event_id: uuid(), purpose: propre, notes: '', routing: 'everyone' });
  }
  return roomId;
}

// --- Liste, actions sur un groupe -------------------------------------------------------------

export async function chargerSalons(requete: Requete, archives: boolean): Promise<Salon[]> {
  return lireSalons(await requete('groups.list', { limit: 100, archived: archives ? 'only' : 'exclude' }));
}

export const renommerGroupe = (requete: Requete, uuid: () => string, roomId: string, nom: string) =>
  requete('groups.rename', { room_id: roomId, event_id: uuid(), name: nom });

export const archiverGroupe = (requete: Requete, roomId: string, archive: boolean) => requete('groups.archive', { room_id: roomId, archived: archive });

export const supprimerGroupe = (requete: Requete, roomId: string) => requete('groups.disband', { room_id: roomId });

export const arreterGroupe = (requete: Requete, roomId: string) => requete('groups.stop', { room_id: roomId });

/** Minuscules sans accents : « reunion » trouve « Réunion ». */
export const sansAccents = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Vrai quand `texteCible` contient chaque mot de la recherche (accents et casse ignorés). */
export function correspond(texteCible: string, recherche: string): boolean {
  const cible = sansAccents(texteCible);
  return sansAccents(recherche)
    .split(/\s+/)
    .filter(Boolean)
    .every((mot) => cible.includes(mot));
}

/** Ce que la recherche de la liste examine : le nom du groupe et ceux de ses membres. */
export const texteRecherche = (s: Salon, agents: AgentConnu[]): string => `${s.name} ${s.members.map((m) => nomMembre(m, agents)).join(' ')}`;

export const filtrerSalons = (salons: Salon[], filtre: string, agents: AgentConnu[]): Salon[] =>
  salons.filter((s) => correspond(texteRecherche(s, agents), filtre));

// --- Fil du salon -----------------------------------------------------------------------------

/** Lit le journal depuis le dernier numéro vu, lot après lot. */
export async function lireJournal(
  requete: Requete,
  roomId: string,
  depuis: number,
  vivant: () => boolean = () => true,
): Promise<{ evenements: EvenementGroupe[]; curseur: number }> {
  let curseur = depuis;
  const evenements: EvenementGroupe[] = [];
  let encore = true;
  while (encore && vivant()) {
    const r = ((await requete('groups.log', { room_id: roomId, since_seq: curseur, limit: 100 })) ?? {}) as {
      events?: EvenementGroupe[];
      has_more?: boolean;
    };
    const lot = Array.isArray(r.events) ? r.events : [];
    if (lot.length) {
      curseur = Math.max(curseur, ...lot.map((e) => e.seq));
      evenements.push(...lot);
    }
    encore = Boolean(r.has_more);
  }
  return { evenements, curseur };
}

export async function lireEtatSalon(requete: Requete, roomId: string) {
  return lireEtat(await requete('groups.state', { room_id: roomId }));
}

/** Le contenu d'un message de l'utilisateur : texte, fil, et fichiers s'il y en a. */
export function payloadMessage(texteMessage: string, fil: string, joints: Joint[]): Record<string, unknown> {
  return { text: texteMessage, thread_id: fil, ...(joints.length ? { attachments: joints } : {}) };
}

export const corpsEnvoi = (roomId: string, id: string, texteMessage: string, fil: string, joints: Joint[]) => ({
  room_id: roomId,
  event_id: id,
  payload: payloadMessage(texteMessage, fil, joints),
});

/** L'écho local : le message s'affiche aussitôt, le journal du salon le remplace à son retour. */
export const echoLocal = (id: string, texteMessage: string, fil: string, joints: Joint[], maintenantMs: number): EvenementGroupe => ({
  seq: -maintenantMs,
  event_id: `local:${id}`,
  kind: 'message.user',
  actor: { kind: 'user', id: 'local' },
  payload: payloadMessage(texteMessage, fil, joints),
  created_at: maintenantMs / 1000,
});

// --- Fichiers joints --------------------------------------------------------------------------

/** Types d'image que les modèles lisent directement ; les autres images voyagent comme fichiers. */
const IMAGES_VUES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

export function natureGroupe(mime: string, nom: string): NaturePieceGroupe {
  const type = (mime || '').toLowerCase();
  if (IMAGES_VUES.has(type)) return 'image';
  if (type === 'application/pdf' || nom.toLowerCase().endsWith('.pdf')) return 'pdf';
  return 'file';
}

export const corpsTeleversement = (roomId: string, uploadId: string, piece: { nom: string; mime: string; base64: string }) => ({
  room_id: roomId,
  upload_id: uploadId,
  kind: natureGroupe(piece.mime, piece.nom),
  name: piece.nom,
  mime: piece.mime || 'application/octet-stream',
  data_base64: piece.base64,
});

/** Le reçu contient des détails de stockage ; le message n'emporte que la fiche du fichier. */
export function jointDepuisRecu(r: unknown): Joint {
  const x = (r ?? {}) as Record<string, unknown>;
  if (typeof x.attachment_id !== 'string') throw new Error(t('groupes.reponseIllisible'));
  return {
    attachment_id: x.attachment_id,
    kind: x.kind as NaturePieceGroupe,
    name: texte(x.name),
    mime: texte(x.mime),
    size: typeof x.size === 'number' ? x.size : 0,
  };
}

export async function televerserPiece(
  requete: Requete,
  roomId: string,
  uploadId: string,
  piece: { nom: string; mime: string; base64: string },
): Promise<Joint> {
  return jointDepuisRecu(await requete('groups.attachment.upload', corpsTeleversement(roomId, uploadId, piece)));
}

/** Relit un fichier d'un message du salon. */
export async function telechargerJoint(
  requete: Requete,
  roomId: string,
  eventId: string,
  j: Joint,
): Promise<{ base64: string; nom: string; mime: string }> {
  const r = ((await requete('groups.attachment.download', { room_id: roomId, event_id: eventId, attachment_id: j.attachment_id })) ?? {}) as {
    data_base64?: unknown;
    name?: unknown;
    mime?: unknown;
  };
  if (typeof r.data_base64 !== 'string') throw new Error(t('groupes.reponseIllisible'));
  return { base64: r.data_base64, nom: texte(r.name) || j.name, mime: texte(r.mime) || j.mime };
}

// --- Dates ------------------------------------------------------------------------------------

/** « il y a 5 min », « dans 2 h » (secondes ou millisecondes, comme Mbiling Web). */
export function ilYa(quand: number | string | null | undefined, maintenantMs: number = Date.now()): string {
  if (quand == null || quand === '') return '';
  const ms = typeof quand === 'number' ? (quand < 1e12 ? quand * 1000 : quand) : Date.parse(quand);
  if (!Number.isFinite(ms)) return '';
  const s = Math.round((maintenantMs - ms) / 1000);
  const a = Math.abs(s);
  const duree =
    a < 60
      ? t('groupes.duree.secondes')
      : a < 3600
        ? t('groupes.duree.minutes').replace('{n}', String(Math.round(a / 60)))
        : a < 86400
          ? t('groupes.duree.heures').replace('{n}', String(Math.round(a / 3600)))
          : t('groupes.duree.jours').replace('{n}', String(Math.round(a / 86400)));
  return (s < 0 ? t('groupes.dans') : t('groupes.ilYa')).replace('{duree}', duree);
}

/** Message d'une erreur, quelle qu'elle soit. */
export const messageErreur = (e: unknown): string => (e instanceof Error ? e.message : String(e));
