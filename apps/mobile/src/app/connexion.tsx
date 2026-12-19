import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path, Rect } from 'react-native-svg';

import type { RaisonDeconnexion } from '@/auth/gestionSession';
import { useGestionSession, useSession } from '@/auth/SessionContexte';
import { adresseServeur } from '@/config/serveur';
import { t, type CleTexte } from '@/i18n';
import { BoutonOr, Logo, Lueur, TexteOr } from '@/inscription/Decor';
import { chargerConfiguration } from '@/inscription/inscription';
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
 * Écran « Se connecter » : un seul bouton. La page de connexion Mbiling (celle que le site affiche)
 * s'ouvre dans le navigateur du téléphone ; aucune adresse ni aucun jeton n'est demandé.
 * « Créer un compte » n'apparaît que si les inscriptions sont ouvertes (Management → Inscription).
 */
export default function EcranConnexion() {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const routeur = useRouter();
  const gestion = useGestionSession();
  const session = useSession();
  const enCours = session.statut === 'deconnecte' && session.enCours;
  const raison = session.statut === 'deconnecte' ? session.raison : undefined;
  const [inscriptionOuverte, setInscriptionOuverte] = useState(false);

  useEffect(() => {
    let actif = true;
    chargerConfiguration((url, init) => fetch(url, init), adresseServeur()).then((conf) => {
      if (actif) setInscriptionOuverte(!!conf?.ouverte);
    });
    return () => {
      actif = false;
    };
  }, []);

  return (
    <View style={[styles.racine, { backgroundColor: c.fond }]}>
      <Lueur />
      <ScrollView contentContainerStyle={[styles.contenu, { paddingTop: marges.top + 48, paddingBottom: marges.bottom + 24 }]}>
        <View style={styles.marque} accessibilityRole="image" accessibilityLabel="Mbiling">
          <Logo taille={96} />
          <Text style={[styles.nom, { color: c.accentTexte }]}>Mbiling</Text>
        </View>
        <TexteOr texte={t('inscription.connexion.titre')} role="header" style={[styles.titre, { color: c.texte }]} />
        <Text style={[styles.sousTitre, { color: c.texteDiscret }]}>{t('inscription.connexion.sousTitre')}</Text>

        <View style={styles.actions}>
          {raison ? (
            <Text accessibilityRole="alert" style={[styles.erreur, { color: raison === 'annulee' ? c.texteDiscret : c.danger }]}>
              {t(MESSAGES[raison])}
            </Text>
          ) : null}
          <BoutonOr
            libelle={enCours ? t('connexion.enCours') : t('connexion.bouton')}
            enCours={enCours}
            onPress={() => gestion.seConnecter()}
          />
          <Text style={[styles.explication, { color: c.texteDiscret }]}>{t('connexion.explication')}</Text>
        </View>

        <View style={styles.bas}>
          <View style={[styles.carte, { borderColor: c.bordure, backgroundColor: c.barre }]}>
            <Svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke={c.succes} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
              <Rect x={6} y={2} width={12} height={20} rx={3} />
              <Path d="M10 18h4" />
            </Svg>
            <Text style={[styles.carteTexte, { color: c.texteDiscret }]}>{t('inscription.connexion.relie')}</Text>
          </View>
          {inscriptionOuverte ? (
            <Text style={[styles.basculer, { color: c.texteDiscret }]}>
              {t('inscription.connexion.pasDeCompte')}{' '}
              <Text accessibilityRole="link" onPress={() => routeur.push('/inscription')} style={[styles.lien, { color: c.accentTexte }]}>
                {t('inscription.connexion.creer')}
              </Text>
            </Text>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  racine: { flex: 1 },
  contenu: { flexGrow: 1, paddingHorizontal: 24 },
  marque: { alignItems: 'center', gap: 6, marginBottom: 22 },
  nom: { fontFamily: famille.titre, fontSize: 28, letterSpacing: 0.5 },
  titre: { fontFamily: famille.titre, fontSize: 27, lineHeight: 31, letterSpacing: -0.6, textAlign: 'center', marginBottom: 6 },
  sousTitre: { fontFamily: famille.texte, fontSize: 15, lineHeight: 22, textAlign: 'center', marginBottom: 24 },
  actions: { gap: 14 },
  erreur: { fontFamily: famille.texteFort, fontSize: 14, textAlign: 'center' },
  explication: { fontFamily: famille.texte, fontSize: 13, lineHeight: 19, textAlign: 'center' },
  bas: { marginTop: 'auto', paddingTop: 24, gap: 16 },
  carte: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12 },
  carteTexte: { flex: 1, fontFamily: famille.texte, fontSize: 12.5, lineHeight: 18 },
  basculer: { fontFamily: famille.texte, fontSize: 14, textAlign: 'center' },
  lien: { fontFamily: famille.texteGras },
});
