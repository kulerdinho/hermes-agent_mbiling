/**
 * Les fichiers d'un groupe sur le téléphone : un fichier relu du salon est écrit dans le cache
 * (pour sa vignette), puis partagé ou enregistré avec la feuille de partage du téléphone.
 */
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

let numero = 0;

function dossier(): Directory {
  const d = new Directory(Paths.cache, 'mbiling-groupes');
  if (!d.exists) d.create({ intermediates: true });
  return d;
}

/** Écrit le fichier (base64) dans le cache ; rend son adresse locale. */
export async function ecrireLocal(base64: string, nom: string): Promise<string> {
  const propre = nom.replace(/[^\w.\-]+/g, '_').slice(-80) || 'fichier';
  const fichier = new File(dossier(), `${Date.now()}-${++numero}-${propre}`);
  fichier.create({ overwrite: true });
  await fichier.write(base64, { encoding: 'base64' });
  return fichier.uri;
}

/** « Télécharger » sur le téléphone : la feuille de partage (Enregistrer dans Fichiers, envoyer…). */
export async function partagerFichier(uri: string, mime: string, nom: string): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) return;
  await Sharing.shareAsync(uri, { mimeType: mime, dialogTitle: nom });
}
