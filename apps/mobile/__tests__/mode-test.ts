import { CLE_MODE, modeDepuisPreferences, preferencePourMode } from '@/theme/ModeContexte';

describe('mode d’affichage partagé avec Web et Desktop', () => {
  it('lit le mode choisi sur un autre client du compte', () => {
    expect(modeDepuisPreferences({ values: { [CLE_MODE]: 'light' } })).toBe('clair');
    expect(modeDepuisPreferences({ values: { [CLE_MODE]: 'dark' } })).toBe('sombre');
    expect(modeDepuisPreferences({ values: { [CLE_MODE]: 'system' } })).toBe('systeme');
  });

  it('ignore une préférence absente ou inconnue', () => {
    expect(modeDepuisPreferences({ values: {} })).toBeNull();
    expect(modeDepuisPreferences({ values: { [CLE_MODE]: 'violet' } })).toBeNull();
    expect(modeDepuisPreferences(null)).toBeNull();
  });

  it('écrit le choix du téléphone dans la clé que Web et Desktop lisent', () => {
    for (const mode of ['sombre', 'clair', 'systeme'] as const) {
      expect(modeDepuisPreferences({ values: preferencePourMode(mode) })).toBe(mode);
    }
  });
});
