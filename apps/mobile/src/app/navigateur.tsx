import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  type LayoutChangeEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { useGestionSession } from '@/auth/SessionContexte';
import { AvatarAgent, JournalAgent, Points, SceneAgent, useLecture, usePhoto, useRecit } from '@/composants/EcranCollegue';
import { t, type CleTexte } from '@/i18n';
import { chargerScene, type Scene } from '@/navigateur/collegue';
import {
  type Appel,
  chargerOngletsEtLieu,
  envoyerGeste,
  ErreurEcran,
  fraction,
  type Geste,
  type Lieu,
  type Onglet,
  ongletSuivant,
  PAS_DEFILEMENT,
  RYTHME_IMAGE_MS,
  RYTHME_ONGLETS_MS,
} from '@/navigateur/ecranPC';
import { usePremierPlan } from '@/navigateur/premierPlan';
import { vibrationLegere } from '@/outils/haptique';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

function raison(e: unknown): CleTexte {
  return e instanceof ErreurEcran ? e.raison : 'navigateur.erreur';
}

/**
 * Écran de l'agent : l'onglet qu'il pilote sur le PC, montré comme l'écran d'un collègue au travail (son
 * visage, ce qu'il fait à la première personne, son curseur à son nom, le journal « Ce que je fais »), et la
 * reprise de main (toucher = clic, défilement, saisie de texte, Entrée, Effacer). Même service que le
 * Centre de contrôle de Mbiling Web et que Mbiling Desktop.
 */
