/**
 * Tableau des tâches des agents (kanban) : la même logique que la page « Tâches des agents » de
 * Mbiling Web (plugins/kanban/dashboard/dist/index.js), sur les mêmes routes de la cellule
 * (`/api/plugins/kanban/…`, plugin_api.py). Colonnes, déplacements permis, agents, tableaux et
 * préférences viennent du serveur ; rien n'est écrit en dur ici. Fonctions pures, réseau injecté.
 */
import type { AppelCellule } from '@/voix/voix';

export const API_KANBAN = '/api/plugins/kanban';

// --- Données ----------------------------------------------------------------

export type Progression = { faites: number; total: number };

export type TacheKanban = {
  id: string;
  titre: string;
  corps: string;
  agent: string;
  statut: string;
  priorite: number;
  tenant: string;
  /** Secondes depuis 1970 (null = inconnu). */
  creeLe: number | null;
  creePar: string;
  resultat: string;
  /** Résumé de la dernière exécution (aperçu de 200 caractères sur le tableau, complet dans le détail). */
  resume: string;
  espaceType: string;
  espaceChemin: string;
  competences: string[];
  modeObjectif: boolean;
  toursMax: number | null;
  commentaires: number;
  liens: { parents: number; enfants: number };
  progression: Progression | null;
  alertes: { nombre: number; gravite: string } | null;
};

export type ColonneKanban = { nom: string; taches: TacheKanban[] };

export type Tableau = {
  colonnes: ColonneKanban[];
  tenants: string[];
  agents: string[];
  dernierEvenement: number;
  maintenant: number;
};

const texte = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const objet = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const liste = (v: unknown) => (Array.isArray(v) ? v : []);
const nombre = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const nombreOuNul = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function lireTache(brut: unknown): TacheKanban {
  const o = objet(brut);
  const liens = objet(o.link_counts);
  const prog = o.progress == null ? null : objet(o.progress);
  const alertes = o.warnings == null ? null : objet(o.warnings);
  return {
    id: texte(o.id),
    titre: texte(o.title),
    corps: texte(o.body),
    agent: texte(o.assignee),
    statut: texte(o.status),
    priorite: nombre(o.priority),
    tenant: texte(o.tenant),
    creeLe: nombreOuNul(o.created_at),
    creePar: texte(o.created_by),
    resultat: texte(o.result),
    resume: texte(o.latest_summary),
    espaceType: texte(o.workspace_kind),
    espaceChemin: texte(o.workspace_path),
    competences: liste(o.skills).map(texte).filter(Boolean),
    modeObjectif: o.goal_mode === true,
    toursMax: nombreOuNul(o.goal_max_turns),
    commentaires: nombre(o.comment_count),
    liens: { parents: nombre(liens.parents), enfants: nombre(liens.children) },
    progression: prog ? { faites: nombre(prog.done), total: nombre(prog.total) } : null,
    alertes: alertes && nombre(alertes.count) > 0 ? { nombre: nombre(alertes.count), gravite: texte(alertes.highest_severity) || 'warning' } : null,
  };
}

/** Réponse de `GET /board` : colonnes dans l'ordre du serveur. */
export function lireTableau(corps: unknown): Tableau {
  const o = objet(corps);
  return {
    colonnes: liste(o.columns).map((c) => {
      const col = objet(c);
      return { nom: texte(col.name), taches: liste(col.tasks).map(lireTache).filter((t) => t.id) };
    }),
    tenants: liste(o.tenants).map(texte).filter(Boolean),
    agents: liste(o.assignees).map(texte).filter(Boolean),
    dernierEvenement: nombre(o.latest_event_id),
    maintenant: nombre(o.now),
  };
}

export type Filtres = { tenant: string; agent: string; recherche: string };

export const FILTRES_VIDES: Filtres = { tenant: '', agent: '', recherche: '' };

