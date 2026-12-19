/**
 * L'agent qui travaille à l'écran, sur le téléphone : son visage (photo ou initiale sur l'or Mbiling, avec un
 * halo qui respire), la fenêtre du navigateur où son curseur doré à son nom glisse jusqu'à son clic, la bulle
 * de ce qu'il écrit, le balayage quand il lit, et le journal « Ce que je fais ». Mêmes formes que Mbiling Web
 * et Desktop ; animations natives de React Native, sans module natif en plus.
 */
import { useEffect, useState } from 'react';
import { ActivityIndicator, Animated, Easing, Image, type LayoutChangeEvent, StyleSheet, Text, useAnimatedValue, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { t } from '@/i18n';
import { type Appel, type Lieu } from '@/navigateur/ecranPC';
import {
  chargerPhoto,
  chargerRecit,
  delaiGeste,
  type GesteAgent,
  initiales,
  positionCurseur,
  prochainAJouer,
  type Recit,
  RECIT_VIDE,
  RYTHME_RECIT_MS,
  type Scene,
  valeurVisible,
} from '@/navigateur/collegue';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

const OR = '#E3AD6A';
const NUIT = '#141317';
const HAUTEUR_BARRE = 30;

/** Le récit en direct (`/ecran/activite`) ; `charge` : la première réponse est arrivée. */
export function useRecit(appel: Appel, actif: boolean): { recit: Recit; charge: boolean } {
  const [etat, setEtat] = useState<{ recit: Recit; charge: boolean }>({ recit: RECIT_VIDE, charge: false });
  useEffect(() => {
    if (!actif) return;
    let vivant = true;
    const relever = async () => {
      try {
        const r = await chargerRecit(appel);
        if (vivant) setEtat({ recit: r, charge: true });
      } catch {
        if (vivant) setEtat((e) => ({ ...e, charge: true })); // hors ligne : l'image suffit
      }
    };
    void relever();
    const minuteur = setInterval(() => void relever(), RYTHME_RECIT_MS);
    return () => {
      vivant = false;
      clearInterval(minuteur);
    };
  }, [appel, actif]);
  return etat;
}

/** Rejoue les gestes un par un, au rythme d'une personne ; ce qui précède l'ouverture s'affiche d'un coup. */
export function useLecture(gestes: GesteAgent[], charge: boolean): { courant: GesteAgent | null; joues: GesteAgent[] } {
  const [dernier, setDernier] = useState<number | null>(null);
  useEffect(() => {
    if (!charge) return;
    if (dernier === null) {
      // À l'ouverture, ce qui a déjà été fait s'affiche d'un coup ; la lecture commence après.
      const depart = gestes.length ? gestes[gestes.length - 1].n : 0;
      const minuteur = setTimeout(() => setDernier(depart), 0);
      return () => clearTimeout(minuteur);
    }
    const suivant = prochainAJouer(gestes, dernier);
    if (!suivant) return;
    const enAttente = gestes.filter((g) => g.n > dernier).length;
    const minuteur = setTimeout(() => setDernier(suivant.n), delaiGeste(enAttente));
    return () => clearTimeout(minuteur);
  }, [gestes, dernier, charge]);
  const joues = dernier === null ? [] : gestes.filter((g) => g.n <= dernier);
  return { courant: joues[joues.length - 1] ?? null, joues };
}

export function usePhoto(appel: Appel, profil: string, aUnePhoto: boolean): string | null {
  const [photo, setPhoto] = useState<{ profil: string; uri: string | null }>({ profil: '', uri: null });
  useEffect(() => {
    if (!profil || !aUnePhoto) return;
    let vivant = true;
    void chargerPhoto(appel, profil).then((uri) => vivant && setPhoto({ profil, uri }));
    return () => {
      vivant = false;
    };
  }, [appel, profil, aUnePhoto]);
  return aUnePhoto && photo.profil === profil ? photo.uri : null;
}

/** Valeur animée en boucle 0 → 1 → 0 (respiration, points de suspension). */
function useBoucle(actif: boolean, dureeMs: number): Animated.Value {
  const v = useAnimatedValue(0);
  useEffect(() => {
    if (!actif) {
      v.setValue(0);
      return;
    }
    const boucle = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 1, duration: dureeMs / 2, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(v, { toValue: 0, duration: dureeMs / 2, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ]),
    );
    boucle.start();
    return () => boucle.stop();
  }, [actif, dureeMs, v]);
  return v;
}

