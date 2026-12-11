import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';

import { ecrirePreference, lirePreference } from '@/auth/coffre';
import { t } from '@/i18n';

import { ACTION_APPROUVER, ACTION_REFUSER, CHEMIN } from './action';

type Appel = (chemin: string, init?: RequestInit) => Promise<Response>;

const PREF_JETON = 'jetonNotifications';

/**
 * Canaux Android (l'utilisateur peut couper l'un sans l'autre dans les réglages du téléphone) et
 * catégories à boutons. À faire avant de demander le jeton : sur Android 13, la demande
 * d'autorisation n'apparaît qu'une fois un canal créé.
 */
export async function preparerNotifications(): Promise<void> {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('approbations', {
      name: t('notif.canalApprobations'),
      importance: AndroidImportance.MAX,
      vibrationPattern: [0, 250, 150, 250],
    });
    await Notifications.setNotificationChannelAsync('activite', {
      name: t('notif.canalActivite'),
      importance: AndroidImportance.DEFAULT,
    });
  }
  await Notifications.setNotificationCategoryAsync('approbation', [
    { identifier: ACTION_APPROUVER, buttonTitle: t('notif.approuver'), options: { opensAppToForeground: false } },
    { identifier: ACTION_REFUSER, buttonTitle: t('notif.refuser'), options: { opensAppToForeground: false, isDestructive: true } },
  ]);
  // Action critique : on ne l'approuve pas depuis la notification (empreinte dans l'application).
  await Notifications.setNotificationCategoryAsync('approbation_critique', [
    { identifier: 'ouvrir', buttonTitle: t('notif.ouvrir'), options: { opensAppToForeground: true } },
    { identifier: ACTION_REFUSER, buttonTitle: t('notif.refuser'), options: { opensAppToForeground: false, isDestructive: true } },
  ]);
}

export type EtatInscription = 'inscrit' | 'refuse' | 'indisponible';

/** Demande l'autorisation, obtient le jeton Expo et inscrit ce téléphone auprès de la cellule. */
export async function inscrireTelephone(appel: Appel): Promise<EtatInscription> {
  if (!Device.isDevice) return 'indisponible';
  await preparerNotifications();
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
  if (status !== 'granted') return 'refuse';

  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  let jeton: string;
  try {
    jeton = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  } catch {
    return 'indisponible'; // Firebase absent de cette version, ou pas de réseau : nouvel essai au prochain lancement
  }
  const reponse = await appel(`${CHEMIN}/appareils`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      jeton,
      nom: Device.deviceName ?? Device.modelName ?? '',
      plateforme: Platform.OS,
      fuseau: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    }),
  });
  if (!reponse.ok) return 'indisponible';
  await ecrirePreference(PREF_JETON, jeton);
  return 'inscrit';
}

/** À la déconnexion : la cellule n'enverra plus rien à ce téléphone. */
export async function desinscrireTelephone(appel: Appel): Promise<void> {
  const jeton = await lirePreference(PREF_JETON).catch(() => null);
  if (!jeton) return;
  try {
    await appel(`${CHEMIN}/appareils/retirer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jeton }),
    });
  } finally {
    await ecrirePreference(PREF_JETON, null);
  }
}

export function jetonInscrit(): Promise<string | null> {
  return lirePreference(PREF_JETON).catch(() => null);
}

export type ReglagesNotifications = {
  types: { approbations: boolean; fin: boolean; echec: boolean };
  calme: { actif: boolean; debut: string; fin: string };
};

export async function lireReglages(appel: Appel): Promise<ReglagesNotifications | null> {
  const jeton = await jetonInscrit();
  if (!jeton) return null;
  const r = await appel(`${CHEMIN}/reglages?jeton=${encodeURIComponent(jeton)}`, { headers: { Accept: 'application/json' } });
  if (!r.ok) return null;
  const corps = (await r.json()) as ReglagesNotifications;
  return { types: corps.types, calme: corps.calme };
}

export async function changerReglages(appel: Appel, reglages: Partial<ReglagesNotifications>): Promise<ReglagesNotifications | null> {
  const jeton = await jetonInscrit();
  if (!jeton) return null;
  const r = await appel(`${CHEMIN}/reglages`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ jeton, ...reglages }),
  });
  if (!r.ok) return null;
  const corps = (await r.json()) as ReglagesNotifications;
  return { types: corps.types, calme: corps.calme };
}

export async function envoyerEssai(appel: Appel): Promise<boolean> {
  const jeton = await jetonInscrit();
  if (!jeton) return false;
  const r = await appel(`${CHEMIN}/essai`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ jeton }),
  });
  return r.ok && ((await r.json()) as { envoyee?: boolean }).envoyee === true;
}
