/**
 * Tâches planifiées des agents (`/api/cron/…` de la cellule) : ce que l'agent fait seul, à heure
 * fixe ou à intervalle, et le résultat de chaque exécution. Une exécution d'agent est une
 * conversation : on l'ouvre comme les autres. Fonctions pures, réseau injecté.
 */
import { t } from '@/i18n';
import type { AppelCellule } from '@/voix/voix';

export type EtatTache = 'active' | 'pause' | 'echec' | 'terminee' | 'en_cours';

export type Tache = {
  id: string;
  nom: string;
  profil: string;
  planification: string;
  etat: EtatTache;
  /** Secondes depuis 1970 (0 = inconnu). */
  derniere: number;
  prochaine: number;
  erreur: string;
};

export type Execution = {
  id: string;
  titre: string;
  apercu: string;
  debut: number;
  /** Une conversation de l'agent, qu'on peut ouvrir (sinon : sortie d'un script). */
  conversation: boolean;
};

const texte = (v: unknown) => (typeof v === 'string' ? v : '');

/** ISO ou secondes → secondes. */
export function enSecondes(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v > 1e12 ? Math.round(v / 1000) : v;
  if (typeof v === 'string' && v.trim()) {
    const ms = Date.parse(v);
    return Number.isNaN(ms) ? 0 : Math.round(ms / 1000);
  }
  return 0;
}

const ECHECS = new Set(['error', 'failed', 'failure', 'timeout', 'timed_out', 'blocked_config', 'blocked']);

export function lireTache(brut: Record<string, unknown>): Tache | null {
  const id = texte(brut.id);
  if (!id) return null;
  const horaire = (brut.schedule ?? {}) as Record<string, unknown>;
  const prompt = texte(brut.prompt).replace(/\s+/g, ' ').trim();
  const statut = texte(brut.last_status).toLowerCase();
  const etatBrut = texte(brut.state).toLowerCase();
  const etat: EtatTache =
    etatBrut === 'running'
      ? 'en_cours'
      : etatBrut === 'completed'
        ? 'terminee'
        : brut.enabled === false || etatBrut === 'paused'
          ? 'pause'
          : ECHECS.has(statut)
            ? 'echec'
            : 'active';
  return {
    id,
    nom: texte(brut.name) || (prompt.length > 60 ? `${prompt.slice(0, 57)}…` : prompt) || id,
    profil: texte(brut.profile_name) || texte(brut.profile) || 'default',
    planification: texte(brut.schedule_display) || texte(horaire.display) || texte(horaire.expr) || texte(horaire.run_at),
    etat,
    derniere: enSecondes(brut.last_run_at),
    prochaine: enSecondes(brut.next_run_at),
    erreur: texte(brut.last_error) || texte(brut.last_delivery_error),
  };
}

export function lireTaches(corps: unknown): Tache[] {
  const brut = Array.isArray(corps) ? corps : ((corps ?? {}) as { jobs?: unknown[] }).jobs ?? [];
  return (brut as Record<string, unknown>[])
    .map((j) => (j && typeof j === 'object' ? lireTache(j) : null))
    .filter((j): j is Tache => j !== null)
    .sort((a, b) => Number(a.etat === 'pause') - Number(b.etat === 'pause') || (a.prochaine || Infinity) - (b.prochaine || Infinity));
}

export function lireExecutions(corps: unknown): Execution[] {
  const runs = ((corps ?? {}) as { runs?: unknown[] }).runs ?? [];
  return (runs as Record<string, unknown>[])
    .filter((r) => r && typeof r === 'object' && texte(r.id))
    .map((r) => ({
      id: texte(r.id),
      titre: texte(r.title),
      apercu: texte(r.preview),
      debut: enSecondes(r.started_at),
      conversation: texte(r.source) !== 'cron_output' && !texte(r.id).startsWith('cron_output:'),
    }));
}

const json = { Accept: 'application/json' };

async function verifier(r: Response): Promise<unknown> {
  if (!r.ok) throw new Error(`Erreur ${r.status}`);
  return r.json();
}

const chemin = (id: string, suite: string, profil: string) =>
  `/api/cron/jobs/${encodeURIComponent(id)}${suite}?profile=${encodeURIComponent(profil)}`;

export async function chargerTaches(appel: AppelCellule): Promise<Tache[]> {
  return lireTaches(await verifier(await appel('/api/cron/jobs?profile=all', { headers: json })));
}

export async function chargerExecutions(appel: AppelCellule, tache: Tache, limite = 5): Promise<Execution[]> {
  const r = await appel(`${chemin(tache.id, '/runs', tache.profil)}&limit=${limite}`, { headers: json });
  return lireExecutions(await verifier(r));
}

export type ActionTache = 'pause' | 'resume' | 'trigger';

export async function agirSurTache(appel: AppelCellule, tache: Tache, action: ActionTache): Promise<void> {
  await verifier(await appel(chemin(tache.id, `/${action}`, tache.profil), { method: 'POST', headers: json }));
}

const deux = (n: number) => String(n).padStart(2, '0');

/**
 * Planification lisible pour les cas courants (« Chaque jour à 08:00 », « Toutes les 30 min ») ;
 * sinon l'expression telle quelle. Heure du serveur (UTC) convertie en heure locale.
 */
export function planificationLisible(expr: string, maintenant: Date = new Date()): string {
  const e = expr.trim();
  const intervalle = /^every\s+(\d+)\s*(m|min|minutes?|h|hours?|d|days?)$/i.exec(e) ?? /^(\d+)\s*(m|h|d)$/i.exec(e);
  if (intervalle) {
    const n = Number(intervalle[1]);
    const u = intervalle[2][0].toLowerCase();
    return t(u === 'm' ? 'taches.toutesMinutes' : u === 'h' ? 'taches.toutesHeures' : 'taches.tousJours').replace('{n}', String(n));
  }
  const champs = e.split(/\s+/);
  if (champs.length !== 5) return e;
  const [mi, h, jm, mo, js] = champs;
  const pas = /^\*\/(\d+)$/.exec(mi);
  if (pas && h === '*' && jm === '*' && mo === '*' && js === '*') return t('taches.toutesMinutes').replace('{n}', pas[1]);
  if (mi === '0' && /^\*\/(\d+)$/.test(h) && jm === '*' && mo === '*' && js === '*') {
    return t('taches.toutesHeures').replace('{n}', h.slice(2));
  }
  if (!/^\d+$/.test(mi) || !/^\d+$/.test(h) || jm !== '*' || mo !== '*') return e;
  // Expression en UTC (serveur) → heure locale du téléphone.
  const d = new Date(Date.UTC(maintenant.getUTCFullYear(), maintenant.getUTCMonth(), maintenant.getUTCDate(), Number(h), Number(mi)));
  const heure = `${deux(d.getHours())}:${deux(d.getMinutes())}`;
  if (js === '*') return t('taches.chaqueJour').replace('{h}', heure);
  if (js === '1-5') return t('taches.joursOuvres').replace('{h}', heure);
  if (/^[0-6]$/.test(js)) return t('taches.chaqueSemaine').replace('{j}', t(`jour.${js}` as Parameters<typeof t>[0])).replace('{h}', heure);
  return e;
}
