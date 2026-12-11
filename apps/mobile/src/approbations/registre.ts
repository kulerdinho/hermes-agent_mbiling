import { ErreurRpc, type EtatCanal, type Evenement, type Pret } from '@/cloud/canal';

import { lireDemandes, lireEnAttente, lireInstantane, reponseRetenue } from './lecture';
import type { ApprobationEnAttente } from './types';

export type CanalRegistre = {
  lireEtat(): EtatCanal;
  lirePret(): Pret | null;
  requete<T = unknown>(methode: string, params: Record<string, unknown>): Promise<T>;
  surEvenement(rappel: (e: Evenement) => void): () => void;
  surOuverture(rappel: (p: Pret) => void): () => void;
};

export type Issue = 'approuvee' | 'refusee' | 'reglee' | 'echec';

export type EtatRegistre = {
  cartes: ApprobationEnAttente[];
  /** Vrai après la première vérification complète. */
  charge: boolean;
  /** Dernière réponse donnée depuis le téléphone, pour le message en haut de l'écran. */
  derniere?: { issue: Issue; carte: ApprobationEnAttente; a: number };
};

type Abonnement = { profil: string; titre: string };

/**
 * Toutes les approbations en attente, de tous les agents et de toutes les conversations.
 *
 * La cellule n'a pas de liste globale. On fait comme le Desktop :
 * 1. `session.active_list` donne les conversations « en attente » (par agent en dialecte canonique) ;
 * 2. dialecte ancien : `approval.pending` donne leurs demandes ; dialecte canonique : il faut
 *    s'abonner à la conversation (`session.resume`), seul moyen d'avoir le droit d'y répondre ;
 * 3. « la première réponse l'emporte » : `approval.settled`, `approval.cancelled`, `request.cancel`
 *    ou une réponse « déjà réglée » retirent la carte.
 */
export class RegistreApprobations {
  private etat: EtatRegistre = { cartes: [], charge: false };
  private abonnes = new Set<() => void>();
  private desabonnements: (() => void)[] = [];
  private abonnements = new Map<string, Abonnement>();
  private traitees = new Set<string>();
  private rafraichissement: Promise<void> | null = null;
  private relancer = false;

  constructor(
    private readonly canal: CanalRegistre,
    private readonly lireProfils: () => Promise<string[]>,
    private readonly maintenantMs: () => number,
  ) {}

  lireEtat = (): EtatRegistre => this.etat;

  abonner = (rappel: () => void): (() => void) => {
    this.abonnes.add(rappel);
    return () => this.abonnes.delete(rappel);
  };

  private changer(partiel: Partial<EtatRegistre>): void {
    this.etat = { ...this.etat, ...partiel };
    for (const rappel of this.abonnes) rappel();
  }

  private get canonique(): boolean {
    return this.canal.lirePret()?.canonique === true;
  }

  demarrer(): void {
    this.desabonnements.push(
      this.canal.surOuverture(() => {
        // Nouveau canal : les abonnements de l'ancien sont perdus.
        this.abonnements.clear();
        void this.rafraichir();
      }),
      this.canal.surEvenement((e) => this.recevoir(e)),
    );
    if (this.canal.lireEtat() === 'ouvert') void this.rafraichir();
  }

  arreter(): void {
    for (const f of this.desabonnements.splice(0)) f();
  }

  // --- Événements ----------------------------------------------------------------------------

  private recevoir(e: Evenement): void {
    const p = e.payload;
    switch (e.type) {
      case 'sessions.changed':
      case 'request.cancel':
        void this.rafraichir();
        return;
      case 'approval.request': {
        const abonnement = this.abonnements.get(e.sessionId);
        if (!abonnement) return;
        const [carte] = lireDemandes(
          { approvals: [{ ...p, request_id: p.prompt_id }] },
          { sessionId: e.sessionId, ...abonnement, generation: typeof p.execution_generation === 'number' ? p.execution_generation : undefined, recueA: this.maintenantMs() },
        );
        if (carte && !this.traitees.has(carte.cle) && !this.etat.cartes.some((c) => c.cle === carte.cle)) {
          this.changer({ cartes: [...this.etat.cartes, carte] });
        }
        return;
      }
      case 'approval.settled':
        this.retirer((c) => c.sessionId === e.sessionId && c.idQuestion === String(p.prompt_id ?? ''));
        return;
      case 'approval.cancelled': {
        const ids = new Set(Array.isArray(p.request_ids) ? p.request_ids.map(String) : []);
        this.retirer((c) => ids.has(c.idQuestion));
        return;
      }
      case 'session.info':
        if (typeof p.execution_generation === 'number') {
          const g = p.execution_generation;
          this.changer({ cartes: this.etat.cartes.map((c) => (c.sessionId === e.sessionId ? { ...c, generation: g } : c)) });
        }
        return;
      default:
        return;
    }
  }

