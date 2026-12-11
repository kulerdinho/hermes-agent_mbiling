import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { prenom } from '@/auth/protocole';
import { useSession } from '@/auth/SessionContexte';
import { EcranAVenir } from '@/composants/EcranAVenir';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

export default function EcranAujourdhui() {
  const c = usePalette();
  const session = useSession();
  const nom = prenom(session.statut === 'connecte' ? session.profil : null);

  return (
    <EcranAVenir
      titre="aujourdhui.titre"
      description="aujourdhui.vide"
      titreTexte={nom ? `${t('aujourdhui.bonjour')} ${nom}` : undefined}
      contenu={
        <Pressable
          accessibilityRole="button"
          accessibilityHint={t('navigateur.entreeAide')}
          onPress={() => router.push('/navigateur')}
          style={({ pressed }) => [styles.carte, { backgroundColor: c.surface, borderColor: c.bordure, opacity: pressed ? 0.85 : 1 }]}
        >
          <View style={[styles.point, { backgroundColor: c.succes }]} />
          <View style={styles.carteTextes}>
            <Text style={[styles.carteTitre, { color: c.texte }]}>{t('navigateur.entree')}</Text>
            <Text style={[styles.carteAide, { color: c.texteDoux }]}>{t('navigateur.entreeAide')}</Text>
          </View>
          <Text style={[styles.fleche, { color: c.texteDiscret }]}>›</Text>
        </Pressable>
      }
      action={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('reglages.ouvrir')}
          onPress={() => router.push('/reglages')}
          style={[styles.avatar, { backgroundColor: c.accent }]}
        >
          <Text style={[styles.initiale, { color: c.surAccent }]}>{(nom[0] ?? 'M').toUpperCase()}</Text>
        </Pressable>
      }
    />
  );
}

const styles = StyleSheet.create({
  avatar: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  initiale: { fontFamily: famille.titre, fontSize: 17 },
  carte: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 22, padding: 16 },
  point: { width: 10, height: 10, borderRadius: 5 },
  carteTextes: { flex: 1, gap: 4 },
  carteTitre: { fontFamily: famille.texteFort, fontSize: 16 },
  carteAide: { fontFamily: famille.texte, fontSize: 14, lineHeight: 20 },
  fleche: { fontFamily: famille.titre, fontSize: 26 },
});
