/**
 * Écran « Aujourd'hui » : la même lecture de « ce que fait le système » que le tableau de bord
 * de Mbiling Web (web/src/lib/mbiling-activite.ts et pages/DashboardPage.tsx). Mêmes sources,
 * mêmes chiffres, mêmes notifications. Une source en échec laisse sa part vide sans casser
 * l'écran. Fonctions pures, réseau injecté.
 */

import type { CleTexte } from '@/i18n';

export type AppelActivite = (chemin: string) => Promise<unknown | null>;

/** Traduction injectée : `{n}`, `{nom}`… sont remplacés par les valeurs. */
export type Traduire = (cle: CleTexte, valeurs?: Record<string, string | number>) => string;

export type Gravite = 'urgent' | 'alerte' | 'info';

/** Où mène une notification ou un raccourci, dans l'application mobile. */
export type Destination = 'messageries' | 'taches' | 'appareils' | 'chat' | 'competences';

export type Notification = { id: string; gravite: Gravite; titre: string; detail: string; lien: Destination };

export type TacheKanban = { id: string; titre: string; agent: string };
export type ColonneKanban = { nom: string; taches: TacheKanban[] };

export type ConversationRecente = {
  id: string;
  titre: string;
  profil: string;
  derniereActivite: number;
  messages: number;
};

export type Planifiee = { id: string; nom: string; actif: boolean; planification: string; prochaine: string; dernierStatut: string; derniereErreur: string };

export type ProfilActif = { nom: string; enMarche: boolean };

export type Activite = {
  conversationsActives: number;
  passerelleEnMarche: boolean | null;
  conversations: ConversationRecente[];
  planifiees: Planifiee[];
  kanban: ColonneKanban[] | null;
  profils: ProfilActif[];
  appareilsEnAttente: number;
  notifications: Notification[];
};

/** Les colonnes suivies du tableau des tâches, dans l'ordre du web. */
export const COLONNES_SUIVIES = [
  { nom: 'running', libelle: 'tableau.colonne.running' },
  { nom: 'ready', libelle: 'tableau.colonne.ready' },
  { nom: 'todo', libelle: 'tableau.colonne.todo' },
  { nom: 'blocked', libelle: 'tableau.colonne.blocked' },
] as const satisfies readonly { nom: string; libelle: CleTexte }[];

const texte = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const objet = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const liste = (v: unknown) => (Array.isArray(v) ? v : []);
const nombre = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function lireConversations(corps: unknown): ConversationRecente[] {
  return liste(objet(corps).sessions)
    .map((s) => {
      const o = objet(s);
      return {
        id: texte(o.id),
        titre: texte(o.title) || texte(o.preview),
        profil: texte(o.profile) || 'default',
        derniereActivite: nombre(o.last_active),
        messages: nombre(o.message_count),
      };
    })
    .filter((c) => c.id);
}

export function lirePlanifiees(corps: unknown): Planifiee[] {
  return liste(corps)
    .map((j) => {
      const o = objet(j);
      return {
        id: texte(o.id),
        nom: texte(o.name) || texte(o.prompt) || texte(o.id),
        actif: o.enabled === true,
        planification: texte(o.schedule_display) || texte(objet(o.schedule).display),
        prochaine: texte(o.next_run_at),
        dernierStatut: texte(o.last_status),
        derniereErreur: texte(o.last_error),
      };
    })
    .filter((j) => j.id);
}

export function lireKanban(corps: unknown): ColonneKanban[] | null {
  if (corps == null) return null;
  return liste(objet(corps).columns).map((c) => {
    const o = objet(c);
    return {
      nom: texte(o.name),
      taches: liste(o.tasks).map((t) => {
        const x = objet(t);
        return { id: texte(x.id), titre: texte(x.title), agent: texte(x.assignee) };
      }),
    };
  });
}

