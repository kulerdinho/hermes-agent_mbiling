import { Platform, Pressable, Share, StyleSheet, Text, View } from 'react-native';

import { morceauxTexte } from '@/discussion/libelles';
import {
  COULEURS,
  citationReponse,
  decouperMentions,
  estHumain,
  ilYa,
  jointsDe,
  nomAgentGroupe,
  texteEvenement,
  textePlat,
  vusPar,
  type Activite,
  type AgentConnu,
  type EvenementGroupe,
  type Joint,
  type Salon,
} from '@/groupes/groupes';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

import { PastilleMembre } from './PastilleMembre';
import { FichiersMessage } from './PiecesGroupe';

type Props = {
  evenement: EvenementGroupe;
  salon: Salon;
  agents: AgentConnu[];
  couleurs: Map<string, string>;
  evenements: EvenementGroupe[];
  activite: Activite[];
  apercus: Record<string, string>;
  onTelecharger(e: EvenementGroupe, j: Joint): void;
  onRepondre(e: EvenementGroupe): void;
};

const POLICE_CODE = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });

/** Le texte, avec les « @nom » en or. */
function TexteMentions({ texte, couleur, couleurMention }: { texte: string; couleur: string; couleurMention: string }) {
  return (
    <Text selectable style={[styles.texte, { color: couleur }]}>
      {decouperMentions(texte).map((m, i) =>
        m.mention ? (
          <Text key={i} style={[styles.mention, { color: couleurMention }]}>
            {m.texte}
          </Text>
        ) : (
          m.texte
        ),
      )}
    </Text>
  );
}

/** La réponse d'un agent : paragraphes et blocs de code. */
function TexteAgent({ texte, couleur, couleurMention, fondCode }: { texte: string; couleur: string; couleurMention: string; fondCode: string }) {
  return (
    <View style={styles.paragraphes}>
      {morceauxTexte(texte).map((m, i) =>
        m.code ? (
          <Text key={i} selectable style={[styles.code, { color: couleur, backgroundColor: fondCode }]}>
            {m.texte}
          </Text>
        ) : (
          <TexteMentions key={i} texte={m.texte} couleur={couleur} couleurMention={couleurMention} />
        ),
      )}
    </View>
  );
}

