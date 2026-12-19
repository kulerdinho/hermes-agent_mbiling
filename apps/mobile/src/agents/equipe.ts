/**
 * Équipe d'agents, comme Mbiling Web (pages Agents et page d'un agent) : organigramme
 * (`GET /api/equipe`), nouvel agent (`POST /api/equipe/agents`), fiche (`/api/profiles/<agent>/fiche`),
 * rattachement, photo, fichiers de l'agent, routines, cerveau, compétences.
 * Voir `web/src/lib/equipe.ts`, `web/src/lib/accueil.ts` et `mbiling_cli/web_routers/equipe.py`.
 * Fonctions pures, réseau injecté : testées sans téléphone.
 */
import type { CleTexte } from '@/i18n/fr';
import type { AppelCellule } from '@/voix/voix';

// --- Types ----------------------------------------------------------------------------------------

export type Membre = {
  agent: string;
  nom: string;
  role: string;
  /** null : rend compte à l'utilisateur (« Vous »). */
  responsable: string | null;
  photo: boolean;
};

export type Equipe = {
  principal: string;
  agents: Membre[];
  proposes: { nom: string; role: string }[];
};

/** Un profil de la cellule (`GET /api/profiles`) : ce qui sert à l'organigramme et au cerveau. */
export type Profil = {
  nom: string;
  nomAffiche: string;
  description: string;
  modele: string;
  fournisseur: string;
  parDefaut: boolean;
  photo: boolean;
};

export type Fiche = { agent: string; nom: string; role: string; instructions: string; photo: boolean };

export type CleFichier =
  | 'identite'
  | 'ame'
  | 'regles'
  | 'outils'
  | 'utilisateur'
  | 'memoire'
  | 'routine'
  | 'demarrage'
  | 'premiere_rencontre';

export const CLES_FICHIERS: CleFichier[] = [
  'identite',
  'ame',
  'regles',
  'outils',
  'utilisateur',
  'memoire',
  'routine',
  'demarrage',
  'premiere_rencontre',
];

/** Les fichiers de l'onglet « Qui il est ». */
export const FICHIERS_QUI: CleFichier[] = ['identite', 'ame', 'regles', 'outils'];

export type ResumeFichier = {
  cle: CleFichier;
  fichier: string;
  titre: string;
  taille: number;
  limite: number;
  /** Secondes depuis 1970, null : jamais enregistré. */
  modifieLe: number | null;
  /** Un modèle Mbiling (Management) existe pour ce fichier. */
  modele: boolean;
};

export type Fichier = ResumeFichier & { contenu: string };

export type Routines = {
  routine: { actif: boolean; frequence: string };
  demarrage: { actif: boolean };
  premiereRencontre: { faite: boolean };
  frequences: { programme: string; libelle: string }[];
};

export type ChoixModele = { fournisseur: string; modele: string; libelle: string };

export type Competence = { nom: string; description: string; categorie: string; active: boolean };

export type Onglet = 'apercu' | 'qui' | 'sait' | 'routines' | 'cerveau' | 'competences' | 'activite';

export const ONGLETS: [Onglet, CleTexte][] = [
  ['apercu', 'agents.ongletApercu'],
  ['qui', 'agents.ongletQui'],
  ['sait', 'agents.ongletSait'],
  ['routines', 'agents.ongletRoutines'],
  ['cerveau', 'agents.ongletCerveau'],
  ['competences', 'agents.ongletCompetences'],
  ['activite', 'agents.ongletActivite'],
];

/** Limites du serveur (pydantic) : nom 64, rôle 200, instructions 20 000. */
export const LIMITE_NOM = 64;
export const LIMITE_ROLE = 200;
/** Photo : 1 Mo au plus (PHOTO_MAX du serveur), PNG, JPEG ou WebP. */
export const PHOTO_MAX = 1024 * 1024;

/** Séparateur des entrées de USER.md / MEMORY.md (outil mémoire du moteur). */
export const SEPARATEUR_MEMOIRE = '\n§\n';

// --- Lecture des réponses -------------------------------------------------------------------------

const texte = (v: unknown) => (typeof v === 'string' ? v : '');
const nombre = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const objet = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

