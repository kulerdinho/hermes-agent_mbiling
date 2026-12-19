import { StyleSheet, Text, View } from 'react-native';

import { initiale } from '@/groupes/groupes';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

/** La pastille d'un membre du groupe : son initiale, dans sa couleur. */
export function PastilleMembre({ nom, couleur, taille = 30 }: { nom: string; couleur: string; taille?: number }) {
  const c = usePalette();
  return (
    <View
      accessible={false}
      style={[
        styles.rond,
        { width: taille, height: taille, borderRadius: taille / 2, backgroundColor: c.surfaceHaute, borderColor: c.bordure },
      ]}
    >
      <Text style={[styles.lettre, { color: couleur, fontSize: Math.round(taille * 0.4) }]}>{initiale(nom)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  rond: { alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  lettre: { fontFamily: famille.titre },
});
