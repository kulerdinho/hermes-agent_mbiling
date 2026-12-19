import { ErreurCanal, type DemandeServeur, type EtatCanal, type Evenement, type Pret } from '@/cloud/canal';
import {
  lireSessionOuverte,
  parametresApprobation,
  parametresArret,
  parametresCreation,
  parametresEnvoi,
  parametresQuestion,
  parametresReprise,
  type Dialecte,
  type SessionOuverte,
} from '@/cloud/dialecte';

import { executerCommande, lireSuggestions, type Suggestion } from './commandes';
import { deposerPourGlisser, joindrePieces, texteAvecPieces, texteGlisse, type PieceEnvoi } from './pieces';
import { confirmationDemandee, lireModeles, parametresChoix, type ChoixModele, type Modeles } from './modeles';

import {
  VIDE,
  ajouterApprobation,
  ajouterEnvoi,
  ajouterQuestion,
  ajouterSortie,
  appliquerEvenement,
  changerEnvoi,
  depuisHistorique,
  marquerApprobation,
  marquerQuestion,
  type ModeEnvoi,
  type Transcription,
} from './transcription';

/** Ce dont une discussion a besoin du canal (le vrai `CanalCloud`, ou un faux dans les tests). */
export type CanalDiscussion = {
  lireEtat(): EtatCanal;
  lirePret(): Pret | null;
  ouvrir(): Promise<Pret>;
  requete<T = unknown>(methode: string, params: Record<string, unknown>): Promise<T>;
  surEvenement(rappel: (e: Evenement) => void): () => void;
  surOuverture(rappel: (p: Pret) => void): () => void;
  surEtat(rappel: (e: EtatCanal) => void): () => void;
  surDemande(gestionnaire: ((d: DemandeServeur) => Promise<unknown>) | null): void;
};

export type EtatDiscussion = {
  transcription: Transcription;
  chargement: boolean;
  erreurChargement: boolean;
  canal: EtatCanal;
  idStocke: string | null;
};

type EnvoiEnAttente = { cle: string; texte: string; idEnvoi: string; pieces: PieceEnvoi[]; mode: ModeEnvoi };

/**
 * Une conversation avec un agent : chargement de l'historique, envois, arrêt, approbations.
 *
 * Règle des envois : un message n'est jamais renvoyé d'office s'il a pu atteindre la cellule.
 * - canal fermé avant l'envoi → le message attend, et part tout seul au retour du réseau ;
 * - canal fermé après l'envoi → « incertain » : le prochain rechargement de l'historique tranche.
 */
export class Discussion {
  private etat: EtatDiscussion;
  private session: SessionOuverte | null = null;
  private dialecte: Dialecte = 'ancien';
  private file: EnvoiEnAttente[] = [];
  private envoiEnCours = false;
  private creationEnCours: Promise<SessionOuverte> | null = null;
  private demandesAnciennes = new Map<string, (choix: string) => void>();
  /** Identifiant de la demande du serveur (`srq-…`) → question, pour `request.cancel`. */
  private demandesParId = new Map<string, string>();
  /** Questions de l'agent (dialecte ancien) : une demande du serveur peut en porter plusieurs. */
  private lotsQuestions = new Map<string, { qids: string[]; reponses: Record<string, string | string[] | null>; repondre: (r: unknown) => void }>();
  private abonnes = new Set<() => void>();
  /** Pièces des messages pas encore partis, pour « Renvoyer ». */
  private piecesParCle = new Map<string, PieceEnvoi[]>();
  private desabonnements: (() => void)[] = [];
  private compteur = 0;

  constructor(
    private readonly canal: CanalDiscussion,
    private readonly profil: string,
    idStocke: string | null,
    private readonly genererId: () => string,
  ) {
    this.etat = { transcription: VIDE, chargement: !!idStocke, erreurChargement: false, canal: canal.lireEtat(), idStocke };
  }

  lireEtat = (): EtatDiscussion => this.etat;

  abonner = (rappel: () => void): (() => void) => {
    this.abonnes.add(rappel);
    return () => this.abonnes.delete(rappel);
  };

  private changer(partiel: Partial<EtatDiscussion>): void {
    this.etat = { ...this.etat, ...partiel };
    for (const rappel of this.abonnes) rappel();
  }

