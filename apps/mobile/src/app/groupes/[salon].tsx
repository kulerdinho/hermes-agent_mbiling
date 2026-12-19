import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { MenuMention } from '@/composants/groupes/MenuMention';
import { MessageGroupe } from '@/composants/groupes/MessageGroupe';
import { PastilleMembre } from '@/composants/groupes/PastilleMembre';
import { BandePiecesGroupe, type PieceGroupe } from '@/composants/groupes/PiecesGroupe';
import { IconeMicro, IconeTrombone } from '@/composants/Icones';
import { MenuPieces } from '@/composants/PiecesJointes';
import { choisirDocuments, choisirPhotos, prendrePhoto, type Choix } from '@/discussion/choixPieces';
import { PIECES_MAX } from '@/discussion/pieces';
import { ecrireLocal, partagerFichier } from '@/groupes/fichiersGroupe';
import {
  basculerMention,
  chargerSalons,
  cibleReponse,
  citationDe,
  COULEURS,
  corpsEnvoi,
  couleursMembres,
  debutMention,
  echoLocal,
  fusionnerEvenements,
  INTERVALLE_MS,
  insererMention,
  jointsDe,
  lireEtatSalon,
  lireJournal,
  membresEnCours,
  messageErreur,
  messagesAffiches,
  natureGroupe,
  nomAgentGroupe,
  nomMembre,
  prefixerReponse,
  PROFIL_VOIX,
  retirerReponse,
  suggestionsMention,
  telechargerJoint,
  televerserPiece,
  texteEvenement,
  type Activite,
  type EvenementGroupe,
  type Joint,
  type Membre,
  type Salon,
} from '@/groupes/groupes';
import { nouvelId, useAgentsGroupes, useRequeteGroupes } from '@/groupes/useGroupes';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';
import { useDictee } from '@/voix/useDictee';

type Reponse = { membre: Membre; nom: string; citation: string; fil?: string };

/**
 * Le fil d'un groupe : les messages des agents et les vôtres, relus toutes les 1,5 s ; la saisie
 * envoie au groupe, « @ » vise un agent, le trombone joint des fichiers (envoyés au salon aussitôt
 * choisis), le micro dicte. Même logique que la page « Groupes » de Mbiling Web.
 */
