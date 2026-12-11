/**
 * Micro et haut-parleur du téléphone (expo-audio + expo-file-system). Tout ce qui parle à la
 * cellule est dans `voix.ts` ; ici, seulement le son.
 */
import {
  createAudioPlayer,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  RecordingPresets,
  type AudioRecorder,
  type RecordingOptions,
} from 'expo-audio';
import { File, Paths } from 'expo-file-system';

import type { SonVoix } from './voix';

/** Enregistrement de la voix : AAC (.m4a), mono, avec le niveau du micro pour l'appel. */
export const OPTIONS_ENREGISTREMENT: RecordingOptions = {
  ...RecordingPresets.HIGH_QUALITY,
  numberOfChannels: 1,
  bitRate: 64000,
  isMeteringEnabled: true,
};

export const MIME_ENREGISTREMENT = 'audio/mp4';

/** Demande le micro (une fois ; le système retient la réponse). */
export async function autoriserMicro(): Promise<boolean> {
  const r = await requestRecordingPermissionsAsync();
  return r.granted;
}

/** Le téléphone enregistre et joue, même en mode silencieux. */
export async function modeEnregistrement(actif: boolean): Promise<void> {
  await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: actif });
}

export async function demarrerEnregistrement(recorder: AudioRecorder): Promise<void> {
  await modeEnregistrement(true);
  await recorder.prepareToRecordAsync();
  recorder.record();
}

/** Arrête et rend l'enregistrement en base64 (le fichier est effacé). null : rien d'enregistré. */
export async function terminerEnregistrement(recorder: AudioRecorder): Promise<string | null> {
  try {
    await recorder.stop();
  } catch {
    // déjà arrêté
  }
  const uri = recorder.uri;
  if (!uri) return null;
  const fichier = new File(uri);
  try {
    return fichier.exists ? await fichier.base64() : null;
  } finally {
    try {
      if (fichier.exists) fichier.delete();
    } catch {
      // le cache sera vidé par le système
    }
  }
}

/** Une réponse dite à voix haute, qu'on peut couper (raccrocher, ou parler par-dessus). */
export type Lecture = { fin: Promise<void>; couper: () => void };

let numero = 0;

/** Joue la voix de l'agent ; `fin` se résout à la fin de la lecture, d'une erreur ou d'une coupure. */
export async function jouer(son: SonVoix): Promise<Lecture> {
  await modeEnregistrement(false);
  const fichier = new File(Paths.cache, `mbiling-voix-${Date.now()}-${++numero}.${son.extension}`);
  fichier.create({ overwrite: true });
  await fichier.write(son.base64, { encoding: 'base64' });

  const lecteur = createAudioPlayer(fichier.uri);
  let finir: () => void = () => undefined;
  const fin = new Promise<void>((resoudre) => {
    finir = resoudre;
  });
  let termine = false;
  const nettoyer = () => {
    if (termine) return;
    termine = true;
    abonnement.remove();
    try {
      lecteur.pause();
      lecteur.remove();
    } catch {
      // déjà libéré
    }
    try {
      if (fichier.exists) fichier.delete();
    } catch {
      // le cache sera vidé par le système
    }
    finir();
  };
  const abonnement = lecteur.addListener('playbackStatusUpdate', (s) => {
    if (s.didJustFinish) nettoyer();
  });
  lecteur.play();
  return { fin, couper: nettoyer };
}