/** Même filtre que le web : tenant exact, agent exact, recherche dans id, titre, texte, résultat… */
export function filtrerTableau(tableau: Tableau, f: Filtres): Tableau {
  const q = f.recherche.trim().toLowerCase();
  const garder = (t: TacheKanban) => {
    if (f.tenant && t.tenant !== f.tenant) return false;
    if (f.agent && t.agent !== f.agent) return false;
    if (q) {
      const botte = `${t.id} ${t.titre} ${t.corps} ${t.resultat} ${t.resume} ${t.agent} ${t.tenant}`.toLowerCase();
      if (!botte.includes(q)) return false;
    }
    return true;
  };
  return { ...tableau, colonnes: tableau.colonnes.map((c) => ({ ...c, taches: c.taches.filter(garder) })) };
}

/** Toutes les tâches du tableau (choix de la tâche parente à la création). */
export function toutesLesTaches(tableau: Tableau): TacheKanban[] {
  return tableau.colonnes.flatMap((c) => c.taches);
}

/** Couloirs par agent de la colonne « running » (préférence `lane_by_profile`), triés par nom. */
export function couloirs(taches: TacheKanban[], sansAgent: string): { agent: string; taches: TacheKanban[] }[] {
  const parAgent = new Map<string, TacheKanban[]>();
  for (const t of taches) {
    const cle = t.agent || sansAgent;
    parAgent.set(cle, [...(parAgent.get(cle) ?? []), t]);
  }
  return [...parAgent.keys()].sort().map((agent) => ({ agent, taches: parAgent.get(agent) ?? [] }));
}

/** Une tâche « ready » sans agent : le répartiteur l'ignore tant qu'on n'en assigne pas un. */
export const sansAgentAssigne = (t: TacheKanban) => t.statut === 'ready' && !t.agent;

// --- Workflow (colonnes et déplacements permis) ------------------------------

export type ColonneWorkflow = { cle: string; libelle: string; icone: string; cible: boolean };
export type Workflow = { colonnes: ColonneWorkflow[]; manuel: Record<string, string[]>; archive: string };

export function lireWorkflow(corps: unknown): Workflow {
  const o = objet(corps);
  const manuel: Record<string, string[]> = {};
  for (const [src, dsts] of Object.entries(objet(o.manual))) manuel[src] = liste(dsts).map(texte).filter(Boolean);
  return {
    colonnes: liste(o.columns).map((c) => {
      const col = objet(c);
      return { cle: texte(col.key), libelle: texte(col.label), icone: texte(col.icon), cible: col.drag_target !== false };
    }),
    manuel,
    archive: texte(o.archived) || 'archived',
  };
}

/**
 * Où un humain peut déplacer une tâche depuis `statut` (le glisser-déposer du web) : la table
 * `manual` du serveur, dans l'ordre des colonnes.
 */
export function deplacementsPermis(workflow: Workflow | null, statut: string): string[] {
  if (!workflow) return [];
  const permis = new Set(workflow.manuel[statut] ?? []);
  return workflow.colonnes.map((c) => c.cle).filter((cle) => cle !== statut && permis.has(cle));
}

// --- Actions de statut du détail (StatusActions du web) ---------------------

export type ActionStatut = {
  cle: 'triage' | 'pret' | 'bloquer' | 'debloquer' | 'terminer' | 'archiver';
  statut: string;
  actif: boolean;
};

/** Les six boutons du détail, avec les mêmes conditions d'activation que le web. */
export function actionsStatut(statut: string): ActionStatut[] {
  return [
    { cle: 'triage', statut: 'triage', actif: statut !== 'triage' },
    { cle: 'pret', statut: 'ready', actif: statut !== 'ready' },
    { cle: 'bloquer', statut: 'blocked', actif: statut === 'running' || statut === 'ready' },
    { cle: 'debloquer', statut: 'ready', actif: statut === 'blocked' },
    { cle: 'terminer', statut: 'done', actif: statut === 'running' || statut === 'ready' || statut === 'blocked' },
    { cle: 'archiver', statut: 'archived', actif: statut !== 'archived' },
  ];
}

/** Statuts qui demandent une confirmation avant le déplacement (comme le web). */
export type Confirmation = 'done' | 'archived' | 'blocked';

export function confirmationRequise(statut: string): Confirmation | null {
  return statut === 'done' || statut === 'archived' || statut === 'blocked' ? statut : null;
}

