import { useAudioRecorder } from 'expo-audio';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useGestionSession } from '@/auth/SessionContexte';
import { t } from '@/i18n';

import { autoriserMicro, demarrerEnregistrement, MIME_ENREGISTREMENT, OPTIONS_ENREGISTREMENT, terminerEnregistrement } from './audio';
import { ErreurVoix, transcrire } from './voix';

export type EtatDictee = 'repos' | 'ecoute' | 'transcription';

/** Message lisible pour une erreur de voix. */
export function messageErreurVoix(e: unknown): string {
  if (e instanceof ErreurVoix) {
    if (e.raison === 'reglage') return t('voix.nonConfiguree');
    if (e.raison === 'reseau') return t('voix.reseau');
  }
  return t('voix.echec');
}

/**
 * Dictée : un appui lance l'écoute, un second appui l'arrête ; le texte reconnu par la cellule
 * est remis à `surTexte` (il s'ajoute au brouillon, rien n'est envoyé d'office).
 */
export function useDictee(profil: string, surTexte: (texte: string) => void) {
  const gestion = useGestionSession();
  const recorder = useAudioRecorder(OPTIONS_ENREGISTREMENT);
  const [etat, setEtat] = useState<EtatDictee>('repos');
  const [erreur, setErreur] = useState('');
  const etatRef = useRef<EtatDictee>('repos');
  const changer = (e: EtatDictee) => {
    etatRef.current = e;
    setEtat(e);
  };

  useEffect(
    () => () => {
      if (etatRef.current === 'ecoute') void terminerEnregistrement(recorder);
    },
    [recorder],
  );

  const commencer = useCallback(async () => {
    if (etatRef.current !== 'repos') return;
    setErreur('');
    if (!(await autoriserMicro())) {
      setErreur(t('voix.microRefuse'));
      return;
    }
    try {
      await demarrerEnregistrement(recorder);
      changer('ecoute');
    } catch {
      setErreur(t('voix.microIndisponible'));
    }
  }, [recorder]);

  const terminer = useCallback(async () => {
    if (etatRef.current !== 'ecoute') return;
    changer('transcription');
    try {
      const son = await terminerEnregistrement(recorder);
      if (!son) return;
      const texte = await transcrire((c, i) => gestion.appel(c, i), profil, son, MIME_ENREGISTREMENT);
      if (texte) surTexte(texte);
      else setErreur(t('voix.rienEntendu'));
    } catch (e) {
      setErreur(messageErreurVoix(e));
    } finally {
      changer('repos');
    }
  }, [gestion, profil, recorder, surTexte]);

  const basculer = useCallback(() => (etatRef.current === 'ecoute' ? terminer() : commencer()), [commencer, terminer]);

  return { etat, erreur, basculer, effacerErreur: () => setErreur('') };
}
