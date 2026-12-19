// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const appels = vi.hoisted(() => ({
  etat: vi.fn(),
  agent: vi.fn(),
  cerveau: vi.fn(),
  nommer: vi.fn(),
  noterEtape: vi.fn(),
  fiche: vi.fn(),
  organisation: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  api: { getAuthMe: () => Promise.resolve({ display_name: "Kule Mbili" }) },
  MBILING_BASE_PATH: "",
  // La garde de l'application relit l'état quand le parcours se termine.
  fetchJSON: () => Promise.resolve({ actif: true, fait: true }),
}));
vi.mock("@/lib/accueil", async (original) => {
  const vrai = await original<typeof import("@/lib/accueil")>();
  return {
    ...vrai,
    accueilApi: {
      ...vrai.accueilApi,
      etat: appels.etat,
      agent: appels.agent,
      cerveau: appels.cerveau,
      noterEtape: appels.noterEtape,
      fiche: appels.fiche,
    },
    lireOrganisation: appels.organisation,
    nommerOrganisation: appels.nommer,
  };
});
vi.mock("@/components/accueil/EntretienAgent", () => ({ EntretienAgent: () => <div>entretien</div> }));

import AccueilPage from "./AccueilPage";

const reglages = {
  actif: true,
  autre_api: true,
  textes: {
    organisation_titre: "Votre organisation",
    organisation_aide: "Bienvenue {utilisateur}",
    agent_titre: "Votre agent principal",
    agent_aide: "",
    cerveau_titre: "Son cerveau",
    cerveau_aide: "L'IA qui fait réfléchir {agent}",
    mbiling_libelle: "IA Mbiling",
    mbiling_aide: "Incluse",
    passer: "Passer pour l'instant",
  },
  agent: { nom: "Directeur", role: "CEO", roles: ["CEO", "Assistant"], instructions: "Dirige {organisation}." },
  modeles_mbiling: [],
  fournisseurs: [{ id: "openai", modes: ["abonnement", "api"] }, { id: "deepseek", modes: ["api"] }],
  entretien: { questions: 4, consigne: "Pose des questions à {utilisateur}." },
  mise_en_place: { creer_taches: true },
};

// Mémoire du navigateur simulée (le brouillon du parcours y est gardé).
const memoire = new Map<string, string>();
const stockage = {
  getItem: (k: string) => memoire.get(k) ?? null,
  setItem: (k: string, v: string) => void memoire.set(k, String(v)),
  removeItem: (k: string) => void memoire.delete(k),
  clear: () => memoire.clear(),
};
vi.stubGlobal("localStorage", stockage);
Object.defineProperty(window, "localStorage", { value: stockage, configurable: true });

let root: Root;
let conteneur: HTMLDivElement;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bouton = (texte: string) => {
  const b = [...conteneur.querySelectorAll("button")].find((x) => x.textContent?.includes(texte));
  if (!b) throw new Error(`bouton absent : ${texte}`);
  return b;
};
const cliquer = async (el: HTMLElement) => {
  await act(async () => {
    el.click();
  });
};

beforeEach(() => {
  window.localStorage.clear();
  appels.etat.mockResolvedValue({ actif: true, fait: false, reglages, agent: { nom: "", role: "", photo: false } });
  appels.nommer.mockImplementation((nom: string) => Promise.resolve(nom));
  appels.agent.mockResolvedValue({ ok: true });
  appels.cerveau.mockResolvedValue({ ok: true, applique: true });
  appels.noterEtape.mockResolvedValue({ ok: true, etape: 2 });
  appels.fiche.mockResolvedValue({ agent: "default", nom: "Directeur", role: "CEO", instructions: "Dirige.", photo: false });
  appels.organisation.mockResolvedValue({ nom: "Espace de Kule", utilisateur: "Kule" });
  conteneur = document.createElement("div");
  document.body.append(conteneur);
  root = createRoot(conteneur);
});

afterEach(async () => {
  await act(async () => root.unmount());
  conteneur.remove();
});

it("mène de l'organisation au cerveau, avec l'IA Mbiling choisie par défaut", async () => {
  await act(async () => {
    root.render(<MemoryRouter initialEntries={["/accueil"]}><AccueilPage /></MemoryRouter>);
  });
  // Étape 1 : nom de l'organisation prérempli.
  expect(conteneur.textContent).toContain("Votre organisation");
  expect(conteneur.textContent).toContain("Bienvenue Kule");
  expect(conteneur.querySelector<HTMLInputElement>("input")?.value).toBe("Espace de Kule");
  await cliquer(bouton("Continuer"));
  expect(appels.nommer).toHaveBeenCalledWith("Espace de Kule");
  expect(appels.noterEtape).toHaveBeenCalledWith(2);

  // Étape 2 : agent principal proposé, Retour et Continuer sur la même ligne.
  expect(conteneur.textContent).toContain("Votre agent principal");
  expect(conteneur.querySelector<HTMLInputElement>("input:not([type=file])")?.value).toBe("Directeur");
  expect(conteneur.querySelector("textarea")?.value).toBe("Dirige Espace de Kule.");
  expect(bouton("Retour").parentElement).toBe(bouton("Continuer").parentElement);
  expect(conteneur.textContent).toContain("Ajouter une photo");
  await cliquer(bouton("Continuer"));
  expect(appels.agent).toHaveBeenCalledWith({ nom: "Directeur", role: "CEO", instructions: "Dirige Espace de Kule." });

  // Étape 3 : l'IA Mbiling d'abord, puis les fournisseurs proposés et « Autre API ».
  expect(conteneur.textContent).toContain("L'IA qui fait réfléchir Directeur");
  expect(conteneur.textContent).toContain("IA Mbiling");
  expect(conteneur.textContent).toContain("OpenAI GPT");
  expect(conteneur.textContent).toContain("DeepSeek");
  expect(conteneur.textContent).toContain("Autre API");
  expect(conteneur.textContent).not.toContain("Management");
  await cliquer(bouton("Continuer"));
  expect(appels.cerveau).toHaveBeenCalledWith({ mode: "mbiling", modele: "" });
  expect(conteneur.textContent).toContain("entretien");
});

