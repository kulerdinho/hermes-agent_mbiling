import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import type { Bulle } from '@/discussion/transcription';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

type Question = Extract<Bulle, { type: 'question' }>;

type Props = {
  bulle: Question;
  /** Texte, choix cochés (choix multiples), ou null pour passer. */
  onRepondre(idQuestion: string, reponse: string | string[] | null): void;
};

/** Question posée par l'agent : un choix d'un appui, ou une réponse libre ; « Passer » la laisse sans réponse. */
export function CarteQuestion({ bulle, onRepondre }: Props) {
  const c = usePalette();
  const [libre, setLibre] = useState('');
  const [coches, setCoches] = useState<string[]>([]);

  const repondu = bulle.reponse !== undefined;
  const basculer = (choix: string) => setCoches((l) => (l.includes(choix) ? l.filter((x) => x !== choix) : [...l, choix]));
  const envoyerLibre = () => {
    const texte = libre.trim();
    if (!texte) return;
    onRepondre(bulle.idQuestion, bulle.multiple ? [texte] : texte);
  };

  return (
    <View style={[styles.carte, { backgroundColor: c.surfaceHaute, borderColor: c.accent }]}>
      <Text style={[styles.titre, { color: c.accentTexte }]}>{t('question.titre')}</Text>
      <Text selectable style={[styles.texte, { color: c.texte }]}>
        {bulle.question}
      </Text>

      {repondu ? (
        <Text style={[styles.statut, { color: bulle.reponse ? c.succes : c.texteDiscret }]}>
          {bulle.reponse === 'reglee'
            ? t('question.reglee')
            : bulle.reponse
              ? `${t('question.reponse')} ${bulle.reponse}`
              : t('question.passee')}
        </Text>
      ) : (
        <>
          {bulle.choix.length ? (
            <View style={styles.choix}>
              {bulle.choix.map((choix) => {
                const coche = coches.includes(choix);
                return (
                  <Pressable
                    key={choix}
                    accessibilityRole={bulle.multiple ? 'checkbox' : 'button'}
                    accessibilityState={bulle.multiple ? { checked: coche } : undefined}
                    onPress={() => (bulle.multiple ? basculer(choix) : onRepondre(bulle.idQuestion, choix))}
                    style={({ pressed }) => [
                      styles.boutonChoix,
                      { borderColor: coche ? c.accent : c.bordure, backgroundColor: coche ? c.accent : 'transparent', opacity: pressed ? 0.8 : 1 },
                    ]}
                  >
                    <Text style={[styles.texteChoix, { color: coche ? c.surAccent : c.texte }]}>{choix}</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          {bulle.multiple ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: !coches.length }}
              disabled={!coches.length}
              onPress={() => onRepondre(bulle.idQuestion, coches)}
              style={[styles.valider, { backgroundColor: c.accent, opacity: coches.length ? 1 : 0.45 }]}
            >
              <Text style={[styles.texteChoix, { color: c.surAccent }]}>{t('question.valider')}</Text>
            </Pressable>
          ) : null}

          <View style={styles.ligneLibre}>
            <TextInput
              value={libre}
              onChangeText={setLibre}
              onSubmitEditing={envoyerLibre}
              returnKeyType="send"
              placeholder={bulle.choix.length ? t('question.autre') : t('question.votreReponse')}
              placeholderTextColor={c.texteDiscret}
              accessibilityLabel={t('question.votreReponse')}
              style={[styles.saisie, { color: c.texte, backgroundColor: c.fond, borderColor: c.bordure }]}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('discussion.envoyer')}
              disabled={!libre.trim()}
              onPress={envoyerLibre}
              style={[styles.envoyer, { backgroundColor: c.accent, opacity: libre.trim() ? 1 : 0.45 }]}
            >
              <Text style={[styles.texteChoix, { color: c.surAccent }]}>{t('discussion.envoyer')}</Text>
            </Pressable>
          </View>

          <Pressable accessibilityRole="button" hitSlop={8} onPress={() => onRepondre(bulle.idQuestion, null)} style={styles.passer}>
            <Text style={[styles.lien, { color: c.texteDiscret }]}>{t('question.passer')}</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  carte: { alignSelf: 'stretch', borderWidth: 1.5, borderRadius: 18, padding: 14, gap: 10 },
  titre: { fontFamily: famille.texteGras, fontSize: 14 },
  texte: { fontFamily: famille.texte, fontSize: 15, lineHeight: 22 },
  statut: { fontFamily: famille.texteFort, fontSize: 13 },
  choix: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  boutonChoix: { borderWidth: 1, borderRadius: 14, paddingVertical: 9, paddingHorizontal: 13 },
  texteChoix: { fontFamily: famille.texteFort, fontSize: 14 },
  valider: { alignSelf: 'flex-start', borderRadius: 14, paddingVertical: 9, paddingHorizontal: 16 },
  ligneLibre: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  saisie: { flex: 1, minHeight: 42, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, fontFamily: famille.texte, fontSize: 14 },
  envoyer: { borderRadius: 12, paddingVertical: 11, paddingHorizontal: 14 },
  passer: { alignSelf: 'flex-start' },
  lien: { fontFamily: famille.texteFort, fontSize: 13, textDecorationLine: 'underline' },
});
