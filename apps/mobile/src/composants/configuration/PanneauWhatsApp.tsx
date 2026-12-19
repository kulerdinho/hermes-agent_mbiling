import { useEffect, useRef, useState } from 'react';
import { Alert, Linking, StyleSheet, Text, View } from 'react-native';

import { useGestionSession } from '@/auth/SessionContexte';
import { texteErreur } from '@/configuration/api';
import {
  annulerWhatsApp,
  appairageTermine,
  appliquerWhatsApp,
  compteWhatsApp,
  demarrerWhatsApp,
  estExpire,
  etatWhatsApp,
  modeWhatsApp,
  suivreRedemarrage,
  tempsRestant,
  type AppairageWhatsApp,
  type Messagerie,
  type ModeWhatsApp,
} from '@/configuration/messageries';
import { signalerRedemarrage } from '@/configuration/resume';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

import { QrCode } from './QrCode';
import { Bouton, Carte, Champ, Pastille, Segments, TexteDiscret, stylesConfig } from './ui';

type Phase = 'idle' | 'starting' | 'waiting' | 'connected' | 'applying';

/** WhatsApp : appairage par QR code (WhatsAppOnboardingPanel du site). */
export function PanneauWhatsApp({
  messagerie,
  onChange,
  montrer,
}: {
  messagerie: Messagerie;
  onChange: () => void;
  montrer: (texte: string, ton?: 'succes' | 'danger') => void;
}) {
  const c = usePalette();
  const gestion = useGestionSession();
  const appel = (ch: string, init?: RequestInit) => gestion.appel(ch, init);
  const modeConfigure = modeWhatsApp(messagerie.whatsapp?.mode);
  const [appairage, setAppairage] = useState<AppairageWhatsApp | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [mode, setMode] = useState<ModeWhatsApp>(modeConfigure ?? 'bot');
  const [autorises, setAutorises] = useState('');
  const [erreur, setErreur] = useState('');
  const [, setTic] = useState(0);
  const monte = useRef(true);

  useEffect(() => {
    monte.current = true;
    return () => {
      monte.current = false;
    };
  }, []);

  // Au repos, le mode suit celui enregistré sur la cellule (comme l'effet du site).
  const modeAuRepos = !appairage && phase === 'idle' ? modeConfigure : null;
  const [modeAuReposVu, setModeAuReposVu] = useState(modeAuRepos);
  if (modeAuRepos !== modeAuReposVu) {
    setModeAuReposVu(modeAuRepos);
    if (modeAuRepos) setMode(modeAuRepos);
  }

  useEffect(() => {
    if (!appairage || phase !== 'waiting') return;
    let annule = false;
    let minuteur: ReturnType<typeof setTimeout> | null = null;
    const sonder = async () => {
      try {
        const e = await etatWhatsApp(appel, appairage.id);
        if (annule) return;
        // Le QR change régulièrement : on garde le dernier.
        setAppairage(e);
        if (e.statut === 'connected') {
          setPhase('connected');
          setErreur('');
          return;
        }
        if (e.statut === 'error') {
          setErreur(e.erreur || t('configuration.whatsapp.echec'));
          setAppairage(null);
          setPhase('idle');
          return;
        }
        setErreur('');
        minuteur = setTimeout(sonder, 1500);
      } catch (err) {
        if (annule) return;
        if (appairageTermine(err, /\b(expired|gone)\b/i) || estExpire(appairage.expireLe)) {
          setAppairage(null);
          setPhase('idle');
          setErreur(t('configuration.whatsapp.expire'));
          return;
        }
        setErreur(t('configuration.whatsapp.attente').replace('{erreur}', texteErreur(err)));
        minuteur = setTimeout(sonder, 2000);
      }
    };
    minuteur = setTimeout(sonder, 1000);
    return () => {
      annule = true;
      if (minuteur) clearTimeout(minuteur);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, appairage?.id]);

  useEffect(() => {
    if (!appairage) return;
    const m = setInterval(() => setTic((x) => x + 1), 1000);
    return () => clearInterval(m);
  }, [appairage]);

  const reinitialiser = () => {
    setAppairage(null);
    setPhase('idle');
    setErreur('');
  };

  const demarrer = async (reinitialiserSession = false) => {
    setAppairage(null);
    setPhase('starting');
    setErreur('');
    try {
      const r = await demarrerWhatsApp(appel, { mode, autorises, reinitialiser: reinitialiserSession });
      if (r.statut === 'error') {
        setErreur(r.erreur || t('configuration.whatsapp.echec'));
        setPhase('idle');
      } else {
        setAppairage(r);
        setPhase(r.statut === 'connected' ? 'connected' : 'waiting');
      }
    } catch (e) {
      setPhase('idle');
      setErreur(texteErreur(e));
    }
  };

  const reappairer = () =>
    Alert.alert(t('configuration.whatsapp.reappairerTitre'), t('configuration.whatsapp.reappairerTexte'), [
      { text: t('commun.annuler'), style: 'cancel' },
      { text: t('configuration.whatsapp.reappairerConfirmer'), style: 'destructive', onPress: () => void demarrer(true) },
    ]);

  const annuler = async () => {
    if (appairage) await annulerWhatsApp(appel, appairage.id).catch(() => undefined);
    reinitialiser();
  };

  const suivre = async () => {
    const code = await suivreRedemarrage(appel);
    if (code !== null) {
      signalerRedemarrage(true);
      montrer(t('configuration.messageries.echecCode').replace('{code}', String(code)), 'danger');
    }
  };

  const appliquer = async () => {
    if (!appairage) return;
    setPhase('applying');
    setErreur('');
    try {
      const r = await appliquerWhatsApp(appel, appairage.id, { mode, autorises });
      reinitialiser();
      if (r.redemarrageLance) {
        montrer(t('configuration.whatsapp.enregistre'));
        signalerRedemarrage(false);
        setTimeout(onChange, 4000);
        void suivre();
      } else {
        signalerRedemarrage(true);
        montrer(t('configuration.whatsapp.echecRedemarrage').replace('{detail}', r.erreurRedemarrage ? `: ${r.erreurRedemarrage}` : ''), 'danger');
      }
      onChange();
    } catch (e) {
      if (!monte.current) return;
      setPhase('connected');
      setErreur(texteErreur(e));
    }
  };

  const occupe = phase === 'starting' || phase === 'waiting' || phase === 'applying';
  const lie = phase === 'connected' || phase === 'applying';
  const compte = compteWhatsApp(appairage);
  const autorisesEnregistres = !!messagerie.whatsapp?.autorisesDefinis;
  const aide = lie
    ? t('configuration.whatsapp.aideLie')
    : appairage?.statut === 'installing'
      ? t('configuration.whatsapp.aidePreparation')
      : appairage?.statut === 'starting'
        ? t('configuration.whatsapp.aideDemarrage')
        : t('configuration.whatsapp.aideScanner');
  const statut =
    appairage?.statut === 'installing'
      ? t('configuration.whatsapp.preparation')
      : appairage?.statut === 'starting'
        ? t('configuration.whatsapp.demarrage')
        : t('configuration.whatsapp.enAttente');
  const instructionMessage = mode === 'self-chat' ? t('configuration.whatsapp.messageSoi') : t('configuration.whatsapp.messageBot');
  const instructionAppairage =
    mode === 'self-chat' && !autorises.trim()
      ? autorisesEnregistres
        ? t('configuration.whatsapp.garderListe')
        : t('configuration.whatsapp.soiAutorise')
      : !autorises.trim() && autorisesEnregistres
        ? t('configuration.whatsapp.garderListe')
        : t('configuration.whatsapp.codeAppairage');
  const restant = appairage ? tempsRestant(appairage.expireLe) : '';

  return (
    <View style={styles.colonne}>
      <View style={stylesConfig.enLigne}>
        <Bouton
          petit
          variante="or"
          libelle={phase === 'starting' ? t('configuration.whatsapp.demarrageBouton') : t('configuration.whatsapp.appairer')}
          enCours={phase === 'starting'}
          desactive={occupe}
          onPress={() => void demarrer()}
        />
        <Bouton petit libelle={t('configuration.whatsapp.reappairer')} desactive={occupe} onPress={reappairer} />
      </View>
      {messagerie.configuree ? <TexteDiscret style={styles.petit}>{t('configuration.whatsapp.dejaConfigure')}</TexteDiscret> : null}
      <View style={styles.bloc}>
        <Text style={[styles.libelle, { color: c.texte }]}>{t('configuration.whatsapp.mode')}</Text>
        <Segments<ModeWhatsApp>
          options={[
            ['bot', t('configuration.whatsapp.modeBot')],
            ['self-chat', t('configuration.whatsapp.modeSoi')],
          ]}
          valeur={mode}
          onChange={setMode}
          desactive={phase === 'waiting' || phase === 'applying'}
        />
      </View>
      <Champ
        libelle={t('configuration.whatsapp.numeros')}
        value={autorises}
        onChangeText={setAutorises}
        editable={!(phase === 'waiting' || phase === 'applying')}
        keyboardType="numbers-and-punctuation"
        placeholder="15551234567,15557654321"
      />
      {erreur ? <Text style={[styles.petit, { color: c.danger }]}>{erreur}</Text> : null}
      {appairage ? (
        <Carte style={[stylesConfig.carteInterieur, styles.centre]}>
          <View style={stylesConfig.enLigne}>
            {lie ? <Pastille ton="succes" libelle={t('configuration.whatsapp.connecte')} /> : <Pastille ton="alerte" libelle={statut} />}
            <Pastille ton={restant === t('configuration.messagerie.expire') ? 'danger' : 'contour'} libelle={restant} />
          </View>
          <TexteDiscret style={styles.petit}>{aide}</TexteDiscret>
          {phase === 'waiting' ? <TexteDiscret style={styles.petit}>{t('configuration.whatsapp.apresEnregistrement')}</TexteDiscret> : null}
          {appairage.qr ? (
            <QrCode valeur={appairage.qr} taille={240} marge={3} libelle={t('configuration.whatsapp.qrLibelle')} />
          ) : lie ? (
            <View style={styles.centre}>
              <Pastille ton="succes" libelle={t('configuration.whatsapp.lie')} />
              <Text style={[stylesConfig.texte, { color: c.texte }]}>{compte || t('configuration.whatsapp.sessionExistante')}</Text>
            </View>
          ) : (
            <TexteDiscret>{t('configuration.whatsapp.attenteQr')}</TexteDiscret>
          )}
          {phase === 'waiting' ? <TexteDiscret style={styles.petit}>{t('configuration.whatsapp.pasAppareilPhoto')}</TexteDiscret> : null}
          {lie ? (
            <View style={styles.lie}>
              <Text style={[stylesConfig.nom, { color: c.texte }]}>
                {compte ? t('configuration.whatsapp.lieA').replace('{compte}', compte) : t('configuration.whatsapp.appareilLie')}
              </Text>
              <TexteDiscret style={styles.petit}>
                {appairage.compteTelephone || appairage.compteId ? t('configuration.whatsapp.compteDetail') : t('configuration.whatsapp.compteScan')}
              </TexteDiscret>
              <TexteDiscret style={styles.petit}>1. {t('configuration.whatsapp.etape1')}</TexteDiscret>
              <TexteDiscret style={styles.petit}>2. {instructionMessage}</TexteDiscret>
              <TexteDiscret style={styles.petit}>3. {instructionAppairage}</TexteDiscret>
              {appairage.compteTelephone ? (
                <Bouton
                  petit
                  variante="texte"
                  libelle={t('configuration.whatsapp.ouvrirDiscussion')}
                  onPress={() => void Linking.openURL(`https://wa.me/${appairage.compteTelephone}`).catch(() => undefined)}
                  style={styles.debut}
                />
              ) : null}
              <View style={stylesConfig.enLigne}>
                <Bouton
                  petit
                  variante="or"
                  libelle={phase === 'applying' ? t('configuration.enregistrement') : t('configuration.telegram.enregistrerRedemarrer')}
                  enCours={phase === 'applying'}
                  onPress={() => void appliquer()}
                />
              </View>
            </View>
          ) : null}
          <Bouton petit variante="texte" libelle={t('commun.annuler')} onPress={() => void annuler()} />
        </Carte>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  colonne: { gap: 12 },
  bloc: { gap: 6 },
  petit: { fontFamily: famille.texte, fontSize: 12, lineHeight: 17 },
  libelle: { fontFamily: famille.texteFort, fontSize: 13 },
  centre: { alignItems: 'center', gap: 8 },
  lie: { alignSelf: 'stretch', gap: 6 },
  debut: { alignSelf: 'flex-start' },
});
