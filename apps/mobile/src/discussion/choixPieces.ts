/**
 * Choisir des pièces sur le téléphone : photos et vidéos de la galerie, photo ou vidéo prise sur le
 * moment, documents.
 * Le contenu est lu ici (base64) ; l'envoi à la cellule est dans `pieces.ts`.
 */
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';

import { naturePiece, TAILLE_MAX_PIECE, type PieceEnvoi } from './pieces';

export type Choix = { pieces: PieceEnvoi[]; tropGrosses: string[]; refus?: 'camera' | 'photos' };

let numero = 0;
const cle = () => `p-${Date.now()}-${++numero}`;

async function lire(uri: string, base64?: string | null): Promise<string> {
  return base64 ?? (await new File(uri).base64());
}

/** La taille annoncée peut manquer : on vérifie aussi le contenu lu. */
const tropGros = (base64: string) => base64.length * 0.75 > TAILLE_MAX_PIECE;

async function depuisImages(assets: ImagePicker.ImagePickerAsset[]): Promise<Choix> {
  const pieces: PieceEnvoi[] = [];
  const tropGrosses: string[] = [];
  for (const a of assets) {
    const video = a.type === 'video';
    const horodatage = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    // Une photo HEIC est rendue en JPEG (quality < 1) : son nom suit. Une vidéo garde le sien.
    const nom = video
      ? a.fileName || `video-${horodatage}.mp4`
      : (a.fileName || `photo-${horodatage}.jpg`).replace(/\.(heic|heif)$/i, '.jpg');
    const taille = a.fileSize ?? 0;
    if (taille > TAILLE_MAX_PIECE) {
      tropGrosses.push(nom);
      continue;
    }
    const mime = a.mimeType || (video ? 'video/mp4' : 'image/jpeg');
    const base64 = await lire(a.uri, a.base64);
    if (tropGros(base64)) tropGrosses.push(nom);
    else pieces.push({ cle: cle(), nom, nature: naturePiece(mime, nom), mime, uri: a.uri, taille: taille || Math.round(base64.length * 0.75), base64 });
  }
  return { pieces, tropGrosses };
}

/**
 * Photos : JPEG un peu compressé (une photo HEIC de l'iPhone devient lisible par l'agent). Vidéos :
 * lues depuis leur fichier (le sélecteur ne rend pas leur base64), l'agent les ouvre avec ses outils.
 */
const OPTIONS_IMAGES: ImagePicker.ImagePickerOptions = { mediaTypes: ['images', 'videos'], quality: 0.8, base64: true };

export async function choisirPhotos(restantes: number): Promise<Choix> {
  const r = await ImagePicker.launchImageLibraryAsync({ ...OPTIONS_IMAGES, allowsMultipleSelection: true, selectionLimit: restantes });
  return r.canceled ? { pieces: [], tropGrosses: [] } : depuisImages(r.assets);
}

export async function prendrePhoto(): Promise<Choix> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) return { pieces: [], tropGrosses: [], refus: 'camera' };
  const r = await ImagePicker.launchCameraAsync(OPTIONS_IMAGES);
  return r.canceled ? { pieces: [], tropGrosses: [] } : depuisImages(r.assets);
}

export async function choisirDocuments(): Promise<Choix> {
  const r = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
  if (r.canceled) return { pieces: [], tropGrosses: [] };
  const pieces: PieceEnvoi[] = [];
  const tropGrosses: string[] = [];
  for (const d of r.assets) {
    const taille = d.size ?? 0;
    if (taille > TAILLE_MAX_PIECE) {
      tropGrosses.push(d.name);
      continue;
    }
    const mime = d.mimeType || 'application/octet-stream';
    const base64 = await lire(d.uri);
    if (tropGros(base64)) tropGrosses.push(d.name);
    else pieces.push({ cle: cle(), nom: d.name, nature: naturePiece(mime, d.name), mime, uri: d.uri, taille: taille || Math.round(base64.length * 0.75), base64 });
  }
  return { pieces, tropGrosses };
}
