/**
 * Télécharge un fichier de l'agent depuis la cellule (`/api/fs/read-data-url`) vers le cache du
 * téléphone, pour l'afficher, l'écouter ou le partager. Un fichier n'est lu qu'une fois.
 */
import { Directory, File, Paths } from 'expo-file-system';

import type { AppelCellule } from '@/voix/voix';

import { cheminLecture } from './medias';

export type MediaLocal = { uri: string; mime: string };

export class ErreurMedia extends Error {
  constructor(public readonly statut: number) {
    super(`Fichier indisponible (${statut})`);
  }
}

const enCours = new Map<string, Promise<MediaLocal>>();
let numero = 0;

function dossier(): Directory {
  const d = new Directory(Paths.cache, 'mbiling-medias');
  if (!d.exists) d.create({ intermediates: true });
  return d;
}

async function telecharger(appel: AppelCellule, chemin: string, profil: string, nom: string): Promise<MediaLocal> {
  const reponse = await appel(cheminLecture(chemin, profil), { headers: { Accept: 'application/json' } });
  if (!reponse.ok) throw new ErreurMedia(reponse.status);
  const corps = (await reponse.json()) as { dataUrl?: unknown; data_url?: unknown };
  const dataUrl = typeof corps.dataUrl === 'string' ? corps.dataUrl : typeof corps.data_url === 'string' ? corps.data_url : '';
  const m = /^data:([^;,]+)?(?:;[^,]*)?;base64,(.*)$/s.exec(dataUrl);
  if (!m) throw new ErreurMedia(500);
  const propre = nom.replace(/[^\w.\-]+/g, '_').slice(-80) || 'fichier';
  const fichier = new File(dossier(), `${Date.now()}-${++numero}-${propre}`);
  fichier.create({ overwrite: true });
  await fichier.write(m[2], { encoding: 'base64' });
  return { uri: fichier.uri, mime: m[1] || 'application/octet-stream' };
}

export function chargerMedia(appel: AppelCellule, chemin: string, profil: string, nom: string): Promise<MediaLocal> {
  const cle = `${profil}\u0000${chemin}`;
  let p = enCours.get(cle);
  if (!p) {
    p = telecharger(appel, chemin, profil, nom);
    // Un échec se retente au prochain affichage.
    p.catch(() => enCours.delete(cle));
    enCours.set(cle, p);
  }
  return p;
}
