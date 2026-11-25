import { router } from 'expo-router';
import { Pressable, StyleSheet, Text } from 'react-native';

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
});
