import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentRef, type ReactNode, type RefObject } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { t } from '@/i18n';
import type { Palette } from '@/theme/couleurs';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

import { IconeLoupe, IconeRetour } from './Icones';

/**
 * Briques communes des écrans de configuration, reprises des maquettes (Modèles, Compétences,
 * Connecteurs MCP, Messageries) avec la palette de l'application : sombre et clair.
 */

export type Ton = 'succes' | 'alerte' | 'danger' | 'secondaire' | 'contour' | 'or';

export function couleursTon(c: Palette, ton: Ton): { fond: string; texte: string } {
  switch (ton) {
    case 'succes':
      return { fond: c.estSombre ? 'rgba(74,222,128,.16)' : 'rgba(21,128,61,.12)', texte: c.succes };
    case 'alerte':
      return { fond: c.estSombre ? 'rgba(245,165,36,.14)' : 'rgba(180,83,9,.12)', texte: c.alerte };
    case 'danger':
      return { fond: c.estSombre ? 'rgba(248,113,113,.14)' : 'rgba(220,38,38,.10)', texte: c.danger };
    case 'or':
      return { fond: c.accentDoux, texte: c.accentTexte };
    case 'secondaire':
      return { fond: c.surfaceHaute, texte: c.texteDoux };
    default:
      return { fond: c.surfaceHaute, texte: c.texteDiscret };
  }
}

/** Écran avec l'en-tête des maquettes : retour, titre (et sous-titre), logo ; pied facultatif. */
export function Ecran({
  titre,
  sousTitre,
  droite,
  pied,
  children,
  defiler = true,
  refDefilement,
}: {
  refDefilement?: RefObject<ComponentRef<typeof ScrollView> | null>;
  titre: string;
  sousTitre?: string;
  droite?: ReactNode;
  pied?: ReactNode;
  children: ReactNode;
  defiler?: boolean;
}) {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  return (
    <View style={[styles.ecran, { backgroundColor: c.fond }]}>
      <View style={[styles.entete, { paddingTop: marges.top + 8 }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('configuration.retour')}
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
          hitSlop={8}
          style={styles.retour}>
          <IconeRetour couleur={c.texte} taille={22} />
        </Pressable>
        <View style={styles.titres}>
          <Text accessibilityRole="header" numberOfLines={1} style={[styles.titre, { color: c.texte }]}>
            {titre}
          </Text>
          {sousTitre ? (
            <Text numberOfLines={1} style={[styles.sousTitre, { color: c.texteDiscret }]}>
              {sousTitre}
            </Text>
          ) : null}
        </View>
        {droite}
        <Image source={require('../../../assets/demarrage.png')} style={styles.logo} resizeMode="contain" accessible={false} />
      </View>
      {defiler ? (
        <ScrollView
          ref={refDefilement}
          style={styles.flex}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.contenu, { paddingBottom: (pied ? 20 : marges.bottom + 24) }]}>
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.flex, styles.contenuFixe]}>{children}</View>
      )}
      {pied ? (
        <View style={[styles.pied, { backgroundColor: c.barre, borderTopColor: c.bordure, paddingBottom: marges.bottom + 12 }]}>{pied}</View>
      ) : null}
    </View>
  );
}

export function Carte({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const c = usePalette();
  return <View style={[styles.carte, { backgroundColor: c.surface, borderColor: c.bordure }, style]}>{children}</View>;
}

/** Séparateur de ligne à l'intérieur d'une carte. */
export function Separateur() {
  const c = usePalette();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.bordure }} />;
}

/** Libellé de section doré, en capitales (« CONNEXIONS FOURNISSEURS (OAUTH) »). */
export function Etiquette({ children, droite }: { children: ReactNode; droite?: ReactNode }) {
  const c = usePalette();
  return (
    <View style={styles.etiquetteLigne}>
      <Text style={[styles.etiquette, { color: c.accentTexte }]}>{children}</Text>
      {droite}
    </View>
  );
}

export function TexteDiscret({ children, style }: { children: ReactNode; style?: StyleProp<object> }) {
  const c = usePalette();
  return <Text style={[styles.discret, { color: c.texteDiscret }, style]}>{children}</Text>;
}