/** Un message du groupe : le vôtre à droite (avec « Vu par »), celui d'un agent à gauche. */
export function MessageGroupe({ evenement: e, salon, agents, couleurs, evenements, activite, apercus, onTelecharger, onRepondre }: Props) {
  const c = usePalette();
  const texte = texteEvenement(e);
  const joints = jointsDe(e);

  if (estHumain(e)) {
    const vus = e.seq > 0 ? vusPar(e, evenements, activite) : [];
    const profilDe = (id: string) => salon.members.find((m) => m.member_id === id)?.profile ?? id;
    const noms = vus.map((id) => nomAgentGroupe(profilDe(id), agents));
    const citation = citationReponse(e, evenements, salon, agents);
    return (
      <View style={styles.moi}>
        <FichiersMessage evenement={e} joints={joints} apercus={apercus} aDroite onTelecharger={onTelecharger} />
        {texte ? (
          <View
            style={[
              styles.bulleMoi,
              { backgroundColor: c.bulleUtilisateur, borderColor: c.bulleUtilisateurBordure, opacity: e.seq < 0 ? 0.7 : 1 },
            ]}
          >
            {citation ? (
              <View style={[styles.citation, { borderLeftColor: c.accent, backgroundColor: c.surface }]}>
                <Text style={[styles.citationNom, { color: c.accentTexte }]}>{citation.nom}</Text>
                <Text numberOfLines={2} style={[styles.citationTexte, { color: c.texteDiscret }]}>
                  {citation.citation}
                </Text>
              </View>
            ) : null}
            <TexteMentions texte={texte} couleur={c.texte} couleurMention={c.accentTexte} />
          </View>
        ) : null}
        {e.seq < 0 ? (
          <Text style={[styles.etat, { color: c.texteDiscret }]}>{t('groupes.envoi')}</Text>
        ) : vus.length > 0 ? (
          <View
            accessible
            accessibilityLabel={t('groupes.vuPar').replace('{noms}', noms.join(', '))}
            style={[styles.vus, { borderColor: c.bordure, backgroundColor: c.surface }]}
          >
            <Text style={styles.yeux}>👀</Text>
            <View style={styles.pastilles}>
              {vus.map((id) => {
                const profil = profilDe(id);
                return (
                  <View key={id} style={styles.pastilleVue}>
                    <PastilleMembre nom={nomAgentGroupe(profil, agents)} couleur={couleurs.get(profil) ?? COULEURS[0]} taille={16} />
                  </View>
                );
              })}
            </View>
          </View>
        ) : (
          <Text style={[styles.etat, { color: c.texteDiscret }]}>{t('groupes.envoye')}</Text>
        )}
      </View>
    );
  }

  const profil = e.actor.profile || e.actor.id;
  const nom = e.actor.display_name || nomAgentGroupe(profil, agents);
  const couleur = couleurs.get(profil) ?? COULEURS[0];
  return (
    <View style={styles.agent}>
      <PastilleMembre nom={nom} couleur={couleur} />
      <View style={styles.agentCorps}>
        <Text style={styles.entete}>
          <Text style={[styles.auteur, { color: couleur }]}>{nom}</Text>
          <Text style={[styles.heure, { color: c.texteDiscret }]}>{`  ·  ${ilYa(e.created_at)}`}</Text>
        </Text>
        {texte ? (
          <View style={[styles.bulleAgent, { backgroundColor: c.surface, borderColor: c.bordure }]}>
            <TexteAgent texte={texte} couleur={c.texte} couleurMention={c.accentTexte} fondCode={c.surfaceHaute} />
          </View>
        ) : null}
        <FichiersMessage evenement={e} joints={joints} apercus={apercus} aDroite={false} onTelecharger={onTelecharger} />
        <View style={styles.actions}>
          <Pressable accessibilityRole="button" hitSlop={8} onPress={() => onRepondre(e)}>
            <Text style={[styles.action, { color: c.accentTexte }]}>{t('groupes.repondre')}</Text>
          </Pressable>
          {texte ? (
            <Pressable accessibilityRole="button" hitSlop={8} onPress={() => void Share.share({ message: textePlat(texte) })}>
              <Text style={[styles.action, { color: c.texteDiscret }]}>{t('groupes.partager')}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  moi: { alignSelf: 'flex-end', maxWidth: '85%', alignItems: 'flex-end', gap: 4 },
  bulleMoi: { paddingVertical: 10, paddingHorizontal: 14, borderWidth: 1, borderTopLeftRadius: 18, borderTopRightRadius: 18, borderBottomLeftRadius: 18, borderBottomRightRadius: 4 },
  citation: { borderLeftWidth: 3, borderRadius: 8, paddingVertical: 6, paddingHorizontal: 10, marginBottom: 6 },
  citationNom: { fontFamily: famille.texteFort, fontSize: 12.5 },
  citationTexte: { fontFamily: famille.texte, fontSize: 12.5 },
  etat: { fontFamily: famille.texte, fontSize: 11 },
  vus: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 999, paddingHorizontal: 6, paddingVertical: 2 },
  yeux: { fontSize: 11 },
  pastilles: { flexDirection: 'row' },
  pastilleVue: { marginLeft: -4 },
  agent: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, maxWidth: '94%' },
  agentCorps: { flexShrink: 1, gap: 4, minWidth: 0 },
  entete: { fontSize: 12 },
  auteur: { fontFamily: famille.texteGras, fontSize: 12 },
  heure: { fontFamily: famille.texte, fontSize: 11 },
  bulleAgent: { paddingVertical: 9, paddingHorizontal: 13, borderWidth: 1, borderTopLeftRadius: 4, borderTopRightRadius: 18, borderBottomLeftRadius: 18, borderBottomRightRadius: 18 },
  paragraphes: { gap: 8 },
  texte: { fontFamily: famille.texte, fontSize: 14.5, lineHeight: 21 },
  mention: { fontFamily: famille.texteGras },
  code: { fontFamily: POLICE_CODE, fontSize: 12.5, lineHeight: 18, padding: 8, borderRadius: 8 },
  actions: { flexDirection: 'row', gap: 16, paddingLeft: 2 },
  action: { fontFamily: famille.texteFort, fontSize: 12 },
});
