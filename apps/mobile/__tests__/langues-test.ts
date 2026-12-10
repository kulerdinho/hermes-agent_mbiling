import { definirLangue, LANGUES, langueDepuis, t } from '@/i18n';
import { configAvecLangue, langueDeConfig } from '@/i18n/LangueContexte';
import { de } from '@/i18n/de';
import { en } from '@/i18n/en';
import { es } from '@/i18n/es';
import { fr } from '@/i18n/fr';
import { pt } from '@/i18n/pt';

describe('langues de l’application', () => {
  afterEach(() => definirLangue('fr'));

  it('suit la langue de la cellule, comme Web et Desktop', () => {
    expect(langueDeConfig({ display: { language: 'en' } })).toBe('en');
    expect(langueDeConfig({ display: { language: 'pt-BR' } })).toBe('pt');
    expect(langueDeConfig({ display: { language: 'ja' } })).toBeNull();
    expect(langueDeConfig({})).toBeNull();
  });

  it('écrit le choix du téléphone dans la configuration sans toucher au reste', () => {
    const config = { model: { default: 'x' }, display: { skin: 'nuit', language: 'fr' } };
    expect(configAvecLangue(config, 'de')).toEqual({ model: { default: 'x' }, display: { skin: 'nuit', language: 'de' } });
  });

  it('affiche les textes de la langue choisie', () => {
    definirLangue('en');
    expect(t('reglages.titre')).toBe('Settings');
    definirLangue('fr');
    expect(t('reglages.titre')).toBe('Réglages');
  });

  it('chaque langue a un texte non vide pour chaque clé', () => {
    for (const textes of [en, es, pt, de]) {
      for (const cle of Object.keys(fr)) {
        expect((textes as Record<string, string>)[cle]?.trim().length).toBeGreaterThan(0);
      }
    }
    expect(LANGUES.map(([code]) => langueDepuis(code))).toEqual(LANGUES.map(([code]) => code));
  });
});
