// @vitest-environment jsdom
// Groupes : les fichiers joints (photo, PDF, Excel…) sont envoyés au groupe avec le message, et
// ceux d'un message du groupe se téléchargent.

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const faux = vi.hoisted(() => ({
  requetes: [] as Array<{ methode: string; params: Record<string, unknown> }>,
  journal: [] as Array<Record<string, unknown>>,
  televersements: 0,
}));

vi.mock("@/lib/gatewayClient", () => ({
  GatewayClient: class {
    connectionState = "open";
    async connect() {}
    close() {}
    async request(methode: string, params: Record<string, unknown> = {}) {
      faux.requetes.push({ methode, params });
      if (methode === "groups.list") {
        return { rooms: [{ room_id: "r1", name: "Équipe", members: [{ member_id: "a", profile: "a", handle: "a" }], updated_at: 0 }] };
      }
      if (methode === "groups.log") return { events: faux.journal.filter((e) => Number(e.seq) > Number(params.since_seq)), has_more: false };
      if (methode === "groups.attachment.upload") {
        faux.televersements += 1;
        const id = `att_${String(faux.televersements).padStart(32, "0")}`;
        return { attachment_id: id, kind: params.kind, name: params.name, mime: params.mime, size: 4, blob_id: "stockage" };
      }
      if (methode === "groups.attachment.download") return { data_base64: btoa("xlsx"), name: "ventes.xlsx", mime: "application/vnd.ms-excel" };
      return {};
    }
  },
}));

vi.mock("@/lib/api", () => ({ api: { getProfiles: vi.fn(async () => ({ profiles: [] })) } }));
vi.mock("@/lib/mbiling-voix", () => ({ voixDisponible: () => false }));
vi.mock("@/components/Markdown", () => ({ Markdown: ({ content }: { content: string }) => <div>{content}</div> }));

import GroupesPage from "./GroupesPage";

let container: HTMLDivElement;
let root: Root;

const attendre = () => act(async () => new Promise((r) => setTimeout(r, 0)));

const joindre = async (...fichiers: File[]) => {
  const entree = container.querySelector('[data-testid="choix-fichiers"]') as HTMLInputElement;
  Object.defineProperty(entree, "files", { value: fichiers, configurable: true });
  await act(async () => entree.dispatchEvent(new Event("change", { bubbles: true })));
  // Each file is uploaded in turn: wait until none is still uploading.
  await vi.waitFor(async () => {
    await attendre();
    expect(container.textContent).not.toContain("Envoi…");
  });
};

const envoyer = () => act(async () => (container.querySelector('[aria-label="Envoyer au groupe"]') as HTMLButtonElement).click());

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollIntoView = vi.fn();
  URL.createObjectURL = vi.fn(() => "blob:apercu");
  URL.revokeObjectURL = vi.fn();
  faux.requetes.length = 0;
  faux.journal.length = 0;
  faux.televersements = 0;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<GroupesPage />));
  await attendre();
  await act(async () => (Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("Équipe")) as HTMLButtonElement).click());
  await attendre();
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("GroupesPage, fichiers joints", () => {
  it("téléverse chaque fichier au groupe puis l'envoie avec le message, même sans texte", async () => {
    await joindre(new File(["pdf"], "devis.pdf", { type: "application/pdf" }), new File(["png"], "photo.png", { type: "image/png" }));

    const envois = faux.requetes.filter((r) => r.methode === "groups.attachment.upload").map((r) => r.params);
    expect(envois).toMatchObject([
      { room_id: "r1", kind: "pdf", name: "devis.pdf", mime: "application/pdf", data_base64: btoa("pdf") },
      { room_id: "r1", kind: "image", name: "photo.png", mime: "image/png", data_base64: btoa("png") },
    ]);
    expect(container.textContent).toContain("devis.pdf");

    await envoyer();
    const message = faux.requetes.find((r) => r.methode === "groups.send")!.params;
    const payload = message.payload as { text: string; attachments: Array<Record<string, unknown>> };
    expect(payload.text).toBe("");
    // Only the file's record leaves with the message, never the upload's storage details.
    expect(payload.attachments).toEqual([
      { attachment_id: `att_${"1".padStart(32, "0")}`, kind: "pdf", name: "devis.pdf", mime: "application/pdf", size: 4 },
      { attachment_id: `att_${"2".padStart(32, "0")}`, kind: "image", name: "photo.png", mime: "image/png", size: 4 },
    ]);
    expect(container.querySelector('[aria-label="Retirer devis.pdf"]')).toBeNull();
  });

  it("affiche les fichiers d'un message du groupe et les télécharge", async () => {
    faux.journal.push({
      seq: 1,
      event_id: "ev1",
      kind: "message.user",
      actor: { kind: "user", id: "moi" },
      payload: {
        text: "Voici les chiffres",
        thread_id: "ev1",
        attachments: [{ attachment_id: "att_x", kind: "file", name: "ventes.xlsx", mime: "application/vnd.ms-excel", size: 4 }],
      },
      created_at: 0,
    });
    await act(async () => new Promise((r) => setTimeout(r, 1600)));
    expect(container.textContent).toContain("ventes.xlsx");

    const clic = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    await act(async () => (container.querySelector('[aria-label="Télécharger ventes.xlsx"]') as HTMLButtonElement).click());
    await attendre();
    expect(faux.requetes.find((r) => r.methode === "groups.attachment.download")?.params).toEqual({
      room_id: "r1",
      event_id: "ev1",
      attachment_id: "att_x",
    });
    expect(clic).toHaveBeenCalled();
    clic.mockRestore();
  });
});
