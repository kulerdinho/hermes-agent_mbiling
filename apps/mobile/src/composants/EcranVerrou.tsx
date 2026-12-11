import { useEffect } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import { BoutonPrincipal } from '@/composants/BoutonPrincipal';
import { t } from '@/i18n';
import { useVerrou } from '@/securite/VerrouContexte';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

/** Recouvre toute l'application tant que l'empreinte (ou Face ID) n'a pas été donnée. */
export function EcranVerrou() {
  const c = usePalette();
  const verrou = useVerrou();

  useEffect(() => {
    verrou.deverrouiller();
    // Une seule demande automatique à l'apparition ; ensuite, le bouton.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <View style={[StyleSheet.absoluteFill, styles.racine, { backgroundColor: c.fond }]} accessibilityViewIsModal>
      <Image source={require('../../assets/demarrage.png')} style={styles.logo} resizeMode="contain" accessible={false} />
      <Text accessibilityRole="header" style={[styles.titre, { color: c.texte }]}>
        {t('verrou.titre')}
      </Text>
      <View style={styles.bouton}>
        <BoutonPrincipal libelle={t('verrou.bouton')} onPress={() => verrou.deverrouiller()} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  racine: { alignItems: 'center', justifyContent: 'center', gap: 16, paddingHorizontal: 24 },
  logo: { width: 140, height: 140 },
  titre: { fontFamily: famille.titre, fontSize: 22 },
  bouton: { alignSelf: 'stretch', marginTop: 24 },
});
