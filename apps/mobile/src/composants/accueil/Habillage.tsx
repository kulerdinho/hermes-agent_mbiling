/**
 * Habillage des premiers pas, d'après les maquettes PremiersPas1…4 et MiseEnPlace : lueur dorée,
 * logo Mbiling centré, barre de progression en 4 traits, « Étape n sur 4 », contenu défilant et
 * boutons en bas (« ← Retour » au trait, « Continuer → » en or). Modes sombre et clair.
 */
import { useId, type ReactNode } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';

import { Marque } from '@/composants/Marque';
import { t } from '@/i18n';
import type { Palette } from '@/theme/couleurs';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

/** Or du site public (dégradé des boutons et des pastilles). */
export const OR = ['#f7dcae', '#e3ad6a', '#b9813f'] as const;

/** Remplit son parent d'un dégradé à 135° (comme `linear-gradient(135deg, …)` du site). */
export function Degrade({ couleurs, rayon = 0 }: { couleurs: readonly string[]; rayon?: number }) {
  const id = `d${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  return (
    <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" pointerEvents="none">
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          {couleurs.map((c, i) => (
            <Stop key={c + i} offset={couleurs.length === 1 ? 0 : i / (couleurs.length - 1)} stopColor={c} />
          ))}
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" rx={rayon} ry={rayon} fill={`url(#${id})`} />
    </Svg>
  );
}

