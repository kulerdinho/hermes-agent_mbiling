/**
 * Petits éléments du tableau des tâches, au style de la maquette (MesTaches / Taches) :
 * puces arrondies, pastilles d'état, boutons, sections. Palette de l'application (sombre et clair).
 */
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';

import type { Palette } from '@/theme/couleurs';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

/** Couleur d'un statut : vert en cours / fini, ambre bloqué, or pour le reste (comme la maquette). */
export function couleurStatut(c: Palette, statut: string): string {
  if (statut === 'running' || statut === 'done') return c.succes;
  if (statut === 'blocked') return c.alerte;
  if (statut === 'archived') return c.texteDiscret;
  return c.accentTexte;
}

/** Fond translucide d'une couleur #RRGGBB. */
export function fondDe(couleur: string, alpha = 0.16): string {
  const m = /^#([0-9a-f]{6})$/i.exec(couleur);
  if (!m) return couleur;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

export function PastilleStatut({ statut, libelle }: { statut: string; libelle: string }) {
  const c = usePalette();
  const couleur = couleurStatut(c, statut);
  return (
    <View style={[styles.pastille, { backgroundColor: statut === 'archived' ? c.surfaceHaute : fondDe(couleur) }]}>
      <Text style={[styles.pastilleTexte, { color: couleur }]}>{libelle}</Text>
    </View>
  );
}

type PropsPuce = { libelle: string; actif?: boolean; onPress(): void; point?: string; desactive?: boolean };

/** Puce de filtre (« Toutes », « Bloquées · 1 »…). */
export function Puce({ libelle, actif = false, onPress, point, desactive }: PropsPuce) {
  const c = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: actif, disabled: !!desactive }}
      disabled={desactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.puce,
        actif ? { backgroundColor: c.accentDoux, borderColor: 'transparent' } : { backgroundColor: c.surface, borderColor: c.bordure },
        { opacity: desactive ? 0.45 : pressed ? 0.8 : 1 },
      ]}
    >
      {point ? <View style={[styles.point, { backgroundColor: point }]} /> : null}
      <Text numberOfLines={1} style={[styles.puceTexte, { color: actif ? c.accentTexte : c.texte }]}>
        {libelle}
      </Text>
    </Pressable>
  );
}

type PropsBouton = { libelle: string; onPress(): void; principal?: boolean; occupe?: boolean; desactive?: boolean; danger?: boolean };

export function Bouton({ libelle, onPress, principal, occupe, desactive, danger }: PropsBouton) {
  const c = usePalette();
  const inactif = occupe || desactive;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!inactif, busy: !!occupe }}
      disabled={inactif}
      onPress={onPress}
      style={({ pressed }) => [
        styles.bouton,
        principal ? { backgroundColor: c.accent } : { borderColor: danger ? c.danger : c.bordure, borderWidth: 1, backgroundColor: c.barre },
        { opacity: desactive ? 0.4 : pressed || occupe ? 0.75 : 1 },
      ]}
    >
      {occupe ? (
        <ActivityIndicator color={principal ? c.surAccent : c.accentTexte} />
      ) : (
        <Text style={[styles.boutonTexte, { color: principal ? c.surAccent : danger ? c.danger : c.texte }]}>{libelle}</Text>
      )}
    </Pressable>
  );
}

export function Section({ titre, droite, children }: { titre: string; droite?: ReactNode; children: ReactNode }) {
  const c = usePalette();
  return (
    <View style={[styles.section, { backgroundColor: c.surface, borderColor: c.bordure }]}>
      <View style={styles.sectionTete}>
        <Text style={[styles.sectionTitre, { color: c.accentTexte }]}>{titre}</Text>
        {droite}
      </View>
      {children}
    </View>
  );
}

export function Libelle({ texte, aide }: { texte: string; aide?: string }) {
  const c = usePalette();
  return (
    <Text style={[styles.libelle, { color: c.texteDoux }]}>
      {texte}
      {aide ? <Text style={{ color: c.texteDiscret, fontFamily: famille.texte }}>{` ${aide}`}</Text> : null}
    </Text>
  );
}

export function Champ(props: TextInputProps) {
  const c = usePalette();
  return (
    <TextInput
      placeholderTextColor={c.texteDiscret}
      autoCapitalize="none"
      autoCorrect={false}
      {...props}
      style={[
        styles.champ,
        { backgroundColor: c.barre, borderColor: c.bordure, color: c.texte },
        props.multiline ? { minHeight: 84, paddingTop: 12, textAlignVertical: 'top' } : null,
        props.style,
      ]}
    />
  );
}

export function LigneMeta({ libelle, valeur, onPress }: { libelle: string; valeur: string; onPress?: () => void }) {
  const c = usePalette();
  return (
    <Pressable accessibilityRole={onPress ? 'button' : undefined} disabled={!onPress} onPress={onPress} style={styles.meta}>
      <Text style={[styles.metaLibelle, { color: c.texteDiscret }]}>{libelle}</Text>
      <Text style={[styles.metaValeur, { color: onPress ? c.accentTexte : c.texte }]} selectable={!onPress}>
        {valeur}
      </Text>
    </Pressable>
  );
}

export const stylesKanban = StyleSheet.create({
  rangee: { flexDirection: 'row', gap: 6 },
  rangeeAEnrouler: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  discret: { fontFamily: famille.texte, fontSize: 13, lineHeight: 18 },
  corps: { fontFamily: famille.texte, fontSize: 14, lineHeight: 20 },
});

const styles = StyleSheet.create({
  pastille: { height: 22, paddingHorizontal: 9, borderRadius: 999, justifyContent: 'center' },
  pastilleTexte: { fontFamily: famille.texteGras, fontSize: 11.5 },
  puce: { height: 34, paddingHorizontal: 13, borderRadius: 999, borderWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 7 },
  puceTexte: { fontFamily: famille.texteFort, fontSize: 13 },
  point: { width: 7, height: 7, borderRadius: 4 },
  bouton: { minHeight: 40, borderRadius: 999, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  boutonTexte: { fontFamily: famille.texteGras, fontSize: 13.5 },
  section: { borderWidth: 1, borderRadius: 16, padding: 14, gap: 10 },
  sectionTete: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  sectionTitre: { fontFamily: famille.texteGras, fontSize: 11, textTransform: 'uppercase', letterSpacing: 1.6 },
  libelle: { fontFamily: famille.texteFort, fontSize: 13 },
  champ: { minHeight: 48, borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, fontFamily: famille.texte, fontSize: 15 },
  meta: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 2 },
  metaLibelle: { width: 120, fontFamily: famille.texte, fontSize: 13 },
  metaValeur: { flex: 1, fontFamily: famille.texteFort, fontSize: 13.5 },
});