export default function EcranGroupe() {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const params = useLocalSearchParams<{ salon: string; archive?: string }>();
  const roomId = String(params.salon);
  const archive = params.archive === '1';
  const { requete, connecte } = useRequeteGroupes();
  const { agents } = useAgentsGroupes();

  const [salon, setSalon] = useState<Salon | null | undefined>(undefined);
  const [sujet, setSujet] = useState('');
  const [evenements, setEvenements] = useState<EvenementGroupe[]>([]);
  const [activite, setActivite] = useState<Activite[]>([]);
  const [saisie, setSaisie] = useState('');
  const [reponse, setReponse] = useState<Reponse | null>(null);
  const [pieces, setPieces] = useState<PieceGroupe[]>([]);
  const [menuPieces, setMenuPieces] = useState(false);
  const [apercus, setApercus] = useState<Record<string, string>>({});
  const apercusDemandes = useRef(new Set<string>());
  const [erreur, setErreur] = useState('');
  const curseur = useRef(0);
  const lireMaintenant = useRef<() => void>(() => undefined);
  const saisieRef = useRef<TextInputInstance>(null);

  const ajouterDictee = useCallback((texte: string) => setSaisie((s) => (s.trim() ? `${s.trimEnd()} ${texte}` : texte)), []);
  const dictee = useDictee(PROFIL_VOIX, ajouterDictee);

  // Le groupe (nom, membres), lu dans la liste où il se trouve.
  useEffect(() => {
    if (!connecte) return;
    let vivant = true;
    chargerSalons(requete, archive)
      .then((liste) => vivant && setSalon(liste.find((s) => s.room_id === roomId) ?? null))
      .catch((e: unknown) => vivant && setErreur(t('groupes.erreurListe').replace('{erreur}', messageErreur(e))));
    return () => {
      vivant = false;
    };
  }, [connecte, requete, archive, roomId]);

  // Son sujet, puis son journal (relu à partir du dernier numéro vu) et qui y écrit.
  useEffect(() => {
    if (!connecte) return;
    let vivant = true;
    lireEtatSalon(requete, roomId)
      .then((s) => vivant && setSujet(s.sujet))
      .catch(() => undefined);
    const lire = async () => {
      lireEtatSalon(requete, roomId)
        .then((s) => {
          if (!vivant) return;
          setActivite((avant) => (JSON.stringify(avant) === JSON.stringify(s.activite) ? avant : s.activite));
        })
        .catch(() => undefined);
      try {
        const r = await lireJournal(requete, roomId, curseur.current, () => vivant);
        if (!vivant) return;
        curseur.current = Math.max(curseur.current, r.curseur);
        if (r.evenements.length) setEvenements((anciens) => fusionnerEvenements(anciens, r.evenements));
        setErreur((avant) => (avant === t('groupes.erreurFil') ? '' : avant));
      } catch {
        if (vivant) setErreur(t('groupes.erreurFil'));
      }
    };
    lireMaintenant.current = () => void lire();
    void lire();
    const minuteur = setInterval(() => void lire(), INTERVALLE_MS);
    return () => {
      vivant = false;
      clearInterval(minuteur);
    };
  }, [connecte, requete, roomId]);

  /** Relit un fichier d'un message du salon et l'écrit sur le téléphone. */
  const lireJointLocal = useCallback(
    async (e: EvenementGroupe, j: Joint) => {
      const f = await telechargerJoint(requete, roomId, e.event_id, j);
      return { uri: await ecrireLocal(f.base64, f.nom), nom: f.nom, mime: f.mime };
    },
    [requete, roomId],
  );

  // Les images des messages s'affichent en vignette : chacune est lue une fois dans le salon.
  useEffect(() => {
    for (const e of evenements) {
      if (e.seq <= 0) continue;
      for (const j of jointsDe(e)) {
        if (j.kind !== 'image' || apercusDemandes.current.has(j.attachment_id)) continue;
        apercusDemandes.current.add(j.attachment_id);
        lireJointLocal(e, j)
          .then((f) => setApercus((a) => ({ ...a, [j.attachment_id]: f.uri })))
          .catch(() => apercusDemandes.current.delete(j.attachment_id));
      }
    }
  }, [evenements, lireJointLocal]);

  const telecharger = (e: EvenementGroupe, j: Joint) => {
    lireJointLocal(e, j)
      .then((f) => partagerFichier(f.uri, f.mime, f.nom))
      .catch((err: unknown) =>
        setErreur(t('groupes.erreurTelecharger').replace('{nom}', j.name).replace('{erreur}', messageErreur(err))),
      );
  };

  /** Envoie un message de l'utilisateur au groupe ; faux s'il n'a pas pu partir. */
  const envoyerTexte = async (texte: string, joints: Joint[] = []): Promise<boolean> => {
    if (!texte && joints.length === 0) return false;
    const id = nouvelId();
    // Une réponse poursuit le fil du message cité ; le « @nom » du texte vise l'agent.
    const fil = reponse?.fil ?? id;
    setReponse(null);
    const echo = echoLocal(id, texte, fil, joints, Date.now());
    setEvenements((anciens) => [...anciens, echo]);
    try {
      await requete('groups.send', corpsEnvoi(roomId, id, texte, fil, joints));
      lireMaintenant.current();
      return true;
    } catch (e) {
      setEvenements((anciens) => anciens.filter((a) => a.seq !== echo.seq));
      setErreur(t('groupes.erreurEnvoi').replace('{erreur}', messageErreur(e)));
      return false;
    }
  };

  const envoiPieces = pieces.some((p) => !p.joint && !p.erreur);
  const prets = pieces.filter((p) => p.joint);
  const pret = (!!saisie.trim() || prets.length > 0) && !envoiPieces;

  const envoyer = async () => {
    const texte = saisie.trim();
    if ((!texte && prets.length === 0) || envoiPieces) return;
    const joints = prets.map((p) => p.joint!);
    const gardees = pieces;
    setSaisie('');
    setPieces([]);
    setMenuPieces(false);
    if (!(await envoyerTexte(texte, joints))) {
      setSaisie(texte);
      setPieces(gardees);
    }
  };

  /** Envoie chaque fichier choisi au salon ; il part avec le message une fois envoyé. */
  const ajouterPieces = async (source: 'photos' | 'camera' | 'documents') => {
    setMenuPieces(false);
    const restantes = PIECES_MAX - pieces.length;
    if (restantes <= 0) {
      setErreur(t('pieces.tropDePieces'));
      return;
    }
    let choix: Choix;
    try {
      choix = source === 'photos' ? await choisirPhotos(restantes) : source === 'camera' ? await prendrePhoto() : await choisirDocuments();
    } catch {
      setErreur(t('pieces.echec'));
      return;
    }
    if (choix.refus === 'camera') setErreur(t('pieces.cameraRefusee'));
    else if (choix.tropGrosses.length) setErreur(`${t('pieces.tropGrosse')} ${choix.tropGrosses.join(', ')}`);
    const nouvelles = choix.pieces.slice(0, restantes).map((p) => {
      const mime = p.mime || 'application/octet-stream';
      const nature = natureGroupe(mime, p.nom);
      return { piece: { cle: p.cle, nom: p.nom, nature, mime, taille: p.taille, apercu: nature === 'image' ? p.uri : undefined } as PieceGroupe, base64: p.base64 };
    });
    if (!nouvelles.length) return;
    setPieces((l) => [...l, ...nouvelles.map((n) => n.piece)]);
    for (const n of nouvelles) {
      try {
        const joint = await televerserPiece(requete, roomId, nouvelId(), { nom: n.piece.nom, mime: n.piece.mime, base64: n.base64 });
        if (n.piece.apercu) {
          apercusDemandes.current.add(joint.attachment_id);
          setApercus((a) => ({ ...a, [joint.attachment_id]: n.piece.apercu! }));
        }
        setPieces((l) => l.map((x) => (x.cle === n.piece.cle ? { ...x, joint } : x)));
      } catch (e) {
        const message = messageErreur(e);
        setPieces((l) => l.map((x) => (x.cle === n.piece.cle ? { ...x, erreur: message } : x)));
        setErreur(t('groupes.erreurJoindre').replace('{nom}', n.piece.nom).replace('{erreur}', message));
      }
    }
  };

  const couleurs = useMemo(() => couleursMembres(salon ?? undefined), [salon]);
  const enCours = membresEnCours(activite);
  const nomDeMembre = (id: string) => nomAgentGroupe(salon?.members.find((m) => m.member_id === id)?.profile ?? id, agents);

  const repondreA = (e: EvenementGroupe) => {
    const cible = cibleReponse(e, salon ?? undefined);
    if (!cible) return;
    setReponse({ membre: cible.membre, nom: nomMembre(cible.membre, agents), citation: citationDe(texteEvenement(e)), fil: cible.fil });
    setSaisie((s) => prefixerReponse(s, cible.membre));
    setTimeout(() => saisieRef.current?.focus(), 0);
  };

  // « @… » en cours de frappe à la fin de la saisie : les agents du groupe sont proposés.
  const mentionOuverte = debutMention(saisie) !== null;
  const suggestions = salon ? suggestionsMention(saisie, salon.members, agents) : [];
  const mentionner = (m: Membre) => {
    setSaisie((s) => insererMention(s, m));
    saisieRef.current?.focus();
  };

  const messages = useMemo(() => [...messagesAffiches(evenements)].reverse(), [evenements]);
  const montrerMicro = (!saisie.trim() && pieces.length === 0) || dictee.etat !== 'repos';
  const erreurAffichee = dictee.erreur || erreur;

  const enteteMembres = salon?.members.slice(0, 3) ?? [];

  return (
    <KeyboardAvoidingView style={[styles.racine, { backgroundColor: c.fond }]} behavior="padding">
      <View style={[styles.entete, { paddingTop: marges.top + 8, borderBottomColor: c.barreBordure, backgroundColor: c.barre }]}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('discussion.retour')} onPress={() => router.back()} hitSlop={8} style={styles.icone}>
          <Svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke={c.texte} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <Path d="M15 6l-6 6 6 6" />
          </Svg>
        </Pressable>
        <View style={styles.empile}>
          {enteteMembres.map((m, i) => (
            <View key={m.member_id ?? i} style={i > 0 ? styles.empileDecale : undefined}>
              <PastilleMembre nom={nomMembre(m, agents)} couleur={couleurs.get(m.profile || m.member_id || '') ?? COULEURS[0]} taille={32} />
            </View>
          ))}
        </View>
        <View style={styles.enteteTextes}>
          <Text accessibilityRole="header" numberOfLines={1} style={[styles.nom, { color: c.texte }]}>
            {salon?.name ?? ''}
          </Text>
          <Text numberOfLines={1} style={[styles.statut, { color: c.texteDiscret }]}>
            {salon ? t('groupes.nbAgents').replace('{n}', String(salon.members.length)) : ''}
          </Text>
        </View>
      </View>

      {salon ? (
        <View style={[styles.bandeau, { borderBottomColor: c.barreBordure }]}>
          {sujet ? (
            <Text numberOfLines={2} style={[styles.sujet, { color: c.texteDiscret }]}>
              {t('groupes.sujetLigne').replace('{sujet}', sujet)}
            </Text>
          ) : null}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.puces}>
            {salon.members.map((m, i) => (
              <View key={m.member_id ?? i} style={[styles.puce, { backgroundColor: c.surface, borderColor: c.bordure }]}>
                <View style={[styles.point, { backgroundColor: COULEURS[i % COULEURS.length] }]} />
                <Text style={[styles.puceTexte, { color: c.texte }]}>{nomMembre(m, agents)}</Text>
              </View>
            ))}
          </ScrollView>
        </View>
      ) : null}

      {salon === undefined ? (
        <View style={styles.centre}>
          <ActivityIndicator color={c.accentTexte} />
          <Text style={[styles.aide, { color: c.texteDiscret }]}>{t('groupes.chargement')}</Text>
        </View>
      ) : salon === null ? (
        <View style={styles.centre}>
          <Text style={[styles.aide, { color: c.texteDiscret }]}>{t('groupes.introuvable')}</Text>
        </View>
      ) : messages.length === 0 ? (
        <View style={styles.centre}>
          <Text style={[styles.aide, { color: c.texteDiscret }]}>{t('groupes.vide')}</Text>
        </View>
      ) : (
        <FlatList
          inverted
          data={messages}
          keyExtractor={(e) => String(e.seq)}
          contentContainerStyle={styles.liste}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) => (
            <MessageGroupe
              evenement={item}
              salon={salon}
              agents={agents}
              couleurs={couleurs}
              evenements={evenements}
              activite={activite}
              apercus={apercus}
              onTelecharger={telecharger}
              onRepondre={repondreA}
            />
          )}
        />
      )}

      {erreurAffichee ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            dictee.effacerErreur();
            setErreur('');
          }}
          style={[styles.erreur, { backgroundColor: c.surface, borderTopColor: c.barreBordure }]}
        >
          <Text style={[styles.aide, { color: c.danger }]}>{erreurAffichee}</Text>
        </Pressable>
      ) : null}

      {salon ? (
        <>
          {/* Qui écrit : toujours visible juste au-dessus de la saisie. */}
          <View style={styles.ecrit} accessibilityLiveRegion="polite">
            {enCours.length > 0 ? (
              <>
                <ActivityIndicator size="small" color={c.accentTexte} />
                <Text numberOfLines={1} style={[styles.ecritTexte, { color: c.texteDiscret }]}>
                  {(enCours.length > 1 ? t('groupes.ecrivent') : t('groupes.ecrit')).replace('{noms}', enCours.map(nomDeMembre).join(', '))}
                </Text>
              </>
            ) : null}
          </View>

          {mentionOuverte && !menuPieces ? <MenuMention suggestions={suggestions} agents={agents} couleurs={couleurs} onChoisir={mentionner} /> : null}

          {reponse ? (
            <View style={[styles.reponse, { borderLeftColor: c.accent, backgroundColor: c.surface }]}>
              <View style={styles.reponseTextes}>
                <Text style={[styles.reponseNom, { color: c.accentTexte }]}>{t('groupes.reponseA').replace('{nom}', reponse.nom)}</Text>
                <Text numberOfLines={2} style={[styles.reponseCitation, { color: c.texteDiscret }]}>
                  {reponse.citation}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('groupes.annulerReponse')}
                hitSlop={8}
                onPress={() => {
                  setSaisie((s) => retirerReponse(s, reponse.membre));
                  setReponse(null);
                }}
              >
                <Text style={[styles.croix, { color: c.texteDiscret }]}>×</Text>
              </Pressable>
            </View>
          ) : null}

          {menuPieces ? <MenuPieces onChoisir={(source) => void ajouterPieces(source)} /> : null}
          {pieces.length ? (
            <View style={{ backgroundColor: c.barre }}>
              <BandePiecesGroupe pieces={pieces} onRetirer={(cle) => setPieces((l) => l.filter((p) => p.cle !== cle))} />
            </View>
          ) : null}

          <View style={[styles.composeur, { paddingBottom: marges.bottom + 10, backgroundColor: c.barre, borderTopColor: c.barreBordure }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('groupes.mentionner')}
              onPress={() => {
                setSaisie((s) => basculerMention(s));
                saisieRef.current?.focus();
              }}
              style={[styles.rond, { borderColor: c.bordure, backgroundColor: c.surface }]}
            >
              <Svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke={c.accentTexte} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                <Circle cx={12} cy={12} r={4} />
                <Path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8" />
              </Svg>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('pieces.joindre')}
              accessibilityState={{ expanded: menuPieces, disabled: !connecte }}
              disabled={!connecte}
              onPress={() => setMenuPieces((m) => !m)}
              style={[styles.trombone, { backgroundColor: menuPieces ? c.surface : 'transparent' }]}
            >
              <IconeTrombone couleur={menuPieces ? c.accentTexte : c.texteDiscret} taille={22} />
            </Pressable>
            <TextInput
              ref={saisieRef}
              value={saisie}
              onChangeText={setSaisie}
              placeholder={
                dictee.etat === 'ecoute' ? t('voix.ecoute') : dictee.etat === 'transcription' ? t('voix.transcription') : t('groupes.saisie')
              }
              placeholderTextColor={c.texteDiscret}
              accessibilityLabel={t('groupes.saisie')}
              multiline
              style={[styles.saisie, { color: c.texte, backgroundColor: c.fond, borderColor: c.bordure }]}
            />
            {montrerMicro ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={dictee.etat === 'ecoute' ? t('voix.terminer') : t('voix.dicter')}
                accessibilityState={{ busy: dictee.etat === 'transcription', disabled: !connecte }}
                disabled={dictee.etat === 'transcription' || !connecte}
                onPress={() => void dictee.basculer()}
                style={[
                  styles.bouton,
                  dictee.etat === 'ecoute' ? { backgroundColor: c.danger } : { backgroundColor: c.surface, borderColor: c.bordure, borderWidth: 1 },
                ]}
              >
                {dictee.etat === 'transcription' ? (
                  <ActivityIndicator color={c.accentTexte} />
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
                accessibilityLabel={envoiPieces ? t('groupes.envoiFichiers') : t('groupes.envoyer')}
                accessibilityState={{ disabled: !pret }}
                disabled={!pret}
                onPress={() => void envoyer()}
                style={[styles.bouton, { backgroundColor: c.accent, opacity: pret ? 1 : 0.45 }]}
              >
                <Svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke={c.surAccent} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
                  <Path d="M12 19V5M6 11l6-6 6 6" />
                </Svg>
              </Pressable>
            )}
          </View>
        </>
      ) : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  racine: { flex: 1 },
  entete: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, paddingBottom: 10, borderBottomWidth: 1 },
  icone: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  empile: { flexDirection: 'row', paddingLeft: 2 },
  empileDecale: { marginLeft: -10 },
  enteteTextes: { flex: 1, minWidth: 0, marginLeft: 4 },
  nom: { fontFamily: famille.texteGras, fontSize: 15.5 },
  statut: { fontFamily: famille.texte, fontSize: 12 },
  bandeau: { paddingTop: 8, paddingBottom: 8, gap: 6, borderBottomWidth: 1 },
  sujet: { fontFamily: famille.texte, fontSize: 13, paddingHorizontal: 14 },
  puces: { gap: 6, paddingHorizontal: 14 },
  puce: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, height: 28 },
  point: { width: 7, height: 7, borderRadius: 4 },
  puceTexte: { fontFamily: famille.texteFort, fontSize: 12 },
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 24 },
  aide: { fontFamily: famille.texte, fontSize: 14, textAlign: 'center' },
  liste: { paddingHorizontal: 12, paddingVertical: 12, gap: 12 },
  erreur: { paddingHorizontal: 16, paddingVertical: 10, borderTopWidth: 1 },
  ecrit: { height: 26, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14 },
  ecritTexte: { flex: 1, fontFamily: famille.texte, fontSize: 12 },
  reponse: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginHorizontal: 12, marginBottom: 8, borderLeftWidth: 3, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12 },
  reponseTextes: { flex: 1 },
  reponseNom: { fontFamily: famille.texteFort, fontSize: 12.5 },
  reponseCitation: { fontFamily: famille.texte, fontSize: 12.5 },
  croix: { fontFamily: famille.texteFort, fontSize: 20, lineHeight: 22 },
  composeur: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, paddingHorizontal: 10, paddingTop: 10, borderTopWidth: 1 },
  rond: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  trombone: { width: 36, height: 44, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  saisie: { flex: 1, minHeight: 44, maxHeight: 130, borderWidth: 1, borderRadius: 22, paddingHorizontal: 16, paddingTop: 11, paddingBottom: 11, fontFamily: famille.texte, fontSize: 14.5 },
  bouton: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
});
