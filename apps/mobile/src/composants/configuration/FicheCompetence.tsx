import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useGestionSession } from '@/auth/SessionContexte';
import { texteErreur } from '@/configuration/api';
import {
  analyserCatalogue,
  apercuCatalogue,
  GRAVITES,
  graviteAnalyse,
  niveauConfiance,
  politiqueAnalyse,
  verdictAnalyse,
  type Analyse,
  type Apercu,
  type ResultatCatalogue,
} from '@/configuration/competences';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';

import { IconeLien } from './Icones';
import { Bouton, Carte, Chargement, Ecran, Pastille, Segments, TexteDiscret, stylesConfig } from './ui';

/**
 * Fiche d'une compétence du catalogue (SkillDetailDialog du site) : lecture de SKILL.md,
 * analyse de sécurité à la demande, installation.
 */
export function FicheCompetence({
  resultat,
  installee,
  onFermer,
  onInstaller,
  montrer,
}: {
  resultat: ResultatCatalogue | null;
  installee: boolean;
  onFermer: () => void;
  onInstaller: () => void;
  montrer: (texte: string, ton?: 'succes' | 'danger') => void;
}) {
  return (
    <Modal visible={!!resultat} animationType="slide" onRequestClose={onFermer}>
      {resultat ? <Contenu resultat={resultat} installee={installee} onFermer={onFermer} onInstaller={onInstaller} montrer={montrer} /> : null}
    </Modal>
  );
}

