import { decouper, enCoursDeCommande, estCommande, lireSuggestions } from '@/discussion/commandes';

describe('commandes « / » (pur)', () => {
  it('reconnaît une commande, pas un chemin', () => {
    expect(estCommande('/help')).toBe(true);
    expect(estCommande('  /model gpt-5 ')).toBe(true);
    expect(estCommande('/opt/data/x.pdf tu l’as ?')).toBe(false);
    expect(estCommande('/')).toBe(false);
    expect(estCommande('bonjour /help')).toBe(false);
  });

  it('ouvre la liste seulement pendant la frappe du nom', () => {
    expect(enCoursDeCommande('/')).toBe(true);
    expect(enCoursDeCommande('/mo')).toBe(true);
    expect(enCoursDeCommande('/model ')).toBe(false);
    expect(enCoursDeCommande('/opt/')).toBe(false);
  });

  it('découpe nom et argument', () => {
    expect(decouper('/model  gpt-5 mini')).toEqual({ nom: 'model', arg: 'gpt-5 mini' });
    expect(decouper('/help')).toEqual({ nom: 'help', arg: '' });
  });

  it('lit les propositions de la cellule, sans doublon', () => {
    expect(
      lireSuggestions({ items: [
        { text: '/help', display: '/help', meta: 'Aide', kind: 'command' },
        { text: 'resume-ventes', meta: '', kind: 'skill' },
        { text: '/help' },
        { text: '' },
      ] }),
    ).toEqual([
      { commande: '/help', libelle: '/help', description: 'Aide', competence: false },
      { commande: '/resume-ventes', libelle: '/resume-ventes', description: '', competence: true },
    ]);
    expect(lireSuggestions(null)).toEqual([]);
  });
});
