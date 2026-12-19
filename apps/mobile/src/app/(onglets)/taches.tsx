import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState, type ReactNode } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useGestionSession } from '@/auth/SessionContexte';
import {
  agirSurTache,
  chargerExecutions,
  chargerTaches,
  planificationLisible,
  type ActionTache,
  type EtatTache,
  type Execution,
  type Tache,
} from '@/cloud/taches';
import { dateCourte } from '@/discussion/libelles';
import { t } from '@/i18n';
import { TableauAgents } from '@/composants/kanban/TableauAgents';
import { Marque } from '@/composants/Marque';
import type { CleTexte } from '@/i18n/fr';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

const LIBELLES_ETAT: Record<EtatTache, CleTexte> = {
  active: 'taches.etatActive',
  pause: 'taches.etatPause',
  echec: 'taches.etatEchec',
  terminee: 'taches.etatTerminee',
  en_cours: 'taches.etatEnCours',
};

type Mode = 'tableau' | 'planifiees';

/**
 * L'onglet Tâches : le tableau des tâches des agents (kanban, comme « Tâches des agents » du web)
 * et, à côté, les tâches planifiées (`/api/cron`).
 */
export default function EcranTaches() {
  const [mode, setMode] = useState<Mode>('tableau');
  const entete = (actions: ReactNode) => <EnteteTaches mode={mode} onMode={setMode} actions={actions} />;
  return mode === 'tableau' ? <TableauAgents entete={entete} /> : <ListePlanifiees entete={entete(null)} />;
}

