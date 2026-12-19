import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  Inter_800ExtraBold,
} from '@expo-google-fonts/inter';

/** Polices chargées au démarrage : Inter partout, comme le site public (titres en gras 800). */
export const polices = {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  Inter_800ExtraBold,
};

export const famille = {
  texte: 'Inter_400Regular',
  texteMoyen: 'Inter_500Medium',
  texteFort: 'Inter_600SemiBold',
  texteGras: 'Inter_700Bold',
  titre: 'Inter_800ExtraBold',
  sousTitre: 'Inter_700Bold',
} as const;
