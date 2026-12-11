// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Extension, ListeExtensions } from "@/lib/extensions";

const api = vi.hoisted(() => ({
  liste: vi.fn<() => Promise<ListeExtensions>>(),
  installer: vi.fn<(id: string) => Promise<Extension>>(),
  refuser: vi.fn<(id: string) => Promise<Extension>>(),
}));
vi.mock("@/lib/extensions", async (original) => ({
  ...(await original<typeof import("@/lib/extensions")>()),
  apiExtensions: api,
}));

import { PropositionExtensions } from "./PropositionExtensions";

let root: Root;
let conteneur: HTMLDivElement;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const piper: Extension = {
  id: "piper", libelle: "Voix hors ligne", description: "Sans service extérieur.", gratuit: true, etat: "demandee",
};
const exa: Extension = { id: "exa", libelle: "Recherche Exa", description: "", gratuit: false, etat: "disponible" };

beforeEach(() => {
  vi.useFakeTimers();
  conteneur = document.createElement("div");
  document.body.append(conteneur);
  root = createRoot(conteneur);
  api.liste.mockReset();
  api.installer.mockReset();
  api.refuser.mockReset();
});
afterEach(async () => {
  await act(async () => root.unmount());
  conteneur.remove();
  vi.useRealTimers();
});

const rendre = async () => act(async () => root.render(<PropositionExtensions />));
const bouton = (texte: string) =>
  [...conteneur.querySelectorAll("button")].find((b) => b.textContent === texte) as HTMLButtonElement;

it("propose l'extension demandée, l'installe et suit l'installation jusqu'au bout", async () => {
  api.liste.mockResolvedValue({ actif: true, extensions: [piper, exa] });
  await rendre();
  expect(conteneur.textContent).toContain("Voix hors ligne");
  expect(conteneur.textContent).toContain("Gratuit");
  expect(conteneur.textContent).toContain("Sans service extérieur.");
  expect(conteneur.textContent).not.toContain("Recherche Exa"); // pas demandée : pas de carte
  api.installer.mockResolvedValue({ ...piper, etat: "installation" });
  api.liste.mockResolvedValue({ actif: true, extensions: [{ ...piper, etat: "installation" }, exa] });
  await act(async () => bouton("Installer").click());
  expect(api.installer).toHaveBeenCalledWith("piper");
  expect(conteneur.textContent).toContain("Installation en cours");
  // Pendant l'installation, la carte se met à jour toutes les 3 secondes.
  api.liste.mockResolvedValue({ actif: true, extensions: [{ ...piper, etat: "installee" }, exa] });
  await act(async () => vi.advanceTimersByTime(3_100));
  expect(conteneur.textContent).toContain("C'est installé");
  await act(async () => bouton("OK").click());
  expect(conteneur.querySelector(".proposition-extension")).toBeNull();
});

it("« Non merci » refuse l'extension et la carte disparaît", async () => {
  api.liste.mockResolvedValue({ actif: true, extensions: [piper] });
  api.refuser.mockResolvedValue({ ...piper, etat: "refusee" });
  await rendre();
  await act(async () => bouton("Non merci").click());
  expect(api.refuser).toHaveBeenCalledWith("piper");
  expect(conteneur.querySelector(".proposition-extension")).toBeNull();
});

it("un échec d'installation est montré avec « Réessayer »", async () => {
  api.liste.mockResolvedValue({ actif: true, extensions: [piper] });
  api.installer.mockResolvedValue({ ...piper, etat: "echec", erreur: "réseau coupé" });
  await rendre();
  await act(async () => bouton("Installer").click());
  expect(conteneur.textContent).toContain("L'installation n'a pas abouti : réseau coupé");
  expect(bouton("Réessayer")).toBeTruthy();
});

it("une extension payante le dit, et hors d'un espace Mbiling rien n'apparaît", async () => {
  api.liste.mockResolvedValue({ actif: true, extensions: [{ ...exa, etat: "demandee" }] });
  await rendre();
  expect(conteneur.textContent).toContain("Payant");
  expect(conteneur.textContent).toContain("compte payant");
  await act(async () => root.unmount());
  root = createRoot(conteneur);
  api.liste.mockResolvedValue({ actif: false, extensions: [] });
  await rendre();
  expect(conteneur.querySelector(".proposition-extension")).toBeNull();
});
