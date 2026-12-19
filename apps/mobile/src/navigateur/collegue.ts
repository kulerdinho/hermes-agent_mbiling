/**
 * L'écran de l'agent comme un collègue au travail, côté mobile : qui agit (nom, rôle, photo), ce qu'il
 * raconte de chaque geste (« J'ouvre mbiling.com », « J'écris « … » », « Je clique ») et où placer son
 * curseur sur l'image. Mêmes règles que Mbiling Web et Desktop (apps/shared/src/ecran-scene.ts) ; le récit
 * est écrit par la cellule (plugins/mbiling_mains/recit.py), le téléphone ne fait que le lire.
 */
import { type Appel, BASE_ECRAN, ErreurEcran, raisonEchec } from '@/navigateur/ecranPC';

export type GenreGeste =
  | 'ouvrir'
  | 'ecrire'
  | 'cliquer'
  | 'defiler'
  | 'touche'
  | 'lire'
  | 'regarder'
  | 'reperer'
  | 'attendre'
  | 'agir';

export type GesteAgent = {
  n: number;
  t: number;
  genre: GenreGeste;
  texte: string;
  valeur?: string;
  x?: number;
  y?: number;
  adresse?: string;
  etat: 'en_cours' | 'fait' | 'echec';
};

export type AgentEcran = { nom: string; role: string; photo: boolean };

export type Recit = {
  actif: boolean;
  debut: number | null;
  profil: string;
  agent: AgentEcran | null;
  gestes: GesteAgent[];
};

export const RECIT_VIDE: Recit = { actif: false, debut: null, profil: '', agent: null, gestes: [] };

export type Champ = { x: number; y: number; l: number; h: number; secret: boolean };

/** L'image et ce qu'il faut pour y dessiner l'agent ; `largeur`/`hauteur` : la vue du navigateur. */
export type Scene = { image: string; largeur: number | null; hauteur: number | null; champ: Champ | null };

/** Où se trouve le curseur de l'agent : en fractions de l'image (0..1), ou sur la barre d'adresse. */
export type Position = { zone: 'page'; x: number; y: number } | { zone: 'adresse' };

/** Masque d'un mot de passe : la valeur n'est jamais montrée. */
export const MASQUE = '••••••';
/** Rythme du récit : plus rapide que l'image, pour que le curseur suive l'agent. */
export const RYTHME_RECIT_MS = 1_500;

const GENRES = new Set<GenreGeste>(['ouvrir', 'ecrire', 'cliquer', 'defiler', 'touche', 'lire', 'regarder', 'reperer', 'attendre', 'agir']);

