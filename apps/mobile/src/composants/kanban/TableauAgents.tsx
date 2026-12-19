/**
 * Le tableau des tâches des agents (page « Tâches des agents » de Mbiling Web), mis en page pour
 * le téléphone comme la maquette MesTaches : puces de filtre, onglets de colonnes, cartes.
 * Colonnes, agents, tenants et tableaux viennent du serveur. Pas de glisser-déposer : on ouvre
 * une tâche pour la déplacer.
 */
import { router, useFocusEffect, type Href } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

import { useGestionSession } from '@/auth/SessionContexte';
import { t } from '@/i18n';
import { aideColonne, libelleColonne } from '@/kanban/libelles';
import {
  chargerPreferences,
  chargerTableau,
  chargerTableaux,
  couloirs,
  filtrerTableau,
  solliciterRepartiteur,
  type InfoTableau,
  type TacheKanban,
  type Tableau,
} from '@/kanban/tableau';
import { ilYa, type Traduire } from '@/tableau/activite';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

import { CarteKanban } from './CarteKanban';
import { Champ, Puce, stylesKanban } from './Elements';

/** Même rythme que l'écran « Aujourd'hui » : une lecture toutes les 20 s quand l'écran est visible. */
const INTERVALLE_MS = 20_000;

const tr: Traduire = (cle, valeurs) =>
  Object.entries(valeurs ?? {}).reduce((s, [k, v]) => s.split(`{${k}}`).join(String(v)), t(cle));

/** Le tableau choisi reste le même d'un écran à l'autre pendant la session de l'application. */
let tableauChoisi: string | null = null;

type Element = { type: 'couloir'; agent: string; n: number } | { type: 'tache'; tache: TacheKanban };

type Props = {
  /** En-tête commun de l'onglet ; reçoit les boutons du tableau (chercher, nouvelle tâche). */
  entete: (actions: ReactNode) => ReactElement;
};

