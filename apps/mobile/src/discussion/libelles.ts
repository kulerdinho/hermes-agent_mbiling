import { t, type CleTexte } from '@/i18n';
import { fr } from '@/i18n/fr';

/** Nom lisible d'un outil de l'agent (« terminal » → « Commande sur le PC »). */
export function libelleOutil(nom: string): string {
  const famille = nom.startsWith('browser') ? 'browser' : nom;
  const cle = `outil.${famille}`;
  return cle in fr ? t(cle as CleTexte) : nom ? `${t('outil.autre')} · ${nom}` : t('outil.autre');
}

/** Libellé d'un choix d'approbation (once, session, always, deny). */
export function libelleChoix(choix: string): string {
  const cle = `approbation.${choix}`;
  return cle in fr ? t(cle as CleTexte) : choix;
}

/** Ce qui s'affiche une fois l'approbation réglée. */
export function libelleReponse(reponse: string): string {
  if (reponse === 'deny') return t('approbation.refusee');
  if (reponse === 'reglee') return t('approbation.reglee');
  return t('approbation.accordee');
}

/** Date courte et relative d'une conversation : « 14:05 », « hier », « 3 nov. ». */
export function dateCourte(secondes: number, maintenant: Date = new Date()): string {
  if (!secondes) return '';
  const d = new Date(secondes * 1000);
  const memeJour = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (memeJour(d, maintenant)) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  const hier = new Date(maintenant);
  hier.setDate(hier.getDate() - 1);
  if (memeJour(d, hier)) return t('date.hier');
  const mois = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  return `${d.getDate()} ${mois[d.getMonth()]}`;
}

/** Découpe un texte en paragraphes et en blocs de code (```), pour un rendu simple et lisible. */
export function morceauxTexte(texte: string): { code: boolean; texte: string }[] {
  const morceaux: { code: boolean; texte: string }[] = [];
  const parties = texte.split('```');
  parties.forEach((partie, i) => {
    const code = i % 2 === 1;
    const propre = code ? partie.replace(/^[a-zA-Z0-9_+-]*\n/, '').replace(/\n$/, '') : partie.trim();
    if (propre) morceaux.push({ code, texte: propre });
  });
  return morceaux;
}
