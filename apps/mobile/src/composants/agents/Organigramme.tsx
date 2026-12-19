/**
 * Organigramme de l'équipe d'agents (comme le web) : « Vous » en haut, l'agent principal, puis chaque
 * équipe. Sur le téléphone l'arbre se lit de haut en bas, en retrait par niveau. Toucher une carte
 * ouvre la page de l'agent ; « + » ajoute un agent dans l'équipe d'un responsable ; les agents
 * proposés pendant l'accueil se créent d'un geste.
 */
import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { construireOrganigramme, etatAgent, type Equipe, type Membre, type Profil } from '@/agents/equipe';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

import { PhotoAgent } from './PhotoAgent';

const RETRAIT = 18;

export function CarteAgent({ membre, profil, chef = false, ouvrir }: { membre: Membre; profil?: Profil; chef?: boolean; ouvrir(agent: string): void }) {
  const c = usePalette();
  const etat = etatAgent(profil);
  const couleurPoint = etat.classe === 'pret' ? c.succes : etat.classe === 'erreur' ? c.danger : c.texteDiscret;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${membre.nom}, ${membre.role || t('agents.roleAPreciser')}, ${t(etat.libelle)}`}
      onPress={() => ouvrir(membre.agent)}
      style={({ pressed }) => [
        styles.carte,
        { backgroundColor: chef ? c.surfaceHaute : c.surface, borderColor: chef ? c.accent : c.bordure, opacity: pressed ? 0.85 : 1 },
      ]}
    >
      <View>
        <PhotoAgent agent={membre.agent} nom={membre.nom} photo={membre.photo} taille={chef ? 50 : 42} />
        <View style={[styles.point, { backgroundColor: couleurPoint, borderColor: chef ? c.surfaceHaute : c.surface }]} />
      </View>
      <View style={styles.textes}>
        <Text numberOfLines={1} style={[styles.nom, { color: c.texte }]}>
          {membre.nom}
        </Text>
        <Text numberOfLines={2} style={[styles.role, { color: c.texteDiscret }]}>
          {membre.role || t('agents.roleAPreciser')}
        </Text>
        <View style={styles.puces}>
          {chef ? <Text style={[styles.puce, { backgroundColor: c.accentDoux, color: c.accentTexte }]}>{t('agents.agentPrincipal')}</Text> : null}
          <Text numberOfLines={1} style={[styles.puce, { backgroundColor: c.barre, color: c.texteDoux }]}>
            {profil?.modele || t(etat.libelle)}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

type Props = {
  equipe: Equipe;
  profils: Profil[];
  ouvrir(agent: string): void;
  ajouter(responsable: string): void;
  proposer(nom: string, role: string): void;
};

export function Organigramme({ equipe, profils, ouvrir, ajouter, proposer }: Props) {
  const c = usePalette();
  const lignes = useMemo(() => construireOrganigramme(equipe), [equipe]);
  const parNom = useMemo(() => new Map(profils.map((p) => [p.nom, p])), [profils]);

  return (
    <View style={styles.bloc}>
      <View style={[styles.vous, { borderColor: c.bordure, backgroundColor: c.barre }]}>
        <Text style={[styles.texteVous, { color: c.texteDoux }]}>{t('agents.vous')}</Text>
      </View>
      <View style={[styles.tige, { backgroundColor: c.bordure }]} />
      {lignes.map((l) => (
        <View
          key={l.type === 'agent' ? l.membre.agent : `+${l.responsable.agent}`}
          style={[styles.ligne, { paddingLeft: l.profondeur * RETRAIT }]}
        >
          {l.profondeur > 0 ? <View style={[styles.branche, { left: l.profondeur * RETRAIT - 10, backgroundColor: c.bordure }]} /> : null}
          {l.type === 'agent' ? (
            <CarteAgent membre={l.membre} profil={parNom.get(l.membre.agent)} chef={l.chef} ouvrir={ouvrir} />
          ) : (
            <Pressable
              accessibilityRole="button"
              onPress={() => ajouter(l.responsable.agent)}
              style={({ pressed }) => [styles.ajout, { borderColor: c.accent, opacity: pressed ? 0.8 : 1 }]}
            >
              <Text style={[styles.plus, { color: c.accentTexte }]}>+</Text>
              <Text style={[styles.texteAjout, { color: c.accentTexte }]}>{t('agents.ajouterDans').replace('{nom}', l.responsable.nom)}</Text>
            </Pressable>
          )}
        </View>
      ))}
      {equipe.proposes.length > 0 ? (
        <View style={styles.proposes}>
          <Text style={[styles.texteProposes, { color: c.texteDiscret }]}>{t('agents.proposes')}</Text>
          <View style={styles.listeProposes}>
            {equipe.proposes.map((p) => (
              <Pressable
                key={p.nom}
                accessibilityRole="button"
                onPress={() => proposer(p.nom, p.role)}
                style={({ pressed }) => [styles.propose, { borderColor: c.bordure, backgroundColor: c.surface, opacity: pressed ? 0.8 : 1 }]}
              >
                <Text style={[styles.textePropose, { color: c.texte }]}>
                  + {p.nom}
                  {p.role ? ` · ${p.role}` : ''}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bloc: { gap: 8 },
  vous: { alignSelf: 'center', paddingHorizontal: 16, paddingVertical: 6, borderRadius: 999, borderWidth: 1 },
  texteVous: { fontFamily: famille.texteFort, fontSize: 13 },
  tige: { alignSelf: 'center', width: 2, height: 14, marginTop: -8, marginBottom: -8 },
  ligne: { position: 'relative' },
  branche: { position: 'absolute', top: 0, bottom: 0, width: 2 },
  carte: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 16, borderWidth: 1 },
  point: { position: 'absolute', right: -1, bottom: -1, width: 12, height: 12, borderRadius: 6, borderWidth: 2 },
  textes: { flex: 1, minWidth: 0, gap: 2 },
  nom: { fontFamily: famille.texteGras, fontSize: 15 },
  role: { fontFamily: famille.texte, fontSize: 12.5, lineHeight: 17 },
  puces: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  puce: { fontFamily: famille.texteFort, fontSize: 11, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, overflow: 'hidden', maxWidth: 200 },
  ajout: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: 16, borderWidth: 1, borderStyle: 'dashed' },
  plus: { fontFamily: famille.titre, fontSize: 18 },
  texteAjout: { fontFamily: famille.texteFort, fontSize: 13.5, flex: 1 },
  proposes: { marginTop: 10, gap: 8 },
  texteProposes: { fontFamily: famille.texteMoyen, fontSize: 13 },
  listeProposes: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  propose: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1 },
  textePropose: { fontFamily: famille.texteFort, fontSize: 13 },
});
