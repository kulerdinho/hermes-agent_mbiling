/**
 * Photo d'un agent : un rond avec sa photo, ou son initiale quand il n'en a pas (comme le web).
 * La photo est servie par la cellule (`GET /api/profiles/<agent>/photo`, appel authentifié) : elle
 * est lue une fois puis gardée le temps de la visite. Avec `modifiable`, « Ajouter / Changer la
 * photo » et « Retirer » (page de l'agent).
 */
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { cheminAgent, initialeAgent, photoAEnvoyer, poserPhoto, retirerPhoto } from '@/agents/equipe';
import { useGestionSession } from '@/auth/SessionContexte';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

/** Photos déjà lues (data URL), par agent et repère de changement. */
const memoire = new Map<string, Promise<string | null>>();

function lireComme(blob: Blob): Promise<string> {
  return new Promise((resoudre, rejeter) => {
    const lecteur = new FileReader();
    lecteur.onload = () => resoudre(String(lecteur.result));
    lecteur.onerror = () => rejeter(new Error('Image illisible.'));
    lecteur.readAsDataURL(blob);
  });
}

/** Oublie la photo gardée d'un agent (après un changement). */
export function oublierPhoto(agent: string): void {
  for (const cle of [...memoire.keys()]) if (cle.startsWith(`${agent}#`)) memoire.delete(cle);
}

type Props = {
  agent: string;
  nom: string;
  photo: boolean;
  taille?: number;
  modifiable?: boolean;
  change?: (photo: boolean) => void;
};

export function PhotoAgent({ agent, nom, photo, taille = 40, modifiable = false, change }: Props) {
  const c = usePalette();
  const gestion = useGestionSession();
  const [repere, setRepere] = useState(0);
  const [source, setSource] = useState<string | null>(null);
  const [erreur, setErreur] = useState('');
  const [enCours, setEnCours] = useState(false);

  useEffect(() => {
    if (!photo) return;
    let vivant = true;
    const cle = `${agent}#${repere}`;
    let promesse = memoire.get(cle);
    if (!promesse) {
      promesse = gestion
        .appel(`${cheminAgent(agent)}/photo`, { headers: { Accept: 'image/*' } })
        .then((r) => (r.ok ? r.blob().then(lireComme) : null))
        .catch(() => null);
      memoire.set(cle, promesse);
    }
    promesse.then((s) => vivant && setSource(s));
    return () => {
      vivant = false;
    };
  }, [agent, photo, repere, gestion]);

  const appel = (chemin: string, init?: RequestInit) => gestion.appel(chemin, init);

  const choisir = async () => {
    setErreur('');
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.7, base64: true });
    if (r.canceled || !r.assets[0]) return;
    const a = r.assets[0];
    const pret = photoAEnvoyer(a.mimeType || 'image/jpeg', a.base64 ?? '');
    if ('erreur' in pret) {
      setErreur(t(pret.erreur));
      return;
    }
    setEnCours(true);
    try {
      await poserPhoto(appel, agent, pret.image);
      oublierPhoto(agent);
      setRepere(Date.now());
      change?.(true);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    } finally {
      setEnCours(false);
    }
  };

  const retirer = async () => {
    setErreur('');
    try {
      await retirerPhoto(appel, agent);
      oublierPhoto(agent);
      change?.(false);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    }
  };

  const rond = (
    <View style={[styles.rond, { width: taille, height: taille, borderRadius: taille / 2, backgroundColor: c.accent }]} accessible={false}>
      {photo && source ? (
        <Image source={{ uri: source }} style={{ width: taille, height: taille }} onError={() => setSource(null)} />
      ) : (
        <Text style={[styles.initiale, { fontSize: Math.round(taille * 0.42), color: c.surAccent }]}>{initialeAgent(nom, agent)}</Text>
      )}
    </View>
  );

  if (!modifiable) return rond;
  return (
    <View style={styles.modifiable}>
      {rond}
      <View style={styles.liens}>
        <Pressable accessibilityRole="button" disabled={enCours} onPress={() => void choisir()} hitSlop={6}>
          {enCours ? (
            <ActivityIndicator color={c.accentTexte} />
          ) : (
            <Text style={[styles.lien, { color: c.texteDoux }]}>{photo ? t('agents.photoChanger') : t('agents.photoAjouter')}</Text>
          )}
        </Pressable>
        {photo ? (
          <Pressable accessibilityRole="button" onPress={() => void retirer()} hitSlop={6}>
            <Text style={[styles.lien, { color: c.texteDiscret }]}>{t('agents.photoRetirer')}</Text>
          </Pressable>
        ) : null}
        {erreur ? <Text style={[styles.erreur, { color: c.danger }]}>{erreur}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  rond: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  initiale: { fontFamily: famille.titre },
  modifiable: { alignItems: 'center', gap: 8 },
  liens: { alignItems: 'center', gap: 4 },
  lien: { fontFamily: famille.texteMoyen, fontSize: 13, textDecorationLine: 'underline' },
  erreur: { fontFamily: famille.texte, fontSize: 12, textAlign: 'center' },
});
