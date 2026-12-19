import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { extraireMedias } from '@/discussion/medias';
import { libelleChoix, libelleOutil, libelleReponse, morceauxTexte } from '@/discussion/libelles';
import type { Bulle } from '@/discussion/transcription';
import { CarteQuestion } from './CarteQuestion';
import { MediasAgent } from './MediasAgent';
import { PiecesBulle } from './PiecesJointes';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

type Props = {
  bulle: Bulle;
  /** L'agent de la conversation : ses fichiers se lisent dans son profil. */
  profil: string;
  onRenvoyer(cle: string): void;
  onRepondre(idQuestion: string, choix: string): void;
  onRepondreQuestion(idQuestion: string, reponse: string | string[] | null): void;
};

const POLICE_CODE = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });

function TexteRiche({ texte, couleur, fondCode }: { texte: string; couleur: string; fondCode: string }) {
  return (
    <View style={styles.texteRiche}>
      {morceauxTexte(texte).map((m, i) =>
        m.code ? (
          <Text key={i} selectable style={[styles.code, { color: couleur, backgroundColor: fondCode }]}>
            {m.texte}
          </Text>
        ) : (
          <Text key={i} selectable style={[styles.texte, { color: couleur }]}>
            {m.texte}
          </Text>
        ),
      )}
    </View>
  );
}

