import type { Transcription } from '@/discussion/transcription';

import { suiteAgent } from './appel';
import { DetecteurSilence, ErreurVoix, texteADire, type SonVoix } from './voix';

export type Phase = 'ecoute' | 'transcription' | 'reflexion' | 'approbation' | 'parle' | 'pause';

/** Ce qui ne s'affiche pas tel quel : l'écran le traduit. */
export type Probleme = '' | 'microRefuse' | 'microIndisponible' | 'nonConfiguree' | 'reseau' | 'echec' | 'erreurAgent' | 'arrete';

export type EtatAppel = { phase: Phase; entendu: string; probleme: Probleme };

export type Lecture = { fin: Promise<void>; couper: () => void };

/** Ce dont l'appel a besoin : le téléphone (micro, haut-parleur) et la cellule. Faux dans les tests. */
export type DependancesAppel = {
  autoriserMicro(): Promise<boolean>;
  demarrerEnregistrement(): Promise<void>;
  /** Base64 de la prise, ou null. */
  terminerEnregistrement(): Promise<string | null>;
  niveauMicro(): number | undefined;
  transcrire(base64: string): Promise<string>;
  demanderVoix(texte: string): Promise<SonVoix>;
  jouer(son: SonVoix): Promise<Lecture>;
  liberer(): Promise<void>;
  envoyer(texte: string): void;
  arreterAgent(): void;
  nombreBulles(): number;
  maintenant(): number;
  repeter(f: () => void, ms: number): () => void;
};

export const INTERVALLE_MESURE_MS = 150;

function probleme(e: unknown): Probleme {
  if (e instanceof ErreurVoix) return e.raison === 'reglage' ? 'nonConfiguree' : e.raison === 'reseau' ? 'reseau' : 'echec';
  return 'echec';
}

/**
 * Un appel vocal avec un agent : écoute → (silence) transcription → envoi → réflexion → réponse
 * dite avec la voix de l'agent → écoute… Tout part dans la conversation, comme un message écrit.
 */
export class AppelVocal {
  private etat: EtatAppel = { phase: 'pause', entendu: '', probleme: '' };
  private abonnes = new Set<() => void>();
  private actif = false;
  private arretMesure: (() => void) | null = null;
  private lecture: Lecture | null = null;
  private depuis = 0;
  /** Incrémenté à chaque changement de prise : une suite asynchrone périmée s'arrête. */
  private generation = 0;

  constructor(private readonly d: DependancesAppel) {}

  lireEtat = (): EtatAppel => this.etat;

  abonner = (rappel: () => void): (() => void) => {
    this.abonnes.add(rappel);
    return () => this.abonnes.delete(rappel);
  };

  private changer(partiel: Partial<EtatAppel>): void {
    this.etat = { ...this.etat, ...partiel };
    for (const r of this.abonnes) r();
  }

  private arreterMesure(): void {
    this.arretMesure?.();
    this.arretMesure = null;
  }

  async decrocher(): Promise<void> {
    this.actif = true;
    this.changer({ phase: 'pause', entendu: '', probleme: '' });
    if (!(await this.d.autoriserMicro())) {
      this.changer({ probleme: 'microRefuse' });
      return;
    }
    await this.ecouter();
  }

  async raccrocher(): Promise<void> {
    this.actif = false;
    this.generation++;
    this.arreterMesure();
    this.lecture?.couper();
    this.lecture = null;
    try {
      await this.d.terminerEnregistrement();
    } catch {
      // rien à arrêter
    }
    await this.d.liberer().catch(() => undefined);
    this.changer({ phase: 'pause' });
  }

  private async ecouter(): Promise<void> {
    if (!this.actif) return;
    const g = ++this.generation;
    this.arreterMesure();
    try {
      await this.d.demarrerEnregistrement();
    } catch {
      if (g === this.generation) this.changer({ phase: 'pause', probleme: 'microIndisponible' });
      return;
    }
    if (!this.actif || g !== this.generation) return;
    this.changer({ phase: 'ecoute' });
    const detecteur = new DetecteurSilence();
    this.arretMesure = this.d.repeter(() => {
      if (this.etat.phase !== 'ecoute' || g !== this.generation) return;
      const r = detecteur.mesurer(this.d.niveauMicro(), this.d.maintenant());
      if (r === 'fin') void this.finirPhrase();
      else if (r === 'rien') {
        this.arreterMesure();
        void this.d.terminerEnregistrement().then(() => this.ecouter(), () => this.ecouter());
      }
    }, INTERVALLE_MESURE_MS);
  }

  /** Silence après la phrase, ou « J'ai fini » : transcription puis envoi à l'agent. */
  async finirPhrase(): Promise<void> {
    if (this.etat.phase !== 'ecoute') return;
    const g = ++this.generation;
    this.arreterMesure();
    this.changer({ phase: 'transcription' });
    try {
      const son = await this.d.terminerEnregistrement();
      const texte = son ? await this.d.transcrire(son) : '';
      if (!this.actif || g !== this.generation) return;
      if (!texte) return void (await this.ecouter());
      this.depuis = this.d.nombreBulles();
      this.d.envoyer(texte);
      this.changer({ phase: 'reflexion', entendu: texte, probleme: '' });
    } catch (e) {
      if (this.actif && g === this.generation) this.changer({ phase: 'pause', probleme: probleme(e) });
    }
  }

  /** À chaque changement de la conversation : la réponse de l'agent est-elle prête ? */
  suivre(t: Transcription): void {
    const p = this.etat.phase;
    if (!this.actif || (p !== 'reflexion' && p !== 'approbation')) return;
    const suite = suiteAgent(t, this.depuis);
    if (suite.type === 'approbation') {
      if (p !== 'approbation') this.changer({ phase: 'approbation' });
    } else if (suite.type === 'attente') {
      if (p === 'approbation') this.changer({ phase: 'reflexion' });
    } else if (suite.type === 'reponse') void this.dire(suite.texte);
    else {
      this.changer({ probleme: suite.type === 'erreur' ? 'erreurAgent' : 'arrete' });
      void this.ecouter();
    }
  }

  private async dire(texte: string): Promise<void> {
    const g = ++this.generation;
    this.changer({ phase: 'parle' });
    try {
      const phrase = texteADire(texte);
      if (phrase) {
        const son = await this.d.demanderVoix(phrase);
        if (!this.actif || g !== this.generation) return;
        this.lecture = await this.d.jouer(son);
        await this.lecture.fin;
        this.lecture = null;
      }
    } catch (e) {
      if (this.actif && g === this.generation) this.changer({ probleme: probleme(e) });
    }
    if (this.actif && g === this.generation) await this.ecouter();
  }

  /** Bouton du milieu : finir la phrase, couper la réponse, arrêter l'agent, ou reprendre. */
  action(): void {
    switch (this.etat.phase) {
      case 'ecoute':
        void this.finirPhrase();
        break;
      case 'parle':
        this.lecture?.couper();
        this.lecture = null;
        void this.ecouter();
        break;
      case 'reflexion':
        this.d.arreterAgent();
        break;
      case 'pause':
        this.changer({ probleme: '' });
        void this.ecouter();
        break;
      default:
        break;
    }
  }
}
