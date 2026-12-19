/**
 * « Nouvel agent dans l'équipe de … » (comme le web) : un nom et un rôle. Il pense avec le même
 * cerveau que l'agent principal et reçoit ses fichiers pré-remplis (modèles « membre » de
 * Management) ; sa page s'ouvre ensuite sur « Qui il est » pour compléter sa personnalité.
 */
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { adresseAgent, chargerEquipe, creerAgent, LIMITE_NOM, LIMITE_ROLE, nouvelAgentValide } from '@/agents/equipe';
import { useGestionSession } from '@/auth/SessionContexte';
import { BoutonLigne, BoutonOr, Carte, Champ, MessageErreur } from '@/composants/agents/Elements';
import { PhotoAgent } from '@/composants/agents/PhotoAgent';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

export default function EcranNouvelAgent() {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const gestion = useGestionSession();
  const appel = useCallback((chemin: string, init?: RequestInit) => gestion.appel(chemin, init), [gestion]);
  const params = useLocalSearchParams<{ responsable?: string; nom?: string; role?: string }>();
  const responsable = params.responsable ? String(params.responsable) : 'default';

  const [nom, setNom] = useState(params.nom ? String(params.nom) : '');
  const [role, setRole] = useState(params.role ? String(params.role) : '');
  const [nomResponsable, setNomResponsable] = useState(responsable);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState('');

  useEffect(() => {
    chargerEquipe(appel).then(
      (e) => setNomResponsable(e.agents.find((a) => a.agent === responsable)?.nom ?? responsable),
      () => undefined,
    );
  }, [appel, responsable]);

  const fermer = () => (router.canGoBack() ? router.back() : router.replace('/equipe'));

  const creer = async () => {
    setEnvoi(true);
    setErreur('');
    try {
      const agent = await creerAgent(appel, nom, role, responsable);
      router.replace(adresseAgent(agent, 'qui') as Href);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
      setEnvoi(false);
    }
  };

  return (
    <KeyboardAvoidingView style={[styles.ecran, { backgroundColor: c.fond }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[styles.entete, { paddingTop: marges.top + 8 }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('agents.retour')} onPress={fermer} hitSlop={10} style={styles.retour}>
          <Text style={[styles.fleche, { color: c.texte }]}>‹</Text>
        </Pressable>
        <View style={styles.titres}>
          <Text accessibilityRole="header" style={[styles.titre, { color: c.texte }]}>
            {t('agents.nouvelAgent')}
          </Text>
          <Text style={[styles.sousTitre, { color: c.texteDiscret }]}>{t('agents.dansEquipeDe').replace('{nom}', nomResponsable)}</Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.contenu} keyboardShouldPersistTaps="handled">
        <Carte style={styles.apercu}>
          <PhotoAgent agent="" nom={nom || '?'} photo={false} taille={62} />
          <View style={styles.apercuTextes}>
            <Text numberOfLines={1} style={[styles.apercuNom, { color: c.texte }]}>
              {nom.trim() || t('agents.nom')}
            </Text>
            <Text numberOfLines={2} style={[styles.apercuRole, { color: c.accentTexte }]}>
              {role.trim() || t('agents.role')}
            </Text>
          </View>
        </Carte>
        <Text style={[styles.aide, { color: c.texteDiscret }]}>{t('agents.nouvelAgentAide')}</Text>

        <Champ
          libelle={t('agents.nom')}
          obligatoire
          autoFocus={!params.nom}
          maxLength={LIMITE_NOM}
          placeholder={t('agents.nomExemple')}
          value={nom}
          onChangeText={setNom}
          returnKeyType="next"
        />
        <Champ
          libelle={t('agents.role')}
          obligatoire
          maxLength={LIMITE_ROLE}
          placeholder={t('agents.roleExemple')}
          value={role}
          onChangeText={setRole}
          returnKeyType="done"
          onSubmitEditing={() => nouvelAgentValide(nom, role) && !envoi && void creer()}
        />
        <MessageErreur texte={erreur} />
      </ScrollView>

      <View style={[styles.pied, { paddingBottom: marges.bottom + 14, borderTopColor: c.bordure, backgroundColor: c.barre }]}>
        <BoutonLigne libelle={t('commun.annuler')} onPress={fermer} />
        <View style={styles.espace}>
          <BoutonOr
            large
            libelle={envoi ? t('agents.creation') : t('agents.creerAgent')}
            actif={nouvelAgentValide(nom, role)}
            enCours={envoi}
            onPress={() => void creer()}
          />
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  ecran: { flex: 1 },
  entete: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingBottom: 8 },
  retour: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  fleche: { fontSize: 32, lineHeight: 34 },
  titres: { flex: 1 },
  titre: { fontFamily: famille.titre, fontSize: 19, letterSpacing: -0.3 },
  sousTitre: { fontFamily: famille.texte, fontSize: 12.5 },
  contenu: { padding: 18, gap: 16 },
  apercu: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  apercuTextes: { flex: 1, minWidth: 0 },
  apercuNom: { fontFamily: famille.titre, fontSize: 18 },
  apercuRole: { fontFamily: famille.texteGras, fontSize: 13 },
  aide: { fontFamily: famille.texte, fontSize: 13, lineHeight: 19 },
  pied: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 18, paddingTop: 12, borderTopWidth: 1 },
  espace: { flex: 1 },
});
