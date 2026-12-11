import * as LocalAuthentication from 'expo-local-authentication';

import { t } from '@/i18n';

/**
 * Confirme que c'est bien le propriétaire du téléphone : empreinte ou Face ID, avec repli sur le
 * code du téléphone. Un téléphone sans aucun verrouillage ne peut rien vérifier : on laisse passer
 * (le protéger relève alors du téléphone lui-même).
 */
export async function confirmerIdentite(raison: string = t('verrou.invite')): Promise<boolean> {
  try {
    const niveau = await LocalAuthentication.getEnrolledLevelAsync();
    if (niveau === LocalAuthentication.SecurityLevel.NONE) return true;
    const resultat = await LocalAuthentication.authenticateAsync({
      promptMessage: raison,
      cancelLabel: t('commun.annuler'),
      disableDeviceFallback: false,
    });
    return resultat.success;
  } catch {
    return false;
  }
}
