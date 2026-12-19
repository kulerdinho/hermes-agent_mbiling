// @vitest-environment jsdom
// Appel vocal : quand les réponses sont lues, et avec quelle voix (discussion simple ou groupe).

import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ecoutes: Array<(audio: Blob | null) => void> = [];
const lectures: Array<{ texte: string; profil: string; finir: () => void }> = [];

vi.mock("@/lib/mbiling-voix", () => ({
  Micro: {
    ouvrir: vi.fn(async () => ({
      ecouter: () => new Promise<Blob | null>((r) => ecoutes.push(r)),
      niveau: () => 0,
      fermer: () => undefined,
      abandonner: () => undefined,
      arreter: () => undefined,
    })),
  },
  lireReglagesVoix: async () => ({
    seuilSilence: 200,
    dureeSilence: 3,
    dureeMax: 120,
    interruption: false,
    multiplicateurInterruption: 3,
    graceInterruption: 0.5,
  }),
  messageErreurMicro: (e: unknown) => String(e),
  transcrire: async () => "bonjour",
  texteAPrononcer: (t: string) => t,
  prononcer: (texte: string, profil: string) => {
    let finir: () => void = () => undefined;
    const fin = new Promise<void>((r) => (finir = r));
    lectures.push({ texte, profil, finir });
    return { fin, couper: () => finir() };
  },
}));

import { AppelVocal, type Reponse } from "./AppelVocal";

interface Commandes {
  occupe: (v: boolean) => void;
  reponses: (r: Reponse[]) => void;
}

function Banc({ lireAuFil, commandes }: { lireAuFil: boolean; commandes: Partial<Commandes> }) {
  const [occupe, setOccupe] = useState(false);
  const [reponses, setReponses] = useState<Reponse[]>([]);
  commandes.occupe = setOccupe;
  commandes.reponses = setReponses;
  return (
    <AppelVocal
      profil="default"
      envoyer={async () => setOccupe(true)}
      occupe={occupe}
      reponses={reponses}
      lireAuFil={lireAuFil}
      interrompreAgent={() => undefined}
      raccrocher={() => undefined}
    />
  );
}

const attendre = () => act(async () => new Promise<void>((r) => setTimeout(r, 0)));

let racine: Root;
let hote: HTMLDivElement;

beforeEach(() => {
  ecoutes.length = 0;
  lectures.length = 0;
  hote = document.createElement("div");
  document.body.appendChild(hote);
  racine = createRoot(hote);
});

afterEach(() => {
  act(() => racine.unmount());
  hote.remove();
});

async function parlerUneFois(lireAuFil: boolean): Promise<Commandes> {
  const commandes: Partial<Commandes> = {};
  await act(async () => racine.render(<Banc lireAuFil={lireAuFil} commandes={commandes} />));
  await attendre();
  expect(ecoutes).toHaveLength(1);
  await act(async () => ecoutes[0](new Blob(["x"])));
  await attendre();
  return commandes as Commandes;
}

const A: Reponse = { cle: "a", texte: "Assistant. Premier avis", profil: "assistant", nom: "Assistant" };
const B: Reponse = { cle: "b", texte: "Comptable. Second avis", profil: "comptable", nom: "Comptable" };

describe("AppelVocal en groupe (lecture au fil)", () => {
  it("lit chaque réponse dès qu'elle arrive, dans la voix de son agent, puis réécoute à la fin", async () => {
    const c = await parlerUneFois(true);

    await act(async () => c.reponses([A]));
    expect(lectures.map((l) => [l.texte, l.profil])).toEqual([["Assistant. Premier avis", "assistant"]]);
    expect(hote.textContent).toContain("Assistant répond");

    // Une deuxième réponse arrive pendant la lecture : elle attend son tour.
    await act(async () => c.reponses([A, B]));
    expect(lectures).toHaveLength(1);
    await act(async () => lectures[0].finir());
    await attendre();
    expect(lectures.map((l) => l.profil)).toEqual(["assistant", "comptable"]);

    // Les agents discutent encore : pas de nouvelle écoute.
    await act(async () => lectures[1].finir());
    await attendre();
    expect(ecoutes).toHaveLength(1);

    // La discussion se termine : le micro écoute de nouveau.
    await act(async () => c.occupe(false));
    await attendre();
    expect(ecoutes).toHaveLength(2);
  });
});

describe("AppelVocal en discussion simple", () => {
  it("attend la fin du tour avant de lire la réponse, avec la voix de l'appel", async () => {
    const c = await parlerUneFois(false);

    await act(async () => c.reponses([{ cle: "r", texte: "Réponse" }]));
    expect(lectures).toHaveLength(0);

    await act(async () => c.occupe(false));
    expect(lectures.map((l) => [l.texte, l.profil])).toEqual([["Réponse", "default"]]);

    await act(async () => lectures[0].finir());
    await attendre();
    expect(ecoutes).toHaveLength(2);
  });
});
