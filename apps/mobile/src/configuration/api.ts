/**
 * Appels de la configuration (modèles, compétences, MCP, messageries) à la cellule de
 * l'utilisateur : les mêmes routes `/api/...` que Mbiling Web, par `gestion.appel` (réseau
 * injecté, pour les tests). Aucune valeur métier n'est écrite ici : tout vient du serveur.
 */
export type AppelCellule = (chemin: string, init?: RequestInit) => Promise<Response>;

/** Le serveur a répondu par une erreur : son statut HTTP et son message lisible. */
export class ErreurApi extends Error {
  constructor(
    readonly statut: number,
    message: string,
  ) {
    super(message);
  }
}

/** Le message d'une réponse en erreur : `detail` (FastAPI), `error`, `message`, ou le texte brut. */
export function messageErreur(statut: number, texte: string): string {
  const brut = (texte || '').trim();
  try {
    const corps = JSON.parse(brut) as Record<string, unknown>;
    const detail = corps?.detail ?? corps?.error ?? corps?.message;
    if (typeof detail === 'string' && detail.trim()) return detail.trim();
    if (Array.isArray(detail)) {
      const msgs = detail
        .map((d) => (d && typeof d === 'object' ? (d as { msg?: unknown }).msg : d))
        .filter((m): m is string => typeof m === 'string' && !!m);
      if (msgs.length) return msgs.join(' ; ');
    }
    if (detail && typeof detail === 'object') {
      const m = (detail as { message?: unknown; error?: unknown }).message ?? (detail as { error?: unknown }).error;
      if (typeof m === 'string' && m) return m;
    }
  } catch {
    /* pas du JSON */
  }
  if (brut && !brut.startsWith('<')) return brut.length > 300 ? `${brut.slice(0, 300)}…` : brut;
  return `Erreur ${statut}`;
}

/** Texte d'une erreur attrapée, pour l'afficher à l'utilisateur. */
export function texteErreur(e: unknown): string {
  if (e instanceof Error && e.message) return e.message;
  return String(e);
}

/** GET / POST / PUT / DELETE vers la cellule ; renvoie le JSON, ou lève `ErreurApi`. */
export async function demander<T>(appel: AppelCellule, chemin: string, init: RequestInit = {}): Promise<T> {
  const entetes: Record<string, string> = { Accept: 'application/json' };
  if (init.body !== undefined) entetes['Content-Type'] = 'application/json';
  const reponse = await appel(chemin, { ...init, headers: { ...entetes, ...(init.headers as Record<string, string>) } });
  if (!reponse.ok) {
    const texte = await reponse.text().catch(() => '');
    throw new ErreurApi(reponse.status, messageErreur(reponse.status, texte));
  }
  return (await reponse.json()) as T;
}

export const corpsJson = (methode: 'POST' | 'PUT' | 'DELETE', corps?: unknown): RequestInit =>
  corps === undefined ? { method: methode } : { method: methode, body: JSON.stringify(corps) };

/** Segment d'URL encodé. */
export const seg = (valeur: string) => encodeURIComponent(valeur);

/** État de l'action lancée en arrière-plan par la cellule (installation, redémarrage…). */
export type EtatAction = { lignes: string[]; enCours: boolean; codeSortie: number | null };

export async function etatAction(appel: AppelCellule, nom: string, lignes = 200): Promise<EtatAction> {
  const r = await demander<{ lines?: unknown; running?: unknown; exit_code?: unknown }>(
    appel,
    `/api/actions/${seg(nom)}/status?lines=${lignes}`,
  );
  return {
    lignes: Array.isArray(r.lines) ? r.lines.filter((l): l is string => typeof l === 'string') : [],
    enCours: r.running === true,
    codeSortie: typeof r.exit_code === 'number' ? r.exit_code : null,
  };
}

/** Redémarre la passerelle des messageries (`POST /api/gateway/restart`). */
export async function redemarrerPasserelle(appel: AppelCellule): Promise<void> {
  await demander(appel, '/api/gateway/restart', corpsJson('POST'));
}

export const texte = (v: unknown): string => (typeof v === 'string' ? v : '');
export const nombre = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
export const liste = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export const textes = (v: unknown): string[] => liste(v).filter((x): x is string => typeof x === 'string');
export const objet = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