  private transcrire(f: (t: Transcription) => Transcription): void {
    this.changer({ transcription: f(this.etat.transcription) });
  }

  // --- Cycle de vie --------------------------------------------------------------------------

  demarrer(): void {
    this.desabonnements.push(
      this.canal.surEvenement((e) => this.recevoir(e)),
      this.canal.surOuverture((p) => void this.quandOuvert(p)),
      this.canal.surEtat((etat) => this.changer({ canal: etat })),
    );
    this.canal.surDemande((d) => this.demandeServeur(d));
    const pret = this.canal.lirePret();
    if (pret && this.canal.lireEtat() === 'ouvert') void this.quandOuvert(pret);
    else this.canal.ouvrir().catch(() => this.changer({ chargement: false, erreurChargement: !!this.etat.idStocke }));
  }

  arreterEcoute(): void {
    for (const f of this.desabonnements.splice(0)) f();
    this.canal.surDemande(null);
    for (const [, repondre] of this.demandesAnciennes) repondre('deny');
    this.demandesAnciennes.clear();
    for (const [, lot] of this.lotsQuestions) lot.repondre({});
    this.lotsQuestions.clear();
  }

  /** À chaque (ré)ouverture du canal : on recharge l'historique, puis on vide la file d'envoi. */
  private async quandOuvert(pret: Pret): Promise<void> {
    this.dialecte = pret.canonique ? 'canonique' : 'ancien';
    if (this.etat.idStocke) await this.charger(this.etat.idStocke);
    await this.viderFile();
  }

  private async charger(idStocke: string): Promise<void> {
    try {
      const session = lireSessionOuverte(
        await this.canal.requete('session.resume', parametresReprise(idStocke, this.profil)),
      );
      this.session = session;
      // L'historique fait foi. Un message « incertain » qu'il contient a bien été reçu ; absent,
      // il n'est pas arrivé : on le garde, en échec, pour que l'utilisateur le renvoie.
      let transcription = depuisHistorique(session.messages);
      const recus = new Set(
        transcription.bulles.filter((b) => b.type === 'utilisateur').map((b) => b.texte),
      );
      for (const b of this.etat.transcription.bulles) {
        if (b.type === 'utilisateur' && (b.etat === 'incertain' || b.etat === 'echec') && !recus.has(b.texte)) {
          transcription = ajouterEnvoi(transcription, b.cle, b.texte, 'echec', b.pieces);
        }
      }
      for (const envoi of this.file) transcription = ajouterEnvoi(transcription, envoi.cle, envoi.texte, 'envoi', apercus(envoi.pieces));
      this.changer({
        transcription: { ...transcription, enCours: session.enCours },
        chargement: false,
        erreurChargement: false,
        idStocke: session.idStocke,
      });
    } catch {
      this.changer({ chargement: false, erreurChargement: true });
    }
  }

  // --- Événements ----------------------------------------------------------------------------

  private recevoir(e: Evenement): void {
    const session = this.session;
    if (!session || (e.sessionId !== session.id && e.sessionId !== session.idStocke)) return;
    if (e.type === 'request.cancel') {
      // Quelqu'un a répondu ailleurs (Desktop, onglet Approbations…) : la carte est réglée.
      const lot = this.lotsQuestions.get(String(e.payload.id ?? ''));
      if (lot) {
        this.lotsQuestions.delete(String(e.payload.id));
        this.transcrire((t) => lot.qids.reduce((acc, q) => marquerQuestion(acc, `${String(e.payload.id)}:${q}`, (r) => r ?? 'reglee'), t));
      }
      const idQuestion = this.demandesParId.get(String(e.payload.id ?? ''));
      if (idQuestion) {
        this.demandesParId.delete(String(e.payload.id));
        this.demandesAnciennes.delete(idQuestion);
        this.transcrire((t) => marquerApprobation(t, idQuestion, (r) => r || 'reglee'));
      }
      return;
    }
    if (e.type === 'session.info' && typeof e.payload.execution_generation === 'number') {
      this.session = { ...session, generation: e.payload.execution_generation };
    }
    this.transcrire((t) => appliquerEvenement(t, e.type, e.payload));
  }

