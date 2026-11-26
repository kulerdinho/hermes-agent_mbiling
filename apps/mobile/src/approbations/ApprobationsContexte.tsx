import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { useGestionSession } from '@/auth/SessionContexte';
import type { GestionSession } from '@/auth/gestionSession';
import { lireAgents } from '@/cloud/agents';
import type { CanalCloud } from '@/cloud/canal';
import { useCanal } from '@/cloud/CanalContexte';
import { INTERVALLE_APPROBATIONS_MS } from '@/config/constantes';

import { RegistreApprobations, type EtatRegistre } from './registre';

const Contexte = createContext<RegistreApprobations | null>(null);

function creerRegistre(canal: CanalCloud, gestion: GestionSession): RegistreApprobations {
  return new RegistreApprobations(
    canal,
    async () => {
      const r = await gestion.appel('/api/profiles', { headers: { Accept: 'application/json' } });
      if (!r.ok) throw new Error(String(r.status));
      return lireAgents(await r.json()).map((a) => a.nom);
    },
    () => Date.now(),
  );
}

/** Les approbations en attente de tous les agents, tenues à jour tant que l'application est ouverte. */
export function FournisseurApprobations({ registre, children }: { registre?: RegistreApprobations; children: ReactNode }) {
  const canal = useCanal();
  const gestion = useGestionSession();
  const [instance] = useState(() => registre ?? creerRegistre(canal, gestion));

  useEffect(() => {
    instance.demarrer();
    let minuterie: ReturnType<typeof setInterval> | null = setInterval(() => instance.rafraichir(), INTERVALLE_APPROBATIONS_MS);
    const abonnement = AppState.addEventListener('change', (etat) => {
      if (etat === 'active' && !minuterie) {
        minuterie = setInterval(() => instance.rafraichir(), INTERVALLE_APPROBATIONS_MS);
      } else if (etat !== 'active' && minuterie) {
        clearInterval(minuterie);
        minuterie = null;
      }
    });
    return () => {
      abonnement.remove();
      if (minuterie) clearInterval(minuterie);
      instance.arreter();
    };
  }, [instance]);

  return <Contexte.Provider value={instance}>{children}</Contexte.Provider>;
}

export function useRegistreApprobations(): RegistreApprobations {
  const instance = useContext(Contexte);
  if (!instance) throw new Error('useRegistreApprobations doit être utilisé dans <FournisseurApprobations>.');
  return instance;
}

export function useApprobations(): EtatRegistre {
  const registre = useRegistreApprobations();
  return useSyncExternalStore(registre.abonner, registre.lireEtat, registre.lireEtat);
}
