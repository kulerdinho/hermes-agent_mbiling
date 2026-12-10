import { CLE_FAVORIS, confirmationDemandee, favorisDepuisPreferences, lireModeles, parametresChoix } from '@/discussion/modeles';

const options = {
  model: 'gemini/gemini-3.1-flash-lite',
  provider: 'custom',
  providers: [
    { slug: 'custom', name: 'OmniRoute', models: ['gemini/gemini-3.1-flash-lite', 'gemini/gemini-3.6-flash'] },
    { slug: 'openrouter', name: 'OpenRouter', models: ['x/y'], authenticated: false },
  ],
};

describe('choix du modèle d’une conversation', () => {
  it('met les favoris du compte (choisis sur le Desktop) en tête et ignore les fournisseurs sans clé', () => {
    const favoris = favorisDepuisPreferences({ values: { [CLE_FAVORIS]: '["custom::gemini/gemini-3.6-flash"]' } });
    const { actuel, choix } = lireModeles(options, favoris);
    expect(actuel).toEqual({ modele: 'gemini/gemini-3.1-flash-lite', fournisseur: 'custom' });
    expect(choix.map((m) => [m.modele, m.favori])).toEqual([
      ['gemini/gemini-3.6-flash', true],
      ['gemini/gemini-3.1-flash-lite', false],
    ]);
  });

  it('supporte des préférences absentes ou abîmées', () => {
    expect(favorisDepuisPreferences(null).size).toBe(0);
    expect(favorisDepuisPreferences({ values: { [CLE_FAVORIS]: 'pas du json' } }).size).toBe(0);
  });

  it('ne change que la conversation, jamais le modèle par défaut de l’agent', () => {
    const p = parametresChoix('s1', 'assistant', { modele: 'm', fournisseur: 'custom', nomFournisseur: '', favori: false }, false);
    expect(p).toEqual({ session_id: 's1', profile: 'assistant', key: 'model', value: 'm --provider custom --session' });
    expect(parametresChoix('s1', 'a', { modele: 'm', fournisseur: 'f', nomFournisseur: '', favori: false }, true)).toMatchObject({
      confirm_expensive_model: true,
    });
  });

  it('remonte la confirmation demandée pour un modèle coûteux', () => {
    expect(confirmationDemandee({ confirm_required: true, confirm_message: 'Cher' })).toBe('Cher');
    expect(confirmationDemandee({ value: 'm' })).toBeNull();
  });
});
