import { CanalCloud, ErreurCanal, ErreurRpc, type SocketMinimal } from '@/cloud/canal';

/** Faux WebSocket : on y lit ce que le canal envoie, et on lui fait recevoir ce que dirait la cellule. */
class FauxSocket implements SocketMinimal {
  readyState = 0;
  envoyes: Record<string, unknown>[] = [];
  onopen: SocketMinimal['onopen'] = null;
  onmessage: SocketMinimal['onmessage'] = null;
  onclose: SocketMinimal['onclose'] = null;
  onerror: SocketMinimal['onerror'] = null;
  constructor(public url: string) {}
  send(donnees: string) {
    this.envoyes.push(JSON.parse(donnees));
  }
  close(code?: number) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
  ouvrir() {
    this.readyState = 1;
    this.onopen?.({});
  }
  recevoir(message: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  pret(canonique = false) {
    this.ouvrir();
    this.recevoir({
      jsonrpc: '2.0',
      method: 'event',
      params: { type: 'gateway.ready', payload: { heartbeat: true, session_authority: canonique || undefined } },
    });
  }
  derniere(methode: string) {
    return [...this.envoyes].reverse().find((m) => m.method === methode);
  }
}

function monter() {
  const sockets: FauxSocket[] = [];
  let tickets = 0;
  const canal = new CanalCloud({
    serveur: 'https://cellule.test',
    obtenirTicket: async () => `ticket-${++tickets}`,
    creerSocket: (url) => {
      const s = new FauxSocket(url);
      sockets.push(s);
      return s;
    },
    maintenantMs: () => Date.now(),
    delais: { reconnexionMin: 10, reconnexionMax: 10, battement: 15_000, silenceMax: 45_000 },
  });
  return { canal, sockets };
}

const attendre = (ms = 0) => new Promise((r) => setTimeout(r, ms));

describe('canal en direct avec la cellule', () => {
  it('ouvre /api/ws avec un ticket neuf et annonce ses capacités', async () => {
    const { canal, sockets } = monter();
    const ouverture = canal.ouvrir();
    await attendre();
    expect(sockets[0].url).toBe('wss://cellule.test/api/ws?ticket=ticket-1');
    sockets[0].pret();
    await expect(ouverture).resolves.toEqual({ canonique: false, battement: true });
    expect(canal.lireEtat()).toBe('ouvert');
    expect(sockets[0].derniere('client.capabilities')?.params).toEqual({ server_requests: true });
    canal.fermer();
  });

  it('reconnaît le dialecte canonique', async () => {
    const { canal, sockets } = monter();
    const ouverture = canal.ouvrir();
    await attendre();
    sockets[0].pret(true);
    await expect(ouverture).resolves.toMatchObject({ canonique: true });
    canal.fermer();
  });

  it('associe les réponses aux requêtes et transmet les erreurs avec leur raison', async () => {
    const { canal, sockets } = monter();
    const ouverture = canal.ouvrir();
    await attendre();
    sockets[0].pret();
    await ouverture;

    const ok = canal.requete('session.list', {});
    const ko = canal.requete('session.interrupt', {});
    const [r1, r2] = sockets[0].envoyes.slice(-2) as { id: string }[];
    sockets[0].recevoir({ jsonrpc: '2.0', id: r2.id, error: { code: 4001, message: 'non', data: { reason: 'stale_generation' } } });
    sockets[0].recevoir({ jsonrpc: '2.0', id: r1.id, result: { sessions: [] } });

    await expect(ok).resolves.toEqual({ sessions: [] });
    await expect(ko).rejects.toEqual(expect.objectContaining({ code: 4001, raison: 'stale_generation' }));
    await expect(ko).rejects.toBeInstanceOf(ErreurRpc);
    canal.fermer();
  });

  it("distingue une requête jamais partie d'une requête perdue en route", async () => {
    const { canal, sockets } = monter();
    await expect(canal.requete('prompt.submit', {})).rejects.toEqual(expect.objectContaining({ envoye: false }));

    const ouverture = canal.ouvrir();
    await attendre();
    sockets[0].pret();
    await ouverture;
    const enRoute = canal.requete('prompt.submit', {});
    sockets[0].close(1006);
    const erreur = (await enRoute.catch((e: unknown) => e)) as ErreurCanal;
    expect(erreur).toBeInstanceOf(ErreurCanal);
    expect(erreur.envoye).toBe(true);
    canal.fermer();
  });

  it('se reconnecte seul avec un nouveau ticket, et prévient pour recharger', async () => {
    const { canal, sockets } = monter();
    const ouvertures: boolean[] = [];
    canal.surOuverture((p) => ouvertures.push(p.canonique));
    const ouverture = canal.ouvrir();
    await attendre();
    sockets[0].pret();
    await ouverture;

    sockets[0].close(1006);
    expect(canal.lireEtat()).toBe('reconnexion');
    await attendre(30);
    expect(sockets).toHaveLength(2);
    expect(sockets[1].url).toContain('ticket=ticket-2');
    sockets[1].pret();
    expect(canal.lireEtat()).toBe('ouvert');
    expect(ouvertures).toEqual([false, false]);
    canal.fermer();
  });

  it('ne se reconnecte pas après une fermeture voulue', async () => {
    const { canal, sockets } = monter();
    const ouverture = canal.ouvrir();
    await attendre();
    sockets[0].pret();
    await ouverture;
    canal.fermer();
    await attendre(30);
    expect(sockets).toHaveLength(1);
    expect(canal.lireEtat()).toBe('ferme');
  });

  it('diffuse les événements et répond aux demandes de la cellule', async () => {
    const { canal, sockets } = monter();
    const recus: string[] = [];
    canal.surEvenement((e) => recus.push(`${e.type}@${e.sessionId}`));
    canal.surDemande(async (d) => ({ choice: d.methode === 'approval' ? 'once' : 'deny' }));
    const ouverture = canal.ouvrir();
    await attendre();
    sockets[0].pret();
    await ouverture;

    sockets[0].recevoir({ jsonrpc: '2.0', method: 'event', params: { type: 'message.delta', session_id: 's1', payload: { text: 'Bon' } } });
    sockets[0].recevoir({ jsonrpc: '2.0', id: 'srq-1', method: 'approval', params: { session_id: 's1' } });
    await attendre();

    expect(recus).toEqual(['message.delta@s1']);
    expect(sockets[0].envoyes).toContainEqual({ jsonrpc: '2.0', id: 'srq-1', result: { choice: 'once' } });
    canal.fermer();
  });

  it('envoie le battement et ferme un canal resté muet', async () => {
    jest.useFakeTimers();
    try {
      let maintenant = 0;
      const sockets: FauxSocket[] = [];
      const canal = new CanalCloud({
        serveur: 'https://cellule.test',
        obtenirTicket: async () => 'ticket',
        creerSocket: (url) => {
          const s = new FauxSocket(url);
          sockets.push(s);
          return s;
        },
        maintenantMs: () => maintenant,
      });
      void canal.ouvrir();
      await Promise.resolve();
      await Promise.resolve();
      sockets[0].pret();

      maintenant = 15_000;
      jest.advanceTimersByTime(15_000);
      expect(sockets[0].derniere('gateway.ping')).toBeDefined();

      maintenant = 61_000;
      jest.advanceTimersByTime(15_000);
      expect(sockets[0].readyState).toBe(3);
      canal.fermer();
    } finally {
      jest.useRealTimers();
    }
  });
});
