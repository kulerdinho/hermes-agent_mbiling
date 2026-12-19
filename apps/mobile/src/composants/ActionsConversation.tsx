import * as Crypto from 'expo-crypto';
import { useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useGestionSession } from '@/auth/SessionContexte';
import { useCanal } from '@/cloud/CanalContexte';
import { dupliquer, ErreurConversation, renommer, supprimer } from '@/cloud/gestionConversations';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

export type ConversationCiblee = { id: string; titre: string; profil: string };

type Props = {
  conversation: ConversationCiblee | null;
  onFermer(): void;
  /** Après un changement : recharger la liste (et ouvrir la copie, s'il y en a une). */
  onChange(copie?: string): void;
};

function messageErreur(e: unknown): string {
  if (e instanceof ErreurConversation && e.raison === 'occupee') return t('conversation.occupee');
  if (e instanceof ErreurConversation && e.raison === 'introuvable') return t('conversation.introuvable');
  return t('conversation.echec');
}

/** Renommer, dupliquer ou supprimer une conversation (appui long dans la liste). */
export function ActionsConversation({ conversation, onFermer, onChange }: Props) {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  return (
    <Modal visible={!!conversation} transparent animationType="slide" onRequestClose={onFermer}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.fond}>
        <Pressable accessibilityLabel={t('commun.annuler')} style={StyleSheet.absoluteFill} onPress={onFermer} />
        {conversation ? (
          <Feuille
            key={conversation.id}
            conversation={conversation}
            onFermer={onFermer}
            onChange={onChange}
            style={{ backgroundColor: c.surfaceHaute, paddingBottom: marges.bottom + 16 }}
          />
        ) : null}
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Feuille({
  conversation,
  onFermer,
  onChange,
  style,
}: {
  conversation: ConversationCiblee;
  onFermer(): void;
  onChange(copie?: string): void;
  style: object;
}) {
  const c = usePalette();
  const gestion = useGestionSession();
  const canal = useCanal();
  const [titre, setTitre] = useState(conversation.titre);
  const [occupe, setOccupe] = useState<'renommer' | 'dupliquer' | 'supprimer' | null>(null);
  const [erreur, setErreur] = useState('');
  const appel = (chemin: string, init?: RequestInit) => gestion.appel(chemin, init);
  const nouvelId = () => Crypto.randomUUID();

  const agir = async (action: 'renommer' | 'dupliquer' | 'supprimer') => {
    setOccupe(action);
    setErreur('');
    try {
      if (action === 'renommer') {
        await renommer(appel, conversation.id, conversation.profil, titre, nouvelId);
        onChange();
      } else if (action === 'supprimer') {
        await supprimer(appel, conversation.id, conversation.profil, nouvelId);
        onChange();
      } else {
        const pret = canal.lirePret() ?? (await canal.ouvrir());
        const base = conversation.titre || t('conversations.sansTitre');
        const copie = await dupliquer(
          appel,
          (m, p) => canal.requete(m, p),
          pret.canonique,
          conversation.id,
          conversation.profil,
          t('conversation.titreCopie').replace('{titre}', base),
          nouvelId,
        );
        onChange(copie);
      }
      onFermer();
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setOccupe(null);
    }
  };

  const confirmerSuppression = () =>
    Alert.alert(t('conversation.supprimerTitre'), t('conversation.supprimerTexte'), [
      { text: t('commun.annuler'), style: 'cancel' },
      { text: t('conversation.supprimer'), style: 'destructive', onPress: () => void agir('supprimer') },
    ]);

  const titreChange = titre.trim() && titre.trim() !== conversation.titre;

  return (
    <View style={[styles.feuille, style]}>
      <Text style={[styles.section, { color: c.texteDiscret }]}>{t('conversation.titre')}</Text>
      <View style={styles.ligne}>
        <TextInput
          value={titre}
          onChangeText={setTitre}
          placeholder={t('conversations.sansTitre')}
          placeholderTextColor={c.texteDiscret}
          accessibilityLabel={t('conversation.titre')}
          returnKeyType="done"
          onSubmitEditing={() => titreChange && void agir('renommer')}
          style={[styles.saisie, { color: c.texte, backgroundColor: c.surface, borderColor: c.bordure }]}
        />
        <Bouton libelle={t('conversation.renommer')} occupe={occupe === 'renommer'} inactif={!titreChange || !!occupe} onPress={() => void agir('renommer')} principal />
      </View>
      <Bouton libelle={t('conversation.dupliquer')} occupe={occupe === 'dupliquer'} inactif={!!occupe} onPress={() => void agir('dupliquer')} />
      <Bouton libelle={t('conversation.supprimer')} occupe={occupe === 'supprimer'} inactif={!!occupe} onPress={confirmerSuppression} danger />
      {erreur ? <Text style={[styles.erreur, { color: c.danger }]}>{erreur}</Text> : null}
    </View>
  );
}

function Bouton({
  libelle,
  occupe,
  inactif,
  onPress,
  principal,
  danger,
}: {
  libelle: string;
  occupe: boolean;
  inactif: boolean;
  onPress(): void;
  principal?: boolean;
  danger?: boolean;
}) {
  const c = usePalette();
  const couleur = principal ? c.surAccent : danger ? c.danger : c.texte;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: inactif, busy: occupe }}
      disabled={inactif}
      onPress={onPress}
      style={({ pressed }) => [
        styles.bouton,
        principal ? { backgroundColor: c.accent } : { borderWidth: 1, borderColor: danger ? c.danger : c.bordure, backgroundColor: c.surface },
        { opacity: inactif && !occupe ? 0.5 : pressed ? 0.8 : 1 },
      ]}
    >
      {occupe ? <ActivityIndicator color={couleur} /> : <Text style={[styles.boutonTexte, { color: couleur }]}>{libelle}</Text>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fond: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.35)' },
  feuille: { borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 18, gap: 10 },
  section: { fontFamily: famille.texteFort, fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.6 },
  ligne: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  saisie: { flex: 1, minHeight: 46, borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, fontFamily: famille.texte, fontSize: 15 },
  bouton: { minHeight: 46, borderRadius: 14, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  boutonTexte: { fontFamily: famille.texteFort, fontSize: 15 },
  erreur: { fontFamily: famille.texte, fontSize: 13 },
});