/** « Terminé » exige un résumé d'achèvement, stocké comme résultat de la tâche. */
export const resumeRequis = (statut: string) => statut === 'done';

// --- Corps des requêtes -----------------------------------------------------

export type CorpsModification = {
  status?: string;
  result?: string;
  summary?: string;
  title?: string;
  body?: string;
  assignee?: string;
  priority?: number;
};

/** Déplacement : `{status}`, plus `result` et `summary` pour « done ». */
export function corpsDeplacement(statut: string, resume?: string | null): CorpsModification {
  const r = (resume ?? '').trim();
  return r ? { status: statut, result: r, summary: r } : { status: statut };
}

/** Titre modifié : refusé s'il est vide. */
export function corpsTitre(titre: string): CorpsModification | null {
  const v = titre.trim();
  return v ? { title: v } : null;
}

/** Agent : vide = désassigner (`""`). */
export const corpsAgent = (agent: string): CorpsModification => ({ assignee: agent.trim() || '' });

export const corpsPriorite = (priorite: string): CorpsModification => ({ priority: Number(priorite) || 0 });

export const corpsDescription = (corps: string): CorpsModification => ({ body: corps });

/** Commentaire : le texte sans espaces autour ; rien si vide. */
export function corpsCommentaire(texteCommentaire: string): { body: string } | null {
  const body = texteCommentaire.trim();
  return body ? { body } : null;
}

export type EspaceTravail = 'scratch' | 'worktree' | 'dir';
export const ESPACES: EspaceTravail[] = ['scratch', 'worktree', 'dir'];

export type FormulaireTache = {
  titre: string;
  agent: string;
  priorite: string;
  parent: string;
  competences: string;
  espace: string;
  chemin: string;
  modeObjectif: boolean;
  toursMax: string;
};

export type CorpsCreation = {
  title: string;
  assignee: string | null;
  priority: number;
  triage: boolean;
  parents?: string[];
  skills?: string[];
  workspace_kind?: string;
  workspace_path?: string;
  goal_mode?: boolean;
  goal_max_turns?: number;
};

/** Formulaire vierge, avec l'espace de travail par défaut du tableau. */
export function formulaireVide(espace = 'scratch', chemin = ''): FormulaireTache {
  return { titre: '', agent: '', priorite: '0', parent: '', competences: '', espace: espace || 'scratch', chemin, modeObjectif: false, toursMax: '' };
}

/** Corps de `POST /tasks`, construit exactement comme le formulaire du web ; null sans titre. */
export function corpsCreation(f: FormulaireTache, colonne: string): CorpsCreation | null {
  const title = f.titre.trim();
  if (!title) return null;
  const corps: CorpsCreation = {
    title,
    assignee: f.agent.trim() || null,
    priority: Number(f.priorite) || 0,
    triage: colonne === 'triage',
  };
  if (f.parent) corps.parents = [f.parent];
  const competences = f.competences
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (competences.length > 0) corps.skills = competences;
  if (f.espace && f.espace !== 'scratch') corps.workspace_kind = f.espace;
  const chemin = f.chemin.trim();
  if (chemin) corps.workspace_path = chemin;
  if (f.modeObjectif) {
    corps.goal_mode = true;
    const tours = parseInt(f.toursMax, 10);
    if (Number.isFinite(tours) && tours > 0) corps.goal_max_turns = tours;
  }
  return corps;
}

// --- Détail d'une tâche -----------------------------------------------------

export type Commentaire = { id: string; auteur: string; corps: string; creeLe: number };
export type Evenement = { id: string; type: string; contenu: string; creeLe: number };
export type ResultatEnfant = { id: string; titre: string; statut: string; resultat: string };
export type Execution = { id: string; agent: string; statut: string; issue: string; resume: string; debut: number; fin: number | null };

export type DetailTache = {
  tache: TacheKanban;
  commentaires: Commentaire[];
  evenements: Evenement[];
  parents: string[];
  enfants: string[];
  liees: { id: string; titre: string; statut: string }[];
  resultatsEnfants: ResultatEnfant[];
  executions: Execution[];
};

