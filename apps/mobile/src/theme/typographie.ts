import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
} from '@expo-google-fonts/inter';
import { Sora_600SemiBold, Sora_700Bold } from '@expo-google-fonts/sora';

/** Polices chargées au démarrage (Sora pour les titres, Inter pour le texte). */
export const polices = {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  Sora_600SemiBold,
  Sora_700Bold,
};

export const famille = {
  texte: 'Inter_400Regular',
  texteMoyen: 'Inter_500Medium',
  texteFort: 'Inter_600SemiBold',
  texteGras: 'Inter_700Bold',
  titre: 'Sora_700Bold',
  sousTitre: 'Sora_600SemiBold',
} as const;