export default function EcranNavigateur() {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const gestion = useGestionSession();
  const premierPlan = usePremierPlan();
  const appel = useCallback<Appel>((chemin, init) => gestion.appel(chemin, init), [gestion]);

  const [onglets, setOnglets] = useState<Onglet[] | null>(null);
  const [lieu, setLieu] = useState<Lieu>('');
  const [choisi, setChoisi] = useState('');
  // L'image garde son onglet : jamais la capture d'un autre onglet à l'écran.
  const [capture, setCapture] = useState<{ onglet: string; scene: Scene } | null>(null);
  const sansScene = useRef({ vrai: false });
  const [proportion, setProportion] = useState(16 / 10);
  const [cadre, setCadre] = useState({ largeur: 0, hauteur: 0 });
  const [erreur, setErreur] = useState<CleTexte | null>(null);
  const [enDirect, setEnDirect] = useState(true);
  const [main, setMain] = useState(false);
  const [texte, setTexte] = useState('');

  useEffect(() => {
    if (!premierPlan) return;
    let vivant = true;
    const charger = async () => {
      try {
        const { onglets: liste, lieu: ou } = await chargerOngletsEtLieu(appel);
        if (!vivant) return;
        setOnglets(liste);
        setLieu(ou);
        setErreur(null);
        setChoisi((actuel) => ongletSuivant(actuel, liste));
      } catch (e) {
        if (!vivant) return;
        setOnglets([]);
        setErreur(raison(e));
      }
    };
    void charger();
    const minuterie = setInterval(() => void charger(), RYTHME_ONGLETS_MS);
    return () => {
      vivant = false;
      clearInterval(minuterie);
    };
  }, [appel, premierPlan]);

  useEffect(() => {
    if (!choisi || !enDirect || !premierPlan) return;
    let vivant = true;
    let enCours = false;
    const rafraichir = async () => {
      if (enCours) return;
      enCours = true;
      try {
        const suivante = await chargerScene(appel, choisi, sansScene.current);
        if (vivant && suivante) setCapture({ onglet: choisi, scene: suivante });
      } catch {
        // Le prochain tour réessaie ; la liste des onglets dit si le navigateur a disparu.
      } finally {
        enCours = false;
      }
    };
    void rafraichir();
    const minuterie = setInterval(() => void rafraichir(), RYTHME_IMAGE_MS);
    return () => {
      vivant = false;
      clearInterval(minuterie);
    };
  }, [appel, choisi, enDirect, premierPlan]);

  const geste = async (g: Geste) => {
    if (!choisi) return;
    vibrationLegere();
    try {
      await envoyerGeste(appel, choisi, g);
    } catch (e) {
      setErreur(e instanceof ErreurEcran ? e.raison : 'navigateur.gesteEchec');
    }
  };

  const taper = () => {
    if (!texte) return;
    void geste({ type: 'texte', texte });
    setTexte('');
  };

  const { recit, charge } = useRecit(appel, premierPlan && enDirect);
  const { courant, joues } = useLecture(recit.gestes, charge);
  const nom = recit.agent?.nom || t('navigateur.votreAgent');
  const prenom = nom.split(/\s+/)[0] || nom;
  const photo = usePhoto(appel, recit.profil, recit.agent?.photo === true);

  const onglet = onglets?.find((o) => o.id === choisi);
  const scene = capture?.onglet === choisi ? capture.scene : null;
  const image = scene?.image ?? null;
  const auTravail = recit.actif && !!choisi;
  const statut = main
    ? t('navigateur.laisseMain')
    : auTravail && courant
      ? courant.texte
      : t(onglets === null ? 'navigateur.recherche' : 'navigateur.disponible');
  const surCadre = (e: LayoutChangeEvent) =>
    setCadre({ largeur: e.nativeEvent.layout.width, hauteur: e.nativeEvent.layout.height });

  return (
    <KeyboardAvoidingView style={[styles.racine, { backgroundColor: c.fond }]} behavior="padding">
      <View style={[styles.entete, { paddingTop: marges.top + 8, borderBottomColor: c.barreBordure }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('navigateur.retour')}
          onPress={() => router.back()}
          hitSlop={8}
          style={styles.retour}
        >
          <Svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke={c.texte} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <Path d="M19 12H5M11 6l-6 6 6 6" />
          </Svg>
        </Pressable>
        <AvatarAgent nom={nom} photo={photo} taille={40} auTravail={auTravail && !main} />
        <View style={styles.enteteTextes}>
          <Text accessibilityRole="header" numberOfLines={1} style={[styles.titre, { color: c.texte }]}>
            {nom}
            {recit.agent?.role ? <Text style={[styles.role, { color: c.texteDiscret }]}>{`  ${recit.agent.role}`}</Text> : null}
          </Text>
          <View style={styles.statut} accessibilityLiveRegion="polite">
            <Text numberOfLines={1} style={[styles.sousTitre, { color: c.accentTexte, flexShrink: 1 }]}>
              {statut}
            </Text>
            {auTravail && !main && courant?.etat === 'en_cours' ? <Points /> : null}
          </View>
        </View>
      </View>

      <ScrollView contentContainerStyle={[styles.contenu, { paddingBottom: marges.bottom + 24 }]} keyboardShouldPersistTaps="handled">
        {onglets && onglets.length > 1 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.puces}>
            {onglets.map((o) => {
              const actif = o.id === choisi;
              return (
                <Pressable
                  key={o.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: actif }}
                  onPress={() => setChoisi(o.id)}
                  style={[styles.puce, { borderColor: actif ? c.accent : c.bordure, backgroundColor: actif ? c.surfaceHaute : c.surface }]}
                >
                  <Text numberOfLines={1} style={[styles.puceTexte, { color: actif ? c.texte : c.texteDoux }]}>
                    {o.titre || o.adresse}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        {onglets === null ? (
          <View style={styles.attente}>
            <ActivityIndicator color={c.accentTexte} />
            <Text style={[styles.message, { color: c.texteDoux }]}>{t('navigateur.recherche')}</Text>
          </View>
        ) : !choisi ? (
          <View style={[styles.carte, { backgroundColor: c.surface, borderColor: c.bordure }]}>
            <Text style={[styles.message, { color: c.texteDoux }]}>{t(erreur ?? 'navigateur.aucunOnglet')}</Text>
          </View>
        ) : (
          <>
            <SceneAgent
              scene={scene}
              adresse={onglet?.adresse || onglet?.titre || ''}
              nom={prenom}
              courant={auTravail ? courant : null}
              main={main}
              enDirect={enDirect}
              lieu={lieu}
            >
              <Pressable
                accessibilityRole={main ? 'button' : 'image'}
                accessibilityLabel={t('navigateur.alt')}
                disabled={!main}
                onLayout={surCadre}
                onPress={(e) =>
                  void geste({ type: 'clic', ...fraction(e.nativeEvent.locationX, e.nativeEvent.locationY, cadre.largeur, cadre.hauteur) })
                }
                style={[
                  styles.ecran,
                  { aspectRatio: proportion, backgroundColor: c.surface },
                ]}
              >
                {image ? (
                  <Image
                    source={{ uri: image }}
                    fadeDuration={0}
                    resizeMode="contain"
                    style={styles.image}
                    onLoad={(e) => {
                      const { width, height } = e.nativeEvent.source;
                      if (width > 0 && height > 0) setProportion(width / height);
                    }}
                  />
                ) : (
                  <View style={styles.attente}>
                    <ActivityIndicator color={c.accentTexte} />
                    <Text style={[styles.message, { color: c.texteDoux }]}>{t('navigateur.premiereImage')}</Text>
                  </View>
                )}
              </Pressable>
            </SceneAgent>

            <View style={styles.rangee}>
              <Bouton libelle={t(enDirect ? 'navigateur.figer' : 'navigateur.enDirect')} onPress={() => setEnDirect((v) => !v)} />
              <Bouton libelle={t(main ? 'navigateur.rendreMain' : 'navigateur.prendreMain')} actif={main} onPress={() => setMain((v) => !v)} />
            </View>

            {!main ? (
              <View style={[styles.carte, { backgroundColor: c.surface, borderColor: c.bordure }]}>
                <Text style={[styles.journalTitre, { color: c.texteDiscret }]}>{t('navigateur.ceQueJeFais').toUpperCase()}</Text>
                <JournalAgent gestes={joues} max={8} />
              </View>
            ) : null}

            {main ? (
              <View style={[styles.carte, { backgroundColor: c.surface, borderColor: c.bordure }]}>
                <Text style={[styles.aide, { color: c.texteDoux }]}>{t('navigateur.aide')}</Text>
                <View style={styles.rangee}>
                  <Bouton libelle={`↑ ${t('navigateur.monter')}`} onPress={() => void geste({ type: 'defiler', x: 0.5, y: 0.5, dy: -PAS_DEFILEMENT })} />
                  <Bouton libelle={`↓ ${t('navigateur.descendre')}`} onPress={() => void geste({ type: 'defiler', x: 0.5, y: 0.5, dy: PAS_DEFILEMENT })} />
                </View>
                <TextInput
                  accessibilityLabel={t('navigateur.texte')}
                  placeholder={t('navigateur.texte')}
                  placeholderTextColor={c.texteDiscret}
                  value={texte}
                  onChangeText={setTexte}
                  onSubmitEditing={taper}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[styles.saisie, { color: c.texte, borderColor: c.bordure, backgroundColor: c.fond }]}
                />
                <View style={styles.rangee}>
                  <Bouton libelle={t('navigateur.envoyer')} actif onPress={taper} />
                  <Bouton libelle={t('navigateur.entreeTouche')} onPress={() => void geste({ type: 'touche', touche: 'Enter' })} />
                  <Bouton libelle={t('navigateur.effacer')} onPress={() => void geste({ type: 'touche', touche: 'Backspace' })} />
                </View>
              </View>
            ) : null}

            {erreur ? <Text style={[styles.aide, { color: c.danger }]}>{t(erreur)}</Text> : null}
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Bouton({ libelle, onPress, actif = false }: { libelle: string; onPress: () => void; actif?: boolean }) {
  const c = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.bouton,
        { backgroundColor: actif ? c.accent : c.surfaceHaute, borderColor: actif ? c.accent : c.bordure, opacity: pressed ? 0.85 : 1 },
      ]}
    >
      <Text numberOfLines={1} style={[styles.boutonTexte, { color: actif ? c.surAccent : c.texte }]}>
        {libelle}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  racine: { flex: 1 },
  entete: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, paddingBottom: 12, borderBottomWidth: 1 },
  retour: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  enteteTextes: { flex: 1, gap: 2 },
  titre: { fontFamily: famille.titre, fontSize: 19 },
  sousTitre: { fontFamily: famille.texte, fontSize: 13 },
  contenu: { padding: 16, gap: 14 },
  puces: { gap: 8 },
  puce: { borderWidth: 1, borderRadius: 999, paddingVertical: 7, paddingHorizontal: 12, maxWidth: 220 },
  puceTexte: { fontFamily: famille.texteFort, fontSize: 13 },
  attente: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 24 },
  carte: { borderWidth: 1, borderRadius: 22, padding: 16, gap: 12 },
  message: { fontFamily: famille.texte, fontSize: 15, lineHeight: 22, textAlign: 'center' },
  ecran: { width: '100%', overflow: 'hidden' },
  role: { fontFamily: famille.texte, fontSize: 13 },
  statut: { flexDirection: 'row', alignItems: 'center' },
  journalTitre: { fontFamily: famille.texteFort, fontSize: 11, letterSpacing: 0.6 },
  image: { width: '100%', height: '100%' },
  rangee: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  bouton: { flexGrow: 1, minHeight: 44, borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
  boutonTexte: { fontFamily: famille.texteFort, fontSize: 14 },
  aide: { fontFamily: famille.texte, fontSize: 13, lineHeight: 19 },
  saisie: { borderWidth: 1, borderRadius: 14, minHeight: 46, paddingHorizontal: 14, fontFamily: famille.texte, fontSize: 15 },
});