  /** Dialecte ancien : l'approbation arrive comme une demande du serveur, à laquelle on répond. */
  private demandeServeur(d: DemandeServeur): Promise<unknown> {
    const session = this.session;
    if (d.methode === 'clarify' && session && String(d.params.session_id ?? session.id) === session.id) {
      return this.questionsServeur(d);
    }
    if (d.methode !== 'approval' || !session || String(d.params.session_id ?? '') !== session.id) {
      return Promise.reject(new Error('Demande non prise en charge ici.'));
    }
    const idQuestion = String(d.params.request_id ?? `demande-${++this.compteur}`);
    this.demandesParId.set(d.id, idQuestion);
    this.transcrire((t) =>
      ajouterApprobation(t, {
        idQuestion,
        commande: String(d.params.command ?? ''),
        description: String(d.params.description ?? ''),
        choix: Array.isArray(d.params.choices) ? d.params.choices.map(String) : ['once', 'deny'],
      }),
    );
    return new Promise((resoudre) => {
      this.demandesAnciennes.set(idQuestion, (choix) => resoudre({ choice: choix }));
    });
  }

  /** Dialecte ancien : les questions de l'agent arrivent en lot ; on répond quand toutes sont réglées. */
  private questionsServeur(d: DemandeServeur): Promise<unknown> {
    const brutes = Array.isArray(d.params.questions) ? (d.params.questions as Record<string, unknown>[]) : [];
    const questions = brutes
      .map((q) => ({
        qid: String(q?.qid ?? ''),
        question: String(q?.question ?? ''),
        choix: Array.isArray(q?.choices) ? (q.choices as unknown[]).map(String) : [],
        multiple: q?.multi_select === true,
      }))
      .filter((q) => q.qid);
    if (!questions.length) return Promise.resolve({});
    this.transcrire((t) =>
      questions.reduce((acc, q) => ajouterQuestion(acc, { idQuestion: `${d.id}:${q.qid}`, question: q.question, choix: q.choix, multiple: q.multiple }), t),
    );
    return new Promise((resoudre) => {
      this.lotsQuestions.set(d.id, { qids: questions.map((q) => q.qid), reponses: {}, repondre: resoudre });
    });
  }

  /**
   * Répond à une question de l'agent. `reponse` : le texte, ou les choix cochés (question à choix
   * multiples) ; `null` = passer.
   */
  async repondreQuestion(idQuestion: string, reponse: string | string[] | null): Promise<void> {
    const affichee = reponse === null ? '' : Array.isArray(reponse) ? reponse.join(', ') : reponse;
    this.transcrire((t) => marquerQuestion(t, idQuestion, () => affichee));
    const separateur = idQuestion.lastIndexOf(':');
    const lot = separateur > 0 ? this.lotsQuestions.get(idQuestion.slice(0, separateur)) : undefined;
    if (lot) {
      const idDemande = idQuestion.slice(0, separateur);
      lot.reponses[idQuestion.slice(separateur + 1)] = reponse;
      if (lot.qids.every((q) => q in lot.reponses)) {
        this.lotsQuestions.delete(idDemande);
        lot.repondre({ answers: lot.reponses, outcome: 'submitted' });
      }
      return;
    }
    const session = this.session;
    if (!session) return;
    try {
      await this.canal.requete('clarify.respond', parametresQuestion(session, this.profil, idQuestion, affichee));
    } catch {
      this.transcrire((t) => marquerQuestion(t, idQuestion, () => undefined));
    }
  }

  // --- Actions de l'utilisateur --------------------------------------------------------------

  /**
   * Envoie un message, avec ses pièces jointes (photos, fichiers) s'il y en a. Pendant que l'agent
   * travaille, `mode` dit quoi en faire (voir `ModeEnvoi`) ; on ne glisse que du texte.
   */
  envoyer(texte: string, pieces: PieceEnvoi[] = [], mode: ModeEnvoi = 'normal'): void {
    const propre = texte.trim();
    if (!propre && !pieces.length) return;
    const modeRetenu = mode;
    const envoi = { cle: `u-${this.genererId()}`, texte: propre, idEnvoi: this.genererId(), pieces, mode: modeRetenu };
    if (pieces.length) this.piecesParCle.set(envoi.cle, pieces);
    this.file.push(envoi);
    this.transcrire((t) => ajouterEnvoi(t, envoi.cle, envoi.texte, 'envoi', apercus(pieces), modeRetenu));
    void this.viderFile();
  }

