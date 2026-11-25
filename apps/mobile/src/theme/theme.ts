import { useColorScheme } from 'react-native';

import { clair, sombre, type Palette } from './couleurs';

export type ModeAffichage = 'sombre' | 'clair' | 'systeme';

/**
 * Choisit la palette. Par défaut l'application est en mode sombre, comme la maquette ;
 * le réglage « système » suivra le téléphone (réglage utilisateur à venir).
 */
export function choisirPalette(mode: ModeAffichage, systeme: 'light' | 'dark' | null | undefined): Palette {
  if (mode === 'clair') return clair;
  if (mode === 'sombre') return sombre;
  return systeme === 'light' ? clair : sombre;
}

export const MODE_PAR_DEFAUT: ModeAffichage = 'sombre';

export function usePalette(mode: ModeAffichage = MODE_PAR_DEFAUT): Palette {
  return choisirPalette(mode, useColorScheme());
}
