/**
 * Tâche d'arrière-plan : un bouton de notification touché alors que l'application est en
 * arrière-plan ou fermée (Android). Définie et enregistrée dès le chargement (voir `index.ts`),
 * comme Expo l'exige : la tâche peut réveiller l'application sans l'ouvrir.
 */
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';

import { creerGestionSession } from '@/auth/SessionContexte';

import { ACTION_APPROUVER, ACTION_REFUSER } from './action';
import { lireAppui, traiterAppui, type DependancesReponse } from './reponse';

export const TACHE_REPONSE = 'mbiling-reponse-notification';

export function dependancesReelles(appel: DependancesReponse['appel']): DependancesReponse {
  return {
    appel,
    fermer: (id) => Notifications.dismissNotificationAsync(id),
    async signaler(texte) {
      await Notifications.scheduleNotificationAsync({
        content: { title: 'Mbiling', body: texte },
        trigger: { channelId: 'activite' },
      });
    },
  };
}

TaskManager.defineTask<Notifications.NotificationTaskPayload>(TACHE_REPONSE, async ({ data }) => {
  const appui = lireAppui(data);
  if (!appui || (appui.action !== ACTION_APPROUVER && appui.action !== ACTION_REFUSER)) return;
  // L'application n'est pas ouverte : on reprend la session rangée dans le coffre du téléphone.
  const gestion = creerGestionSession();
  await gestion.demarrer();
  if (gestion.lireEtat().statut !== 'connecte') return;
  await traiterAppui(appui, dependancesReelles((chemin, init) => gestion.appel(chemin, init)));
});

Notifications.registerTaskAsync(TACHE_REPONSE).catch(() => undefined);
