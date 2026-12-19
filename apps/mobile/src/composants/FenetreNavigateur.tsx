import { router, usePathname } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { useGestionSession } from '@/auth/SessionContexte';
import { AvatarAgent, Points, useLecture, usePhoto, useRecit } from '@/composants/EcranCollegue';
import { t } from '@/i18n';
import {
  ACTIVITE_NULLE,
  type Activite,
  type Appel,
  chargerActivite,
  chargerImage,
  chargerOnglets,
  fenetreVisible,
  RYTHME_ACTIVITE_MS,
  RYTHME_VIGNETTE_MS,
} from '@/navigateur/ecranPC';
import { usePremierPlan } from '@/navigateur/premierPlan';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

/** Écrans à onglets : la fenêtre se pose au-dessus de la barre d'onglets ; ailleurs, en haut (le champ
 * de saisie de la discussion reste libre). */
const ECRANS_A_ONGLETS = new Set(['/', '/chat', '/equipe', '/approbations', '/taches']);
const HAUTEUR_BARRE_ONGLETS = 72;
const LARGEUR = 196;

/**
 * Fenêtre flottante du navigateur du PC : dès qu'un agent s'en sert, une vignette en direct s'ouvre sur
 * toutes les pages. Toucher la vignette ouvre l'écran complet (reprise de main) ; × la cache jusqu'à la
 * prochaine série d'actions. Même règle que Mbiling Web et Desktop ; réglages dans la Console.
 */
export function FenetreNavigateur() {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const chemin = usePathname();
  const gestion = useGestionSession();
  const premierPlan = usePremierPlan();
  const appel = useCallback<Appel>((ch, init) => gestion.appel(ch, init), [gestion]);

  const [activite, setActivite] = useState<Activite>(ACTIVITE_NULLE);
  const [fermeePour, setFermeePour] = useState<number | null>(null);
  const [vignette, setVignette] = useState<string | null>(null);

  useEffect(() => {
    if (!premierPlan) return;
    let vivant = true;
    const relever = async () => {
      try {
        const a = await chargerActivite(appel);
        if (vivant) setActivite(a);
      } catch {
        if (vivant) setActivite(ACTIVITE_NULLE);
      }
    };
    void relever();
    const minuteur = setInterval(() => void relever(), RYTHME_ACTIVITE_MS);
    return () => {
      vivant = false;
      clearInterval(minuteur);
    };
  }, [appel, premierPlan]);

  const visible = premierPlan && fenetreVisible(activite, fermeePour, chemin);
  // Qui travaille et ce qu'il fait, à la première personne : relevé seulement quand la fenêtre est ouverte.
  const { recit, charge } = useRecit(appel, visible);
  const { courant } = useLecture(recit.gestes, charge);
  const photo = usePhoto(appel, recit.profil, recit.agent?.photo === true);
  const nom = recit.agent?.nom || t('navigateur.votreAgent');

  useEffect(() => {
    if (!visible) return;
    let vivant = true;
    let enCours = false;
    const rafraichir = async () => {
      if (enCours) return;
      enCours = true;
      try {
        const onglet = (await chargerOnglets(appel))[0]?.id;
        const uri = onglet ? await chargerImage(appel, onglet) : null;
        if (vivant && uri) setVignette(uri);
      } catch {
        // La vignette garde sa dernière image ; le tour suivant réessaie.
      } finally {
        enCours = false;
      }
    };
    void rafraichir();
    const minuteur = setInterval(() => void rafraichir(), RYTHME_VIGNETTE_MS);
    return () => {
      vivant = false;
      clearInterval(minuteur);
    };
  }, [appel, visible]);

  if (!visible) return null;

  const position = ECRANS_A_ONGLETS.has(chemin)
    ? { bottom: marges.bottom + HAUTEUR_BARRE_ONGLETS + 12 }
    : { top: marges.top + 64 };

  return (
    <View pointerEvents="box-none" style={[styles.ancre, position]}>
      <View style={[styles.carte, { backgroundColor: c.surface, borderColor: c.bordure }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('navigateur.fenetreOuvrir')}
          onPress={() => router.push('/navigateur')}
        >
          <View style={styles.entete}>
            <AvatarAgent nom={nom} photo={photo} taille={24} auTravail />
            <View style={styles.textes}>
              <Text numberOfLines={1} style={[styles.titre, { color: c.texte }]}>
                {nom}
              </Text>
              <View style={styles.statut}>
                <Text numberOfLines={1} style={[styles.statutTexte, { color: c.accentTexte }]}>
                  {courant?.texte ?? t('navigateur.fenetreTitre')}
                </Text>
                {courant?.etat === 'en_cours' ? <Points /> : null}
              </View>
            </View>
          </View>
          {vignette ? (
            <Image source={{ uri: vignette }} style={styles.image} resizeMode="cover" accessibilityLabel={t('navigateur.alt')} />
          ) : (
            <View style={[styles.image, { backgroundColor: c.surfaceHaute }]} />
          )}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('navigateur.fenetreFermer')}
          hitSlop={10}
          onPress={() => setFermeePour(activite.debut)}
          style={[styles.fermer, { backgroundColor: c.surfaceHaute }]}
        >
          <Svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke={c.texte as string} strokeWidth={2.4} strokeLinecap="round">
            <Path d="M6 6l12 12M18 6 6 18" />
          </Svg>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  ancre: { position: 'absolute', right: 12 },
  carte: {
    width: LARGEUR,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    elevation: 8,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  entete: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 7, paddingRight: 30 },
  textes: { flex: 1 },
  titre: { fontFamily: famille.texteFort, fontSize: 11 },
  statut: { flexDirection: 'row', alignItems: 'center' },
  statutTexte: { flexShrink: 1, fontFamily: famille.texte, fontSize: 10 },
  image: { width: LARGEUR, height: Math.round(LARGEUR / 1.6) },
  fermer: { position: 'absolute', top: 5, right: 6, width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
});
