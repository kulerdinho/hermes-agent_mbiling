import { Image, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { RaisonDeconnexion } from '@/auth/gestionSession';
import { useGestionSession, useSession } from '@/auth/SessionContexte';
import { BoutonPrincipal } from '@/composants/BoutonPrincipal';
import { t, type CleTexte } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

const MESSAGES: Record<RaisonDeconnexion, CleTexte> = {
  annulee: 'connexion.erreur.annulee',
  refusee: 'connexion.erreur.refusee',
  reseau: 'connexion.erreur.reseau',
  expiree: 'connexion.erreur.expiree',
  inconnue: 'connexion.erreur.inconnue',
};

/**
 * Écran « Se connecter » : un seul bouton. La page de connexion Mbiling s'ouvre dans le navigateur
 * du téléphone ; aucune adresse ni aucun jeton n'est demandé à l'utilisateur.
 */
export default function EcranConnexion() {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const gestion = useGestionSession();
  const session = useSession();
  const enCours = session.statut === 'deconnecte' && session.enCours;
  const raison = session.statut === 'deconnecte' ? session.raison : undefined;

  return (
    <View style={[styles.racine, { backgroundColor: c.fond, paddingTop: marges.top + 40, paddingBottom: marges.bottom + 24 }]}>
      <View style={styles.haut}>
        <Image
          source={require('../../assets/demarrage.png')}
          style={styles.logo}
          resizeMode="contain"
          accessibilityIgnoresInvertColors
          accessible={false}
        />
        <Text accessibilityRole="header" style={[styles.titre, { color: c.texte }]}>
          {t('connexion.titre')}
        </Text>
        <Text style={[styles.sousTitre, { color: c.texteDiscret }]}>{t('connexion.sousTitre')}</Text>
      </View>

      <View style={styles.bas}>
        {raison ? (
          <Text accessibilityRole="alert" style={[styles.erreur, { color: raison === 'annulee' ? c.texteDiscret : c.danger }]}>
            {t(MESSAGES[raison])}
          </Text>
        ) : null}
        <BoutonPrincipal
          libelle={enCours ? t('connexion.enCours') : t('connexion.bouton')}
          enCours={enCours}
          onPress={() => gestion.seConnecter()}
        />
        <Text style={[styles.explication, { color: c.texteDiscret }]}>{t('connexion.explication')}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  racine: { flex: 1, paddingHorizontal: 24, justifyContent: 'space-between' },
  haut: { alignItems: 'center', gap: 12, marginTop: 24 },
  logo: { width: 180, height: 180, marginBottom: 12 },
  titre: { fontFamily: famille.titre, fontSize: 28, letterSpacing: -0.5, textAlign: 'center' },
  sousTitre: { fontFamily: famille.texte, fontSize: 15, lineHeight: 22, textAlign: 'center', maxWidth: 300 },
  bas: { gap: 14 },
  erreur: { fontFamily: famille.texteFort, fontSize: 14, textAlign: 'center' },
  explication: { fontFamily: famille.texte, fontSize: 13, lineHeight: 19, textAlign: 'center' },
});
