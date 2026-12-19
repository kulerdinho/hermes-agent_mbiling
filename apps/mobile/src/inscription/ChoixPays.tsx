import { useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

import { filtrerPays, type Pays } from './inscription';

/**
 * Choix du pays : le site utilise une liste déroulante ; ici, une liste avec recherche
 * (même liste, celle envoyée par le serveur).
 */
export function ChoixPays({
  pays,
  valeur,
  libelleVide,
  erreur,
  onChoisir,
}: {
  pays: Pays[];
  valeur: string;
  /** Texte quand aucun pays n'est choisi (« Choisissez… ») ; absent si un pays par défaut existe. */
  libelleVide: string;
  erreur: boolean;
  onChoisir: (code: string) => void;
}) {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const [ouvert, setOuvert] = useState(false);
  const [recherche, setRecherche] = useState('');
  const liste = useMemo(() => filtrerPays(pays, recherche), [pays, recherche]);
  const choisi = pays.find((p) => p.code === valeur);

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t('inscription.champ.pays')} : ${choisi?.nom ?? libelleVide}`}
        onPress={() => {
          setRecherche('');
          setOuvert(true);
        }}
        style={[styles.champ, { backgroundColor: c.barre, borderColor: erreur ? c.danger : c.bordure }]}
      >
        <Text style={[styles.valeur, { color: choisi ? c.texte : c.texteDiscret }]} numberOfLines={1}>
          {choisi?.nom ?? libelleVide}
        </Text>
        <Svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke={c.texteDiscret} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
          <Path d="M6 9l6 6 6-6" />
        </Svg>
      </Pressable>

      <Modal visible={ouvert} animationType="slide" onRequestClose={() => setOuvert(false)}>
        <View style={[styles.fenetre, { backgroundColor: c.fond, paddingTop: marges.top + 12, paddingBottom: marges.bottom }]}>
          <View style={styles.tete}>
            <Text accessibilityRole="header" style={[styles.titre, { color: c.texte }]}>
              {t('inscription.champ.pays')}
            </Text>
            <Pressable accessibilityRole="button" onPress={() => setOuvert(false)} hitSlop={10}>
              <Text style={[styles.fermer, { color: c.accentTexte }]}>{t('inscription.pays.fermer')}</Text>
            </Pressable>
          </View>
          <TextInput
            value={recherche}
            onChangeText={setRecherche}
            placeholder={t('inscription.pays.rechercher')}
            placeholderTextColor={c.texteDiscret}
            autoFocus
            autoCorrect={false}
            accessibilityLabel={t('inscription.pays.rechercher')}
            style={[styles.recherche, { backgroundColor: c.barre, borderColor: c.bordure, color: c.texte }]}
          />
          <FlatList
            data={liste}
            keyExtractor={(p) => p.code}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={<Text style={[styles.vide, { color: c.texteDiscret }]}>{t('inscription.pays.aucun')}</Text>}
            renderItem={({ item }) => {
              const actif = item.code === valeur;
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: actif }}
                  onPress={() => {
                    onChoisir(item.code);
                    setOuvert(false);
                  }}
                  style={({ pressed }) => [
                    styles.ligne,
                    { borderBottomColor: c.bordure, backgroundColor: actif ? c.accentDoux : pressed ? c.surface : 'transparent' },
                  ]}
                >
                  <Text style={[styles.nom, { color: actif ? c.accentTexte : c.texte }]}>{item.nom}</Text>
                  {item.indicatif ? <Text style={[styles.indicatif, { color: c.texteDiscret }]}>+{item.indicatif}</Text> : null}
                </Pressable>
              );
            }}
          />
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  champ: {
    height: 50,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  valeur: { flex: 1, fontFamily: famille.texte, fontSize: 15 },
  fenetre: { flex: 1, paddingHorizontal: 20, gap: 12 },
  tete: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  titre: { fontFamily: famille.titre, fontSize: 22, letterSpacing: -0.4 },
  fermer: { fontFamily: famille.texteGras, fontSize: 15 },
  recherche: { height: 48, borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, fontFamily: famille.texte, fontSize: 15 },
  vide: { fontFamily: famille.texte, fontSize: 14, textAlign: 'center', marginTop: 24 },
  ligne: {
    minHeight: 50,
    paddingHorizontal: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 10,
  },
  nom: { flex: 1, fontFamily: famille.texteMoyen, fontSize: 15 },
  indicatif: { fontFamily: famille.texte, fontSize: 13 },
});
