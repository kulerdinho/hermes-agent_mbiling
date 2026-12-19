import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { nomMembre, tagMembre, type AgentConnu, type Membre } from '@/groupes/groupes';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

import { PastilleMembre } from './PastilleMembre';

type Props = {
  suggestions: Membre[];
  agents: AgentConnu[];
  couleurs: Map<string, string>;
  onChoisir(m: Membre): void;
};

/** « @… » en cours de frappe : les agents du groupe à viser (le premier est proposé d'office). */
export function MenuMention({ suggestions, agents, couleurs, onChoisir }: Props) {
  const c = usePalette();
  return (
    <View
      accessibilityLabel={t('groupes.agentsDuGroupe')}
      style={[styles.cadre, { backgroundColor: c.barre, borderColor: c.bordure, shadowColor: '#000' }]}
    >
      <Text style={[styles.titre, { color: c.texteDiscret }]}>{t('groupes.mentionner')}</Text>
      {suggestions.length === 0 ? (
        <Text style={[styles.vide, { color: c.texteDiscret }]}>{t('groupes.aucuneMention')}</Text>
      ) : (
        <ScrollView keyboardShouldPersistTaps="always" style={styles.liste}>
          {suggestions.map((m, i) => {
            const nom = nomMembre(m, agents);
            return (
              <Pressable
                key={m.member_id ?? i}
                accessibilityRole="button"
                accessibilityState={{ selected: i === 0 }}
                onPress={() => onChoisir(m)}
                style={({ pressed }) => [styles.ligne, { backgroundColor: i === 0 || pressed ? c.surfaceHaute : 'transparent' }]}
              >
                <PastilleMembre nom={nom} couleur={couleurs.get(m.profile || m.member_id || '') ?? c.accentTexte} taille={28} />
                <View style={styles.textes}>
                  <Text numberOfLines={1} style={[styles.nom, { color: c.texte }]}>
                    {nom}
                  </Text>
                  <Text numberOfLines={1} style={[styles.tag, { color: c.texteDiscret }]}>
                    {tagMembre(m)}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  cadre: {
    // Dans le flux, juste au-dessus de la saisie : sur Android, un menu qui déborde ne reçoit pas les appuis.
    alignSelf: 'flex-start',
    marginLeft: 12,
    marginBottom: 8,
    width: 280,
    borderWidth: 1,
    borderRadius: 16,
    padding: 6,
    gap: 2,
    elevation: 8,
    shadowOpacity: 0.3,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
  },
  titre: { fontFamily: famille.texteFort, fontSize: 11.5, paddingHorizontal: 8, paddingVertical: 4 },
  vide: { fontFamily: famille.texte, fontSize: 13, padding: 8 },
  liste: { maxHeight: 230 },
  ligne: { height: 46, paddingHorizontal: 8, borderRadius: 10, flexDirection: 'row', alignItems: 'center', gap: 10 },
  textes: { flex: 1, minWidth: 0 },
  nom: { fontFamily: famille.texteFort, fontSize: 14 },
  tag: { fontFamily: famille.texte, fontSize: 12 },
});
