// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ fetchJSON: vi.fn(), authedFetch: vi.fn() }));
vi.mock("@/lib/api", () => api);

import { EcranNavigateurPC } from "./EcranNavigateurPC";

let root: Root;
let conteneur: HTMLDivElement;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function afficher() {
  await act(async () => {
    root.render(<EcranNavigateurPC titre="Écran de l'agent" />);
  });
}

const boutons = () => [...conteneur.querySelectorAll("button")].map((b) => b.textContent);

beforeEach(() => {
  conteneur = document.createElement("div");
  document.body.appendChild(conteneur);
  root = createRoot(conteneur);
  api.fetchJSON.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  conteneur.remove();
});

it("explique quoi faire quand aucun PC n'est relié, sans l'erreur technique ni les boutons", async () => {
  api.fetchJSON.mockRejectedValue(new Error("navigateur du PC injoignable (HTTP Error 503: Service Unavailable)"));
  await afficher();
  expect(conteneur.textContent).toContain("Aucun PC relié pour l'instant.");
  expect(conteneur.textContent).not.toContain("HTTP Error 503");
  expect(conteneur.querySelector("a[href='/telecharger']")?.textContent).toContain("Télécharger Mbiling Desktop");
  expect(boutons()).not.toContain(" Prendre la main");
  expect(conteneur.textContent).not.toContain("Figer");
});

it("dit que le PC est relié quand l'agent n'a encore ouvert aucune page", async () => {
  api.fetchJSON.mockResolvedValue({ onglets: [] });
  await afficher();
  expect(conteneur.textContent).toContain("Votre PC est relié");
  expect(conteneur.textContent).not.toContain("Aucun PC relié");
});
