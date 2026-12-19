import { describe, expect, it } from "vitest";

import { lireMission, remplir } from "./accueil";

describe("remplir", () => {
  it("remplace les repères connus et garde les autres", () => {
    expect(remplir("{agent} aide {organisation} ({inconnu})", { agent: "Directeur", organisation: "Kule SA" })).toBe(
      "Directeur aide Kule SA ({inconnu})",
    );
  });
});

describe("lireMission", () => {
  const bloc = '```mission\n{"mission":"Vendre du café","taches":[{"titre":"Lister les clients"},{"x":1}],"agents":[{"nom":"Vendeur","role":"Ventes"}]}\n```';

  it("sans bloc, tout le texte est visible", () => {
    expect(lireMission("Bonjour, que faites-vous ?")).toEqual({ visible: "Bonjour, que faites-vous ?", mission: null });
  });

  it("cache le bloc et lit la mission", () => {
    const r = lireMission(`Merci, je résume.\n\n${bloc}`);
    expect(r.visible).toBe("Merci, je résume.");
    expect(r.mission).toEqual({
      mission: "Vendre du café",
      taches: [{ titre: "Lister les clients" }],
      agents: [{ nom: "Vendeur", role: "Ventes" }],
    });
  });

  it("un bloc encore en cours d'écriture est caché sans être lu", () => {
    const r = lireMission('Merci.\n```mission\n{"mission":"Ven');
    expect(r).toEqual({ visible: "Merci.", mission: null });
  });

  it("un bloc illisible ou sans mission ne déclenche rien", () => {
    expect(lireMission("```mission\npas du json\n```").mission).toBeNull();
    expect(lireMission('```mission\n{"mission":""}\n```').mission).toBeNull();
  });
});
