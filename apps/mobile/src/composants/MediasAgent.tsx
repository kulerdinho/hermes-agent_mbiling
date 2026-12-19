import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import * as Sharing from 'expo-sharing';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { useGestionSession } from '@/auth/SessionContexte';
import { chargerMedia, type MediaLocal } from '@/discussion/chargerMedia';
import type { MediaAgent } from '@/discussion/medias';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

import { IconeDocument } from './Icones';

type Etat = { type: 'attente' } | { type: 'charge'; local: MediaLocal } | { type: 'erreur' };

function useChargeur(media: MediaAgent, profil: string) {
  const gestion = useGestionSession();
  const [etat, setEtat] = useState<Etat | null>(null);
  const charger = async (): Promise<MediaLocal | null> => {
    if (etat?.type === 'charge') return etat.local;
    setEtat({ type: 'attente' });
    try {
      const local = await chargerMedia((c, i) => gestion.appel(c, i), media.chemin, profil, media.nom);
      setEtat({ type: 'charge', local });
      return local;
    } catch {
      setEtat({ type: 'erreur' });
      return null;
    }
  };
  return { etat, charger };
}

async function partager(local: MediaLocal, nom: string): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) return;
  await Sharing.shareAsync(local.uri, { mimeType: local.mime, dialogTitle: nom });
}

function ImageAgent({ media, profil }: { media: MediaAgent; profil: string }) {
  const c = usePalette();
  const gestion = useGestionSession();
  const [etat, setEtat] = useState<Etat>({ type: 'attente' });
  const [ratio, setRatio] = useState(4 / 3);
  useEffect(() => {
    let vivant = true;
    chargerMedia((ch, i) => gestion.appel(ch, i), media.chemin, profil, media.nom).then(
      (local) => vivant && setEtat({ type: 'charge', local }),
      () => vivant && setEtat({ type: 'erreur' }),
    );
    return () => {
      vivant = false;
    };
  }, [gestion, media.chemin, media.nom, profil]);

  if (etat.type === 'attente') {
    return (
      <View style={[styles.cadreImage, { backgroundColor: c.fond }]}>
        <ActivityIndicator color={c.accentTexte} />
      </View>
    );
  }
  if (etat.type === 'erreur') return <Fichier media={media} profil={profil} />;
  return (
    <Pressable accessibilityRole="imagebutton" accessibilityLabel={`${t('medias.partager')} ${media.nom}`} onPress={() => void partager(etat.local, media.nom)}>
      <Image
        source={{ uri: etat.local.uri }}
        onLoad={(e) => {
          const { width, height } = e.nativeEvent.source;
          if (width && height) setRatio(Math.max(0.5, Math.min(2.5, width / height)));
        }}
        style={[styles.image, { aspectRatio: ratio }]}
        resizeMode="cover"
      />
    </Pressable>
  );
}

function SonAgent({ media, profil }: { media: MediaAgent; profil: string }) {
  const c = usePalette();
  const { etat, charger } = useChargeur(media, profil);
  const lecteur = useRef<AudioPlayer | null>(null);
  const [joue, setJoue] = useState(false);

  useEffect(
    () => () => {
      lecteur.current?.remove();
      lecteur.current = null;
    },
    [],
  );

  const basculer = async () => {
    if (joue) {
      lecteur.current?.pause();
      setJoue(false);
      return;
    }
    const local = await charger();
    if (!local) return;
    if (!lecteur.current) {
      const p = createAudioPlayer(local.uri);
      p.addListener('playbackStatusUpdate', (s) => {
        if (s.didJustFinish) {
          setJoue(false);
          void p.seekTo(0);
        }
      });
      lecteur.current = p;
    }
    lecteur.current.play();
    setJoue(true);
  };

  return (
    <View style={[styles.carte, { borderColor: c.bordure, backgroundColor: c.fond }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={joue ? t('medias.pause') : t('medias.ecouter')}
        onPress={() => void basculer()}
        style={[styles.rond, { backgroundColor: c.accent }]}
      >
        {etat?.type === 'attente' ? (
          <ActivityIndicator color={c.surAccent} />
        ) : (
          <Text style={[styles.symbole, { color: c.surAccent }]}>{joue ? '❚❚' : '▶'}</Text>
        )}
      </Pressable>
      <Text numberOfLines={1} style={[styles.nom, { color: c.texte }]}>
        {media.nom}
      </Text>
      {etat?.type === 'erreur' ? <Text style={[styles.erreur, { color: c.danger }]}>{t('medias.indisponible')}</Text> : null}
    </View>
  );
}

function Fichier({ media, profil }: { media: MediaAgent; profil: string }) {
  const c = usePalette();
  const { etat, charger } = useChargeur(media, profil);
  const ouvrir = async () => {
    const local = await charger();
    if (local) await partager(local, media.nom);
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${t('medias.ouvrir')} ${media.nom}`}
      onPress={() => void ouvrir()}
      style={({ pressed }) => [styles.carte, { borderColor: c.bordure, backgroundColor: c.fond, opacity: pressed ? 0.8 : 1 }]}
    >
      <IconeDocument couleur={c.accentTexte} taille={22} />
      <View style={styles.textes}>
        <Text numberOfLines={1} style={[styles.nom, { color: c.texte }]}>
          {media.nom}
        </Text>
        <Text style={[styles.aide, { color: etat?.type === 'erreur' ? c.danger : c.texteDiscret }]}>
          {etat?.type === 'erreur' ? t('medias.indisponible') : t('medias.ouvrir')}
        </Text>
      </View>
      {etat?.type === 'attente' ? <ActivityIndicator color={c.accentTexte} /> : null}
    </Pressable>
  );
}

/** Les fichiers que l'agent a renvoyés, sous sa réponse. */
export function MediasAgent({ medias, profil }: { medias: MediaAgent[]; profil: string }) {
  return (
    <View style={styles.liste}>
      {medias.map((m) =>
        m.genre === 'image' ? (
          <ImageAgent key={m.chemin} media={m} profil={profil} />
        ) : m.genre === 'audio' ? (
          <SonAgent key={m.chemin} media={m} profil={profil} />
        ) : (
          <Fichier key={m.chemin} media={m} profil={profil} />
        ),
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  liste: { gap: 8, marginTop: 8 },
  cadreImage: { height: 160, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  image: { width: '100%', borderRadius: 12 },
  carte: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 12, paddingVertical: 9, paddingHorizontal: 11 },
  rond: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  symbole: { fontFamily: famille.texteFort, fontSize: 13 },
  textes: { flex: 1 },
  nom: { flexShrink: 1, fontFamily: famille.texteFort, fontSize: 13 },
  aide: { fontFamily: famille.texte, fontSize: 11 },
  erreur: { fontFamily: famille.texte, fontSize: 11 },
});
