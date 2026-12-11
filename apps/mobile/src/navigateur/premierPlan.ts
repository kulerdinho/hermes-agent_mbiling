import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

/** Vrai tant que l'application est au premier plan : en arrière-plan, plus aucune capture n'est demandée. */
export function usePremierPlan(): boolean {
  const [actif, setActif] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const abonnement = AppState.addEventListener('change', (etat) => setActif(etat === 'active'));
    return () => abonnement.remove();
  }, []);
  return actif;
}
