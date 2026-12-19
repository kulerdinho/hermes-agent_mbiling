/**
 * Détail d'une tâche du tableau des agents : le tiroir de la page « Tâches des agents » du web
 * (TaskDrawer / TaskDetail), sur un écran. Mêmes champs, mêmes actions de statut, mêmes
 * confirmations, mêmes routes (`GET` et `PATCH /tasks/{id}`, `POST /tasks/{id}/comments`).
 * Sans glisser-déposer, « Déplacer vers » propose les déplacements permis par le serveur.
 */
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useGestionSession } from '@/auth/SessionContexte';
import { AvatarAgent } from '@/composants/AvatarAgent';
import { useDeplacement } from '@/composants/kanban/Deplacement';
import { Bouton, Champ, Libelle, LigneMeta, PastilleStatut, Puce, Section, stylesKanban } from '@/composants/kanban/Elements';
import { t, type CleTexte } from '@/i18n';
import { libelleColonne, remplir } from '@/kanban/libelles';
import {
  actionsStatut,
  chargerAgents,
  chargerDetail,
  chargerWorkflow,
  commenter,
  corpsAgent,
  corpsCommentaire,
  corpsDescription,
  corpsPriorite,
  corpsTitre,
  deplacementsPermis,
  derniersEvenements,
  modifierTache,
  resultatFinal,
  sansAgentAssigne,
  type CorpsModification,
  type DetailTache,
  type Workflow,
} from '@/kanban/tableau';
import { ilYa, type Traduire } from '@/tableau/activite';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

const tr: Traduire = (cle, valeurs) =>
  Object.entries(valeurs ?? {}).reduce((s, [k, v]) => s.split(`{${k}}`).join(String(v)), t(cle));

type Edition = 'titre' | 'agent' | 'priorite' | 'description' | null;