function nombre(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

export function lireRecit(corps: unknown): Recit {
  if (!corps || typeof corps !== 'object') return RECIT_VIDE;
  const brut = corps as Record<string, unknown>;
  const gestes: GesteAgent[] = [];
  for (const g of Array.isArray(brut.gestes) ? brut.gestes : []) {
    if (!g || typeof g !== 'object') continue;
    const o = g as Record<string, unknown>;
    const n = nombre(o.n);
    if (n === undefined || typeof o.texte !== 'string') continue;
    gestes.push({
      n,
      t: nombre(o.t) ?? 0,
      genre: GENRES.has(o.genre as GenreGeste) ? (o.genre as GenreGeste) : 'agir',
      texte: o.texte,
      valeur: typeof o.valeur === 'string' ? o.valeur : undefined,
      x: nombre(o.x),
      y: nombre(o.y),
      adresse: typeof o.adresse === 'string' ? o.adresse : undefined,
      etat: o.etat === 'fait' || o.etat === 'echec' ? o.etat : 'en_cours',
    });
  }
  const a = brut.agent as Record<string, unknown> | null | undefined;
  return {
    actif: brut.actif === true && brut.vue !== false,
    debut: nombre(brut.debut) ?? null,
    profil: typeof brut.profil === 'string' ? brut.profil : '',
    agent:
      a && typeof a === 'object'
        ? { nom: typeof a.nom === 'string' ? a.nom : '', role: typeof a.role === 'string' ? a.role : '', photo: a.photo === true }
        : null,
    gestes,
  };
}

export function lireScene(corps: unknown): Scene | null {
  if (!corps || typeof corps !== 'object') return null;
  const brut = corps as Record<string, unknown>;
  if (typeof brut.image !== 'string' || !brut.image) return null;
  const c = brut.champ as Record<string, unknown> | null | undefined;
  const champ =
    c && typeof c === 'object' && [c.x, c.y, c.l, c.h].every((v) => nombre(v) !== undefined)
      ? { x: c.x as number, y: c.y as number, l: c.l as number, h: c.h as number, secret: c.secret === true }
      : null;
  const type = typeof brut.type === 'string' && brut.type.startsWith('image/') ? brut.type : 'image/jpeg';
  return {
    image: `data:${type};base64,${brut.image}`,
    largeur: nombre(brut.largeur) ?? null,
    hauteur: nombre(brut.hauteur) ?? null,
    champ,
  };
}

const borne = (v: number) => Math.max(0.01, Math.min(0.99, v));

export function positionCurseur(geste: GesteAgent | null, scene: Scene | null): Position | null {
  if (!geste) return null;
  if (geste.genre === 'ouvrir') return { zone: 'adresse' };
  const l = scene?.largeur;
  const h = scene?.hauteur;
  if (geste.x !== undefined && geste.y !== undefined && l && h) {
    return { zone: 'page', x: borne(geste.x / l), y: borne(geste.y / h) };
  }
  const champ = scene?.champ;
  if ((geste.genre === 'ecrire' || geste.genre === 'touche') && champ && l && h) {
    return { zone: 'page', x: borne((champ.x + Math.min(champ.l, 160) * 0.6) / l), y: borne((champ.y + champ.h * 0.7) / h) };
  }
  return null; // lire, regarder, attendre… : le curseur reste où il était
}

/** Une valeur écrite ne s'affiche jamais quand le champ visé est un mot de passe. */
export function valeurVisible(geste: GesteAgent | null, scene: Scene | null): string | null {
  if (!geste || geste.genre !== 'ecrire' || !geste.valeur) return null;
  return scene?.champ?.secret ? MASQUE : geste.valeur;
}

/** Le premier geste reçu qui n'a pas encore été joué : les gestes d'un programme sont rejoués un par un. */
export function prochainAJouer(gestes: GesteAgent[], dernierJoue: number): GesteAgent | null {
  return gestes.find((g) => g.n > dernierJoue) ?? null;
}

/** Délai avant le geste suivant : plus court quand beaucoup attendent, pour ne jamais prendre de retard. */
export function delaiGeste(enAttente: number): number {
  if (enAttente > 8) return 250;
  if (enAttente > 3) return 550;
  return 900;
}

export function initiales(nom: string): string {
  const mots = nom.trim().split(/\s+/).filter(Boolean);
  return (mots.length > 1 ? mots[0][0] + mots[1][0] : (mots[0] ?? 'A')[0]).toUpperCase();
}

async function json(appel: Appel, chemin: string): Promise<unknown> {
  const reponse = await appel(chemin, { headers: { Accept: 'application/json' } });
  if (!reponse.ok) throw new ErreurEcran(raisonEchec(reponse.status));
  return reponse.json();
}

/** Le récit en direct ; une cellule plus ancienne ou un refus donne « rien à raconter ». */
export async function chargerRecit(appel: Appel): Promise<Recit> {
  const reponse = await appel(`${BASE_ECRAN}/activite`, { headers: { Accept: 'application/json' } });
  if (!reponse.ok) return RECIT_VIDE;
  return lireRecit(await reponse.json());
}

/**
 * L'image avec la taille de la vue et le champ qui a le focus (`/scene`) ; une cellule plus ancienne n'a
 * que `/image` : `sansScene` le retient pour ne plus redemander.
 */
export async function chargerScene(appel: Appel, onglet: string, sansScene: { vrai: boolean }): Promise<Scene | null> {
  const id = encodeURIComponent(onglet);
  if (!sansScene.vrai) {
    const reponse = await appel(`${BASE_ECRAN}/${id}/scene`, { headers: { Accept: 'application/json' } });
    if (reponse.ok) return lireScene(await reponse.json());
    if (reponse.status !== 404) throw new ErreurEcran(raisonEchec(reponse.status));
    sansScene.vrai = true;
  }
  return lireScene(await json(appel, `${BASE_ECRAN}/${id}/image`));
}

/** La photo de l'agent en adresse `data:`, ou null sans photo. */
export async function chargerPhoto(appel: Appel, profil: string): Promise<string | null> {
  try {
    return lireScene(await json(appel, `${BASE_ECRAN}/agent/${encodeURIComponent(profil)}/photo`))?.image ?? null;
  } catch {
    return null; // sans photo : l'initiale sur l'or Mbiling
  }
}
