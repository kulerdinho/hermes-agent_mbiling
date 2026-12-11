/**
 * Canal en direct avec la cellule : le WebSocket `/api/ws` (JSON-RPC 2.0), comme le Desktop.
 *
 * - Ouverture avec un ticket à usage unique (`POST /api/auth/ws-ticket`, valable 30 s), un
 *   nouveau ticket à chaque connexion.
 * - Premier message de la cellule : `gateway.ready`, qui dit quel dialecte elle parle.
 * - Battement : `gateway.ping` toutes les 15 s ; sans aucun message pendant 45 s, le canal est
 *   tenu pour mort et rouvert.
 * - Reconnexion automatique avec un délai croissant, tant que le canal est voulu ouvert.
 */

export type EtatCanal = 'ferme' | 'connexion' | 'ouvert' | 'reconnexion';

export type Pret = {
  /** Vrai : la cellule parle le dialecte « canonique » (session_authority). */
  canonique: boolean;
  battement: boolean;
};

export type Evenement = {
  type: string;
  sessionId: string;
  payload: Record<string, unknown>;
  seq?: number;
};

/** Question posée par la cellule (identifiant `srq-…`, méthode `approval`…). */
export type DemandeServeur = { id: string; methode: string; params: Record<string, unknown> };

export class ErreurRpc extends Error {
  constructor(
    message: string,
    public readonly code: number,
    public readonly raison?: string,
  ) {
    super(message);
  }
}

/**
 * Le canal est fermé, ou s'est fermé pendant l'appel. `envoye` dit si la demande est partie :
 * si oui, la cellule l'a peut-être traitée (ne pas la renvoyer d'office).
 */
export class ErreurCanal extends Error {
  constructor(
    message: string,
    public readonly envoye = false,
  ) {
    super(message);
  }
}