/** Notifications déduites de l'état du système, la plus urgente d'abord (comme le web). */
export function deduireNotifications(a: Omit<Activite, 'notifications'>, tr: Traduire): Notification[] {
  const resultat: Notification[] = [];
  if (a.passerelleEnMarche === false) {
    resultat.push({
      id: 'passerelle',
      gravite: 'urgent',
      titre: tr('tableau.notif.passerelle'),
      detail: tr('tableau.notif.passerelleDetail'),
      lien: 'messageries',
    });
  }
  if (a.appareilsEnAttente > 0) {
    resultat.push({
      id: 'appairage',
      gravite: 'alerte',
      titre: a.appareilsEnAttente > 1 ? tr('tableau.notif.appareils', { n: a.appareilsEnAttente }) : tr('tableau.notif.appareil'),
      detail: tr('tableau.notif.appareilDetail'),
      lien: 'appareils',
    });
  }
  for (const job of a.planifiees) {
    const statut = job.dernierStatut.toLowerCase();
    if (statut && !['ok', 'success', 'succeeded', 'completed', 'done'].includes(statut)) {
      resultat.push({
        id: `cron-${job.id}`,
        gravite: 'alerte',
        titre: tr('tableau.notif.echec', { nom: job.nom }),
        detail: job.derniereErreur || tr('tableau.notif.echecDetail'),
        lien: 'taches',
      });
    }
  }
  const bloquees = a.kanban?.find((c) => c.nom === 'blocked')?.taches ?? [];
  for (const t of bloquees.slice(0, 5)) {
    resultat.push({
      id: `kanban-${t.id}`,
      gravite: 'alerte',
      titre: tr('tableau.notif.bloquee', { titre: t.titre }),
      detail: t.agent ? tr('tableau.notif.assignee', { agent: t.agent }) : tr('tableau.notif.sansAgent'),
      lien: 'taches',
    });
  }
  const ordre: Record<Gravite, number> = { urgent: 0, alerte: 1, info: 2 };
  return resultat.sort((x, y) => ordre[x.gravite] - ordre[y.gravite]);
}

/** Lit toutes les sources en parallèle, comme useActivite du web. */
export async function chargerActivite(appel: AppelActivite, tr: Traduire): Promise<Activite> {
  const sans = (p: Promise<unknown | null>) => p.catch(() => null);
  const [statut, sessions, planifiees, kanban, profils, appairage] = await Promise.all([
    sans(appel('/api/status')),
    sans(appel('/api/sessions?limit=8&offset=0&order=recent')),
    sans(appel('/api/cron/jobs?profile=all')),
    sans(appel('/api/plugins/kanban/board')),
    sans(appel('/api/profiles')),
    sans(appel('/api/pairing')),
  ]);
  const s = statut == null ? null : objet(statut);
  const base = {
    conversationsActives: nombre(s?.active_sessions),
    passerelleEnMarche: s && typeof s.gateway_running === 'boolean' ? s.gateway_running : null,
    conversations: lireConversations(sessions),
    planifiees: lirePlanifiees(planifiees),
    kanban: lireKanban(kanban),
    profils: liste(objet(profils).profiles).map((p) => ({ nom: texte(objet(p).name), enMarche: objet(p).gateway_running === true })),
    appareilsEnAttente: liste(objet(appairage).pending).length,
  };
  return { ...base, notifications: deduireNotifications(base, tr) };
}

/** Les chiffres clés du tableau de bord. */
export function chiffres(a: Activite) {
  const parColonne = new Map((a.kanban ?? []).map((c) => [c.nom, c.taches] as const));
  const actives = a.planifiees.filter((j) => j.actif);
  return {
    conversationsActives: a.conversationsActives,
    conversationsRecentes: a.conversations.length,
    agentsActifs: a.profils.filter((p) => p.enMarche).length,
    agentsTotal: a.profils.length,
    tachesEnCours: parColonne.get('running')?.length ?? 0,
    tachesOuvertes: COLONNES_SUIVIES.reduce((n, c) => n + (parColonne.get(c.nom)?.length ?? 0), 0),
    planifieesActives: actives.length,
    planifieesEnPause: a.planifiees.length - actives.length,
  };
}

/** Les 5 prochaines tâches planifiées actives, la plus proche d'abord. */
export function prochaines(a: Activite): Planifiee[] {
  const quand = (j: Planifiee) => Date.parse(j.prochaine || '9999');
  return a.planifiees.filter((j) => j.actif).sort((x, y) => quand(x) - quand(y)).slice(0, 5);
}

/** « il y a 5 min », « dans 2 h » : même calcul que le web. */
export function ilYa(quand: number | string | null | undefined, tr: Traduire, maintenant = Date.now()): string {
  if (quand == null || quand === '') return '';
  const ms = typeof quand === 'number' ? (quand < 1e12 ? quand * 1000 : quand) : Date.parse(quand);
  if (!Number.isFinite(ms)) return '';
  const s = Math.round((maintenant - ms) / 1000);
  const a = Math.abs(s);
  const duree =
    a < 60
      ? tr('tableau.temps.secondes')
      : a < 3600
        ? tr('tableau.temps.minutes', { n: Math.round(a / 60) })
        : a < 86400
          ? tr('tableau.temps.heures', { n: Math.round(a / 3600) })
          : tr('tableau.temps.jours', { n: Math.round(a / 86400) });
  return tr(s < 0 ? 'tableau.temps.dans' : 'tableau.temps.ilYa', { duree });
}
