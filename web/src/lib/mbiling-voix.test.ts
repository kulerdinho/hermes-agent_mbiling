import { describe, expect, it } from "vitest";

import { texteAPrononcer } from "./mbiling-voix";

describe("texteAPrononcer", () => {
  it("reads a markdown answer as plain sentences", () => {
    const md = "## Résultat\n\nVoici **le fichier** [rapport](https://x.test/r.pdf) :\n\n- `notes.txt`\n2. suite\n\n```bash\nls -la\n```\nFin.";
    expect(texteAPrononcer(md)).toBe("Résultat Voici le fichier rapport : notes.txt suite Fin.");
  });

  it("says nothing for an answer that is only code", () => {
    expect(texteAPrononcer("```\nx = 1\n```")).toBe("");
  });
});
