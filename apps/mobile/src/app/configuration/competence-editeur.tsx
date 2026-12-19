import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useGestionSession } from '@/auth/SessionContexte';
import { Bouton, Champ, Chargement, Ecran, TexteDiscret } from '@/composants/configuration/ui';
import { texteErreur } from '@/configuration/api';
import { creerCompetence, lireContenu, MODELE_SKILL_MD, modifierCompetence, verifierEditeur } from '@/configuration/competences';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

/** Création ou modification d'une compétence (SkillEditorDialog du site) : SKILL.md en texte. */
export default function EcranEditeurCompetence() {
  const c = usePalette();
  const gestion = useGestionSession();
  const appel = (ch: string, init?: RequestInit) => gestion.appel(ch, init);
  const { nom: nomEdite } = useLocalSearchParams<{ nom?: string }>();
  const edition = !!nomEdite;
  const [nom, setNom] = useState('');
  const [categorie, setCategorie] = useState('');
  const [contenu, setContenu] = useState(edition ? '' : MODELE_SKILL_MD);
  const [chargement, setChargement] = useState(edition);
  const [enregistrement, setEnregistrement] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    if (!nomEdite) return;
    let annule = false;
    lireContenu(appel, nomEdite)
      .then((x) => !annule && setContenu(x))
      .catch((e) => !annule && setErreur(texteErreur(e)))
      .finally(() => !annule && setChargement(false));
    return () => {
      annule = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nomEdite]);

  const enregistrer = async () => {
    setErreur(null);
    const probleme = verifierEditeur(!edition, nom, contenu);
    if (probleme) {
      setErreur(probleme);
      return;
    }
    setEnregistrement(true);
    try {
      if (nomEdite) await modifierCompetence(appel, nomEdite, contenu);
      else await creerCompetence(appel, nom.trim(), contenu, categorie.trim());
      router.back();
    } catch (e) {
      setErreur(texteErreur(e));
    } finally {
      setEnregistrement(false);
    }
  };

  return (
    <Ecran
      titre={edition ? t('configuration.editeur.modifierTitre').replace('{nom}', nomEdite ?? '') : t('configuration.editeur.nouvelle')}
      pied={
        <>
          <Bouton libelle={t('commun.annuler')} onPress={() => router.back()} desactive={enregistrement} style={styles.annuler} />
          <Bouton
            variante="or"
            libelle={enregistrement ? t('configuration.enregistrement') : edition ? t('configuration.editeur.enregistrer') : t('configuration.editeur.creer')}
            enCours={enregistrement}
            desactive={chargement}
            onPress={() => void enregistrer()}
            style={styles.flex}
          />
        </>
      }>
      <TexteDiscret>{edition ? t('configuration.editeur.aideModifier') : t('configuration.editeur.aideCreer')}</TexteDiscret>
      {!edition ? (
        <View style={styles.ligne}>
          <View style={styles.flex}>
            <Champ libelle={t('configuration.editeur.nom')} placeholder="my-skill" value={nom} onChangeText={setNom} autoFocus />
          </View>
          <View style={styles.flex}>
            <Champ libelle={t('configuration.editeur.categorie')} placeholder="devops" value={categorie} onChangeText={setCategorie} />
          </View>
        </View>
      ) : null}
      <Text style={[styles.libelle, { color: c.texte }]}>SKILL.md</Text>
      {chargement ? (
        <Chargement />
      ) : (
        <Champ multiligne mono value={contenu} onChangeText={setContenu} style={styles.contenu} accessibilityLabel="SKILL.md" />
      )}
      {erreur ? <Text style={[styles.petit, { color: c.danger }]}>{erreur}</Text> : null}
    </Ecran>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  annuler: { width: 110 },
  ligne: { flexDirection: 'row', gap: 10 },
  libelle: { fontFamily: famille.texteFort, fontSize: 13 },
  petit: { fontFamily: famille.texte, fontSize: 12, lineHeight: 17 },
  contenu: { minHeight: 340 },
});
