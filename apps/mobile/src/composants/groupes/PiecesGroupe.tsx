import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { IconeDocument } from '@/composants/Icones';
import { tailleLisible } from '@/discussion/pieces';
import type { EvenementGroupe, Joint, NaturePieceGroupe } from '@/groupes/groupes';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

/** Un fichier joint dans la saisie : en cours d'envoi au salon, prêt (sa fiche), ou refusé. */
export type PieceGroupe = {
  cle: string;
  nom: string;
  nature: NaturePieceGroupe;
  mime: string;
  taille: number;
  apercu?: string;
  joint?: Joint;
  erreur?: string;
};

function Puce({
  nom,
  nature,
  taille,
  apercu,
  envoi,
  erreur,
  onRetirer,
  onTelecharger,
}: {
  nom: string;
  nature: NaturePieceGroupe;
  taille?: number;
  apercu?: string;
  envoi?: boolean;
  erreur?: string;
  onRetirer?: () => void;
  onTelecharger?: () => void;
}) {
  const c = usePalette();
  const contenu =
    nature === 'image' && apercu ? (
      <Image source={{ uri: apercu }} style={styles.vignette} accessibilityLabel={nom} />
    ) : (
      <View style={styles.fichier}>
        {envoi ? <ActivityIndicator color={c.accentTexte} /> : <IconeDocument couleur={erreur ? c.danger : c.accentTexte} taille={20} />}
        <View style={styles.fichierTextes}>
          <Text numberOfLines={1} style={[styles.nom, { color: erreur ? c.danger : c.texte }]}>
            {nom}
          </Text>
          {erreur ? (
            <Text numberOfLines={1} style={[styles.taille, { color: c.danger }]}>
              {erreur}
            </Text>
          ) : taille ? (
            <Text style={[styles.taille, { color: c.texteDiscret }]}>{tailleLisible(taille)}</Text>
          ) : null}
        </View>
      </View>
    );
  return (
    <View style={[styles.piece, { borderColor: erreur ? c.danger : c.bordure, backgroundColor: c.surface }]}>
      {onTelecharger ? (
        <Pressable accessibilityRole="button" accessibilityLabel={t('groupes.telecharger').replace('{nom}', nom)} onPress={onTelecharger}>
          {contenu}
        </Pressable>
      ) : (
        contenu
      )}
      {nature === 'image' && apercu && envoi ? (
        <View style={[StyleSheet.absoluteFill, styles.voile]}>
          <ActivityIndicator color="#FFFFFF" />
        </View>
      ) : null}
      {onRetirer ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${t('pieces.retirer')} ${nom}`}
          hitSlop={8}
          onPress={onRetirer}
          style={[styles.retirer, { backgroundColor: c.fond, borderColor: c.bordure }]}
        >
          <Text style={[styles.croix, { color: c.texte }]}>×</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Les fichiers joints au message en cours d'écriture : envoyés au salon, retirables jusqu'au départ. */
export function BandePiecesGroupe({ pieces, onRetirer }: { pieces: PieceGroupe[]; onRetirer(cle: string): void }) {
  if (!pieces.length) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.bande}
      keyboardShouldPersistTaps="handled"
      accessibilityLabel={t('groupes.fichiersJoints')}
    >
      {pieces.map((p) => (
        <Puce
          key={p.cle}
          nom={p.nom}
          nature={p.nature}
          taille={p.taille}
          apercu={p.apercu}
          envoi={!p.joint && !p.erreur}
          erreur={p.erreur}
          onRetirer={() => onRetirer(p.cle)}
        />
      ))}
    </ScrollView>
  );
}

/** Les fichiers d'un message : les images en vignette, les autres en puce ; tous téléchargeables. */
export function FichiersMessage({
  evenement,
  joints,
  apercus,
  aDroite,
  onTelecharger,
}: {
  evenement: EvenementGroupe;
  joints: Joint[];
  apercus: Record<string, string>;
  aDroite: boolean;
  onTelecharger(e: EvenementGroupe, j: Joint): void;
}) {
  if (!joints.length) return null;
  const envoye = evenement.seq > 0;
  return (
    <View style={[styles.message, aDroite && styles.aDroite]} accessibilityLabel={t('groupes.fichiersJoints')}>
      {joints.map((j) => (
        <Puce
          key={j.attachment_id}
          nom={j.name}
          nature={j.kind}
          taille={j.size}
          apercu={apercus[j.attachment_id]}
          onTelecharger={envoye ? () => onTelecharger(evenement, j) : undefined}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  bande: { gap: 8, paddingHorizontal: 12, paddingTop: 10 },
  message: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, maxWidth: '85%' },
  aDroite: { justifyContent: 'flex-end', alignSelf: 'flex-end' },
  piece: { borderWidth: 1, borderRadius: 12, overflow: 'visible' },
  vignette: { width: 150, height: 110, borderRadius: 11 },
  voile: { alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)', borderRadius: 11 },
  fichier: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 9, paddingHorizontal: 11, maxWidth: 230 },
  fichierTextes: { flexShrink: 1 },
  nom: { fontFamily: famille.texteFort, fontSize: 13 },
  taille: { fontFamily: famille.texte, fontSize: 11 },
  retirer: { position: 'absolute', top: -7, right: -7, width: 22, height: 22, borderRadius: 11, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  croix: { fontFamily: famille.texteFort, fontSize: 14, lineHeight: 16 },
});
