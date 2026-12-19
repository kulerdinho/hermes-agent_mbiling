import { useCallback, useEffect, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { useGestionSession } from '@/auth/SessionContexte';
import { ChoixModeleConfig } from '@/composants/configuration/ChoixModeleConfig';
import { Bouton, Carte, Chargement, Ecran, Erreur, TexteDiscret, stylesConfig } from '@/composants/configuration/ui';
import { texteErreur } from '@/configuration/api';
import {
  affectationVersActuel,
  affecterModele,
  chargerAuxiliaires,
  corpsReinitialiserAux,
  corpsSuivreAux,
  libelleAux,
  lignesAux,
  routeAux,
  type Auxiliaires,
} from '@/configuration/modeles';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

/** Tâches auxiliaires : un modèle par tâche annexe, ou « auto » (le modèle principal). */
export default function EcranTachesAuxiliaires() {
  const c = usePalette();
  const gestion = useGestionSession();
  const appel = useCallback((ch: string, init?: RequestInit) => gestion.appel(ch, init), [gestion]);
  const [aux, setAux] = useState<Auxiliaires | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [choix, setChoix] = useState<string | null>(null);
  const [reinitialisation, setReinitialisation] = useState(false);

  const charger = useCallback(() => {
    chargerAuxiliaires(appel)
      .then((a) => {
        setErreur(null);
        setAux(a);
      })
      .catch((e) => setErreur(texteErreur(e)));
  }, [appel]);

  useEffect(() => {
    charger();
  }, [charger]);

  const toutReinitialiser = () =>
    Alert.alert(t('configuration.aux.reinitialiserTitre'), t('configuration.aux.reinitialiserTexte'), [
      { text: t('commun.annuler'), style: 'cancel' },
      {
        text: t('configuration.aux.toutReinitialiser'),
        style: 'destructive',
        onPress: async () => {
          setReinitialisation(true);
          try {
            await affecterModele(appel, corpsReinitialiserAux());
            charger();
          } catch (e) {
            setErreur(texteErreur(e));
          } finally {
            setReinitialisation(false);
          }
        },
      },
    ]);

  return (
    <Ecran titre={t('configuration.modeles.auxiliaires')}>
      <TexteDiscret>{t('configuration.aux.explication')}</TexteDiscret>
      <Bouton petit libelle={t('configuration.aux.toutAuto')} onPress={toutReinitialiser} enCours={reinitialisation} style={styles.debut} />
      {erreur ? <Erreur texte={erreur} onReessayer={charger} /> : null}
      {!aux && !erreur ? <Chargement /> : null}
      {aux ? (
        <Carte>
          {lignesAux(aux.taches).map((ligne, i) => {
            const route = routeAux(aux, ligne);
            return (
              <View key={ligne.cle} style={[styles.ligne, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.bordure }]}>
                <View style={stylesConfig.colonne}>
                  <Text style={[styles.nom, { color: c.texte }]}>{ligne.libelle}</Text>
                  {ligne.aide ? <TexteDiscret style={styles.petit}>{ligne.aide}</TexteDiscret> : null}
                  <Text numberOfLines={2} style={[stylesConfig.mono, { color: route.auto ? c.texteDiscret : c.accentTexte }]}>
                    {route.texte}
                  </Text>
                </View>
                <View style={styles.actions}>
                  {route.peutSuivre && ligne.heriteDe ? (
                    <Bouton
                      petit
                      libelle={t('configuration.aux.suivre').replace('{tache}', libelleAux(aux.taches, ligne.heriteDe))}
                      onPress={async () => {
                        try {
                          await affecterModele(appel, corpsSuivreAux(ligne.cle));
                          charger();
                        } catch (e) {
                          setErreur(texteErreur(e));
                        }
                      }}
                    />
                  ) : null}
                  <Bouton petit libelle={t('configuration.modifier')} onPress={() => setChoix(ligne.cle)} />
                </View>
              </View>
            );
          })}
        </Carte>
      ) : null}
      <ChoixModeleConfig
        visible={choix !== null}
        titre={t('configuration.aux.choixTitre').replace('{tache}', choix ? libelleAux(aux?.taches, choix) : '')}
        emplacement={affectationVersActuel(aux?.taches.find((a) => a.tache === choix))}
        onAppliquer={async ({ fournisseur, modele, confirme }) => {
          if (!choix) return;
          const r = await affecterModele(appel, {
            confirm_expensive_model: confirme,
            scope: 'auxiliary',
            task: choix,
            provider: fournisseur,
            model: modele,
          });
          if (r.confirmationRequise) return { confirmation: r.messageConfirmation };
          charger();
        }}
        onFermer={() => setChoix(null)}
      />
    </Ecran>
  );
}

const styles = StyleSheet.create({
  ligne: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 12 },
  nom: { fontFamily: famille.texteFort, fontSize: 14 },
  petit: { fontSize: 12 },
  actions: { alignItems: 'flex-end', gap: 6 },
  debut: { alignSelf: 'flex-start' },
});