/** Une bulle de la conversation, selon son type. */
export function BulleDiscussion({ bulle, profil, onRenvoyer, onRepondre, onRepondreQuestion }: Props) {
  const c = usePalette();

  switch (bulle.type) {
    case 'utilisateur': {
      const statut =
        bulle.etat === 'envoi'
          ? t('discussion.envoi')
          : bulle.etat === 'incertain'
            ? t('discussion.incertain')
            : bulle.etat === 'echec'
              ? t('discussion.echec')
              : bulle.mode === 'apres'
                ? t('pendant.noteApres')
                : bulle.mode === 'glisser'
                  ? t('pendant.noteGlisser')
                  : '';
      const aRenvoyer = bulle.etat === 'incertain' || bulle.etat === 'echec';
      return (
        <View style={styles.droite}>
          <View style={[styles.bulleUtilisateur, { backgroundColor: c.bulleUtilisateur, borderColor: c.bulleUtilisateurBordure }]}>
            {bulle.pieces?.length ? <PiecesBulle pieces={bulle.pieces} /> : null}
            {bulle.texte ? (
              <Text selectable style={[styles.texte, { color: c.texte }]}>
                {bulle.texte}
              </Text>
            ) : null}
          </View>
          {statut ? (
            <View style={styles.ligneStatut}>
              <Text style={[styles.statut, { color: aRenvoyer ? c.danger : c.texteDiscret }]}>{statut}</Text>
              {aRenvoyer ? (
                <Pressable accessibilityRole="button" hitSlop={8} onPress={() => onRenvoyer(bulle.cle)}>
                  <Text style={[styles.statutLien, { color: c.accentTexte }]}>{t('discussion.renvoyer')}</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
      );
    }

    case 'agent': {
      // Les fichiers annoncés (MEDIA:…) s'affichent sous la réponse, une fois celle-ci finie.
      const { texte, medias } = extraireMedias(bulle.texte);
      return (
        <View style={[styles.bulleAgent, { backgroundColor: c.surface, borderColor: c.bordure }]}>
          {texte ? <TexteRiche texte={texte} couleur={c.texte} fondCode={c.fond} /> : null}
          {!bulle.enCours && medias.length ? <MediasAgent medias={medias} profil={profil} /> : null}
        </View>
      );
    }

    case 'outil':
      return (
        <View style={[styles.pastilleOutil, { backgroundColor: c.surface, borderColor: c.bordure }]}>
          {bulle.enCours ? (
            <ActivityIndicator size="small" color={c.accentTexte} />
          ) : (
            <Svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke={c.succes} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
              <Path d="m5 12.5 4.5 4.5L19 7.5" />
            </Svg>
          )}
          <View style={styles.outilTextes}>
            <Text style={[styles.outilNom, { color: c.texteDoux }]} numberOfLines={1}>
              {libelleOutil(bulle.nom)}
            </Text>
            {bulle.contexte || bulle.resume ? (
              <Text style={[styles.outilDetail, { color: c.texteDiscret }]} numberOfLines={2}>
                {[bulle.contexte, bulle.resume].filter(Boolean).join(' · ')}
              </Text>
            ) : null}
          </View>
        </View>
      );

    case 'erreur':
      return (
        <View style={[styles.bulleAgent, { backgroundColor: c.surface, borderColor: c.danger }]}>
          <Text style={[styles.texte, { color: c.danger }]}>{bulle.texte || t('discussion.erreurAgent')}</Text>
        </View>
      );

    case 'sortie':
      return (
        <View style={[styles.bulleAgent, { backgroundColor: c.surface, borderColor: c.bordure }]}>
          <Text selectable style={[styles.code, { color: c.texte, padding: 0 }]}>
            {bulle.texte.trim() || t('commandes.sansSortie')}
          </Text>
        </View>
      );

    case 'info':
      return <Text style={[styles.info, { color: c.texteDiscret }]}>{t('discussion.arrete')}</Text>;

    case 'question':
      return <CarteQuestion bulle={bulle} onRepondre={onRepondreQuestion} />;

    case 'approbation':
      return (
        <View style={[styles.carte, { backgroundColor: c.surfaceHaute, borderColor: c.alerte }]}>
          <Text style={[styles.carteTitre, { color: c.alerte }]}>{t('approbation.titre')}</Text>
          {bulle.description ? <Text style={[styles.texte, { color: c.texte }]}>{bulle.description}</Text> : null}
          {bulle.commande ? (
            <Text selectable style={[styles.code, { color: c.texte, backgroundColor: c.fond }]}>
              {bulle.commande}
            </Text>
          ) : null}
          {bulle.reponse ? (
            <Text style={[styles.statut, { color: bulle.reponse === 'deny' ? c.danger : c.succes }]}>
              {libelleReponse(bulle.reponse)}
            </Text>
          ) : (
            <View style={styles.choix}>
              {bulle.choix.map((choix) => {
                const refus = choix === 'deny';
                return (
                  <Pressable
                    key={choix}
                    accessibilityRole="button"
                    onPress={() => onRepondre(bulle.idQuestion, choix)}
                    style={({ pressed }) => [
                      styles.boutonChoix,
                      refus
                        ? { borderColor: c.danger, borderWidth: 1.5 }
                        : { backgroundColor: choix === 'once' ? c.accent : 'transparent', borderColor: c.bordure, borderWidth: choix === 'once' ? 0 : 1 },
                      { opacity: pressed ? 0.8 : 1 },
                    ]}
                  >
                    <Text style={[styles.texteChoix, { color: refus ? c.danger : choix === 'once' ? c.surAccent : c.texte }]}>
                      {libelleChoix(choix)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>
      );
  }
}

const styles = StyleSheet.create({
  droite: { alignSelf: 'flex-end', maxWidth: '85%', alignItems: 'flex-end', gap: 4 },
  bulleUtilisateur: { borderWidth: 1, borderRadius: 20, borderBottomRightRadius: 6, paddingVertical: 10, paddingHorizontal: 14 },
  bulleAgent: { alignSelf: 'flex-start', maxWidth: '92%', borderWidth: 1, borderRadius: 20, borderBottomLeftRadius: 6, paddingVertical: 10, paddingHorizontal: 14 },
  texteRiche: { gap: 8 },
  texte: { fontFamily: famille.texte, fontSize: 15, lineHeight: 22 },
  code: { fontFamily: POLICE_CODE, fontSize: 13, lineHeight: 19, borderRadius: 10, padding: 10, overflow: 'hidden' },
  ligneStatut: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  statut: { fontFamily: famille.texteFort, fontSize: 12 },
  statutLien: { fontFamily: famille.texteFort, fontSize: 12, textDecorationLine: 'underline' },
  pastilleOutil: { alignSelf: 'flex-start', maxWidth: '92%', flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 14, paddingVertical: 7, paddingHorizontal: 11 },
  outilTextes: { flexShrink: 1 },
  outilNom: { fontFamily: famille.texteFort, fontSize: 13 },
  outilDetail: { fontFamily: famille.texte, fontSize: 12 },
  info: { alignSelf: 'center', fontFamily: famille.texteFort, fontSize: 12 },
  carte: { alignSelf: 'stretch', borderWidth: 1.5, borderRadius: 18, padding: 14, gap: 10 },
  carteTitre: { fontFamily: famille.texteGras, fontSize: 14 },
  choix: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  boutonChoix: { minHeight: 44, paddingHorizontal: 14, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  texteChoix: { fontFamily: famille.texteFort, fontSize: 14 },
});
