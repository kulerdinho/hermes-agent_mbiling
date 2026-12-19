import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { useApprobations, useRegistreApprobations } from '@/approbations/ApprobationsContexte';
import type { Decision } from '@/approbations/geste';
import { empreintePourChoix } from '@/approbations/lecture';
import type { Issue } from '@/approbations/registre';
import type { ApprobationEnAttente } from '@/approbations/types';
import { useEtatCanal } from '@/cloud/CanalContexte';
import { Marque } from '@/composants/Marque';
import { PileApprobations } from '@/composants/PileApprobations';
import { libelleChoix } from '@/discussion/libelles';
import { t, type CleTexte } from '@/i18n';
import { confirmerIdentite } from '@/securite/identite';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

const MESSAGES: Record<Issue, CleTexte> = {
  approuvee: 'approbations.approuvee',
  refusee: 'approbations.refusee',
  reglee: 'approbation.reglee',
  echec: 'approbations.echec',
};

/** Approbations : toutes les actions de tous les agents qui attendent votre accord. */
export default function EcranApprobations() {
  const c = usePalette();
  const marges = useSafeAreaInsets();
  const registre = useRegistreApprobations();
  const { cartes, derniere } = useApprobations();
  const canal = useEtatCanal();
  const [portee, setPortee] = useState('once');
  const [message, setMessage] = useState<{ texte: string; erreur: boolean } | null>(null);
  const [maintenant, setMaintenant] = useState(() => Date.now());

  useEffect(() => {
    const minuterie = setInterval(() => setMaintenant(Date.now()), 30_000);
    return () => clearInterval(minuterie);
  }, []);

  const dessus = cartes[0];
  const portees = (dessus?.choix ?? []).filter((x) => x !== 'deny');
  const porteeEffective = portees.includes(portee) ? portee : (portees[0] ?? 'once');

  const decider = async (carte: ApprobationEnAttente, decision: Decision) => {
      const choix = decision === 'refuser' ? 'deny' : porteeEffective;
      if (empreintePourChoix(carte, choix) && !(await confirmerIdentite(t('approbations.empreinteRequise')))) {
        setMessage({ texte: t('approbations.empreinteRefusee'), erreur: true });
        return;
      }
      Haptics.notificationAsync(
        choix === 'deny' ? Haptics.NotificationFeedbackType.Warning : Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
      setPortee('once');
      setMessage(null);
      await registre.repondre(carte, choix);
  };

  const annonce = message ?? (derniere && maintenant - derniere.a < 8_000 ? { texte: t(MESSAGES[derniere.issue]), erreur: derniere.issue === 'echec' } : null);
  const sousTitre = cartes.length === 0
    ? t('approbations.aucune')
    : `${cartes.length} ${cartes.length > 1 ? t('approbations.sousTitrePlusieurs') : t('approbations.sousTitreUne')}`;
  const empreinte = dessus ? empreintePourChoix(dessus, porteeEffective) : false;

  return (
    <ScrollView
      style={{ backgroundColor: c.fond }}
      contentContainerStyle={[styles.contenu, { paddingTop: marges.top + 22 }]}
      scrollEnabled={!dessus}
    >
      <Marque />
      <Text accessibilityRole="header" style={[styles.titre, { color: c.texte }]}>
        {t('approbations.titre')}
      </Text>
      <Text style={[styles.sousTitre, { color: c.texteDiscret }]}>{sousTitre}</Text>

      {canal !== 'ouvert' ? <Text style={[styles.note, { color: c.texteDiscret }]}>{t('approbations.horsLigne')}</Text> : null}

      {annonce ? (
        <View accessibilityRole="alert" style={[styles.annonce, { borderColor: annonce.erreur ? c.danger : c.succes, backgroundColor: c.surface }]}>
          <Text style={[styles.annonceTexte, { color: annonce.erreur ? c.danger : c.succes }]}>{annonce.texte}</Text>
        </View>
      ) : null}

      {dessus ? (
        <>
          <PileApprobations cartes={cartes} onDecision={decider} maintenantMs={maintenant} />

          {portees.length > 1 ? (
            <View style={styles.portees} accessibilityRole="radiogroup" accessibilityLabel={t('approbations.portee')}>
              {portees.map((p) => {
                const actif = p === porteeEffective;
                return (
                  <Pressable
                    key={p}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: actif }}
                    onPress={() => setPortee(p)}
                    style={[styles.portee, { borderColor: actif ? c.texteDiscret : c.bordure, backgroundColor: actif ? c.surface : 'transparent' }]}
                  >
                    <Text style={[styles.porteeTexte, { color: actif ? c.texte : c.texteDiscret }]}>{libelleChoix(p)}</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          <View style={styles.boutons}>
            <Pressable
              accessibilityRole="button"
              onPress={() => decider(dessus, 'refuser')}
              style={({ pressed }) => [styles.refuser, { borderColor: c.danger, opacity: pressed ? 0.8 : 1 }]}
            >
              <Text style={[styles.texteBouton, { color: c.danger }]}>{t('approbations.refuser')}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => decider(dessus, 'approuver')}
              style={({ pressed }) => [styles.approuver, { backgroundColor: c.accent, opacity: pressed ? 0.85 : 1 }]}
            >
              <Text style={[styles.texteBouton, { color: c.surAccent }]}>
                {empreinte ? t('approbations.approuverEmpreinte') : t('approbations.approuver')}
              </Text>
            </Pressable>
          </View>
        </>
      ) : (
        <View style={styles.vide}>
          <View style={[styles.rond, { borderColor: c.succes, backgroundColor: c.surface }]}>
            <Svg width={44} height={44} viewBox="0 0 24 24" fill="none" stroke={c.succes} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              <Path d="m5 12.5 4.5 4.5L19 7.5" />
            </Svg>
          </View>
          <Text style={[styles.videTitre, { color: c.texte }]}>{t('approbations.toutAJour')}</Text>
          <Text style={[styles.videTexte, { color: c.texteDiscret }]}>{t('approbations.toutAJourTexte')}</Text>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  contenu: { paddingHorizontal: 20, paddingBottom: 40, gap: 14 },
  titre: { fontFamily: famille.titre, fontSize: 28, letterSpacing: -0.5 },
  sousTitre: { fontFamily: famille.texteMoyen, fontSize: 14, marginTop: -8 },
  note: { fontFamily: famille.texte, fontSize: 13 },
  annonce: { borderWidth: 1, borderRadius: 14, paddingVertical: 10, paddingHorizontal: 12 },
  annonceTexte: { fontFamily: famille.texteFort, fontSize: 13 },
  portees: { flexDirection: 'row', gap: 8 },
  portee: { flex: 1, minHeight: 44, borderWidth: 1, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  porteeTexte: { fontFamily: famille.texteFort, fontSize: 13 },
  boutons: { flexDirection: 'row', gap: 12 },
  refuser: { flex: 1, height: 56, borderRadius: 18, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  approuver: { flex: 1.4, height: 56, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  texteBouton: { fontFamily: famille.texteGras, fontSize: 16 },
  vide: { alignItems: 'center', gap: 14, paddingTop: 80 },
  rond: { width: 96, height: 96, borderRadius: 48, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  videTitre: { fontFamily: famille.titre, fontSize: 24 },
  videTexte: { fontFamily: famille.texte, fontSize: 15, lineHeight: 22, textAlign: 'center', maxWidth: 280 },
});
