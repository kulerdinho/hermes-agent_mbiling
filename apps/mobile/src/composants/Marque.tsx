import { Image, StyleSheet, Text, View } from 'react-native';

import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

/** Logo spirale et nom « Mbiling » en or, comme l'en-tête du site public. */
export function Marque() {
  const c = usePalette();
  return (
    <View style={styles.marque} accessibilityRole="image" accessibilityLabel="Mbiling">
      <Image source={require('../../assets/demarrage.png')} style={styles.logo} resizeMode="contain" accessible={false} />
      <Text style={[styles.nom, { color: c.accentTexte }]}>Mbiling</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  marque: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  logo: { width: 30, height: 30 },
  nom: { fontFamily: famille.texteGras, fontSize: 19, letterSpacing: 0.4 },
});
