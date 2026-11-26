import * as Crypto from 'expo-crypto';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AppState } from 'react-native';

import type { GestionSession } from '@/auth/gestionSession';
import { useGestionSession, useSession } from '@/auth/SessionContexte';
import { adresseServeur } from '@/config/serveur';
import { Discussion } from '@/discussion/discussion';

import { lireAgents, type Agent } from './agents';
import { CanalCloud, type EtatCanal, type SocketMinimal } from './canal';
import { lireListe, type ResumeSession } from './dialecte';

const Contexte = createContext<CanalCloud | null>(null);

/** Le vrai canal : ticket demandé avec la session de l'utilisateur, WebSocket de React Native. */
function creerCanal(gestion: GestionSession): CanalCloud {
  return new CanalCloud({
    serveur: adresseServeur(),
    async obtenirTicket() {
      const reponse = await gestion.appel('/api/auth/ws-ticket', { method: 'POST', headers: { Accept: 'application/json' } });
      if (!reponse.ok) throw new Error(`Ticket refusé (${reponse.status}).`);
      const corps = (await reponse.json()) as { ticket?: unknown };
      if (typeof corps.ticket !== 'string') throw new Error('Ticket illisible.');
      return corps.ticket;
    },
    // Le WebSocket de React Native a ces membres ; ses types de gestionnaires sont plus précis.
    creerSocket: (url) => new WebSocket(url) as unknown as SocketMinimal,
    maintenantMs: () => Date.now(),
  });
}

/**
 * Le canal en direct avec la cellule, ouvert tant que l'utilisateur est connecté et que
 * l'application est au premier plan (fermé en arrière-plan : le téléphone le couperait de toute façon).
 */
export function FournisseurCanal({ canal, children }: { canal?: CanalCloud; children: ReactNode }) {
  const gestion = useGestionSession();
  const session = useSession();
  const [instance] = useState(() => canal ?? creerCanal(gestion));

  const connecte = session.statut === 'connecte';
  useEffect(() => {
    if (!connecte) {
      instance.fermer();
      return;
    }
    instance.ouvrir().catch(() => undefined);
    const abonnement = AppState.addEventListener('change', (etat) => {
      if (etat === 'active') instance.ouvrir().catch(() => undefined);
      else if (etat === 'background') instance.fermer();
    });
    return () => {
      abonnement.remove();
      instance.fermer();
    };
  }, [instance, connecte]);

  return <Contexte.Provider value={instance}>{children}</Contexte.Provider>;
}

export function useCanal(): CanalCloud {
  const instance = useContext(Contexte);
  if (!instance) throw new Error('useCanal doit être utilisé dans <FournisseurCanal>.');
  return instance;
}

export function useEtatCanal(): EtatCanal {
  const canal = useCanal();
  return useSyncExternalStore(canal.surEtat, canal.lireEtat, canal.lireEtat);
}

type Chargement<T> = { donnees: T | null; erreur: boolean; recharger(): void };

/** Chaque résultat garde l'adresse qui l'a produit : jamais les données d'un autre agent à l'écran. */
type Resultat<T> = { cle: string; donnees: T | null; erreur: boolean };

function useChargementRest<T>(chemin: string | null, lire: (corps: unknown) => T): Chargement<T> {
  const gestion = useGestionSession();
  const [tour, setTour] = useState(0);
  const [resultat, setResultat] = useState<Resultat<T>>({ cle: '', donnees: null, erreur: false });
  const cle = chemin ? `${chemin}#${tour}` : '';

  useEffect(() => {
    if (!chemin) return;
    let annule = false;
    gestion
      .appel(chemin, { headers: { Accept: 'application/json' } })
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        const lu = lire(await r.json());
        if (!annule) setResultat({ cle, donnees: lu, erreur: false });
      })
      .catch(() => {
        if (!annule) setResultat({ cle, donnees: null, erreur: true });
      });
    return () => {
      annule = true;
    };
    // `lire` est une fonction de module, stable ; `cle` découle de `chemin` et `tour`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gestion, chemin, tour]);

  const recharger = useCallback(() => setTour((n) => n + 1), []);
  // Pendant un rechargement, on garde l'affichage précédent de la même adresse.
  const meme = resultat.cle === cle || (chemin !== null && resultat.cle.startsWith(`${chemin}#`));
  return { donnees: meme ? resultat.donnees : null, erreur: resultat.cle === cle && resultat.erreur, recharger };
}

export function useAgents(): Chargement<Agent[]> {
  return useChargementRest('/api/profiles', lireAgents);
}

export function useConversations(profil: string | null): Chargement<ResumeSession[]> {
  const chemin = profil ? `/api/sessions?limit=30&order=recent&profile=${encodeURIComponent(profil)}` : null;
  return useChargementRest(chemin, lireListe);
}

/** Une discussion vivante, le temps que l'écran est affiché. */
export function useDiscussion(profil: string, idStocke: string | null) {
  const canal = useCanal();
  const discussion = useMemo(
    () => new Discussion(canal, profil, idStocke, () => Crypto.randomUUID()),
    [canal, profil, idStocke],
  );
  useEffect(() => {
    discussion.demarrer();
    return () => discussion.arreterEcoute();
  }, [discussion]);
  const etat = useSyncExternalStore(discussion.abonner, discussion.lireEtat, discussion.lireEtat);
  return { discussion, etat };
}