/** Lueur dorée en haut à droite, comme les maquettes. */
function Lueur({ c }: { c: Palette }) {
  const id = `l${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  return (
    <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" pointerEvents="none">
      <Defs>
        <RadialGradient id={id} cx="90%" cy="-6%" rx="110%" ry="40%">
          <Stop offset="0" stopColor="#e3ad6a" stopOpacity={c.estSombre ? 0.3 : 0.2} />
          <Stop offset="0.65" stopColor="#e3ad6a" stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  );
}

export function couleursAccueil(c: Palette) {
  return {
    ligne: c.estSombre ? 'rgba(236,232,238,0.10)' : 'rgba(28,26,31,0.10)',
    ligneForte: c.estSombre ? 'rgba(236,232,238,0.18)' : 'rgba(28,26,31,0.18)',
    panneau: c.barre,
    carte: c.estSombre ? c.surface : '#E7E6E4',
    discret: c.estSombre ? 'rgba(236,232,238,0.64)' : 'rgba(28,26,31,0.66)',
  };
}

type PropsCadre = {
  /** 1 à 4 : barre de progression et « Étape n sur 4 » ; absent pour la mise en place. */
  etape?: number;
  children: ReactNode;
  pied?: ReactNode;
  /** Le contenu gère lui-même son défilement (fil de l'entretien). */
  sansDefilement?: boolean;
};

export function CadrePremiersPas({ etape, children, pied, sansDefilement }: PropsCadre) {
  const c = usePalette();
  const a = couleursAccueil(c);
  const marges = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView style={[styles.ecran, { backgroundColor: c.fond }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Lueur c={c} />
      <View style={[styles.tete, { paddingTop: marges.top + 16 }]}>
        <View style={styles.marque}>
          <Marque />
        </View>
        {etape ? (
          <>
            <View style={styles.barre} accessible={false}>
              {[1, 2, 3, 4].map((i) => (
                <View key={i} style={[styles.trait, { backgroundColor: i <= etape ? c.accent : a.ligneForte }]} />
              ))}
            </View>
            <Text style={[styles.eti, { color: c.accentTexte }]}>{t('premiersPas.etape').replace('{n}', String(etape))}</Text>
          </>
        ) : null}
      </View>
      {sansDefilement ? (
        <View style={styles.contenuFixe}>{children}</View>
      ) : (
        <ScrollView style={styles.defilement} contentContainerStyle={styles.contenu} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      )}
      {pied ? <View style={[styles.pied, { paddingBottom: marges.bottom + 16 }]}>{pied}</View> : <View style={{ height: marges.bottom }} />}
    </KeyboardAvoidingView>
  );
}

/** Titre réglé dans Management ; le dernier mot en or, comme les maquettes. */
export function Titre({ texte }: { texte: string }) {
  const c = usePalette();
  const propre = texte.trim();
  const coupe = propre.lastIndexOf(' ');
  return (
    <Text accessibilityRole="header" style={[styles.titre, { color: c.texte }]}>
      {coupe > 0 ? propre.slice(0, coupe + 1) : ''}
      <Text style={{ color: c.accentTexte }}>{coupe > 0 ? propre.slice(coupe + 1) : propre}</Text>
    </Text>
  );
}

export function Aide({ texte, taille = 14, style }: { texte: string; taille?: number; style?: StyleProp<ViewStyle> }) {
  const c = usePalette();
  if (!texte) return null;
  return <Text style={[styles.aide, { color: couleursAccueil(c).discret, fontSize: taille, lineHeight: taille * 1.5 }, style]}>{texte}</Text>;
}

export function Erreur({ texte }: { texte: string }) {
  const c = usePalette();
  if (!texte) return null;
  return (
    <Text accessibilityLiveRegion="polite" style={[styles.erreur, { color: c.danger }]}>
      {texte}
    </Text>
  );
}

export function Etiquette({ texte, children }: { texte: string; children: ReactNode }) {
  const c = usePalette();
  return (
    <View style={styles.etiquette}>
      <Text style={[styles.etiquetteTexte, { color: c.texte }]}>{texte}</Text>
      {children}
    </View>
  );
}

export function Champ(props: TextInputProps & { hauteur?: number }) {
  const c = usePalette();
  const a = couleursAccueil(c);
  const { style, hauteur, multiline, ...reste } = props;
  return (
    <TextInput
      placeholderTextColor={a.discret}
      selectionColor={c.accent}
      multiline={multiline}
      {...reste}
      style={[
        styles.champ,
        { borderColor: a.ligneForte, backgroundColor: a.panneau, color: c.texte },
        multiline ? { minHeight: hauteur ?? 120, paddingTop: 12, textAlignVertical: 'top' } : { height: hauteur ?? 50 },
        style,
      ]}
    />
  );
}

/** Bouton or (dégradé du site), pilule de 52 px. */
export function BoutonOr({
  libelle,
  onPress,
  desactive,
  enCours,
  style,
}: {
  libelle: string;
  onPress: () => void;
  desactive?: boolean;
  enCours?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const inactif = !!desactive || !!enCours;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: inactif, busy: !!enCours }}
      disabled={inactif}
      onPress={onPress}
      style={({ pressed }) => [styles.btnOr, { opacity: inactif ? 0.5 : pressed ? 0.85 : 1 }, style]}
    >
      <Degrade couleurs={OR} rayon={26} />
      {enCours ? <ActivityIndicator color="#1f160b" /> : <Text style={styles.btnOrTexte}>{libelle}</Text>}
    </Pressable>
  );
}

/** Bouton au trait (« ← Retour », « Vérifier », « Ouvrir la page… »). */
export function BoutonLigne({
  libelle,
  onPress,
  desactive,
  enCours,
  hauteur = 50,
  style,
}: {
  libelle: string;
  onPress: () => void;
  desactive?: boolean;
  enCours?: boolean;
  hauteur?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const c = usePalette();
  const a = couleursAccueil(c);
  const inactif = !!desactive || !!enCours;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: inactif, busy: !!enCours }}
      disabled={inactif}
      onPress={onPress}
      style={({ pressed }) => [
        styles.btnLigne,
        { height: hauteur, borderColor: a.ligneForte, backgroundColor: a.panneau, opacity: inactif ? 0.5 : pressed ? 0.8 : 1 },
        style,
      ]}
    >
      {enCours ? <ActivityIndicator color={c.texte} /> : <Text style={[styles.btnLigneTexte, { color: c.texte }]}>{libelle}</Text>}
    </Pressable>
  );
}

/** Lien doré (texte seul). */
export function Lien({ libelle, onPress, taille = 13 }: { libelle: string; onPress: () => void; taille?: number }) {
  const c = usePalette();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} hitSlop={8}>
      <Text style={[styles.lien, { color: c.accentTexte, fontSize: taille }]}>{libelle}</Text>
    </Pressable>
  );
}

/** Les deux boutons du bas : « ← Retour » (facultatif) et « Continuer → ». */
export function PiedNavigation({
  retour,
  continuer,
  libelle,
  desactive,
  enCours,
}: {
  retour?: () => void;
  continuer: () => void;
  libelle?: string;
  desactive?: boolean;
  enCours?: boolean;
}) {
  return (
    <View style={styles.piedLigne}>
      {retour ? <BoutonLigne libelle={t('premiersPas.retour')} onPress={retour} style={styles.piedRetour} /> : null}
      <BoutonOr libelle={libelle ?? t('premiersPas.continuer')} onPress={continuer} desactive={desactive} enCours={enCours} style={styles.piedSuite} />
    </View>
  );
}

/** Petite liste numérotée (pastilles dorées) des guides « Comment faire ? ». */
export function Etapes({ lignes }: { lignes: string[] }) {
  const c = usePalette();
  const a = couleursAccueil(c);
  return (
    <View style={styles.etapes}>
      {lignes.map((l, i) => (
        <View key={i} style={styles.etapeLigne}>
          <View style={[styles.pastille, { backgroundColor: c.accentDoux }]}>
            <Text style={[styles.pastilleTexte, { color: c.accentTexte }]}>{i + 1}</Text>
          </View>
          <Text style={[styles.etapeTexte, { color: a.discret }]}>{l}</Text>
        </View>
      ))}
    </View>
  );
}

/** Point qui patiente, suivi d'un texte (« Préparation de votre espace… »). */
export function Attente({ texte }: { texte: string }) {
  const c = usePalette();
  return (
    <View style={styles.attente}>
      <ActivityIndicator size="small" color={c.accentTexte} />
      <Text style={[styles.attenteTexte, { color: c.accentTexte }]}>{texte}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  ecran: { flex: 1 },
  tete: { paddingHorizontal: 20, paddingBottom: 8, gap: 12 },
  marque: { alignSelf: 'center' },
  barre: { flexDirection: 'row', gap: 5 },
  trait: { flex: 1, height: 4, borderRadius: 2 },
  eti: { fontFamily: famille.texteGras, fontSize: 11, textTransform: 'uppercase', letterSpacing: 1.8 },
  defilement: { flex: 1 },
  contenu: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16, gap: 14 },
  contenuFixe: { flex: 1, paddingHorizontal: 20, paddingTop: 8, gap: 10 },
  pied: { paddingHorizontal: 20, paddingTop: 10, gap: 10 },
  piedLigne: { flexDirection: 'row', gap: 10 },
  piedRetour: { flex: 1 },
  piedSuite: { flex: 2 },
  titre: { fontFamily: famille.titre, fontSize: 26, lineHeight: 32, letterSpacing: -0.6 },
  aide: { fontFamily: famille.texte },
  erreur: { fontFamily: famille.texteMoyen, fontSize: 13.5, lineHeight: 19 },
  etiquette: { gap: 6 },
  etiquetteTexte: { fontFamily: famille.texteFort, fontSize: 13 },
  champ: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, fontFamily: famille.texte, fontSize: 15 },
  btnOr: { height: 52, borderRadius: 26, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 },
  btnOrTexte: { fontFamily: famille.texteGras, fontSize: 15.5, color: '#1f160b' },
  btnLigne: { borderWidth: 1, borderRadius: 999, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  btnLigneTexte: { fontFamily: famille.texteFort, fontSize: 14 },
  lien: { fontFamily: famille.texteGras },
  etapes: { gap: 6 },
  etapeLigne: { flexDirection: 'row', gap: 8 },
  pastille: { width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  pastilleTexte: { fontFamily: famille.titre, fontSize: 11 },
  etapeTexte: { flex: 1, fontFamily: famille.texte, fontSize: 12.5, lineHeight: 18 },
  attente: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  attenteTexte: { fontFamily: famille.texteMoyen, fontSize: 13 },
});
