import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path, Rect } from 'react-native-svg';

import { nomAgent } from '@/cloud/agents';
import { useDiscussion } from '@/cloud/CanalContexte';
import { AvatarAgent } from '@/composants/AvatarAgent';
import { BulleDiscussion } from '@/composants/BulleDiscussion';
import { ChoixModele } from '@/composants/ChoixModele';
import { IconeMicro, IconeTelephone, IconeTrombone } from '@/composants/Icones';
import { MenuPendant } from '@/composants/MenuPendant';
import { PaletteCommandes } from '@/composants/PaletteCommandes';
import { BandePieces, MenuPieces } from '@/composants/PiecesJointes';
import { enCoursDeCommande, estCommande, type Suggestion } from '@/discussion/commandes';
import type { ModeEnvoi } from '@/discussion/transcription';
import { ModeAppel } from '@/composants/ModeAppel';
import { choisirDocuments, choisirPhotos, prendrePhoto, type Choix } from '@/discussion/choixPieces';
import { PIECES_MAX, type PieceEnvoi } from '@/discussion/pieces';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';
import { useDictee } from '@/voix/useDictee';

/** Discussion avec un agent : historique, réponse en direct, activité des outils, Stop. */
export default function EcranDiscussion() {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const params = useLocalSearchParams<{ profil: string; session: string; nom?: string }>();
  const profil = String(params.profil);
  const nom = nomAgent(profil, params.nom ? String(params.nom) : '');
  const idStocke = params.session && params.session !== 'nouvelle' ? String(params.session) : null;

  const { discussion, etat } = useDiscussion(profil, idStocke);
  const [brouillon, setBrouillon] = useState('');
  const [appelOuvert, setAppelOuvert] = useState(false);
  const [pieces, setPieces] = useState<PieceEnvoi[]>([]);
  const [menuPieces, setMenuPieces] = useState(false);
  const [erreurPieces, setErreurPieces] = useState('');
  const ajouterDicte = useCallback((texte: string) => setBrouillon((b) => (b.trim() ? `${b.trimEnd()} ${texte}` : texte)), []);
  const dictee = useDictee(profil, ajouterDicte);
  const { bulles, enCours } = etat.transcription;

  const statut =
    etat.canal === 'reconnexion' || etat.canal === 'connexion'
      ? t('discussion.reconnexion')
      : etat.canal === 'ferme'
        ? t('discussion.horsLigne')
        : enCours
          ? t('discussion.travaille')
          : t('discussion.disponible');

  // Commandes « / » : la liste suit la frappe du nom (la dernière réponse reste affichée en attendant).
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const enCommande = enCoursDeCommande(brouillon);
  useEffect(() => {
    if (!enCommande) return;
    let vivant = true;
    const minuterie = setTimeout(() => {
      void discussion.suggestions(brouillon).then((liste) => {
        if (vivant) setSuggestions(liste);
      });
    }, 150);
    return () => {
      vivant = false;
      clearTimeout(minuterie);
    };
  }, [brouillon, enCommande, discussion]);
  const montrerPalette = enCommande && suggestions.length > 0 && !menuPieces;

  const pret = !!brouillon.trim() || pieces.length > 0;
  // Message écrit pendant que l'agent travaille : on demande quoi en faire.
  const [menuPendant, setMenuPendant] = useState(false);
  const envoyer = (mode?: ModeEnvoi) => {
    if (!pret) return;
    if (!pieces.length && estCommande(brouillon)) {
      const saisie = brouillon;
      setBrouillon('');
      void discussion.commande(saisie).then((suite) => {
        if (suite) setBrouillon(suite);
      });
      return;
    }
    if (enCours && !mode) {
      setMenuPieces(false);
      setMenuPendant(true);
      return;
    }
    setMenuPendant(false);
    discussion.envoyer(brouillon, pieces, mode ?? 'normal');
    setBrouillon('');
    setPieces([]);
    setMenuPieces(false);
  };
  const montrerStop = enCours && !pret;
  const montrerMicro = !montrerStop && (!pret || dictee.etat !== 'repos');

  const ajouterPieces = async (source: 'photos' | 'camera' | 'documents') => {
    setMenuPieces(false);
    setErreurPieces('');
    const restantes = PIECES_MAX - pieces.length;
    if (restantes <= 0) {
      setErreurPieces(t('pieces.tropDePieces'));
      return;
    }
    let choix: Choix;
    try {
      choix = source === 'photos' ? await choisirPhotos(restantes) : source === 'camera' ? await prendrePhoto() : await choisirDocuments();
    } catch {
      setErreurPieces(t('pieces.echec'));
      return;
    }
    if (choix.refus === 'camera') setErreurPieces(t('pieces.cameraRefusee'));
    else if (choix.tropGrosses.length) setErreurPieces(`${t('pieces.tropGrosse')} ${choix.tropGrosses.join(', ')}`);
    if (choix.pieces.length) setPieces((l) => [...l, ...choix.pieces].slice(0, PIECES_MAX));
  };
  const erreurAffichee = dictee.erreur || erreurPieces;

  return (
    <KeyboardAvoidingView style={[styles.racine, { backgroundColor: c.fond }]} behavior="padding">
      <View style={[styles.entete, { paddingTop: marges.top + 8, borderBottomColor: c.barreBordure, backgroundColor: c.fond }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('discussion.retour')} onPress={() => router.back()} hitSlop={8} style={styles.retour}>
          <Svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke={c.texte} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <Path d="M19 12H5M11 6l-6 6 6 6" />
          </Svg>
        </Pressable>
        <AvatarAgent nom={nom} cle={profil} taille={42} />
        <View style={styles.enteteTextes}>
          <Text accessibilityRole="header" numberOfLines={1} style={[styles.nom, { color: c.texte }]}>
            {nom}
          </Text>
          <Text style={[styles.statut, { color: enCours && etat.canal === 'ouvert' ? c.succes : c.texteDiscret }]}>{statut}</Text>
        </View>
        <ChoixModele discussion={discussion} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('appel.appeler')}
          onPress={() => {
            if (dictee.etat === 'repos') setAppelOuvert(true);
          }}
          hitSlop={6}
          style={styles.retour}
        >
          <IconeTelephone couleur={c.texte} taille={22} />
        </Pressable>
      </View>

      {etat.chargement ? (
        <View style={styles.centre}>
          <ActivityIndicator color={c.accent} />
          <Text style={[styles.aide, { color: c.texteDiscret }]}>{t('discussion.chargement')}</Text>
        </View>
      ) : etat.erreurChargement ? (
        <View style={styles.centre}>
          <Text style={[styles.aide, { color: c.danger }]}>{t('discussion.erreurChargement')}</Text>
        </View>
      ) : bulles.length === 0 ? (
        <View style={styles.centre}>
          <Text style={[styles.aide, { color: c.texteDiscret }]}>{t('discussion.vide')}</Text>
        </View>
      ) : (
        <FlatList
          inverted
          data={[...bulles].reverse()}
          keyExtractor={(b) => b.cle}
          contentContainerStyle={styles.liste}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) => (
            <BulleDiscussion
              bulle={item}
              profil={profil}
              onRenvoyer={(cle) => discussion.renvoyer(cle)}
              onRepondre={(id, choix) => discussion.repondre(id, choix)}
              onRepondreQuestion={(id, reponse) => void discussion.repondreQuestion(id, reponse)}
            />
          )}
        />
      )}

      {erreurAffichee ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            dictee.effacerErreur();
            setErreurPieces('');
          }}
          style={[styles.erreurVoix, { backgroundColor: c.surface, borderTopColor: c.barreBordure }]}
        >
          <Text style={[styles.aide, { color: c.danger }]}>{erreurAffichee}</Text>
        </Pressable>
      ) : null}

      {montrerPalette ? <PaletteCommandes suggestions={suggestions} onChoisir={(s) => setBrouillon(`${s.commande} `)} /> : null}
      {menuPendant && enCours && pret ? (
        <MenuPendant avecPieces={pieces.length > 0} onChoisir={(mode) => envoyer(mode)} onFermer={() => setMenuPendant(false)} />
      ) : null}
      {menuPieces ? <MenuPieces onChoisir={(source) => void ajouterPieces(source)} /> : null}
      {pieces.length ? (
        <View style={{ backgroundColor: c.barre }}>
          <BandePieces pieces={pieces} onRetirer={(cle) => setPieces((l) => l.filter((p) => p.cle !== cle))} />
        </View>
      ) : null}

      <View style={[styles.composeur, { paddingBottom: marges.bottom + 10, backgroundColor: c.barre, borderTopColor: c.barreBordure }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('pieces.joindre')}
          accessibilityState={{ expanded: menuPieces }}
          onPress={() => setMenuPieces((m) => !m)}
          style={[styles.boutonTrombone, { backgroundColor: menuPieces ? c.surface : 'transparent' }]}
        >
          <IconeTrombone couleur={menuPieces ? c.accent : c.texteDiscret} taille={22} />
        </Pressable>
        <TextInput
          value={brouillon}
          onChangeText={setBrouillon}
          placeholder={
            dictee.etat === 'ecoute' ? t('voix.ecoute') : dictee.etat === 'transcription' ? t('voix.transcription') : `${t('discussion.ecrire')} ${nom}…`
          }
          placeholderTextColor={c.texteDiscret}
          accessibilityLabel={`${t('discussion.ecrire')} ${nom}`}
          multiline
          style={[styles.saisie, { color: c.texte, backgroundColor: c.surface, borderColor: c.bordure }]}
        />
        {montrerStop ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('discussion.arreter')}
            onPress={() => discussion.arreter()}
            style={[styles.bouton, { backgroundColor: c.surface, borderColor: c.danger, borderWidth: 1.5 }]}
          >
            <Svg width={16} height={16} viewBox="0 0 24 24">
              <Rect x={5} y={5} width={14} height={14} rx={2.5} fill={c.danger} />
            </Svg>
          </Pressable>
        ) : montrerMicro ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={dictee.etat === 'ecoute' ? t('voix.terminer') : t('voix.dicter')}
            accessibilityState={{ busy: dictee.etat === 'transcription' }}
            disabled={dictee.etat === 'transcription'}
            onPress={() => void dictee.basculer()}
            style={[
              styles.bouton,
              dictee.etat === 'ecoute'
                ? { backgroundColor: c.danger }
                : { backgroundColor: c.surface, borderColor: c.bordure, borderWidth: 1 },
            ]}
          >
            {dictee.etat === 'transcription' ? (
              <ActivityIndicator color={c.accent} />
            ) : dictee.etat === 'ecoute' ? (
              <Svg width={16} height={16} viewBox="0 0 24 24">
                <Rect x={5} y={5} width={14} height={14} rx={2.5} fill="#FFFFFF" />
              </Svg>
            ) : (
              <IconeMicro couleur={c.texte} taille={22} />
            )}
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('discussion.envoyer')}
            accessibilityState={{ disabled: !pret }}
            disabled={!pret}
            onPress={() => envoyer()}
            style={[styles.bouton, { backgroundColor: c.accent, opacity: pret ? 1 : 0.45 }]}
          >
            <Svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke={c.surAccent} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
              <Path d="M12 19V5M5 12l7-7 7 7" />
            </Svg>
          </Pressable>
        )}
      </View>

      <ModeAppel
        visible={appelOuvert}
        profil={profil}
        nom={nom}
        discussion={discussion}
        transcription={etat.transcription}
        onFermer={() => setAppelOuvert(false)}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  racine: { flex: 1 },
  entete: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, paddingBottom: 12, borderBottomWidth: 1 },
  retour: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  enteteTextes: { flex: 1, gap: 2 },
  nom: { fontFamily: famille.titre, fontSize: 17 },
  statut: { fontFamily: famille.texteMoyen, fontSize: 12 },
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 24 },
  aide: { fontFamily: famille.texte, fontSize: 14, textAlign: 'center' },
  liste: { paddingHorizontal: 14, paddingVertical: 14, gap: 10 },
  composeur: { flexDirection: 'row', alignItems: 'flex-end', gap: 10, paddingHorizontal: 12, paddingTop: 10, borderTopWidth: 1 },
  saisie: { flex: 1, minHeight: 48, maxHeight: 130, borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, paddingTop: 13, paddingBottom: 13, fontFamily: famille.texte, fontSize: 15 },
  boutonTrombone: { width: 40, height: 48, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  erreurVoix: { paddingHorizontal: 16, paddingVertical: 10, borderTopWidth: 1 },
  bouton: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
});