function EnteteTaches({ mode, onMode, actions }: { mode: Mode; onMode(m: Mode): void; actions: ReactNode }) {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const modes: [Mode, string][] = [
    ['tableau', t('kanban.onglet.tableau')],
    ['planifiees', t('kanban.onglet.planifiees')],
  ];
  return (
    <View style={[styles.entete, { paddingTop: marges.top + 14 }]}>
      <View style={styles.barreHaut}>
        <Marque />
        <View style={{ flex: 1 }} />
        {actions}
      </View>
      <Text accessibilityRole="header" style={[styles.titre, { color: c.texte }]}>
        {t('taches.titre')}
      </Text>
      <View accessibilityRole="tablist" style={[styles.modes, { borderColor: c.bordure, backgroundColor: c.barre }]}>
        {modes.map(([m, libelle]) => {
          const sel = m === mode;
          return (
            <Pressable
              key={m}
              accessibilityRole="tab"
              accessibilityState={{ selected: sel }}
              onPress={() => onMode(m)}
              style={[styles.modeBouton, { backgroundColor: sel ? c.accent : 'transparent' }]}
            >
              <Text style={[styles.modeTexte, { color: sel ? c.surAccent : c.texteDiscret }]}>{libelle}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={[styles.aide, { color: c.texteDiscret }]}>{mode === 'tableau' ? t('kanban.intro') : t('taches.intro')}</Text>
    </View>
  );
}

/** Ce que les agents font seuls : tâches planifiées, et le résultat de chaque exécution. */
function ListePlanifiees({ entete }: { entete: ReactNode }) {
  const c = usePalette();
  const gestion = useGestionSession();
  const appel = useCallback((chemin: string, init?: RequestInit) => gestion.appel(chemin, init), [gestion]);
  const [taches, setTaches] = useState<Tache[] | null>(null);
  const [erreur, setErreur] = useState(false);
  const [ouverte, setOuverte] = useState<string | null>(null);

  const recharger = useCallback(() => {
    chargerTaches(appel).then(
      (liste) => {
        setTaches(liste);
        setErreur(false);
      },
      () => setErreur(true),
    );
  }, [appel]);

  // À chaque retour sur l'onglet : un résultat a pu arriver entre-temps.
  useFocusEffect(recharger);

  return (
    <FlatList<Tache>
      style={{ backgroundColor: c.fond }}
      contentContainerStyle={styles.contenu}
      data={taches ?? []}
      keyExtractor={(j) => `${j.profil}:${j.id}`}
      refreshControl={<RefreshControl refreshing={false} onRefresh={recharger} tintColor={c.accentTexte} />}
      ListHeaderComponent={
        <View style={styles.entete}>
          {entete}
          {erreur ? (
            <Pressable accessibilityRole="button" onPress={recharger}>
              <Text style={[styles.aide, { color: c.danger }]}>
                {t('taches.erreur')} <Text style={{ color: c.accentTexte }}>{t('commun.reessayer')}</Text>
              </Text>
            </Pressable>
          ) : null}
          {!taches && !erreur ? <ActivityIndicator color={c.accentTexte} /> : null}
        </View>
      }
      ListEmptyComponent={taches ? <Text style={[styles.aide, { color: c.texteDiscret }]}>{t('taches.aucune')}</Text> : undefined}
      renderItem={({ item }) => (
        <CarteTache
          tache={item}
          ouverte={ouverte === `${item.profil}:${item.id}`}
          onBasculer={() => setOuverte((o) => (o === `${item.profil}:${item.id}` ? null : `${item.profil}:${item.id}`))}
          appel={appel}
          onChange={recharger}
        />
      )}
    />
  );
}

type PropsCarte = {
  tache: Tache;
  ouverte: boolean;
  onBasculer(): void;
  appel: (chemin: string, init?: RequestInit) => Promise<Response>;
  onChange(): void;
};

function CarteTache({ tache, ouverte, onBasculer, appel, onChange }: PropsCarte) {
  const c = usePalette();
  const [executions, setExecutions] = useState<Execution[] | null>(null);
  const [occupe, setOccupe] = useState<ActionTache | null>(null);
  const [message, setMessage] = useState('');

  const couleurEtat = tache.etat === 'echec' ? c.danger : tache.etat === 'pause' || tache.etat === 'terminee' ? c.texteDiscret : c.succes;

  const basculer = () => {
    if (!ouverte && executions === null) {
      chargerExecutions(appel, tache).then(setExecutions, () => setExecutions([]));
    }
    onBasculer();
  };

  const agir = async (action: ActionTache) => {
    setOccupe(action);
    setMessage('');
    try {
      await agirSurTache(appel, tache, action);
      setMessage(action === 'trigger' ? t('taches.lancee') : '');
      onChange();
    } catch {
      setMessage(t('taches.actionEchec'));
    } finally {
      setOccupe(null);
    }
  };

  const ouvrirExecution = (e: Execution) => {
    if (!e.conversation) return;
    router.push({ pathname: '/discussion/[profil]/[session]', params: { profil: tache.profil, session: e.id } });
  };

  return (
    <View style={[styles.carte, { backgroundColor: c.surface, borderColor: c.bordure }]}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: ouverte }} onPress={basculer} style={styles.ligne}>
        <View style={styles.textes}>
          <Text numberOfLines={2} style={[styles.nom, { color: c.texte }]}>
            {tache.nom}
          </Text>
          <Text numberOfLines={1} style={[styles.detail, { color: c.texteDiscret }]}>
            {planificationLisible(tache.planification)}
            {tache.prochaine && tache.etat === 'active' ? ` · ${t('taches.prochaine')} ${dateCourte(tache.prochaine)}` : ''}
          </Text>
        </View>
        <Text style={[styles.etat, { color: couleurEtat }]}>{t(LIBELLES_ETAT[tache.etat])}</Text>
      </Pressable>

      {ouverte ? (
        <View style={styles.details}>
          {tache.erreur && tache.etat === 'echec' ? <Text style={[styles.detail, { color: c.danger }]}>{tache.erreur}</Text> : null}
          <View style={styles.actions}>
            <Bouton libelle={t('taches.lancer')} occupe={occupe === 'trigger'} onPress={() => void agir('trigger')} principal />
            {tache.etat === 'pause' ? (
              <Bouton libelle={t('taches.reprendre')} occupe={occupe === 'resume'} onPress={() => void agir('resume')} />
            ) : tache.etat !== 'terminee' ? (
              <Bouton libelle={t('taches.pause')} occupe={occupe === 'pause'} onPress={() => void agir('pause')} />
            ) : null}
          </View>
          {message ? <Text style={[styles.detail, { color: c.texteDiscret }]}>{message}</Text> : null}

          <Text style={[styles.section, { color: c.texteDiscret }]}>{t('taches.resultats')}</Text>
          {executions === null ? (
            <ActivityIndicator color={c.accentTexte} />
          ) : executions.length === 0 ? (
            <Text style={[styles.detail, { color: c.texteDiscret }]}>{t('taches.aucunResultat')}</Text>
          ) : (
            executions.map((e) => (
              <Pressable
                key={e.id}
                accessibilityRole={e.conversation ? 'button' : undefined}
                disabled={!e.conversation}
                onPress={() => ouvrirExecution(e)}
                style={({ pressed }) => [styles.execution, { borderColor: c.bordure, opacity: pressed ? 0.8 : 1 }]}
              >
                <Text numberOfLines={1} style={[styles.executionTitre, { color: c.texte }]}>
                  {e.titre || e.apercu || t('taches.execution')}
                </Text>
                <Text style={[styles.detail, { color: c.texteDiscret }]}>{dateCourte(e.debut)}</Text>
              </Pressable>
            ))
          )}
        </View>
      ) : null}
    </View>
  );
}

function Bouton({ libelle, occupe, onPress, principal }: { libelle: string; occupe: boolean; onPress(): void; principal?: boolean }) {
  const c = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={occupe}
      onPress={onPress}
      style={({ pressed }) => [
        styles.bouton,
        principal ? { backgroundColor: c.accent } : { borderColor: c.bordure, borderWidth: 1 },
        { opacity: pressed || occupe ? 0.7 : 1 },
      ]}
    >
      {occupe ? (
        <ActivityIndicator color={principal ? c.surAccent : c.accentTexte} />
      ) : (
        <Text style={[styles.boutonTexte, { color: principal ? c.surAccent : c.texte }]}>{libelle}</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  contenu: { paddingHorizontal: 18, paddingBottom: 40, gap: 10 },
  entete: { gap: 12, marginBottom: 6 },
  barreHaut: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  modes: { flexDirection: 'row', borderWidth: 1, borderRadius: 999, padding: 4, gap: 3 },
  modeBouton: { flex: 1, height: 36, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  modeTexte: { fontFamily: famille.texteGras, fontSize: 13 },
  titre: { fontFamily: famille.titre, fontSize: 26, letterSpacing: -0.6 },
  aide: { fontFamily: famille.texte, fontSize: 14, lineHeight: 20 },
  carte: { borderWidth: 1, borderRadius: 16, paddingVertical: 12, paddingHorizontal: 14, gap: 10 },
  ligne: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  textes: { flex: 1, gap: 3 },
  nom: { fontFamily: famille.texteFort, fontSize: 15 },
  detail: { fontFamily: famille.texte, fontSize: 13 },
  etat: { fontFamily: famille.texteFort, fontSize: 12 },
  details: { gap: 10 },
  actions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  bouton: { borderRadius: 12, paddingVertical: 9, paddingHorizontal: 14, minWidth: 90, alignItems: 'center' },
  boutonTexte: { fontFamily: famille.texteFort, fontSize: 14 },
  section: { fontFamily: famille.texteFort, fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.6, marginTop: 4 },
  execution: { flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: 1, paddingTop: 9 },
  executionTitre: { flex: 1, fontFamily: famille.texteMoyen, fontSize: 14 },
});
