/**
 * Marques sobres des fournisseurs d'IA proposés à l'étape « Son cerveau » (dessinées, pas les
 * logos officiels) : les mêmes tracés que Mbiling Web, sur une tuile au dégradé du fournisseur.
 */
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G, Path } from 'react-native-svg';

import type { IdFournisseur } from '@/accueil/accueil';
import { FICHES } from '@/accueil/fournisseurs';
import { famille } from '@/theme/typographie';

import { Degrade, OR } from './Habillage';

export function LogoFournisseur({ id, taille = 23 }: { id: IdFournisseur; taille?: number }) {
  switch (id) {
    case 'openai':
      return (
        <Svg width={taille} height={taille} viewBox="0 0 24 24">
          <G fill="none" stroke="#fff" strokeWidth={1.7}>
            <Path d="M12 3.2a4.3 4.3 0 0 1 4.2 3.4l.3 1.5" />
            <Path d="M19.6 8.1a4.3 4.3 0 0 1-.3 5.4l-1 1.1" />
            <Path d="M18.9 16.6a4.3 4.3 0 0 1-4.9 2.2l-1.5-.4" />
            <Path d="M12 20.8a4.3 4.3 0 0 1-4.2-3.4l-.3-1.5" />
            <Path d="M4.4 15.9a4.3 4.3 0 0 1 .3-5.4l1-1.1" />
            <Path d="M5.1 7.4A4.3 4.3 0 0 1 10 5.2l1.5.4" />
            <Circle cx={12} cy={12} r={3.1} />
          </G>
        </Svg>
      );
    case 'anthropic':
      return (
        <Svg width={taille} height={taille} viewBox="0 0 24 24">
          <G stroke="#fff" strokeWidth={2} strokeLinecap="round">
            <Path d="M12 3v6" />
            <Path d="M12 15v6" />
            <Path d="M3 12h6" />
            <Path d="M15 12h6" />
            <Path d="M5.6 5.6l4.2 4.2" />
            <Path d="M14.2 14.2l4.2 4.2" />
            <Path d="M18.4 5.6l-4.2 4.2" />
            <Path d="M9.8 14.2l-4.2 4.2" />
          </G>
        </Svg>
      );
    case 'qwen':
      return (
        <Svg width={taille} height={taille} viewBox="0 0 24 24">
          <G fill="none" stroke="#fff" strokeWidth={1.8} strokeLinejoin="round">
            <Path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z" />
            <Path d="M12 8.2l3.3 1.9v3.8L12 15.8l-3.3-1.9v-3.8z" />
          </G>
        </Svg>
      );
    case 'deepseek':
      return (
        <Svg width={taille} height={taille} viewBox="0 0 24 24">
          <Path
            fill="#fff"
            d="M3 13.5c2.5 1.2 4.6.9 6.6-.6 1.4 2.6 4 4.3 7 4.3 2.2 0 3.9-.9 4.4-2.1-1.2.4-2.4.2-3.3-.5 1.5-.9 2.4-2.4 2.3-4.1-1 .9-2.3 1.2-3.5.9-.6-2.3-2.8-4-5.3-4C8.4 7.4 6.6 9 6 11.2c-1 .9-2 1.6-3 2.3z"
          />
        </Svg>
      );
    default:
      return null;
  }
}

/** Tuile 40×40 du fournisseur (dégradé de sa marque). */
export function TuileFournisseur({ id }: { id: IdFournisseur }) {
  return (
    <View style={styles.tuile}>
      <Degrade couleurs={FICHES[id].teinte} rayon={11} />
      {/* Une View (position relative) : sur le web, le dégradé positionné passerait sinon par-dessus. */}
      <View>
        <LogoFournisseur id={id} />
      </View>
    </View>
  );
}

/** Tuile « + » de l'« Autre API ». */
export function TuileAutre({ fond, couleur }: { fond: string; couleur: string }) {
  return (
    <View style={[styles.tuile, { backgroundColor: fond }]}>
      <Text style={[styles.plus, { color: couleur }]}>+</Text>
    </View>
  );
}

/** Rond doré « M » de l'IA Mbiling. */
export function SpiraleMbiling() {
  return (
    <View style={styles.spirale}>
      <Degrade couleurs={OR} rayon={20} />
      <Text style={styles.m}>M</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tuile: { width: 40, height: 40, borderRadius: 11, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  plus: { fontFamily: famille.titre, fontSize: 20 },
  spirale: { width: 40, height: 40, borderRadius: 20, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  m: { fontFamily: famille.titre, fontSize: 18, color: '#1f160b' },
});
