/**
 * Carte d'une tâche du tableau (maquette MesTaches) avec les informations de la carte du web :
 * id, alertes, priorité, tenant, progression des enfants, « sans agent », agent, commentaires,
 * liens et âge.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AvatarAgent } from '@/composants/AvatarAgent';
import { t } from '@/i18n';
import { libelleColonne } from '@/kanban/libelles';
import { sansAgentAssigne, type TacheKanban } from '@/kanban/tableau';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

import { couleurStatut, fondDe, PastilleStatut } from './Elements';

type Props = { tache: TacheKanban; quand: string; onPress(): void };

export function CarteKanban({ tache, quand, onPress }: Props) {
  const c = usePalette();
  const sansAgent = sansAgentAssigne(tache);
  const bloquee = tache.statut === 'blocked';
  const details = [tache.id, tache.priorite > 0 ? `P${tache.priorite}` : '', tache.tenant].filter(Boolean).join(' · ');
  const prog = tache.progression;
  const alerte = tache.alertes;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${tache.titre || t('kanban.sansTitre')} — ${libelleColonne(tache.statut)}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.carte,
        { backgroundColor: c.surface, borderColor: bloquee ? fondDe(c.alerte, 0.5) : c.bordure, opacity: pressed ? 0.85 : 1 },
      ]}
    >
      <View style={styles.haut}>
        <Text style={[styles.titre, { color: c.texte }]} numberOfLines={3}>
          {tache.titre || t('kanban.sansTitre')}
        </Text>
        <PastilleStatut statut={tache.statut} libelle={libelleColonne(tache.statut)} />
      </View>

      <View style={styles.ligne}>
        <Text style={[styles.discret, { color: c.texteDiscret }]} numberOfLines={1}>
          {details}
        </Text>
        {alerte ? (
          <Text style={[styles.badge, { color: alerte.gravite === 'warning' ? c.alerte : c.danger }]}>
            {alerte.gravite === 'critical' ? '!!!' : alerte.gravite === 'error' ? '!!' : '⚠'} {alerte.nombre}
          </Text>
        ) : null}
        {sansAgent ? (
          <View style={[styles.etiquette, { borderColor: c.alerte }]}>
            <Text style={[styles.etiquetteTexte, { color: c.alerte }]}>{t('kanban.sansAgent')}</Text>
          </View>
        ) : null}
      </View>

      {tache.resume ? (
        <Text style={[styles.discret, { color: c.texteDiscret }]} numberOfLines={2}>
          {tache.resume}
        </Text>
      ) : null}

      {prog && prog.total > 0 ? (
        <View style={styles.ligne}>
          <View style={[styles.barre, { backgroundColor: c.surfaceHaute }]}>
            <View style={[styles.remplissage, { width: `${Math.round((prog.faites / prog.total) * 100)}%`, backgroundColor: c.accent }]} />
          </View>
          <Text style={[styles.discret, { color: prog.faites === prog.total ? c.succes : c.texteDiscret }]}>
            {prog.faites}/{prog.total}
          </Text>
        </View>
      ) : null}

      <View style={styles.ligne}>
        {tache.agent ? (
          <>
            <AvatarAgent nom={tache.agent} cle={tache.agent} taille={22} />
            <Text style={[styles.agent, { color: c.texte }]} numberOfLines={1}>
              {tache.agent}
            </Text>
          </>
        ) : (
          <>
            <View style={[styles.pointAgent, { backgroundColor: couleurStatut(c, tache.statut) }]} />
            <Text style={[styles.agent, { color: c.texteDiscret }]}>{t('kanban.nonAssigne')}</Text>
          </>
        )}
        <View style={{ flex: 1 }} />
        {tache.commentaires > 0 ? <Text style={[styles.discret, { color: c.texteDiscret }]}>💬 {tache.commentaires}</Text> : null}
        {tache.liens.parents + tache.liens.enfants > 0 ? (
          <Text style={[styles.discret, { color: c.texteDiscret }]}>↔ {tache.liens.parents + tache.liens.enfants}</Text>
        ) : null}
        {quand ? <Text style={[styles.discret, { color: c.texteDiscret }]}>{quand}</Text> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  carte: { borderWidth: 1, borderRadius: 16, padding: 14, gap: 9 },
  haut: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  titre: { flex: 1, fontFamily: famille.texteFort, fontSize: 15, lineHeight: 20 },
  ligne: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  discret: { fontFamily: famille.texte, fontSize: 12.5 },
  badge: { fontFamily: famille.texteGras, fontSize: 12 },
  etiquette: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 1 },
  etiquetteTexte: { fontFamily: famille.texteFort, fontSize: 11 },
  barre: { flex: 1, height: 6, borderRadius: 3, overflow: 'hidden' },
  remplissage: { height: '100%' },
  agent: { fontFamily: famille.texteFort, fontSize: 12.5, maxWidth: 150 },
  pointAgent: { width: 8, height: 8, borderRadius: 4 },
});
