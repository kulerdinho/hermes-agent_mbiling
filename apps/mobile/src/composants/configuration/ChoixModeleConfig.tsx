import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useGestionSession } from '@/auth/SessionContexte';
import { texteErreur } from '@/configuration/api';
import {
  actuelDuChoix,
  chargerOptions,
  estAutoActuel,
  filtrerFournisseurs,
  filtrerModeles,
  fournisseurInitial,
  libelleActuel,
  type Affectation,
  type OptionsModeles,
} from '@/configuration/modeles';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';

import { IconeActualiser, IconeCoche } from './Icones';
import { Bouton, Carte, Chargement, Ecran, Puce, Recherche, TexteDiscret, stylesConfig } from './ui';

export type ResultatChoix = { confirmation?: string; erreur?: string } | void;

/**
 * Choix d'un modèle, en deux temps comme le site (ModelPickerDialog) : un fournisseur, puis un
 * de ses modèles. La liste vient de la cellule ; le choix est enregistré dans la configuration
 * (nouvelles conversations). Un modèle coûteux demande une confirmation.
 */
export function ChoixModeleConfig({
  visible,
  titre,
  emplacement,
  onAppliquer,
  onFermer,
}: {
  visible: boolean;
  titre: string;
  /** L'affectation de l'emplacement modifié (tâche auxiliaire, mélange d'agents). */
  emplacement?: Affectation | null;
  onAppliquer: (choix: { fournisseur: string; modele: string; confirme: boolean }) => Promise<ResultatChoix>;
  onFermer: () => void;
}) {
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onFermer}>
      {visible ? <Contenu titre={titre} emplacement={emplacement} onAppliquer={onAppliquer} onFermer={onFermer} /> : null}
    </Modal>
  );
}

