// @vitest-environment jsdom
// Menu de gauche : « Productivité » regroupe Tâches et Tâches planifiées, comme Chat regroupe ses pages.

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/themes", () => ({ useTheme: () => ({ themeName: "mbiling", setTheme: vi.fn() }) }));
vi.mock("./ParametresCompte", () => ({ BoutonCompte: () => null, FenetreParametres: () => null, PiedCompte: () => null }));
vi.mock("./Recherche", () => ({ Recherche: () => null }));

import { MENU_BAS, Rail, entreesAplaties, groupesMenu } from "./Coquille";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Mémoire du navigateur simulée (le choix « menu déplié » y est lu).
const memoire = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => memoire.get(k) ?? null,
  setItem: (k: string, v: string) => void memoire.set(k, String(v)),
  removeItem: (k: string) => void memoire.delete(k),
  clear: () => memoire.clear(),
});

let racine: Root | null = null;
let hote: HTMLDivElement | null = null;

afterEach(() => {
  act(() => racine?.unmount());
  hote?.remove();
  localStorage.clear();
});

function afficher(chemin: string) {
  localStorage.setItem("mbiling-menu-deplie", "1");
  hote = document.createElement("div");
  document.body.appendChild(hote);
  racine = createRoot(hote);
  act(() =>
    racine!.render(
      <MemoryRouter initialEntries={[chemin]}>
        <Rail groupes={groupesMenu({ kanban: true, consommation: false })} />
      </MemoryRouter>,
    ),
  );
  return hote;
}

describe("menu Productivité", () => {
  it("regroupe Tâches et Tâches planifiées sous Productivité", () => {
    const premier = groupesMenu({ kanban: true, consommation: false })[0];
    const productivite = premier.find((e) => e.libelle === "Productivité");
    expect(productivite?.enfants?.map((e) => [e.libelle, e.chemin])).toEqual([
      ["Tâches", "/kanban"],
      ["Tâches planifiées", "/cron"],
    ]);
    expect(premier.map((e) => e.libelle)).toEqual(["Tableau de bord", "Centre de contrôle", "Chat", "Productivité"]);
    // Recherche et menu mobile : les deux pages restent joignables.
    expect(entreesAplaties([premier]).map((e) => e.chemin)).toEqual(["/", "/controle", "/chat", "/chat/groupes", "/sessions", "/kanban", "/cron"]);
  });

  it("sans tableau des tâches, Productivité ne garde que les tâches planifiées", () => {
    const productivite = groupesMenu({ kanban: false, consommation: false })[0].find((e) => e.libelle === "Productivité");
    expect(productivite?.chemin).toBe("/cron");
    expect(productivite?.enfants?.map((e) => e.libelle)).toEqual(["Tâches planifiées"]);
  });

  it("s'ouvre sur une page de tâches et se replie au chevron, comme Chat", () => {
    const page = afficher("/cron");
    const liens = () => [...page.querySelectorAll("a")].map((a) => a.textContent?.trim());
    expect(liens()).toContain("Productivité");
    expect(liens()).toEqual(expect.arrayContaining(["Tâches", "Tâches planifiées"]));
    expect(liens()).not.toContain("Groupes"); // Chat reste replié
    const chevron = page.querySelector<HTMLButtonElement>('button[aria-label="Replier Productivité"]')!;
    act(() => chevron.click());
    expect(liens()).not.toContain("Tâches planifiées");
    expect(page.querySelector('button[aria-label="Déplier Productivité"]')).not.toBeNull();
  });
});

describe("menu du bas", () => {
  it("place Vault juste après Clés et secrets", () => {
    expect(MENU_BAS.map((e) => e.chemin)).toEqual(["/env", "/vault", "/system", "/config"]);
    expect(MENU_BAS[1].libelle).toBe("Vault");
  });
});
