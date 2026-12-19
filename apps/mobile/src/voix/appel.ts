import type { Transcription } from '@/discussion/transcription';

/** Où en est l'agent depuis la dernière phrase envoyée pendant l'appel. Fonction pure. */
export type SuiteAgent =
  | { type: 'attente' }
  | { type: 'approbation' }
  | { type: 'reponse'; texte: string }
  | { type: 'erreur' }
  | { type: 'arrete' };

/**
 * `depuis` : nombre de bulles au moment de l'envoi. La réponse est la dernière bulle de l'agent
 * apparue après, une fois le tour terminé.
 */
export function suiteAgent(t: Transcription, depuis: number): SuiteAgent {
  const nouvelles = t.bulles.slice(depuis);
  if (nouvelles.some((b) => (b.type === 'approbation' && !b.reponse) || (b.type === 'question' && b.reponse === undefined))) {
    return { type: 'approbation' };
  }
  if (t.enCours) return { type: 'attente' };
  const agent = [...nouvelles].reverse().find((b) => b.type === 'agent' && !b.enCours);
  if (agent && agent.type === 'agent' && agent.texte.trim()) return { type: 'reponse', texte: agent.texte };
  if (nouvelles.some((b) => b.type === 'erreur')) return { type: 'erreur' };
  if (nouvelles.some((b) => b.type === 'info')) return { type: 'arrete' };
  return { type: 'attente' };
}
