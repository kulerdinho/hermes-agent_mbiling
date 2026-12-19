import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Marque } from '@/composants/Marque';
import { t, type CleTexte } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

type Props = {
  titre: CleTexte;
  description: CleTexte;
  /** Titre déjà composé (ex. « Bonjour Josué »), à la place de `titre`. */
  titreTexte?: string;
  /** Élément affiché à droite du titre (ex. bouton des réglages). */
  action?: ReactNode;
  /** Contenu déjà disponible, affiché au-dessus de la carte « Bientôt disponible ». */
  contenu?: ReactNode;
};

/** Écran d'onglet encore vide : titre, phrase d'explication, pastille « Bientôt disponible ». */
export function EcranAVenir({ titre, description, titreTexte, action, contenu }: Props) {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  return (
    <View style={[styles.racine, { backgroundColor: c.fond, paddingTop: marges.top + 22 }]}>
      <Marque />
      <View style={styles.entete}>
        <Text accessibilityRole="header" style={[styles.titre, { color: c.texte }]} numberOfLines={1}>
          {titreTexte || t(titre)}
        </Text>
        {action}
      </View>
      {contenu}
      <View style={[styles.carte, { backgroundColor: c.surface, borderColor: c.bordure }]}>
        <Text style={[styles.description, { color: c.texteDoux }]}>{t(description)}</Text>
        <View style={[styles.pastille, { borderColor: c.bordure }]}>
          <Text style={[styles.pastilleTexte, { color: c.texteDiscret }]}>{t('commun.bientot')}</Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  racine: { flex: 1, paddingHorizontal: 20, gap: 16 },
  entete: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  titre: { flexShrink: 1, fontFamily: famille.titre, fontSize: 28, letterSpacing: -0.5 },
  carte: { borderWidth: 1, borderRadius: 22, padding: 16, gap: 12 },
  description: { fontFamily: famille.texte, fontSize: 15, lineHeight: 22 },
  pastille: { alignSelf: 'flex-start', borderWidth: 1, borderRadius: 999, paddingVertical: 5, paddingHorizontal: 10 },
  pastilleTexte: { fontFamily: famille.texteFort, fontSize: 12 },
});
