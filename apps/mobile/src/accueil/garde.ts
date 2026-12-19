/**
 * Garde des premiers pas, comme `useGardeAccueil` de Mbiling Web : tant que `GET /api/accueil`
 * dit `actif && !fait`, l'application ouvre les premiers pas au lieu du tableau de bord.
 * Sans réponse du Cloud, on laisse passer (comme le web).
 */
import { useEffect, useSyncExternalStore } from 'react';

import { creerAccueilApi, type AppelCellule } from './accueil';

export type EtatGarde = { charge: boolean; actif: boolean; fait: boolean };

const PAR_DEFAUT: EtatGarde = { charge: false, actif: false, fait: true };
let garde: EtatGarde = PAR_DEFAUT;
/** Fin des premiers pas notée sur ce téléphone : la garde laisse passer jusqu'au prochain lancement. */
let faitIci = false;
const abonnes = new Set<() => void>();

function publier(suite: EtatGarde): void {
  garde = suite;
  for (const f of abonnes) f();
}

/** Décision de la garde : vrai s'il faut ouvrir les premiers pas. */
export function doitOuvrirPremiersPas(e: EtatGarde): boolean {
  return e.charge && e.actif && !e.fait;
}

export async function chargerGarde(appel: AppelCellule): Promise<EtatGarde> {
  try {
    const e = await creerAccueilApi(appel).etat();
    publier({ charge: true, actif: e.actif, fait: e.fait || faitIci });
  } catch {
    publier({ charge: true, actif: false, fait: true });
  }
  return garde;
}

/** Appelé à la fin du parcours : la garde laisse passer vers le tableau de bord. */
export function marquerAccueilFait(): void {
  faitIci = true;
  publier({ ...garde, charge: true, fait: true });
}

/** Relit l'état à chaque ouverture des onglets (après une connexion, par exemple). */
export function useGardeAccueil(appel: AppelCellule): EtatGarde {
  useEffect(() => {
    void chargerGarde(appel);
  }, [appel]);
  return useSyncExternalStore(
    (f) => {
      abonnes.add(f);
      return () => abonnes.delete(f);
    },
    () => garde,
    () => garde,
  );
}

/** Pour les tests. */
export function reinitialiserGarde(): void {
  garde = PAR_DEFAUT;
  faitIci = false;
}
