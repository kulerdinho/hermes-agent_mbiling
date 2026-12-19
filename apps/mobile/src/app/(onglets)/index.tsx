import { router, type Href } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { prenom } from '@/auth/protocole';
import { useGestionSession, useSession } from '@/auth/SessionContexte';
import { useAgents } from '@/cloud/CanalContexte';
import { Marque } from '@/composants/Marque';
import { langueActuelle, t, type CleTexte } from '@/i18n';
import {
  chargerActivite,
  chiffres,
  COLONNES_SUIVIES,
  ilYa,
  prochaines,
  type Activite,
  type Destination,
  type Gravite,
  type Traduire,
} from '@/tableau/activite';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

/** Même rythme que le tableau de bord du web : une lecture toutes les 20 s. */
const INTERVALLE_MS = 20_000;

const tr: Traduire = (cle, valeurs) =>
  Object.entries(valeurs ?? {}).reduce((s, [k, v]) => s.split(`{${k}}`).join(String(v)), t(cle));

/** Où mène chaque lien du tableau de bord dans l'application. */
const ROUTES: Record<Destination, Href> = {
  messageries: '/configuration/messageries' as Href,
  taches: '/taches',
  appareils: '/reglages',
  chat: '/chat',
  competences: '/configuration/competences' as Href,
};
const ROUTE_NOUVEL_AGENT = '/agent/nouveau' as Href;

/**
 * « Aujourd'hui » : le tableau de bord de Mbiling Web en version téléphone. Mêmes sources et
 * mêmes chiffres (conversations actives, agents actifs, tâches en cours, tâches planifiées),
 * centre de notifications, raccourcis, conversations récentes, tâches des agents et prochaines
 * tâches planifiées.
 */
