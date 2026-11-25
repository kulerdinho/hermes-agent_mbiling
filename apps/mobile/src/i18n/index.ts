import { fr, type CleTexte } from './fr';

let surcharges: Partial<Record<CleTexte, string>> = {};

/** Remplace des textes par ceux reçus du serveur (Console). Les clés inconnues sont ignorées. */
export function appliquerSurcharges(textes: Record<string, string>): void {
  const valides: Partial<Record<CleTexte, string>> = {};
  for (const [cle, valeur] of Object.entries(textes)) {
    if (cle in fr && typeof valeur === 'string') valides[cle as CleTexte] = valeur;
  }
  surcharges = valides;
}

export function t(cle: CleTexte): string {
  return surcharges[cle] ?? fr[cle];
}

export type { CleTexte };