export function TableauAgents({ entete }: Props) {
  const c = usePalette();
  const gestion = useGestionSession();
  const appel = useCallback((chemin: string, init?: RequestInit) => gestion.appel(chemin, init), [gestion]);

  const [slug, setSlug] = useState<string | null>(tableauChoisi);
  const [tableaux, setTableaux] = useState<InfoTableau[]>([]);
  const [prefsAppliquees, setPrefsAppliquees] = useState(false);
  const [tenant, setTenant] = useState('');
  const [archives, setArchives] = useState(false);
  const [parAgent, setParAgent] = useState(true);
  const [agent, setAgent] = useState('');
  const [recherche, setRecherche] = useState('');
  const [chercher, setChercher] = useState(false);
  const [colonne, setColonne] = useState<string | null>(null);
  const [donnees, setDonnees] = useState<Tableau | null>(null);
  const [erreur, setErreur] = useState('');
  const [message, setMessage] = useState('');
  const [sollicite, setSollicite] = useState(false);
  const enVue = useRef(false);

  // Préférences du tableau (`dashboard.kanban` de la configuration), appliquées une fois.
  useEffect(() => {
    chargerPreferences(appel, slug).then(
      (p) => {
        setTenant(p.tenantParDefaut);
        setArchives(p.archivesParDefaut);
        setParAgent(p.couloirsParAgent);
        setPrefsAppliquees(true);
      },
      () => setPrefsAppliquees(true),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const choisirTableau = (s: string) => {
    tableauChoisi = s;
    setSlug(s);
    // Les filtres d'un tableau ne valent pas pour un autre (comme le web).
    setRecherche('');
    setTenant('');
    setAgent('');
    setArchives(false);
    setDonnees(null);
    setColonne(null);
  };

  const recharger = useCallback(() => {
    if (!prefsAppliquees) return;
    chargerTableau(appel, slug, tenant, archives).then(
      (d) => {
        setDonnees(d);
        setErreur('');
      },
      (e: unknown) => setErreur(e instanceof Error ? e.message : String(e)),
    );
    chargerTableaux(appel, slug).then(
      (r) => {
        setTableaux(r.tableaux);
        // Le tableau choisi a disparu (supprimé ailleurs) : retour au tableau par défaut, comme le web.
        if (slug && slug !== 'default' && !r.tableaux.some((b) => b.slug === slug)) choisirTableau('default');
      },
      () => undefined,
    );
  }, [appel, slug, tenant, archives, prefsAppliquees]);

  useFocusEffect(
    useCallback(() => {
      enVue.current = true;
      recharger();
      const minuteur = setInterval(() => enVue.current && recharger(), INTERVALLE_MS);
      return () => {
        enVue.current = false;
        clearInterval(minuteur);
      };
    }, [recharger]),
  );


  const filtre = useMemo(() => (donnees ? filtrerTableau(donnees, { tenant, agent, recherche }) : null), [donnees, tenant, agent, recherche]);

  // Colonne affichée : celle choisie, sinon « En cours » (comme la maquette), sinon la première.
  const colonneVue = useMemo(() => {
    if (!filtre) return null;
    return (
      filtre.colonnes.find((k) => k.nom === colonne) ??
      filtre.colonnes.find((k) => k.nom === 'running') ??
      filtre.colonnes[0] ??
      null
    );
  }, [filtre, colonne]);

  const elements: Element[] = useMemo(() => {
    if (!colonneVue) return [];
    if (parAgent && colonneVue.nom === 'running') {
      return couloirs(colonneVue.taches, t('kanban.nonAssigne')).flatMap((l) => [
        { type: 'couloir' as const, agent: l.agent, n: l.taches.length },
        ...l.taches.map((tache) => ({ type: 'tache' as const, tache })),
      ]);
    }
    return colonneVue.taches.map((tache) => ({ type: 'tache' as const, tache }));
  }, [colonneVue, parAgent]);

  const courant = tableaux.find((b) => b.slug === (slug ?? '')) ?? tableaux.find((b) => b.courant);
  const filtresActifs = !!(recherche || tenant || agent || archives);

  const solliciter = () => {
    setSollicite(true);
    solliciterRepartiteur(appel, slug)
      .then(recharger, (e: unknown) => setMessage(e instanceof Error ? e.message : String(e)))
      .finally(() => setSollicite(false));
  };

  const ouvrir = (tache: TacheKanban) =>
    router.push({ pathname: '/tache/[id]', params: { id: tache.id, tableau: slug ?? '' } } as unknown as Href);

  const nouvelle = () =>
    router.push({ pathname: '/tache/nouvelle', params: { colonne: colonneVue?.nom ?? '', tableau: slug ?? '' } } as unknown as Href);

  const actions = (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('kanban.chercher')}
        accessibilityState={{ selected: chercher }}
        onPress={() => setChercher((v) => !v)}
        style={[styles.rond, { borderColor: c.bordure, backgroundColor: chercher ? c.accentDoux : c.barre }]}
      >
        <Svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke={chercher ? c.accentTexte : c.texteDiscret} strokeWidth={1.8} strokeLinecap="round">
          <Circle cx={11} cy={11} r={7} />
          <Path d="M20 20l-4-4" />
        </Svg>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('kanban.nouvelle')}
        onPress={nouvelle}
        style={[styles.rond, { backgroundColor: c.accent, borderColor: c.accent }]}
      >
        <Svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke={c.surAccent} strokeWidth={2.4} strokeLinecap="round">
          <Path d="M12 5v14M5 12h14" />
        </Svg>
      </Pressable>
    </>
  );

  const bloquees = filtre?.colonnes.find((k) => k.nom === 'blocked')?.taches.length ?? 0;

  const enTete = (
    <View style={styles.entete}>
      {entete(actions)}

      {tableaux.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={stylesKanban.rangee}>
          {tableaux.map((b) => (
            <Puce
              key={b.slug}
              libelle={`${b.icone ? `${b.icone} ` : ''}${b.nom} · ${b.total}`}
              actif={b.slug === courant?.slug}
              onPress={() => choisirTableau(b.slug)}
            />
          ))}
        </ScrollView>
      ) : null}

      {chercher ? (
        <Champ value={recherche} onChangeText={setRecherche} placeholder={t('kanban.filtrer')} autoFocus clearButtonMode="while-editing" />
      ) : null}

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={stylesKanban.rangee}>
        <Puce libelle={t('kanban.tousAgents')} actif={!agent} onPress={() => setAgent('')} />
        {(donnees?.agents ?? []).map((a) => (
          <Puce key={a} libelle={a} actif={agent === a} onPress={() => setAgent(agent === a ? '' : a)} />
        ))}
      </ScrollView>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={stylesKanban.rangee}>
        {bloquees > 0 ? (
          <Puce
            libelle={`${libelleColonne('blocked')} · ${bloquees}`}
            point={c.alerte}
            actif={colonneVue?.nom === 'blocked'}
            onPress={() => setColonne('blocked')}
          />
        ) : null}
        {(donnees?.tenants.length ?? 0) > 0 ? (
          <>
            <Puce libelle={t('kanban.tousTenants')} actif={!tenant} onPress={() => setTenant('')} />
            {donnees?.tenants.map((tn) => <Puce key={tn} libelle={tn} actif={tenant === tn} onPress={() => setTenant(tenant === tn ? '' : tn)} />)}
          </>
        ) : null}
        <Puce libelle={t('kanban.archives')} actif={archives} onPress={() => setArchives((v) => !v)} />
        {filtresActifs ? (
          <Puce
            libelle={t('kanban.effacer')}
            onPress={() => {
              setRecherche('');
              setTenant('');
              setAgent('');
              setArchives(false);
            }}
          />
        ) : null}
        <Puce libelle={t('kanban.solliciter')} onPress={solliciter} desactive={sollicite} />
      </ScrollView>

      {filtre ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          accessibilityRole="tablist"
          style={[styles.onglets, { borderColor: c.bordure, backgroundColor: c.barre }]}
          contentContainerStyle={styles.ongletsContenu}
        >
          {filtre.colonnes.map((k) => {
            const sel = k.nom === colonneVue?.nom;
            return (
              <Pressable
                key={k.nom}
                accessibilityRole="tab"
                accessibilityState={{ selected: sel }}
                onPress={() => setColonne(k.nom)}
                style={[styles.onglet, { backgroundColor: sel ? c.accent : 'transparent' }]}
              >
                <Text style={[styles.ongletTexte, { color: sel ? c.surAccent : c.texteDiscret }]}>
                  {libelleColonne(k.nom)} {k.taches.length}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {colonneVue && aideColonne(colonneVue.nom) ? (
        <Text style={[stylesKanban.discret, { color: c.texteDiscret }]}>{aideColonne(colonneVue.nom)}</Text>
      ) : null}

      {erreur ? (
        <Pressable accessibilityRole="button" onPress={recharger}>
          <Text style={[stylesKanban.corps, { color: c.danger }]}>
            {t('kanban.erreur')} {erreur} <Text style={{ color: c.accentTexte }}>{t('commun.reessayer')}</Text>
          </Text>
        </Pressable>
      ) : null}
      {message ? (
        <Pressable onPress={() => setMessage('')}>
          <Text style={[stylesKanban.corps, { color: c.alerte }]}>{message}</Text>
        </Pressable>
      ) : null}
      {!donnees && !erreur ? <ActivityIndicator color={c.accentTexte} /> : null}
    </View>
  );

  return (
    <FlatList<Element>
      style={{ backgroundColor: c.fond }}
      contentContainerStyle={styles.contenu}
      data={elements}
      keyExtractor={(e) => (e.type === 'couloir' ? `couloir:${e.agent}` : e.tache.id)}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={false} onRefresh={recharger} tintColor={c.accentTexte} />}
      ListHeaderComponent={enTete}
      ListEmptyComponent={
        donnees ? <Text style={[stylesKanban.corps, styles.vide, { color: c.texteDiscret }]}>{t('kanban.aucune')}</Text> : undefined
      }
      renderItem={({ item }) =>
        item.type === 'couloir' ? (
          <View style={styles.couloir}>
            <Text style={[styles.couloirNom, { color: c.texte }]}>{item.agent}</Text>
            <Text style={[stylesKanban.discret, { color: c.texteDiscret }]}>{item.n}</Text>
          </View>
        ) : (
          <CarteKanban tache={item.tache} quand={item.tache.creeLe ? ilYa(item.tache.creeLe, tr) : ''} onPress={() => ouvrir(item.tache)} />
        )
      }
    />
  );
}

const styles = StyleSheet.create({
  contenu: { paddingHorizontal: 18, paddingBottom: 40, gap: 10 },
  entete: { gap: 12, marginBottom: 2 },
  rond: { width: 42, height: 42, borderRadius: 21, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  onglets: { borderWidth: 1, borderRadius: 999, flexGrow: 0 },
  ongletsContenu: { padding: 4, gap: 3 },
  onglet: { height: 36, borderRadius: 999, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
  ongletTexte: { fontFamily: famille.texteGras, fontSize: 12.5 },
  vide: { textAlign: 'center', marginTop: 18 },
  couloir: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  couloirNom: { fontFamily: famille.texteGras, fontSize: 13 },
});
