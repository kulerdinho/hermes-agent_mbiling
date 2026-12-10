import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { useGestionSession, useSession } from '@/auth/SessionContexte';

import type { ModeAffichage } from './theme';

const MODE_PAR_DEFAUT: ModeAffichage = 'sombre';

/**
 * Le mode d'affichage est une préférence du compte, rangée sur la cellule
 * (`/api/ui-preferences`, clé partagée avec Mbiling Desktop et Mbiling Web) :
 * clair sur le Desktop, clair ici aussi. Relu à chaque retour dans l'application.
 */
export const CLE_MODE = 'mbiling-desktop-mode-v1';
const CHEMIN = '/api/ui-preferences';

const VERS_MODE: Record<string, ModeAffichage> = { dark: 'sombre', light: 'clair', system: 'systeme' };
const VERS_PREFERENCE: Record<ModeAffichage, string> = { sombre: 'dark', clair: 'light', systeme: 'system' };

export function modeDepuisPreferences(corps: unknown): ModeAffichage | null {
  const valeurs = (corps as { values?: Record<string, unknown> } | null)?.values;
  const brute = valeurs?.[CLE_MODE];
  return typeof brute === 'string' ? (VERS_MODE[brute] ?? null) : null;
}

export function preferencePourMode(mode: ModeAffichage): Record<string, string> {
  return { [CLE_MODE]: VERS_PREFERENCE[mode] };
}

type ValeurMode = { mode: ModeAffichage; changer(mode: ModeAffichage): void };

const Contexte = createContext<ValeurMode>({ mode: MODE_PAR_DEFAUT, changer: () => undefined });

export function FournisseurMode({ children }: { children: ReactNode }) {
  const gestion = useGestionSession();
  const connecte = useSession().statut === 'connecte';
  const [mode, setMode] = useState<ModeAffichage>(MODE_PAR_DEFAUT);

  useEffect(() => {
    if (!connecte) return;
    let actif = true;
    const relire = () =>
      gestion
        .appel(CHEMIN, { headers: { Accept: 'application/json' } })
        .then(async (r) => (r.ok ? modeDepuisPreferences(await r.json()) : null))
        .then((lu) => {
          if (actif && lu) setMode(lu);
        })
        .catch(() => undefined);
    relire();
    const abonnement = AppState.addEventListener('change', (etat) => {
      if (etat === 'active') relire();
    });
    return () => {
      actif = false;
      abonnement.remove();
    };
  }, [gestion, connecte]);

  const changer = useCallback(
    (suivant: ModeAffichage) => {
      setMode(suivant);
      gestion
        .appel(CHEMIN, {
          method: 'PATCH',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({ values: preferencePourMode(suivant) }),
        })
        .catch(() => undefined);
    },
    [gestion],
  );

  const valeur = useMemo(() => ({ mode, changer }), [mode, changer]);
  return <Contexte.Provider value={valeur}>{children}</Contexte.Provider>;
}

export function useModeAffichage(): ValeurMode {
  return useContext(Contexte);
}
