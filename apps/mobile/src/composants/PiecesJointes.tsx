import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { ApercuPiece } from '@/discussion/pieces';
import { tailleLisible } from '@/discussion/pieces';
import { t } from '@/i18n';
import { usePalette } from '@/theme/theme';
import { famille } from '@/theme/typographie';

import { IconeDocument } from './Icones';

/** Une pièce : vignette pour une image, nom et taille pour un fichier. */
function Piece({ piece, onRetirer }: { piece: ApercuPiece; onRetirer?: () => void }) {
  const c = usePalette();
  return (
    <View style={[styles.piece, { borderColor: c.bordure, backgroundColor: c.surface }]}>
      {piece.nature === 'image' ? (
        <Image source={{ uri: piece.uri }} style={styles.vignette} accessibilityLabel={piece.nom} />
      ) : (
        <View style={styles.fichier}>
          <IconeDocument couleur={c.accentTexte} taille={20} />
          <View style={styles.fichierTextes}>
            <Text numberOfLines={1} style={[styles.nom, { color: c.texte }]}>
              {piece.nom}
            </Text>
            {piece.taille ? <Text style={[styles.taille, { color: c.texteDiscret }]}>{tailleLisible(piece.taille)}</Text> : null}
          </View>
        </View>
      )}
      {onRetirer ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${t('pieces.retirer')} ${piece.nom}`}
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

/** Les pièces choisies, au-dessus de la zone de saisie, avant l'envoi. */
export function BandePieces({ pieces, onRetirer }: { pieces: ApercuPiece[]; onRetirer: (cle: string) => void }) {
  if (!pieces.length) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.bande} keyboardShouldPersistTaps="handled">
      {pieces.map((p) => (
        <Piece key={p.cle} piece={p} onRetirer={() => onRetirer(p.cle)} />
      ))}
    </ScrollView>
  );
}

/** Les pièces d'un message envoyé, dans sa bulle. */
export function PiecesBulle({ pieces }: { pieces: ApercuPiece[] }) {
  return (
    <View style={styles.dansBulle}>
      {pieces.map((p) => (
        <Piece key={p.cle} piece={p} />
      ))}
    </View>
  );
}

/** Le menu du trombone : galerie, appareil photo, document. */
export function MenuPieces({ onChoisir }: { onChoisir: (source: 'photos' | 'camera' | 'documents') => void }) {
  const c = usePalette();
  const options: ['photos' | 'camera' | 'documents', string][] = [
    ['photos', t('pieces.photos')],
    ['camera', t('pieces.camera')],
    ['documents', t('pieces.documents')],
  ];
  return (
    <View style={[styles.menu, { backgroundColor: c.barre, borderTopColor: c.barreBordure }]}>
      {options.map(([source, libelle]) => (
        <Pressable
          key={source}
          accessibilityRole="button"
          onPress={() => onChoisir(source)}
          style={({ pressed }) => [styles.option, { borderColor: c.bordure, backgroundColor: c.surface, opacity: pressed ? 0.8 : 1 }]}
        >
          <Text style={[styles.optionTexte, { color: c.texte }]}>{libelle}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  bande: { gap: 8, paddingHorizontal: 12, paddingTop: 10 },
  dansBulle: { gap: 6, marginBottom: 6 },
  piece: { borderWidth: 1, borderRadius: 12, overflow: 'visible' },
  vignette: { width: 76, height: 76, borderRadius: 11 },
  fichier: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 9, paddingHorizontal: 11, maxWidth: 220 },
  fichierTextes: { flexShrink: 1 },
  nom: { fontFamily: famille.texteFort, fontSize: 13 },
  taille: { fontFamily: famille.texte, fontSize: 11 },
  retirer: { position: 'absolute', top: -7, right: -7, width: 22, height: 22, borderRadius: 11, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  croix: { fontFamily: famille.texteFort, fontSize: 14, lineHeight: 16 },
  menu: { flexDirection: 'row', gap: 8, paddingHorizontal: 12, paddingTop: 10, borderTopWidth: 1 },
  option: { flex: 1, borderWidth: 1, borderRadius: 14, paddingVertical: 11, alignItems: 'center' },
  optionTexte: { fontFamily: famille.texteFort, fontSize: 13 },
});
