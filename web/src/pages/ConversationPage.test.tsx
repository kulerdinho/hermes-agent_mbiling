// @vitest-environment jsdom
// Discussion avec l'agent : le travail se termine visiblement (plus de roue qui tourne), les
// messages écrits pendant le travail attendent leur tour, et l'on peut répondre à un message.

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Gestionnaire = (ev: { session_id?: string; payload?: Record<string, unknown> }) => void;

/** A stand-in for the agent's connection: records requests, lets the test play the agent's events. */
const faux = vi.hoisted(() => ({
  gestionnaires: new Map<string, Gestionnaire[]>(),
  requetes: [] as Array<{ methode: string; params: Record<string, unknown> }>,
}));

vi.mock("@/lib/gatewayClient", () => ({
  GatewayClient: class {
    on(nom: string, f: Gestionnaire) {
      faux.gestionnaires.set(nom, [...(faux.gestionnaires.get(nom) ?? []), f]);
      return () => faux.gestionnaires.set(nom, (faux.gestionnaires.get(nom) ?? []).filter((g) => g !== f));
    }
    onRequest() {
      return () => undefined;
    }
    // The link state, for the automatic reconnection: open as soon as connect() is called.
    connectionState = "idle";
    private etats: Array<(etat: string) => void> = [];
    onState(f: (etat: string) => void) {
      this.etats.push(f);
      return () => (this.etats = this.etats.filter((g) => g !== f));
    }
    async connect() {
      this.connectionState = "open";
      this.etats.forEach((f) => f("open"));
    }
    close() {}
    async request(methode: string, params: Record<string, unknown> = {}) {
      faux.requetes.push({ methode, params });
      if (methode === "session.create") return { session_id: "s1", stored_session_id: "st1" };
      return {};
    }
  },
}));

vi.mock("@/lib/api", () => ({
  api: {
    getSessions: vi.fn(async () => ({ sessions: [] })),
    getModelInfo: vi.fn(async () => ({ model: "test/modele" })),
    getProfiles: vi.fn(async () => ({ profiles: [] })),
  },
}));

vi.mock("@/lib/mbiling-voix", () => ({ voixDisponible: () => false }));
vi.mock("@/components/Markdown", () => ({ Markdown: ({ content }: { content: string }) => <div>{content}</div> }));

import ConversationPage from "./ConversationPage";

let container: HTMLDivElement;
let root: Root;

const emettre = async (nom: string, payload?: Record<string, unknown>) =>
  act(async () => (faux.gestionnaires.get(nom) ?? []).forEach((f) => f({ session_id: "s1", payload })));

const saisir = async (texte: string) => {
  const zone = container.querySelector("textarea")!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    setter.call(zone, texte);
    zone.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    zone.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
};

const envois = () => faux.requetes.filter((r) => r.methode === "prompt.submit").map((r) => r.params);
const roueVisible = () => container.querySelector('[role="status"]') !== null || container.querySelector(".animate-spin") !== null;

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollIntoView = vi.fn(); // not implemented by jsdom
  faux.gestionnaires.clear();
  faux.requetes.length = 0;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      <MemoryRouter>
        <ConversationPage />
      </MemoryRouter>,
    ),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("ConversationPage", () => {
  it("arrête la roue quand l'agent a fini, même après un outil", async () => {
    await saisir("Vérifie le site");
    await emettre("message.start");
    await emettre("tool.start", { tool_id: "1", name: "browser_exec", preview: "en-têtes" });
    await emettre("tool.complete", { tool_id: "1", duration_s: 32 });
    await emettre("message.delta", { text: "Voici ce que j'ai vu." });
    expect(container.textContent).toContain("Voici ce que j'ai vu.");
    await emettre("message.complete", { text: "Voici ce que j'ai vu." });

    expect(roueVisible()).toBe(false);
    expect(container.querySelector('[aria-label="Arrêter"]')).toBeNull();
  });

  it("garde les messages écrits pendant le travail et les envoie un par un, sans interrompre", async () => {
    await saisir("Première tâche");
    await emettre("message.start");
    await saisir("Deuxième tâche");
    await saisir("Troisième tâche");

    expect(envois().map((p) => p.text)).toEqual(["Première tâche"]);
    expect(faux.requetes.some((r) => r.methode === "session.interrupt")).toBe(false);
    expect(container.textContent).toContain("2 messages en attente");

    await emettre("message.complete", { text: "Fait." });
    expect(envois().map((p) => p.text)).toEqual(["Première tâche", "Deuxième tâche"]);
    expect(envois()[1].queued).toBe(true);
    expect(container.textContent).toContain("1 message en attente");

    await emettre("message.start");
    await emettre("message.complete", { text: "Fait aussi." });
    expect(envois().map((p) => p.text)).toEqual(["Première tâche", "Deuxième tâche", "Troisième tâche"]);
    expect(container.textContent).not.toContain("en attente");
  });

  it("Arrêter remet les messages en attente dans la saisie", async () => {
    await saisir("Longue tâche");
    await emettre("message.start");
    await saisir("Suite à faire");
    await act(async () => (container.querySelector('[aria-label="Arrêter"]') as HTMLButtonElement).click());

    expect(faux.requetes.some((r) => r.methode === "session.interrupt")).toBe(true);
    expect(container.querySelector("textarea")!.value).toBe("Suite à faire");
    await emettre("message.complete", { text: "" });
    expect(envois().map((p) => p.text)).toEqual(["Longue tâche"]);
  });

  it("répond à un message de l'agent en le citant", async () => {
    await saisir("Bonjour");
    await emettre("message.start");
    await emettre("message.delta", { text: "Je peux auditer le site." });
    await emettre("message.complete", { text: "Je peux auditer le site." });

    const boutons = container.querySelectorAll('[aria-label="Répondre"]');
    expect(boutons.length).toBe(1);
    expect(container.querySelectorAll('[aria-label="Copier"]').length).toBe(2);
    await act(async () => (boutons[0] as HTMLButtonElement).click());
    expect(container.textContent).toContain("Réponse à Agent principal");

    await saisir("Vas-y");
    expect(envois()[1].text).toBe("> Je peux auditer le site.\n\nVas-y");
    expect(container.textContent).not.toContain("> Je peux");
    expect(container.textContent).toContain("Vas-y");
  });
});
