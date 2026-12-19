/**
 * Après l'entretien, comme Mbiling Web : la tête de l'agent « réfléchit » quelques secondes et une
 * liste se coche à mesure que l'espace se met en place (mission notée, tâches créées, agents
 * proposés), puis l'agent laisse la main au tableau de bord.
 */
import { useEffect, useRef, useState } from 'react';
import { Animated, Image, StyleSheet, Text, View } from 'react-native';

import {
  corpsTerminer,
  initiale,
  ligneAttente,
  lignesFinales,
  lignesPrevues,
  type AccueilApi,
  type Ligne,
  type Mission,
} from '@/accueil/accueil';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

import { CadrePremiersPas, Erreur, PiedNavigation, couleursAccueil } from './Habillage';

const PAS_MS = 900;

export function MiseEnPlace({
  api,
  agent,
  photo,
  phrase,
  bouton,
  mission,
  passe,
  organisation = '',
  termine,
}: {
  api: AccueilApi;
  agent: string;
  photo: string | null;
  phrase: string;
  bouton: string;
  mission: Mission | null;
  passe: boolean;
  organisation?: string;
  termine: () => void;
}) {
  const c = usePalette();
  const a = couleursAccueil(c);
  const [lignes, setLignes] = useState<Ligne[]>([]);
  const [visibles, setVisibles] = useState(0);
  const [erreur, setErreur] = useState('');
  const lance = useRef(false);
  const [pulsation] = useState(() => new Animated.Value(0));
  const pret = lignes.length > 0 && visibles >= lignes.length && !!lignes[lignes.length - 1].derniere;

  useEffect(() => {
    if (lance.current) return;
    lance.current = true;
    setLignes([...lignesPrevues(mission), ligneAttente()]);
    api
      .terminer(corpsTerminer(mission, passe, organisation))
      .then((r) => setLignes(lignesFinales(mission, r.taches)))
      .catch((e: unknown) => {
        setErreur(e instanceof Error ? e.message : String(e));
        setLignes(lignesFinales(mission, null));
      });
  }, [api, mission, passe, organisation]);

  useEffect(() => {
    if (visibles >= lignes.length) return;
    const minuteur = setTimeout(() => setVisibles((v) => v + 1), visibles === 0 ? 1200 : PAS_MS);
    return () => clearTimeout(minuteur);
  }, [visibles, lignes]);

  useEffect(() => {
    if (pret) {
      pulsation.stopAnimation();
      pulsation.setValue(0);
      return;
    }
    const boucle = Animated.loop(
      Animated.sequence([
        Animated.timing(pulsation, { toValue: 1, duration: 1200, useNativeDriver: true }),
        Animated.timing(pulsation, { toValue: 0, duration: 1200, useNativeDriver: true }),
      ]),
    );
    boucle.start();
    return () => boucle.stop();
  }, [pret, pulsation]);

  const echelle = pulsation.interpolate({ inputRange: [0, 1], outputRange: [1, 1.35] });
  const halo = pulsation.interpolate({ inputRange: [0, 1], outputRange: [0.45, 0] });

  return (
    <CadrePremiersPas pied={<PiedNavigation continuer={termine} libelle={bouton} desactive={!pret} />}>
      <View style={styles.tete}>
        <View style={styles.teteCadre}>
          <Animated.View style={[styles.halo, { borderColor: c.accent, opacity: halo, transform: [{ scale: echelle }] }]} />
          <View style={[styles.rond, { backgroundColor: c.accentDoux, borderColor: c.accent }]}>
            {photo ? (
              <Image source={{ uri: photo }} style={styles.photo} accessible={false} />
            ) : (
              <Text style={[styles.lettre, { color: c.accentTexte }]}>{initiale(agent)}</Text>
            )}
          </View>
        </View>
        <Text accessibilityLiveRegion="polite" style={[styles.phrase, { color: c.accentTexte }]}>
          {phrase}
          {pret ? '' : '…'}
        </Text>
      </View>
      <View style={[styles.liste, { backgroundColor: a.carte, borderColor: a.ligne }]}>
        {lignes.map((l, i) => {
          const fait = i < visibles;
          const courant = i === visibles;
          return (
            <View key={`${l.texte}-${i}`} style={[styles.ligne, { opacity: i <= visibles ? 1 : 0.35 }]}>
              <View
                style={[
                  styles.puce,
                  fait
                    ? { backgroundColor: c.accent, borderColor: c.accent }
                    : { borderColor: courant ? c.accentTexte : a.ligneForte, borderStyle: courant ? 'dashed' : 'solid' },
                ]}
              >
                {fait ? <Text style={styles.coche}>✓</Text> : null}
              </View>
              <View style={styles.flex}>
                <Text style={[styles.ligneTexte, { color: c.texte }]}>{l.texte}</Text>
                {l.detail ? <Text style={[styles.detail, { color: a.discret }]}>{l.detail}</Text> : null}
              </View>
            </View>
          );
        })}
      </View>
      <Erreur texte={erreur} />
    </CadrePremiersPas>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  tete: { alignItems: 'center', gap: 16, paddingTop: 24, paddingBottom: 8 },
  teteCadre: { width: 96, height: 96, alignItems: 'center', justifyContent: 'center' },
  halo: { position: 'absolute', width: 96, height: 96, borderRadius: 48, borderWidth: 2 },
  rond: { width: 88, height: 88, borderRadius: 44, borderWidth: 2, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  photo: { width: 88, height: 88 },
  lettre: { fontFamily: famille.titre, fontSize: 36 },
  phrase: { fontFamily: famille.texteGras, fontSize: 16, textAlign: 'center' },
  liste: { borderWidth: 1, borderRadius: 16, padding: 14, gap: 14 },
  ligne: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  puce: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  coche: { color: '#1f160b', fontFamily: famille.titre, fontSize: 12 },
  ligneTexte: { fontFamily: famille.texteGras, fontSize: 14 },
  detail: { fontFamily: famille.texte, fontSize: 12.5, lineHeight: 18 },
});
