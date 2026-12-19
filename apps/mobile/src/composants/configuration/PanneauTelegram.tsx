import { useEffect, useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { useGestionSession } from '@/auth/SessionContexte';
import { redemarrerPasserelle, texteErreur } from '@/configuration/api';
import {
  ajouterIdTelegram,
  annulerTelegram,
  appairageTermine,
  appliquerTelegram,
  demarrerTelegram,
  estExpire,
  etatTelegram,
  suivreRedemarrage,
  tempsRestant,
  type AppairageTelegram,
  type Messagerie,
} from '@/configuration/messageries';
import { signalerRedemarrage } from '@/configuration/resume';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

import { QrCode } from './QrCode';
import { Bouton, Carte, Champ, Pastille, TexteDiscret, stylesConfig } from './ui';

type Phase = 'idle' | 'starting' | 'waiting' | 'ready' | 'applying';

/** Telegram : création du bot par QR code, ou bot existant (TelegramOnboardingPanel du site). */
export function PanneauTelegram({
  messagerie,
  onManuel,
  onChange,
  montrer,
}: {
  messagerie: Messagerie;
  onManuel: () => void;
  onChange: () => void;
  montrer: (texte: string, ton?: 'succes' | 'danger') => void;
}) {
  const c = usePalette();
  const gestion = useGestionSession();
  const appel = (ch: string, init?: RequestInit) => gestion.appel(ch, init);
  const [appairage, setAppairage] = useState<AppairageTelegram | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [bot, setBot] = useState<string | null>(null);
  const [ids, setIds] = useState<string[]>([]);
  const [proprietaire, setProprietaire] = useState<string | null>(null);
  const [nouvelId, setNouvelId] = useState('');
  const [erreur, setErreur] = useState('');
  const [, setTic] = useState(0);
  const monte = useRef(true);

  useEffect(() => {
    monte.current = true;
    return () => {
      monte.current = false;
    };
  }, []);

  const reinitialiser = () => {
    setAppairage(null);
    setPhase('idle');
    setBot(null);
    setIds([]);
    setProprietaire(null);
    setNouvelId('');
    setErreur('');
  };

  // Attente de la confirmation dans Telegram.
  useEffect(() => {
    if (!appairage || phase !== 'waiting') return;
    let annule = false;
    let minuteur: ReturnType<typeof setTimeout> | null = null;
    const sonder = async () => {
      try {
        const e = await etatTelegram(appel, appairage.id);
        if (annule) return;
        if (e.pret) {
          setPhase('ready');
          setBot(e.bot || null);
          setErreur('');
          if (e.proprietaire) {
            setProprietaire(e.proprietaire);
            setIds([e.proprietaire]);
          }
          return;
        }
        setErreur('');
        minuteur = setTimeout(sonder, 2000);
      } catch (err) {
        if (annule) return;
        if (appairageTermine(err) || estExpire(appairage.expireLe)) {
          reinitialiser();
          setErreur(t('configuration.telegram.expire'));
          return;
        }
        setErreur(t('configuration.telegram.attente').replace('{erreur}', texteErreur(err)));
        minuteur = setTimeout(sonder, 2000);
      }
    };
    minuteur = setTimeout(sonder, 1200);
    return () => {
      annule = true;
      if (minuteur) clearTimeout(minuteur);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, appairage]);

  useEffect(() => {
    if (!appairage) return;
    const m = setInterval(() => setTic((x) => x + 1), 1000);
    return () => clearInterval(m);
  }, [appairage]);

  const demarrer = async () => {
    setPhase('starting');
    setErreur('');
    setBot(null);
    setIds([]);
    setProprietaire(null);
    setNouvelId('');
    try {
      const r = await demarrerTelegram(appel);
      setAppairage(r);
      setPhase('waiting');
    } catch (e) {
      setPhase('idle');
      setErreur(texteErreur(e));
    }
  };

  const annuler = async () => {
    if (appairage) await annulerTelegram(appel, appairage.id).catch(() => undefined);
    reinitialiser();
  };

  const ajouter = () => {
    const r = ajouterIdTelegram(ids, nouvelId);
    if ('erreur' in r) {
      setErreur(r.erreur);
      return;
    }
    setErreur('');
    setIds(r.ids);
    setNouvelId('');
  };

  // Le redémarrage lancé peut échouer : on suit l'action quelques secondes.
  const suivre = async () => {
    const code = await suivreRedemarrage(appel);
    if (code !== null) {
      signalerRedemarrage(true);
      montrer(t('configuration.messageries.echecCode').replace('{code}', String(code)), 'danger');
    }
  };

  const appliquer = async () => {
    if (!appairage) return;
    if (ids.length === 0) {
      setErreur(t('configuration.telegram.unId'));
      return;
    }
    setPhase('applying');
    setErreur('');
    try {
      const r = await appliquerTelegram(appel, appairage.id, ids);
      reinitialiser();
      if (r.redemarrageLance) {
        montrer(t('configuration.telegram.enregistre'));
        signalerRedemarrage(false);
        setTimeout(onChange, 4000);
        void suivre();
      } else if (r.redemarrageLance === undefined && r.redemarrageRequis) {
        try {
          await redemarrerPasserelle(appel);
          montrer(t('configuration.telegram.enregistre'));
          signalerRedemarrage(false);
          setTimeout(onChange, 4000);
        } catch (e) {
          signalerRedemarrage(true);
          montrer(t('configuration.telegram.echecRedemarrage').replace('{detail}', `: ${texteErreur(e)}`), 'danger');
        }
      } else {
        signalerRedemarrage(true);
        montrer(t('configuration.telegram.echecRedemarrage').replace('{detail}', r.erreurRedemarrage ? `: ${r.erreurRedemarrage}` : ''), 'danger');
      }
      onChange();
    } catch (e) {
      if (!monte.current) return;
      setPhase('ready');
      setErreur(texteErreur(e));
    }
  };

  const restant = appairage ? tempsRestant(appairage.expireLe) : '';
  const expire = appairage ? estExpire(appairage.expireLe) : false;

  return (
    <View style={styles.colonne}>
      <View>
        <Text style={[stylesConfig.nom, { color: c.texte }]}>{t('configuration.telegram.choisir')}</Text>
        <TexteDiscret style={styles.petit}>{t('configuration.telegram.deuxOptions')}</TexteDiscret>
      </View>
      <Carte style={stylesConfig.carteInterieur}>
        <View style={stylesConfig.enLigne}>
          <Text style={[stylesConfig.nom, { color: c.texte }]}>{t('configuration.telegram.rapide')}</Text>
          <Pastille ton="succes" libelle={t('configuration.telegram.recommande')} />
        </View>
        <TexteDiscret style={styles.petit}>{t('configuration.telegram.rapideAide')}</TexteDiscret>
        <Bouton
          petit
          variante="or"
          libelle={phase === 'starting' ? t('configuration.telegram.demarrage') : t('configuration.telegram.creerQr')}
          enCours={phase === 'starting'}
          desactive={phase !== 'idle'}
          onPress={() => void demarrer()}
          style={styles.debut}
        />
      </Carte>
      <Carte style={stylesConfig.carteInterieur}>
        <Text style={[stylesConfig.nom, { color: c.texte }]}>{t('configuration.telegram.propreBot')}</Text>
        <TexteDiscret style={styles.petit}>{t('configuration.telegram.propreBotAide')}</TexteDiscret>
        <Bouton petit libelle={t('configuration.telegram.manuel')} desactive={phase !== 'idle'} onPress={onManuel} style={styles.debut} />
      </Carte>
      {messagerie.configuree ? <TexteDiscret style={styles.petit}>{t('configuration.telegram.dejaConfigure')}</TexteDiscret> : null}
      {phase !== 'idle' ? <TexteDiscret style={styles.petit}>{t('configuration.telegram.terminerAvant')}</TexteDiscret> : null}
      {erreur ? <Text style={[styles.petit, { color: c.danger }]}>{erreur}</Text> : null}

      {appairage ? (
        <Carte style={[stylesConfig.carteInterieur, styles.centre]}>
          {phase === 'ready' || phase === 'applying' ? (
            <View style={styles.pret}>
              <View style={stylesConfig.enLigne}>
                <Pastille ton="succes" libelle={t('configuration.telegram.pret')} />
                {bot ? <Text style={[stylesConfig.mono, { color: c.texte }]}>@{bot}</Text> : null}
              </View>
              <View style={stylesConfig.enLigne}>
                <Text style={[styles.libelle, { color: c.texte }]}>{t('configuration.telegram.autorises')}</Text>
                {proprietaire && ids.includes(proprietaire) ? <Pastille ton="succes" libelle={t('configuration.telegram.proprietaire')} /> : null}
              </View>
              <View style={stylesConfig.enLigne}>
                {ids.map((id) => (
                  <Pressable
                    key={id}
                    accessibilityRole="button"
                    accessibilityLabel={t('configuration.telegram.retirerId').replace('{id}', id)}
                    onPress={() => setIds((l) => l.filter((x) => x !== id))}
                    style={[styles.puce, { borderColor: c.bordure, backgroundColor: c.barre }]}>
                    <Text style={[stylesConfig.mono, { color: c.texte }]}>{id} ✕</Text>
                  </Pressable>
                ))}
                {ids.length === 0 ? <TexteDiscret style={styles.petit}>{t('configuration.telegram.unId')}</TexteDiscret> : null}
              </View>
              <View style={[stylesConfig.ligne, styles.ajout]}>
                <View style={styles.flex}>
                  <Champ value={nouvelId} onChangeText={setNouvelId} keyboardType="number-pad" placeholder={t('configuration.telegram.idUtilisateur')} onSubmitEditing={ajouter} />
                </View>
                <Bouton petit libelle={t('configuration.ajouter')} onPress={ajouter} />
              </View>
              <View style={stylesConfig.enLigne}>
                <Bouton
                  petit
                  variante="or"
                  libelle={phase === 'applying' ? t('configuration.enregistrement') : t('configuration.telegram.enregistrerRedemarrer')}
                  enCours={phase === 'applying'}
                  onPress={() => void appliquer()}
                />
                <Bouton petit variante="texte" libelle={t('commun.annuler')} onPress={() => void annuler()} />
              </View>
            </View>
          ) : null}
          <QrCode valeur={appairage.qr} libelle={t('configuration.telegram.qrLibelle')} />
          <View style={stylesConfig.enLigne}>
            <Pastille ton={expire ? 'danger' : 'contour'} libelle={restant} />
            {phase === 'waiting' ? <Pastille ton="alerte" libelle={t('configuration.telegram.enAttente')} /> : null}
          </View>
          <View style={stylesConfig.enLigne}>
            <Bouton petit libelle={t('configuration.telegram.ouvrir')} onPress={() => void Linking.openURL(appairage.lien).catch(() => undefined)} />
            <Bouton petit variante="texte" libelle={t('commun.annuler')} onPress={() => void annuler()} />
          </View>
        </Carte>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  colonne: { gap: 12 },
  flex: { flex: 1 },
  petit: { fontFamily: famille.texte, fontSize: 12, lineHeight: 17 },
  libelle: { fontFamily: famille.texteFort, fontSize: 13 },
  debut: { alignSelf: 'flex-start' },
  centre: { alignItems: 'center' },
  pret: { alignSelf: 'stretch', gap: 10 },
  ajout: { alignItems: 'center' },
  puce: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
});
