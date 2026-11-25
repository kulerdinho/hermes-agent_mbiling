import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { usePalette } from '@/theme/theme';
import { polices } from '@/theme/typographie';

SplashScreen.preventAutoHideAsync();

export default function Racine() {
  const c = usePalette();
  const [chargees, erreur] = useFonts(polices);

  useEffect(() => {
    if (chargees || erreur) SplashScreen.hideAsync();
  }, [chargees, erreur]);

  if (!chargees && !erreur) return null;

  return (
    <SafeAreaProvider>
      <StatusBar style={c.estSombre ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.fond } }} />
    </SafeAreaProvider>
  );
}
