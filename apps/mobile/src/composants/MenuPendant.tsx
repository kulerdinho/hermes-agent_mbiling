import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { ModeEnvoi } from '@/discussion/transcription';
import { t } from '@/i18n';
import type { CleTexte } from '@/i18n/fr';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

const OPTIONS: [ModeEnvoi, CleTexte, CleTexte][] = [
  ['glisser', 'pendant.glisser', 'pendant.glisserAide'],
  ['apres', 'pendant.apres', 'pendant.apresAide'],
  ['normal', 'pendant.interrompre', 'pendant.interrompreAide'],
];

/** L'agent travaille encore : que faire du message ? (Texte, photos, vidéos et fichiers se glissent.) */
export function MenuPendant({ onChoisir, onFermer }: { onChoisir(mode: ModeEnvoi): void; onFermer(): void }) {
  const c = usePalette();
  return (
    <View style={[styles.menu, { backgroundColor: c.barre, borderTopColor: c.barreBordure }]}>
      <View style={styles.entete}>
        <Text style={[styles.titre, { color: c.texteDiscret }]}>{t('pendant.titre')}</Text>
        <Pressable accessibilityRole="button" hitSlop={10} onPress={onFermer}>
          <Text style={[styles.annuler, { color: c.accentTexte }]}>{t('commun.annuler')}</Text>
        </Pressable>
      </View>
      {OPTIONS.map(([mode, libelle, aide]) => (
        <Pressable
          key={mode}
          accessibilityRole="button"
          accessibilityHint={t(aide)}
          onPress={() => onChoisir(mode)}
          style={({ pressed }) => [styles.option, { borderColor: c.bordure, backgroundColor: c.surface, opacity: pressed ? 0.8 : 1 }]}
        >
          <Text style={[styles.libelle, { color: mode === 'normal' ? c.danger : c.texte }]}>{t(libelle)}</Text>
          <Text style={[styles.aide, { color: c.texteDiscret }]}>{t(aide)}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  menu: { gap: 8, paddingHorizontal: 12, paddingTop: 10, borderTopWidth: 1 },
  entete: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 4 },
  titre: { fontFamily: famille.texteFort, fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.6 },
  annuler: { fontFamily: famille.texteFort, fontSize: 14 },
  option: { borderWidth: 1, borderRadius: 14, paddingVertical: 10, paddingHorizontal: 14, gap: 2 },
  libelle: { fontFamily: famille.texteFort, fontSize: 14 },
  aide: { fontFamily: famille.texte, fontSize: 12, lineHeight: 16 },
});
