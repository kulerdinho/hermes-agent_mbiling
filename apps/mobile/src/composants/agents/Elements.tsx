/**
 * Petits éléments des écrans de l'équipe (maquettes Equipe / CreerAgent) : bouton or et bouton au
 * trait, champ, puce, interrupteur, titre de section. Palette de l'application : sombre et clair.
 */
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, TextInput, View, type TextInputProps } from 'react-native';

import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

export function BoutonOr({ libelle, onPress, actif = true, enCours = false, large = false }: { libelle: string; onPress(): void; actif?: boolean; enCours?: boolean; large?: boolean }) {
  const c = usePalette();
  const off = !actif || enCours;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy: enCours }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [styles.bouton, large && styles.large, { backgroundColor: c.accent, opacity: off ? 0.5 : pressed ? 0.85 : 1 }]}
    >
      {enCours ? <ActivityIndicator color={c.surAccent} /> : null}
      <Text style={[styles.texteBouton, { color: c.surAccent }]}>{libelle}</Text>
    </Pressable>
  );
}

export function BoutonLigne({ libelle, onPress, actif = true, icone }: { libelle: string; onPress(): void; actif?: boolean; icone?: ReactNode }) {
  const c = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !actif }}
      disabled={!actif}
      onPress={onPress}
      style={({ pressed }) => [styles.bouton, { backgroundColor: c.barre, borderWidth: 1, borderColor: c.bordure, opacity: !actif ? 0.5 : pressed ? 0.85 : 1 }]}
    >
      {icone}
      <Text style={[styles.texteBouton, { color: c.texte }]}>{libelle}</Text>
    </Pressable>
  );
}

export function Champ({ libelle, aide, obligatoire, multiligne, style, ...props }: TextInputProps & { libelle?: string; aide?: string; obligatoire?: boolean; multiligne?: boolean }) {
  const c = usePalette();
  return (
    <View style={styles.champBloc}>
      {libelle ? (
        <Text style={[styles.libelle, { color: c.texte }]}>
          {libelle}
          {obligatoire ? <Text style={{ color: c.accentTexte }}> *</Text> : null}
        </Text>
      ) : null}
      <TextInput
        placeholderTextColor={c.texteDiscret}
        multiline={multiligne}
        textAlignVertical={multiligne ? 'top' : 'center'}
        accessibilityLabel={libelle}
        {...props}
        style={[styles.champ, multiligne && styles.zone, { backgroundColor: c.barre, borderColor: c.bordure, color: c.texte }, style]}
      />
      {aide ? <Text style={[styles.aide, { color: c.texteDiscret }]}>{aide}</Text> : null}
    </View>
  );
}

export function Puce({ libelle, choisie = false, onPress }: { libelle: string; choisie?: boolean; onPress(): void }) {
  const c = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: choisie }}
      onPress={onPress}
      style={[styles.puce, choisie ? { backgroundColor: c.accentDoux, borderColor: 'transparent' } : { backgroundColor: c.surface, borderColor: c.bordure }]}
    >
      <Text style={[styles.textePuce, { color: choisie ? c.accentTexte : c.texte }]}>{libelle}</Text>
    </Pressable>
  );
}

export function Interrupteur({ actif, libelle, basculer }: { actif: boolean; libelle: string; basculer(): void }) {
  const c = usePalette();
  return (
    <Switch
      {...({ activeThumbColor: c.surAccent } as object)}
      value={actif}
      onValueChange={basculer}
      accessibilityLabel={libelle}
      trackColor={{ false: c.surfaceHaute, true: c.accent }}
      thumbColor={actif ? c.surAccent : c.texteDiscret}
      ios_backgroundColor={c.surfaceHaute}
    />
  );
}

export function Etiquette({ children }: { children: ReactNode }) {
  const c = usePalette();
  return <Text style={[styles.etiquette, { color: c.accentTexte }]}>{children}</Text>;
}

export function Carte({ children, style }: { children: ReactNode; style?: object }) {
  const c = usePalette();
  return <View style={[styles.carte, { backgroundColor: c.surface, borderColor: c.bordure }, style]}>{children}</View>;
}

export function MessageErreur({ texte }: { texte: string }) {
  const c = usePalette();
  return texte ? <Text style={[styles.aide, { color: c.danger }]}>{texte}</Text> : null;
}

const styles = StyleSheet.create({
  bouton: { minHeight: 46, borderRadius: 999, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  large: { minHeight: 52 },
  texteBouton: { fontFamily: famille.texteGras, fontSize: 15 },
  champBloc: { gap: 6 },
  libelle: { fontFamily: famille.texteFort, fontSize: 13 },
  champ: { minHeight: 50, borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, fontFamily: famille.texte, fontSize: 15 },
  zone: { minHeight: 160, paddingTop: 12, paddingBottom: 12, lineHeight: 21 },
  aide: { fontFamily: famille.texte, fontSize: 12.5, lineHeight: 18 },
  puce: { height: 34, paddingHorizontal: 13, borderRadius: 999, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  textePuce: { fontFamily: famille.texteFort, fontSize: 13 },
  etiquette: { fontFamily: famille.texteGras, fontSize: 11, letterSpacing: 1.7, textTransform: 'uppercase' },
  carte: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 10 },
});
