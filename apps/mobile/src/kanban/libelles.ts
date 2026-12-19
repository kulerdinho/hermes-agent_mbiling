/**
 * Libellés des colonnes du tableau des tâches : traduits quand la colonne est connue (comme les
 * `columnLabels` du web), sinon le libellé envoyé par le serveur, sinon la clé elle-même.
 */
import { t, type CleTexte } from '@/i18n';
import { fr } from '@/i18n/fr';

const cle = (prefixe: string, nom: string) => `${prefixe}${nom}` as CleTexte;

export function libelleColonne(nom: string, duServeur?: string): string {
  const c = cle('kanban.colonne.', nom);
  return c in fr ? t(c) : duServeur || nom;
}

export function aideColonne(nom: string): string {
  const c = cle('kanban.aide.', nom);
  return c in fr ? t(c) : '';
}

/** Remplace `{n}`, `{colonne}`… dans un texte traduit. */
export function remplir(texte: string, valeurs: Record<string, string | number>): string {
  return Object.entries(valeurs).reduce((s, [k, v]) => s.split(`{${k}}`).join(String(v)), texte);
}