export function AvatarAgent({ nom, photo, taille = 44, auTravail = false }: { nom: string; photo: string | null; taille?: number; auTravail?: boolean }) {
  const c = usePalette();
  const souffle = useBoucle(auTravail, 2600);
  const halo = {
    opacity: souffle.interpolate({ inputRange: [0, 1], outputRange: [0.15, 0.55] }),
    transform: [{ scale: souffle.interpolate({ inputRange: [0, 1], outputRange: [1, 1.18] }) }],
  };
  return (
    <View style={{ width: taille, height: taille }}>
      {auTravail ? <Animated.View style={[styles.halo, { borderRadius: taille }, halo]} /> : null}
      <View style={[styles.anneau, { width: taille, height: taille, borderRadius: taille / 2 }]}>
        {photo ? (
          <Image source={{ uri: photo }} style={{ width: taille - 4, height: taille - 4, borderRadius: taille / 2 }} />
        ) : (
          <View style={[styles.initialeFond, { width: taille - 4, height: taille - 4, borderRadius: taille / 2 }]}>
            <Text style={[styles.initiale, { fontSize: Math.round(taille * 0.38) }]}>{initiales(nom)}</Text>
          </View>
        )}
      </View>
      {auTravail ? <View style={[styles.presence, { borderColor: c.fond, backgroundColor: c.succes }]} /> : null}
    </View>
  );
}

/** Trois points qui respirent : l'agent est en train de le faire. */
export function Points() {
  const v = useBoucle(true, 1200);
  return (
    <View style={styles.points}>
      {[0, 1, 2].map((i) => (
        <Animated.View
          key={i}
          style={[
            styles.pointSuspension,
            { opacity: v.interpolate({ inputRange: [0, 1], outputRange: i === 1 ? [1, 0.3] : [0.3, 1] }) },
          ]}
        />
      ))}
    </View>
  );
}

/** Le texte apparaît lettre par lettre, comme tapé. */
function TexteTape({ texte, vitesseMs = 38, style }: { texte: string; vitesseMs?: number; style?: object }) {
  const [tape, setTape] = useState({ texte, n: 0 });
  const n = tape.texte === texte ? tape.n : 0;
  useEffect(() => {
    const minuteur = setInterval(
      () => setTape((e) => (e.texte !== texte ? { texte, n: 1 } : e.n >= texte.length ? e : { texte, n: e.n + 1 })),
      vitesseMs,
    );
    return () => clearInterval(minuteur);
  }, [texte, vitesseMs]);
  return (
    <Text numberOfLines={1} style={style}>
      {texte.slice(0, n)}
      {n < texte.length ? '▍' : ''}
    </Text>
  );
}

function Fleche() {
  return (
    <Svg width={20} height={22} viewBox="0 0 22 24">
      <Path d="M2 2 L2 19 L7 14.5 L10.5 22 L13.5 20.6 L10 13.4 L17 13.4 Z" fill={OR} stroke={NUIT} strokeWidth={1.6} strokeLinejoin="round" />
    </Svg>
  );
}

/** L'onde dorée d'un clic. */
function Onde() {
  const v = useAnimatedValue(0);
  useEffect(() => {
    Animated.timing(v, { toValue: 1, duration: 700, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  }, [v]);
  return (
    <Animated.View
      style={[
        styles.onde,
        { opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.8, 0] }), transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.3, 2.2] }) }] },
      ]}
    />
  );
}

/** Le voile doré qui descend sur la page quand l'agent lit. */
function Balayage({ hauteur }: { hauteur: number }) {
  const v = useAnimatedValue(0);
  useEffect(() => {
    Animated.timing(v, { toValue: 1, duration: 1400, easing: Easing.inOut(Easing.ease), useNativeDriver: true }).start();
  }, [v]);
  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.balayage, { transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [-40, hauteur] }) }] }]}
    />
  );
}

/**
 * La fenêtre du navigateur où travaille l'agent. `enfant` : la page (image ou attente), posée par l'écran
 * qui gère les touchers de la reprise de main.
 */
