// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const appels = vi.hoisted(() => ({ fetchJSON: vi.fn() }));
const alter = {
  name: "default", path: "/opt/data", is_default: true, model: null, provider: null, has_env: true,
  skill_count: 0, gateway_running: true, description: "CEO", display_name: "Alter", has_alias: false,
};
vi.mock("@/lib/api", () => ({
  api: {
    getProfiles: () => Promise.resolve({ profiles: [alter] }),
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
let root: Root;
let conteneur: HTMLDivElement;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  appels.fetchJSON.mockImplementation((url: string, init?: RequestInit) => {
    if (url === "/api/profiles/default/fiche" && init?.method === "PUT") {
      return Promise.resolve({ agent: "default", photo: false, ...JSON.parse(String(init.body)) });
    }
    if (url === "/api/profiles/default/fiche") {
      return Promise.resolve({ agent: "default", nom: "Alter", role: "CEO", instructions: "Dirige l'équipe.", photo: false });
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

const saisir = async (el: HTMLInputElement | HTMLTextAreaElement, valeur: string) =>
  act(async () => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, valeur);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });

it("le lien du rappel ouvre la fiche de l'agent principal, arrête le rappel, et tout s'y modifie", async () => {
  await act(async () => {
    root.render(<MemoryRouter initialEntries={["/profiles?modifier=default"]}><ProfilesPage /></MemoryRouter>);
  });
  const dialogue = document.querySelector('[role="dialog"]') as HTMLElement;
  expect(dialogue?.textContent).toContain("Modifier l'agent");
  expect(rappel).toHaveBeenCalledTimes(1);
  const [nom, role] = [...dialogue.querySelectorAll("input:not([type=file])")] as HTMLInputElement[];
  const instructions = dialogue.querySelector("textarea")!;
  expect(nom.value).toBe("Alter");
  expect(role.value).toBe("CEO");
  expect(instructions.value).toBe("Dirige l'équipe.");
  await saisir(role, "Directeur commercial");
  await saisir(instructions, "Priorité : la prospection.");
  await act(async () => {
    [...dialogue.querySelectorAll("button")].find((b) => b.textContent === "Enregistrer")!.click();
  });
  expect(appels.fetchJSON).toHaveBeenCalledWith("/api/profiles/default/fiche", expect.objectContaining({
    method: "PUT",
    body: JSON.stringify({ nom: "Alter", role: "Directeur commercial", instructions: "Priorité : la prospection." }),
  }));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  // Le bouton « Modifier l'agent » reste sur la carte pour y revenir quand on veut.
  expect([...conteneur.querySelectorAll("button")].some((b) => b.textContent?.includes("Modifier l'agent"))).toBe(true);
});
