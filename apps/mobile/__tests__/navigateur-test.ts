import {
  chargerImage,
  chargerOnglets,
  envoyerGeste,
  ErreurEcran,
  fraction,
  lireImage,
  lireOnglets,
  ongletSuivant,
  raisonEchec,
} from '@/navigateur/ecranPC';

function reponse(statut: number, corps: unknown = {}): Response {
  return { ok: statut >= 200 && statut < 300, status: statut, json: async () => corps } as Response;
}

describe('navigateur du PC (mobile)', () => {
  it('lit les onglets et écarte les entrées illisibles', () => {
    expect(
      lireOnglets({ onglets: [{ id: 'A', titre: 'Accueil', adresse: 'https://a' }, { titre: 'sans id' }, null, { id: 'B' }] }),
    ).toEqual([
      { id: 'A', titre: 'Accueil', adresse: 'https://a' },
      { id: 'B', titre: '', adresse: '' },
    ]);
    expect(lireOnglets({})).toEqual([]);
    expect(lireOnglets(null)).toEqual([]);
  });

  it('fait une adresse data: avec la capture', () => {
    expect(lireImage({ type: 'image/jpeg', image: 'QUJD' })).toBe('data:image/jpeg;base64,QUJD');
    expect(lireImage({ type: 'text/html', image: 'QUJD' })).toBe('data:image/jpeg;base64,QUJD');
    expect(lireImage({ image: '' })).toBeNull();
  });

  it('garde l’onglet choisi tant qu’il est ouvert', () => {
    const onglets = [
      { id: 'A', titre: '', adresse: '' },
      { id: 'B', titre: '', adresse: '' },
    ];
    expect(ongletSuivant('B', onglets)).toBe('B');
    expect(ongletSuivant('Z', onglets)).toBe('A');
    expect(ongletSuivant('', [])).toBe('');
  });

  it('envoie les touchers en fractions bornées', () => {
    expect(fraction(50, 25, 200, 100)).toEqual({ x: 0.25, y: 0.25 });
    expect(fraction(-5, 300, 200, 100)).toEqual({ x: 0, y: 1 });
    expect(fraction(10, 10, 0, 0)).toEqual({ x: 0, y: 0 });
  });

  it('explique chaque refus de la cellule', () => {
    expect(raisonEchec(403)).toBe('navigateur.coupe');
    expect(raisonEchec(404)).toBe('navigateur.absent');
    expect(raisonEchec(503)).toBe('navigateur.injoignable');
    expect(raisonEchec(500)).toBe('navigateur.erreur');
  });

  it('appelle les routes de la cellule', async () => {
    const appels: { chemin: string; init?: RequestInit }[] = [];
    const appel = async (chemin: string, init?: RequestInit) => {
      appels.push({ chemin, init });
      if (chemin.endsWith('/onglets')) return reponse(200, { onglets: [{ id: 'P/1', titre: 't', adresse: 'a' }] });
      if (chemin.endsWith('/image')) return reponse(200, { type: 'image/jpeg', image: 'QQ==' });
      return reponse(200, { ok: true });
    };
    expect(await chargerOnglets(appel)).toHaveLength(1);
    expect(await chargerImage(appel, 'P/1')).toBe('data:image/jpeg;base64,QQ==');
    await envoyerGeste(appel, 'P/1', { type: 'clic', x: 0.5, y: 0.5 });
    expect(appels.map((a) => a.chemin)).toEqual([
      '/api/plugins/mbiling_mains/ecran/onglets',
      '/api/plugins/mbiling_mains/ecran/P%2F1/image',
      '/api/plugins/mbiling_mains/ecran/P%2F1/geste',
    ]);
    expect(appels[2].init?.method).toBe('POST');
    expect(JSON.parse(String(appels[2].init?.body))).toEqual({ type: 'clic', x: 0.5, y: 0.5 });
  });

  it('lève une erreur parlante quand la vue est coupée', async () => {
    const appel = async () => reponse(403);
    await expect(chargerOnglets(appel)).rejects.toEqual(new ErreurEcran('navigateur.coupe'));
  });
});
