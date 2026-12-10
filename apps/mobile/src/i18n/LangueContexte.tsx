import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { ecrirePreference, lirePreference } from '@/auth/coffre';
import { useGestionSession, useSession } from '@/auth/SessionContexte';

import { definirLangue, LANGUE_PAR_DEFAUT, langueDepuis, type Langue } from './index';

/**
 * La langue de l'application suit `display.language` de la cellule, comme Mbiling Web et
 * Mbiling Desktop : changée sur l'un, elle change sur les autres. Le téléphone en garde une
 * copie pour s'afficher tout de suite dans la bonne langue au démarrage.
 */
const CHEMIN = '/api/config';
const CLE_LOCALE = 'langue';

export function langueDeConfig(config: unknown): Langue | null {
  const affichage = (config as { display?: { language?: unknown } } | null)?.display;
  return langueDepuis(affichage?.language);
}

export function configAvecLangue(config: Record<string, unknown>, langue: Langue): Record<string, unknown> {
  const affichage = config.display && typeof config.display === 'object' ? (config.display as Record<string, unknown>) : {};
  return { ...config, display: { ...affichage, language: langue } };
}

function langueDuTelephone(): Langue {
  try {
    return langueDepuis(Intl.DateTimeFormat().resolvedOptions().locale) ?? LANGUE_PAR_DEFAUT;
  } catch {
    return LANGUE_PAR_DEFAUT;
  }
}

type ValeurLangue = { langue: Langue; changer(langue: Langue): void };

const Contexte = createContext<ValeurLangue>({ langue: LANGUE_PAR_DEFAUT, changer: () => undefined });

export function FournisseurLangue({ children }: { children: ReactNode }) {
  const gestion = useGestionSession();
  const connecte = useSession().statut === 'connecte';
  const [langue, setLangue] = useState<Langue>(() => {
    const initiale = langueDuTelephone();
    definirLangue(initiale);
    return initiale;
  });

  const appliquer = useCallback((suivante: Langue) => {
    definirLangue(suivante);
    setLangue(suivante);
    ecrirePreference(CLE_LOCALE, suivante).catch(() => undefined);
  }, []);

  useEffect(() => {
    lirePreference(CLE_LOCALE)
      .then((gardee) => {
        const lue = langueDepuis(gardee);
        if (lue) appliquer(lue);
      })
      .catch(() => undefined);
  }, [appliquer]);

  useEffect(() => {
    if (!connecte) return;
    let actif = true;
    const relire = () =>
      gestion
        .appel(CHEMIN, { headers: { Accept: 'application/json' } })
        .then(async (r) => (r.ok ? langueDeConfig(await r.json()) : null))
        .then((lue) => {
          if (actif && lue) appliquer(lue);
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
  }, [gestion, connecte, appliquer]);

  const changer = useCallback(
    (suivante: Langue) => {
      appliquer(suivante);
      gestion
        .appel(CHEMIN, { headers: { Accept: 'application/json' } })
        .then(async (r) => {
          if (!r.ok) throw new Error(String(r.status));
          const config = (await r.json()) as Record<string, unknown>;
          if (langueDeConfig(config) === suivante) return;
          await gestion.appel(CHEMIN, {
            method: 'PUT',
            headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
            body: JSON.stringify({ config: configAvecLangue(config, suivante) }),
          });
        })
        .catch(() => undefined);
    },
    [gestion, appliquer],
  );

  const valeur = useMemo(() => ({ langue, changer }), [langue, changer]);
  // Les écrans lisent leurs textes avec t() en s'affichant : on les redessine tous quand la
  // langue change.
  return (
    <Contexte.Provider value={valeur}>
      <Fragment key={langue}>{children}</Fragment>
    </Contexte.Provider>
  );
}

export function useLangue(): ValeurLangue {
  return useContext(Contexte);
}