export function SceneAgent({
  scene,
  adresse,
  nom,
  courant,
  main,
  enDirect,
  lieu = '',
  children,
}: {
  scene: Scene | null;
  adresse: string;
  nom: string;
  courant: GesteAgent | null;
  main: boolean;
  enDirect: boolean;
  lieu?: Lieu;
  children: React.ReactNode;
}) {
  const c = usePalette();
  const [page, setPage] = useState({ largeur: 0, hauteur: 0 });
  const x = useAnimatedValue(0.5);
  const y = useAnimatedValue(0.45);

  useEffect(() => {
    const p = positionCurseur(courant, scene);
    if (!p || !page.hauteur) return;
    // La barre d'adresse est au-dessus de la page : y négatif, le curseur y glisse comme ailleurs.
    const cible = p.zone === 'adresse' ? { x: 0.3, y: (8 - HAUTEUR_BARRE) / page.hauteur } : { x: p.x, y: p.y };
    Animated.parallel([
      Animated.timing(x, { toValue: cible.x, duration: 650, easing: Easing.inOut(Easing.cubic), useNativeDriver: false }),
      Animated.timing(y, { toValue: cible.y, duration: 650, easing: Easing.inOut(Easing.cubic), useNativeDriver: false }),
    ]).start();
  }, [courant, scene, page.hauteur, x, y]);

  const surPage = (e: LayoutChangeEvent) => setPage({ largeur: e.nativeEvent.layout.width, hauteur: e.nativeEvent.layout.height });
  const ouvre = courant?.genre === 'ouvrir' && courant.adresse;
  const lit = courant && ['lire', 'regarder', 'reperer'].includes(courant.genre);
  const valeur = valeurVisible(courant, scene);
  const gauche = x.interpolate({ inputRange: [0, 1], outputRange: [0, page.largeur] });
  const haut = Animated.add(HAUTEUR_BARRE, Animated.multiply(y, page.hauteur));

  return (
    <View style={[styles.fenetre, { borderColor: main ? OR : c.bordure, borderWidth: main ? 2 : 1, backgroundColor: c.surface }]}>
      <View style={[styles.barre, { backgroundColor: c.surfaceHaute, borderBottomColor: c.bordure }]}>
        <View style={styles.feux}>
          <View style={[styles.feu, { backgroundColor: '#F87171' }]} />
          <View style={[styles.feu, { backgroundColor: '#FBBF24' }]} />
          <View style={[styles.feu, { backgroundColor: '#4ADE80' }]} />
        </View>
        <View style={[styles.adresse, { backgroundColor: c.fond }]}>
          {ouvre ? (
            <TexteTape key={`adr-${courant.n}`} texte={courant.adresse ?? ''} vitesseMs={22} style={[styles.adresseTexte, { color: c.texte }]} />
          ) : (
            <Text numberOfLines={1} style={[styles.adresseTexte, { color: c.texte }]}>
              {adresse}
            </Text>
          )}
        </View>
        {lieu ? (
          <View
            accessibilityLabel={t(lieu === 'nuage' ? 'navigateur.aideNuage' : 'navigateur.aidePc')}
            style={[styles.lieu, { borderColor: c.bordure, backgroundColor: c.accentDoux }]}
          >
            <Text style={[styles.lieuTexte, { color: c.accentTexte }]}>
              {t(lieu === 'nuage' ? 'navigateur.dansNuage' : 'navigateur.surPc')}
            </Text>
          </View>
        ) : null}
        <View style={styles.direct}>
          <View style={[styles.rec, { backgroundColor: enDirect ? '#EF4444' : c.texteDiscret }]} />
          <Text style={[styles.directTexte, { color: c.texteDoux }]}>{t(enDirect ? 'navigateur.enDirect' : 'navigateur.fige')}</Text>
        </View>
      </View>

      <View onLayout={surPage}>
        {children}
        {lit && !main && page.hauteur > 0 ? <Balayage key={`scan-${courant.n}`} hauteur={page.hauteur} /> : null}
      </View>

      {courant && page.largeur > 0 ? (
        <Animated.View pointerEvents="none" style={[styles.curseur, { left: gauche, top: haut }]}>
          {courant.genre === 'cliquer' ? <Onde key={`onde-${courant.n}`} /> : null}
          <Fleche />
          <View style={styles.etiquette}>
            <Text numberOfLines={1} style={styles.etiquetteTexte}>
              {main ? `${nom} ${t('navigateur.vousRegarde')}` : nom}
            </Text>
            {courant.genre === 'attendre' ? <ActivityIndicator size="small" color={NUIT} style={styles.attente} /> : null}
          </View>
          {valeur && !main ? (
            <View key={`bulle-${courant.n}`} style={[styles.bulle, { backgroundColor: c.surface, borderColor: OR }]}>
              <TexteTape texte={valeur} style={[styles.bulleTexte, { color: c.texte }]} />
            </View>
          ) : null}
        </Animated.View>
      ) : null}
    </View>
  );
}

