import * as Haptics from 'expo-haptics';

/** Petit retour tactile (changement d'onglet, sélection). Sans effet là où ce n'est pas pris en charge. */
export function vibrationLegere(): void {
  Haptics.selectionAsync().catch(() => undefined);
}
