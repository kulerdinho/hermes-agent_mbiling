// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const getProfiles = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({
  api: { getProfiles, getActiveProfile: () => Promise.resolve({ active: "default", current: "default" }) },
  fetchJSON: () => Promise.reject(new Error("espace en redémarrage")),
  MBILING_BASE_PATH: "",
}));
vi.mock("@/contexts/usePageHeader", () => ({ usePageHeader: () => ({ setEnd: () => undefined }) }));
vi.mock("@/contexts/useProfileScope", () => ({ useProfileScope: () => ({ setProfile: () => undefined }) }));

import ProfilesPage from "./ProfilesPage";

Object.defineProperty(window, "matchMedia", {
  configurable: true,
  value: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }),
});

let root: Root;
let conteneur: HTMLDivElement;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const alter = {
  name: "default", path: "/opt/data", is_default: true, model: null, provider: null, has_env: true,
  skill_count: 0, gateway_running: true, description: "CEO", display_name: "Alter", has_alias: false,
};

beforeEach(() => {
  vi.useFakeTimers();
  conteneur = document.createElement("div");
  document.body.append(conteneur);
  root = createRoot(conteneur);
});

afterEach(async () => {
  await act(async () => root.unmount());
  conteneur.remove();
  vi.useRealTimers();
});

it("un espace qui redémarre n'affiche pas « Aucun agent » et réessaie seul", async () => {
  getProfiles.mockRejectedValueOnce(new Error("502")).mockResolvedValue({ profiles: [alter] });
  await act(async () => {
    root.render(<MemoryRouter><ProfilesPage /></MemoryRouter>);
  });
  expect(conteneur.textContent).not.toContain("Aucun agent");
  expect(conteneur.textContent).toContain("n'ont pas pu être chargés");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2500);
  });
  expect(getProfiles).toHaveBeenCalledTimes(2);
  expect(conteneur.textContent).toContain("Alter");
  expect(conteneur.textContent).not.toContain("n'ont pas pu être chargés");
});
