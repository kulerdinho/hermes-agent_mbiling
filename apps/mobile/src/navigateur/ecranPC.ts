/**
 * Navigateur du PC (points 1c.7 et 1c.8, côté mobile) : la vue en direct de l'onglet que l'agent
 * pilote sur le PC de l'utilisateur, et la reprise de main.
 *
 * Même service que le Centre de contrôle de Mbiling Web et que Mbiling Desktop : les routes de la
 * cellule `/api/plugins/mbiling_mains/ecran/…`. La capture arrive en JSON (base64) par
 * `/ecran/{onglet}/image`. Rien n'est gardé sur le téléphone.
 */
import type { CleTexte } from '@/i18n';

export const BASE_ECRAN = '/api/plugins/mbiling_mains/ecran';
export const RYTHME_IMAGE_MS = 1_500;
export const RYTHME_ONGLETS_MS = 5_000;
/** Défilement envoyé par les boutons ↑ et ↓ (pixels du navigateur). */
export const PAS_DEFILEMENT = 600;

export type Onglet = { id: string; titre: string; adresse: string };

/** Appel authentifié à la cellule (GestionSession.appel). */
export type Appel = (chemin: string, init?: RequestInit) => Promise<Response>;

export type Geste =
  | { type: 'clic'; x: number; y: number }
  | { type: 'defiler'; x: number; y: number; dy: number }
  | { type: 'texte'; texte: string }
  | { type: 'touche'; touche: 'Enter' | 'Backspace' };

/** Refus de la cellule, avec le texte à montrer. */
export class ErreurEcran extends Error {
  constructor(public readonly raison: CleTexte) {
    super(raison);
  }
}

/** Le texte à montrer pour un refus de la cellule. */
export function raisonEchec(statut: number): CleTexte {
  if (statut === 403) return 'navigateur.coupe';
  if (statut === 404) return 'navigateur.absent';
  if (statut === 503) return 'navigateur.injoignable';
  return 'navigateur.erreur';
}

export function lireOnglets(corps: unknown): Onglet[] {
  const liste = (corps as { onglets?: unknown } | null)?.onglets;
  if (!Array.isArray(liste)) return [];
  return liste.flatMap((o) => {
    const brut = o as Record<string, unknown> | null;
    if (!brut || typeof brut.id !== 'string' || !brut.id) return [];
    return [
      {
        id: brut.id,
        titre: typeof brut.titre === 'string' ? brut.titre : '',
        adresse: typeof brut.adresse === 'string' ? brut.adresse : '',
      },
    ];
  });
}

/** `{type, image}` de la cellule → adresse `data:` pour <Image>, ou null si illisible. */
export function lireImage(corps: unknown): string | null {
  const brut = corps as { image?: unknown; type?: unknown } | null;
  if (!brut || typeof brut.image !== 'string' || !brut.image) return null;
  const type = typeof brut.type === 'string' && brut.type.startsWith('image/') ? brut.type : 'image/jpeg';
  return `data:${type};base64,${brut.image}`;
}

/** Garde l'onglet choisi s'il est toujours ouvert, sinon prend le premier. */
export function ongletSuivant(choisi: string, onglets: Onglet[]): string {
  return choisi && onglets.some((o) => o.id === choisi) ? choisi : (onglets[0]?.id ?? '');
}

/** Position d'un toucher dans l'image, en fractions (0..1) comme l'attend la cellule. */
export function fraction(x: number, y: number, largeur: number, hauteur: number): { x: number; y: number } {
  const borne = (v: number) => Math.max(0, Math.min(1, v));
  return { x: largeur > 0 ? borne(x / largeur) : 0, y: hauteur > 0 ? borne(y / hauteur) : 0 };
}

async function json(appel: Appel, chemin: string, init?: RequestInit): Promise<unknown> {
  const reponse = await appel(chemin, { ...init, headers: { Accept: 'application/json', ...(init?.headers ?? {}) } });
  if (!reponse.ok) throw new ErreurEcran(raisonEchec(reponse.status));
  return reponse.json();
}

/** Où travaille l'agent : navigateur du PC, ou du nuage quand aucun PC n'est relié (vide : inconnu). */
export type Lieu = 'pc' | 'nuage' | '';

export function lireLieu(corps: unknown): Lieu {
  const lieu = (corps as { lieu?: unknown } | null)?.lieu;
  return lieu === 'pc' || lieu === 'nuage' ? lieu : '';
}

export async function chargerOngletsEtLieu(appel: Appel): Promise<{ onglets: Onglet[]; lieu: Lieu }> {
  const corps = await json(appel, `${BASE_ECRAN}/onglets`);
  return { onglets: lireOnglets(corps), lieu: lireLieu(corps) };
}

export async function chargerOnglets(appel: Appel): Promise<Onglet[]> {
  return (await chargerOngletsEtLieu(appel)).onglets;
}

export async function chargerImage(appel: Appel, onglet: string): Promise<string | null> {
  return lireImage(await json(appel, `${BASE_ECRAN}/${encodeURIComponent(onglet)}/image`));
}

export async function envoyerGeste(appel: Appel, onglet: string, geste: Geste): Promise<void> {
  await json(appel, `${BASE_ECRAN}/${encodeURIComponent(onglet)}/geste`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(geste),
  });
}

/** Activité de l'agent dans le navigateur du PC, relevée par la cellule (`/ecran/activite`). */
export const RYTHME_ACTIVITE_MS = 4_000;
/** Vignette de la fenêtre flottante : plus lente que l'écran complet, pour ménager les données. */
export const RYTHME_VIGNETTE_MS = 3_000;

export type Activite = {
  /** L'agent s'est servi du navigateur du PC il y a peu (délai réglé dans la Console). */
  actif: boolean;
  /** L'organisation laisse la fenêtre flottante s'ouvrir sur toutes les pages. */
  flottant: boolean;
  /** Début de la série d'actions en cours : une fenêtre fermée reste fermée jusqu'à la suivante. */
  debut: number | null;
};

export const ACTIVITE_NULLE: Activite = { actif: false, flottant: false, debut: null };

export function lireActivite(corps: unknown): Activite {
  const brut = corps as Record<string, unknown> | null;
  if (!brut || typeof brut !== 'object') return ACTIVITE_NULLE;
  return {
    actif: brut.actif === true && brut.vue !== false,
    flottant: brut.flottant !== false,
    debut: typeof brut.debut === 'number' ? brut.debut : null,
  };
}

/** La fenêtre flottante se montre : l'agent navigue, l'organisation le permet, l'utilisateur ne l'a pas
 * fermée pour cette série d'actions, et l'écran complet n'est pas déjà ouvert. */
export function fenetreVisible(activite: Activite, fermeePour: number | null, chemin: string): boolean {
  if (!activite.actif || !activite.flottant) return false;
  if (chemin === '/navigateur') return false;
  return activite.debut === null || activite.debut !== fermeePour;
}

/** Activité de la cellule ; une cellule plus ancienne (404) ou un refus donne « rien en cours ». */
export async function chargerActivite(appel: Appel): Promise<Activite> {
  const reponse = await appel(`${BASE_ECRAN}/activite`, { headers: { Accept: 'application/json' } });
  if (!reponse.ok) return ACTIVITE_NULLE;
  return lireActivite(await reponse.json());
}
