/**
 * Quand un glissement de carte vaut une décision. Pur, sans React Native, pour être testé.
 *
 * - à droite : approuver ; à gauche : refuser ;
 * - il faut dépasser un tiers de la largeur, ou lancer la carte assez vite dans un sens ;
 * - un geste trop court ou hésitant ramène la carte au centre.
 */
export type Decision = 'approuver' | 'refuser';

export const SEUIL_DISTANCE = 0.33;
export const SEUIL_VITESSE = 0.8;

export function decisionGeste(deplacementX: number, vitesseX: number, largeur: number): Decision | null {
  const loin = Math.abs(deplacementX) >= largeur * SEUIL_DISTANCE;
  const lance = Math.abs(vitesseX) >= SEUIL_VITESSE && Math.sign(vitesseX) === Math.sign(deplacementX) && Math.abs(deplacementX) > 20;
  if (!loin && !lance) return null;
  return deplacementX > 0 ? 'approuver' : 'refuser';
}

/** Inclinaison de la carte pendant le geste (degrés), bornée. */
export function inclinaison(deplacementX: number, largeur: number): number {
  const max = 12;
  return Math.max(-max, Math.min(max, (deplacementX / Math.max(1, largeur)) * max * 1.5));
}
