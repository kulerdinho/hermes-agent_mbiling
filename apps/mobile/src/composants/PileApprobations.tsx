import { useEffect, useRef, useState } from 'react';
import { Animated, PanResponder, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { decisionGeste, inclinaison, type Decision } from '@/approbations/geste';
import type { ApprobationEnAttente } from '@/approbations/types';
import { AvatarAgent } from '@/composants/AvatarAgent';
import { nomAgent } from '@/cloud/agents';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

type Props = {
  cartes: ApprobationEnAttente[];
  /** Appelé quand la carte du dessus est glissée assez loin. */
  onDecision(carte: ApprobationEnAttente, decision: Decision): void;
  maintenantMs: number;
};

function ilYA(recueA: number, maintenantMs: number): string {
  const minutes = Math.max(0, Math.round((maintenantMs - recueA) / 60_000));
  if (minutes < 1) return t('approbations.aLInstant');
  if (minutes < 60) return t('approbations.ilYA').replace('{duree}', `${minutes} min`);
  return t('approbations.ilYA').replace('{duree}', `${Math.round(minutes / 60)} h`);
}

/**
 * La pile de cartes de la maquette : la carte du dessus se glisse (droite = approuver,
 * gauche = refuser) ; deux cartes dépassent derrière pour montrer qu'il en reste.
 */
export function PileApprobations({ cartes, onDecision, maintenantMs }: Props) {
  const c = usePalette();
  const { width } = useWindowDimensions();
  // Le geste est créé une fois ; il lit la carte du dessus, la largeur et le rappel à jour par références.
  const [position] = useState(() => new Animated.ValueXY());
  const dessus = cartes[0];
  const actuel = useRef({ dessus, onDecision, width });
  useEffect(() => {
    actuel.current = { dessus, onDecision, width };
  }, [dessus, onDecision, width]);

  // `actuel` n'est lu que dans les rappels du geste (après le rendu), jamais pendant le rendu.
  // eslint-disable-next-line react-hooks/refs
  const [geste] = useState(() =>
    PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > 8 && Math.abs(g.dx) > Math.abs(g.dy),
      onPanResponderMove: Animated.event([null, { dx: position.x }], { useNativeDriver: false }),
      onPanResponderRelease: (_e, g) => {
        const { dessus: carte, onDecision: decider, width: largeur } = actuel.current;
        const decision = decisionGeste(g.dx, g.vx, largeur);
        if (!decision || !carte) {
          Animated.spring(position, { toValue: { x: 0, y: 0 }, useNativeDriver: false, friction: 6 }).start();
          return;
        }
        Animated.timing(position, {
          toValue: { x: (decision === 'approuver' ? 1 : -1) * largeur * 1.3, y: 0 },
          duration: 180,
          useNativeDriver: false,
        }).start(() => {
          position.setValue({ x: 0, y: 0 });
          decider(carte, decision);
        });
      },
      onPanResponderTerminate: () => {
        Animated.spring(position, { toValue: { x: 0, y: 0 }, useNativeDriver: false }).start();
      },
    }),
  );

  if (!dessus) return null;
  const rotation = position.x.interpolate({
    inputRange: [-width, 0, width],
    outputRange: [`${inclinaison(-width, width)}deg`, '0deg', `${inclinaison(width, width)}deg`],
  });
  const opaciteApprouver = position.x.interpolate({ inputRange: [0, width * 0.3], outputRange: [0, 1], extrapolate: 'clamp' });
  const opaciteRefuser = position.x.interpolate({ inputRange: [-width * 0.3, 0], outputRange: [1, 0], extrapolate: 'clamp' });
  const agent = nomAgent(dessus.profil || t('approbations.agentInconnu'));

  return (
    <View style={styles.pile}>
      {cartes.length > 2 ? <View style={[styles.derriere, styles.derriere2, { backgroundColor: c.surface, borderColor: c.bordure }]} /> : null}
      {cartes.length > 1 ? <View style={[styles.derriere, styles.derriere1, { backgroundColor: c.surface, borderColor: c.bordure }]} /> : null}

      <Animated.View
        {...geste.panHandlers}
        accessible
        accessibilityLabel={`${agent} : ${dessus.description || dessus.commande}`}
        accessibilityHint={t('approbations.aideGeste')}
        style={[
          styles.carte,
          { backgroundColor: c.surfaceHaute, borderColor: c.bordure, transform: [{ translateX: position.x }, { rotate: rotation }] },
        ]}
      >
        <Animated.View style={[styles.tampon, styles.tamponApprouver, { borderColor: c.succes, opacity: opaciteApprouver }]}>
          <Text style={[styles.tamponTexte, { color: c.succes }]}>{t('approbations.approuver')}</Text>
        </Animated.View>
        <Animated.View style={[styles.tampon, styles.tamponRefuser, { borderColor: c.danger, opacity: opaciteRefuser }]}>
          <Text style={[styles.tamponTexte, { color: c.danger }]}>{t('approbations.refuser')}</Text>
        </Animated.View>

        <View style={styles.enteteCarte}>
          <AvatarAgent nom={agent} cle={dessus.profil || '?'} taille={42} />
          <View style={styles.enteteTextes}>
            <Text style={[styles.agent, { color: c.texte }]}>{agent}</Text>
            <Text style={[styles.quand, { color: c.texteDiscret }]}>{ilYA(dessus.recueA, maintenantMs)}</Text>
          </View>
          {dessus.critique ? (
            <View style={[styles.risque, { borderColor: c.alerte }]}>
              <Text style={[styles.risqueTexte, { color: c.alerte }]}>{t('approbations.critique')}</Text>
            </View>
          ) : null}
        </View>

        <Text style={[styles.titre, { color: c.texte }]}>{dessus.description || t('approbations.actionDemandee')}</Text>
        {dessus.commande ? (
          <Text selectable style={[styles.commande, { color: c.texte, backgroundColor: c.fond, borderColor: c.bordure }]}>
            {dessus.commande}
          </Text>
        ) : null}
        {dessus.critique ? <Text style={[styles.empreinte, { color: c.alerte }]}>{t('approbations.empreinteRequise')}</Text> : null}

        <View style={styles.indices}>
          <Text style={[styles.indice, { color: c.texteDiscret }]}>{t('approbations.glisserRefuser')}</Text>
          <Text style={[styles.indice, { color: c.texteDiscret }]}>{t('approbations.glisserApprouver')}</Text>
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  pile: { minHeight: 380, marginBottom: 16 },
  derriere: { position: 'absolute', top: 0, bottom: 0, borderWidth: 1, borderRadius: 26 },
  derriere1: { left: 12, right: 12, top: 13, bottom: -8 },
  derriere2: { left: 24, right: 24, top: 26, bottom: -16 },
  carte: { flex: 1, minHeight: 380, borderWidth: 1, borderRadius: 26, padding: 18, gap: 14, shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 20, shadowOffset: { width: 0, height: 14 }, elevation: 8 },
  enteteCarte: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  enteteTextes: { flex: 1, gap: 2 },
  agent: { fontFamily: famille.texteFort, fontSize: 15 },
  quand: { fontFamily: famille.texte, fontSize: 12 },
  risque: { borderWidth: 1, borderRadius: 999, paddingVertical: 5, paddingHorizontal: 10 },
  risqueTexte: { fontFamily: famille.texteGras, fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.4 },
  titre: { fontFamily: famille.sousTitre, fontSize: 20, lineHeight: 27 },
  commande: { fontFamily: 'monospace', fontSize: 13, lineHeight: 19, borderWidth: 1, borderRadius: 14, padding: 12, overflow: 'hidden' },
  empreinte: { fontFamily: famille.texteFort, fontSize: 13 },
  indices: { marginTop: 'auto', flexDirection: 'row', justifyContent: 'space-between' },
  indice: { fontFamily: famille.texteMoyen, fontSize: 12 },
  tampon: { position: 'absolute', top: 22, zIndex: 2, borderWidth: 2.5, borderRadius: 10, paddingVertical: 4, paddingHorizontal: 10 },
  tamponApprouver: { left: 20, transform: [{ rotate: '-10deg' }] },
  tamponRefuser: { right: 20, transform: [{ rotate: '10deg' }] },
  tamponTexte: { fontFamily: famille.texteGras, fontSize: 16, textTransform: 'uppercase', letterSpacing: 1 },
});