it("une clé collée sur la tuile est vérifiée puis le modèle se choisit", async () => {
  window.localStorage.setItem("mbiling.accueil.brouillon", JSON.stringify({ etape: 3, organisation: "X", nom: "Directeur", role: "CEO" }));
  appels.cerveau.mockImplementation((c: Record<string, string>) =>
    Promise.resolve(c.modele ? { ok: true, applique: true } : { ok: true, applique: false, modeles: ["deepseek-chat", "deepseek-reasoner"] }),
  );
  await act(async () => {
    root.render(<MemoryRouter initialEntries={["/accueil"]}><AccueilPage /></MemoryRouter>);
  });
  await cliquer(bouton("DeepSeek"));
  expect(bouton("Continuer").disabled).toBe(true);
  const champ = conteneur.querySelector<HTMLInputElement>('input[type="password"]')!;
  await act(async () => {
    const poser = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    poser.call(champ, "sk-test");
    champ.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await cliquer(bouton("Vérifier"));
  expect(appels.cerveau).toHaveBeenCalledWith({ mode: "cle", fournisseur: "deepseek", cle: "sk-test" });
  expect(conteneur.textContent).toContain("Clé valide");
  await cliquer(bouton("deepseek-reasoner"));
  await cliquer(bouton("Continuer"));
  expect(appels.cerveau).toHaveBeenLastCalledWith({ mode: "cle", fournisseur: "deepseek", modele: "deepseek-reasoner" });
  // La clé n'est jamais gardée dans le brouillon.
  expect(window.localStorage.getItem("mbiling.accueil.brouillon")).not.toContain("sk-test");
});

const afficher = async () => {
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={["/accueil"]}>
        <Routes>
          <Route path="/accueil" element={<AccueilPage />} />
          <Route path="/" element={<div>tableau de bord</div>} />
        </Routes>
      </MemoryRouter>,
    );
  });
};
const revenirSurLOnglet = async () => {
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
};

it("un autre navigateur reprend à l'étape atteinte par l'espace, avec ce qui y a été saisi", async () => {
  // Navigateur neuf (aucun brouillon), mais l'organisation et l'agent ont été faits ailleurs.
  appels.etat.mockResolvedValue({ actif: true, fait: false, etape: 3, reglages, agent: { nom: "Awa", role: "Assistante", photo: false } });
  appels.organisation.mockResolvedValue({ nom: "Atelier Kule", utilisateur: "Kule" });
  appels.fiche.mockResolvedValue({ agent: "default", nom: "Awa", role: "Assistante", instructions: "Sois brève.", photo: false });
  await afficher();
  expect(conteneur.textContent).toContain("Étape 3 sur 4");
  expect(conteneur.textContent).toContain("L'IA qui fait réfléchir Awa");
  expect(conteneur.textContent).toContain("on reprend à l'étape 3");
  // « Retour » montre l'agent tel qu'il a été enregistré, pas l'agent proposé par défaut.
  await cliquer(bouton("Retour"));
  expect(conteneur.querySelector<HTMLInputElement>("input:not([type=file])")?.value).toBe("Awa");
  expect(conteneur.querySelector("textarea")?.value).toBe("Sois brève.");
});

it("une page restée ouverte avance quand le parcours progresse ailleurs, sans reculer après « Retour »", async () => {
  await afficher();
  expect(conteneur.textContent).toContain("Étape 1 sur 4");
  appels.etat.mockResolvedValue({ actif: true, fait: false, etape: 2, reglages, agent: { nom: "", role: "", photo: false } });
  await revenirSurLOnglet();
  expect(conteneur.textContent).toContain("Étape 2 sur 4");
  // L'utilisateur revient en arrière ici : la relecture suivante ne le renvoie pas de force à l'étape 2.
  await cliquer(bouton("Retour"));
  await revenirSurLOnglet();
  expect(conteneur.textContent).toContain("Étape 1 sur 4");
});

it("un parcours terminé dans un autre navigateur mène au tableau de bord", async () => {
  await afficher();
  appels.etat.mockResolvedValue({ actif: true, fait: true, etape: 4, reglages });
  await revenirSurLOnglet();
  expect(conteneur.textContent).toContain("tableau de bord");
  expect(window.localStorage.getItem("mbiling.accueil.brouillon")).toBeNull();
});