export default function EcranTacheKanban() {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const gestion = useGestionSession();
  const appel = useCallback((chemin: string, init?: RequestInit) => gestion.appel(chemin, init), [gestion]);
  const params = useLocalSearchParams<{ id: string; tableau?: string }>();
  const id = String(params.id ?? '');
  const tableau = params.tableau ? String(params.tableau) : null;

  const [detail, setDetail] = useState<DetailTache | null>(null);
  const [erreur, setErreur] = useState('');
  const [erreurAction, setErreurAction] = useState('');
  const [workflow, setWorkflow] = useState<Workflow | null>(null);
  const [agents, setAgents] = useState<string[]>([]);
  const [edition, setEdition] = useState<Edition>(null);
  const [valeur, setValeur] = useState('');
  const [occupe, setOccupe] = useState(false);
  const [commentaire, setCommentaire] = useState('');
  const { demander, fenetre } = useDeplacement();

  const charger = useCallback(() => {
    chargerDetail(appel, id, tableau).then(
      (d) => {
        setDetail(d);
        setErreur('');
        setErreurAction('');
      },
      (e: unknown) => setErreur(e instanceof Error ? e.message : String(e)),
    );
  }, [appel, id, tableau]);

  useFocusEffect(charger);

  useEffect(() => {
    chargerWorkflow(appel).then(setWorkflow, () => setWorkflow(null));
    chargerAgents(appel, tableau).then(setAgents, () => setAgents([]));
  }, [appel, tableau]);

  const fermer = () => (router.canGoBack() ? router.back() : router.replace('/taches'));

  /** PATCH, puis on relit la tâche ; l'erreur du serveur (ex. 409) s'affiche près des actions. */
  const appliquer = async (corps: CorpsModification): Promise<boolean> => {
    setErreurAction('');
    setOccupe(true);
    try {
      await modifierTache(appel, id, tableau, corps);
      charger();
      return true;
    } catch (e) {
      setErreurAction(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setOccupe(false);
    }
  };

  const editer = (champ: Edition, initial: string) => {
    setEdition(champ);
    setValeur(initial);
  };

  const enregistrer = async () => {
    const corps =
      edition === 'titre'
        ? corpsTitre(valeur)
        : edition === 'agent'
          ? corpsAgent(valeur)
          : edition === 'priorite'
            ? corpsPriorite(valeur)
            : edition === 'description'
              ? corpsDescription(valeur)
              : null;
    if (!corps) return;
    if (await appliquer(corps)) setEdition(null);
  };

  const envoyerCommentaire = async () => {
    const corps = corpsCommentaire(commentaire);
    if (!corps) return;
    try {
      await commenter(appel, id, tableau, corps);
      setCommentaire('');
      charger();
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    }
  };

  const ouvrirTache = (autre: string) =>
    router.push({ pathname: '/tache/[id]', params: { id: autre, tableau: tableau ?? '' } } as unknown as Href);

  const tache = detail?.tache;
  const titreLie = (lid: string) => detail?.liees.find((l) => l.id === lid)?.titre;

  const boutonsEdition = (
    <View style={styles.rangee}>
      <Bouton libelle={t('kanban.enregistrer')} onPress={() => void enregistrer()} principal occupe={occupe} />
      <Bouton libelle={t('kanban.annuler')} onPress={() => setEdition(null)} />
    </View>
  );

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.fond }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[styles.barre, { paddingTop: marges.top + 10, borderColor: c.bordure }]}>
        <Pressable accessibilityRole="button" onPress={fermer} hitSlop={10}>
          <Text style={[styles.retour, { color: c.accentTexte }]}>‹ {t('kanban.retour')}</Text>
        </Pressable>
        <Text style={[stylesKanban.discret, { color: c.texteDiscret }]} selectable>
          {id}
        </Text>
      </View>

      <ScrollView contentContainerStyle={[styles.contenu, { paddingBottom: 24 }]} keyboardShouldPersistTaps="handled">
        {erreur ? (
          <Pressable accessibilityRole="button" onPress={charger}>
            <Text style={[stylesKanban.corps, { color: c.danger }]}>
              {t('kanban.erreurDetail')} {erreur} <Text style={{ color: c.accentTexte }}>{t('commun.reessayer')}</Text>
            </Text>
          </Pressable>
        ) : null}
        {!detail && !erreur ? <ActivityIndicator color={c.accentTexte} /> : null}

        {tache && detail ? (
          <>
            {/* Titre : touchez pour le modifier, comme sur le web. */}
            {edition === 'titre' ? (
              <View style={styles.bloc}>
                <Champ value={valeur} onChangeText={setValeur} autoFocus autoCapitalize="sentences" />
                {boutonsEdition}
              </View>
            ) : (
              <Pressable accessibilityRole="button" accessibilityHint={t('kanban.modifier')} onPress={() => editer('titre', tache.titre)}>
                <Text accessibilityRole="header" style={[styles.titre, { color: c.texte }]}>
                  {tache.titre || t('kanban.sansTitre')}
                </Text>
              </Pressable>
            )}
            <View style={styles.rangee}>
              <PastilleStatut statut={tache.statut} libelle={libelleColonne(tache.statut)} />
              {sansAgentAssigne(tache) ? <Text style={[stylesKanban.discret, { color: c.alerte }]}>{t('kanban.sansAgentAide')}</Text> : null}
            </View>

            <Section titre={t('kanban.statut')}>
              <View style={stylesKanban.rangeeAEnrouler}>
                {actionsStatut(tache.statut).map((a) => (
                  <Bouton
                    key={a.cle}
                    libelle={t(`kanban.action.${a.cle}` as CleTexte)}
                    desactive={!a.actif || occupe}
                    danger={a.cle === 'archiver'}
                    principal={a.cle === 'terminer' && a.actif}
                    onPress={() => demander(a.statut, (corps) => appliquer(corps).then(() => undefined))}
                  />
                ))}
              </View>
              {deplacementsPermis(workflow, tache.statut).length > 0 ? (
                <>
                  <Libelle texte={t('kanban.deplacerVers')} />
                  <View style={stylesKanban.rangeeAEnrouler}>
                    {deplacementsPermis(workflow, tache.statut).map((s) => (
                      <Puce
                        key={s}
                        libelle={libelleColonne(s, workflow?.colonnes.find((k) => k.cle === s)?.libelle)}
                        desactive={occupe}
                        onPress={() => demander(s, (corps) => appliquer(corps).then(() => undefined))}
                      />
                    ))}
                  </View>
                </>
              ) : null}
              {erreurAction ? <Text style={[stylesKanban.corps, { color: c.danger }]}>{erreurAction}</Text> : null}
            </Section>

            <Section titre={t('kanban.agent')}>
              {edition === 'agent' ? (
                <View style={styles.bloc}>
                  <View style={stylesKanban.rangeeAEnrouler}>
                    {agents.map((a) => (
                      <Puce key={a} libelle={a} actif={valeur.trim() === a} onPress={() => setValeur(valeur.trim() === a ? '' : a)} />
                    ))}
                  </View>
                  <Champ value={valeur} onChangeText={setValeur} placeholder={t('kanban.videDesassigner')} />
                  {boutonsEdition}
                </View>
              ) : (
                <Pressable accessibilityRole="button" accessibilityHint={t('kanban.modifier')} onPress={() => editer('agent', tache.agent)} style={styles.agent}>
                  {tache.agent ? <AvatarAgent nom={tache.agent} cle={tache.agent} taille={30} /> : null}
                  <Text style={[styles.agentNom, { color: tache.agent ? c.texte : c.texteDiscret }]}>{tache.agent || t('kanban.nonAssigne')}</Text>
                  <Text style={[stylesKanban.discret, { color: c.accentTexte }]}>{t('kanban.modifier')}</Text>
                </Pressable>
              )}
            </Section>

            <Section titre={t('kanban.tableau')}>
              {edition === 'priorite' ? (
                <View style={styles.bloc}>
                  <Libelle texte={t('kanban.priorite')} />
                  <Champ value={valeur} onChangeText={setValeur} keyboardType="number-pad" autoFocus />
                  {boutonsEdition}
                </View>
              ) : (
                <LigneMeta libelle={t('kanban.priorite')} valeur={String(tache.priorite)} onPress={() => editer('priorite', String(tache.priorite || 0))} />
              )}
              {tache.tenant ? <LigneMeta libelle={t('kanban.tenant')} valeur={tache.tenant} /> : null}
              <LigneMeta libelle={t('kanban.espace')} valeur={`${tache.espaceType}${tache.espaceChemin ? `: ${tache.espaceChemin}` : ''}`} />
              {tache.competences.length > 0 ? <LigneMeta libelle={t('kanban.competences')} valeur={tache.competences.join(', ')} /> : null}
              {tache.modeObjectif ? (
                <LigneMeta
                  libelle={t('kanban.modeObjectif')}
                  valeur={tache.toursMax ? remplir(t('kanban.modeObjectifTours'), { n: tache.toursMax }) : t('kanban.modeObjectifActif')}
                />
              ) : null}
              {tache.creePar ? <LigneMeta libelle={t('kanban.creePar')} valeur={tache.creePar} /> : null}
            </Section>

            <Section
              titre={t('kanban.description')}
              droite={
                edition === 'description' ? null : (
                  <Pressable accessibilityRole="button" onPress={() => editer('description', tache.corps)} hitSlop={8}>
                    <Text style={[stylesKanban.discret, { color: c.accentTexte }]}>{t('kanban.modifier')}</Text>
                  </Pressable>
                )
              }
            >
              {edition === 'description' ? (
                <View style={styles.bloc}>
                  <Champ value={valeur} onChangeText={setValeur} multiline autoCapitalize="sentences" style={{ minHeight: 160 }} />
                  {boutonsEdition}
                </View>
              ) : tache.corps ? (
                <Text style={[stylesKanban.corps, { color: c.texte }]} selectable>
                  {tache.corps}
                </Text>
              ) : (
                <Text style={[stylesKanban.discret, { color: c.texteDiscret, fontStyle: 'italic' }]}>{t('kanban.aucuneDescription')}</Text>
              )}
            </Section>

            {detail.parents.length + detail.enfants.length > 0 ? (
              <Section titre={t('kanban.dependances')}>
                {(
                  [
                    ['kanban.parents', detail.parents],
                    ['kanban.enfants', detail.enfants],
                  ] as [CleTexte, string[]][]
                ).map(([cle, ids]) => (
                  <View key={cle} style={styles.bloc}>
                    <Libelle texte={t(cle)} />
                    {ids.length === 0 ? (
                      <Text style={[stylesKanban.discret, { color: c.texteDiscret }]}>{t('kanban.aucun')}</Text>
                    ) : (
                      ids.map((lid) => (
                        <Pressable key={lid} accessibilityRole="button" onPress={() => ouvrirTache(lid)}>
                          <Text style={[stylesKanban.corps, { color: c.accentTexte }]}>
                            {lid}
                            {titreLie(lid) ? ` — ${titreLie(lid)}` : ''}
                          </Text>
                        </Pressable>
                      ))
                    )}
                  </View>
                ))}
              </Section>
            ) : null}

            <BlocResultat detail={detail} />

            {detail.resultatsEnfants.length > 0 ? (
              <Section titre={`${t('kanban.resultatsEnfants')} (${detail.resultatsEnfants.length})`}>
                {detail.resultatsEnfants.map((e) => (
                  <View key={e.id} style={[styles.ligneListe, { borderColor: c.bordure }]}>
                    <View style={styles.rangee}>
                      <Text style={[styles.gras, { color: c.texte, flex: 1 }]} numberOfLines={2}>
                        {e.id} · {e.titre || t('kanban.sansTitre')}
                      </Text>
                      <PastilleStatut statut={e.statut} libelle={libelleColonne(e.statut)} />
                    </View>
                    <Text style={[stylesKanban.corps, { color: e.resultat ? c.texte : c.texteDiscret }]} selectable>
                      {e.resultat || t('kanban.pasResultatEnfant')}
                    </Text>
                    <Pressable accessibilityRole="button" onPress={() => ouvrirTache(e.id)}>
                      <Text style={[stylesKanban.discret, { color: c.accentTexte }]}>{t('kanban.ouvrir')}</Text>
                    </Pressable>
                  </View>
                ))}
              </Section>
            ) : null}

            <Section titre={`${t('kanban.commentaires')} (${detail.commentaires.length})`}>
              {detail.commentaires.length === 0 ? (
                <Text style={[stylesKanban.discret, { color: c.texteDiscret }]}>{t('kanban.aucunCommentaire')}</Text>
              ) : (
                detail.commentaires.map((m) => (
                  <View key={m.id} style={[styles.ligneListe, { borderColor: c.bordure }]}>
                    <View style={styles.rangee}>
                      <Text style={[styles.gras, { color: c.texte }]}>{m.auteur || t('kanban.anonyme')}</Text>
                      <Text style={[stylesKanban.discret, { color: c.texteDiscret }]}>{ilYa(m.creeLe, tr)}</Text>
                    </View>
                    <Text style={[stylesKanban.corps, { color: c.texte }]} selectable>
                      {m.corps}
                    </Text>
                  </View>
                ))
              )}
            </Section>

            <Section titre={`${t('kanban.evenements')} (${detail.evenements.length})`}>
              {derniersEvenements(detail).map((e) => (
                <View key={e.id} style={styles.evenement}>
                  <View style={styles.rangee}>
                    <Text style={[styles.gras, { color: c.texte }]}>{e.type}</Text>
                    <Text style={[stylesKanban.discret, { color: c.texteDiscret }]}>{ilYa(e.creeLe, tr)}</Text>
                  </View>
                  {e.contenu ? (
                    <Text style={[styles.code, { color: c.texteDiscret }]} numberOfLines={3}>
                      {e.contenu}
                    </Text>
                  ) : null}
                </View>
              ))}
            </Section>

            {detail.executions.length > 0 ? (
              <Section titre={t('kanban.executions')}>
                {detail.executions.map((r) => (
                  <View key={r.id} style={[styles.ligneListe, { borderColor: c.bordure }]}>
                    <View style={styles.rangee}>
                      <Text style={[styles.gras, { color: c.texte }]}>{r.agent || '—'}</Text>
                      <Text style={[stylesKanban.discret, { color: c.texteDiscret }]}>
                        {r.issue || r.statut} · {ilYa(r.debut, tr)}
                      </Text>
                    </View>
                    {r.resume ? (
                      <Text style={[stylesKanban.corps, { color: c.texte }]} numberOfLines={6}>
                        {r.resume}
                      </Text>
                    ) : null}
                  </View>
                ))}
              </Section>
            ) : null}
          </>
        ) : null}
      </ScrollView>

      {tache ? (
        <View style={[styles.pied, { paddingBottom: marges.bottom + 10, borderColor: c.bordure, backgroundColor: c.barre }]}>
          <Text style={[stylesKanban.discret, { color: c.texteDiscret }]}>ⓘ {t('kanban.commentaireAide')}</Text>
          <View style={styles.rangee}>
            <Champ
              value={commentaire}
              onChangeText={setCommentaire}
              placeholder={t('kanban.ajouterCommentaire')}
              autoCapitalize="sentences"
              autoCorrect
              returnKeyType="send"
              onSubmitEditing={() => void envoyerCommentaire()}
              style={{ flex: 1 }}
            />
            <Bouton libelle={t('kanban.commenter')} onPress={() => void envoyerCommentaire()} desactive={!commentaire.trim()} principal />
          </View>
        </View>
      ) : null}
      {fenetre}
    </KeyboardAvoidingView>
  );
}

