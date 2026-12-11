// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const appels = vi.hoisted(() => ({ fetchJSON: vi.fn() }));
const alter = {
  name: "default", path: "/opt/data", is_default: true, model: "mbiling-rapide", provider: "custom", has_env: true,
  skill_count: 0, gateway_running: true, description: "CEO", display_name: "Alter", has_alias: false,
};
vi.mock("@/lib/api", () => ({
  api: {
    getProfiles: () => Promise.resolve({ profiles: [alter] }),
    getSessions: () => Promise.resolve({ sessions: [], total: 0, limit: 5, offset: 0 }),
    getSkills: () => Promise.resolve([]),
    getModelOptions: () => Promise.resolve({ providers: [] }),
  },
  fetchJSON: appels.fetchJSON,
  MBILING_BASE_PATH: "",
}));
vi.mock("@/components/Markdown", () => ({ Markdown: ({ content }: { content: string }) => <div data-md>{content}</div> }));
const rappel = vi.hoisted(() => vi.fn());
vi.mock("@/lib/accueil", async (original) => ({
  ...(await original<typeof import("@/lib/accueil")>()),
  marquerRappelVu: rappel,
}));

import AgentPage from "./AgentPage";

const fichiers = [
  { cle: "identite", fichier: "IDENTITY.md", titre: "Identité", taille: 0, limite: 8000, modifie_le: null, modele: true },
  { cle: "ame", fichier: "SOUL.md", titre: "Personnalité", taille: 16, limite: 20000, modifie_le: 1, modele: false },
  { cle: "regles", fichier: "AGENTS.md", titre: "Règles de travail", taille: 0, limite: 20000, modifie_le: null, modele: true },
  { cle: "outils", fichier: "TOOLS.md", titre: "Ses outils", taille: 0, limite: 12000, modifie_le: null, modele: false },
  { cle: "utilisateur", fichier: "USER.md", titre: "Ce qu'il sait de vous", taille: 0, limite: 1375, modifie_le: null, modele: false },
  { cle: "memoire", fichier: "MEMORY.md", titre: "Sa mémoire", taille: 0, limite: 2200, modifie_le: null, modele: false },
  { cle: "routine", fichier: "HEARTBEAT.md", titre: "Routine régulière", taille: 0, limite: 8000, modifie_le: null, modele: true },
  { cle: "demarrage", fichier: "BOOT.md", titre: "Au démarrage de l'espace", taille: 0, limite: 8000, modifie_le: null, modele: true },
  { cle: "premiere_rencontre", fichier: "BOOTSTRAP.md", titre: "Première rencontre", taille: 0, limite: 8000, modifie_le: null, modele: true },
];
const contenus: Record<string, string> = { ame: "Dirige l'équipe.", identite: "", utilisateur: "Kule.\n§\nFrançais." };

let root: Root;
let conteneur: HTMLDivElement;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  appels.fetchJSON.mockImplementation((url: string, init?: RequestInit) => {
    const fichier = url.match(/^\/api\/profiles\/default\/fichiers\/([a-z_]+)$/);
    if (fichier && init?.method === "PUT") {
      const contenu = (JSON.parse(String(init.body)) as { contenu: string }).contenu;
      contenus[fichier[1]] = contenu;
      return Promise.resolve({ ...fichiers.find((f) => f.cle === fichier[1]), contenu, taille: contenu.length, modifie_le: Date.now() / 1000 });
    }
    if (fichier) return Promise.resolve({ ...fichiers.find((f) => f.cle === fichier[1]), contenu: contenus[fichier[1]] ?? "" });
    if (url === "/api/profiles/default/fichiers/identite/modele") return Promise.resolve({ cle: "identite", contenu: "Tu es Alter." });
    if (url === "/api/profiles/default/fichiers") return Promise.resolve({ agent: "default", fichiers });
    if (url === "/api/profiles/default/fiche") {
      return Promise.resolve({ agent: "default", nom: "Alter", role: "CEO", instructions: "Dirige l'équipe.", photo: false });
    }
    if (url === "/api/profiles/default/routines" && init?.method === "PUT") {
      return Promise.resolve({ routine: { actif: true, frequence: "every 1h" }, demarrage: { actif: false }, premiere_rencontre: { faite: false } });
    }
    if (url === "/api/profiles/default/routines") {
      return Promise.resolve({
        routine: { actif: false, frequence: "every 1h" }, demarrage: { actif: false }, premiere_rencontre: { faite: true },
        frequences: [{ programme: "every 1h", libelle: "1 h" }, { programme: "0 9 * * *", libelle: "Chaque matin 9 h" }],
      });
    }
    if (url === "/api/equipe") {
      return Promise.resolve({ principal: "default", agents: [{ agent: "default", nom: "Alter", role: "CEO", responsable: null, photo: false }], proposes: [] });
    }
    return Promise.resolve({});
  });
  conteneur = document.createElement("div");
  document.body.append(conteneur);
  root = createRoot(conteneur);
});
afterEach(async () => {
  await act(async () => root.unmount());
  conteneur.remove();
});

