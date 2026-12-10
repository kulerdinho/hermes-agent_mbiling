import { useColorScheme } from 'react-native';

import { clair, sombre, type Palette } from './couleurs';
import { useModeAffichage } from './ModeContexte';

export type ModeAffichage = 'sombre' | 'clair' | 'systeme';

/**
 * Choisit la palette. Par défaut l'application est en mode sombre, comme la maquette ;
 * « système » suit le téléphone. Le choix de l'utilisateur vient de son compte (ModeContexte).
 */
export function choisirPalette(mode: ModeAffichage, systeme: 'light' | 'dark' | null | undefined): Palette {
  if (mode === 'clair') return clair;
  if (mode === 'sombre') return sombre;
  return systeme === 'light' ? clair : sombre;
}

export const MODE_PAR_DEFAUT: ModeAffichage = 'sombre';

export function usePalette(mode?: ModeAffichage): Palette {
  const duCompte = useModeAffichage().mode;
  return choisirPalette(mode ?? duCompte, useColorScheme());
}
