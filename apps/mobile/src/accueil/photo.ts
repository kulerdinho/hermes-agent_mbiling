/**
 * Photo de l'agent principal (facultative) : choisie dans la galerie, recadrée en carré et
 * compressée en JPEG avant l'envoi, comme `reduirePhoto` de Mbiling Web.
 */
import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';

import { adressePhotoData, typeImageBase64 } from './accueil';

export type PhotoChoisie = { uri: string; image: string };

/** null : l'utilisateur a renoncé. Lève une erreur lisible si l'image ne convient pas. */
export async function choisirPhotoAgent(): Promise<PhotoChoisie | null> {
  const r = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 0.6,
    base64: true,
  });
  const asset = r.canceled ? null : r.assets?.[0];
  if (!asset) return null;
  const base64 = asset.base64 ?? (await new File(asset.uri).base64());
  return { uri: asset.uri, image: adressePhotoData(typeImageBase64(base64) ?? asset.mimeType, base64) };
}
