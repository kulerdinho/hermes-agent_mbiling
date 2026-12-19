/**
 * Choix du rôle de l'agent principal (maquette PremiersPas2) : un champ qui déroule la liste des
 * rôles réglés dans Management, suivie de « Autre rôle… ».
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { AUTRE_ROLE } from '@/accueil/accueil';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

import { couleursAccueil } from './Habillage';

export function ChoixRole({ roles, valeur, choisir }: { roles: string[]; valeur: string; choisir: (role: string) => void }) {
  const c = usePalette();
  const a = couleursAccueil(c);
  const [ouvert, setOuvert] = useState(false);
  const options = [...roles.map((r) => ({ valeur: r, libelle: r })), { valeur: AUTRE_ROLE, libelle: t('premiersPas.autreRole') }];
  const affiche = options.find((o) => o.valeur === valeur)?.libelle ?? valeur;
  return (
    <View style={styles.boite}>
      <Pressable
        accessibilityRole="combobox"
        accessibilityLabel={t('premiersPas.role')}
        accessibilityState={{ expanded: ouvert }}
        onPress={() => setOuvert((o) => !o)}
        style={[styles.champ, { borderColor: a.ligneForte, backgroundColor: a.panneau }]}
      >
        <Text numberOfLines={1} style={[styles.valeur, { color: c.texte }]}>
          {affiche}
        </Text>
        <Svg width={16} height={16} viewBox="0 0 24 24" style={{ transform: [{ rotate: ouvert ? '180deg' : '0deg' }] }}>
          <Path d="M6 9l6 6 6-6" fill="none" stroke={a.discret} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      </Pressable>
      {ouvert ? (
        <View accessibilityRole="list" style={[styles.liste, { backgroundColor: a.carte, borderColor: a.ligne }]}>
          {options.map((o) => {
            const choisi = o.valeur === valeur;
            return (
              <Pressable
                key={o.valeur}
                accessibilityRole="radio"
                accessibilityState={{ selected: choisi }}
                onPress={() => {
                  choisir(o.valeur);
                  setOuvert(false);
                }}
                style={[styles.option, { backgroundColor: choisi ? c.accentDoux : 'transparent' }]}
              >
                <Text style={[styles.optionTexte, { color: choisi ? c.accentTexte : c.texte }]}>{o.libelle}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  boite: { gap: 6 },
  champ: { height: 50, borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 8 },
  valeur: { flex: 1, fontFamily: famille.texte, fontSize: 15 },
  liste: { borderWidth: 1, borderRadius: 14, padding: 4 },
  option: { paddingHorizontal: 12, paddingVertical: 11, borderRadius: 10 },
  optionTexte: { fontFamily: famille.texteMoyen, fontSize: 14 },
});
