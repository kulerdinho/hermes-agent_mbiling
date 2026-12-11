import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { useRegistreApprobations } from '@/approbations/ApprobationsContexte';
import { useGestionSession, useSession } from '@/auth/SessionContexte';

import { destination, type DonneesNotification } from './action';
import { inscrireTelephone, type EtatInscription } from './inscription';
import { lireAppui, traiterAppui } from './reponse';
import { dependancesReelles } from './tache';

// Application ouverte : la notification s'affiche aussi (bannière et son).
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

type EtatNotifications = { inscription: EtatInscription | 'en_cours' };

const Contexte = createContext<EtatNotifications>({ inscription: 'en_cours' });

function ouvrir(donnees: DonneesNotification) {
  const cible = destination(donnees);
  router.push(cible.params ? { pathname: cible.pathname as '/discussion/[profil]/[session]', params: cible.params as { profil: string; session: string } } : (cible.pathname as '/'));
}

/**
 * Notifications du téléphone : inscription auprès de la cellule une fois connecté, ouverture du
 * bon écran au toucher, réponse aux boutons quand l'application est ouverte, et liste des
 * approbations rafraîchie dès qu'une demande arrive.
 */
export function FournisseurNotifications({ children }: { children: ReactNode }) {
  const gestion = useGestionSession();
  const session = useSession();
  const registre = useRegistreApprobations();
  const [inscription, setInscription] = useState<EtatInscription | 'en_cours'>('en_cours');
  const connecte = session.statut === 'connecte';

  useEffect(() => {
    if (!connecte) return;
    let annule = false;
    inscrireTelephone((chemin, init) => gestion.appel(chemin, init))
      .catch((): EtatInscription => 'indisponible')
      .then((etat) => {
        if (!annule) setInscription(etat);
      });
    return () => {
      annule = true;
    };
  }, [connecte, gestion]);

  useEffect(() => {
    if (!connecte) return;
    const recue = Notifications.addNotificationReceivedListener((n) => {
      if ((n.request.content.data as DonneesNotification | undefined)?.type === 'approbation') void registre.rafraichir();
    });
    const touchee = Notifications.addNotificationResponseReceivedListener((reponse) => {
      const appui = lireAppui(reponse);
      if (!appui) return;
      if (appui.action === Notifications.DEFAULT_ACTION_IDENTIFIER || appui.action === 'ouvrir') {
        ouvrir(appui.donnees);
        return;
      }
      // Application en arrière-plan : c'est la tâche d'arrière-plan qui répond (sinon, deux réponses).
      if (AppState.currentState !== 'active') return;
      void traiterAppui(appui, dependancesReelles((chemin, init) => gestion.appel(chemin, init))).then(() => registre.rafraichir());
    });
    // Application lancée par un toucher sur une notification.
    Notifications.getLastNotificationResponseAsync()
      .then((reponse) => {
        const appui = reponse ? lireAppui(reponse) : null;
        if (appui?.action === Notifications.DEFAULT_ACTION_IDENTIFIER) ouvrir(appui.donnees);
        return Notifications.clearLastNotificationResponseAsync();
      })
      .catch(() => undefined);
    return () => {
      recue.remove();
      touchee.remove();
    };
  }, [connecte, gestion, registre]);

  return <Contexte.Provider value={{ inscription }}>{children}</Contexte.Provider>;
}

export function useNotifications(): EtatNotifications {
  return useContext(Contexte);
}
