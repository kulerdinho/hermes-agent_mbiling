import { describe, expect, it } from "vitest";

import { lireChangements, lireExigences } from "./ProjetsPage";

describe("saisie du cahier des charges", () => {
  it("lit une exigence par ligne, numérotée ou non", () => {
    expect(lireExigences("E1 | Connexion | par mot de passe\n\nExport PDF")).toEqual([
      { numero: "E1", titre: "Connexion", texte: "par mot de passe" },
      { numero: "E2", titre: "Export PDF", texte: "" },
    ]);
  });

  it("lit les changements d'un amendement", () => {
    expect(lireChangements("+ E5 | Export PDF\n~ E2 | Connexion par SMS\n- E3")).toEqual([
      { action: "ajouter", numero: "E5", titre: "Export PDF" },
      { action: "modifier", numero: "E2", titre: "Connexion par SMS" },
      { action: "abandonner", numero: "E3" },
    ]);
  });
});
