// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const garde = vi.hoisted(() => ({ valeur: { charge: true, actif: true, fait: true, rappel: true, agent: "Alter", textes: {} as Record<string, string> } }));
vi.mock("@/lib/accueil", async (original) => ({
  ...(await original<typeof import("@/lib/accueil")>()),
  useGardeAccueil: () => garde.valeur,
}));

import { RappelAgent } from "./RappelAgent";

let root: Root;
let conteneur: HTMLDivElement;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Ici() {
  const l = useLocation();
  return <p data-ici>{l.pathname + l.search}</p>;
}

beforeEach(() => {
  conteneur = document.createElement("div");
  document.body.append(conteneur);
  root = createRoot(conteneur);
});
afterEach(async () => {
  await act(async () => root.unmount());
  conteneur.remove();
});

const rendre = async () =>
  act(async () => {
    root.render(
      <MemoryRouter initialEntries={["/"]}>
        <RappelAgent />
        <Routes><Route path="*" element={<Ici />} /></Routes>
      </MemoryRouter>,
    );
  });

it("montre le rappel réglé dans Management et mène à la fiche de l'agent principal", async () => {
  garde.valeur = { ...garde.valeur, rappel: true, textes: { rappel_titre: "Complétez {agent}", rappel_texte: "Ajoutez sa photo.", rappel_bouton: "Ouvrir {agent} →" } };
  await rendre();
  expect(conteneur.querySelector(".rappel-agent")).not.toBeNull();
  expect(conteneur.textContent).toContain("Complétez Alter");
  expect(conteneur.textContent).toContain("Ajoutez sa photo.");
  await act(async () => {
    [...conteneur.querySelectorAll("button")].find((b) => b.textContent === "Ouvrir Alter →")!.click();
  });
  expect(conteneur.querySelector("[data-ici]")?.textContent).toBe("/profiles/default?onglet=qui");
});

it("sans rappel (déjà vu, ou coupé dans Management), rien n'apparaît", async () => {
  garde.valeur = { ...garde.valeur, rappel: false };
  await rendre();
  expect(conteneur.querySelector(".rappel-agent")).toBeNull();
});
