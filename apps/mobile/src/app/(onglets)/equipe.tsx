/**
 * Mon équipe : les agents de l'organisation, comme la page Agents de Mbiling Web. Organigramme par
 * défaut (on y voit les agents proposés et « + »), ou liste. Toucher un agent ouvre sa page ; « + »
 * ajoute un agent (nom et rôle) dans l'équipe d'un responsable.
 */
import { router, useFocusEffect, type Href } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { adresseAgent, adresseNouvelAgent, chargerEquipe, chargerProfils, type Equipe, type Profil } from '@/agents/equipe';
import { useGestionSession } from '@/auth/SessionContexte';
import { BoutonOr, Puce } from '@/composants/agents/Elements';
import { CarteAgent, Organigramme } from '@/composants/agents/Organigramme';
import { Marque } from '@/composants/Marque';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

type Vue = 'orga' | 'liste';
/** Le choix Organigramme / Liste est retenu le temps que l'application est ouverte. */
let vueRetenue: Vue = 'orga';

const ESSAIS_MAX = 6;

function ouvrirAgent(agent: string) {
  router.push(adresseAgent(agent) as Href);
}

function nouvelAgent(responsable: string, nom?: string, role?: string) {
  router.push(adresseNouvelAgent(responsable, nom, role) as Href);
}