export function lireEquipe(corps: unknown): Equipe {
  const o = objet(corps);
  const agents = (Array.isArray(o.agents) ? o.agents : [])
    .map(objet)
    .filter((a) => texte(a.agent))
    .map((a) => ({
      agent: texte(a.agent),
      nom: texte(a.nom) || texte(a.agent),
      role: texte(a.role),
      responsable: texte(a.responsable) || null,
      photo: a.photo === true,
    }));
  const proposes = (Array.isArray(o.proposes) ? o.proposes : [])
    .map(objet)
    .filter((p) => texte(p.nom))
    .map((p) => ({ nom: texte(p.nom), role: texte(p.role) }));
  return { principal: texte(o.principal) || 'default', agents, proposes };
}

export function lireProfils(corps: unknown): Profil[] {
  const brut = Array.isArray(corps) ? corps : objet(corps).profiles;
  return (Array.isArray(brut) ? brut : [])
    .map(objet)
    .filter((p) => texte(p.name))
    .map((p) => ({
      nom: texte(p.name),
      nomAffiche: texte(p.display_name),
      description: texte(p.description),
      modele: texte(p.model),
      fournisseur: texte(p.provider),
      parDefaut: p.is_default === true,
      photo: p.photo === true,
    }));
}

export function lireFiche(corps: unknown): Fiche {
  const o = objet(corps);
  return {
    agent: texte(o.agent),
    nom: texte(o.nom),
    role: texte(o.role),
    instructions: texte(o.instructions),
    photo: o.photo === true,
  };
}

function cleFichier(v: unknown): CleFichier | null {
  return CLES_FICHIERS.includes(v as CleFichier) ? (v as CleFichier) : null;
}

export function lireResume(corps: unknown): ResumeFichier | null {
  const o = objet(corps);
  const cle = cleFichier(o.cle);
  if (!cle) return null;
  return {
    cle,
    fichier: texte(o.fichier),
    titre: texte(o.titre) || cle,
    taille: nombre(o.taille),
    limite: nombre(o.limite),
    modifieLe: typeof o.modifie_le === 'number' ? o.modifie_le : null,
    modele: o.modele === true,
  };
}

export function lireFichiers(corps: unknown): ResumeFichier[] {
  const liste = objet(corps).fichiers;
  return (Array.isArray(liste) ? liste : []).map(lireResume).filter((f): f is ResumeFichier => f !== null);
}

export function lireFichier(corps: unknown): Fichier | null {
  const resume = lireResume(corps);
  return resume ? { ...resume, contenu: texte(objet(corps).contenu) } : null;
}

export function lireRoutines(corps: unknown, frequencesConnues: Routines['frequences'] = []): Routines {
  const o = objet(corps);
  const routine = objet(o.routine);
  const frequences = (Array.isArray(o.frequences) ? o.frequences : [])
    .map(objet)
    .filter((f) => texte(f.programme))
    .map((f) => ({ programme: texte(f.programme), libelle: texte(f.libelle) || texte(f.programme) }));
  return {
    routine: { actif: routine.actif === true, frequence: texte(routine.frequence) },
    demarrage: { actif: objet(o.demarrage).actif === true },
    premiereRencontre: { faite: objet(o.premiere_rencontre).faite === true },
    // PUT …/routines ne renvoie pas les fréquences : on garde celles déjà lues (comme le web).
    frequences: frequences.length ? frequences : frequencesConnues,
  };
}

/** `GET /api/model/options` → une liste plate « Fournisseur · modèle ». */
export function lireChoixModeles(corps: unknown): ChoixModele[] {
  const fournisseurs = objet(corps).providers;
  return (Array.isArray(fournisseurs) ? fournisseurs : []).map(objet).flatMap((p) =>
    (Array.isArray(p.models) ? p.models : [])
      .filter((m): m is string => typeof m === 'string' && !!m)
      .map((m) => ({ fournisseur: texte(p.slug), modele: m, libelle: `${texte(p.name) || texte(p.slug)} · ${m}` })),
  );
}

export function lireCompetences(corps: unknown): Competence[] {
  return (Array.isArray(corps) ? corps : [])
    .map(objet)
    .filter((s) => texte(s.name))
    .map((s) => ({ nom: texte(s.name), description: texte(s.description), categorie: texte(s.category), active: s.enabled === true }));
}

// --- Organigramme ---------------------------------------------------------------------------------

/** Arbre de l'organigramme : enfants par responsable (`null` = l'utilisateur). */
export function enfantsParResponsable(agents: Membre[]): Map<string | null, Membre[]> {
  const carte = new Map<string | null, Membre[]>();
  for (const a of agents) {
    const liste = carte.get(a.responsable) ?? [];
    liste.push(a);
    carte.set(a.responsable, liste);
  }
  return carte;
}

