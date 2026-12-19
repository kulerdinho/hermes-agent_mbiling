import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { PastilleMembre } from '@/composants/groupes/PastilleMembre';
import { Marque } from '@/composants/Marque';
import { basculerChoix, COULEURS, creationValide, creerGroupe, messageErreur, nomAgentGroupe } from '@/groupes/groupes';
import { nouvelId, routes, useAgentsGroupes, useRequeteGroupes } from '@/groupes/useGroupes';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

/** Nouveau groupe : son nom, son sujet de discussion, et au moins deux agents (comme Mbiling Web). */
export default function EcranNouveauGroupe() {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const { requete } = useRequeteGroupes();
  const { agents, liste } = useAgentsGroupes();
  const [nom, setNom] = useState('');
  const [sujet, setSujet] = useState('');
  const [choisis, setChoisis] = useState<string[]>([]);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState('');
  const valide = creationValide(nom, choisis);
  const modeles = new Map((liste.donnees ?? []).map((a) => [a.nom, a.modele]));

  const creer = async () => {
    if (!valide || envoi) return;
    setEnvoi(true);
    setErreur('');
    try {
      const roomId = await creerGroupe(requete, nouvelId, nom.trim(), sujet.trim(), choisis);
      // Le groupe créé s'ouvre à la place de cet écran.
      router.replace(routes.groupe(roomId, false));
    } catch (e) {
      setErreur(t('groupes.erreurCreation').replace('{erreur}', messageErreur(e)));
      setEnvoi(false);
    }
  };

  const n = choisis.length;
  return (
    <KeyboardAvoidingView style={[styles.racine, { backgroundColor: c.fond }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[styles.entete, { paddingTop: marges.top + 8 }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('discussion.retour')} onPress={() => router.back()} hitSlop={8} style={styles.icone}>
          <Svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke={c.texte} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <Path d="M15 6l-6 6 6 6" />
          </Svg>
        </Pressable>
        <View style={styles.enteteTextes}>
          <Text accessibilityRole="header" style={[styles.titre, { color: c.texte }]}>
            {t('groupes.nouveau')}
          </Text>
          <Text style={[styles.sousTitre, { color: c.texteDiscret }]}>{t('groupes.accroche')}</Text>
        </View>
        <Marque />
      </View>

      <ScrollView contentContainerStyle={styles.contenu} keyboardShouldPersistTaps="handled">
        <View style={styles.champ}>
          <Text style={[styles.etiquette, { color: c.texte }]}>{t('groupes.nom')}</Text>
          <TextInput
            value={nom}
            onChangeText={setNom}
            placeholder={t('groupes.nomExemple')}
            placeholderTextColor={c.texteDiscret}
            accessibilityLabel={t('groupes.nom')}
            style={[styles.saisie, { color: c.texte, backgroundColor: c.barre, borderColor: c.bordure }]}
          />
        </View>
        <View style={styles.champ}>
          <Text style={[styles.etiquette, { color: c.texte }]}>{t('groupes.sujet')}</Text>
          <TextInput
            value={sujet}
            onChangeText={setSujet}
            placeholder={t('groupes.sujetExemple')}
            placeholderTextColor={c.texteDiscret}
            accessibilityLabel={t('groupes.sujet')}
            multiline
            numberOfLines={3}
            style={[styles.saisie, styles.zone, { color: c.texte, backgroundColor: c.barre, borderColor: c.bordure }]}
          />
        </View>

        <View style={styles.champ}>
          <View style={styles.ligneTitre}>
            <Text style={[styles.etiquette, { color: c.texte, flex: 1 }]}>{t('groupes.participants')}</Text>
            <Text style={[styles.compte, { color: n >= 2 ? c.succes : c.alerte }]}>
              {(n > 1 ? t('groupes.choisisPluriel') : t('groupes.choisi')).replace('{n}', String(n))}
            </Text>
          </View>
          {liste.erreur ? (
            <Pressable accessibilityRole="button" onPress={liste.recharger}>
              <Text style={[styles.aide, { color: c.danger }]}>
                {t('agents.erreur')} · {t('commun.reessayer')}
              </Text>
            </Pressable>
          ) : !liste.donnees ? (
            <ActivityIndicator color={c.accentTexte} accessibilityLabel={t('agents.chargement')} />
          ) : (
            <View style={[styles.carte, { backgroundColor: c.surface, borderColor: c.bordure }]}>
              {agents.map((a, i) => {
                const coche = choisis.includes(a.nom);
                const nomAffiche = nomAgentGroupe(a.nom, agents);
                const modele = modeles.get(a.nom);
                return (
                  <Pressable
                    key={a.nom}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: coche }}
                    onPress={() => setChoisis((l) => basculerChoix(l, a.nom))}
                    style={({ pressed }) => [
                      styles.agent,
                      { borderBottomColor: c.bordure, borderBottomWidth: i < agents.length - 1 ? 1 : 0, backgroundColor: pressed ? c.surfaceHaute : 'transparent' },
                    ]}
                  >
                    <PastilleMembre nom={nomAffiche} couleur={COULEURS[i % COULEURS.length]} taille={38} />
                    <View style={styles.agentTextes}>
                      <Text numberOfLines={1} style={[styles.agentNom, { color: c.texte }]}>
                        {nomAffiche}
                      </Text>
                      {modele ? (
                        <Text numberOfLines={1} style={[styles.agentModele, { color: c.texteDiscret }]}>
                          {modele.split('/').pop()}
                        </Text>
                      ) : null}
                    </View>
                    <View style={[styles.case, coche ? { backgroundColor: c.accent, borderColor: c.accent } : { borderColor: c.bordure }]}>
                      {coche ? (
                        <Svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke={c.surAccent} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
                          <Path d="M5 12l5 5 9-10" />
                        </Svg>
                      ) : null}
                    </View>
                  </Pressable>
                );
              })}
            </View>
          )}
          {liste.donnees && agents.length < 2 ? <Text style={[styles.aide, { color: c.texteDiscret }]}>{t('groupes.deuxAgentsMin')}</Text> : null}
        </View>

        {erreur ? <Text style={[styles.aide, { color: c.danger }]}>{erreur}</Text> : null}
      </ScrollView>

      <View style={[styles.pied, { paddingBottom: marges.bottom + 14, backgroundColor: c.barre, borderTopColor: c.barreBordure }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !valide || envoi, busy: envoi }}
          disabled={!valide || envoi}
          onPress={() => void creer()}
          style={[styles.bouton, { backgroundColor: c.accent, opacity: !valide || envoi ? 0.45 : 1 }]}
        >
          {envoi ? <ActivityIndicator color={c.surAccent} /> : null}
          <Text style={[styles.boutonTexte, { color: c.surAccent }]}>{t('groupes.creer')}</Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  racine: { flex: 1 },
  entete: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingBottom: 8 },
  icone: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  enteteTextes: { flex: 1 },
  titre: { fontFamily: famille.titre, fontSize: 18, letterSpacing: -0.3 },
  sousTitre: { fontFamily: famille.texte, fontSize: 12 },
  contenu: { paddingHorizontal: 18, paddingTop: 6, paddingBottom: 24, gap: 16 },
  champ: { gap: 6 },
  etiquette: { fontFamily: famille.texteFort, fontSize: 13 },
  saisie: { borderWidth: 1, borderRadius: 14, minHeight: 50, paddingHorizontal: 14, fontFamily: famille.texte, fontSize: 15 },
  zone: { minHeight: 92, paddingTop: 12, paddingBottom: 12, textAlignVertical: 'top' },
  ligneTitre: { flexDirection: 'row', alignItems: 'baseline' },
  compte: { fontFamily: famille.texteFort, fontSize: 12 },
  carte: { borderWidth: 1, borderRadius: 16, overflow: 'hidden' },
  agent: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, paddingHorizontal: 12 },
  agentTextes: { flex: 1, minWidth: 0 },
  agentNom: { fontFamily: famille.texteFort, fontSize: 14.5 },
  agentModele: { fontFamily: famille.texte, fontSize: 12 },
  case: { width: 24, height: 24, borderRadius: 8, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  aide: { fontFamily: famille.texte, fontSize: 12.5, lineHeight: 18 },
  pied: { paddingHorizontal: 18, paddingTop: 12, borderTopWidth: 1 },
  bouton: { height: 52, borderRadius: 999, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  boutonTexte: { fontFamily: famille.texteGras, fontSize: 15.5 },
});
