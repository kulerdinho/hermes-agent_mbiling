import { describe, expect, it } from "vitest";

import { delaiGeste, dureeTravail, type Geste, initiales, lireRecit, lireScene, positionCurseur, prochainAJouer, valeurVisible } from "./ecran-scene";

const geste = (g: Partial<Geste>): Geste => ({ n: 1, t: 0, genre: "agir", texte: "", etat: "en_cours", ...g });
const scene = { image: "data:x", largeur: 1000, hauteur: 500, champ: { x: 100, y: 200, l: 300, h: 40, secret: false } };

describe("écran de l'agent : récit et curseur", () => {
  it("lit le récit de la cellule et ignore ce qui est mal formé", () => {
    const r = lireRecit({ actif: true, vue: true, debut: 5, profil: "ada", gestes: [
      { n: 1, t: 2, genre: "cliquer", texte: "Je clique", x: 10, y: 20, etat: "fait" },
      { n: "x", texte: "?" },
      { n: 2, genre: "inconnu", texte: "Je fais autre chose" },
    ] });
    expect(r.profil).toBe("ada");
    expect(r.agent).toBeNull();
    expect(lireRecit({ agent: { nom: "Ada", role: "Recherche", photo: true } }).agent).toEqual({ nom: "Ada", role: "Recherche", photo: true });
    expect(r.gestes.map((g) => [g.n, g.genre, g.etat])).toEqual([[1, "cliquer", "fait"], [2, "agir", "en_cours"]]);
    expect(lireRecit({ actif: true, vue: false }).actif).toBe(false);
    expect(lireRecit(null).gestes).toEqual([]);
  });

  it("lit la scène et refuse une réponse sans image", () => {
    expect(lireScene({ image: "QUJD", largeur: 800, hauteur: 600, champ: null })).toEqual({
      image: "data:image/jpeg;base64,QUJD", largeur: 800, hauteur: 600, champ: null });
    expect(lireScene({ largeur: 1 })).toBeNull();
  });

  it("place le curseur au point du clic, dans le champ où l'agent écrit, ou sur la barre d'adresse", () => {
    expect(positionCurseur(geste({ genre: "cliquer", x: 500, y: 250 }), scene)).toEqual({ zone: "page", x: 0.5, y: 0.5 });
    const ecrit = positionCurseur(geste({ genre: "ecrire", valeur: "bonjour" }), scene);
    expect(ecrit?.zone).toBe("page");
    expect(ecrit && "x" in ecrit && ecrit.x > 0.1 && ecrit.x < 0.4).toBe(true);
    expect(positionCurseur(geste({ genre: "ouvrir", adresse: "https://a.fr" }), scene)).toEqual({ zone: "adresse" });
    expect(positionCurseur(geste({ genre: "lire" }), scene)).toBeNull();
    expect(positionCurseur(geste({ genre: "cliquer", x: 5000, y: -9 }), scene)).toEqual({ zone: "page", x: 0.99, y: 0.01 });
    expect(positionCurseur(geste({ genre: "cliquer", x: 1, y: 1 }), { ...scene, largeur: null })).toBeNull();
  });

  it("ne montre jamais ce qui est tapé dans un mot de passe", () => {
    const g = geste({ genre: "ecrire", valeur: "S3cret" });
    expect(valeurVisible(g, scene)).toBe("S3cret");
    expect(valeurVisible(g, { ...scene, champ: { ...scene.champ, secret: true } })).toBe("••••••");
  });

  it("rejoue les gestes un par un, plus vite quand ils s'accumulent", () => {
    const liste = [geste({ n: 3 }), geste({ n: 4 }), geste({ n: 5 })];
    expect(prochainAJouer(liste, 3)?.n).toBe(4);
    expect(prochainAJouer(liste, 5)).toBeNull();
    expect(delaiGeste(1)).toBeGreaterThan(delaiGeste(5));
    expect(delaiGeste(5)).toBeGreaterThan(delaiGeste(20));
  });

  it("dit depuis quand l'agent travaille et forme ses initiales", () => {
    expect(dureeTravail(1000, 1030)).toBe("à l'instant");
    expect(dureeTravail(1000, 1000 + 7 * 60)).toBe("depuis 7 min");
    expect(dureeTravail(1000, 1000 + 125 * 60)).toBe("depuis 2 h 05");
    expect(initiales("Ada Lovelace")).toBe("AL");
    expect(initiales("kule")).toBe("K");
  });
});
