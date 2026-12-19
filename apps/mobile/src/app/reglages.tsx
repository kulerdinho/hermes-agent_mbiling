import Constants from 'expo-constants';
import { router } from 'expo-router';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useGestionSession, useSession } from '@/auth/SessionContexte';
import { useCanal, useEtatCanal } from '@/cloud/CanalContexte';
import { BoutonPrincipal } from '@/composants/BoutonPrincipal';
import { SectionConfiguration } from '@/composants/configuration/SectionConfiguration';
import { SectionNotifications } from '@/composants/SectionNotifications';
import { t } from '@/i18n';
import { desinscrireTelephone } from '@/notifications/inscription';
import { useVerrou } from '@/securite/VerrouContexte';
import { useModeAffichage } from '@/theme/ModeContexte';
import { usePalette, type ModeAffichage } from '@/theme/theme';
import { LANGUES, type CleTexte } from '@/i18n';
import { useLangue } from '@/i18n/LangueContexte';
import { famille } from '@/theme/typographie';

/** Réglages : le compte connecté, le verrou par empreinte, la déconnexion. */
const MODES: [ModeAffichage, CleTexte][] = [
  ['sombre', 'reglages.modeSombre'],
  ['clair', 'reglages.modeClair'],
  ['systeme', 'reglages.modeSysteme'],
];

