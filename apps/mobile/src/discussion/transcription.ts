/**
 * La conversation telle que l'écran l'affiche : une suite de bulles, construite à partir de
 * l'historique de la cellule puis des événements en direct. Fonctions pures, sans réseau.
 */
import type { MessageHistorique } from '@/cloud/dialecte';

import type { ApercuPiece } from './pieces';

export type EtatEnvoi = 'envoi' | 'envoye' | 'incertain' | 'echec';

/**
 * Message envoyé pendant que l'agent travaille : `normal` l'interrompt et le réoriente (réglage de
 * la cellule), `apres` attend la fin de sa réponse, `glisser` lui est passé sans l'arrêter.
 */
export type ModeEnvoi = 'normal' | 'apres' | 'glisser';

export type Bulle =
  | { cle: string; type: 'utilisateur'; texte: string; etat: EtatEnvoi; pieces?: ApercuPiece[]; mode?: Exclude<ModeEnvoi, 'normal'> }
  | { cle: string; type: 'agent'; texte: string; enCours: boolean }
  | { cle: string; type: 'outil'; idOutil: string; nom: string; contexte: string; resume: string; enCours: boolean }
  | { cle: string; type: 'erreur'; texte: string }
  | { cle: string; type: 'info'; code: 'arrete' }
  /** Résultat d'une commande « / » (aide, état, réglage…). */
  | { cle: string; type: 'sortie'; commande: string; texte: string }
  | {
      cle: string;
      type: 'approbation';
      idQuestion: string;
      commande: string;
      description: string;
      choix: string[];
      reponse?: string;
    }
  | {
      cle: string;
      type: 'question';
      /** `prompt_id` (canonique) ou `<id de la demande>:<qid>` (ancien). */
      idQuestion: string;
      question: string;
      choix: string[];
      multiple: boolean;
      /** Réponse donnée ; '' = passée ; 'reglee' = réglée ailleurs. */
      reponse?: string;
    };

export type Transcription = {
  bulles: Bulle[];
  /** Un tour de l'agent est en cours (réponse ou outils). */
  enCours: boolean;
  /** Texte reçu depuis le début du tour (pour ne pas doubler la réponse finale). */
  texteDuTour: string;
};

export const VIDE: Transcription = { bulles: [], enCours: false, texteDuTour: '' };

let compteur = 0;
const nouvelleCle = (prefixe: string) => `${prefixe}-${++compteur}`;

