import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';

import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

type Props = {
  libelle: string;
  onPress: () => void;
  enCours?: boolean;
  variante?: 'plein' | 'contour';
};

/** Grand bouton de la maquette (56 px de haut, coins arrondis). */
export function BoutonPrincipal({ libelle, onPress, enCours = false, variante = 'plein' }: Props) {
  const c = usePalette();
  const plein = variante === 'plein';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: enCours, busy: enCours }}
      disabled={enCours}
      onPress={onPress}
      style={({ pressed }) => [
        styles.bouton,
        plein
          ? { backgroundColor: c.accent }
          : { backgroundColor: 'transparent', borderWidth: 1.5, borderColor: c.danger },
        { opacity: enCours ? 0.7 : pressed ? 0.85 : 1 },
      ]}
    >
      {enCours ? <ActivityIndicator color={plein ? c.surAccent : c.danger} /> : null}
      <Text style={[styles.texte, { color: plein ? c.surAccent : c.danger }]}>{libelle}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bouton: {
    height: 56,
    borderRadius: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 20,
  },
  texte: { fontFamily: famille.texteGras, fontSize: 16 },
});