export default function EcranReglages() {
  const c = usePalette();
  const affichage = useModeAffichage();
  const langue = useLangue();
  const marges = useSafeAreaInsets();
  const gestion = useGestionSession();
  const session = useSession();
  const verrou = useVerrou();
  const profil = session.statut === 'connecte' ? session.profil : null;
  const canal = useCanal();
  const etatCanal = useEtatCanal();
  const pret = etatCanal === 'ouvert' ? canal.lirePret() : null;
  const cellule = !pret
    ? t('reglages.celluleHorsLigne')
    : pret.canonique
      ? t('reglages.dialecteCanonique')
      : t('reglages.dialecteAncien');

  const confirmerDeconnexion = () =>
    Alert.alert(t('reglages.deconnexionTitre'), t('reglages.deconnexionTexte'), [
      { text: t('commun.annuler'), style: 'cancel' },
      {
        text: t('reglages.deconnexion'),
        style: 'destructive',
        // D'abord retirer ce téléphone des notifications, tant que la session est valide.
        onPress: () => {
          void desinscrireTelephone((chemin, init) => gestion.appel(chemin, init))
            .catch(() => undefined)
            .finally(() => gestion.seDeconnecter());
        },
      },
    ]);

  return (
    <ScrollView
      style={{ backgroundColor: c.fond }}
      contentContainerStyle={[styles.contenu, { paddingTop: marges.top + 16, paddingBottom: marges.bottom + 32 }]}
    >
      <View style={styles.entete}>
        <Text accessibilityRole="header" style={[styles.titre, { color: c.texte }]}>
          {t('reglages.titre')}
        </Text>
        <Pressable accessibilityRole="button" onPress={() => router.back()} hitSlop={10} style={styles.fermer}>
          <Text style={[styles.fermerTexte, { color: c.accentTexte }]}>{t('reglages.fermer')}</Text>
        </Pressable>
      </View>

      <Text style={[styles.section, { color: c.texteDiscret }]}>{t('reglages.compte')}</Text>
      <View style={[styles.carte, { backgroundColor: c.surface, borderColor: c.bordure }]}>
        {profil?.nom ? <Text style={[styles.nom, { color: c.texte }]}>{profil.nom}</Text> : null}
        <Text style={[styles.email, { color: c.texteDiscret }]}>{profil?.email || '…'}</Text>
      </View>

      <Text style={[styles.section, { color: c.texteDiscret }]}>{t('configuration.groupe')}</Text>
      <SectionConfiguration />

      <Text style={[styles.section, { color: c.texteDiscret }]}>{t('reglages.securite')}</Text>
      <View style={[styles.carte, styles.ligne, { backgroundColor: c.surface, borderColor: c.bordure }]}>
        <View style={styles.ligneTexte}>
          <Text style={[styles.libelle, { color: c.texte }]}>{t('reglages.verrou')}</Text>
          <Text style={[styles.aide, { color: c.texteDiscret }]}>
            {verrou.disponible ? t('reglages.verrouAide') : t('reglages.verrouIndisponible')}
          </Text>
        </View>
        <Switch
          {...({ activeThumbColor: '#FFFFFF' } as object)}
          accessibilityLabel={t('reglages.verrou')}
          value={!!verrou.actif}
          disabled={!verrou.disponible}
          onValueChange={(v) => {
            verrou.activer(v);
          }}
          trackColor={{ true: c.accent, false: c.bordure }}
        />
      </View>

      <Text style={[styles.section, { color: c.texteDiscret }]}>{t('reglages.affichage')}</Text>
      <View style={[styles.carte, { backgroundColor: c.surface, borderColor: c.bordure }]}>
        <View style={styles.modes}>
          {MODES.map(([valeur, cle]) => {
            const choisi = affichage.mode === valeur;
            return (
              <Pressable
                key={valeur}
                accessibilityRole="radio"
                accessibilityState={{ selected: choisi }}
                onPress={() => affichage.changer(valeur)}
                style={[styles.mode, { borderColor: choisi ? c.accent : c.bordure }]}>
                <Text style={[styles.libelle, { color: choisi ? c.accentTexte : c.texte }]}>{t(cle)}</Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={[styles.aide, { color: c.texteDiscret }]}>{t('reglages.affichageAide')}</Text>
      </View>

      <Text style={[styles.section, { color: c.texteDiscret }]}>{t('reglages.langue')}</Text>
      <View style={[styles.carte, { backgroundColor: c.surface, borderColor: c.bordure }]}>
        <View style={styles.langues}>
          {LANGUES.map(([code, nom]) => {
            const choisie = langue.langue === code;
            return (
              <Pressable
                key={code}
                accessibilityRole="radio"
                accessibilityState={{ selected: choisie }}
                onPress={() => langue.changer(code)}
                style={[styles.mode, styles.langue, { borderColor: choisie ? c.accent : c.bordure }]}>
                <Text style={[styles.libelle, { color: choisie ? c.accentTexte : c.texte }]}>{nom}</Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={[styles.aide, { color: c.texteDiscret }]}>{t('reglages.langueAide')}</Text>
      </View>

      <Text style={[styles.section, { color: c.texteDiscret }]}>{t('reglages.notifications')}</Text>
      <SectionNotifications />

      <Text style={[styles.section, { color: c.texteDiscret }]}>{t('reglages.aPropos')}</Text>
      <View style={[styles.carte, { backgroundColor: c.surface, borderColor: c.bordure }]}>
        <Text style={[styles.aide, { color: c.texteDiscret }]}>
          {t('reglages.version')} {Constants.expoConfig?.version ?? '?'}
        </Text>
        <Text style={[styles.aide, { color: c.texteDiscret }]}>
          {t('reglages.cellule')} : {cellule}
        </Text>
      </View>

      <View style={styles.deconnexion}>
        <BoutonPrincipal libelle={t('reglages.deconnexion')} variante="contour" onPress={confirmerDeconnexion} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  modes: { flexDirection: 'row', gap: 8, marginBottom: 8 },
  langues: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
  langue: { flex: 0, minWidth: '30%', paddingHorizontal: 12 },
  mode: { flex: 1, alignItems: 'center', paddingVertical: 10, borderWidth: 1, borderRadius: 10 },
  contenu: { paddingHorizontal: 20, gap: 10 },
  entete: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  titre: { fontFamily: famille.titre, fontSize: 28, letterSpacing: -0.5 },
  fermer: { minHeight: 44, justifyContent: 'center' },
  fermerTexte: { fontFamily: famille.texteFort, fontSize: 15 },
  section: { fontFamily: famille.texteFort, fontSize: 13, marginTop: 14, textTransform: 'uppercase', letterSpacing: 0.6 },
  carte: { borderWidth: 1, borderRadius: 18, padding: 16, gap: 4 },
  nom: { fontFamily: famille.texteFort, fontSize: 16 },
  email: { fontFamily: famille.texte, fontSize: 14 },
  ligne: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  ligneTexte: { flex: 1, gap: 4 },
  libelle: { fontFamily: famille.texteFort, fontSize: 15 },
  aide: { fontFamily: famille.texte, fontSize: 13, lineHeight: 18 },
  deconnexion: { marginTop: 28 },
});
