import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { messageErreur, type Salon } from '@/groupes/groupes';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

export type ActionsGroupe = {
  renommer(nom: string): Promise<void>;
  archiver(archive: boolean): Promise<void>;
  supprimer(): Promise<void>;
};

type Props = {
  salon: Salon | null;
  /** La liste montre les groupes archivés : l'action devient « Désarchiver ». */
  archive: boolean;
  actions: ActionsGroupe | null;
  onFermer(): void;
};

/**
 * Le menu d'un groupe (appui long dans la liste) : Renommer, Archiver (ou Désarchiver),
 * Supprimer. Renommer et supprimer ouvrent une petite étape de confirmation ; un échec reste
 * affiché et rien n'est perdu (comme Mbiling Web).
 */
export function MenuGroupe({ salon, archive, actions, onFermer }: Props) {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  return (
    <Modal visible={!!salon} transparent animationType="slide" onRequestClose={onFermer}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.fond}>
        <Pressable accessibilityLabel={t('commun.annuler')} style={StyleSheet.absoluteFill} onPress={onFermer} />
        {salon && actions ? (
          <Feuille
            key={salon.room_id}
            salon={salon}
            archive={archive}
            actions={actions}
            onFermer={onFermer}
            style={{ backgroundColor: c.surfaceHaute, paddingBottom: marges.bottom + 16 }}
          />
        ) : null}
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Feuille({ salon, archive, actions, onFermer, style }: { salon: Salon; archive: boolean; actions: ActionsGroupe; onFermer(): void; style: object }) {
  const c = usePalette();
  const [etape, setEtape] = useState<'menu' | 'renommer' | 'supprimer'>('menu');
  const [nom, setNom] = useState(salon.name);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState('');

  const executer = async (action: () => Promise<void>, prefixe?: string) => {
    setEnvoi(true);
    setErreur('');
    try {
      await action();
      onFermer();
    } catch (e) {
      const m = messageErreur(e);
      setErreur(prefixe ? prefixe.replace('{erreur}', m) : m);
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <View style={[styles.feuille, style]} accessibilityLabel={t('groupes.actions').replace('{nom}', salon.name)}>
      <View style={[styles.poignee, { backgroundColor: c.bordure }]} />
      {etape === 'menu' ? (
        <>
          <Text numberOfLines={1} style={[styles.titre, { color: c.texte }]}>
            {salon.name}
          </Text>
          <Ligne
            envoi={envoi}
            libelle={t('groupes.renommer')}
            onPress={() => {
              setNom(salon.name);
              setErreur('');
              setEtape('renommer');
            }}
          />
          <Ligne envoi={envoi} libelle={archive ? t('groupes.desarchiver') : t('groupes.archiver')} onPress={() => void executer(() => actions.archiver(!archive))} />
          <Ligne
            envoi={envoi}
            libelle={t('groupes.supprimer')}
            danger
            onPress={() => {
              setErreur('');
              setEtape('supprimer');
            }}
          />
          {envoi ? <ActivityIndicator color={c.accentTexte} /> : null}
        </>
      ) : etape === 'renommer' ? (
        <>
          <Text style={[styles.titre, { color: c.texte }]}>{t('groupes.renommerTitre')}</Text>
          <TextInput
            autoFocus
            value={nom}
            onChangeText={setNom}
            maxLength={200}
            selectTextOnFocus
            accessibilityLabel={t('groupes.nouveauNom')}
            style={[styles.champ, { color: c.texte, backgroundColor: c.surface, borderColor: c.bordure }]}
            onSubmitEditing={() => {
              const propre = nom.trim();
              if (propre && propre !== salon.name) void executer(() => actions.renommer(propre), t('groupes.erreurRenommer'));
              else onFermer();
            }}
          />
          <Boutons
            libelle={t('groupes.renommer')}
            desactive={!nom.trim() || envoi}
            envoi={envoi}
            onAnnuler={onFermer}
            onValider={() => {
              const propre = nom.trim();
              if (propre && propre !== salon.name) void executer(() => actions.renommer(propre), t('groupes.erreurRenommer'));
              else onFermer();
            }}
          />
        </>
      ) : (
        <>
          <Text style={[styles.titre, { color: c.texte }]}>{t('groupes.supprimerTitre')}</Text>
          <Text style={[styles.explication, { color: c.texteDiscret }]}>{t('groupes.supprimerTexte').replace('{nom}', salon.name)}</Text>
          <Boutons
            libelle={t('groupes.supprimer')}
            danger
            desactive={envoi}
            envoi={envoi}
            onAnnuler={onFermer}
            onValider={() => void executer(() => actions.supprimer(), t('groupes.erreurSupprimer'))}
          />
        </>
      )}
      {erreur ? <Text style={[styles.erreur, { color: c.danger }]}>{erreur}</Text> : null}
    </View>
  );
}

function Ligne({ libelle, onPress, danger, envoi }: { libelle: string; onPress(): void; danger?: boolean; envoi: boolean }) {
  const c = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={envoi}
      onPress={onPress}
      style={({ pressed }) => [styles.ligne, { borderColor: c.bordure, backgroundColor: pressed ? c.surface : 'transparent', opacity: envoi ? 0.5 : 1 }]}
    >
      <Text style={[styles.ligneTexte, { color: danger ? c.danger : c.texte }]}>{libelle}</Text>
    </Pressable>
  );
}

function Boutons({
  libelle,
  danger,
  desactive,
  envoi,
  onAnnuler,
  onValider,
}: {
  libelle: string;
  danger?: boolean;
  desactive: boolean;
  envoi: boolean;
  onAnnuler(): void;
  onValider(): void;
}) {
  const c = usePalette();
  return (
    <View style={styles.boutons}>
      <Pressable accessibilityRole="button" onPress={onAnnuler} style={[styles.bouton, { borderColor: c.bordure }]}>
        <Text style={[styles.boutonTexte, { color: c.texte }]}>{t('commun.annuler')}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: desactive, busy: envoi }}
        disabled={desactive}
        onPress={onValider}
        style={[styles.bouton, { backgroundColor: danger ? c.danger : c.accent, borderColor: 'transparent', opacity: desactive ? 0.45 : 1 }]}
      >
        {envoi ? <ActivityIndicator color={danger ? '#FFFFFF' : c.surAccent} /> : null}
        <Text style={[styles.boutonTexte, { color: danger ? '#FFFFFF' : c.surAccent }]}>{libelle}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  fond: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' },
  feuille: { borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 20, paddingTop: 10, gap: 12 },
  poignee: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, marginBottom: 4 },
  titre: { fontFamily: famille.titre, fontSize: 18 },
  ligne: { borderWidth: 1, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 16 },
  ligneTexte: { fontFamily: famille.texteFort, fontSize: 15 },
  champ: { borderWidth: 1, borderRadius: 14, height: 50, paddingHorizontal: 14, fontFamily: famille.texte, fontSize: 15 },
  explication: { fontFamily: famille.texte, fontSize: 14, lineHeight: 20 },
  boutons: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end' },
  bouton: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 46, paddingHorizontal: 18, borderRadius: 999, borderWidth: 1 },
  boutonTexte: { fontFamily: famille.texteGras, fontSize: 14.5 },
  erreur: { fontFamily: famille.texte, fontSize: 13 },
});
