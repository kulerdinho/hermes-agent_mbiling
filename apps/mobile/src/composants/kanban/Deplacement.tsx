/**
 * Changement de statut d'une tâche, comme sur le web : confirmation pour « terminé », « archivé »
 * et « bloqué », puis résumé d'achèvement obligatoire pour « terminé » (stocké comme résultat).
 */
import { useCallback, useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { t, type CleTexte } from '@/i18n';
import { confirmationRequise, corpsDeplacement, resumeRequis, type CorpsModification } from '@/kanban/tableau';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

import { Bouton, Champ } from './Elements';

type Envoi = (corps: CorpsModification) => Promise<void>;

export function useDeplacement() {
  const [enAttente, setEnAttente] = useState<{ statut: string; envoyer: Envoi } | null>(null);

  const demander = useCallback((statut: string, envoyer: Envoi) => {
    const suite = () => {
      if (resumeRequis(statut)) setEnAttente({ statut, envoyer });
      else void envoyer(corpsDeplacement(statut));
    };
    const confirmation = confirmationRequise(statut);
    if (!confirmation) return suite();
    Alert.alert(t('kanban.confirmer.titre'), t(`kanban.confirmer.${confirmation}` as CleTexte), [
      { text: t('kanban.annuler'), style: 'cancel' },
      { text: t('kanban.confirmer.ok'), style: 'destructive', onPress: suite },
    ]);
  }, []);

  const fenetre = (
    <FenetreResume
      visible={enAttente !== null}
      onAnnuler={() => setEnAttente(null)}
      onValider={(resume) => {
        const e = enAttente;
        setEnAttente(null);
        if (e) void e.envoyer(corpsDeplacement(e.statut, resume));
      }}
    />
  );

  return { demander, fenetre };
}

function FenetreResume({ visible, onAnnuler, onValider }: { visible: boolean; onAnnuler(): void; onValider(resume: string): void }) {
  const c = usePalette();
  const [resume, setResume] = useState('');
  const [erreur, setErreur] = useState(false);

  const fermer = (action: () => void) => {
    setResume('');
    setErreur(false);
    action();
  };

  const valider = () => {
    const r = resume.trim();
    if (!r) return setErreur(true);
    fermer(() => onValider(r));
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => fermer(onAnnuler)}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.fond}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => fermer(onAnnuler)} accessibilityLabel={t('kanban.annuler')} />
        <View style={[styles.boite, { backgroundColor: c.surface, borderColor: c.bordure }]}>
          <Text style={[styles.titre, { color: c.texte }]}>{t('kanban.resume.titre')}</Text>
          <Text style={[styles.aide, { color: c.texteDiscret }]}>{t('kanban.resume.aide')}</Text>
          <Champ value={resume} onChangeText={(v) => (setResume(v), setErreur(false))} multiline autoFocus autoCapitalize="sentences" />
          {erreur ? <Text style={[styles.aide, { color: c.danger }]}>{t('kanban.resume.requis')}</Text> : null}
          <View style={styles.actions}>
            <Bouton libelle={t('kanban.annuler')} onPress={() => fermer(onAnnuler)} />
            <Bouton libelle={t('kanban.action.terminer')} onPress={valider} principal />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fond: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', padding: 22 },
  boite: { borderWidth: 1, borderRadius: 20, padding: 18, gap: 12 },
  titre: { fontFamily: famille.titre, fontSize: 19 },
  aide: { fontFamily: famille.texte, fontSize: 13.5, lineHeight: 19 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10 },
});