function Contenu({
  resultat,
  installee,
  onFermer,
  onInstaller,
  montrer,
}: {
  resultat: ResultatCatalogue;
  installee: boolean;
  onFermer: () => void;
  onInstaller: () => void;
  montrer: (texte: string, ton?: 'succes' | 'danger') => void;
}) {
  const c = usePalette();
  const gestion = useGestionSession();
  const appel = (ch: string, init?: RequestInit) => gestion.appel(ch, init);
  const [onglet, setOnglet] = useState<'lire' | 'analyse'>('lire');
  const [apercu, setApercu] = useState<Apercu | null>(null);
  const [apercuEnCours, setApercuEnCours] = useState(true);
  const [analyse, setAnalyse] = useState<Analyse | null>(null);
  const [analyseEnCours, setAnalyseEnCours] = useState(false);
  const confiance = niveauConfiance(resultat.confiance);

  useEffect(() => {
    let annule = false;
    apercuCatalogue(appel, resultat.identifiant)
      .then((a) => !annule && setApercu(a))
      .catch((e) => !annule && montrer(t('configuration.catalogue.echecApercu').replace('{erreur}', texteErreur(e)), 'danger'))
      .finally(() => !annule && setApercuEnCours(false));
    return () => {
      annule = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resultat.identifiant]);

  const analyser = async () => {
    setAnalyseEnCours(true);
    setOnglet('analyse');
    try {
      setAnalyse(await analyserCatalogue(appel, resultat.identifiant));
    } catch (e) {
      montrer(t('configuration.catalogue.echecAnalyse').replace('{erreur}', texteErreur(e)), 'danger');
    } finally {
      setAnalyseEnCours(false);
    }
  };

  return (
    <Ecran
      titre={resultat.nom}
      sousTitre={resultat.identifiant}
      pied={
        <>
          <Bouton libelle={t('reglages.fermer')} onPress={onFermer} style={styles.annuler} />
          {installee ? (
            <Bouton libelle={t('configuration.catalogue.installee')} desactive onPress={() => undefined} style={styles.flex} />
          ) : (
            <Bouton variante="or" libelle={t('configuration.catalogue.installer')} onPress={onInstaller} style={styles.flex} />
          )}
        </>
      }>
      <View style={stylesConfig.enLigne}>
        <Pastille ton={confiance.ton} libelle={confiance.libelle} />
        {resultat.source ? <Pastille libelle={resultat.source} /> : null}
        {installee ? <Pastille ton="succes" libelle={t('configuration.catalogue.installee')} /> : null}
      </View>
      {resultat.description ? <TexteDiscret>{resultat.description}</TexteDiscret> : null}
      {resultat.depot ? (
        <Bouton
          petit
          variante="texte"
          icone={<IconeLien couleur={c.accentTexte} taille={14} />}
          libelle={resultat.depot}
          onPress={() => void WebBrowser.openBrowserAsync(`https://github.com/${resultat.depot}`).catch(() => undefined)}
          style={styles.debut}
        />
      ) : null}
      <Segments
        options={[
          ['lire', t('configuration.catalogue.lire')],
          ['analyse', analyse ? t('configuration.catalogue.relancer') : t('configuration.catalogue.analyser')],
        ]}
        valeur={onglet}
        onChange={(v) => (v === 'analyse' ? void analyser() : setOnglet('lire'))}
        desactive={analyseEnCours}
      />
      {onglet === 'lire' ? (
        apercuEnCours ? (
          <Chargement />
        ) : apercu ? (
          <>
            {apercu.etiquettes.length ? <TexteDiscret style={styles.petit}>{apercu.etiquettes.map((e) => `#${e}`).join('  ')}</TexteDiscret> : null}
            {apercu.fichiers.length ? (
              <TexteDiscret style={styles.petit}>
                {t('configuration.catalogue.fichiers')} {apercu.fichiers.join('  ')}
              </TexteDiscret>
            ) : null}
            <Carte style={styles.code}>
              <ScrollView horizontal={false}>
                <Text selectable style={[stylesConfig.mono, { color: c.texteDoux }]}>
                  {apercu.contenu.trim() || t('configuration.catalogue.vide')}
                </Text>
              </ScrollView>
            </Carte>
          </>
        ) : (
          <TexteDiscret>{t('configuration.catalogue.apercuIndisponible')}</TexteDiscret>
        )
      ) : (
        <PanneauAnalyse analyse={analyse} enCours={analyseEnCours} />
      )}
    </Ecran>
  );
}

function PanneauAnalyse({ analyse, enCours }: { analyse: Analyse | null; enCours: boolean }) {
  const c = usePalette();
  if (enCours && !analyse) return <Chargement texte={t('configuration.analyse.enCours')} />;
  if (!analyse) return <TexteDiscret>{t('configuration.analyse.invite')}</TexteDiscret>;
  const v = verdictAnalyse(analyse.verdict);
  const p = politiqueAnalyse(analyse.politique);
  const n = analyse.constats.length;
  return (
    <>
      <Carte style={stylesConfig.carteInterieur}>
        <View style={stylesConfig.enLigne}>
          <Text style={[stylesConfig.nom, { color: c.texte }]}>{t('configuration.analyse.verdict')}</Text>
          <Pastille ton={v.ton} libelle={v.libelle} />
          <Pastille ton={p.ton} libelle={p.libelle} />
        </View>
        <TexteDiscret style={styles.petit}>
          {t('configuration.analyse.resume')
            .replace('{source}', niveauConfiance(analyse.confiance).libelle)
            .replace('{n}', String(n))}
        </TexteDiscret>
      </Carte>
      <View style={stylesConfig.enLigne}>
        {GRAVITES.map((g) => {
          const nb = analyse.parGravite[g] || 0;
          if (!nb) return null;
          const k = graviteAnalyse(g);
          return <Pastille key={g} ton={k.ton} libelle={`${nb} ${k.libelle}`} />;
        })}
        {n === 0 ? <Text style={[styles.petit, { color: c.succes }]}>{t('configuration.analyse.aucunRisque')}</Text> : null}
      </View>
      {analyse.raison ? <TexteDiscret style={styles.petit}>{analyse.raison}</TexteDiscret> : null}
      {n > 0 ? (
        <Carte>
          {analyse.constats.map((f, i) => {
            const k = graviteAnalyse(f.gravite);
            return (
              <View key={i} style={[styles.constat, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.bordure }]}>
                <Pastille ton={k.ton} libelle={k.libelle} />
                <View style={stylesConfig.colonne}>
                  <Text style={[styles.petit, { color: c.texte, fontWeight: '600' }]}>{f.categorie}</Text>
                  <Text numberOfLines={1} style={[stylesConfig.mono, { color: c.texteDiscret, fontSize: 11 }]}>
                    {f.fichier}:{f.ligne}
                  </Text>
                  <TexteDiscret style={styles.petit}>{f.description}</TexteDiscret>
                </View>
              </View>
            );
          })}
        </Carte>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  annuler: { width: 110 },
  petit: { fontSize: 12, lineHeight: 17 },
  debut: { alignSelf: 'flex-start' },
  code: { padding: 12 },
  constat: { flexDirection: 'row', gap: 10, padding: 10, alignItems: 'flex-start' },
});
