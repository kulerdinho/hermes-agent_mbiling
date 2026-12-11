import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path, Rect } from 'react-native-svg';

import { nomAgent } from '@/cloud/agents';
import { useDiscussion } from '@/cloud/CanalContexte';
import { AvatarAgent } from '@/composants/AvatarAgent';
import { BulleDiscussion } from '@/composants/BulleDiscussion';
import { ChoixModele } from '@/composants/ChoixModele';
import { IconeMicro, IconeTelephone } from '@/composants/Icones';
import { ModeAppel } from '@/composants/ModeAppel';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';
import { useDictee } from '@/voix/useDictee';

/** Discussion avec un agent : historique, réponse en direct, activité des outils, Stop. */
export default function EcranDiscussion() {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const params = useLocalSearchParams<{ profil: string; session: string; nom?: string }>();
  const profil = String(params.profil);
  const nom = nomAgent(profil, params.nom ? String(params.nom) : '');
  const idStocke = params.session && params.session !== 'nouvelle' ? String(params.session) : null;

  const { discussion, etat } = useDiscussion(profil, idStocke);
  const [brouillon, setBrouillon] = useState('');
  const [appelOuvert, setAppelOuvert] = useState(false);
  const ajouterDicte = useCallback((texte: string) => setBrouillon((b) => (b.trim() ? `${b.trimEnd()} ${texte}` : texte)), []);
  const dictee = useDictee(profil, ajouterDicte);
  const { bulles, enCours } = etat.transcription;

  const statut =
    etat.canal === 'reconnexion' || etat.canal === 'connexion'
      ? t('discussion.reconnexion')
      : etat.canal === 'ferme'
        ? t('discussion.horsLigne')
        : enCours
          ? t('discussion.travaille')
          : t('discussion.disponible');

  const envoyer = () => {
    if (!brouillon.trim()) return;
    discussion.envoyer(brouillon);
    setBrouillon('');
  };
  const montrerStop = enCours && !brouillon.trim();
  const montrerMicro = !montrerStop && (!brouillon.trim() || dictee.etat !== 'repos');

  return (
    <KeyboardAvoidingView style={[styles.racine, { backgroundColor: c.fond }]} behavior="padding">
      <View style={[styles.entete, { paddingTop: marges.top + 8, borderBottomColor: c.barreBordure, backgroundColor: c.fond }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('discussion.retour')} onPress={() => router.back()} hitSlop={8} style={styles.retour}>
          <Svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke={c.texte} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <Path d="M19 12H5M11 6l-6 6 6 6" />
          </Svg>
        </Pressable>
        <AvatarAgent nom={nom} cle={profil} taille={42} />
        <View style={styles.enteteTextes}>
          <Text accessibilityRole="header" numberOfLines={1} style={[styles.nom, { color: c.texte }]}>
            {nom}
          </Text>
          <Text style={[styles.statut, { color: enCours && etat.canal === 'ouvert' ? c.succes : c.texteDiscret }]}>{statut}</Text>
        </View>
        <ChoixModele discussion={discussion} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('appel.appeler')}
          onPress={() => {
            if (dictee.etat === 'repos') setAppelOuvert(true);
          }}
          hitSlop={6}
          style={styles.retour}
        >
          <IconeTelephone couleur={c.texte} taille={22} />
        </Pressable>
      </View>

      {etat.chargement ? (
        <View style={styles.centre}>
          <ActivityIndicator color={c.accent} />
          <Text style={[styles.aide, { color: c.texteDiscret }]}>{t('discussion.chargement')}</Text>
        </View>
      ) : etat.erreurChargement ? (
        <View style={styles.centre}>
          <Text style={[styles.aide, { color: c.danger }]}>{t('discussion.erreurChargement')}</Text>
        </View>
      ) : bulles.length === 0 ? (
        <View style={styles.centre}>
          <Text style={[styles.aide, { color: c.texteDiscret }]}>{t('discussion.vide')}</Text>
        </View>
      ) : (
        <FlatList
          inverted
          data={[...bulles].reverse()}
          keyExtractor={(b) => b.cle}
          contentContainerStyle={styles.liste}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) => (
            <BulleDiscussion
              bulle={item}
              onRenvoyer={(cle) => discussion.renvoyer(cle)}
              onRepondre={(id, choix) => discussion.repondre(id, choix)}
              onRepondreQuestion={(id, reponse) => void discussion.repondreQuestion(id, reponse)}
            />
          )}
        />
      )}

      {dictee.erreur ? (
        <Pressable accessibilityRole="button" onPress={dictee.effacerErreur} style={[styles.erreurVoix, { backgroundColor: c.surface, borderTopColor: c.barreBordure }]}>
          <Text style={[styles.aide, { color: c.danger }]}>{dictee.erreur}</Text>
        </Pressable>
      ) : null}

      <View style={[styles.composeur, { paddingBottom: marges.bottom + 10, backgroundColor: c.barre, borderTopColor: c.barreBordure }]}>
        <TextInput
          value={brouillon}
          onChangeText={setBrouillon}
          placeholder={
            dictee.etat === 'ecoute' ? t('voix.ecoute') : dictee.etat === 'transcription' ? t('voix.transcription') : `${t('discussion.ecrire')} ${nom}…`
          }
          placeholderTextColor={c.texteDiscret}
          accessibilityLabel={`${t('discussion.ecrire')} ${nom}`}
          multiline
          style={[styles.saisie, { color: c.texte, backgroundColor: c.surface, borderColor: c.bordure }]}
        />
        {montrerStop ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('discussion.arreter')}
            onPress={() => discussion.arreter()}
            style={[styles.bouton, { backgroundColor: c.surface, borderColor: c.danger, borderWidth: 1.5 }]}
          >
            <Svg width={16} height={16} viewBox="0 0 24 24">
              <Rect x={5} y={5} width={14} height={14} rx={2.5} fill={c.danger} />
            </Svg>
          </Pressable>
        ) : montrerMicro ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={dictee.etat === 'ecoute' ? t('voix.terminer') : t('voix.dicter')}
            accessibilityState={{ busy: dictee.etat === 'transcription' }}
            disabled={dictee.etat === 'transcription'}
            onPress={() => void dictee.basculer()}
            style={[
              styles.bouton,
              dictee.etat === 'ecoute'
                ? { backgroundColor: c.danger }
                : { backgroundColor: c.surface, borderColor: c.bordure, borderWidth: 1 },
            ]}
          >
            {dictee.etat === 'transcription' ? (
              <ActivityIndicator color={c.accent} />
            ) : dictee.etat === 'ecoute' ? (
              <Svg width={16} height={16} viewBox="0 0 24 24">
                <Rect x={5} y={5} width={14} height={14} rx={2.5} fill="#FFFFFF" />
              </Svg>
            ) : (
              <IconeMicro couleur={c.texte} taille={22} />
            )}
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('discussion.envoyer')}
            accessibilityState={{ disabled: !brouillon.trim() }}
            disabled={!brouillon.trim()}
            onPress={envoyer}
            style={[styles.bouton, { backgroundColor: c.accent, opacity: brouillon.trim() ? 1 : 0.45 }]}
          >
            <Svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke={c.surAccent} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
              <Path d="M12 19V5M5 12l7-7 7 7" />
            </Svg>
          </Pressable>
        )}
      </View>

      <ModeAppel
        visible={appelOuvert}
        profil={profil}
        nom={nom}
        discussion={discussion}
        transcription={etat.transcription}
        onFermer={() => setAppelOuvert(false)}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  racine: { flex: 1 },
  entete: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, paddingBottom: 12, borderBottomWidth: 1 },
  retour: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  enteteTextes: { flex: 1, gap: 2 },
  nom: { fontFamily: famille.titre, fontSize: 17 },
  statut: { fontFamily: famille.texteMoyen, fontSize: 12 },
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 24 },
  aide: { fontFamily: famille.texte, fontSize: 14, textAlign: 'center' },
  liste: { paddingHorizontal: 14, paddingVertical: 14, gap: 10 },
  composeur: { flexDirection: 'row', alignItems: 'flex-end', gap: 10, paddingHorizontal: 12, paddingTop: 10, borderTopWidth: 1 },
  saisie: { flex: 1, minHeight: 48, maxHeight: 130, borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, paddingTop: 13, paddingBottom: 13, fontFamily: famille.texte, fontSize: 15 },
  erreurVoix: { paddingHorizontal: 16, paddingVertical: 10, borderTopWidth: 1 },
  bouton: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
});
