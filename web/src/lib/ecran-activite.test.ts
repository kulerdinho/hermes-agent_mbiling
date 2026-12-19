import { describe, expect, it } from "vitest";

import { ACTIVITE_NULLE, fenetreVisible, lireActivite } from "./ecran-activite";

describe("activité du navigateur du PC", () => {
  it("lit la réponse de la cellule", () => {
    expect(lireActivite({ actif: true, vue: true, flottant: true, debut: 12 })).toEqual({ actif: true, flottant: true, debut: 12 });
    expect(lireActivite({ actif: true, vue: false, flottant: true, debut: 12 }).actif).toBe(false);
    expect(lireActivite({ actif: true, flottant: false, debut: null })).toEqual({ actif: true, flottant: false, debut: null });
    expect(lireActivite(null)).toEqual(ACTIVITE_NULLE);
    expect(lireActivite("<html>")).toEqual(ACTIVITE_NULLE);
  });

  it("montre la fenêtre partout sauf là où l'écran est déjà affiché, et pas après fermeture", () => {
    const active = { actif: true, flottant: true, debut: 100 };
    expect(fenetreVisible(active, null, "/chat")).toBe(true);
    expect(fenetreVisible(active, null, "/controle")).toBe(false);
    expect(fenetreVisible(active, null, "/controle/")).toBe(false);
    expect(fenetreVisible(active, null, "/")).toBe(false);
    expect(fenetreVisible(active, 100, "/chat")).toBe(false);
    expect(fenetreVisible({ ...active, debut: 200 }, 100, "/chat")).toBe(true);
    expect(fenetreVisible({ ...active, flottant: false }, null, "/chat")).toBe(false);
    expect(fenetreVisible(ACTIVITE_NULLE, null, "/chat")).toBe(false);
  });
});
