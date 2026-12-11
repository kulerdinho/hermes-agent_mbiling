import * as LocalAuthentication from 'expo-local-authentication';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { ecrirePreference, lirePreference } from '@/auth/coffre';
import { DELAI_VERROU_MS } from '@/config/constantes';
import { t } from '@/i18n';

import { RegleVerrou } from './regleVerrou';

const PREFERENCE = 'verrou';

type Verrou = {
  /** Préférence lue : null tant que le coffre n'a pas répondu. */
  actif: boolean | null;
  verrouille: boolean;
  disponible: boolean;
  activer(actif: boolean): Promise<boolean>;
  deverrouiller(): Promise<boolean>;
};

const Contexte = createContext<Verrou | null>(null);

async function biometrieDisponible(): Promise<boolean> {
  try {
    return (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
  } catch {
    return false;
  }
}

async function demanderEmpreinte(): Promise<boolean> {
  const resultat = await LocalAuthentication.authenticateAsync({
    promptMessage: t('verrou.invite'),
    cancelLabel: t('commun.annuler'),
  });
  return resultat.success;
}

/** Verrou de l'application par empreinte ou Face ID (option de l'utilisateur, dans Réglages). */
export function FournisseurVerrou({ children }: { children: ReactNode }) {
  // Objet mutable propre au fournisseur : une référence, pas une valeur de rendu.
  const regle = useRef(new RegleVerrou(false, DELAI_VERROU_MS));
  const [actif, setActif] = useState<boolean | null>(null);
  const [verrouille, setVerrouille] = useState(false);
  const [disponible, setDisponible] = useState(false);

  useEffect(() => {
    let annule = false;
    (async () => {
      const [pref, dispo] = await Promise.all([lirePreference(PREFERENCE).catch(() => null), biometrieDisponible()]);
      if (annule) return;
      const voulu = pref === '1' && dispo;
      regle.current.demarrer(voulu);
      setDisponible(dispo);
      setActif(voulu);
      setVerrouille(voulu);
    })();
    return () => {
      annule = true;
    };
  }, []);

  useEffect(() => {
    const abonnement = AppState.addEventListener('change', (etat) => {
      if (etat === 'background') regle.current.passeEnArrierePlan(Date.now());
      if (etat === 'active') {
        regle.current.revientAuPremierPlan(Date.now());
        setVerrouille(regle.current.verrouille);
      }
    });
    return () => abonnement.remove();
  }, []);

  const deverrouiller = useCallback(async () => {
    const ok = await demanderEmpreinte();
    if (ok) {
      regle.current.deverrouiller();
      setVerrouille(false);
    }
    return ok;
  }, []);

  const activer = useCallback(
    async (voulu: boolean) => {
      // Activer ou désactiver demande l'empreinte : personne d'autre ne peut changer l'option.
      if (!(await biometrieDisponible()) || !(await demanderEmpreinte())) return false;
      await ecrirePreference(PREFERENCE, voulu ? '1' : null);
      regle.current.activer(voulu);
      setActif(voulu);
      return true;
    },
    [],
  );

  const valeur = useMemo(
    () => ({ actif, verrouille, disponible, activer, deverrouiller }),
    [actif, verrouille, disponible, activer, deverrouiller],
  );
  return <Contexte.Provider value={valeur}>{children}</Contexte.Provider>;
}

export function useVerrou(): Verrou {
  const valeur = useContext(Contexte);
  if (!valeur) throw new Error('useVerrou doit être utilisé dans <FournisseurVerrou>.');
  return valeur;
}
