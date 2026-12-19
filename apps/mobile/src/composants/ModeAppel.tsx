import { useAudioRecorder } from 'expo-audio';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useGestionSession } from '@/auth/SessionContexte';
import type { Discussion } from '@/discussion/discussion';
import type { Transcription } from '@/discussion/transcription';
import { t } from '@/i18n';
import type { CleTexte } from '@/i18n/fr';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';
import {
  autoriserMicro,
  demarrerEnregistrement,
  jouer,
  MIME_ENREGISTREMENT,
  modeEnregistrement,
  OPTIONS_ENREGISTREMENT,
  terminerEnregistrement,
} from '@/voix/audio';
import { AppelVocal, type Phase, type Probleme } from '@/voix/appelVocal';
import { demanderVoix, transcrire } from '@/voix/voix';

import { AvatarAgent } from './AvatarAgent';
import { IconeMicro, IconeTelephone } from './Icones';

type Props = {
  visible: boolean;
  profil: string;
  nom: string;
  discussion: Discussion;
  transcription: Transcription;
  onFermer: () => void;
};

const PROBLEMES: Record<Exclude<Probleme, ''>, CleTexte> = {
  microRefuse: 'voix.microRefuse',
  microIndisponible: 'voix.microIndisponible',
  nonConfiguree: 'voix.nonConfiguree',
  reseau: 'voix.reseau',
  echec: 'voix.echec',
  erreurAgent: 'discussion.erreurAgent',
  arrete: 'discussion.arrete',
};

/**
 * Appel vocal avec un agent, comme un appel téléphonique : le téléphone écoute, la phrase part
 * quand on se tait, la réponse est dite avec la voix de l'agent, puis il écoute de nouveau.
 * Tout passe dans la conversation : on la retrouve écrite en raccrochant.
 */
export function ModeAppel(props: Props) {
  // Un appel neuf à chaque ouverture.
  return props.visible ? <EcranAppel {...props} /> : null;
}

function EcranAppel({ profil, nom, discussion, transcription, onFermer }: Props) {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const gestion = useGestionSession();
  const recorder = useAudioRecorder(OPTIONS_ENREGISTREMENT);
  const [appelVocal] = useState(() => {
    const appel = (chemin: string, init?: RequestInit) => gestion.appel(chemin, init);
    return new AppelVocal({
      autoriserMicro,
      demarrerEnregistrement: () => demarrerEnregistrement(recorder),
      terminerEnregistrement: () => terminerEnregistrement(recorder),
      niveauMicro: () => recorder.getStatus().metering,
      transcrire: (b64) => transcrire(appel, profil, b64, MIME_ENREGISTREMENT),
      demanderVoix: (texte) => demanderVoix(appel, profil, texte),
      jouer,
      liberer: () => modeEnregistrement(false),
      envoyer: (texte) => discussion.envoyer(texte),
      arreterAgent: () => discussion.arreter(),
      nombreBulles: () => discussion.lireEtat().transcription.bulles.length,
      maintenant: () => Date.now(),
      repeter: (f, ms) => {
        const id = setInterval(f, ms);
        return () => clearInterval(id);
      },
    });
  });
  const { phase, entendu, probleme } = useSyncExternalStore(appelVocal.abonner, appelVocal.lireEtat, appelVocal.lireEtat);

  useEffect(() => {
    void appelVocal.decrocher();
    return () => void appelVocal.raccrocher();
  }, [appelVocal]);

  useEffect(() => appelVocal.suivre(transcription), [appelVocal, transcription]);

  const raccrocher = () => {
    void appelVocal.raccrocher();
    onFermer();
  };
  const message = probleme ? t(PROBLEMES[probleme]) : '';
  const actionCentrale = () => appelVocal.action();

  const libelles: Record<Phase, string> = {
    ecoute: t('appel.ecoute'),
    transcription: t('appel.transcription'),
    reflexion: t('appel.reflexion'),
    approbation: t('appel.approbation'),
    parle: t('appel.parle'),
    pause: t('appel.pause'),
  };
  const boutons: Partial<Record<Phase, string>> = {
    ecoute: t('appel.jaiFini'),
    parle: t('appel.couper'),
    reflexion: t('discussion.arreter'),
    pause: t('appel.reprendre'),
  };

  return (
    <Modal visible animationType="slide" onRequestClose={raccrocher} statusBarTranslucent>
      <View style={[styles.racine, { backgroundColor: c.fond, paddingTop: marges.top + 40, paddingBottom: marges.bottom + 30 }]}>
        <View style={styles.haut}>
          <AvatarAgent nom={nom} cle={profil} taille={110} />
          <Text accessibilityRole="header" style={[styles.nom, { color: c.texte }]}>
            {nom}
          </Text>
          <View style={styles.etat}>
            {phase === 'transcription' || phase === 'reflexion' ? <ActivityIndicator color={c.accentTexte} /> : null}
            <Text accessibilityLiveRegion="polite" style={[styles.phase, { color: phase === 'ecoute' ? c.succes : c.texteDiscret }]}>
              {libelles[phase]}
            </Text>
          </View>
          {entendu ? (
            <Text numberOfLines={3} style={[styles.entendu, { color: c.texteDiscret }]}>
              « {entendu} »
            </Text>
          ) : null}
          {message ? <Text style={[styles.message, { color: c.danger }]}>{message}</Text> : null}
        </View>

        <View style={styles.bas}>
          {boutons[phase] ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={boutons[phase]}
              onPress={actionCentrale}
              style={[styles.action, { backgroundColor: c.surface, borderColor: c.bordure }]}
            >
              <IconeMicro couleur={phase === 'ecoute' ? c.succes : c.texte} taille={22} />
              <Text style={[styles.actionTexte, { color: c.texte }]}>{boutons[phase]}</Text>
            </Pressable>
          ) : (
            <View style={styles.actionVide} />
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('appel.raccrocher')}
            onPress={raccrocher}
            style={[styles.raccrocher, { backgroundColor: c.danger }]}
          >
            <View style={styles.combine}>
              <IconeTelephone couleur="#FFFFFF" taille={28} epaisseur={2} />
            </View>
          </Pressable>
          <Text style={[styles.aide, { color: c.texteDiscret }]}>{t('appel.aide')}</Text>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  racine: { flex: 1, justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 24 },
  haut: { alignItems: 'center', gap: 14 },
  nom: { fontFamily: famille.titre, fontSize: 24 },
  etat: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 24 },
  phase: { fontFamily: famille.texteMoyen, fontSize: 16 },
  entendu: { fontFamily: famille.texte, fontSize: 14, textAlign: 'center', marginTop: 10 },
  message: { fontFamily: famille.texte, fontSize: 14, textAlign: 'center' },
  bas: { alignItems: 'center', gap: 22, alignSelf: 'stretch' },
  action: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 22, height: 52, borderRadius: 26, borderWidth: 1 },
  actionTexte: { fontFamily: famille.texteMoyen, fontSize: 15 },
  actionVide: { height: 52 },
  raccrocher: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center' },
  combine: { transform: [{ rotate: '135deg' }] },
  aide: { fontFamily: famille.texte, fontSize: 12, textAlign: 'center' },
});
