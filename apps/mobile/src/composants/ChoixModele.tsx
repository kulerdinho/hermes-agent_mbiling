import { useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useGestionSession } from '@/auth/SessionContexte';
import type { Discussion } from '@/discussion/discussion';
import { favorisDepuisPreferences, type ChoixModele as Choix, type Modeles } from '@/discussion/modeles';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

/** Le nom court d'un modèle (`gemini/gemini-3.1-flash-lite` → `gemini-3.1-flash-lite`). */
const nomCourt = (modele: string) => modele.split('/').pop() || modele;

/** Bouton de l'en-tête de la discussion : montre le modèle et permet d'en changer. */
export function ChoixModele({ discussion }: { discussion: Discussion }) {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const gestion = useGestionSession();
  const [ouvert, setOuvert] = useState(false);
  const [modeles, setModeles] = useState<Modeles | null>(null);
  const [erreur, setErreur] = useState(false);

  const charger = async () => {
    setErreur(false);
    try {
      const prefs = await gestion
        .appel('/api/ui-preferences', { headers: { Accept: 'application/json' } })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
      setModeles(await discussion.modeles(favorisDepuisPreferences(prefs)));
    } catch {
      setErreur(true);
    }
  };

  const ouvrir = () => {
    setOuvert(true);
    void charger();
  };

  const appliquer = async (choix: Choix, confirme = false) => {
    try {
      const confirmation = await discussion.choisirModele(choix, confirme);
      if (confirmation) {
        Alert.alert(t('modele.confirmerTitre'), confirmation, [
          { text: t('commun.annuler'), style: 'cancel' },
          { text: t('modele.confirmer'), onPress: () => void appliquer(choix, true) },
        ]);
        return;
      }
      setModeles((m) => (m ? { ...m, actuel: { modele: choix.modele, fournisseur: choix.fournisseur } } : m));
      setOuvert(false);
    } catch {
      Alert.alert(t('modele.echec'));
    }
  };

  const actuel = modeles?.actuel;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('modele.titre')}
        onPress={ouvrir}
        hitSlop={8}
        style={[styles.bouton, { borderColor: c.bordure }]}>
        <Text numberOfLines={1} style={[styles.boutonTexte, { color: c.texteDiscret }]}>
          {actuel ? nomCourt(actuel.modele) : t('modele.bouton')}
        </Text>
      </Pressable>

      <Modal visible={ouvert} animationType="slide" transparent onRequestClose={() => setOuvert(false)}>
        <View style={styles.voile}>
          <View style={[styles.feuille, { backgroundColor: c.fond, paddingBottom: marges.bottom + 12, borderColor: c.bordure }]}>
            <View style={styles.entete}>
              <Text accessibilityRole="header" style={[styles.titre, { color: c.texte }]}>
                {t('modele.titre')}
              </Text>
              <Pressable accessibilityRole="button" onPress={() => setOuvert(false)} hitSlop={10}>
                <Text style={{ color: c.accentTexte, fontFamily: famille.texteMoyen }}>{t('reglages.fermer')}</Text>
              </Pressable>
            </View>
            <Text style={[styles.aide, { color: c.texteDiscret }]}>{t('modele.aide')}</Text>
            {erreur ? (
              <Pressable onPress={() => void charger()} style={styles.centre}>
                <Text style={{ color: c.danger, fontFamily: famille.texte }}>{t('modele.erreur')}</Text>
                <Text style={{ color: c.accentTexte, fontFamily: famille.texteMoyen }}>{t('commun.reessayer')}</Text>
              </Pressable>
            ) : !modeles ? (
              <View style={styles.centre}>
                <ActivityIndicator color={c.accentTexte} />
                <Text style={{ color: c.texteDiscret, fontFamily: famille.texte }}>{t('modele.chargement')}</Text>
              </View>
            ) : (
              <FlatList
                data={modeles.choix}
                keyExtractor={(m) => `${m.fournisseur}::${m.modele}`}
                renderItem={({ item }) => {
                  const choisi = actuel?.modele === item.modele && (!actuel.fournisseur || actuel.fournisseur === item.fournisseur);
                  return (
                    <Pressable
                      accessibilityRole="radio"
                      accessibilityState={{ selected: choisi }}
                      onPress={() => void appliquer(item)}
                      style={[styles.ligne, { borderColor: choisi ? c.accent : c.bordure, backgroundColor: c.surface }]}>
                      <Text numberOfLines={1} style={[styles.modele, { color: choisi ? c.accentTexte : c.texte }]}>
                        {item.favori ? '★ ' : ''}
                        {nomCourt(item.modele)}
                      </Text>
                      <Text numberOfLines={1} style={[styles.fournisseur, { color: c.texteDiscret }]}>
                        {item.nomFournisseur}
                      </Text>
                    </Pressable>
                  );
                }}
              />
            )}
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  bouton: { maxWidth: 140, borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  boutonTexte: { fontFamily: famille.texteMoyen, fontSize: 12 },
  voile: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' },
  feuille: { maxHeight: '80%', borderTopLeftRadius: 18, borderTopRightRadius: 18, borderWidth: 1, paddingHorizontal: 16, paddingTop: 16, gap: 10 },
  entete: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  titre: { fontFamily: famille.titre, fontSize: 17 },
  aide: { fontFamily: famille.texte, fontSize: 13 },
  centre: { alignItems: 'center', gap: 8, paddingVertical: 24 },
  ligne: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 8 },
  modele: { fontFamily: famille.texteMoyen, fontSize: 15 },
  fournisseur: { fontFamily: famille.texte, fontSize: 12 },
});