/** Une ligne de l'organigramme sur le téléphone : une carte d'agent ou un bouton « + ». */
export type LigneOrganigramme =
  | { type: 'agent'; membre: Membre; profondeur: number; chef: boolean }
  | { type: 'ajout'; responsable: Membre; profondeur: number };

/**
 * L'arbre du web, mis à plat (le téléphone l'affiche de haut en bas, en retrait par niveau) :
 * chaque agent, puis son équipe, puis « + Ajouter dans l'équipe de … » sous l'agent principal et
 * sous ceux qui ont déjà une équipe (pour les autres, le bouton est dans leur page).
 */
export function construireOrganigramme(equipe: Equipe): LigneOrganigramme[] {
  const enfants = enfantsParResponsable(equipe.agents);
  const lignes: LigneOrganigramme[] = [];
  const vus = new Set<string>();
  const noeud = (membre: Membre, profondeur: number, chef: boolean) => {
    if (vus.has(membre.agent)) return; // une boucle de rattachement ne fait pas tourner l'écran
    vus.add(membre.agent);
    lignes.push({ type: 'agent', membre, profondeur, chef });
    const equipeDe = enfants.get(membre.agent) ?? [];
    if (!chef && equipeDe.length === 0) return;
    for (const m of equipeDe) noeud(m, profondeur + 1, false);
    lignes.push({ type: 'ajout', responsable: membre, profondeur: profondeur + 1 });
  };
  for (const m of enfants.get(null) ?? []) noeud(m, 0, m.agent === equipe.principal);
  return lignes;
}

export type EtatAgent = { classe: 'repos' | 'erreur' | 'pret'; libelle: CleTexte };

/** Le point d'état d'une carte : au repos (pas de profil), sans cerveau (pas de modèle), prêt. */
export function etatAgent(profil: Profil | undefined): EtatAgent {
  if (!profil) return { classe: 'repos', libelle: 'agents.etatRepos' };
  if (!profil.modele) return { classe: 'erreur', libelle: 'agents.etatSansCerveau' };
  return { classe: 'pret', libelle: 'agents.etatPret' };
}

/** Un agent ne peut pas se rattacher à lui-même ni à quelqu'un de sa propre équipe (boucle). */
export function sousEquipe(agent: string, agents: Membre[]): Set<string> {
  const exclus = new Set([agent]);
  let ajoute = true;
  while (ajoute) {
    ajoute = false;
    for (const a of agents) {
      if (a.responsable && exclus.has(a.responsable) && !exclus.has(a.agent)) {
        exclus.add(a.agent);
        ajoute = true;
      }
    }
  }
  return exclus;
}

/** Ce qui manque pour qu'un agent soit « complet » (anneau de la page de l'agent). */
export function completude(
  fichiers: ResumeFichier[],
  extra: { photo: boolean; role: boolean; routine: boolean },
): { pourcent: number; manques: { libelle: CleTexte; onglet: Onglet }[]; faits: CleTexte[] } {
  const rempli = (cle: CleFichier) => (fichiers.find((f) => f.cle === cle)?.taille ?? 0) > 0;
  const points: [boolean, CleTexte, Onglet][] = [
    [extra.photo && extra.role, 'agents.pointPhoto', 'qui'],
    [rempli('ame'), 'agents.pointPersonnalite', 'qui'],
    [rempli('identite'), 'agents.pointIdentite', 'qui'],
    [rempli('regles'), 'agents.pointRegles', 'qui'],
    [rempli('utilisateur'), 'agents.pointUtilisateur', 'sait'],
    [extra.routine, 'agents.pointRoutine', 'routines'],
  ];
  const faits = points.filter(([ok]) => ok).map(([, l]) => l);
  const manques = points.filter(([ok]) => !ok).map(([, libelle, onglet]) => ({ libelle, onglet }));
  return { pourcent: Math.round((faits.length / points.length) * 100), manques, faits };
}

/** L'onglet où se modifie un fichier (cartes de l'Aperçu). */
export function ongletDuFichier(cle: CleFichier): Onglet {
  if (cle === 'utilisateur' || cle === 'memoire') return 'sait';
  if (cle === 'routine' || cle === 'demarrage' || cle === 'premiere_rencontre') return 'routines';
  return 'qui';
}

// --- Formulaires ----------------------------------------------------------------------------------