export function lireDetail(corps: unknown): DetailTache {
  const o = objet(corps);
  const liens = objet(o.links);
  return {
    tache: lireTache(o.task),
    commentaires: liste(o.comments).map((c) => {
      const x = objet(c);
      return { id: texte(x.id), auteur: texte(x.author), corps: texte(x.body), creeLe: nombre(x.created_at) };
    }),
    evenements: liste(o.events).map((e) => {
      const x = objet(e);
      return { id: texte(x.id), type: texte(x.kind), contenu: x.payload == null ? '' : JSON.stringify(x.payload), creeLe: nombre(x.created_at) };
    }),
    parents: liste(liens.parents).map(texte).filter(Boolean),
    enfants: liste(liens.children).map(texte).filter(Boolean),
    liees: liste(o.link_tasks).map((l) => {
      const x = objet(l);
      return { id: texte(x.id), titre: texte(x.title), statut: texte(x.status) };
    }),
    resultatsEnfants: liste(o.child_results).map((r) => {
      const x = objet(r);
      return { id: texte(x.id), titre: texte(x.title), statut: texte(x.status), resultat: texte(x.result) || texte(x.latest_summary) };
    }),
    executions: liste(o.runs).map((r) => {
      const x = objet(r);
      return {
        id: texte(x.id),
        agent: texte(x.profile),
        statut: texte(x.status),
        issue: texte(x.outcome),
        resume: texte(x.summary),
        debut: nombre(x.started_at),
        fin: nombreOuNul(x.ended_at),
      };
    }),
  };
}

/** Les 20 derniers événements, le plus récent d'abord (comme le web). */
export const derniersEvenements = (d: DetailTache) => d.evenements.slice().reverse().slice(0, 20);

/** Le résultat à montrer : `result`, sinon le résumé de la dernière exécution. */
export function resultatFinal(t: TacheKanban): { texte: string; deResume: boolean } | null {
  if (t.resultat) return { texte: t.resultat, deResume: false };
  if (t.resume) return { texte: t.resume, deResume: true };
  return null;
}

// --- Agents, tableaux, préférences ------------------------------------------

/** `GET /assignees` : profils sur disque et agents déjà utilisés sur le tableau. */
export function lireAgents(corps: unknown): string[] {
  return liste(objet(corps).assignees)
    .map((a) => texte(objet(a).name))
    .filter(Boolean);
}

export type InfoTableau = {
  slug: string;
  nom: string;
  icone: string;
  courant: boolean;
  total: number;
  espaceDefaut: string;
  dossierDefaut: string;
  projet: string;
};

export function lireTableaux(corps: unknown): { tableaux: InfoTableau[]; courant: string } {
  const o = objet(corps);
  return {
    tableaux: liste(o.boards)
      .map((b) => {
        const x = objet(b);
        return {
          slug: texte(x.slug),
          nom: texte(x.name) || texte(x.slug),
          icone: texte(x.icon),
          courant: x.is_current === true,
          total: nombre(x.total),
          espaceDefaut: texte(x.default_workspace_kind) || 'scratch',
          dossierDefaut: texte(x.default_workdir),
          projet: texte(x.project_name),
        };
      })
      .filter((b) => b.slug),
    courant: texte(o.current),
  };
}

export type Preferences = { tenantParDefaut: string; couloirsParAgent: boolean; archivesParDefaut: boolean };

export function lirePreferences(corps: unknown): Preferences {
  const o = objet(corps);
  return {
    tenantParDefaut: texte(o.default_tenant),
    couloirsParAgent: typeof o.lane_by_profile === 'boolean' ? o.lane_by_profile : true,
    archivesParDefaut: o.include_archived_by_default === true,
  };
}

// --- Réseau -----------------------------------------------------------------

/** Ajoute `?board=<slug>` quand un tableau est choisi (comme `withBoard` du web). */
export function avecTableau(url: string, tableau: string | null | undefined): string {
  if (!tableau) return url;
  return `${url}${url.includes('?') ? '&' : '?'}board=${encodeURIComponent(tableau)}`;
}

export function cheminTableau(tableau: string | null, tenant: string, archives: boolean): string {
  const qs: string[] = [];
  if (tenant) qs.push(`tenant=${encodeURIComponent(tenant)}`);
  if (archives) qs.push('include_archived=true');
  return avecTableau(`${API_KANBAN}/board${qs.length ? `?${qs.join('&')}` : ''}`, tableau);
}

