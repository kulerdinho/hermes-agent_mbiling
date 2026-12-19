/**
 * « Nouvelle tâche — {colonne} » : le formulaire de création du tableau des agents du web
 * (InlineCreate) — titre, agent, priorité, compétences, espace de travail, tâche parente, mode
 * objectif — envoyé tel quel à `POST /api/plugins/kanban/tasks`.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useGestionSession } from '@/auth/SessionContexte';
import { Bouton, Champ, Libelle, Puce, Section, stylesKanban } from '@/composants/kanban/Elements';
import { t, type CleTexte } from '@/i18n';
import { libelleColonne, remplir } from '@/kanban/libelles';
import {
  chargerAgents,
  chargerTableau,
  chargerTableaux,
  corpsCreation,
  creerTache,
  ESPACES,
  formulaireVide,
  toutesLesTaches,
  type FormulaireTache,
  type TacheKanban,
} from '@/kanban/tableau';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

export default function EcranNouvelleTache() {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const gestion = useGestionSession();
  const appel = useCallback((chemin: string, init?: RequestInit) => gestion.appel(chemin, init), [gestion]);
  const params = useLocalSearchParams<{ colonne?: string; tableau?: string }>();
  const tableau = params.tableau ? String(params.tableau) : null;

  const [colonne, setColonne] = useState(params.colonne ? String(params.colonne) : '');
  const [colonnes, setColonnes] = useState<string[]>([]);
  const [taches, setTaches] = useState<TacheKanban[]>([]);
  const [agents, setAgents] = useState<string[]>([]);
  const [f, setF] = useState<FormulaireTache>(formulaireVide());
  const [parentsOuverts, setParentsOuverts] = useState(false);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState('');

  const maj = (champ: Partial<FormulaireTache>) => setF((x) => ({ ...x, ...champ }));

  useEffect(() => {
    chargerTableau(appel, tableau, '', false).then(
      (d) => {
        setColonnes(d.colonnes.map((k) => k.nom));
        setTaches(toutesLesTaches(d));
        setColonne((k) => k || d.colonnes[0]?.nom || '');
      },
      () => undefined,
    );
    chargerAgents(appel, tableau).then(setAgents, () => undefined);
    // Espace de travail par défaut du tableau (dossier configuré → conservé), comme le web.
    chargerTableaux(appel, tableau).then(
      (r) => {
        const b = r.tableaux.find((x) => x.slug === (tableau || r.courant)) ?? r.tableaux.find((x) => x.courant);
        if (b) setF((x) => ({ ...x, espace: b.espaceDefaut || 'scratch', chemin: b.dossierDefaut }));
      },
      () => undefined,
    );
  }, [appel, tableau]);

  const fermer = () => (router.canGoBack() ? router.back() : router.replace('/taches'));
  const triage = colonne === 'triage';
  const corps = corpsCreation(f, colonne);

  const creer = async () => {
    if (!corps) return;
    setEnvoi(true);
    setErreur('');
    try {
      const r = await creerTache(appel, tableau, corps);
      // Avertissement du serveur (ex. aucun répartiteur en marche) : la tâche existe quand même.
      if (r.avertissement) Alert.alert(t('kanban.nouvelle'), `${t('kanban.creeeMaisAvert')}${r.avertissement}`, [{ text: 'OK', onPress: fermer }]);
      else fermer();
    } catch (e) {
      setErreur(`${t('kanban.creationEchec')}${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setEnvoi(false);
    }
  };

  const parent = taches.find((x) => x.id === f.parent);

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.fond }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={[styles.contenu, { paddingTop: marges.top + 14, paddingBottom: marges.bottom + 30 }]} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" onPress={fermer} hitSlop={10}>
          <Text style={[styles.retour, { color: c.accentTexte }]}>‹ {t('kanban.retour')}</Text>
        </Pressable>
        <Text accessibilityRole="header" style={[styles.titre, { color: c.texte }]}>
          {remplir(t('kanban.nouvelle.titre'), { colonne: libelleColonne(colonne) })}
        </Text>

        {colonnes.length > 0 ? (
          <View style={styles.bloc}>
            <Libelle texte={t('kanban.champ.colonne')} />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={stylesKanban.rangee}>
              {colonnes.map((k) => (
                <Puce key={k} libelle={libelleColonne(k)} actif={k === colonne} onPress={() => setColonne(k)} />
              ))}
            </ScrollView>
          </View>
        ) : null}

        <Section titre={t('kanban.nouvelle')}>
          <View style={styles.bloc}>
            <Libelle texte={t('kanban.champ.titre')} />
            <Champ
              value={f.titre}
              onChangeText={(v) => maj({ titre: v })}
              placeholder={triage ? t('kanban.champ.triagePlaceholder') : t('kanban.champ.titrePlaceholder')}
              multiline
              autoFocus
              autoCapitalize="sentences"
              autoCorrect
            />
          </View>

          <View style={styles.bloc}>
            <Libelle texte={triage ? t('kanban.champ.specificateur') : t('kanban.champ.agent')} aide={t('kanban.champ.agentAide')} />
            {agents.length > 0 ? (
              <View style={stylesKanban.rangeeAEnrouler}>
                {agents.map((a) => (
                  <Puce key={a} libelle={a} actif={f.agent.trim() === a} onPress={() => maj({ agent: f.agent.trim() === a ? '' : a })} />
                ))}
              </View>
            ) : null}
            <Champ value={f.agent} onChangeText={(v) => maj({ agent: v })} placeholder={t('kanban.champ.agentPlaceholder')} />
          </View>

          <View style={styles.bloc}>
            <Libelle texte={t('kanban.priorite')} />
            <Champ value={f.priorite} onChangeText={(v) => maj({ priorite: v })} keyboardType="number-pad" style={{ width: 110 }} />
          </View>

          <View style={styles.bloc}>
            <Libelle texte={t('kanban.competences')} aide={t('kanban.champ.competencesAide')} />
            <Champ value={f.competences} onChangeText={(v) => maj({ competences: v })} placeholder={t('kanban.champ.competencesPlaceholder')} />
          </View>

          <View style={styles.bloc}>
            <Libelle texte={t('kanban.espace')} />
            <View style={stylesKanban.rangeeAEnrouler}>
              {ESPACES.map((e) => (
                <Puce key={e} libelle={t(`kanban.espace.${e}` as CleTexte)} actif={f.espace === e} onPress={() => maj({ espace: e })} />
              ))}
            </View>
            {f.espace !== 'scratch' ? (
              <Champ
                value={f.chemin}
                onChangeText={(v) => maj({ chemin: v })}
                placeholder={f.espace === 'dir' ? t('kanban.champ.cheminDossier') : t('kanban.champ.cheminFacultatif')}
              />
            ) : (
              <Text accessibilityRole="alert" style={[stylesKanban.discret, { color: c.danger }]}>
                {t('kanban.espace.alerte')}
              </Text>
            )}
          </View>

          <View style={styles.bloc}>
            <Libelle texte={t('kanban.champ.parent')} aide={t('kanban.champ.parentAide')} />
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: parentsOuverts }}
              onPress={() => setParentsOuverts((v) => !v)}
              style={[styles.choix, { borderColor: c.bordure, backgroundColor: c.barre }]}
            >
              <Text style={[stylesKanban.corps, { color: parent ? c.texte : c.texteDiscret, flex: 1 }]} numberOfLines={1}>
                {parent ? `${parent.id} — ${parent.titre.slice(0, 50)}` : t('kanban.champ.aucunParent')}
              </Text>
              <Text style={{ color: c.texteDiscret }}>{parentsOuverts ? '▴' : '▾'}</Text>
            </Pressable>
            {parentsOuverts ? (
              <View style={[styles.liste, { borderColor: c.bordure }]}>
                {[{ id: '', libelle: t('kanban.champ.aucunParent') }, ...taches.map((x) => ({ id: x.id, libelle: `${x.id} — ${x.titre.slice(0, 50)}` }))].map((o) => (
                  <Pressable
                    key={o.id || '-'}
                    accessibilityRole="button"
                    accessibilityState={{ selected: f.parent === o.id }}
                    onPress={() => {
                      maj({ parent: o.id });
                      setParentsOuverts(false);
                    }}
                    style={[styles.option, { backgroundColor: f.parent === o.id ? c.accentDoux : 'transparent' }]}
                  >
                    <Text style={[stylesKanban.corps, { color: c.texte }]} numberOfLines={1}>
                      {o.libelle}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>

          <View style={styles.bloc}>
            <View style={styles.ligne}>
              <View style={{ flex: 1 }}>
                <Libelle texte={t('kanban.modeObjectif')} />
                <Text style={[stylesKanban.discret, { color: c.texteDiscret }]}>{t('kanban.champ.modeObjectifAide')}</Text>
              </View>
              <Switch
                {...({ activeThumbColor: c.surface } as object)}
                value={f.modeObjectif}
                onValueChange={(v) => maj({ modeObjectif: v })}
                trackColor={{ true: c.accent, false: c.surfaceHaute }}
                thumbColor={c.surface}
              />
            </View>
            {f.modeObjectif ? (
              <Champ value={f.toursMax} onChangeText={(v) => maj({ toursMax: v })} keyboardType="number-pad" placeholder={t('kanban.champ.toursMax')} />
            ) : null}
          </View>
        </Section>

        {erreur ? <Text style={[stylesKanban.corps, { color: c.danger }]}>{erreur}</Text> : null}

        <View style={styles.actions}>
          <Bouton libelle={t('kanban.annuler')} onPress={fermer} />
          <Bouton libelle={t('kanban.creer')} onPress={() => void creer()} principal occupe={envoi} desactive={!corps} />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  contenu: { paddingHorizontal: 18, gap: 14 },
  retour: { fontFamily: famille.texteGras, fontSize: 15 },
  titre: { fontFamily: famille.titre, fontSize: 24, letterSpacing: -0.5 },
  bloc: { gap: 8 },
  ligne: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  choix: { minHeight: 48, borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 8 },
  liste: { borderWidth: 1, borderRadius: 14, overflow: 'hidden' },
  option: { paddingHorizontal: 14, paddingVertical: 11 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10 },
});