/** Ce que le canal utilise d’un WebSocket (le vrai, ou un faux dans les tests). */
export type SocketMinimal = {
  readyState: number;
  onopen: ((e: unknown) => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onclose: ((e: { code?: number; reason?: string }) => void) | null;
  onerror: ((e: unknown) => void) | null;
  send(donnees: string): void;
  close(code?: number, raison?: string): void;
};

export type DependancesCanal = {
  serveur: string;
  obtenirTicket(): Promise<string>;
  creerSocket(url: string): SocketMinimal;
  maintenantMs(): number;
  /** Délais (millisecondes), remplaçables dans les tests. */
  delais?: Partial<typeof DELAIS>;
};

const DELAIS = {
  requete: 30_000,
  battement: 15_000,
  silenceMax: 45_000,
  pret: 15_000,
  reconnexionMin: 1_000,
  reconnexionMax: 30_000,
};

const OUVERT = 1;

type EnAttente = { resoudre(v: unknown): void; rejeter(e: Error): void; minuterie: ReturnType<typeof setTimeout> };

export class CanalCloud {
  private socket: SocketMinimal | null = null;
  private etat: EtatCanal = 'ferme';
  private voulu = false;
  private pret: Pret | null = null;
  private compteur = 0;
  private enAttente = new Map<string, EnAttente>();
  private dernierMessage = 0;
  private minuterieBattement: ReturnType<typeof setInterval> | null = null;
  private minuterieReconnexion: ReturnType<typeof setTimeout> | null = null;
  private tentatives = 0;
  private attentesPret: { resoudre(p: Pret): void; rejeter(e: Error): void }[] = [];
  private readonly d: Required<Omit<DependancesCanal, 'delais'>> & { delais: typeof DELAIS };

  private abonnesEtat = new Set<(e: EtatCanal) => void>();
  private abonnesEvenements = new Set<(e: Evenement) => void>();
  private abonnesOuverture = new Set<(p: Pret) => void>();
  private gestionnaireDemandes: ((d: DemandeServeur) => Promise<unknown>) | null = null;

  constructor(dependances: DependancesCanal) {
    this.d = { ...dependances, delais: { ...DELAIS, ...dependances.delais } };
  }

  // --- Abonnements ---------------------------------------------------------------------------

  lireEtat = (): EtatCanal => this.etat;
  lirePret = (): Pret | null => this.pret;

  surEtat = (rappel: (e: EtatCanal) => void): (() => void) => {
    this.abonnesEtat.add(rappel);
    return () => this.abonnesEtat.delete(rappel);
  };

  surEvenement(rappel: (e: Evenement) => void): () => void {
    this.abonnesEvenements.add(rappel);
    return () => this.abonnesEvenements.delete(rappel);
  }

  /** Appelé à chaque (ré)ouverture : l'occasion de recharger une conversation. */
  surOuverture(rappel: (p: Pret) => void): () => void {
    this.abonnesOuverture.add(rappel);
    return () => this.abonnesOuverture.delete(rappel);
  }

  /** Questions posées par la cellule (approbation, précision…) : la réponse est renvoyée. */
  surDemande(gestionnaire: ((d: DemandeServeur) => Promise<unknown>) | null): void {
    this.gestionnaireDemandes = gestionnaire;
  }

  private changerEtat(etat: EtatCanal): void {
    if (this.etat === etat) return;
    this.etat = etat;
    for (const rappel of this.abonnesEtat) rappel(etat);
  }

  // --- Cycle de vie --------------------------------------------------------------------------

  /** Ouvre le canal (et le garde ouvert). Résout quand la cellule a dit `gateway.ready`. */
  ouvrir(): Promise<Pret> {
    this.voulu = true;
    if (this.pret && this.etat === 'ouvert') return Promise.resolve(this.pret);
    const attente = new Promise<Pret>((resoudre, rejeter) => this.attentesPret.push({ resoudre, rejeter }));
    if (!this.socket && !this.minuterieReconnexion) void this.connecter();
    return attente;
  }

  /** Ferme le canal sans reconnexion (déconnexion, arrière-plan). */
  fermer(): void {
    this.voulu = false;
    if (this.minuterieReconnexion) clearTimeout(this.minuterieReconnexion);
    this.minuterieReconnexion = null;
    this.tentatives = 0;
    const socket = this.socket;
    this.socket = null; // sa fermeture ne doit pas relancer de reconnexion
    this.nettoyer(new ErreurCanal('Canal fermé.', true));
    socket?.close(1000, 'fermeture');
    this.changerEtat('ferme');
  }

  private async connecter(): Promise<void> {
    this.changerEtat(this.tentatives === 0 ? 'connexion' : 'reconnexion');
    let ticket: string;
    try {
      ticket = await this.d.obtenirTicket();
    } catch (e) {
      this.echec(e instanceof Error ? e : new Error(String(e)));
      return;
    }
    if (!this.voulu) return;
    const url = `${this.d.serveur.replace(/^http/, 'ws')}/api/ws?ticket=${encodeURIComponent(ticket)}`;
    const socket = this.d.creerSocket(url);
    this.socket = socket;
    this.dernierMessage = this.d.maintenantMs();

    const delaiPret = setTimeout(() => {
      if (this.socket === socket && !this.pret) socket.close(4000, 'pas de gateway.ready');
    }, this.d.delais.pret);

    socket.onmessage = (e) => {
      if (this.socket !== socket) return;
      this.dernierMessage = this.d.maintenantMs();
      this.recevoir(typeof e.data === 'string' ? e.data : String(e.data), delaiPret);
    };
    socket.onclose = (e) => {
      clearTimeout(delaiPret);
      if (this.socket !== socket) return;
      this.socket = null;
      this.nettoyer(new ErreurCanal(`Canal fermé (${e.code ?? '?'}).`, true));
      // 4401/4403 : refus d'accès. La session sera revérifiée par l'appel du ticket suivant.
      this.echec(new ErreurCanal(`Fermé : ${e.code ?? '?'} ${e.reason ?? ''}`.trim()));
    };
    socket.onerror = () => undefined; // la fermeture suit toujours
  }

  private echec(erreur: Error): void {
    if (!this.voulu) return;
    if (!this.pret) {
      // Première ouverture ratée : ceux qui attendent sont prévenus, la reconnexion continue.
      for (const a of this.attentesPret.splice(0)) a.rejeter(erreur);
    }
    this.pret = null;
    this.changerEtat('reconnexion');
    const delai = Math.min(this.d.delais.reconnexionMax, this.d.delais.reconnexionMin * 2 ** this.tentatives);
    this.tentatives += 1;
    this.minuterieReconnexion = setTimeout(() => {
      this.minuterieReconnexion = null;
      if (this.voulu) void this.connecter();
    }, delai);
  }

  private nettoyer(erreur: Error): void {
    if (this.minuterieBattement) clearInterval(this.minuterieBattement);
    this.minuterieBattement = null;
    for (const [, attente] of this.enAttente) {
      clearTimeout(attente.minuterie);
      attente.rejeter(erreur);
    }
    this.enAttente.clear();
    this.pret = null;
  }

  // --- Réception -----------------------------------------------------------------------------

  private recevoir(brut: string, delaiPret: ReturnType<typeof setTimeout>): void {
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(brut) as Record<string, unknown>;
    } catch {
      return;
    }
    const id = typeof message.id === 'string' || typeof message.id === 'number' ? String(message.id) : null;
    const methode = typeof message.method === 'string' ? message.method : null;

    if (methode === 'event') {
      const p = (message.params ?? {}) as Record<string, unknown>;
      const type = String(p.type ?? '');
      const payload = (p.payload ?? {}) as Record<string, unknown>;
      if (type === 'gateway.ready') {
        clearTimeout(delaiPret);
        this.quandPret({ canonique: payload.session_authority === true, battement: payload.heartbeat !== false });
        return;
      }
      const evenement: Evenement = {
        type,
        sessionId: String(p.session_id ?? ''),
        payload,
        seq: typeof p.seq === 'number' ? p.seq : undefined,
      };
      for (const rappel of this.abonnesEvenements) rappel(evenement);
      return;
    }

    if (methode && id) {
      void this.repondreDemande(id, methode, (message.params ?? {}) as Record<string, unknown>);
      return;
    }

    if (id && this.enAttente.has(id)) {
      const attente = this.enAttente.get(id)!;
      this.enAttente.delete(id);
      clearTimeout(attente.minuterie);
      if (message.error) {
        const err = message.error as { code?: number; message?: string; data?: { reason?: string } };
        attente.rejeter(new ErreurRpc(err.message ?? 'Erreur', err.code ?? -1, err.data?.reason));
      } else {
        attente.resoudre(message.result);
      }
    }
  }

  private quandPret(pret: Pret): void {
    this.pret = pret;
    this.tentatives = 0;
    this.changerEtat('ouvert');
    // Sans ce message, la cellule traite le client comme ancien : ses approbations échouent.
    this.requete('client.capabilities', { server_requests: true }).catch(() => undefined);
    if (pret.battement) this.lancerBattement();
    for (const a of this.attentesPret.splice(0)) a.resoudre(pret);
    for (const rappel of this.abonnesOuverture) rappel(pret);
  }

  private lancerBattement(): void {
    let n = 0;
    this.minuterieBattement = setInterval(() => {
      const socket = this.socket;
      if (!socket) return;
      if (this.d.maintenantMs() - this.dernierMessage > this.d.delais.silenceMax) {
        socket.close(4001, 'silence');
        return;
      }
      if (socket.readyState === OUVERT) {
        socket.send(JSON.stringify({ jsonrpc: '2.0', id: `battement-${++n}`, method: 'gateway.ping', params: {} }));
      }
    }, this.d.delais.battement);
  }

  private async repondreDemande(id: string, methode: string, params: Record<string, unknown>): Promise<void> {
    let reponse: Record<string, unknown>;
    if (!this.gestionnaireDemandes) {
      reponse = { jsonrpc: '2.0', id, error: { code: -32601, message: 'Non pris en charge par Mbiling Mobile.' } };
    } else {
      try {
        reponse = { jsonrpc: '2.0', id, result: await this.gestionnaireDemandes({ id, methode, params }) };
      } catch (e) {
        reponse = { jsonrpc: '2.0', id, error: { code: -32603, message: e instanceof Error ? e.message : 'Erreur' } };
      }
    }
    if (this.socket?.readyState === OUVERT) this.socket.send(JSON.stringify(reponse));
  }

  // --- Envoi ---------------------------------------------------------------------------------

  /** Appel JSON-RPC. Lève `ErreurCanal` si le canal n'est pas ouvert ou se ferme pendant l'appel. */
  requete<T = unknown>(methode: string, params: Record<string, unknown>): Promise<T> {
    const socket = this.socket;
    if (!socket || socket.readyState !== OUVERT || !this.pret && methode !== 'client.capabilities') {
      return Promise.reject(new ErreurCanal('Canal non ouvert.'));
    }
    const id = `r${++this.compteur}`;
    return new Promise<T>((resoudre, rejeter) => {
      const minuterie = setTimeout(() => {
        this.enAttente.delete(id);
        rejeter(new ErreurCanal(`Pas de réponse à ${methode}.`, true));
      }, this.d.delais.requete);
      this.enAttente.set(id, { resoudre: resoudre as (v: unknown) => void, rejeter, minuterie });
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, method: methode, params }));
    });
  }
}