export const cheminTache = (id: string, tableau: string | null, suite = '') =>
  avecTableau(`${API_KANBAN}/tasks/${encodeURIComponent(id)}${suite}`, tableau);

/** Message lisible d'une erreur FastAPI (`{"detail": "…"}`), comme parseApiErrorMessage du web. */
export function messageErreur(corps: string): string {
  try {
    const p = JSON.parse(corps) as { detail?: unknown };
    if (p && typeof p.detail === 'string') return p.detail;
    const d = objet(p?.detail);
    if (typeof d.message === 'string') return d.message;
  } catch {
    /* pas du JSON */
  }
  return corps;
}

export class ErreurKanban extends Error {
  constructor(
    public readonly statut: number,
    message: string,
  ) {
    super(message);
  }
}

const JSON_ACCEPT = { Accept: 'application/json' };
const JSON_ENVOI = { Accept: 'application/json', 'Content-Type': 'application/json' };

async function lire(r: Response): Promise<unknown> {
  if (!r.ok) {
    const brut = await r.text().catch(() => '');
    throw new ErreurKanban(r.status, messageErreur(brut) || `Erreur ${r.status}`);
  }
  return r.json();
}

const obtenir = async (appel: AppelCellule, chemin: string) => lire(await appel(chemin, { headers: JSON_ACCEPT }));
const envoyer = async (appel: AppelCellule, chemin: string, methode: string, corps?: unknown) =>
  lire(await appel(chemin, { method: methode, headers: JSON_ENVOI, body: corps === undefined ? undefined : JSON.stringify(corps) }));

export async function chargerTableau(appel: AppelCellule, tableau: string | null, tenant: string, archives: boolean): Promise<Tableau> {
  return lireTableau(await obtenir(appel, cheminTableau(tableau, tenant, archives)));
}

export async function chargerWorkflow(appel: AppelCellule): Promise<Workflow> {
  return lireWorkflow(await obtenir(appel, `${API_KANBAN}/workflow`));
}

export async function chargerTableaux(appel: AppelCellule, tableau: string | null) {
  return lireTableaux(await obtenir(appel, avecTableau(`${API_KANBAN}/boards`, tableau)));
}

export async function chargerPreferences(appel: AppelCellule, tableau: string | null): Promise<Preferences> {
  return lirePreferences(await obtenir(appel, avecTableau(`${API_KANBAN}/config`, tableau)));
}

export async function chargerAgents(appel: AppelCellule, tableau: string | null): Promise<string[]> {
  return lireAgents(await obtenir(appel, avecTableau(`${API_KANBAN}/assignees`, tableau)));
}

export async function chargerDetail(appel: AppelCellule, id: string, tableau: string | null): Promise<DetailTache> {
  return lireDetail(await obtenir(appel, cheminTache(id, tableau)));
}

/** Crée la tâche ; `avertissement` = message du serveur (ex. aucun répartiteur en marche). */
export async function creerTache(appel: AppelCellule, tableau: string | null, corps: CorpsCreation): Promise<{ id: string; avertissement: string }> {
  const r = objet(await envoyer(appel, avecTableau(`${API_KANBAN}/tasks`, tableau), 'POST', corps));
  return { id: texte(objet(r.task).id), avertissement: texte(r.warning) };
}

export async function modifierTache(appel: AppelCellule, id: string, tableau: string | null, corps: CorpsModification): Promise<void> {
  await envoyer(appel, cheminTache(id, tableau), 'PATCH', corps);
}

export async function commenter(appel: AppelCellule, id: string, tableau: string | null, corps: { body: string }): Promise<void> {
  await envoyer(appel, cheminTache(id, tableau, '/comments'), 'POST', corps);
}

/** « Solliciter le dispatcher » : réveille le répartiteur (8 tâches au plus), comme le web. */
export async function solliciterRepartiteur(appel: AppelCellule, tableau: string | null): Promise<void> {
  await envoyer(appel, avecTableau(`${API_KANBAN}/dispatch?max=8`, tableau), 'POST');
}
