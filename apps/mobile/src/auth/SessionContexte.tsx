import * as Crypto from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';
import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { INTERVALLE_VERIFICATION_MS, RETOUR_CONNEXION } from '@/config/constantes';
import { adresseServeur } from '@/config/serveur';

import { coffreTelephone } from './coffre';
import { GestionSession, type EtatSession } from './gestionSession';

WebBrowser.maybeCompleteAuthSession();

export function creerGestionSession(): GestionSession {
  return new GestionSession({
    serveur: adresseServeur(),
    retour: RETOUR_CONNEXION,
    requete: (entree, init) => fetch(entree, init),
    coffre: coffreTelephone,
    async ouvrirConnexion(url, retour) {
      const resultat = await WebBrowser.openAuthSessionAsync(url, retour, {
        preferEphemeralSession: false,
        showInRecents: false,
      });
      return resultat.type === 'success' ? { type: 'succes', url: resultat.url } : { type: 'annule' };
    },
    aleatoire: (taille) => Crypto.getRandomBytes(taille),
    sha256Base64: (texte) =>
      Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, texte, {
        encoding: Crypto.CryptoEncoding.BASE64,
      }),
    maintenantMs: () => Date.now(),
  });
}

const Contexte = createContext<GestionSession | null>(null);

/**
 * Fournit la session à toute l'application. Vérifie la session au retour au premier plan et
 * régulièrement pendant l'utilisation : un téléphone révoqué revient à la connexion.
 */
export function FournisseurSession({ gestion, children }: { gestion?: GestionSession; children: ReactNode }) {
  const instance = useMemo(() => gestion ?? creerGestionSession(), [gestion]);

  useEffect(() => {
    instance.demarrer();
  }, [instance]);

  useEffect(() => {
    let minuterie: ReturnType<typeof setInterval> | null = null;
    const lancer = () => {
      if (!minuterie) minuterie = setInterval(() => instance.verifier(), INTERVALLE_VERIFICATION_MS);
    };
    const arreter = () => {
      if (minuterie) clearInterval(minuterie);
      minuterie = null;
    };
    lancer();
    const abonnement = AppState.addEventListener('change', (etat) => {
      if (etat === 'active') {
        instance.verifier();
        lancer();
      } else {
        arreter();
      }
    });
    return () => {
      abonnement.remove();
      arreter();
    };
  }, [instance]);

  return <Contexte.Provider value={instance}>{children}</Contexte.Provider>;
}

export function useGestionSession(): GestionSession {
  const instance = useContext(Contexte);
  if (!instance) throw new Error('useGestionSession doit être utilisé dans <FournisseurSession>.');
  return instance;
}

export function useSession(): EtatSession {
  const instance = useGestionSession();
  return useSyncExternalStore(instance.abonner, instance.lireEtat, instance.lireEtat);
}