export function Bouton({
  libelle,
  onPress,
  variante = 'ligne',
  petit = false,
  enCours = false,
  desactive = false,
  icone,
  style,
}: {
  libelle: string;
  onPress: () => void;
  variante?: 'or' | 'ligne' | 'texte' | 'danger';
  petit?: boolean;
  enCours?: boolean;
  desactive?: boolean;
  icone?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const c = usePalette();
  const inactif = desactive || enCours;
  const couleurTexte = variante === 'or' ? c.surAccent : variante === 'danger' ? c.danger : variante === 'texte' ? c.accentTexte : c.texte;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={libelle}
      accessibilityState={{ disabled: inactif, busy: enCours }}
      disabled={inactif}
      onPress={onPress}
      style={({ pressed }) => [
        styles.bouton,
        petit ? styles.boutonPetit : styles.boutonGrand,
        variante === 'or'
          ? { backgroundColor: c.accent }
          : variante === 'texte'
            ? { backgroundColor: 'transparent', paddingHorizontal: 6 }
            : { backgroundColor: c.barre, borderWidth: 1, borderColor: variante === 'danger' ? c.danger : c.bordure },
        { opacity: inactif ? 0.55 : pressed ? 0.85 : 1 },
        style,
      ]}>
      {enCours ? <ActivityIndicator size="small" color={couleurTexte} /> : icone}
      <Text numberOfLines={1} style={[petit ? styles.boutonTextePetit : styles.boutonTexte, { color: couleurTexte }]}>
        {libelle}
      </Text>
    </Pressable>
  );
}

export function Pastille({ libelle, ton = 'contour', point = false }: { libelle: string; ton?: Ton; point?: boolean }) {
  const c = usePalette();
  const k = couleursTon(c, ton);
  return (
    <View style={[styles.pastille, { backgroundColor: k.fond }]}>
      {point ? <View style={[styles.point, { backgroundColor: k.texte }]} /> : null}
      <Text numberOfLines={1} style={[styles.pastilleTexte, { color: k.texte }]}>
        {libelle}
      </Text>
    </View>
  );
}

