import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path } from 'react-native-svg';

import { MenuGroupe, type ActionsGroupe } from '@/composants/groupes/MenuGroupe';
import {
  archiverGroupe,
  chargerSalons,
  filtrerSalons,
  ilYa,
  messageErreur,
  renommerGroupe,
  supprimerGroupe,
  type Salon,
} from '@/groupes/groupes';
import { nouvelId, routes, useAgentsGroupes, useRequeteGroupes } from '@/groupes/useGroupes';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

/** Les groupes : la liste (ou les groupes archivés), la recherche, et « + » pour en créer un. */
export default function EcranGroupes() {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const { requete, connecte } = useRequeteGroupes();
  const { agents } = useAgentsGroupes();
  const [salons, setSalons] = useState<Salon[] | null>(null);
  const [erreur, setErreur] = useState('');
  const [filtre, setFiltre] = useState('');
  const [vueArchives, setVueArchives] = useState(false);
  const [cible, setCible] = useState<Salon | null>(null);

  const charger = useCallback(async () => {
    try {
      setSalons(await chargerSalons(requete, vueArchives));
      setErreur('');
    } catch (e) {
      setErreur(t('groupes.erreurListe').replace('{erreur}', messageErreur(e)));
    }
  }, [requete, vueArchives]);

  // Rechargée à chaque retour sur l'écran (un groupe créé, renommé ou archivé ailleurs).
  useFocusEffect(
    useCallback(() => {
      if (connecte) void charger();
    }, [connecte, charger]),
  );

  const actions = (s: Salon): ActionsGroupe => ({
    renommer: async (nom) => {
      await renommerGroupe(requete, nouvelId, s.room_id, nom);
      await charger();
    },
    archiver: async (archive) => {
      await archiverGroupe(requete, s.room_id, archive);
      await charger();
    },
    supprimer: async () => {
      await supprimerGroupe(requete, s.room_id);
      await charger();
    },
  });

  const visibles = salons ? filtrerSalons(salons, filtre, agents) : [];

  const entete = (
    <View style={styles.entete}>
      <View style={styles.barre}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('discussion.retour')} onPress={() => router.back()} hitSlop={8} style={styles.icone}>
          <Svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke={c.texte} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <Path d="M15 6l-6 6 6 6" />
          </Svg>
        </Pressable>
        <Text accessibilityRole="header" style={[styles.titre, { color: c.texte }]}>
          {vueArchives ? t('groupes.titreArchives') : t('groupes.titre')}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('groupes.nouveau')}
          accessibilityState={{ disabled: !connecte }}
          disabled={!connecte}
          onPress={() => router.push(routes.creation)}
          style={[styles.plus, { backgroundColor: c.accent, opacity: connecte ? 1 : 0.4 }]}
        >
          <Svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke={c.surAccent} strokeWidth={2.4} strokeLinecap="round">
            <Path d="M12 5v14M5 12h14" />
          </Svg>
        </Pressable>
      </View>

      {!vueArchives && salons && salons.length === 0 && !erreur ? (
        <View style={[styles.accroche, { backgroundColor: c.surface, borderColor: c.bordure }]}>
          <View style={[styles.accrocheIcone, { backgroundColor: c.accentDoux }]}>
            <Svg width={24} height={24} viewBox="0 0 24 24" fill="none" stroke={c.accentTexte} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
              <Circle cx={9} cy={8} r={3.2} />
              <Path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" />
              <Circle cx={17} cy={9} r={2.5} />
              <Path d="M16 14.2c2.8.3 5 2.7 5 5.8" />
            </Svg>
          </View>
          <Text style={[styles.accrocheTitre, { color: c.texte }]}>{t('groupes.accroche')}</Text>
          <Text style={[styles.accrocheTexte, { color: c.texteDiscret }]}>{t('groupes.explication')}</Text>
        </View>
      ) : null}

      <View style={[styles.recherche, { backgroundColor: c.surface, borderColor: c.bordure }]}>
        <Svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke={c.texteDiscret} strokeWidth={2} strokeLinecap="round">
          <Circle cx={11} cy={11} r={7} />
          <Path d="M20 20l-3.5-3.5" />
        </Svg>
        <TextInput
          value={filtre}
          onChangeText={setFiltre}
          placeholder={t('groupes.recherche')}
          placeholderTextColor={c.texteDiscret}
          accessibilityLabel={t('groupes.recherche')}
          style={[styles.rechercheSaisie, { color: c.texte }]}
        />
        {filtre ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t('groupes.effacer')} hitSlop={8} onPress={() => setFiltre('')}>
            <Text style={[styles.effacer, { color: c.texteDiscret }]}>×</Text>
          </Pressable>
        ) : null}
      </View>

      {erreur ? <Text style={[styles.vide, { color: c.danger }]}>{erreur}</Text> : null}
      {!salons && !erreur ? <ActivityIndicator color={c.accentTexte} /> : null}
    </View>
  );

  return (
    <View style={[styles.racine, { backgroundColor: c.fond }]}>
      <FlatList<Salon>
        contentContainerStyle={[styles.contenu, { paddingTop: marges.top + 12 }]}
        data={visibles}
        keyExtractor={(s) => s.room_id}
        ListHeaderComponent={entete}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={false} onRefresh={() => void charger()} tintColor={c.accentTexte} />}
        ListEmptyComponent={
          salons ? (
            <Text style={[styles.vide, { color: c.texteDiscret }]}>
              {filtre && salons.length > 0 ? t('groupes.aucunCorrespond') : vueArchives ? t('groupes.aucunArchive') : t('groupes.aucun')}
            </Text>
          ) : undefined
        }
        ListFooterComponent={
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setVueArchives((v) => !v);
              setSalons(null);
            }}
            style={styles.basculer}
          >
            <Text style={[styles.lien, { color: c.texteDiscret }]}>{vueArchives ? `← ${t('groupes.retourGroupes')}` : t('groupes.voirArchives')}</Text>
          </Pressable>
        }
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityHint={t('groupes.aide')}
            onPress={() => router.push(routes.groupe(item.room_id, vueArchives))}
            onLongPress={() => setCible(item)}
            style={({ pressed }) => [styles.ligne, { backgroundColor: c.surface, borderColor: c.bordure, opacity: pressed ? 0.85 : 1 }]}
          >
            <View style={styles.ligneTextes}>
              <Text numberOfLines={1} style={[styles.ligneTitre, { color: c.texte }]}>
                {item.name}
              </Text>
              <Text numberOfLines={1} style={[styles.ligneApercu, { color: c.texteDiscret }]}>
                {`${t('groupes.nbAgents').replace('{n}', String(item.members.length))} · ${ilYa(item.updated_at)}`}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('groupes.actions').replace('{nom}', item.name)}
              hitSlop={8}
              onPress={() => setCible(item)}
              style={styles.icone}
            >
              <Svg width={18} height={18} viewBox="0 0 24 24" fill={c.texteDiscret}>
                <Circle cx={5} cy={12} r={1.7} />
                <Circle cx={12} cy={12} r={1.7} />
                <Circle cx={19} cy={12} r={1.7} />
              </Svg>
            </Pressable>
          </Pressable>
        )}
      />
      <MenuGroupe salon={cible} archive={vueArchives} actions={cible ? actions(cible) : null} onFermer={() => setCible(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  racine: { flex: 1 },
  contenu: { paddingHorizontal: 18, paddingBottom: 40, gap: 10 },
  entete: { gap: 14, marginBottom: 4 },
  barre: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  icone: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  titre: { flex: 1, fontFamily: famille.titre, fontSize: 26, letterSpacing: -0.5 },
  plus: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  accroche: { borderWidth: 1, borderRadius: 18, padding: 18, alignItems: 'center', gap: 8 },
  accrocheIcone: { width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  accrocheTitre: { fontFamily: famille.titre, fontSize: 17, textAlign: 'center' },
  accrocheTexte: { fontFamily: famille.texte, fontSize: 14, lineHeight: 20, textAlign: 'center' },
  recherche: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, height: 46 },
  rechercheSaisie: { flex: 1, fontFamily: famille.texte, fontSize: 15 },
  effacer: { fontFamily: famille.texteFort, fontSize: 20 },
  vide: { fontFamily: famille.texte, fontSize: 14 },
  ligne: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 16, paddingVertical: 12, paddingLeft: 14, paddingRight: 4 },
  ligneTextes: { flex: 1, gap: 2 },
  ligneTitre: { fontFamily: famille.texteFort, fontSize: 15 },
  ligneApercu: { fontFamily: famille.texte, fontSize: 12.5 },
  basculer: { paddingVertical: 14, alignItems: 'center' },
  lien: { fontFamily: famille.texteFort, fontSize: 13.5 },
});
