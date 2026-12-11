import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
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
import { t, type CleTexte } from '@/i18n';
import {
  type Appel,
  chargerImage,
  chargerOnglets,
  envoyerGeste,
  ErreurEcran,
  fraction,
  type Geste,
  type Onglet,
  ongletSuivant,
  PAS_DEFILEMENT,
  RYTHME_IMAGE_MS,
  RYTHME_ONGLETS_MS,
} from '@/navigateur/ecranPC';
import { vibrationLegere } from '@/outils/haptique';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

function raison(e: unknown): CleTexte {
  return e instanceof ErreurEcran ? e.raison : 'navigateur.erreur';
}

/** Vrai tant que l'application est au premier plan : en arrière-plan, plus aucune capture n'est demandée. */
function usePremierPlan(): boolean {
  const [actif, setActif] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const abonnement = AppState.addEventListener('change', (etat) => setActif(etat === 'active'));
    return () => abonnement.remove();
  }, []);
  return actif;
}

/**
 * Navigateur du PC : l'onglet que l'agent pilote sur le PC, en direct, et la reprise de main
 * (toucher = clic, défilement, saisie de texte, Entrée, Effacer). Même service que le Centre de
 * contrôle de Mbiling Web et que Mbiling Desktop.
 */
export default function EcranNavigateur() {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const gestion = useGestionSession();
  const premierPlan = usePremierPlan();
  const appel = useCallback<Appel>((chemin, init) => gestion.appel(chemin, init), [gestion]);

  const [onglets, setOnglets] = useState<Onglet[] | null>(null);
  const [choisi, setChoisi] = useState('');
  // L'image garde son onglet : jamais la capture d'un autre onglet à l'écran.
  const [capture, setCapture] = useState<{ onglet: string; uri: string } | null>(null);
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
        const liste = await chargerOnglets(appel);
        if (!vivant) return;
        setOnglets(liste);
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
        const suivante = await chargerImage(appel, choisi);
        if (vivant && suivante) setCapture({ onglet: choisi, uri: suivante });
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

  const onglet = onglets?.find((o) => o.id === choisi);
  const image = capture?.onglet === choisi ? capture.uri : null;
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
        <View style={styles.enteteTextes}>
          <Text accessibilityRole="header" numberOfLines={1} style={[styles.titre, { color: c.texte }]}>
            {t('navigateur.titre')}
          </Text>
          {onglet ? (
            <Text numberOfLines={1} style={[styles.sousTitre, { color: c.texteDiscret }]}>
              {onglet.titre || onglet.adresse}
            </Text>
          ) : null}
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
            <ActivityIndicator color={c.accent} />
            <Text style={[styles.message, { color: c.texteDoux }]}>{t('navigateur.recherche')}</Text>
          </View>
        ) : !choisi ? (
          <View style={[styles.carte, { backgroundColor: c.surface, borderColor: c.bordure }]}>
            <Text style={[styles.message, { color: c.texteDoux }]}>{t(erreur ?? 'navigateur.aucunOnglet')}</Text>
          </View>
        ) : (
          <>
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
                { aspectRatio: proportion, borderColor: main ? c.accent : c.bordure, borderWidth: main ? 2 : 1, backgroundColor: c.surface },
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
                  <ActivityIndicator color={c.accent} />
                  <Text style={[styles.message, { color: c.texteDoux }]}>{t('navigateur.premiereImage')}</Text>
                </View>
              )}
            </Pressable>

            <View style={styles.rangee}>
              <Bouton libelle={t(enDirect ? 'navigateur.figer' : 'navigateur.enDirect')} onPress={() => setEnDirect((v) => !v)} />
              <Bouton libelle={t(main ? 'navigateur.rendreMain' : 'navigateur.prendreMain')} actif={main} onPress={() => setMain((v) => !v)} />
            </View>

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
  ecran: { width: '100%', borderRadius: 14, overflow: 'hidden' },
  image: { width: '100%', height: '100%' },
  rangee: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  bouton: { flexGrow: 1, minHeight: 44, borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
  boutonTexte: { fontFamily: famille.texteFort, fontSize: 14 },
  aide: { fontFamily: famille.texte, fontSize: 13, lineHeight: 19 },
  saisie: { borderWidth: 1, borderRadius: 14, minHeight: 46, paddingHorizontal: 14, fontFamily: famille.texte, fontSize: 15 },
});