/** Résultat : `result`, sinon le résumé de la dernière exécution ; notes du web pour une tâche finie sans résultat. */
function BlocResultat({ detail }: { detail: DetailTache }) {
  const c = usePalette();
  const tache = detail.tache;
  const final = resultatFinal(tache);
  if (final) {
    return (
      <Section titre={final.deResume ? t('kanban.resultatFinal') : t('kanban.resultat')}>
        <Text style={[stylesKanban.corps, { color: c.texte }]} selectable>
          {final.texte}
        </Text>
      </Section>
    );
  }
  if (tache.statut !== 'done') return null;
  return (
    <Section titre={t('kanban.resultat')}>
      <Text style={[stylesKanban.discret, { color: c.texteDiscret }]}>
        {detail.enfants.length > 0 ? t('kanban.sansResultatParent') : t('kanban.sansResultat')}
      </Text>
    </Section>
  );
}

const styles = StyleSheet.create({
  barre: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, paddingBottom: 10, borderBottomWidth: 1 },
  retour: { fontFamily: famille.texteGras, fontSize: 15 },
  contenu: { padding: 18, gap: 12 },
  titre: { fontFamily: famille.titre, fontSize: 24, letterSpacing: -0.5, lineHeight: 30 },
  rangee: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  bloc: { gap: 8 },
  agent: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  agentNom: { flex: 1, fontFamily: famille.texteFort, fontSize: 15 },
  gras: { fontFamily: famille.texteFort, fontSize: 13.5 },
  ligneListe: { borderTopWidth: 1, paddingTop: 8, gap: 4 },
  evenement: { gap: 2 },
  code: { fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 11.5 },
  pied: { borderTopWidth: 1, paddingHorizontal: 14, paddingTop: 8, gap: 6 },
});
