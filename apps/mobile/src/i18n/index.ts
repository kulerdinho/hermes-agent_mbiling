import { de } from './de';
import { en } from './en';
import { es } from './es';
import { fr, type CleTexte } from './fr';
import { pt } from './pt';

/**
 * Langues de l'application. La langue est celle de la cellule (`display.language` de sa
 * configuration), la même que Mbiling Web et Mbiling Desktop : voir LangueContexte.
 */
const TEXTES = { fr, en, es, pt, de } as const;
export type Langue = keyof typeof TEXTES;

/** Le nom de chaque langue dans sa propre langue, pour le choix dans les réglages. */
export const LANGUES: [Langue, string][] = [
  ['fr', 'Français'],
  ['en', 'English'],
  ['es', 'Español'],
  ['pt', 'Português'],
  ['de', 'Deutsch'],
];

export const LANGUE_PAR_DEFAUT: Langue = 'fr';

let langue: Langue = LANGUE_PAR_DEFAUT;
let surcharges: Partial<Record<CleTexte, string>> = {};

/** `fr`, `pt-BR`, `EN_us`… → une langue de l'application, ou null si elle n'existe pas ici. */
export function langueDepuis(valeur: unknown): Langue | null {
  if (typeof valeur !== 'string') return null;
  const base = valeur.trim().toLowerCase().split(/[-_]/)[0];
  return base in TEXTES ? (base as Langue) : null;
}

export function definirLangue(suivante: Langue): void {
  langue = suivante;
}

export function langueActuelle(): Langue {
  return langue;
}

/** Remplace des textes par ceux reçus du serveur (Console). Les clés inconnues sont ignorées. */
export function appliquerSurcharges(textes: Record<string, string>): void {
  const valides: Partial<Record<CleTexte, string>> = {};
  for (const [cle, valeur] of Object.entries(textes)) {
    if (cle in fr && typeof valeur === 'string') valides[cle as CleTexte] = valeur;
  }
  surcharges = valides;
}

export function t(cle: CleTexte): string {
  return surcharges[cle] ?? TEXTES[langue][cle] ?? fr[cle];
}

export type { CleTexte };