function chaine(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** Le texte d'un message de l'historique : `text`, ou `content` (chaîne ou morceaux `{type: 'text'}`). */
export function texteMessage(m: MessageHistorique): string {
  if (typeof m.text === 'string' && m.text) return m.text;
  if (typeof m.content === 'string') return m.content;
  if (Array.isArray(m.content)) {
    return m.content
      .map((p) => (p && typeof p === 'object' && (p as { type?: unknown }).type === 'text' ? chaine((p as { text?: unknown }).text) : ''))
      .join('');
  }
  return '';
}

/** Historique de la cellule → bulles. Les messages cachés et système ne sont pas montrés. */
export function depuisHistorique(messages: MessageHistorique[]): Transcription {
  const bulles: Bulle[] = [];
  for (const m of messages) {
    if (m.display_kind === 'hidden') continue;
    const t = texteMessage(m).trim();
    if (m.role === 'user' && t) bulles.push({ cle: nouvelleCle('h'), type: 'utilisateur', texte: t, etat: 'envoye' });
    else if (m.role === 'assistant' && t) bulles.push({ cle: nouvelleCle('h'), type: 'agent', texte: t, enCours: false });
    else if (m.role === 'tool' && m.name) {
      bulles.push({
        cle: nouvelleCle('h'),
        type: 'outil',
        idOutil: chaine(m.tool_call_id),
        nom: m.name,
        contexte: chaine(m.context),
        resume: '',
        enCours: false,
      });
    }
  }
  return { bulles, enCours: false, texteDuTour: '' };
}

function fermerTexteOuvert(bulles: Bulle[]): Bulle[] {
  return bulles.map((b) => (b.type === 'agent' && b.enCours ? { ...b, enCours: false } : b));
}

function fermerTout(bulles: Bulle[]): Bulle[] {
  return bulles.map((b) => ((b.type === 'agent' || b.type === 'outil') && b.enCours ? { ...b, enCours: false } : b));
}

/** Applique un événement en direct de la cellule. Les types inconnus ne changent rien. */
export function appliquerEvenement(t: Transcription, type: string, payload: Record<string, unknown>): Transcription {
  const bulles = t.bulles;
  switch (type) {
    case 'message.start':
      return { ...t, enCours: true, texteDuTour: '' };

    case 'message.delta': {
      if (payload.text === null) return { ...t, bulles: fermerTexteOuvert(bulles) };
      const morceau = chaine(payload.text);
      if (!morceau) return t;
      const derniere = bulles[bulles.length - 1];
      const suite =
        derniere?.type === 'agent' && derniere.enCours
          ? [...bulles.slice(0, -1), { ...derniere, texte: derniere.texte + morceau }]
          : [...bulles, { cle: nouvelleCle('a'), type: 'agent' as const, texte: morceau, enCours: true }];
      return { bulles: suite, enCours: true, texteDuTour: t.texteDuTour + morceau };
    }

    case 'message.interim': {
      const fermees = fermerTexteOuvert(bulles);
      const morceau = chaine(payload.text).trim();
      if (payload.already_streamed === true || !morceau) return { ...t, bulles: fermees };
      return {
        ...t,
        bulles: [...fermees, { cle: nouvelleCle('a'), type: 'agent', texte: morceau, enCours: false }],
        texteDuTour: t.texteDuTour + morceau,
      };
    }

    case 'tool.start':
      return {
        ...t,
        enCours: true,
        bulles: [
          ...fermerTexteOuvert(bulles),
          {
            cle: nouvelleCle('o'),
            type: 'outil',
            idOutil: chaine(payload.tool_id),
            nom: chaine(payload.name),
            contexte: chaine(payload.context),
            resume: '',
            enCours: true,
          },
        ],
      };

    case 'tool.complete': {
      const id = chaine(payload.tool_id);
      return {
        ...t,
        bulles: bulles.map((b) =>
          b.type === 'outil' && b.idOutil === id ? { ...b, enCours: false, resume: chaine(payload.summary) } : b,
        ),
      };
    }

    case 'message.complete': {
      let suite = fermerTout(bulles);
      const final = chaine(payload.text).trim();
      if (final && !t.texteDuTour.trim()) {
        suite = [...suite, { cle: nouvelleCle('a'), type: 'agent', texte: final, enCours: false }];
      }
      if (payload.status === 'error') {
        suite = [...suite, { cle: nouvelleCle('e'), type: 'erreur', texte: chaine(payload.error) }];
      } else if (payload.status === 'interrupted') {
        suite = [...suite, { cle: nouvelleCle('i'), type: 'info', code: 'arrete' }];
      }
      return { bulles: suite, enCours: false, texteDuTour: '' };
    }

    case 'error':
      return {
        bulles: [...fermerTout(bulles), { cle: nouvelleCle('e'), type: 'erreur', texte: chaine(payload.message) }],
        enCours: false,
        texteDuTour: '',
      };

    case 'session.info':
      return typeof payload.running === 'boolean' ? { ...t, enCours: payload.running } : t;

    case 'approval.request':
      return ajouterApprobation(t, {
        idQuestion: chaine(payload.prompt_id),
        commande: chaine(payload.command),
        description: chaine(payload.description),
        choix: Array.isArray(payload.choices) ? payload.choices.map(String) : [],
      });

    case 'clarify.request':
      return ajouterQuestion(t, {
        idQuestion: chaine(payload.prompt_id),
        question: chaine(payload.question),
        choix: Array.isArray(payload.choices) ? payload.choices.map(String) : [],
        multiple: payload.multi_select === true,
      });

    case 'clarify.settled':
    case 'clarify.cancelled':
      return marquerQuestion(t, chaine(payload.prompt_id), (r) => r ?? 'reglee');

    case 'approval.settled':
    case 'approval.cancelled':
      return marquerApprobation(t, chaine(payload.prompt_id), (r) => r ?? 'reglee');

    default:
      return t;
  }
}

export function ajouterApprobation(
  t: Transcription,
  q: { idQuestion: string; commande: string; description: string; choix: string[] },
): Transcription {
  if (!q.idQuestion || t.bulles.some((b) => b.type === 'approbation' && b.idQuestion === q.idQuestion)) return t;
  return { ...t, bulles: [...fermerTexteOuvert(t.bulles), { cle: nouvelleCle('q'), type: 'approbation', ...q }] };
}

export function ajouterQuestion(
  t: Transcription,
  q: { idQuestion: string; question: string; choix: string[]; multiple: boolean },
): Transcription {
  if (!q.idQuestion || t.bulles.some((b) => b.type === 'question' && b.idQuestion === q.idQuestion)) return t;
  return {
    ...t,
    bulles: [...fermerTexteOuvert(t.bulles), { cle: nouvelleCle('c'), type: 'question', ...q, multiple: q.multiple && q.choix.length > 0 }],
  };
}

export function marquerQuestion(
  t: Transcription,
  idQuestion: string,
  reponse: (actuelle: string | undefined) => string | undefined,
): Transcription {
  return {
    ...t,
    bulles: t.bulles.map((b) => (b.type === 'question' && b.idQuestion === idQuestion ? { ...b, reponse: reponse(b.reponse) } : b)),
  };
}

export function marquerApprobation(
  t: Transcription,
  idQuestion: string,
  reponse: (actuelle: string | undefined) => string,
): Transcription {
  return {
    ...t,
    bulles: t.bulles.map((b) =>
      b.type === 'approbation' && b.idQuestion === idQuestion ? { ...b, reponse: reponse(b.reponse) } : b,
    ),
  };
}

// --- Envois de l'utilisateur ---------------------------------------------------------------------

export function ajouterEnvoi(
  t: Transcription,
  cle: string,
  texteEnvoi: string,
  etat: EtatEnvoi,
  pieces?: ApercuPiece[],
  mode: ModeEnvoi = 'normal',
): Transcription {
  const bulle: Bulle = {
    cle,
    type: 'utilisateur',
    texte: texteEnvoi,
    etat,
    ...(pieces?.length ? { pieces } : {}),
    ...(mode !== 'normal' ? { mode } : {}),
  };
  return { ...t, bulles: [...t.bulles, bulle] };
}

export function ajouterSortie(t: Transcription, cle: string, commande: string, texteSortie: string): Transcription {
  return { ...t, bulles: [...t.bulles, { cle, type: 'sortie', commande, texte: texteSortie }] };
}

export function changerEnvoi(t: Transcription, cle: string, etat: EtatEnvoi): Transcription {
  return {
    ...t,
    bulles: t.bulles.map((b) => (b.type === 'utilisateur' && b.cle === cle ? { ...b, etat } : b)),
  };
}
