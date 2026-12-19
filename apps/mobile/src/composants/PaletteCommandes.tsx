import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { Suggestion } from '@/discussion/commandes';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

/** La liste des commandes « / », au-dessus de la saisie, pendant qu'on tape le nom. */
export function PaletteCommandes({ suggestions, onChoisir }: { suggestions: Suggestion[]; onChoisir(s: Suggestion): void }) {
  const c = usePalette();
  return (
    <View accessibilityLabel={t('commandes.titre')} style={[styles.cadre, { backgroundColor: c.barre, borderTopColor: c.barreBordure }]}>
      <ScrollView keyboardShouldPersistTaps="always" style={styles.liste}>
        {suggestions.map((s) => (
          <Pressable
            key={s.commande}
            accessibilityRole="button"
            accessibilityHint={s.description || undefined}
            onPress={() => onChoisir(s)}
            style={({ pressed }) => [styles.ligne, { backgroundColor: pressed ? c.surface : 'transparent' }]}
          >
            <View style={styles.entete}>
              <Text numberOfLines={1} style={[styles.commande, { color: c.accentTexte }]}>
                {s.commande}
              </Text>
              {s.competence ? <Text style={[styles.marque, { color: c.texteDiscret, borderColor: c.bordure }]}>{t('commandes.competence')}</Text> : null}
            </View>
            {s.description ? (
              <Text numberOfLines={2} style={[styles.description, { color: c.texteDiscret }]}>
                {s.description}
              </Text>
            ) : null}
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  cadre: { borderTopWidth: 1 },
  liste: { maxHeight: 260 },
  ligne: { paddingVertical: 9, paddingHorizontal: 18, gap: 2 },
  entete: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  commande: { fontFamily: famille.texteFort, fontSize: 15, flexShrink: 1 },
  marque: { fontFamily: famille.texteMoyen, fontSize: 11, borderWidth: 1, borderRadius: 6, paddingHorizontal: 5, paddingVertical: 1 },
  description: { fontFamily: famille.texte, fontSize: 13, lineHeight: 18 },
});
