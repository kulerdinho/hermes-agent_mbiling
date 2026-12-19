import * as WebBrowser from 'expo-web-browser';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { useGestionSession } from '@/auth/SessionContexte';
import { texteErreur } from '@/configuration/api';
import {
  annulerOAuth,
  demarrerOAuth,
  envoyerCodeOAuth,
  minuterie,
  sonderOAuth,
  type DebutOAuth,
  type FournisseurOAuth,
} from '@/configuration/oauth';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

import { IconeFermer, IconeLien } from './Icones';
import { Bouton, Champ, TexteDiscret, stylesConfig } from './ui';

type Phase = 'starting' | 'awaiting_user' | 'submitting' | 'polling' | 'approved' | 'error';

/**
 * Connexion à un fournisseur (OAuthLoginModal du site) : la page du fournisseur s'ouvre dans le
 * navigateur ; en PKCE on colle le code obtenu, avec un code d'appareil on le saisit là-bas et
 * l'application attend l'accord.
 */
export function ConnexionOAuth({
  fournisseur,
  onFermer,
  onSucces,
}: {
  fournisseur: FournisseurOAuth;
  onFermer: () => void;
  onSucces: (message: string) => void;
}) {
  const c = usePalette();
  const gestion = useGestionSession();
  const appel = (ch: string, init?: RequestInit) => gestion.appel(ch, init);
  const [phase, setPhase] = useState<Phase>('starting');
  const [debut, setDebut] = useState<DebutOAuth | null>(null);
  const [code, setCode] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [restant, setRestant] = useState<number | null>(null);
  const monte = useRef(true);

  const ouvrir = (url: string) => {
    if (url) void WebBrowser.openBrowserAsync(url).catch(() => undefined);
  };

  const lancer = () => {
    demarrerOAuth(appel, fournisseur.id)
      .then((r) => {
        if (!monte.current) return;
        setDebut(r);
        setRestant(r.expireDans);
        setPhase(r.methode === 'device_code' ? 'polling' : 'awaiting_user');
        ouvrir(r.url);
      })
      .catch((e) => {
        if (!monte.current) return;
        setPhase('error');
        setErreur(t('configuration.oauth.echecDemarrage').replace('{erreur}', texteErreur(e)));
      });
  };

  const demarrer = () => {
    setErreur(null);
    setDebut(null);
    setCode('');
    setRestant(null);
    setPhase('starting');
    lancer();
  };

  useEffect(() => {
    monte.current = true;
    lancer();
    return () => {
      monte.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Compte à rebours jusqu'à zéro.
  useEffect(() => {
    if (restant === null || restant <= 0 || phase === 'approved' || phase === 'error') return;
    const minuteur = setInterval(() => setRestant((s) => (s !== null && s > 0 ? s - 1 : 0)), 1000);
    return () => clearInterval(minuteur);
  }, [restant, phase]);

  // À zéro : demander une fois au serveur, qui a souvent la vraie raison.
  useEffect(() => {
    if (restant !== 0 || phase === 'approved' || phase === 'error') return;
    void (async () => {
      let message: string | null = null;
      if (debut?.methode === 'device_code') {
        try {
          const r = await sonderOAuth(appel, fournisseur.id, debut.session);
          if (r.erreur) message = r.erreur;
          else if (r.statut === 'pending') {
            if (monte.current) setPhase('polling');
            return;
          }
        } catch {
          /* message générique */
        }
      }
      if (!monte.current) return;
      setPhase('error');
      setErreur(message || t('configuration.oauth.expireSansErreur'));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restant, phase]);

  // Code d'appareil : on interroge la cellule toutes les 2 s.
  useEffect(() => {
    if (!debut || debut.methode !== 'device_code' || phase !== 'polling') return;
    const minuteur = setInterval(async () => {
      try {
        const r = await sonderOAuth(appel, fournisseur.id, debut.session);
        if (!monte.current) return;
        if (r.statut === 'approved') {
          clearInterval(minuteur);
          setPhase('approved');
          onSucces(t('configuration.oauth.connecteMessage').replace('{nom}', fournisseur.nom));
          setTimeout(() => monte.current && onFermer(), 1500);
        } else if (r.statut !== 'pending') {
          clearInterval(minuteur);
          setPhase('error');
          setErreur(r.erreur || t('configuration.oauth.interrompue').replace('{statut}', r.statut));
        }
      } catch (e) {
        clearInterval(minuteur);
        if (!monte.current) return;
        setPhase('error');
        setErreur(t('configuration.oauth.echecVerification').replace('{erreur}', texteErreur(e)));
      }
    }, 2000);
    return () => clearInterval(minuteur);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debut, phase]);

  const envoyerCode = async () => {
    if (!debut || debut.methode !== 'pkce' || !code.trim()) return;
    setPhase('submitting');
    setErreur(null);
    try {
      const r = await envoyerCodeOAuth(appel, fournisseur.id, debut.session, code);
      if (!monte.current) return;
      if (r.approuve) {
        setPhase('approved');
        onSucces(t('configuration.oauth.connecteMessage').replace('{nom}', fournisseur.nom));
        setTimeout(() => monte.current && onFermer(), 1500);
      } else {
        setPhase('error');
        setErreur(r.message || t('configuration.oauth.echecEchange'));
      }
    } catch (e) {
      if (!monte.current) return;
      setPhase('error');
      setErreur(t('configuration.oauth.echecEnvoi').replace('{erreur}', texteErreur(e)));
    }
  };

  const fermer = async () => {
    if (debut && phase !== 'approved' && phase !== 'error') {
      await annulerOAuth(appel, debut.session).catch(() => undefined);
    }
    onFermer();
  };

  const reessayer = () => {
    if (debut?.session) void annulerOAuth(appel, debut.session).catch(() => undefined);
    demarrer();
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => void fermer()}>
      <View style={styles.voile}>
        <View style={[styles.boite, { backgroundColor: c.surface, borderColor: c.bordure }]}>
          <View style={stylesConfig.ligne}>
            <Text accessibilityRole="header" style={[styles.titre, { color: c.texte }]}>
              {t('configuration.oauth.connecter')} {fournisseur.nom}
            </Text>
            <Pressable accessibilityRole="button" accessibilityLabel={t('reglages.fermer')} hitSlop={10} onPress={() => void fermer()}>
              <IconeFermer couleur={c.texteDiscret} />
            </Pressable>
          </View>
          {restant !== null && phase !== 'approved' && phase !== 'error' ? (
            <TexteDiscret>{t('configuration.oauth.sessionExpire').replace('{temps}', minuterie(restant))}</TexteDiscret>
          ) : null}

          {phase === 'starting' || phase === 'submitting' ? (
            <View style={stylesConfig.ligne}>
              <ActivityIndicator color={c.accentTexte} />
              <TexteDiscret>{t(phase === 'starting' ? 'configuration.oauth.lancement' : 'configuration.oauth.echange')}</TexteDiscret>
            </View>
          ) : null}

          {debut?.methode === 'pkce' && phase === 'awaiting_user' ? (
            <View style={styles.bloc}>
              <TexteDiscret>1. {t('configuration.oauth.pkce1')}</TexteDiscret>
              <TexteDiscret>2. {t('configuration.oauth.pkce2')}</TexteDiscret>
              <TexteDiscret>3. {t('configuration.oauth.pkce3')}</TexteDiscret>
              <Champ value={code} onChangeText={setCode} placeholder={t('configuration.oauth.collerCode')} onSubmitEditing={() => void envoyerCode()} />
              <View style={styles.actions}>
                <Bouton petit variante="texte" icone={<IconeLien couleur={c.accentTexte} taille={14} />} libelle={t('configuration.oauth.rouvrir')} onPress={() => ouvrir(debut.url)} />
                <Bouton petit variante="or" libelle={t('configuration.oauth.envoyerCode')} desactive={!code.trim()} onPress={() => void envoyerCode()} />
              </View>
            </View>
          ) : null}

          {debut?.methode === 'device_code' && phase === 'polling' ? (
            <View style={styles.bloc}>
              <TexteDiscret>{t('configuration.oauth.saisirCode')}</TexteDiscret>
              <View style={[styles.code, { borderColor: c.bordure, backgroundColor: c.barre }]}>
                <Text selectable style={[styles.codeTexte, { color: c.texte }]}>
                  {debut.code}
                </Text>
              </View>
              <Bouton petit variante="texte" icone={<IconeLien couleur={c.accentTexte} taille={14} />} libelle={t('configuration.oauth.rouvrirVerification')} onPress={() => ouvrir(debut.url)} />
              <View style={stylesConfig.ligne}>
                <ActivityIndicator size="small" color={c.texteDiscret} />
                <TexteDiscret>{t('configuration.oauth.attente')}</TexteDiscret>
              </View>
            </View>
          ) : null}

          {phase === 'approved' ? <Text style={[stylesConfig.texte, { color: c.succes }]}>{t('configuration.oauth.connecteFermeture')}</Text> : null}

          {phase === 'error' ? (
            <View style={styles.bloc}>
              <Text style={[stylesConfig.texte, { color: c.danger }]}>{erreur || t('configuration.oauth.echec')}</Text>
              <View style={styles.actions}>
                <Bouton petit libelle={t('reglages.fermer')} onPress={() => void fermer()} />
                <Bouton petit variante="or" libelle={t('commun.reessayer')} onPress={reessayer} />
              </View>
            </View>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  voile: { flex: 1, backgroundColor: 'rgba(0,0,0,.55)', justifyContent: 'center', padding: 18 },
  boite: { borderWidth: 1, borderRadius: 20, padding: 18, gap: 12 },
  titre: { flex: 1, fontFamily: famille.titre, fontSize: 17 },
  bloc: { gap: 10 },
  actions: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  code: { borderWidth: 1, borderRadius: 14, padding: 16, alignItems: 'center' },
  codeTexte: { fontFamily: 'monospace', fontSize: 26, letterSpacing: 4 },
});
