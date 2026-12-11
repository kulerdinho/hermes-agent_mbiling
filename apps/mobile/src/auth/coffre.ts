import * as SecureStore from 'expo-secure-store';

import type { Coffre } from './gestionSession';
import type { Jetons } from './protocole';

/**
 * Coffre du téléphone (Keychain sur iPhone, Keystore sur Android). Les jetons n'y sont lisibles
 * qu'une fois le téléphone déverrouillé, et ne sont jamais copiés dans une sauvegarde.
 */
const CLE_JETONS = 'mbiling.jetons';
const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export const coffreTelephone: Coffre = {
  async lire() {
    const brut = await SecureStore.getItemAsync(CLE_JETONS, OPTIONS);
    if (!brut) return null;
    try {
      const jetons = JSON.parse(brut) as Jetons;
      return typeof jetons?.acces === 'string' && jetons.acces ? jetons : null;
    } catch {
      return null;
    }
  },
  async ecrire(jetons) {
    await SecureStore.setItemAsync(CLE_JETONS, JSON.stringify(jetons), OPTIONS);
  },
  async effacer() {
    await SecureStore.deleteItemAsync(CLE_JETONS, OPTIONS);
  },
};

/** Préférences simples rangées dans le coffre (verrou par empreinte…). */
export async function lirePreference(cle: string): Promise<string | null> {
  return SecureStore.getItemAsync(`mbiling.pref.${cle}`, OPTIONS);
}

export async function ecrirePreference(cle: string, valeur: string | null): Promise<void> {
  if (valeur === null) await SecureStore.deleteItemAsync(`mbiling.pref.${cle}`, OPTIONS);
  else await SecureStore.setItemAsync(`mbiling.pref.${cle}`, valeur, OPTIONS);
}
