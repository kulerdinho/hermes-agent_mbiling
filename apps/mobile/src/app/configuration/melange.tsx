import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useGestionSession } from '@/auth/SessionContexte';
import { ChoixModeleConfig } from '@/composants/configuration/ChoixModeleConfig';
import { Bouton, Carte, Champ, Chargement, Ecran, Erreur, Etiquette, Interrupteur, Puce, TexteDiscret, stylesConfig } from '@/composants/configuration/ui';
import { texteErreur } from '@/configuration/api';
import {
  ajouterPreset,
  ajouterReference,
  basculerReference,
  chargerMoa,
  choisirModeleMoa,
  definirPresetParDefaut,
  enregistrerMoa,
  libelleEmplacement,
  nomsPresets,
  presetInitial,
  retirerReference,
  supprimerPreset,
  type CibleMoa,
  type ConfigMoa,
} from '@/configuration/modeles';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

/** Mélange d'agents : préréglages, modèles de référence et agrégateur (enregistrés d'un coup). */
export default function EcranMelange() {
  const c = usePalette();
  const gestion = useGestionSession();
  const appel = useCallback((ch: string, init?: RequestInit) => gestion.appel(ch, init), [gestion]);
  const [brouillon, setBrouillon] = useState<ConfigMoa | null>(null);
  const [choisi, setChoisi] = useState('');
  const [nouveau, setNouveau] = useState('');
  const [cible, setCible] = useState<CibleMoa | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [erreurChargement, setErreurChargement] = useState<string | null>(null);
  const [enregistrement, setEnregistrement] = useState(false);

  const charger = useCallback(() => {
    chargerMoa(appel)
      .then((m) => {
        if (!m) throw new Error(t('configuration.moa.nonCharge'));
        setErreurChargement(null);
        setBrouillon(m);
        setChoisi(presetInitial(m));
      })
      .catch((e) => setErreurChargement(texteErreur(e)));
  }, [appel]);

  useEffect(() => {
    charger();
  }, [charger]);

  const enregistrer = async () => {
    if (!brouillon) return;
    setEnregistrement(true);
    setErreur(null);
    try {
      await enregistrerMoa(appel, brouillon);
      router.back();
    } catch (e) {
      setErreur(texteErreur(e));
    } finally {
      setEnregistrement(false);
    }
  };

  const noms = brouillon ? nomsPresets(brouillon) : [];
  const preset = brouillon ? brouillon.presets[choisi] ?? brouillon.presets[noms[0]] : null;

  return (
    <Ecran
      titre={t('configuration.modeles.melange')}
      pied={
        brouillon ? (
          <>
            <Bouton libelle={t('commun.annuler')} onPress={() => router.back()} desactive={enregistrement} style={styles.annuler} />
            <Bouton variante="or" libelle={t('configuration.enregistrer')} onPress={() => void enregistrer()} enCours={enregistrement} style={styles.flex} />
          </>
        ) : undefined
      }>
      <TexteDiscret>{t('configuration.moa.explication')}</TexteDiscret>
      {erreurChargement ? <Erreur texte={erreurChargement} onReessayer={charger} /> : null}
      {!brouillon && !erreurChargement ? <Chargement /> : null}
      {brouillon && preset ? (
        <>
          <Etiquette>{t('configuration.moa.preset')}</Etiquette>
          <View style={stylesConfig.enLigne}>
            {noms.map((n) => (
              <Puce key={n} libelle={n === brouillon.default_preset ? `${n} ★` : n} choisie={n === choisi} onPress={() => setChoisi(n)} />
            ))}
          </View>
          <TexteDiscret style={styles.petit}>{t('configuration.moa.parDefaut').replace('{nom}', brouillon.default_preset)}</TexteDiscret>
          <View style={stylesConfig.enLigne}>
            <Bouton petit libelle={t('configuration.moa.definirDefaut')} onPress={() => setBrouillon(definirPresetParDefaut(brouillon, choisi))} />
            <Bouton
              petit
              variante="danger"
              libelle={t('configuration.supprimer')}
              desactive={noms.length <= 1}
              onPress={() => {
                const r = supprimerPreset(brouillon, choisi);
                if (r) {
                  setBrouillon(r.moa);
                  setChoisi(r.choisi);
                }
              }}
            />
          </View>
          <View style={[stylesConfig.ligne, styles.ajout]}>
            <View style={styles.flex}>
              <Champ value={nouveau} onChangeText={setNouveau} placeholder={t('configuration.moa.nomNouveau')} />
            </View>
            <Bouton
              petit
              libelle={t('configuration.moa.ajouterPreset')}
              desactive={!nouveau.trim() || !!brouillon.presets[nouveau.trim()]}
              onPress={() => {
                const r = ajouterPreset(brouillon, choisi, nouveau);
                if (r) {
                  setBrouillon(r.moa);
                  setChoisi(r.choisi);
                  setNouveau('');
                }
              }}
            />
          </View>

          <Etiquette>{t('configuration.moa.titreReferences')}</Etiquette>
          <Carte>
            {preset.reference_models.map((e, i) => (
              <View
                key={`${choisi}-${e.provider}-${e.model}-${i}`}
                style={[styles.ligne, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.bordure }, e.enabled === false && styles.attenue]}>
                <Interrupteur
                  libelle={libelleEmplacement(e)}
                  valeur={e.enabled !== false}
                  onChange={(v) => setBrouillon(basculerReference(brouillon, choisi, i, v))}
                />
                <Text numberOfLines={2} style={[stylesConfig.mono, styles.flex, { color: c.texteDoux }]}>
                  {libelleEmplacement(e)}
                </Text>
                <View style={styles.actions}>
                  <Bouton petit libelle={t('configuration.modifier')} onPress={() => setCible({ type: 'reference', index: i })} />
                  <Bouton
                    petit
                    variante="texte"
                    libelle={t('configuration.moa.retirer')}
                    desactive={preset.reference_models.length <= 1}
                    onPress={() => setBrouillon(retirerReference(brouillon, choisi, i))}
                  />
                </View>
              </View>
            ))}
          </Carte>
          <Bouton petit libelle={t('configuration.moa.ajouterReference')} onPress={() => setBrouillon(ajouterReference(brouillon, choisi))} style={styles.debut} />

          <Etiquette>{t('configuration.moa.agregateur')}</Etiquette>
          <Carte style={[styles.ligne]}>
            <Text numberOfLines={2} style={[stylesConfig.mono, styles.flex, { color: c.texteDoux }]}>
              {libelleEmplacement(preset.aggregator)}
            </Text>
            <Bouton petit libelle={t('configuration.modifier')} onPress={() => setCible({ type: 'agregateur' })} />
          </Carte>
          {erreur ? <Text style={[styles.petit, { color: c.danger }]}>{erreur}</Text> : null}
        </>
      ) : null}
      <ChoixModeleConfig
        visible={cible !== null}
        titre={t('configuration.moa.choixTitre')}
        emplacement={
          preset && cible
            ? cible.type === 'agregateur'
              ? { fournisseur: preset.aggregator.provider, modele: preset.aggregator.model }
              : { fournisseur: preset.reference_models[cible.index]?.provider ?? '', modele: preset.reference_models[cible.index]?.model ?? '' }
            : null
        }
        onAppliquer={async ({ fournisseur, modele }) => {
          if (!brouillon || !cible) return;
          const r = choisirModeleMoa(brouillon, choisi, cible, fournisseur, modele);
          if ('erreur' in r) return { erreur: r.erreur };
          setErreur(null);
          setBrouillon(r.moa);
        }}
        onFermer={() => setCible(null)}
      />
    </Ecran>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  annuler: { width: 110 },
  petit: { fontFamily: famille.texte, fontSize: 12 },
  ligne: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10 },
  actions: { alignItems: 'flex-end', gap: 2 },
  attenue: { opacity: 0.6 },
  ajout: { alignItems: 'center' },
  debut: { alignSelf: 'flex-start' },
});
