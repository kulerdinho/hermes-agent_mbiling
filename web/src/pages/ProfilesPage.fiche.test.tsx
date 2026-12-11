// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const appels = vi.hoisted(() => ({ fetchJSON: vi.fn() }));
const alter = {
  name: "default", path: "/opt/data", is_default: true, model: null, provider: null, has_env: true,
  skill_count: 0, gateway_running: true, description: "CEO", display_name: "Alter", has_alias: false,
};
const liste = vi.hoisted(() => ({ profils: [] as unknown[] }));
const suivi = { ...alter, name: "suivi", is_default: false, description: "Suivi client", display_name: "FollowUp" };
vi.mock("@/lib/api", () => ({
  api: {
    getProfiles: () => Promise.resolve({ profiles: liste.profils }),
    getActiveProfile: () => Promise.resolve({ active: "default", current: "default" }),
  },
  fetchJSON: appels.fetchJSON,
  MBILING_BASE_PATH: "",
}));
vi.mock("@/contexts/usePageHeader", () => ({ usePageHeader: () => ({ setEnd: () => undefined }) }));
vi.mock("@/contexts/useProfileScope", () => ({ useProfileScope: () => ({ setProfile: () => undefined }) }));
const rappel = vi.hoisted(() => vi.fn());
vi.mock("@/lib/accueil", async (original) => ({
  ...(await original<typeof import("@/lib/accueil")>()),
  marquerRappelVu: rappel,
}));

import ProfilesPage from "./ProfilesPage";

Object.defineProperty(window, "matchMedia", {
  configurable: true,
  value: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }),
});
const stockage = new Map<string, string>();
Object.defineProperty(window, "localStorage", {
  configurable: true,
  value: {
    getItem: (k: string) => stockage.get(k) ?? null,
    setItem: (k: string, v: string) => void stockage.set(k, v),
    removeItem: (k: string) => void stockage.delete(k),
    clear: () => stockage.clear(),
  },
});
let root: Root;
let conteneur: HTMLDivElement;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  appels.fetchJSON.mockImplementation((url: string) => {
    if (url === "/api/equipe") {
      return Promise.resolve({
        principal: "default",
        agents: [
          { agent: "default", nom: "Alter", role: "CEO", responsable: null, photo: false },
          { agent: "suivi", nom: "FollowUp", role: "Suivi client", responsable: "default", photo: false },
        ],
        proposes: [{ nom: "Prospero", role: "Prospection" }],
      });
    }
    return Promise.resolve({});
  });
  stockage.clear();
  liste.profils = [alter, suivi];
  conteneur = document.createElement("div");
  document.body.append(conteneur);
  root = createRoot(conteneur);
});
afterEach(async () => {
  await act(async () => root.unmount());
  conteneur.remove();
});

function Ici() {
  const lieu = useLocation();
  return <p data-ici>{lieu.pathname + lieu.search}</p>;
}

const rendre = async (adresse: string) =>
  act(async () => {
    root.render(
      <MemoryRouter initialEntries={[adresse]}>
        <Routes>
          <Route path="/profiles" element={<ProfilesPage />} />
          <Route path="/profiles/:nom" element={<Ici />} />
        </Routes>
      </MemoryRouter>,
    );
  });

it("l'ancien lien du rappel mène à la page de l'agent principal", async () => {
  await rendre("/profiles?modifier=default");
  expect(conteneur.querySelector("[data-ici]")?.textContent).toBe("/profiles/default?onglet=qui");
});

it("deux agents : l'organigramme s'affiche, un clic sur une carte ouvre la page de l'agent", async () => {
  await rendre("/profiles");
  expect(conteneur.querySelector(".eq-orga")).not.toBeNull();
  expect(conteneur.textContent).toContain("Agent principal");
  expect(conteneur.textContent).toContain("Ajouter dans l'équipe");
  expect(conteneur.textContent).toContain("+ Prospero");
  await act(async () => {
    [...conteneur.querySelectorAll<HTMLButtonElement>(".eq-carte")].find((b) => b.textContent?.includes("FollowUp"))!.click();
  });
  expect(conteneur.querySelector("[data-ici]")?.textContent).toBe("/profiles/suivi");
});

it("un seul agent : l'organigramme s'affiche quand même, avec les agents proposés", async () => {
  liste.profils = [alter];
  await rendre("/profiles");
  expect(conteneur.querySelector(".eq-orga")).not.toBeNull();
  expect(conteneur.textContent).toContain("+ Prospero");
  expect(conteneur.textContent).toContain("Ajouter dans l'équipe");
});

it("la bascule « Liste » garde la liste de cartes et le choix est retenu", async () => {
  await rendre("/profiles");
  await act(async () => {
    [...conteneur.querySelectorAll("button")].find((b) => b.textContent === "Liste")!.click();
  });
  expect(conteneur.querySelector(".eq-orga")).toBeNull();
  expect(stockage.get("mbiling.agents.vue")).toBe("liste");
  expect([...conteneur.querySelectorAll("button")].some((b) => b.textContent?.includes("Modifier l'agent"))).toBe(true);
});