  /**
   * Exécute une commande « / ». Son résultat s'affiche dans la conversation ; une commande qui
   * lance l'agent (compétence…) part comme un message. Rend le texte à remettre dans la saisie,
   * s'il y en a un.
   */
  async commande(saisie: string): Promise<string | null> {
    const commande = saisie.trim();
    const cle = `u-${this.genererId()}`;
    this.transcrire((t) => ajouterEnvoi(t, cle, commande, 'envoi'));
    try {
      if (this.canal.lireEtat() !== 'ouvert') throw new ErreurCanal('hors ligne');
      const session = await this.sessionPrete();
      const issue = await executerCommande((m, p) => this.canal.requete(m, p), session.id, commande);
      this.transcrire((t) => changerEnvoi(t, cle, 'envoye'));
      if (issue.type === 'brouillon') return issue.message;
      if (issue.type === 'envoyer') {
        // La bulle de la commande tient lieu de message : on envoie sans en ajouter une autre.
        this.file.push({ cle, texte: issue.message, idEnvoi: this.genererId(), pieces: [], mode: 'normal' });
        this.transcrire((t) => changerEnvoi(t, cle, 'envoi'));
        void this.viderFile();
        return null;
      }
      this.transcrire((t) => ajouterSortie(t, `s-${this.genererId()}`, commande, issue.texte));
    } catch (e) {
      // Hors ligne : message générique ; sinon la raison donnée par la cellule.
      const raison = e instanceof Error && !(e instanceof ErreurCanal) ? e.message : '';
      const cleErreur = `e-${this.genererId()}`;
      this.transcrire((t) => {
        const marquee = changerEnvoi(t, cle, 'echec');
        return { ...marquee, bulles: [...marquee.bulles, { cle: cleErreur, type: 'erreur', texte: raison }] };
      });
    }
    return null;
  }

  /** Les commandes proposées pendant la frappe de « /… ». Liste vide si la cellule ne répond pas. */
  async suggestions(saisie: string): Promise<Suggestion[]> {
    try {
      const params: Record<string, unknown> = { text: saisie, profile: this.profil };
      if (this.session) params.session_id = this.session.id;
      return lireSuggestions(await this.canal.requete('complete.slash', params));
    } catch {
      return [];
    }
  }

  /** Renvoyer à la main un message resté « incertain » ou en échec. */
  renvoyer(cle: string): void {
    const bulle = this.etat.transcription.bulles.find((b) => b.cle === cle);
    if (!bulle || bulle.type !== 'utilisateur' || (bulle.etat !== 'incertain' && bulle.etat !== 'echec')) return;
    this.file.push({ cle, texte: bulle.texte, idEnvoi: this.genererId(), pieces: this.piecesParCle.get(cle) ?? [], mode: bulle.mode ?? 'normal' });
    this.transcrire((t) => changerEnvoi(t, cle, 'envoi'));
    void this.viderFile();
  }

  private async viderFile(): Promise<void> {
    if (this.envoiEnCours || this.canal.lireEtat() !== 'ouvert') return;
    this.envoiEnCours = true;
    try {
      while (this.file.length && this.canal.lireEtat() === 'ouvert') {
        const envoi = this.file[0];
        let session: SessionOuverte;
        try {
          session = await this.sessionPrete();
        } catch {
          return; // nouvel essai à la prochaine ouverture du canal
        }
        try {
          if (envoi.mode === 'glisser' && (await this.glisser(session, envoi.texte, envoi.pieces))) {
            // Passé à l'agent pendant son travail : son tour continue, rien de neuf ne démarre.
            this.file.shift();
            this.piecesParCle.delete(envoi.cle);
            this.transcrire((t) => changerEnvoi(t, envoi.cle, 'envoye'));
            continue;
          }
          const refs = envoi.pieces.length
            ? await joindrePieces((m, p) => this.canal.requete(m, p), session.id, this.profil, envoi.pieces)
            : [];
          const params = parametresEnvoi(this.dialecte, session, this.profil, texteAvecPieces(envoi.texte, envoi.pieces, refs), envoi.idEnvoi);
          // « Après sa réponse » : la cellule le garde en file au lieu de réorienter le tour en cours.
          await this.canal.requete('prompt.submit', envoi.mode === 'apres' ? { ...params, queued: true } : params);
          this.file.shift();
          this.piecesParCle.delete(envoi.cle);
          this.transcrire((t) => ({ ...changerEnvoi(t, envoi.cle, 'envoye'), enCours: true }));
        } catch (e) {
          if (e instanceof ErreurCanal && !e.envoye) return; // pas parti : il attend le réseau
          this.file.shift();
          this.transcrire((t) => changerEnvoi(t, envoi.cle, e instanceof ErreurCanal ? 'incertain' : 'echec'));
        }
      }
    } finally {
      this.envoiEnCours = false;
    }
  }