export default function EcranAujourdhui() {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const session = useSession();
  const gestion = useGestionSession();
  const agents = useAgents();
  const nom = prenom(session.statut === 'connecte' ? session.profil : null);
  const [activite, setActivite] = useState<Activite | null>(null);
  const [rafraichit, setRafraichit] = useState(false);

  const lire = useCallback(() => {
    const appel = async (chemin: string) => {
      const r = await gestion.appel(chemin, { headers: { Accept: 'application/json' } });
      return r.ok ? r.json() : null;
    };
    return chargerActivite(appel, tr);
  }, [gestion]);

  useEffect(() => {
    let actif = true;
    const charger = () => lire().then((a) => actif && setActivite(a), () => undefined);
    charger();
    const minuteur = setInterval(charger, INTERVALLE_MS);
    return () => {
      actif = false;
      clearInterval(minuteur);
    };
  }, [lire]);

  const actualiser = async () => {
    setRafraichit(true);
    agents.recharger();
    setActivite(await lire().catch(() => activite));
    setRafraichit(false);
  };

  const n = activite ? chiffres(activite) : null;
  const date = new Date().toLocaleDateString(langueActuelle(), { weekday: 'long', day: 'numeric', month: 'long' });
  const couleurGravite: Record<Gravite, string> = { urgent: c.danger, alerte: c.alerte, info: c.info };
  const couleurColonne: Record<string, string> = { running: c.accent, ready: c.info, todo: c.texteDiscret, blocked: c.danger };

  return (
    <ScrollView
      style={{ backgroundColor: c.fond }}
      contentContainerStyle={[styles.contenu, { paddingTop: marges.top + 18 }]}
      refreshControl={<RefreshControl refreshing={rafraichit} onRefresh={actualiser} tintColor={c.accentTexte} />}
    >
      <View style={styles.entete}>
        <Marque />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('reglages.ouvrir')}
          onPress={() => router.push('/reglages')}
          style={[styles.avatar, { backgroundColor: c.accent }]}
        >
          <Text style={[styles.initiale, { color: c.surAccent }]}>{(nom[0] ?? 'M').toUpperCase()}</Text>
        </Pressable>
      </View>

      <View style={styles.salut}>
        <Text style={[styles.etiquette, { color: c.texteDiscret }]}>{date}</Text>
        <Text accessibilityRole="header" style={[styles.titre, { color: c.texte }]}>
          {nom ? `${t('aujourdhui.bonjour')}, ` : t('aujourdhui.bonjour')}
          {nom ? <Text style={{ color: c.accentTexte }}>{nom}</Text> : null}
        </Text>
      </View>

      <View style={styles.grille}>
        <Chiffre valeur={n?.conversationsActives} libelle="tableau.chiffre.conversations" detail={tr('tableau.chiffre.conversationsDetail', { n: n?.conversationsRecentes ?? 0 })} />
        <Chiffre
          valeur={n?.agentsActifs}
          libelle="tableau.chiffre.agents"
          detail={tr(n?.agentsTotal === 1 ? 'tableau.chiffre.agentsDetailUn' : 'tableau.chiffre.agentsDetail', { n: n?.agentsTotal ?? 0 })}
        />
        <Chiffre valeur={n?.tachesEnCours} libelle="tableau.chiffre.taches" detail={tr('tableau.chiffre.tachesDetail', { n: n?.tachesOuvertes ?? 0 })} onPress={() => router.push('/taches')} />
        <Chiffre valeur={n?.planifieesActives} libelle="tableau.chiffre.planifiees" detail={tr('tableau.chiffre.planifieesDetail', { n: n?.planifieesEnPause ?? 0 })} onPress={() => router.push('/taches')} />
      </View>

      <Panneau titre="tableau.notifications" action={<Pastille texte={String(activite?.notifications.length ?? 0)} />}>
        {activite && activite.notifications.length === 0 ? <Vide cle="tableau.notificationsVide" /> : null}
        {activite?.notifications.map((x) => (
          <Pressable key={x.id} accessibilityRole="button" onPress={() => router.push(ROUTES[x.lien])} style={styles.ligne}>
            <View style={[styles.point, { backgroundColor: couleurGravite[x.gravite] }]} />
            <View style={styles.ligneTextes}>
              <Text style={[styles.ligneTitre, { color: c.texte }]}>{x.titre}</Text>
              <Text style={[styles.ligneDetail, { color: c.texteDiscret }]}>{x.detail}</Text>
            </View>
          </Pressable>
        ))}
      </Panneau>

      <View style={styles.section}>
        <View style={styles.sectionTete}>
          <Text style={[styles.sectionEtiquette, { color: c.texteDiscret }]}>{t('tableau.agents')}</Text>
          <Pressable accessibilityRole="button" onPress={() => router.push(ROUTE_NOUVEL_AGENT)} hitSlop={8}>
            <Text style={[styles.lien, { color: c.accentTexte }]}>{t('tableau.creer')}</Text>
          </Pressable>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.puces}>
          {(agents.donnees ?? []).map((a, i) => {
            const enMarche = activite?.profils.find((p) => p.nom === a.nom)?.enMarche;
            return (
              <Pressable
                key={a.nom}
                accessibilityRole="button"
                onPress={() => router.push({ pathname: '/discussion/[profil]/[session]', params: { profil: a.nom, session: 'nouvelle', nom: a.nomAffiche } })}
                style={[
                  styles.puce,
                  i === 0 ? { backgroundColor: c.accentDoux, borderColor: 'transparent' } : { backgroundColor: c.surface, borderColor: c.bordure },
                ]}
              >
                <View style={[styles.pointPetit, { backgroundColor: enMarche ? c.succes : c.texteDiscret }]} />
                <Text style={[styles.puceTexte, { color: i === 0 ? c.accentTexte : c.texte }]}>{a.nomAffiche}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <View style={styles.raccourcis}>
        <Raccourci titre="tableau.raccourci.discussion" texte="tableau.raccourci.discussionTexte" vers={ROUTES.chat} />
        <Raccourci titre="tableau.raccourci.automatiser" texte="tableau.raccourci.automatiserTexte" vers={ROUTES.taches} />
        <Raccourci titre="tableau.raccourci.competences" texte="tableau.raccourci.competencesTexte" vers={ROUTES.competences} />
        <Raccourci titre="navigateur.entree" texte="navigateur.entreeAide" vers="/navigateur" />
      </View>

      <Panneau titre="tableau.conversations" action={<Lien cle="tableau.toutVoir" vers={ROUTES.chat} />}>
        {activite && activite.conversations.length === 0 ? <Vide cle="tableau.conversationsVide" /> : null}
        {activite?.conversations.map((x) => (
          <Pressable
            key={x.id}
            accessibilityRole="button"
            onPress={() => router.push({ pathname: '/discussion/[profil]/[session]', params: { profil: x.profil, session: x.id } })}
            style={styles.ligne}
          >
            <View style={styles.ligneTextes}>
              <Text numberOfLines={1} style={[styles.ligneTitre, { color: c.texte }]}>
                {x.titre || t('tableau.sansTitre')}
              </Text>
              <Text style={[styles.ligneDetail, { color: c.texteDiscret }]}>
                {ilYa(x.derniereActivite, tr)} · {tr('tableau.messages', { n: x.messages })}
              </Text>
            </View>
          </Pressable>
        ))}
      </Panneau>

      <Panneau titre="tableau.taches" action={<Lien cle="tableau.tachesNouvelle" vers={ROUTES.taches} />}>
        {activite && activite.kanban == null ? <Vide cle="tableau.tachesInactif" /> : null}
        {activite?.kanban && n?.tachesOuvertes === 0 ? <Vide cle="tableau.tachesVide" /> : null}
        {COLONNES_SUIVIES.map((col) => {
          const taches = activite?.kanban?.find((k) => k.nom === col.nom)?.taches ?? [];
          if (taches.length === 0) return null;
          return (
            <View key={col.nom} style={styles.colonne}>
              <View style={styles.colonneTete}>
                <View style={[styles.pointPetit, { backgroundColor: couleurColonne[col.nom] }]} />
                <Text style={[styles.sectionEtiquette, { color: c.texteDiscret }]}>
                  {t(col.libelle)} · {taches.length}
                </Text>
              </View>
              {taches.slice(0, 4).map((x) => (
                <View key={x.id} style={[styles.tache, { borderColor: c.bordure, backgroundColor: c.fond }]}>
                  <Text style={[styles.ligneDetail, { color: c.texteDiscret }]}>{x.agent || t('tableau.notif.sansAgent')}</Text>
                  <Text style={[styles.ligneTitre, { color: c.texte }]}>{x.titre}</Text>
                </View>
              ))}
            </View>
          );
        })}
      </Panneau>

      <Panneau titre="tableau.prochaines" action={<Lien cle="tableau.toutVoir" vers={ROUTES.taches} />}>
        {activite && prochaines(activite).length === 0 ? <Vide cle="tableau.prochainesVide" /> : null}
        {activite
          ? prochaines(activite).map((j) => (
              <View key={j.id} style={styles.ligne}>
                <View style={styles.ligneTextes}>
                  <Text numberOfLines={1} style={[styles.ligneTitre, { color: c.texte }]}>
                    {j.nom}
                  </Text>
                  <Text style={[styles.ligneDetail, { color: c.texteDiscret }]}>
                    {j.planification}
                    {j.prochaine ? ` · ${ilYa(j.prochaine, tr)}` : ''}
                  </Text>
                </View>
              </View>
            ))
          : null}
      </Panneau>
    </ScrollView>
  );
}

function Chiffre({ valeur, libelle, detail, onPress }: { valeur?: number; libelle: CleTexte; detail: string; onPress?: () => void }) {
  const c = usePalette();
  return (
    <Pressable
      disabled={!onPress}
      onPress={onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      style={[styles.chiffre, { backgroundColor: c.surface, borderColor: c.bordure }]}
    >
      <Text style={[styles.chiffreValeur, { color: c.texte }]}>{valeur ?? '–'}</Text>
      <Text style={[styles.chiffreLibelle, { color: c.texte }]}>{t(libelle)}</Text>
      <Text style={[styles.ligneDetail, { color: c.texteDiscret }]}>{detail}</Text>
    </Pressable>
  );
}

function Panneau({ titre, action, children }: { titre: CleTexte; action?: React.ReactNode; children: React.ReactNode }) {
  const c = usePalette();
  return (
    <View style={[styles.panneau, { backgroundColor: c.surface, borderColor: c.bordure }]}>
      <View style={styles.sectionTete}>
        <Text accessibilityRole="header" style={[styles.panneauTitre, { color: c.texte }]}>
          {t(titre)}
        </Text>
        {action}
      </View>
      {children}
    </View>
  );
}

function Raccourci({ titre, texte, vers }: { titre: CleTexte; texte: CleTexte; vers: Href }) {
  const c = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push(vers)}
      style={({ pressed }) => [styles.raccourci, { backgroundColor: c.surface, borderColor: c.bordure, opacity: pressed ? 0.85 : 1 }]}
    >
      <View style={[styles.raccourciIcone, { backgroundColor: c.accentDoux }]}>
        <Text style={[styles.raccourciFleche, { color: c.accentTexte }]}>›</Text>
      </View>
      <View style={styles.ligneTextes}>
        <Text style={[styles.ligneTitre, { color: c.texte }]}>{t(titre)}</Text>
        <Text style={[styles.ligneDetail, { color: c.texteDiscret }]}>{t(texte)}</Text>
      </View>
    </Pressable>
  );
}

function Lien({ cle, vers }: { cle: CleTexte; vers: Href }) {
  const c = usePalette();
  return (
    <Pressable accessibilityRole="link" onPress={() => router.push(vers)} hitSlop={8}>
      <Text style={[styles.lien, { color: c.accentTexte }]}>{t(cle)}</Text>
    </Pressable>
  );
}

function Pastille({ texte }: { texte: string }) {
  const c = usePalette();
  return (
    <View style={[styles.pastille, { backgroundColor: c.surfaceHaute }]}>
      <Text style={[styles.ligneDetail, { color: c.texteDiscret }]}>{texte}</Text>
    </View>
  );
}

function Vide({ cle }: { cle: CleTexte }) {
  const c = usePalette();
  return <Text style={[styles.vide, { color: c.texteDiscret }]}>{t(cle)}</Text>;
}

const styles = StyleSheet.create({
  contenu: { paddingHorizontal: 18, paddingBottom: 28, gap: 16 },
  entete: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  avatar: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  initiale: { fontFamily: famille.titre, fontSize: 17 },
  salut: { gap: 6 },
  etiquette: { fontFamily: famille.texteFort, fontSize: 11, letterSpacing: 1.3, textTransform: 'uppercase' },
  titre: { fontFamily: famille.titre, fontSize: 26, lineHeight: 30, letterSpacing: -0.6 },
  grille: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chiffre: { flexBasis: '48%', flexGrow: 1, borderWidth: 1, borderRadius: 16, padding: 12, gap: 2 },
  chiffreValeur: { fontFamily: famille.titre, fontSize: 24 },
  chiffreLibelle: { fontFamily: famille.texteFort, fontSize: 13 },
  panneau: { borderWidth: 1, borderRadius: 20, padding: 14, gap: 8 },
  panneauTitre: { fontFamily: famille.texteGras, fontSize: 15 },
  section: { gap: 8 },
  sectionTete: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  sectionEtiquette: { fontFamily: famille.texteFort, fontSize: 11, letterSpacing: 1.3, textTransform: 'uppercase' },
  lien: { fontFamily: famille.texteFort, fontSize: 13 },
  puces: { gap: 8 },
  puce: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 999, paddingVertical: 8, paddingHorizontal: 12 },
  puceTexte: { fontFamily: famille.texteFort, fontSize: 13 },
  pointPetit: { width: 8, height: 8, borderRadius: 4 },
  raccourcis: { gap: 8 },
  raccourci: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 16, padding: 12 },
  raccourciIcone: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  raccourciFleche: { fontFamily: famille.titre, fontSize: 20 },
  ligne: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 6 },
  ligneTextes: { flex: 1, gap: 2 },
  ligneTitre: { fontFamily: famille.texteMoyen, fontSize: 14, lineHeight: 19 },
  ligneDetail: { fontFamily: famille.texte, fontSize: 12, lineHeight: 16 },
  point: { width: 8, height: 8, borderRadius: 4, marginTop: 6 },
  pastille: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 },
  colonne: { gap: 6 },
  colonneTete: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  tache: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, gap: 2 },
  vide: { fontFamily: famille.texte, fontSize: 14, paddingVertical: 10 },
});
