/**
 * Étape 4 des premiers pas : un vrai petit chat avec l'agent principal, comme Mbiling Web. La
 * consigne de l'entretien (réglée dans Management) part en message caché ; l'agent pose ses
 * questions une à une, puis termine par un bloc ```mission``` que l'on cache et qui déclenche la
 * mise en place. Passe par le canal en direct de l'application (`/api/ws`).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';

import {
  PARAMS_CREATION,
  bullesFin,
  bullesPendant,
  initiale,
  paramsConsigne,
  paramsReponse,
  peutTerminer,
  type Bulle,
  type Mission,
} from '@/accueil/accueil';
import { useCanal, useEtatCanal } from '@/cloud/CanalContexte';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

import { Aide, CadrePremiersPas, Champ, Lien, Titre, couleursAccueil } from './Habillage';

const erreurDe = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function EntretienAgent({
  consigne,
  questions,
  agent,
  photo,
  titre,
  aide,
  texteBoutonPasser,
  fini,
  changerCerveau,
}: {
  consigne: string;
  questions: number;
  agent: string;
  photo: string | null;
  titre: string;
  aide: string;
  texteBoutonPasser: string;
  fini: (mission: Mission | null, passe: boolean) => void;
  changerCerveau: () => void;
}) {
  const c = usePalette();
  const a = couleursAccueil(c);
  const canal = useCanal();
  const relie = useEtatCanal() === 'ouvert';
  const [bulles, setBulles] = useState<Bulle[]>([]);
  const [saisie, setSaisie] = useState('');
  const [occupe, setOccupe] = useState(true);
  const [echec, setEchec] = useState(false);
  const [envoyes, setEnvoyes] = useState(0);
  const [session, setSession] = useState<string | null>(null);
  const sessionRef = useRef<string | null>(null);
  const recuRef = useRef('');
  const lanceRef = useRef(false);
  const finiRef = useRef(fini);
  finiRef.current = fini;
  const filRef = useRef<ScrollViewInstance>(null);

  const lancer = useCallback(async () => {
    if (lanceRef.current) return;
    lanceRef.current = true;
    try {
      const r = await canal.requete<{ session_id?: string }>('session.create', { ...PARAMS_CREATION });
      const id = String(r?.session_id ?? '');
      if (!id) throw new Error('session.create');
      sessionRef.current = id;
      setSession(id);
      await canal.requete('prompt.submit', paramsConsigne(id, consigne));
    } catch (e) {
      lanceRef.current = false;
      setOccupe(false);
      setEchec(true);
      setBulles((b) => [...b, { cle: `e${Date.now()}`, role: 'systeme', texte: erreurDe(e) }]);
    }
  }, [canal, consigne]);

  useEffect(() => {
    const ici = (id: string) => !id || id === sessionRef.current;
    const desabonner = [
      canal.surEvenement((ev) => {
        if (!ici(ev.sessionId)) return;
        const p = ev.payload;
        if (ev.type === 'message.start') {
          recuRef.current = '';
          setOccupe(true);
        } else if (ev.type === 'message.delta') {
          const morceau = typeof p.text === 'string' ? p.text : '';
          if (!morceau) return;
          recuRef.current += morceau;
          const recu = recuRef.current;
          setBulles((b) => bullesPendant(b, recu));
        } else if (ev.type === 'message.complete') {
          const final = typeof p.text === 'string' && p.text ? p.text : recuRef.current;
          const erreur = p.error || p.failure_reason ? String(p.error || p.failure_reason) : '';
          const { mission } = bullesFin([], final, '', 0);
          setBulles((b) => bullesFin(b, final, erreur, Date.now()).bulles);
          recuRef.current = '';
          setOccupe(false);
          if (erreur) setEchec(true);
          if (mission) setTimeout(() => finiRef.current(mission, false), 900);
        }
      }),
      canal.surOuverture(() => void lancer()),
    ];
    // Pas d'outil pendant l'entretien : toute demande d'approbation est refusée.
    canal.surDemande(async (d) => {
      if (d.methode === 'approval') return { choice: 'deny' };
      throw new Error(d.methode);
    });
    if (canal.lireEtat() === 'ouvert' && canal.lirePret()) void lancer();
    else canal.ouvrir().catch(() => undefined);
    return () => {
      desabonner.forEach((f) => f());
      canal.surDemande(null);
    };
  }, [canal, lancer]);

  const envoyer = async () => {
    const texte = saisie.trim();
    if (!texte || !sessionRef.current || occupe) return;
    setSaisie('');
    setEchec(false);
    setBulles((b) => [...b, { cle: `u${Date.now()}`, role: 'moi', texte }]);
    setOccupe(true);
    setEnvoyes((n) => n + 1);
    try {
      await canal.requete('prompt.submit', paramsReponse(sessionRef.current, texte));
    } catch (e) {
      setOccupe(false);
      setEchec(true);
      setBulles((b) => [...b, { cle: `e${Date.now()}`, role: 'systeme', texte: erreurDe(e) }]);
    }
  };

  const lettre = initiale(agent);
  const avatar = (taille: number) => (
    <View style={[styles.avatar, { width: taille, height: taille, borderRadius: taille / 2, backgroundColor: c.accentDoux }]}>
      {photo ? (
        <Image source={{ uri: photo }} style={{ width: taille, height: taille, borderRadius: taille / 2 }} accessible={false} />
      ) : (
        <Text style={[styles.avatarLettre, { color: c.accentTexte, fontSize: taille * 0.42 }]}>{lettre}</Text>
      )}
    </View>
  );
  const enCoursVisible = occupe && bulles[bulles.length - 1]?.cle !== 'en-cours';

  return (
    <CadrePremiersPas
      etape={4}
      sansDefilement
      pied={
        <>
          <View style={styles.saisie}>
            <Champ
              style={styles.flex}
              hauteur={48}
              placeholder={t('premiersPas.entretien.ecrire')}
              value={saisie}
              onChangeText={setSaisie}
              returnKeyType="send"
              onSubmitEditing={() => void envoyer()}
              accessibilityLabel={t('premiersPas.entretien.ecrire')}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('premiersPas.entretien.envoyer')}
              disabled={!saisie.trim() || occupe || !session}
              onPress={() => void envoyer()}
              style={[styles.envoi, { backgroundColor: c.accent, opacity: !saisie.trim() || occupe || !session ? 0.45 : 1 }]}
            >
              <Text style={styles.envoiTexte}>↑</Text>
            </Pressable>
          </View>
          <View style={styles.actions}>
            {peutTerminer(envoyes, questions, occupe) ? (
              <Lien libelle={t('premiersPas.entretien.terminer')} onPress={() => fini(null, false)} />
            ) : null}
            <Pressable accessibilityRole="button" onPress={() => fini(null, true)} hitSlop={8}>
              <Text style={[styles.passer, { color: a.discret }]}>{texteBoutonPasser}</Text>
            </Pressable>
          </View>
        </>
      }
    >
      <View style={styles.agent}>
        {avatar(38)}
        <View>
          <Text style={[styles.agentNom, { color: c.texte }]}>{agent}</Text>
          <Aide
            taille={11.5}
            texte={t('premiersPas.entretien.statut').replace(
              '{etat}',
              relie ? t('premiersPas.entretien.enLigne') : t('premiersPas.entretien.connexion'),
            )}
          />
        </View>
      </View>
      <Titre texte={titre} />
      <Aide texte={aide} />
      <ScrollView
        ref={filRef}
        style={styles.flex}
        contentContainerStyle={styles.fil}
        onContentSizeChange={() => filRef.current?.scrollToEnd({ animated: true })}
        keyboardShouldPersistTaps="handled"
      >
        {bulles.map((b) =>
          b.role === 'moi' ? (
            <View key={b.cle} style={[styles.moi, { backgroundColor: c.bulleUtilisateur, borderColor: c.bulleUtilisateurBordure }]}>
              <Text style={[styles.texteBulle, { color: c.texte }]}>{b.texte}</Text>
            </View>
          ) : b.role === 'systeme' ? (
            <Text key={b.cle} style={[styles.systeme, { color: c.danger }]}>
              {b.texte}
            </Text>
          ) : (
            <View key={b.cle} style={styles.ligneAgent}>
              {avatar(26)}
              <View style={[styles.bulle, { backgroundColor: a.carte, borderColor: a.ligne }]}>
                <Text style={[styles.texteBulle, { color: c.texte }]}>{b.texte}</Text>
              </View>
            </View>
          ),
        )}
        {enCoursVisible ? (
          <View style={styles.ligneAgent} accessibilityLabel={t('premiersPas.entretien.ecrit').replace('{agent}', agent)}>
            {avatar(26)}
            <View style={[styles.bulle, { backgroundColor: a.carte, borderColor: a.ligne }]}>
              <ActivityIndicator size="small" color={c.accentTexte} />
            </View>
          </View>
        ) : null}
      </ScrollView>
      {echec ? (
        <View style={styles.echec}>
          <Aide texte={t('premiersPas.entretien.pasPuRepondre').replace('{agent}', agent)} />
          <Lien libelle={t('premiersPas.entretien.changerCerveau')} onPress={changerCerveau} />
        </View>
      ) : null}
    </CadrePremiersPas>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  agent: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  agentNom: { fontFamily: famille.texteGras, fontSize: 14 },
  avatar: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  avatarLettre: { fontFamily: famille.titre },
  echec: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  fil: { gap: 10, paddingVertical: 8 },
  ligneAgent: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, maxWidth: '88%' },
  bulle: { borderWidth: 1, borderRadius: 16, borderBottomLeftRadius: 4, paddingHorizontal: 13, paddingVertical: 10, flexShrink: 1 },
  moi: { alignSelf: 'flex-end', maxWidth: '82%', borderWidth: 1, borderRadius: 16, borderBottomRightRadius: 4, paddingHorizontal: 13, paddingVertical: 10 },
  texteBulle: { fontFamily: famille.texte, fontSize: 14, lineHeight: 20 },
  systeme: { fontFamily: famille.texteMoyen, fontSize: 12.5, textAlign: 'center' },
  saisie: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  envoi: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  envoiTexte: { fontFamily: famille.titre, fontSize: 20, color: '#1f160b' },
  actions: { flexDirection: 'row', justifyContent: 'center', gap: 18 },
  passer: { fontFamily: famille.texteFort, fontSize: 13 },
});