  /**
   * Passe un message à l'agent sans arrêter son tour : il le lit après son action en cours, répond
   * et continue. Ses pièces (photos, vidéos, fichiers) sont déposées près de lui et listées par
   * chemin. Faux si l'agent ne travaille plus : le message part alors comme un message normal.
   */
  private async glisser(session: SessionOuverte, texte: string, pieces: PieceEnvoi[]): Promise<boolean> {
    const fichiers = pieces.length
      ? await deposerPourGlisser((m, p) => this.canal.requete(m, p), session.id, this.profil, pieces)
      : [];
    const texteFinal = texteGlisse(texte, fichiers);
    const r = (await this.canal.requete('session.steer', { ...parametresArret(this.dialecte, session, this.profil), text: texteFinal })) as {
      status?: string;
    } | null;
    return r?.status !== 'rejected';
  }

  /** La conversation existe-t-elle côté cellule ? Sinon on la crée (une seule fois). */
  private sessionPrete(): Promise<SessionOuverte> {
    if (this.session) return Promise.resolve(this.session);
    if (!this.creationEnCours) {
      this.creationEnCours = this.canal
        .requete('session.create', parametresCreation(this.dialecte, this.profil, this.genererId()))
        .then((r) => {
          const session = lireSessionOuverte(r);
          this.session = session;
          this.changer({ idStocke: session.idStocke });
          return session;
        })
        .finally(() => {
          this.creationEnCours = null;
        });
    }
    return this.creationEnCours;
  }

  // --- Modèle de la conversation ------------------------------------------------------------

  /** Les modèles proposés par la cellule pour cette conversation, favoris du compte d'abord. */
  async modeles(favoris: Set<string>): Promise<Modeles> {
    const session = await this.sessionPrete();
    return lireModeles(await this.canal.requete('model.options', { session_id: session.id, profile: this.profil }), favoris);
  }

  /** Change le modèle de cette conversation seulement. Rend le message de confirmation si la
   *  cellule en demande une (modèle coûteux) : rappeler alors avec `confirme`. */
  async choisirModele(choix: ChoixModele, confirme = false): Promise<string | null> {
    const session = await this.sessionPrete();
    const r = await this.canal.requete('config.set', parametresChoix(session.id, this.profil, choix, confirme));
    return confirmationDemandee(r);
  }

  async arreter(): Promise<void> {
    if (!this.session) return;
    try {
      await this.canal.requete('session.interrupt', parametresArret(this.dialecte, this.session, this.profil));
    } catch {
      // l'événement de fin de tour (ou son absence) dira ce qu'il en est
    }
  }

  async repondre(idQuestion: string, choix: string): Promise<void> {
    const session = this.session;
    if (!session) return;
    this.transcrire((t) => marquerApprobation(t, idQuestion, () => choix));
    const ancienne = this.demandesAnciennes.get(idQuestion);
    if (ancienne) {
      this.demandesAnciennes.delete(idQuestion);
      ancienne(choix);
      return;
    }
    try {
      await this.canal.requete('approval.respond', parametresApprobation(session, this.profil, idQuestion, choix));
    } catch {
      this.transcrire((t) => marquerApprobation(t, idQuestion, () => ''));
    }
  }
}

/** Ce que la bulle montre d'une pièce (sans son contenu). */
function apercus(pieces: PieceEnvoi[]) {
  return pieces.map(({ cle, nom, nature, uri, taille }) => ({ cle, nom, nature, uri, taille }));
}