function Contenu({
  titre,
  emplacement,
  onAppliquer,
  onFermer,
}: {
  titre: string;
  emplacement?: Affectation | null;
  onAppliquer: (choix: { fournisseur: string; modele: string; confirme: boolean }) => Promise<ResultatChoix>;
  onFermer: () => void;
}) {
  const c = usePalette();
  const gestion = useGestionSession();
  const [options, setOptions] = useState<OptionsModeles | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [requete, setRequete] = useState('');
  const [slug, setSlug] = useState('');
  const [modele, setModele] = useState('');
  const [application, setApplication] = useState(false);
  const [actualisation, setActualisation] = useState(false);
  const ferme = useRef(false);

  const appliquerOptions = (o: OptionsModeles) => {
    setOptions(o);
    const actuel = actuelDuChoix(o, emplacement);
    setSlug((avant) => (avant && o.fournisseurs.some((f) => f.slug === avant) ? avant : fournisseurInitial(o.fournisseurs, actuel.fournisseur)));
    setModele('');
  };

  const charger = (actualiser = false) => {
    chargerOptions((ch, init) => gestion.appel(ch, init), actualiser)
      .then((o) => {
        if (ferme.current) return;
        setErreur(null);
        appliquerOptions(o);
      })
      .catch((e) => !ferme.current && setErreur(texteErreur(e)))
      .finally(() => !ferme.current && setActualisation(false));
  };

  useEffect(() => {
    ferme.current = false;
    charger();
    return () => {
      ferme.current = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const actuel = actuelDuChoix(options, emplacement);
  const fournisseurs = useMemo(() => filtrerFournisseurs(options?.fournisseurs ?? [], requete), [options, requete]);
  const choisi = options?.fournisseurs.find((f) => f.slug === slug) ?? null;
  const modeles = useMemo(() => filtrerModeles(choisi, requete), [choisi, requete]);

  const appliquer = async (confirme: boolean) => {
    if (!choisi || !modele || application) return;
    setApplication(true);
    setErreur(null);
    try {
      const r = await onAppliquer({ fournisseur: choisi.slug, modele, confirme });
      if (r?.erreur) {
        setErreur(r.erreur);
        return;
      }
      if (r?.confirmation) {
        Alert.alert(t('configuration.modeles.couteux'), r.confirmation, [
          { text: t('commun.annuler'), style: 'cancel' },
          { text: t('configuration.modeles.utiliserQuandMeme'), style: 'destructive', onPress: () => void appliquer(true) },
        ]);
        return;
      }
      onFermer();
    } catch (e) {
      setErreur(texteErreur(e));
    } finally {
      setApplication(false);
    }
  };

  const total = options?.fournisseurs.length ?? 0;
  return (
    <Ecran
      titre={titre}
      sousTitre={`${t('configuration.modeles.actuel')} ${libelleActuel(actuel)}`}
      defiler={false}
      pied={
        <View style={styles.pied}>
          <TexteDiscret style={styles.note}>{t('configuration.modeles.noteGlobale')}</TexteDiscret>
          <View style={styles.boutons}>
            <Bouton libelle={t('commun.annuler')} onPress={onFermer} desactive={application} style={styles.annuler} />
            <Bouton
              variante="or"
              libelle={t('configuration.modeles.utiliser')}
              onPress={() => void appliquer(false)}
              enCours={application}
              desactive={!choisi || !modele}
              style={styles.flex}
            />
          </View>
        </View>
      }>
      <Recherche valeur={requete} onChange={setRequete} placeholder={t('configuration.modeles.rechercher')} />
      {!options && !erreur ? (
        <Chargement texte={t('configuration.chargement')} />
      ) : (
        <>
          <View style={stylesConfig.ligne}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.flex} contentContainerStyle={styles.puces}>
              {fournisseurs.map((f) => (
                <Puce
                  key={f.slug}
                  choisie={f.slug === slug}
                  onPress={() => {
                    setSlug(f.slug);
                    setModele('');
                  }}
                  libelle={`${f.nom}${f.slug === actuel.fournisseur && !estAutoActuel(actuel) ? ' ★' : ''} · ${t('configuration.modeles.nModeles').replace('{n}', String(f.total))}`}
                />
              ))}
            </ScrollView>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('configuration.modeles.actualiser')}
              onPress={() => {
                setActualisation(true);
                charger(true);
              }}
              disabled={actualisation || application}
              hitSlop={8}
              style={{ opacity: actualisation ? 0.4 : 1 }}>
              <IconeActualiser couleur={c.texteDiscret} />
            </Pressable>
          </View>
          {erreur ? <Text style={[stylesConfig.petit, { color: c.danger }]}>{erreur}</Text> : null}
          {options && fournisseurs.length === 0 ? (
            <TexteDiscret>{requete.trim() || total > 0 ? t('configuration.modeles.aucunFournisseur') : t('configuration.modeles.aucunConfigure')}</TexteDiscret>
          ) : null}
          {choisi?.avertissement ? <Text style={[stylesConfig.petit, { color: c.danger }]}>{choisi.avertissement}</Text> : null}
          {choisi ? (
            <Carte style={styles.flex}>
              <ScrollView keyboardShouldPersistTaps="handled">
                {modeles.length === 0 ? (
                  <TexteDiscret style={styles.videListe}>
                    {choisi.modeles.length ? t('configuration.modeles.aucunModeleRecherche') : t('configuration.modeles.aucunModele')}
                  </TexteDiscret>
                ) : (
                  modeles.map((m) => {
                    const selection = m === modele;
                    const estActuel = m === actuel.modele && choisi.slug === actuel.fournisseur;
                    return (
                      <Pressable
                        key={m}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: selection }}
                        onPress={() => setModele(m)}
                        style={[styles.modele, { borderBottomColor: c.bordure, backgroundColor: selection ? c.accentDoux : 'transparent' }]}>
                        <View style={stylesConfig.colonne}>
                          <Text numberOfLines={1} style={[stylesConfig.mono, { color: c.texte }]}>
                            {m}
                          </Text>
                          {estActuel ? <Text style={[stylesConfig.petit, { color: c.accentTexte }]}>{t('configuration.actuel')}</Text> : null}
                        </View>
                        {selection ? <IconeCoche couleur={c.accentTexte} taille={18} /> : null}
                      </Pressable>
                    );
                  })
                )}
              </ScrollView>
            </Carte>
          ) : null}
        </>
      )}
    </Ecran>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  puces: { gap: 6, paddingRight: 8 },
  pied: { flex: 1, gap: 10 },
  note: { fontSize: 12 },
  boutons: { flexDirection: 'row', gap: 8 },
  annuler: { width: 110 },
  modele: { minHeight: 52, paddingHorizontal: 14, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  videListe: { padding: 16, textAlign: 'center' },
});
