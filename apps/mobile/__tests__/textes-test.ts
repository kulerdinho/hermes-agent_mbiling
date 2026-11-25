import { appliquerSurcharges, t } from '@/i18n';
import { fr } from '@/i18n/fr';
import { choisirPalette } from '@/theme/theme';
import { clair, sombre } from '@/theme/couleurs';

describe('textes', () => {
  afterEach(() => appliquerSurcharges({}));

  it('renvoie le texte français par défaut', () => {
    expect(t('onglet.aujourdhui')).toBe("Aujourd'hui");
  });

  it('applique les textes du serveur et ignore les clés inconnues', () => {
    appliquerSurcharges({ 'onglet.taches': 'Travaux', 'cle.inconnue': 'x' });
    expect(t('onglet.taches')).toBe('Travaux');
    expect(t('onglet.equipe')).toBe(fr['onglet.equipe']);
  });

  it('a un texte non vide pour chaque clé', () => {
    for (const valeur of Object.values(fr)) expect(valeur.trim().length).toBeGreaterThan(0);
  });
});

describe('palette', () => {
  it('est sombre par défaut, et suit le téléphone en mode système', () => {
    expect(choisirPalette('sombre', 'light')).toBe(sombre);
    expect(choisirPalette('clair', 'dark')).toBe(clair);
    expect(choisirPalette('systeme', 'light')).toBe(clair);
    expect(choisirPalette('systeme', null)).toBe(sombre);
  });

  it('a les mêmes rôles de couleur dans les deux modes', () => {
    expect(Object.keys(clair).sort()).toEqual(Object.keys(sombre).sort());
  });
});
