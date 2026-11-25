import { DELAI_RESEAU_MS, MARGE_RENOUVELLEMENT_S } from '@/config/constantes';

import {
  base64url,
  base64VersBase64url,
  doitRenouveler,
  lireJetons,
  lireProfil,
  lireRetour,
  urlAutorisation,
  type Jetons,
  type Profil,
} from './protocole';

/** Pourquoi l'utilisateur se retrouve sur l'écran de connexion (message à afficher). */
export type RaisonDeconnexion = 'annulee' | 'refusee' | 'reseau' | 'expiree' | 'inconnue';

export type EtatSession =
  | { statut: 'demarrage' }
  | { statut: 'deconnecte'; enCours: boolean; raison?: RaisonDeconnexion }
  | { statut: 'connecte'; profil: Profil | null };

export type Coffre = {
  lire(): Promise<Jetons | null>;
  ecrire(jetons: Jetons): Promise<void>;
  effacer(): Promise<void>;
};

export type ResultatNavigateur = { type: 'succes'; url: string } | { type: 'annule' };

export type Dependances = {
  serveur: string;
  retour: string;
  requete: typeof fetch;
  coffre: Coffre;
  /** Ouvre la page de connexion dans le navigateur du système et attend le retour. */
  ouvrirConnexion(url: string, retour: string): Promise<ResultatNavigateur>;
  aleatoire(taille: number): Uint8Array;
  /** SHA-256 d'un texte ASCII, encodé en base64. */
  sha256Base64(texte: string): Promise<string>;
  maintenantMs(): number;
};

/** Le Cloud n'a pas pu être joint (pas de réseau, délai dépassé, serveur indisponible). */
export class ErreurReseau extends Error {}

/** La session n'est plus valable : l'utilisateur a été renvoyé à la connexion. */
export class ErreurSession extends Error {}

/**
 * Tient la session de l'utilisateur sur le téléphone : connexion, jetons rangés dans le coffre,
 * renouvellement, appels authentifiés au Cloud, et retour à la connexion quand le serveur refuse
 * la session (téléphone révoqué, session expirée).
 */
export class GestionSession {
  private etat: EtatSession = { statut: 'demarrage' };
  private jetons: Jetons | null = null;
  private renouvellementEnCours: Promise<boolean> | null = null;
  private abonnes = new Set<() => void>();

  constructor(private readonly d: Dependances) {}

  // --- Abonnement (pour React : useSyncExternalStore) ---------------------------------------

  lireEtat = (): EtatSession => this.etat;

  abonner = (rappel: () => void): (() => void) => {
    this.abonnes.add(rappel);
    return () => this.abonnes.delete(rappel);
  };

  private changer(etat: EtatSession): void {
    this.etat = etat;
    for (const rappel of this.abonnes) rappel();
  }

  // --- Cycle de vie --------------------------------------------------------------------------

  /** Au lancement : reprend la session rangée dans le coffre, s'il y en a une. */
  async demarrer(): Promise<void> {
    let jetons: Jetons | null = null;
    try {
      jetons = await this.d.coffre.lire();
    } catch {
      jetons = null;
    }
    if (!jetons) {
      this.changer({ statut: 'deconnecte', enCours: false });
      return;
    }
    this.jetons = jetons;
    this.changer({ statut: 'connecte', profil: null });
    await this.verifier();
  }

