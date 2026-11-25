import { Pressable, StyleSheet, View, type GestureResponderEvent } from 'react-native';

import { IconeMicro } from '@/composants/Icones';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';

type Props = {
  onPress?: ((e: GestureResponderEvent) => void) | null;
  selectionne: boolean;
};

/** Bouton rond surélevé au centre de la barre d'onglets : « Parler à un agent ». */
export function BoutonCentral({ onPress, selectionne }: Props) {
  const c = usePalette();
  return (
    <View style={styles.emplacement}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('onglet.chat')}
        accessibilityState={{ selected: selectionne }}
        onPress={(e) => onPress?.(e)}
        hitSlop={6}
        style={({ pressed }) => [
          styles.bouton,
          { backgroundColor: c.accent, borderColor: c.fond, transform: [{ scale: pressed ? 0.94 : 1 }] },
        ]}
      >
        <IconeMicro couleur={c.surAccent} taille={26} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  emplacement: { flex: 1, alignItems: 'center' },
  bouton: {
    width: 66,
    height: 66,
    borderRadius: 33,
    borderWidth: 4,
    marginTop: -26,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.45,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
  },
});
