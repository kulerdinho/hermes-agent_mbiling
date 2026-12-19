// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const taches = (n: number, p: string) => Array.from({ length: n }, (_, i) => ({ id: `${p}${i + 1}`, title: `Tâche ${p}${i + 1}`, assignee: "default" }));

vi.mock("@/lib/mbiling-activite", () => ({
  ilYa: () => "dans 1 h",
  useActivite: () => ({
    statut: null,
    conversations: [],
    profils: [],
    notifications: [],
    planifiees: Array.from({ length: 7 }, (_, i) => ({
      id: `j${i + 1}`,
      name: `Planifiée ${i + 1}`,
      enabled: true,
      schedule_display: "chaque jour",
      next_run_at: new Date(Date.UTC(2027, 0, i + 1)).toISOString(),
    })),
    kanban: [
      { name: "running", tasks: taches(2, "R") },
      { name: "ready", tasks: taches(1, "P") },
      { name: "todo", tasks: taches(0, "T") },
      { name: "blocked", tasks: taches(4, "B") },
    ],
  }),
}));
vi.mock("@/components/EcranNavigateurPC", () => ({
  EcranNavigateurPC: ({ titre }: { titre?: string }) => <section data-testid="ecran">{titre}</section>,
}));
vi.mock("@/components/mbiling/Consommation", () => ({ Consommation: () => null }));
vi.mock("@/components/mbiling/Coquille", () => ({ ListeNotifications: () => null }));

import DashboardPage from "./DashboardPage";

let root: Root;
let conteneur: HTMLDivElement;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const navigation = (libelle: string) => conteneur.querySelector<HTMLElement>(`nav[aria-label="${libelle}"]`)!;
const suivant = (libelle: string) => [...navigation(libelle).querySelectorAll("button")].find((b) => b.textContent?.includes("Suivant"))!;

beforeEach(() => {
  conteneur = document.createElement("div");
  document.body.appendChild(conteneur);
  root = createRoot(conteneur);
  act(() =>
    root.render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    ),
  );
});

afterEach(() => {
  act(() => root.unmount());
  conteneur.remove();
});

it("montre l'écran de l'agent à la place des conversations récentes", () => {
  expect(conteneur.querySelector("[data-testid=ecran]")?.textContent).toBe("Écran de l'agent");
  expect(conteneur.textContent).not.toContain("Conversations récentes");
});

it("pagine les tâches des agents en gardant les groupes par colonne", () => {
  expect(conteneur.textContent).toContain("En cours · 2");
  expect(conteneur.textContent).toContain("Bloquées · 4");
  expect(conteneur.textContent).toContain("Tâche B2");
  expect(conteneur.textContent).not.toContain("Tâche B3");
  expect(navigation("Pages des tâches des agents").textContent).toContain("Page 1 / 2");
  act(() => suivant("Pages des tâches des agents").click());
  expect(conteneur.textContent).toContain("Tâche B3");
  expect(conteneur.textContent).not.toContain("Tâche R1");
  expect(conteneur.textContent).not.toContain("En cours · 2");
});

it("pagine les tâches planifiées, de la plus proche à la plus lointaine", () => {
  expect(conteneur.textContent).toContain("Planifiée 5");
  expect(conteneur.textContent).not.toContain("Planifiée 6");
  act(() => suivant("Pages des tâches planifiées").click());
  expect(conteneur.textContent).toContain("Planifiée 7");
  expect(conteneur.textContent).not.toContain("Planifiée 1");
});