  async seConnecter(): Promise<void> {
    if (this.etat.statut === 'deconnecte' && this.etat.enCours) return;
    this.changer({ statut: 'deconnecte', enCours: true });
    try {
      const verificateur = base64url(this.d.aleatoire(32));
      const etat = base64url(this.d.aleatoire(16));
      const challenge = base64VersBase64url(await this.d.sha256Base64(verificateur));
      const url = urlAutorisation(this.d.serveur, { challenge, etat, retour: this.d.retour });

      const resultat = await this.d.ouvrirConnexion(url, this.d.retour);
      if (resultat.type === 'annule') {
        this.changer({ statut: 'deconnecte', enCours: false, raison: 'annulee' });
        return;
      }
      const retour = lireRetour(resultat.url, etat);
      if (retour.type === 'erreur') {
        this.changer({ statut: 'deconnecte', enCours: false, raison: 'refusee' });
        return;
      }
      const reponse = await this.envoyer('/auth/native/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ code: retour.code, code_verifier: verificateur }),
      });
      if (!reponse.ok) {
        this.changer({ statut: 'deconnecte', enCours: false, raison: reponse.status >= 500 ? 'reseau' : 'refusee' });
        return;
      }
      const jetons = lireJetons(await reponse.json());
      await this.d.coffre.ecrire(jetons);
      this.jetons = jetons;
      this.changer({ statut: 'connecte', profil: null });
      await this.verifier();
    } catch (e) {
      this.changer({ statut: 'deconnecte', enCours: false, raison: e instanceof ErreurReseau ? 'reseau' : 'inconnue' });
    }
  }

  /** Déconnexion : les jetons sont effacés du téléphone. */
  async seDeconnecter(raison?: RaisonDeconnexion): Promise<void> {
    this.jetons = null;
    this.renouvellementEnCours = null;
    try {
      await this.d.coffre.effacer();
    } finally {
      this.changer({ statut: 'deconnecte', enCours: false, raison });
    }
  }

  /**
   * Demande au Cloud qui est connecté. Met le profil à jour ; renvoie à la connexion si la
   * session est refusée (téléphone révoqué, session expirée). Sans réseau, on garde la session.
   */
  async verifier(): Promise<void> {
    if (!this.jetons) return;
    try {
      const reponse = await this.appel('/api/auth/me', { headers: { Accept: 'application/json' } });
      if (reponse.ok && this.etat.statut === 'connecte') {
        this.changer({ statut: 'connecte', profil: lireProfil(await reponse.json()) });
      }
    } catch (e) {
      if (!(e instanceof ErreurReseau) && !(e instanceof ErreurSession)) throw e;
    }
  }

  // --- Appels authentifiés -------------------------------------------------------------------

  /**
   * Appel au Cloud avec le jeton de l'utilisateur. Renouvelle le jeton s'il va expirer, et une
   * fois de plus si le serveur répond 401. Si le serveur refuse encore, la session est fermée
   * et `ErreurSession` est levée.
   */
  async appel(chemin: string, init: RequestInit = {}): Promise<Response> {
    if (!this.jetons) throw new ErreurSession('Aucune session.');
    if (doitRenouveler(this.jetons, this.d.maintenantMs() / 1000, MARGE_RENOUVELLEMENT_S)) {
      await this.renouveler();
    }
    let reponse = await this.envoyerAvecJeton(chemin, init);
    if (reponse.status !== 401) return reponse;
    if (await this.renouveler()) {
      reponse = await this.envoyerAvecJeton(chemin, init);
      if (reponse.status !== 401) return reponse;
    }
    await this.seDeconnecter('expiree');
    throw new ErreurSession('Session refusée par le Cloud.');
  }

  /** Renouvelle le jeton d'accès. Faux si le serveur refuse ; un seul renouvellement à la fois. */
  private renouveler(): Promise<boolean> {
    if (!this.renouvellementEnCours) {
      this.renouvellementEnCours = this.faireRenouveler().finally(() => {
        this.renouvellementEnCours = null;
      });
    }
    return this.renouvellementEnCours;
  }

  private async faireRenouveler(): Promise<boolean> {
    const jetons = this.jetons;
    if (!jetons?.renouvellement) return false;
    const reponse = await this.envoyer('/auth/native/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ refresh_token: jetons.renouvellement, provider: jetons.fournisseur }),
    });
    if (reponse.status === 401 || reponse.status === 400) return false;
    if (!reponse.ok) throw new ErreurReseau(`Renouvellement impossible (${reponse.status}).`);
    const nouveaux = lireJetons(await reponse.json());
    if (this.jetons !== jetons) return false; // déconnecté entre-temps
    this.jetons = nouveaux;
    await this.d.coffre.ecrire(nouveaux);
    return true;
  }

  private envoyerAvecJeton(chemin: string, init: RequestInit): Promise<Response> {
    const entetes = new Headers(init.headers);
    entetes.set('Authorization', `Bearer ${this.jetons?.acces ?? ''}`);
    return this.envoyer(chemin, { ...init, headers: entetes });
  }

  private async envoyer(chemin: string, init: RequestInit): Promise<Response> {
    const controle = new AbortController();
    const minuterie = setTimeout(() => controle.abort(), DELAI_RESEAU_MS);
    try {
      return await this.d.requete(`${this.d.serveur}${chemin}`, { ...init, signal: controle.signal });
    } catch (e) {
      throw new ErreurReseau(e instanceof Error ? e.message : 'Réseau indisponible.');
    } finally {
      clearTimeout(minuterie);
    }
  }
}
