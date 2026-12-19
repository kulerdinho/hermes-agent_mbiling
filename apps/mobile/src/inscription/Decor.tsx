import { useId, type ReactNode } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Rect, RadialGradient, Stop } from 'react-native-svg';

import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

import { morceauxOr } from './inscription';

/**
 * Éléments des écrans « Créer un compte » et « Se connecter », repris du site public : dégradé or
 * des boutons et de l'anneau (--grad du site : #F7DCAE → #E3AD6A → #B9813F), lueur dorée du fond,
 * emblème Mbiling, mots en or dans les titres.
 */
export const DEGRADE_OR = ['#F7DCAE', '#E3AD6A', '#B9813F'] as const;

const LOGO = require('../../assets/demarrage.png');

/** Identifiant SVG propre à chaque dessin : deux écrans empilés ne se prêtent pas leur dégradé. */
function useIdSvg(prefixe: string): string {
  return `${prefixe}${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
}

function FondOr({ rayon }: { rayon: number }) {
  const id = useIdSvg('or');
  return (
    <Svg style={StyleSheet.absoluteFill} preserveAspectRatio="none" viewBox="0 0 100 100">
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={DEGRADE_OR[0]} />
          <Stop offset="0.45" stopColor={DEGRADE_OR[1]} />
          <Stop offset="1" stopColor={DEGRADE_OR[2]} />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100" height="100" rx={rayon} fill={`url(#${id})`} />
    </Svg>
  );
}

/** Bouton doré du site (« Continuer », « Créer mon compte », « Se connecter »). */
export function BoutonOr({
  libelle,
  onPress,
  enCours = false,
  desactive = false,
  style,
}: {
  libelle: string;
  onPress: () => void;
  enCours?: boolean;
  desactive?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const c = usePalette();
  const bloque = enCours || desactive;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: bloque, busy: enCours }}
      disabled={bloque}
      onPress={onPress}
      style={({ pressed }) => [styles.bouton, { opacity: bloque ? 0.7 : pressed ? 0.85 : 1 }, style]}
    >
      <View style={[StyleSheet.absoluteFill, styles.arrondi]}>
        <FondOr rayon={0} />
      </View>
      {enCours ? <ActivityIndicator color={c.surAccent} /> : null}
      <Text style={[styles.texteOr, { color: c.surAccent }]}>{libelle}</Text>
    </Pressable>
  );
}

/** Bouton au trait (« Retour », « Continuer avec Google »…). */
export function BoutonLigne({
  libelle,
  onPress,
  desactive = false,
  icone,
  style,
  texteStyle,
}: {
  libelle: string;
  onPress: () => void;
  desactive?: boolean;
  icone?: ReactNode;
  style?: StyleProp<ViewStyle>;
  texteStyle?: StyleProp<TextStyle>;
}) {
  const c = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: desactive }}
      disabled={desactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.bouton,
        styles.ligne,
        { backgroundColor: c.barre, borderColor: c.bordure, opacity: desactive ? 0.6 : pressed ? 0.85 : 1 },
        style,
      ]}
    >
      {icone}
      <Text style={[styles.texteLigne, { color: c.texte }, texteStyle]}>{libelle}</Text>
    </Pressable>
  );
}

/** Logo Mbiling dans un anneau doré. */
export function Embleme({ taille = 62 }: { taille?: number }) {
  const anneauOr = useIdSvg('anneau');
  const c = usePalette();
  const r = taille / 2;
  return (
    <View style={{ width: taille, height: taille, alignItems: 'center', justifyContent: 'center' }} accessible={false}>
      <Svg width={taille} height={taille} style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id={anneauOr} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={DEGRADE_OR[0]} />
            <Stop offset="0.5" stopColor={DEGRADE_OR[1]} />
            <Stop offset="1" stopColor={DEGRADE_OR[2]} />
          </LinearGradient>
        </Defs>
        <Circle cx={r} cy={r} r={r} fill={`url(#${anneauOr})`} />
        <Circle cx={r} cy={r} r={r - 3} fill={c.fond} />
      </Svg>
      <Image source={LOGO} style={{ width: taille * 0.62, height: taille * 0.62 }} resizeMode="contain" accessible={false} />
    </View>
  );
}

/** Petit avatar de Mbiling devant ses questions. */
export function AvatarMbiling() {
  const c = usePalette();
  return (
    <View style={[styles.avatar, { backgroundColor: c.surfaceHaute, borderColor: c.bulleUtilisateurBordure }]}>
      <Image source={LOGO} style={{ width: 22, height: 22 }} resizeMode="contain" accessible={false} />
    </View>
  );
}

/** Logo seul (écran « Se connecter »). */
export function Logo({ taille }: { taille: number }) {
  return <Image source={LOGO} style={{ width: taille, height: taille }} resizeMode="contain" accessible={false} />;
}

/** Lueur dorée en haut à droite et à gauche, comme le fond du site. */
export function Lueur() {
  const lueurHaut = useIdSvg('lueurH');
  const lueurGauche = useIdSvg('lueurG');
  const c = usePalette();
  return (
    <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
      <Defs>
        <RadialGradient id={lueurHaut} cx="90%" cy="-6%" rx="110%" ry="40%">
          <Stop offset="0" stopColor={c.accent} stopOpacity={c.estSombre ? 0.3 : 0.2} />
          <Stop offset="0.65" stopColor={c.accent} stopOpacity={0} />
        </RadialGradient>
        <RadialGradient id={lueurGauche} cx="-20%" cy="40%" rx="80%" ry="32%">
          <Stop offset="0" stopColor={c.accent} stopOpacity={c.estSombre ? 0.14 : 0.22} />
          <Stop offset="0.6" stopColor={c.accent} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${lueurHaut})`} />
      <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${lueurGauche})`} />
    </Svg>
  );
}

/** Titre dont la partie entre crochets du texte traduit est en or. */
export function TexteOr({ texte, style, role }: { texte: string; style: StyleProp<TextStyle>; role?: 'header' }) {
  const c = usePalette();
  return (
    <Text accessibilityRole={role} style={style}>
      {morceauxOr(texte).map((m, i) => (
        <Text key={i} style={m.or ? { color: c.accentTexte } : undefined}>
          {m.texte}
        </Text>
      ))}
    </Text>
  );
}

const styles = StyleSheet.create({
  bouton: {
    height: 52,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 18,
    overflow: 'hidden',
  },
  arrondi: { borderRadius: 999, overflow: 'hidden' },
  ligne: { height: 50, borderWidth: 1 },
  texteOr: { fontFamily: famille.texteGras, fontSize: 15.5 },
  texteLigne: { fontFamily: famille.texteFort, fontSize: 14.5 },
  avatar: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
});