export default function EcranEquipe() {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const gestion = useGestionSession();
  const appel = useCallback((chemin: string, init?: RequestInit) => gestion.appel(chemin, init), [gestion]);

  const [equipe, setEquipe] = useState<Equipe | null>(null);
  const [profils, setProfils] = useState<Profil[] | null>(null);
  const [echec, setEchec] = useState<string | null>(null);
  const [vue, setVue] = useState<Vue>(vueRetenue);
  const [epuise, setEpuise] = useState(false);
  const essais = useRef(0);
  const relancer = useRef<() => void>(() => undefined);
  const minuteur = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Une liste qui n'a pas pu être lue n'est pas une liste vide : pendant que l'espace redémarre,
  // l'appel échoue quelques secondes. On réessaie seul, et on le dit (comme le web).
  const charger = useCallback(() => {
    if (minuteur.current) clearTimeout(minuteur.current);
    minuteur.current = null;
    chargerEquipe(appel).then(setEquipe, () => setEquipe(null));
    chargerProfils(appel).then(
      (p) => {
        essais.current = 0;
        setEchec(null);
        setEpuise(false);
        setProfils(p);
      },
      (e: unknown) => {
        essais.current += 1;
        setEchec(e instanceof Error ? e.message : String(e));
        setProfils((avant) => avant ?? []);
        setEpuise(essais.current > ESSAIS_MAX);
        if (essais.current <= ESSAIS_MAX) minuteur.current = setTimeout(() => relancer.current(), Math.min(2000 * essais.current, 10000));
      },
    );
  }, [appel]);

  useEffect(() => {
    relancer.current = charger;
  }, [charger]);

  useFocusEffect(charger);
  useEffect(
    () => () => {
      if (minuteur.current) clearTimeout(minuteur.current);
    },
    [],
  );

  const choisirVue = (v: Vue) => {
    vueRetenue = v;
    setVue(v);
  };

  const principal = equipe?.principal ?? 'default';
  const chargement = profils === null;
  const liste = profils ?? [];
  const membreDe = (nom: string) => equipe?.agents.find((a) => a.agent === nom);

  return (
    <ScrollView
      style={{ backgroundColor: c.fond }}
      contentContainerStyle={[styles.contenu, { paddingTop: marges.top + 16 }]}
      refreshControl={
        <RefreshControl
          refreshing={false}
          onRefresh={() => {
            essais.current = 0;
            charger();
          }}
          tintColor={c.accentTexte}
        />
      }
    >
      <View style={styles.entete}>
        <View style={styles.titres}>
          <Marque />
          <Text accessibilityRole="header" style={[styles.titre, { color: c.texte }]}>
            {t('equipe.titre')}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('agents.ajouterAgent')}
          onPress={() => nouvelAgent(principal)}
          style={({ pressed }) => [styles.plus, { backgroundColor: c.accent, opacity: pressed ? 0.85 : 1 }]}
        >
          <Text style={[styles.textePlus, { color: c.surAccent }]}>+</Text>
        </Pressable>
      </View>

      {equipe ? (
        <View style={styles.vues} accessibilityRole="tablist">
          <Puce libelle={t('agents.vueOrganigramme')} choisie={vue === 'orga'} onPress={() => choisirVue('orga')} />
          <Puce libelle={t('agents.vueListe')} choisie={vue === 'liste'} onPress={() => choisirVue('liste')} />
        </View>
      ) : null}

      {chargement ? <ActivityIndicator color={c.accentTexte} style={styles.attente} /> : null}

      {!chargement && liste.length === 0 && echec ? (
        <View style={[styles.vide, { backgroundColor: c.surface, borderColor: c.bordure }]}>
          <Text style={[styles.texteVide, { color: c.texteDoux }]}>
            {t('agents.echecChargement')}
            {!epuise ? ` ${t('agents.nouvelEssai')}` : ''}
          </Text>
          <BoutonOr
            libelle={t('commun.reessayer')}
            onPress={() => {
              essais.current = 0;
              charger();
            }}
          />
        </View>
      ) : null}

      {!chargement && liste.length === 0 && !echec ? (
        <View style={[styles.vide, { backgroundColor: c.surface, borderColor: c.bordure }]}>
          <Text style={[styles.texteVide, { color: c.texteDoux }]}>{t('agents.aucunAgent')}</Text>
          <BoutonOr libelle={t('agents.creerUnAgent')} onPress={() => nouvelAgent(principal)} />
        </View>
      ) : null}

      {vue === 'orga' && equipe && liste.length > 0 ? (
        <Organigramme
          equipe={equipe}
          profils={liste}
          ouvrir={ouvrirAgent}
          ajouter={(responsable) => nouvelAgent(responsable)}
          proposer={(nom, role) => nouvelAgent(principal, nom, role)}
        />
      ) : null}

      {(vue === 'liste' || !equipe) && liste.length > 0 ? (
        <View style={styles.liste}>
          <Text style={[styles.compte, { color: c.texteDiscret }]}>{t('agents.tousLesAgents').replace('{n}', String(liste.length))}</Text>
          {liste.map((p) => {
            const m = membreDe(p.nom);
            return (
              <CarteAgent
                key={p.nom}
                membre={{
                  agent: p.nom,
                  nom: m?.nom || p.nomAffiche || p.nom,
                  role: m?.role || p.description,
                  responsable: m?.responsable ?? null,
                  photo: m?.photo ?? p.photo,
                }}
                profil={p}
                chef={p.nom === principal}
                ouvrir={ouvrirAgent}
              />
            );
          })}
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  contenu: { paddingHorizontal: 16, paddingBottom: 120, gap: 16 },
  entete: { flexDirection: 'row', alignItems: 'flex-end', gap: 12 },
  titres: { flex: 1, gap: 10 },
  titre: { fontFamily: famille.titre, fontSize: 28, letterSpacing: -0.6 },
  plus: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  textePlus: { fontFamily: famille.titre, fontSize: 26, lineHeight: 30 },
  vues: { flexDirection: 'row', gap: 8 },
  attente: { marginTop: 30 },
  vide: { borderRadius: 16, borderWidth: 1, padding: 20, gap: 14, alignItems: 'center' },
  texteVide: { fontFamily: famille.texte, fontSize: 14, lineHeight: 20, textAlign: 'center' },
  liste: { gap: 10 },
  compte: { fontFamily: famille.texteFort, fontSize: 13 },
});