  private retirer(predicat: (c: ApprobationEnAttente) => boolean): void {
    const restantes = this.etat.cartes.filter((c) => !predicat(c));
    if (restantes.length !== this.etat.cartes.length) this.changer({ cartes: restantes });
  }

  // --- Vérification --------------------------------------------------------------------------

  /** Relit les approbations en attente. Une seule vérification à la fois ; une demande pendant
   * qu'elle tourne en relance une à la fin. */
  rafraichir(): Promise<void> {
    if (this.canal.lireEtat() !== 'ouvert') return Promise.resolve();
    if (this.rafraichissement) {
      this.relancer = true;
      return this.rafraichissement;
    }
    this.rafraichissement = this.verifier()
      .catch(() => undefined)
      .finally(() => {
        this.rafraichissement = null;
        if (this.relancer) {
          this.relancer = false;
          void this.rafraichir();
        }
      });
    return this.rafraichissement;
  }

  private async verifier(): Promise<void> {
    const trouvees = this.canonique ? await this.verifierCanonique() : await this.verifierAncien();
    const anciennes = new Map(this.etat.cartes.map((c) => [c.cle, c]));
    const cartes = trouvees
      .filter((c) => !this.traitees.has(c.cle))
      .map((c) => {
        const deja = anciennes.get(c.cle);
        return deja ? { ...c, recueA: deja.recueA, generation: c.generation ?? deja.generation } : c;
      })
      .sort((a, b) => a.recueA - b.recueA);
    // Ce qui a disparu côté cellule a été réglé ailleurs : on n'en garde pas trace ici.
    for (const cle of this.traitees) if (!trouvees.some((c) => c.cle === cle)) this.traitees.delete(cle);
    this.changer({ cartes, charge: true });
  }

  private async verifierAncien(): Promise<ApprobationEnAttente[]> {
    const enAttente = lireEnAttente(await this.canal.requete('session.active_list', {}));
    const cartes: ApprobationEnAttente[] = [];
    for (const s of enAttente) {
      try {
        const r = await this.canal.requete('approval.pending', { session_id: s.id });
        cartes.push(...lireDemandes(r, { sessionId: s.id, profil: '', titre: s.titre, recueA: this.maintenantMs() }));
      } catch {
        // conversation fermée entre-temps
      }
    }
    return cartes;
  }

  private async verifierCanonique(): Promise<ApprobationEnAttente[]> {
    const cartes: ApprobationEnAttente[] = [];
    let profils: string[] = [];
    try {
      profils = await this.lireProfils();
    } catch {
      profils = [];
    }
    const vues = new Set<string>();
    for (const profil of profils) {
      let enAttente;
      try {
        enAttente = lireEnAttente(await this.canal.requete('session.active_list', { profile: profil }));
      } catch {
        continue; // agent que cette cellule ne sert pas
      }
      for (const s of enAttente) {
        vues.add(s.id);
        try {
          if (!this.abonnements.has(s.id)) {
            const r = await this.canal.requete('session.resume', { session_id: s.id, omit_messages: true, profile: profil });
            const instantane = lireInstantane(r, { profil, titre: s.titre, recueA: this.maintenantMs() });
            this.abonnements.set(instantane.sessionId || s.id, { profil, titre: s.titre });
            cartes.push(...instantane.cartes);
          } else {
            const r = await this.canal.requete('approval.pending', { session_id: s.id, profile: profil });
            const generation = this.etat.cartes.find((c) => c.sessionId === s.id)?.generation;
            cartes.push(...lireDemandes(r, { sessionId: s.id, profil, titre: s.titre, generation, recueA: this.maintenantMs() }));
          }
        } catch {
          // conversation terminée entre-temps
        }
      }
    }
    return cartes;
  }

  // --- Réponse -------------------------------------------------------------------------------

  /** Répond depuis le téléphone. La carte part tout de suite ; elle revient si l'envoi échoue. */
  async repondre(carte: ApprobationEnAttente, choix: string): Promise<Issue> {
    this.traitees.add(carte.cle);
    this.retirer((c) => c.cle === carte.cle);
    const params = this.canonique
      ? {
          session_id: carte.sessionId,
          execution_generation: carte.generation ?? 0,
          prompt_id: carte.idQuestion,
          choice: choix,
          ...(carte.profil ? { profile: carte.profil } : {}),
        }
      : { session_id: carte.sessionId, choice: choix, request_id: carte.idQuestion };
    let issue: Issue;
    try {
      const r = await this.canal.requete('approval.respond', params);
      issue = reponseRetenue(r) ? (choix === 'deny' ? 'refusee' : 'approuvee') : 'reglee';
    } catch (e) {
      this.traitees.delete(carte.cle);
      if (e instanceof ErreurRpc && e.raison === 'stale_generation') void this.rafraichir();
      else this.changer({ cartes: [carte, ...this.etat.cartes.filter((c) => c.cle !== carte.cle)] });
      issue = 'echec';
    }
    this.changer({ derniere: { issue, carte, a: this.maintenantMs() } });
    return issue;
  }
}
