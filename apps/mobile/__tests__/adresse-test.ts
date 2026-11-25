import { verifierAdresseServeur } from '../app.config';

describe('verifierAdresseServeur', () => {
  it("garde l'origine d'une adresse https", () => {
    expect(verifierAdresseServeur('https://mbiling.chloe-consulting.bid')).toBe('https://mbiling.chloe-consulting.bid');
    expect(verifierAdresseServeur(' https://api.mbiling.com/ ')).toBe('https://api.mbiling.com');
  });

  it('accepte http seulement pour une adresse locale', () => {
    expect(verifierAdresseServeur('http://localhost:8080')).toBe('http://localhost:8080');
    expect(() => verifierAdresseServeur('http://mbiling.com')).toThrow('https');
  });

  it('refuse un chemin, des paramètres ou une adresse mal formée', () => {
    expect(() => verifierAdresseServeur('https://mbiling.com/api')).toThrow('chemin');
    expect(() => verifierAdresseServeur('https://mbiling.com/?x=1')).toThrow('chemin');
    expect(() => verifierAdresseServeur('pas une adresse')).toThrow('invalide');
  });
});
