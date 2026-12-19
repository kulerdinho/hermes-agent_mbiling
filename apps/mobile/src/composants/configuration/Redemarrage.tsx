import { useState, useSyncExternalStore } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useGestionSession } from '@/auth/SessionContexte';
import { redemarrerPasserelle, texteErreur } from '@/configuration/api';
import { abonnerRedemarrage, redemarrageRequis, signalerRedemarrage } from '@/configuration/resume';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

import { Bouton, Carte } from './ui';

/** « Redémarrez la passerelle » : partagé entre la liste et la fiche d'une messagerie. */
export function useRedemarrageRequis(): boolean {
  return useSyncExternalStore(abonnerRedemarrage, redemarrageRequis, redemarrageRequis);
}

/** Redémarre la passerelle, comme le bouton « Redémarrer la passerelle » du site. */
export function useRedemarrer(montrer: (texte: string, ton?: 'succes' | 'danger') => void, apres?: () => void) {
  const gestion = useGestionSession();
  const [enCours, setEnCours] = useState(false);
  const redemarrer = async () => {
    setEnCours(true);
    try {
      await redemarrerPasserelle((ch, init) => gestion.appel(ch, init));
      montrer(t('configuration.messageries.redemarrageLance'));
      signalerRedemarrage(false);
      // On laisse la passerelle démarrer, puis on relit l'état.
      if (apres) setTimeout(apres, 4000);
    } catch (e) {
      montrer(t('configuration.messageries.echecRedemarrage').replace('{erreur}', texteErreur(e)), 'danger');
    } finally {
      setEnCours(false);
    }
  };
  return { enCours, redemarrer };
}

export function BandeauRedemarrage({ enCours, onRedemarrer }: { enCours: boolean; onRedemarrer: () => void }) {
  const c = usePalette();
  return (
    <Carte style={[styles.bandeau, { borderColor: c.alerte }]}>
      <Text style={[styles.texte, { color: c.texte }]}>⚠ {t('configuration.messageries.changementsEnregistres')}</Text>
      <View>
        <Bouton
          petit
          variante="or"
          libelle={enCours ? t('configuration.messageries.redemarrage') : t('configuration.messageries.redemarrerMaintenant')}
          enCours={enCours}
          onPress={onRedemarrer}
        />
      </View>
    </Carte>
  );
}

const styles = StyleSheet.create({
  bandeau: { padding: 14, gap: 10 },
  texte: { fontFamily: famille.texteMoyen, fontSize: 13.5, lineHeight: 19 },
});
