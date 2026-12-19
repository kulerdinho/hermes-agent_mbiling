import { chargerOngletsEtLieu, lireLieu } from '@/navigateur/ecranPC';
import {
  chargerPhoto,
  chargerRecit,
  chargerScene,
  delaiGeste,
  initiales,
  lireRecit,
  lireScene,
  MASQUE,
  positionCurseur,
  prochainAJouer,
  RECIT_VIDE,
  valeurVisible,
} from '@/navigateur/collegue';

function reponse(statut: number, corps: unknown = {}): Response {
  return { ok: statut >= 200 && statut < 300, status: statut, json: async () => corps } as Response;
}

const BASE = '/api/plugins/mbiling_mains/ecran';

describe("l'écran de l'agent sur le téléphone : un collègue au travail", () => {
  it('lit qui agit et ce qu’il raconte, geste par geste', () => {
    const r = lireRecit({
      actif: true,
      debut: 3,
      profil: 'ada',
      agent: { nom: 'Ada', role: 'Recherche', photo: true },
      gestes: [
        { n: 1, t: 4, genre: 'ouvrir', texte: "J'ouvre fr.wikipedia.org", adresse: 'https://fr.wikipedia.org', etat: 'fait' },
        { n: 2, t: 5, genre: 'inconnu', texte: 'Je fais quelque chose' },
        { n: 'x', texte: 'ignoré' },
      ],
    });
    expect(r.agent).toEqual({ nom: 'Ada', role: 'Recherche', photo: true });
    expect(r.gestes.map((g) => [g.n, g.genre, g.etat])).toEqual([
      [1, 'ouvrir', 'fait'],
      [2, 'agir', 'en_cours'],
    ]);
    expect(lireRecit({ actif: true, vue: false }).actif).toBe(false);
    expect(lireRecit(null)).toEqual(RECIT_VIDE);
  });

  it('place son curseur au point exact du clic, sur le champ où il écrit, ou sur la barre d’adresse', () => {
    const scene = lireScene({ image: 'AAA', largeur: 1000, hauteur: 500, champ: { x: 100, y: 200, l: 300, h: 40 } });
    expect(scene?.image).toBe('data:image/jpeg;base64,AAA');
    expect(positionCurseur({ n: 1, t: 0, genre: 'cliquer', texte: '', x: 500, y: 250, etat: 'fait' }, scene)).toEqual({ zone: 'page', x: 0.5, y: 0.5 });
    expect(positionCurseur({ n: 2, t: 0, genre: 'ecrire', texte: '', etat: 'fait' }, scene)).toEqual({ zone: 'page', x: 0.196, y: 0.456 });
    expect(positionCurseur({ n: 3, t: 0, genre: 'ouvrir', texte: '', etat: 'fait' }, scene)).toEqual({ zone: 'adresse' });
    expect(positionCurseur({ n: 4, t: 0, genre: 'lire', texte: '', etat: 'fait' }, scene)).toBeNull();
  });

  it("ne montre jamais ce qu'il écrit dans un mot de passe", () => {
    const g = { n: 1, t: 0, genre: 'ecrire' as const, texte: "J'écris", valeur: 'secret123', etat: 'fait' as const };
    const secret = lireScene({ image: 'A', largeur: 10, hauteur: 10, champ: { x: 1, y: 1, l: 5, h: 2, secret: true } });
    expect(valeurVisible(g, secret)).toBe(MASQUE);
    expect(valeurVisible(g, lireScene({ image: 'A' }))).toBe('secret123');
  });

  it('rejoue les gestes un par un, plus vite quand beaucoup attendent', () => {
    const gestes = lireRecit({ gestes: [1, 2, 3].map((n) => ({ n, texte: `g${n}` })) }).gestes;
    expect(prochainAJouer(gestes, 1)?.n).toBe(2);
    expect(prochainAJouer(gestes, 3)).toBeNull();
    expect(delaiGeste(1)).toBeGreaterThan(delaiGeste(5));
    expect(delaiGeste(5)).toBeGreaterThan(delaiGeste(12));
    expect(initiales('Ada')).toBe('A');
    expect(initiales('Ada Lovelace')).toBe('AL');
  });

  it("une cellule plus ancienne garde l'image seule, sans fiche ni photo", async () => {
    const appels: string[] = [];
    const ancienne = async (chemin: string) => {
      appels.push(chemin);
      if (chemin.endsWith('/image')) return reponse(200, { image: 'IMG', type: 'image/png' });
      return reponse(404);
    };
    const sansScene = { vrai: false };
    expect((await chargerScene(ancienne, 'o1', sansScene))?.image).toBe('data:image/png;base64,IMG');
    expect(sansScene.vrai).toBe(true);
    await chargerScene(ancienne, 'o1', sansScene);
    expect(appels).toEqual([`${BASE}/o1/scene`, `${BASE}/o1/image`, `${BASE}/o1/image`]);
    await expect(chargerRecit(ancienne)).resolves.toEqual(RECIT_VIDE);
    await expect(chargerPhoto(ancienne, 'ada')).resolves.toBeNull();
  });

  it('la photo de l’agent arrive en JSON', async () => {
    const appel = async (chemin: string) =>
      chemin === `${BASE}/agent/ada/photo` ? reponse(200, { image: 'PNG', type: 'image/png' }) : reponse(404);
    await expect(chargerPhoto(appel, 'ada')).resolves.toBe('data:image/png;base64,PNG');
  });
});

describe('où travaille l’agent (mode hybride)', () => {
  it('lit le lieu dit par la cellule : PC, nuage, ou inconnu pour une cellule plus ancienne', async () => {

    expect(lireLieu({ lieu: 'nuage' })).toBe('nuage');
    expect(lireLieu({ lieu: 'pc' })).toBe('pc');
    expect(lireLieu({ lieu: 'ailleurs' })).toBe('');
    expect(lireLieu({})).toBe('');
    const appel = async () => reponse(200, { lieu: 'nuage', onglets: [{ id: 'o1', titre: 'W', adresse: 'https://w' }] });
    await expect(chargerOngletsEtLieu(appel)).resolves.toEqual({ lieu: 'nuage', onglets: [{ id: 'o1', titre: 'W', adresse: 'https://w' }] });
  });
});
