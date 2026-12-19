// Discussion de Mbiling Web : la liaison avec l'agent se rouvre seule après une coupure.
import type { ConnectionState } from "@mbiling/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { garderRelie, type ClientReconnectable } from "./reconnexion-chat";

/** Client simulé : chaque `connect` réussit ou échoue selon `accepte`, comme une cellule en route ou arrêtée. */
class ClientSimule implements ClientReconnectable {
  accepte = true;
  appels = 0;
  private etat: ConnectionState = "idle";
  private abonnes = new Set<(s: ConnectionState) => void>();

  get connectionState() {
    return this.etat;
  }

  onState(handler: (s: ConnectionState) => void) {
    this.abonnes.add(handler);
    handler(this.etat);
    return () => this.abonnes.delete(handler);
  }

  async connect() {
    this.appels += 1;
    this.poser("connecting");
    if (!this.accepte) {
      this.poser("error");
      throw new Error("WebSocket connection failed (WebSocket error before open)");
    }
    this.poser("open");
  }

  /** La cellule redémarre : le serveur ferme la liaison. */
  couper() {
    this.poser("closed");
  }

  private poser(etat: ConnectionState) {
    this.etat = etat;
    this.abonnes.forEach((h) => h(etat));
  }
}

class Evenements {
  visibilityState: DocumentVisibilityState = "visible";
  private ecoutes = new Map<string, Set<() => void>>();
  addEventListener(type: string, f: () => void) {
    if (!this.ecoutes.has(type)) this.ecoutes.set(type, new Set());
    this.ecoutes.get(type)!.add(f);
  }
  removeEventListener(type: string, f: () => void) {
    this.ecoutes.get(type)?.delete(f);
  }
  declencher(type: string) {
    this.ecoutes.get(type)?.forEach((f) => f());
  }
}

const vider = () => vi.advanceTimersByTimeAsync(0);

describe("garderRelie", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("rouvre la liaison quand la cellule redémarre, et le signale comme une reprise", async () => {
    const client = new ClientSimule();
    const ouvert = vi.fn();
    const coupe = vi.fn();
    const fenetre = new Evenements();
    garderRelie(client, { ouvert, coupe }, { fenetre, document: fenetre });
    await vider();
    expect(ouvert).toHaveBeenLastCalledWith(false);

    // Redémarrage : la liaison tombe, les premières tentatives échouent tant que la cellule démarre.
    client.accepte = false;
    client.couper();
    expect(coupe).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(client.appels).toBeGreaterThan(1);
    expect(client.connectionState).toBe("error");

    // La cellule répond de nouveau : la tentative suivante rouvre la liaison.
    client.accepte = true;
    await vi.advanceTimersByTimeAsync(16_000);
    expect(client.connectionState).toBe("open");
    expect(ouvert).toHaveBeenLastCalledWith(true);
  });

  it("réessaie aussi quand la toute première ouverture échoue", async () => {
    const client = new ClientSimule();
    client.accepte = false;
    const fenetre = new Evenements();
    garderRelie(client, {}, { fenetre, document: fenetre });
    await vider();
    expect(client.connectionState).toBe("error");
    client.accepte = true;
    await vi.advanceTimersByTimeAsync(16_000);
    expect(client.connectionState).toBe("open");
  });

  it("n'attend pas la fin du délai quand le réseau revient", async () => {
    const client = new ClientSimule();
    client.accepte = false;
    const fenetre = new Evenements();
    garderRelie(client, {}, { fenetre, document: fenetre, attenteMs: 60_000, plafondMs: 60_000 });
    await vider();
    client.accepte = true;
    fenetre.declencher("online");
    await vider();
    expect(client.connectionState).toBe("open");
  });

  it("s'arrête net quand on quitte la page", async () => {
    const client = new ClientSimule();
    const fenetre = new Evenements();
    const arreter = garderRelie(client, {}, { fenetre, document: fenetre });
    await vider();
    arreter();
    client.couper();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(client.appels).toBe(1);
  });
});