const heure = (s: number) =>
  s ? new Date(s * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';

const PICTOS: Partial<Record<GesteAgent['genre'], string>> = {
  ouvrir: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z',
  ecrire: 'M3 7h18v10H3zM7 11h1M11 11h1M15 11h1M7 14h10',
  touche: 'M3 7h18v10H3zM7 11h1M11 11h1M15 11h1M7 14h10',
  cliquer: 'M9 9l10 4-4 2-2 4zM5 3v3M3 5h3M5.5 8.5 3.5 10.5',
  defiler: 'M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4',
};
const PICTO_REGARD = 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z';

/** « Ce que je fais » : le plus récent en haut, coché quand il a réussi. */
export function JournalAgent({ gestes, max = 8 }: { gestes: GesteAgent[]; max?: number }) {
  const c = usePalette();
  const visibles = gestes.slice(-max).reverse();
  if (!visibles.length) return <Text style={[styles.vide, { color: c.texteDiscret }]}>{t('navigateur.journalVide')}</Text>;
  return (
    <View accessibilityLabel={t('navigateur.ceQueJeFais')} style={styles.journal}>
      {visibles.map((g, i) => (
        <View key={g.n} style={[styles.ligne, { borderColor: i === 0 ? OR : c.bordure, backgroundColor: i === 0 ? c.accentDoux : 'transparent' }]}>
          <Svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke={g.etat === 'echec' ? c.danger : c.accentTexte} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <Path d={PICTOS[g.genre] ?? PICTO_REGARD} />
          </Svg>
          <View style={styles.ligneTextes}>
            <Text numberOfLines={1} style={[styles.ligneTexte, { color: c.texte }]}>
              {g.texte}
            </Text>
            {g.etat === 'echec' ? <Text style={[styles.ligneEchec, { color: c.danger }]}>{t('navigateur.echec')}</Text> : null}
          </View>
          <Text style={[styles.heure, { color: c.texteDiscret }]}>{heure(g.t)}</Text>
          {g.etat === 'fait' ? (
            <Svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke={c.succes} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
              <Path d="M5 12l5 5L20 7" />
            </Svg>
          ) : g.etat === 'en_cours' ? (
            <ActivityIndicator size="small" color={c.accentTexte} />
          ) : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  halo: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: OR },
  anneau: { backgroundColor: OR, alignItems: 'center', justifyContent: 'center' },
  initialeFond: { backgroundColor: NUIT, alignItems: 'center', justifyContent: 'center' },
  initiale: { color: OR, fontFamily: famille.titre },
  presence: { position: 'absolute', right: -1, bottom: -1, width: 12, height: 12, borderRadius: 6, borderWidth: 2 },
  points: { flexDirection: 'row', gap: 3, marginLeft: 4, alignItems: 'center' },
  pointSuspension: { width: 4, height: 4, borderRadius: 2, backgroundColor: OR },
  fenetre: { borderRadius: 14, overflow: 'hidden' },
  barre: { height: HAUTEUR_BARRE, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  feux: { flexDirection: 'row', gap: 4 },
  feu: { width: 7, height: 7, borderRadius: 4 },
  adresse: { flex: 1, height: 20, borderRadius: 10, paddingHorizontal: 10, justifyContent: 'center' },
  adresseTexte: { fontFamily: famille.texte, fontSize: 11 },
  direct: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  lieu: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 999, paddingHorizontal: 7, paddingVertical: 1 },
  lieuTexte: { fontFamily: famille.texteFort, fontSize: 9.5 },
  rec: { width: 6, height: 6, borderRadius: 3 },
  directTexte: { fontFamily: famille.texteFort, fontSize: 10 },
  curseur: { position: 'absolute', alignItems: 'flex-start' },
  onde: { position: 'absolute', left: -14, top: -14, width: 30, height: 30, borderRadius: 15, borderWidth: 2, borderColor: OR },
  etiquette: { flexDirection: 'row', alignItems: 'center', marginLeft: 12, marginTop: -2, backgroundColor: OR, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 2, maxWidth: 200 },
  etiquetteTexte: { color: NUIT, fontFamily: famille.texteFort, fontSize: 11 },
  attente: { marginLeft: 4, transform: [{ scale: 0.6 }] },
  bulle: { marginLeft: 12, marginTop: 4, borderWidth: 1, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 4, maxWidth: 220 },
  bulleTexte: { fontFamily: famille.texte, fontSize: 12 },
  balayage: { position: 'absolute', left: 0, right: 0, height: 40, backgroundColor: 'rgba(227, 173, 106, 0.18)', borderBottomWidth: 2, borderBottomColor: OR },
  vide: { fontFamily: famille.texte, fontSize: 13 },
  journal: { gap: 6 },
  ligne: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 8 },
  ligneTextes: { flex: 1 },
  ligneTexte: { fontFamily: famille.texte, fontSize: 13 },
  ligneEchec: { fontFamily: famille.texte, fontSize: 11 },
  heure: { fontFamily: famille.texte, fontSize: 10, fontVariant: ['tabular-nums'] },
});