/** Choix exclusif en segments (onglets, transport, authentification). */
export function Segments<T extends string>({
  options,
  valeur,
  onChange,
  desactive = false,
}: {
  options: readonly (readonly [T, string])[];
  valeur: T;
  onChange: (v: T) => void;
  desactive?: boolean;
}) {
  const c = usePalette();
  return (
    <View style={[styles.segments, { backgroundColor: c.barre, borderColor: c.bordure }]}>
      {options.map(([id, libelle]) => {
        const choisi = id === valeur;
        return (
          <Pressable
            key={id}
            accessibilityRole="tab"
            accessibilityState={{ selected: choisi, disabled: desactive }}
            disabled={desactive}
            onPress={() => onChange(id)}
            style={[styles.segment, choisi && { backgroundColor: c.accent }]}>
            <Text numberOfLines={1} style={[styles.segmentTexte, { color: choisi ? c.surAccent : c.texteDiscret }]}>
              {libelle}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Puce({ libelle, choisie, onPress }: { libelle: string; choisie: boolean; onPress: () => void }) {
  const c = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: choisie }}
      onPress={onPress}
      style={[
        styles.puce,
        { backgroundColor: choisie ? c.accentDoux : c.surface, borderColor: choisie ? 'rgba(227,173,106,.5)' : c.bordure },
      ]}>
      <Text numberOfLines={1} style={[styles.puceTexte, { color: choisie ? c.accentTexte : c.texte }]}>
        {libelle}
      </Text>
    </Pressable>
  );
}

export function Interrupteur({
  valeur,
  onChange,
  desactive,
  libelle,
}: {
  valeur: boolean;
  onChange: (v: boolean) => void;
  desactive?: boolean;
  libelle: string;
}) {
  const c = usePalette();
  return (
    <Switch
      {...({ activeThumbColor: '#FFFFFF' } as object)}
      accessibilityLabel={libelle}
      value={valeur}
      disabled={desactive}
      onValueChange={onChange}
      trackColor={{ true: c.accent, false: c.bordure }}
      thumbColor="#FFFFFF"
    />
  );
}

/** Champ de formulaire : libellé (avec * si requis), saisie, aide et erreur. */
export function Champ({
  libelle,
  requis,
  aide,
  erreur,
  multiligne,
  mono,
  ...props
}: TextInputProps & { libelle?: string; requis?: boolean; aide?: string; erreur?: string | null; multiligne?: boolean; mono?: boolean }) {
  const c = usePalette();
  return (
    <View style={styles.champBloc}>
      {libelle ? (
        <Text style={[styles.champLibelle, { color: c.texte }]}>
          {libelle}
          {requis ? <Text style={{ color: c.accentTexte }}> *</Text> : null}
        </Text>
      ) : null}
      <TextInput
        placeholderTextColor={c.texteDiscret}
        autoCapitalize="none"
        autoCorrect={false}
        multiline={multiligne}
        {...props}
        style={[
          styles.champ,
          multiligne && styles.champMulti,
          mono && styles.mono,
          { backgroundColor: c.barre, borderColor: erreur ? c.danger : c.bordure, color: c.texte },
          props.style,
        ]}
      />
      {aide ? <Text style={[styles.aide, { color: c.texteDiscret }]}>{aide}</Text> : null}
      {erreur ? <Text style={[styles.aide, { color: c.danger }]}>{erreur}</Text> : null}
    </View>
  );
}

/** Champ de recherche avec la loupe (en-tête des listes). */
export function Recherche({ valeur, onChange, placeholder, onSubmit }: { valeur: string; onChange: (v: string) => void; placeholder: string; onSubmit?: () => void }) {
  const c = usePalette();
  return (
    <View style={styles.recherche}>
      <TextInput
        accessibilityLabel={placeholder}
        value={valeur}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={c.texteDiscret}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType={onSubmit ? 'search' : 'done'}
        onSubmitEditing={onSubmit}
        style={[styles.champ, styles.rechercheChamp, { backgroundColor: c.barre, borderColor: c.bordure, color: c.texte }]}
      />
      <View style={styles.loupe} pointerEvents="none">
        <IconeLoupe couleur={c.texteDiscret} taille={18} />
      </View>
    </View>
  );
}

export function Chargement({ texte }: { texte?: string }) {
  const c = usePalette();
  return (
    <View style={styles.centre}>
      <ActivityIndicator color={c.accentTexte} />
      {texte ? <Text style={[styles.discret, { color: c.texteDiscret }]}>{texte}</Text> : null}
    </View>
  );
}

export function Erreur({ texte, onReessayer }: { texte: string; onReessayer?: () => void }) {
  const c = usePalette();
  return (
    <Carte style={styles.erreurCarte}>
      <Text style={[styles.discret, { color: c.danger }]}>{texte}</Text>
      {onReessayer ? <Bouton petit variante="texte" libelle={t('commun.reessayer')} onPress={onReessayer} /> : null}
    </Carte>
  );
}

export function Vide({ texte, children }: { texte: string; children?: ReactNode }) {
  const c = usePalette();
  return (
    <Carte style={styles.vide}>
      <Text style={[styles.discret, { color: c.texteDiscret, textAlign: 'center' }]}>{texte}</Text>
      {children}
    </Carte>
  );
}

/** Message bref en bas de l'écran (les « toasts » du site). */
export function useAvis(): { avis: ReactNode; montrer: (texte: string, ton?: 'succes' | 'danger') => void } {
  const [message, setMessage] = useState<{ texte: string; ton: 'succes' | 'danger' } | null>(null);
  const minuterie = useRef<ReturnType<typeof setTimeout> | null>(null);
  const montrer = useCallback((texte: string, ton: 'succes' | 'danger' = 'succes') => {
    if (minuterie.current) clearTimeout(minuterie.current);
    setMessage({ texte, ton });
    minuterie.current = setTimeout(() => setMessage(null), 3500);
  }, []);
  useEffect(() => () => {
    if (minuterie.current) clearTimeout(minuterie.current);
  }, []);
  return { avis: message ? <BandeauAvis texte={message.texte} ton={message.ton} /> : null, montrer };
}

function BandeauAvis({ texte, ton }: { texte: string; ton: 'succes' | 'danger' }) {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  return (
    <View
      accessibilityLiveRegion="polite"
      pointerEvents="none"
      style={[styles.avis, { bottom: marges.bottom + 16, backgroundColor: c.surfaceHaute, borderColor: ton === 'danger' ? c.danger : c.bordure }]}>
      <Text style={[styles.avisTexte, { color: ton === 'danger' ? c.danger : c.texte }]}>{texte}</Text>
    </View>
  );
}

export const stylesConfig = StyleSheet.create({
  ligne: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  colonne: { flex: 1, minWidth: 0 },
  nom: { fontFamily: famille.texteFort, fontSize: 14.5 },
  texte: { fontFamily: famille.texte, fontSize: 13.5, lineHeight: 19 },
  petit: { fontFamily: famille.texte, fontSize: 12, lineHeight: 17 },
  mono: { fontFamily: 'monospace', fontSize: 12.5 },
  enLigne: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  carteInterieur: { padding: 14, gap: 10 },
});

const styles = StyleSheet.create({
  flex: { flex: 1 },
  ecran: { flex: 1 },
  entete: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingBottom: 8 },
  retour: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  titres: { flex: 1, minWidth: 0 },
  titre: { fontFamily: famille.titre, fontSize: 19, letterSpacing: -0.4 },
  sousTitre: { fontFamily: famille.texte, fontSize: 12 },
  logo: { width: 30, height: 30, marginRight: 4 },
  contenu: { paddingHorizontal: 16, paddingTop: 6, gap: 12 },
  contenuFixe: { paddingHorizontal: 16, paddingTop: 6, gap: 12 },
  pied: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  carte: { borderWidth: 1, borderRadius: 16, overflow: 'hidden' },
  etiquetteLigne: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 4 },
  etiquette: { fontFamily: famille.texteGras, fontSize: 11, textTransform: 'uppercase', letterSpacing: 1.6 },
  discret: { fontFamily: famille.texte, fontSize: 13, lineHeight: 18 },
  bouton: { borderRadius: 999, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
  boutonPetit: { minHeight: 36, paddingHorizontal: 12 },
  boutonGrand: { minHeight: 50, paddingHorizontal: 18 },
  boutonTexte: { fontFamily: famille.texteGras, fontSize: 15 },
  boutonTextePetit: { fontFamily: famille.texteFort, fontSize: 12.5 },
  pastille: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 2, alignSelf: 'flex-start' },
  point: { width: 6, height: 6, borderRadius: 3 },
  pastilleTexte: { fontFamily: famille.texteFort, fontSize: 11.5 },
  segments: { flexDirection: 'row', borderWidth: 1, borderRadius: 999, padding: 3, gap: 3 },
  segment: { flex: 1, minHeight: 34, borderRadius: 999, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  segmentTexte: { fontFamily: famille.texteFort, fontSize: 12.5 },
  puce: { height: 34, paddingHorizontal: 13, borderRadius: 999, borderWidth: 1, justifyContent: 'center' },
  puceTexte: { fontFamily: famille.texteFort, fontSize: 13 },
  champBloc: { gap: 6 },
  champLibelle: { fontFamily: famille.texteFort, fontSize: 13 },
  champ: { minHeight: 50, borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, fontFamily: famille.texte, fontSize: 15 },
  champMulti: { minHeight: 96, paddingTop: 12, textAlignVertical: 'top' },
  mono: { fontFamily: 'monospace', fontSize: 13.5 },
  aide: { fontFamily: famille.texte, fontSize: 12, lineHeight: 17 },
  recherche: { justifyContent: 'center' },
  rechercheChamp: { minHeight: 48, paddingLeft: 40, fontSize: 14 },
  loupe: { position: 'absolute', left: 15 },
  centre: { alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 40 },
  erreurCarte: { padding: 14, gap: 6 },
  vide: { padding: 18, gap: 10, alignItems: 'center' },
  avis: { position: 'absolute', left: 16, right: 16, borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12 },
  avisTexte: { fontFamily: famille.texteMoyen, fontSize: 13.5, lineHeight: 19 },
});
