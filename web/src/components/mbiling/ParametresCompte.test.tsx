// @vitest-environment jsdom
// Compte Mbiling : pied du menu de gauche (nom + offre), menu, et fenêtre « Paramètres du compte ».

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({
  api: {
    getAuthMe: vi.fn(async () => ({ user_id: "u", email: "awa@exemple.test", display_name: "Awa Diallo", org_id: "o",
                                    provider: "p", expires_at: 0 })),
    logout: vi.fn(),
  },
}));

import {
  FenetreParametres,
  PiedCompte,
  moisLisible,
  ouvrirParametres,
  prixPlan,
  rechargerCompte,
  valeurDroit,
  type CompteMbiling,
} from "./ParametresCompte";

const COMPTE: CompteMbiling = {
  nom: "Awa",
  organisation: { nom: "Espace d'Awa", membres: 2 },
  plan: { id: "solo", libelle: "Solo", prix: 15000, devise: "XOF", periode: "mois" },
  droits: [
    { cle: "utilisateurs_max", libelle: "Membres de l'équipe", type: "limite", unite: "", valeur: 3 },
    { cle: "etapes_max", libelle: "Étapes par demande", type: "limite", unite: "", valeur: 150 },
    { cle: "sous_agents_paralleles", libelle: "Sous-agents en parallèle", type: "limite", unite: "", valeur: null },
    { cle: "messageries", libelle: "Telegram, WhatsApp, Slack, Discord", type: "interrupteur", unite: "", valeur: false },
    { cle: "credits_ia_mois", libelle: "Crédits d'IA par mois", type: "quota", unite: "crédits", valeur: 5000 },
  ],
  abonnement: { etat: "essai", libelle: "Essai", echeance: 1_800_000_000, bloque: false },
  consommation: { credits: 1200, quota: 5000, pourcent: 24, atteint: false, mois: "2026-12" },
};

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url === "/mbiling/compte"
        ? new Response(JSON.stringify(COMPTE), { status: 200 })
        : new Response(JSON.stringify({ site: { contact_email: "contact@exemple.test" } }), { status: 200 }),
    ),
  );
  await rechargerCompte(true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      <MemoryRouter>
        <PiedCompte deplie />
        <FenetreParametres />
      </MemoryRouter>,
    ),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("mise en forme", () => {
  it("affiche le prix, les droits et le mois lisiblement", () => {
    expect(prixPlan(COMPTE.plan).replace(/\s/g, " ")).toMatch(/^15 000 F\s?CFA \/ mois$/);
    expect(prixPlan({ id: "x", libelle: "X", prix: 0 })).toBe("Gratuit");
    expect(prixPlan({ id: "x", libelle: "X", prix: null, prix_texte: "Sur devis" })).toBe("Sur devis");
    expect(valeurDroit(COMPTE.droits[2])).toBe("Illimité");
    expect(valeurDroit(COMPTE.droits[3])).toBe("Non inclus");
    expect(valeurDroit(COMPTE.droits[4]).replace(/\s/g, " ")).toBe("5 000 crédits par mois");
    expect(moisLisible("2026-12")).toEqual({ mois: "décembre 2026", renouvellement: "1er janvier" });
  });
});

describe("compte dans Mbiling Web", () => {
  it("montre le nom et l'offre en bas du menu, puis le menu du compte", async () => {
    const pied = document.querySelector<HTMLButtonElement>("[data-testid=pied-compte]")!;
    expect(pied.textContent).toContain("Awa Diallo");
    expect(pied.textContent).toContain("Offre Solo · Essai");
    await act(async () => pied.click());
    const menu = document.querySelector("[role=menu]")!;
    expect(menu.textContent).toContain("awa@exemple.test");
    expect(menu.textContent).toContain("Abonnement et facturation");
    expect(menu.textContent).toContain("Se déconnecter");
  });

  it("ouvre les Paramètres du compte sur Facturation puis Utilisation", async () => {
    await act(async () => ouvrirParametres("facturation"));
    const fenetre = document.querySelector("[role=dialog]")!;
    expect(fenetre.textContent).toContain("Offre Solo");
    expect(fenetre.textContent).toContain("Essai jusqu'au");
    expect(fenetre.textContent).toContain("Changer d'offre");
    expect(fenetre.textContent).toContain("contact@exemple.test");

    const utilisation = Array.from(fenetre.querySelectorAll("button")).find((b) => b.textContent === "Utilisation")!;
    await act(async () => utilisation.click());
    expect(fenetre.textContent).toContain("24 % utilisés");
    expect(fenetre.textContent).toContain("Étapes par demande");
    expect(document.querySelector("[role=progressbar]")?.getAttribute("aria-valuenow")).toBe("24");

    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(document.querySelector("[role=dialog]")).toBeNull();
  });
});