/** « Créer l'agent » est actif quand le nom et le rôle sont remplis (comme le web). */
export function nouvelAgentValide(nom: string, role: string): boolean {
  return !!nom.trim() && !!role.trim();
}

export function corpsNouvelAgent(nom: string, role: string, responsable: string | null) {
  return { nom: nom.trim(), role: role.trim(), responsable };
}

/** La fiche courte (nom, rôle, « Rend compte à ») a changé. */
export function ficheModifiee(
  fiche: Fiche,
  agent: string,
  saisie: { nom: string; role: string; chef: string },
  responsableActuel: string | null,
): boolean {
  return saisie.nom !== (fiche.nom || agent) || saisie.role !== fiche.role || saisie.chef !== (responsableActuel ?? '');
}

/** PUT …/fiche : les instructions ne changent pas ici (elles sont dans la personnalité). */
export function corpsFiche(fiche: Fiche, nom: string, role: string) {
  return { nom: nom.trim(), role: role.trim(), instructions: fiche.instructions };
}

export function decouperMemoire(contenu: string): string[] {
  return contenu
    .split(SEPARATEUR_MEMOIRE)
    .map((e) => e.trim())
    .filter(Boolean);
}

export function joindreMemoire(entrees: string[]): string {
  return entrees
    .map((e) => e.trim())
    .filter(Boolean)
    .join(SEPARATEUR_MEMOIRE);
}

const TYPES_PHOTO = /^image\/(png|jpeg|webp)$/;

/** La photo choisie, prête à partir (data URL), ou la raison du refus. */
export function photoAEnvoyer(mime: string, base64: string): { image: string } | { erreur: CleTexte } {
  const type = mime === 'image/jpg' ? 'image/jpeg' : mime;
  if (!TYPES_PHOTO.test(type)) return { erreur: 'agents.photoType' };
  if (!base64 || base64.length * 0.75 > PHOTO_MAX) return { erreur: 'agents.photoLourde' };
  return { image: `data:${type};base64,${base64}` };
}

/** Initiale du rond de l'agent quand il n'a pas de photo (comme le web). */
export function initialeAgent(nom: string, agent: string): string {
  return (nom.trim()[0] ?? agent[0] ?? 'A').toUpperCase();
}

/** Filtre de l'onglet Compétences (nom ou description). */
export function filtrerCompetences(liste: Competence[], filtre: string): Competence[] {
  const f = filtre.toLowerCase();
  return liste.filter((s) => `${s.nom} ${s.description}`.toLowerCase().includes(f));
}

// --- Réseau ---------------------------------------------------------------------------------------

export class ErreurEquipe extends Error {}

const JSON_ACCEPT = { Accept: 'application/json' };
const json = (corps: unknown, method = 'PUT'): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
  body: JSON.stringify(corps),
});

/** Le message du serveur (`detail`), sinon « Erreur <code> ». */
export async function messageErreur(r: Response): Promise<string> {
  try {
    const corps = (await r.json()) as { detail?: unknown; error?: unknown };
    const d = corps?.detail ?? corps?.error;
    if (typeof d === 'string' && d) return d;
    if (Array.isArray(d) && d.length) {
      const premier = objet(d[0]);
      if (typeof premier.msg === 'string') return premier.msg;
    }
  } catch {
    /* corps illisible */
  }
  return `Erreur ${r.status}`;
}

async function lire(appel: AppelCellule, chemin: string, init: RequestInit = { headers: JSON_ACCEPT }): Promise<unknown> {
  const r = await appel(chemin, init);
  if (!r.ok) throw new ErreurEquipe(await messageErreur(r));
  return r.json();
}

/** Adresses des écrans de l'équipe (dans l'application). */
export function adresseAgent(agent: string, onglet?: Onglet): string {
  return `/agent/fiche/${encodeURIComponent(agent)}${onglet ? `?onglet=${onglet}` : ''}`;
}

export function adresseNouvelAgent(responsable: string, nom?: string, role?: string): string {
  const q = [`responsable=${encodeURIComponent(responsable)}`];
  if (nom) q.push(`nom=${encodeURIComponent(nom)}`);
  if (role) q.push(`role=${encodeURIComponent(role)}`);
  return `/agent/nouveau?${q.join('&')}`;
}

export const cheminAgent = (agent: string) => `/api/profiles/${encodeURIComponent(agent)}`;