const rendre = async (adresse: string) =>
  act(async () => {
    root.render(
      <MemoryRouter initialEntries={[adresse]}>
        <Routes>
          <Route path="/profiles/:nom" element={<AgentPage />} />
        </Routes>
      </MemoryRouter>,
    );
  });
const bouton = (texte: string) => {
  const tous = [...conteneur.querySelectorAll("button")];
  return (tous.find((b) => b.textContent?.trim() === texte) ?? tous.find((b) => b.textContent?.includes(texte)))!;
};
const cliquer = (el: HTMLElement) => act(async () => el.click());
const saisir = async (el: HTMLTextAreaElement, valeur: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, valeur);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });

it("la page de l'agent principal montre sa carte, ce qu'il manque, et arrête le rappel", async () => {
  await rendre("/profiles/default");
  expect(rappel).toHaveBeenCalled();
  expect(conteneur.querySelector(".eq-ident")?.textContent).toContain("Alter");
  expect(conteneur.textContent).toContain("mbiling-rapide");
  expect(conteneur.querySelector(".eq-anneau")?.textContent).toMatch(/\d+ %/);
  expect(conteneur.textContent).toContain("Routine régulière — compléter");
  // L'aperçu liste chaque fichier par son nom simple, avec le nom technique en petit.
  expect(conteneur.textContent).toContain("Personnalité");
  expect(conteneur.textContent).toContain("HEARTBEAT.md");
});

it("« Qui il est » : on écrit la personnalité, on remet le modèle Mbiling de l'identité, on enregistre", async () => {
  await rendre("/profiles/default?onglet=qui");
  const zone = conteneur.querySelector("textarea.eq-zone") as HTMLTextAreaElement;
  expect(zone.value).toBe("Dirige l'équipe.");
  await saisir(zone, "Priorité : la prospection.");
  await cliquer(bouton("Enregistrer") as HTMLButtonElement);
  expect(appels.fetchJSON).toHaveBeenCalledWith(
    "/api/profiles/default/fichiers/ame",
    expect.objectContaining({ method: "PUT", body: JSON.stringify({ contenu: "Priorité : la prospection." }) }),
  );

  await cliquer([...conteneur.querySelectorAll<HTMLButtonElement>(".eq-fc")].find((b) => b.textContent?.includes("Identité"))!);
  await cliquer(bouton("Remettre le modèle Mbiling"));
  expect((conteneur.querySelector("textarea.eq-zone") as HTMLTextAreaElement).value).toBe("Tu es Alter.");
  await cliquer([...conteneur.querySelectorAll<HTMLButtonElement>(".eq-modes button")].find((b) => b.textContent === "Aperçu")!);
  expect(conteneur.querySelector("[data-md]")?.textContent).toBe("Tu es Alter.");
});

it("« Ce qu'il sait » : un souvenir par ligne, au format de l'outil mémoire", async () => {
  await rendre("/profiles/default?onglet=sait");
  const souvenirs = [...conteneur.querySelectorAll<HTMLTextAreaElement>(".eq-souvenir textarea")];
  expect(souvenirs.map((s) => s.value)).toEqual(["Kule.", "Français."]);
  await saisir(souvenirs[1], "Préfère le français.");
  await cliquer(bouton("Enregistrer"));
  expect(appels.fetchJSON).toHaveBeenCalledWith(
    "/api/profiles/default/fichiers/utilisateur",
    expect.objectContaining({ body: JSON.stringify({ contenu: "Kule.\n§\nPréfère le français." }) }),
  );
});

it("« Routines » : on active la routine régulière d'un clic", async () => {
  await rendre("/profiles/default?onglet=routines");
  expect(conteneur.textContent).toContain("Chaque matin 9 h");
  expect(conteneur.textContent).toContain("Déjà faite · Rejouer");
  await cliquer(conteneur.querySelector('[aria-label="Activer la routine régulière"]') as HTMLButtonElement);
  expect(appels.fetchJSON).toHaveBeenCalledWith(
    "/api/profiles/default/routines",
    expect.objectContaining({ method: "PUT", body: JSON.stringify({ routine: { actif: true } }) }),
  );
  expect(conteneur.querySelector('[aria-label="Activer la routine régulière"]')?.getAttribute("aria-checked")).toBe("true");
});
