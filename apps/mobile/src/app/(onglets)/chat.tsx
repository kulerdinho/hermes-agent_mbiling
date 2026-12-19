import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Agent } from '@/cloud/agents';
import { useAgents, useConversations } from '@/cloud/CanalContexte';
import type { ResumeSession } from '@/cloud/dialecte';
import { ActionsConversation, type ConversationCiblee } from '@/composants/ActionsConversation';
import { AvatarAgent } from '@/composants/AvatarAgent';
import { BoutonPrincipal } from '@/composants/BoutonPrincipal';
import { dateCourte } from '@/discussion/libelles';
import { routes as routesGroupes } from '@/groupes/useGroupes';
import { t } from '@/i18n';
import { Marque } from '@/composants/Marque';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

function ouvrir(agent: Agent, session: string) {
  router.push({ pathname: '/discussion/[profil]/[session]', params: { profil: agent.nom, session, nom: agent.nomAffiche } });
}

/** « Parler à un agent » : choisir un agent, reprendre une conversation ou en commencer une. */
export default function EcranChat() {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const agents = useAgents();
  const [choisi, setChoisi] = useState<string | null>(null);

  const agent = useMemo(() => {
    const liste = agents.donnees ?? [];
    return liste.find((a) => a.nom === choisi) ?? liste[0] ?? null;
  }, [agents.donnees, choisi]);
  const conversations = useConversations(agent?.nom ?? null);
  // Appui long sur une conversation : renommer, dupliquer, supprimer.
  const [ciblee, setCiblee] = useState<ConversationCiblee | null>(null);

  const recharger = () => {
    agents.recharger();
    conversations.recharger();
  };

  const entete = (
    <View style={styles.entete}>
      <Marque />
      <Text accessibilityRole="header" style={[styles.titre, { color: c.texte }]}>
        {t('chat.titre')}
      </Text>

      {/* Comme Mbiling Web (Chat → Discussion, Groupes) : les groupes à côté des discussions directes. */}
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push(routesGroupes.liste)}
        style={({ pressed }) => [styles.ligne, { backgroundColor: c.surface, borderColor: c.bordure, opacity: pressed ? 0.85 : 1 }]}
      >
        <View style={styles.ligneTextes}>
          <Text style={[styles.ligneTitre, { color: c.texte }]}>{t('groupes.titre')}</Text>
          <Text numberOfLines={1} style={[styles.ligneApercu, { color: c.texteDiscret }]}>
            {t('groupes.accroche')}
          </Text>
        </View>
        <Text style={[styles.lien, { color: c.accentTexte }]}>›</Text>
      </Pressable>

      <Text style={[styles.section, { color: c.texteDiscret }]}>{t('agents.titre')}</Text>
      {agents.erreur ? (
        <Erreur texte={t('agents.erreur')} onReessayer={agents.recharger} />
      ) : !agents.donnees ? (
        <ActivityIndicator color={c.accentTexte} accessibilityLabel={t('agents.chargement')} />
      ) : agents.donnees.length === 0 ? (
        <Text style={[styles.vide, { color: c.texteDiscret }]}>{t('agents.aucun')}</Text>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.agents}>
          {agents.donnees.map((a) => {
            const actif = a.nom === agent?.nom;
            return (
              <Pressable
                key={a.nom}
                accessibilityRole="button"
                accessibilityState={{ selected: actif }}
                onPress={() => setChoisi(a.nom)}
                style={[styles.agent, { borderColor: actif ? c.accent : 'transparent' }]}
              >
                <AvatarAgent nom={a.nomAffiche} cle={a.nom} taille={54} />
                <Text numberOfLines={1} style={[styles.nomAgent, { color: actif ? c.texte : c.texteDiscret }]}>
                  {a.nomAffiche}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      {agent ? (
        <>
          {agent.description ? (
            <Text numberOfLines={2} style={[styles.description, { color: c.texteDiscret }]}>
              {agent.description}
            </Text>
          ) : null}
          <BoutonPrincipal libelle={t('conversations.nouvelle')} onPress={() => ouvrir(agent, 'nouvelle')} />
          <Text style={[styles.section, { color: c.texteDiscret }]}>{t('conversations.titre')}</Text>
          {conversations.erreur ? <Erreur texte={t('conversations.erreur')} onReessayer={conversations.recharger} /> : null}
          {!conversations.erreur && !conversations.donnees ? <ActivityIndicator color={c.accentTexte} /> : null}
        </>
      ) : null}
    </View>
  );

  return (
    <>
      <FlatList<ResumeSession>
        style={{ backgroundColor: c.fond }}
        contentContainerStyle={[styles.contenu, { paddingTop: marges.top + 22 }]}
        data={agent && conversations.donnees ? conversations.donnees : []}
        keyExtractor={(s) => s.id}
        ListHeaderComponent={entete}
        ListEmptyComponent={
          agent && conversations.donnees ? (
            <Text style={[styles.vide, { color: c.texteDiscret }]}>{t('conversations.aucune')}</Text>
          ) : undefined
        }
        refreshControl={<RefreshControl refreshing={false} onRefresh={recharger} tintColor={c.accentTexte} />}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => agent && ouvrir(agent, item.id)}
            onLongPress={() => agent && setCiblee({ id: item.id, titre: item.titre || item.apercu || '', profil: agent.nom })}
            accessibilityHint={t('conversation.aide')}
            style={({ pressed }) => [styles.ligne, { backgroundColor: c.surface, borderColor: c.bordure, opacity: pressed ? 0.85 : 1 }]}
          >
            <View style={styles.ligneTextes}>
              <Text numberOfLines={1} style={[styles.ligneTitre, { color: c.texte }]}>
                {item.titre || item.apercu || t('conversations.sansTitre')}
              </Text>
              {item.titre && item.apercu ? (
                <Text numberOfLines={1} style={[styles.ligneApercu, { color: c.texteDiscret }]}>
                  {item.apercu}
                </Text>
              ) : null}
            </View>
            <Text style={[styles.ligneDate, { color: c.texteDiscret }]}>{dateCourte(item.activite)}</Text>
          </Pressable>
        )}
      />
      <ActionsConversation
        conversation={ciblee}
        onFermer={() => setCiblee(null)}
        onChange={(copie) => {
          conversations.recharger();
          if (copie && agent) ouvrir(agent, copie);
        }}
      />
    </>
  );
}

function Erreur({ texte, onReessayer }: { texte: string; onReessayer(): void }) {
  const c = usePalette();
  return (
    <View style={styles.erreur}>
      <Text style={[styles.vide, { color: c.danger }]}>{texte}</Text>
      <Pressable accessibilityRole="button" onPress={onReessayer} hitSlop={8}>
        <Text style={[styles.lien, { color: c.accentTexte }]}>{t('commun.reessayer')}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  contenu: { paddingHorizontal: 20, paddingBottom: 40, gap: 10 },
  entete: { gap: 14, marginBottom: 4 },
  titre: { fontFamily: famille.titre, fontSize: 28, letterSpacing: -0.5 },
  section: { fontFamily: famille.texteFort, fontSize: 13, textTransform: 'uppercase', letterSpacing: 0.6, marginTop: 6 },
  agents: { gap: 6, paddingRight: 8 },
  agent: { width: 82, alignItems: 'center', gap: 6, paddingVertical: 8, borderRadius: 18, borderWidth: 1.5 },
  nomAgent: { fontFamily: famille.texteFort, fontSize: 12, maxWidth: 76 },
  description: { fontFamily: famille.texte, fontSize: 14, lineHeight: 20 },
  vide: { fontFamily: famille.texte, fontSize: 14 },
  erreur: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  lien: { fontFamily: famille.texteFort, fontSize: 14 },
  ligne: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 16, paddingVertical: 12, paddingHorizontal: 14 },
  ligneTextes: { flex: 1, gap: 2 },
  ligneTitre: { fontFamily: famille.texteFort, fontSize: 15 },
  ligneApercu: { fontFamily: famille.texte, fontSize: 13 },
  ligneDate: { fontFamily: famille.texteMoyen, fontSize: 12 },
});
