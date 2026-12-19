import { router, useFocusEffect, type Href } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { useGestionSession } from '@/auth/SessionContexte';
import { BandeauRedemarrage, useRedemarrageRequis, useRedemarrer } from '@/composants/configuration/Redemarrage';
import { Bouton, Carte, Chargement, Ecran, Interrupteur, Pastille, TexteDiscret, stylesConfig, useAvis } from '@/composants/configuration/ui';
import { texteErreur } from '@/configuration/api';
import {
  chargerMessageries,
  descriptionMessagerie,
  mettreAJourMessagerie,
  nombreConfigurees,
  pastilleEtat,
  testerMessagerie,
  type ListeMessageries,
  type Messagerie,
} from '@/configuration/messageries';
import { signalerRedemarrage } from '@/configuration/resume';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

/** Messageries : la page Messageries du site (état, interrupteur, test, configuration). */
export default function EcranMessageries() {
  const c = usePalette();
  const gestion = useGestionSession();
  const appel = useCallback((ch: string, init?: RequestInit) => gestion.appel(ch, init), [gestion]);
  const { avis, montrer } = useAvis();
  const [donnees, setDonnees] = useState<ListeMessageries | null>(null);
  const [chargement, setChargement] = useState(true);
  const [bascule, setBascule] = useState<string | null>(null);
  const [test, setTest] = useState<string | null>(null);
  const redemarrageRequis = useRedemarrageRequis();

  const charger = useCallback(
    () =>
      chargerMessageries(appel)
        .then(setDonnees)
        .catch((e) => montrer(t('configuration.messageries.erreurChargement').replace('{erreur}', texteErreur(e)), 'danger'))
        .finally(() => setChargement(false)),
    [appel, montrer],
  );
  const { enCours: redemarrage, redemarrer } = useRedemarrer(montrer, () => void charger());

  useFocusEffect(
    useCallback(() => {
      void charger();
    }, [charger]),
  );

  const basculer = async (m: Messagerie) => {
    const actif = !m.active;
    setBascule(m.id);
    try {
      const r = await mettreAJourMessagerie(appel, m.id, { enabled: actif });
      setDonnees((d) =>
        d ? { ...d, messageries: d.messageries.map((x) => (x.id === m.id ? { ...x, active: actif, etat: actif ? 'pending_restart' : 'disabled' } : x)) } : d,
      );
      if (r.immediat) setTimeout(() => void charger(), 4000);
      else signalerRedemarrage(true);
    } catch (e) {
      montrer(t('configuration.messageries.echecMiseAJour').replace('{erreur}', texteErreur(e)), 'danger');
    } finally {
      setBascule(null);
    }
  };

  const tester = async (m: Messagerie) => {
    setTest(m.id);
    try {
      const r = await testerMessagerie(appel, m.id);
      montrer(`${m.nom}: ${r.message}`, r.ok ? 'succes' : 'danger');
    } catch (e) {
      montrer(t('configuration.messageries.echecTest').replace('{erreur}', texteErreur(e)), 'danger');
    } finally {
      setTest(null);
    }
  };

  const liste = donnees?.messageries ?? [];
  const passerelleActive = liste.length > 0 && liste[0].passerelleActive;

  return (
    <Ecran
      titre={t('configuration.messageries.titre')}
      droite={
        <Bouton
          petit
          libelle={redemarrage ? t('configuration.messageries.redemarrage') : t('configuration.messageries.redemarrer')}
          enCours={redemarrage}
          onPress={() => void redemarrer()}
        />
      }>
      {chargement ? (
        <Chargement />
      ) : (
        <>
          {redemarrageRequis ? <BandeauRedemarrage enCours={redemarrage} onRedemarrer={() => void redemarrer()} /> : null}
          {!passerelleActive && !redemarrageRequis ? (
            <Carte style={stylesConfig.carteInterieur}>
              <TexteDiscret>
                {t('configuration.messageries.passerelleArretee').replace('{commande}', donnees?.commandeDemarrage ?? '')}
              </TexteDiscret>
            </Carte>
          ) : null}
          <TexteDiscret style={styles.petit}>
            {t('configuration.messageries.resume')
              .replace('{n}', String(nombreConfigurees(liste)))
              .replace('{total}', String(liste.length))
              .replace('{fichier}', donnees?.fichierEnv ?? '')}
          </TexteDiscret>
          {liste.map((m) => {
            const etat = pastilleEtat(m);
            const viaRelais = m.relaisExclusif;
            return (
              <Carte key={m.id} style={stylesConfig.carteInterieur}>
                <View style={stylesConfig.ligne}>
                  <View
                    style={[
                      styles.point,
                      {
                        backgroundColor:
                          m.etat === 'connected' ? c.succes : m.etat === 'fatal' || m.etat === 'startup_failed' ? c.danger : c.texteDiscret,
                      },
                    ]}
                  />
                  <View style={stylesConfig.colonne}>
                    <View style={stylesConfig.enLigne}>
                      <Text style={[stylesConfig.nom, { color: c.texte }]}>{m.nom}</Text>
                      <Pastille ton={etat.ton} libelle={etat.libelle} />
                    </View>
                  </View>
                  {!viaRelais ? (
                    bascule === m.id ? (
                      <ActivityIndicator color={c.accentTexte} />
                    ) : (
                      <Interrupteur
                        libelle={t('configuration.messageries.activer').replace('{nom}', m.nom)}
                        valeur={m.active}
                        desactive={m.coupeeParRelais}
                        onChange={() => void basculer(m)}
                      />
                    )
                  ) : null}
                </View>
                <TexteDiscret style={styles.petit}>{descriptionMessagerie(m.id, m.description)}</TexteDiscret>
                {m.coupeeParRelais && !m.relaisExclusif ? (
                  <TexteDiscret style={styles.petit}>{t('configuration.messageries.noteRelais').replace('{nom}', m.nom)}</TexteDiscret>
                ) : null}
                {m.erreur ? <Text style={[styles.petit, { color: c.danger }]}>{m.erreur}</Text> : null}
                {m.urlRappel ? (
                  <Text style={[styles.petit, { color: c.texteDiscret }]}>
                    {t('configuration.messageries.urlRappel')} <Text style={stylesConfig.mono}>{m.urlRappel}</Text>
                  </Text>
                ) : null}
                {m.viaRelais ? <TexteDiscret style={styles.petit}>{t('configuration.messageries.relaisMobile')}</TexteDiscret> : null}
                {!viaRelais ? (
                  <View style={stylesConfig.enLigne}>
                    <Bouton petit libelle={t('configuration.messageries.tester')} enCours={test === m.id} onPress={() => void tester(m)} />
                    <Bouton
                      petit
                      variante="or"
                      libelle={t('configuration.configurer')}
                      onPress={() => router.push({ pathname: '/configuration/messagerie/[id]', params: { id: m.id } } as unknown as Href)}
                    />
                  </View>
                ) : null}
              </Carte>
            );
          })}
        </>
      )}
      {avis}
    </Ecran>
  );
}

const styles = StyleSheet.create({
  petit: { fontFamily: famille.texte, fontSize: 12, lineHeight: 17 },
  point: { width: 10, height: 10, borderRadius: 5 },
});