export async function chargerEquipe(appel: AppelCellule): Promise<Equipe> {
  return lireEquipe(await lire(appel, '/api/equipe'));
}

export async function chargerProfils(appel: AppelCellule): Promise<Profil[]> {
  return lireProfils(await lire(appel, '/api/profiles'));
}

export async function creerAgent(appel: AppelCellule, nom: string, role: string, responsable: string | null): Promise<string> {
  const r = objet(await lire(appel, '/api/equipe/agents', json(corpsNouvelAgent(nom, role, responsable), 'POST')));
  return texte(r.agent);
}

export async function chargerFiche(appel: AppelCellule, agent: string): Promise<Fiche> {
  return lireFiche(await lire(appel, `${cheminAgent(agent)}/fiche`));
}

export async function ecrireFiche(appel: AppelCellule, agent: string, fiche: Fiche, nom: string, role: string): Promise<Fiche> {
  return lireFiche(await lire(appel, `${cheminAgent(agent)}/fiche`, json(corpsFiche(fiche, nom, role))));
}

export async function rattacher(appel: AppelCellule, agent: string, responsable: string | null): Promise<void> {
  await lire(appel, `${cheminAgent(agent)}/rattachement`, json({ responsable }));
}

export async function chargerFichiers(appel: AppelCellule, agent: string): Promise<ResumeFichier[]> {
  return lireFichiers(await lire(appel, `${cheminAgent(agent)}/fichiers`));
}

export async function chargerFichier(appel: AppelCellule, agent: string, cle: CleFichier): Promise<Fichier> {
  const f = lireFichier(await lire(appel, `${cheminAgent(agent)}/fichiers/${cle}`));
  if (!f) throw new ErreurEquipe('Réponse illisible.');
  return f;
}

export async function ecrireFichier(appel: AppelCellule, agent: string, cle: CleFichier, contenu: string): Promise<Fichier> {
  const f = lireFichier(await lire(appel, `${cheminAgent(agent)}/fichiers/${cle}`, json({ contenu })));
  if (!f) throw new ErreurEquipe('Réponse illisible.');
  return f;
}

export async function modeleFichier(appel: AppelCellule, agent: string, cle: CleFichier): Promise<string> {
  return texte(objet(await lire(appel, `${cheminAgent(agent)}/fichiers/${cle}/modele`)).contenu);
}

export async function chargerRoutines(appel: AppelCellule, agent: string): Promise<Routines> {
  return lireRoutines(await lire(appel, `${cheminAgent(agent)}/routines`));
}

export type ChoixRoutines = { routine?: { actif?: boolean; frequence?: string }; demarrage?: { actif?: boolean } };

export async function poserRoutines(appel: AppelCellule, agent: string, choix: ChoixRoutines, actuelles: Routines): Promise<Routines> {
  return lireRoutines(await lire(appel, `${cheminAgent(agent)}/routines`, json(choix)), actuelles.frequences);
}

export async function rejouerPremiereRencontre(appel: AppelCellule, agent: string): Promise<void> {
  await lire(appel, `${cheminAgent(agent)}/premiere-rencontre/rejouer`, json({}, 'POST'));
}

/** Tous les fournisseurs, même non configurés (comme les pages de réglage du web). */
export async function chargerChoixModeles(appel: AppelCellule): Promise<ChoixModele[]> {
  return lireChoixModeles(await lire(appel, '/api/model/options?include_unconfigured=1'));
}

export async function changerModele(appel: AppelCellule, agent: string, choix: ChoixModele): Promise<void> {
  await lire(appel, `${cheminAgent(agent)}/model`, json({ provider: choix.fournisseur, model: choix.modele }));
}

export async function chargerCompetences(appel: AppelCellule, agent: string): Promise<Competence[]> {
  return lireCompetences(await lire(appel, `/api/skills?profile=${encodeURIComponent(agent)}`));
}

export async function basculerCompetence(appel: AppelCellule, agent: string, nom: string, active: boolean): Promise<void> {
  await lire(appel, '/api/skills/toggle', json({ name: nom, enabled: active, profile: agent || undefined }));
}

export async function poserPhoto(appel: AppelCellule, agent: string, image: string): Promise<void> {
  await lire(appel, `${cheminAgent(agent)}/photo`, json({ image }));
}

export async function retirerPhoto(appel: AppelCellule, agent: string): Promise<void> {
  await lire(appel, `${cheminAgent(agent)}/photo`, { method: 'DELETE', headers: JSON_ACCEPT });
}
