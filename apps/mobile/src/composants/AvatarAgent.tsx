import { StyleSheet, Text, View } from 'react-native';

import { initiales } from '@/cloud/agents';
import { famille } from '@/theme/typographie';

/** Couleurs des avatars de la maquette ; chaque agent garde toujours la même. */
const TEINTES = ['#F2A93B', '#7C8CFF', '#4CC3FF', '#3DD9B3', '#FF8FA3'];

export function teinteAgent(nom: string): string {
  let h = 0;
  for (const c of nom) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TEINTES[h % TEINTES.length];
}

export function AvatarAgent({ nom, cle, taille = 42 }: { nom: string; cle: string; taille?: number }) {
  return (
    <View
      accessible={false}
      style={[styles.rond, { width: taille, height: taille, borderRadius: taille / 2, backgroundColor: teinteAgent(cle) }]}
    >
      <Text style={[styles.lettres, { fontSize: Math.round(taille * 0.33) }]}>{initiales(nom)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  rond: { alignItems: 'center', justifyContent: 'center' },
  lettres: { fontFamily: famille.titre, color: '#0E0F13' },
});
