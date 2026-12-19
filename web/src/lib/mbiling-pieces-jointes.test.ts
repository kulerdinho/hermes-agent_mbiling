// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { genrePiece, lireBase64, naturePiece, separerPieces, tailleLisible } from "./mbiling-pieces-jointes";

describe("pièces jointes", () => {
  it("classe les fichiers : image vue par l'agent, PDF, autre fichier", () => {
    expect(naturePiece({ type: "image/jpeg", name: "photo.jpg" })).toBe("image");
    expect(naturePiece({ type: "image/heic", name: "photo.heic" })).toBe("file");
    expect(naturePiece({ type: "application/pdf", name: "devis.pdf" })).toBe("pdf");
    expect(naturePiece({ type: "", name: "Devis.PDF" })).toBe("pdf");
    expect(naturePiece({ type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", name: "a.xlsx" })).toBe("file");
  });

  it("choisit l'icône selon le genre du fichier", () => {
    expect(genrePiece({ nom: "ventes.xlsx", nature: "file" })).toBe("tableur");
    expect(genrePiece({ nom: "clip.mp4", nature: "file", mime: "video/mp4" })).toBe("video");
    expect(genrePiece({ nom: "note.m4a", nature: "file" })).toBe("audio");
    expect(genrePiece({ nom: "rapport.pdf", nature: "pdf" })).toBe("pdf");
    expect(genrePiece({ nom: "archive.zip", nature: "file" })).toBe("fichier");
  });

  it("sépare les fichiers d'un message relu dans l'historique", () => {
    const { corps, pieces } = separerPieces(
      "Analyse ces chiffres\n@file:attachments/ventes.xlsx\n@file:`attachments/note vocale.m4a`\n@image:/home/u/.mbiling/images/photo.png",
    );
    expect(corps).toBe("Analyse ces chiffres");
    expect(pieces.map((p) => [p.nom, p.nature])).toEqual([
      ["ventes.xlsx", "file"],
      ["note vocale.m4a", "file"],
      ["photo.png", "image"],
    ]);
  });

  it("laisse intact un message sans fichier", () => {
    expect(separerPieces("Bonjour @agent")).toEqual({ corps: "Bonjour @agent", pieces: [] });
  });

  it("lit un fichier en base64 et affiche sa taille", async () => {
    const fichier = new File(["bonjour"], "a.txt", { type: "text/plain" });
    expect(await lireBase64(fichier)).toBe(btoa("bonjour"));
    expect(tailleLisible(830 * 1024)).toBe("830 Ko");
    expect(tailleLisible(2.5 * 1024 * 1024)).toBe("2,5 Mo");
  });
});
