/**
 * Fichiers que l'agent renvoie : il les annonce dans sa réponse par `MEDIA:<chemin>` (une image
 * générée, un rapport, un son…), comme sur Telegram. L'application les retire du texte et les
 * montre sous la réponse. Fonctions pures ; règle reprise de `gateway/platforms/base.py`.
 */

export type GenreMedia = 'image' | 'audio' | 'video' | 'fichier';

export type MediaAgent = { chemin: string; nom: string; genre: GenreMedia };

const IMAGES = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'];
const AUDIO = ['mp3', 'm2a', 'wav', 'ogg', 'opus', 'm4a', 'flac'];
const VIDEO = ['mp4', 'mov', 'avi', 'mkv', 'webm', '3gp'];
const AUTRES = [
  'tiff', 'svg', 'pdf', 'docx', 'doc', 'odt', 'rtf', 'txt', 'md', 'epub', 'xlsx', 'xls', 'ods', 'csv', 'tsv', 'json', 'xml',
  'yaml', 'yml', 'kmz', 'kml', 'geojson', 'gpx', 'pptx', 'ppt', 'odp', 'key', 'zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z',
  'rar', 'apk', 'ipa', 'html', 'htm',
];
const EXTENSIONS = [...IMAGES, ...AUDIO, ...VIDEO, ...AUTRES].sort((a, b) => b.length - a.length).join('|');

/** `MEDIA:` puis un chemin absolu (ou `~/`) qui finit par une extension connue (un point final de phrase n'en fait pas partie). */
const BALISE = new RegExp(
  `MEDIA:[ \\t]*[\`"']?((?:~/|/)[^\\n\`"']*?\\.(?:${EXTENSIONS}))[\`"']?(?=[\\s\`"'*_,;:)\\]}]|[.!?](?:\\s|$)|MEDIA:|$)`,
  'gi',
);

/** Masque le code (blocs et en ligne) sans changer les positions : un exemple n'est pas un envoi. */
function masquer(texte: string): string {
  const blanc = (m: string) => m.replace(/[^\n]/g, ' ');
  return texte.replace(/```[\s\S]*?(```|$)/g, blanc).replace(/`[^`\n]*`/g, blanc);
}

export function genreMedia(chemin: string): GenreMedia {
  const ext = (/\.([a-z0-9]+)$/i.exec(chemin)?.[1] ?? '').toLowerCase();
  if (IMAGES.includes(ext)) return 'image';
  if (AUDIO.includes(ext)) return 'audio';
  if (VIDEO.includes(ext)) return 'video';
  return 'fichier';
}

/** Sépare le texte de la réponse et les fichiers annoncés (sans doublon, dans l'ordre). */
export function extraireMedias(texte: string): { texte: string; medias: MediaAgent[] } {
  const masque = masquer(texte);
  const zones: [number, number][] = [];
  const medias: MediaAgent[] = [];
  const vus = new Set<string>();
  for (const m of masque.matchAll(BALISE)) {
    const debut = m.index ?? 0;
    const chemin = texte.slice(debut, debut + m[0].length).replace(/^MEDIA:[ \t]*[`"']?/i, '').replace(/[`"']$/, '').trim();
    zones.push([debut, debut + m[0].length]);
    if (vus.has(chemin)) continue;
    vus.add(chemin);
    medias.push({ chemin, nom: chemin.split('/').pop() || chemin, genre: genreMedia(chemin) });
  }
  if (!medias.length) return { texte: texte.replace(/\[\[(audio_as_voice|as_document)\]\]/g, '').trim(), medias };
  let propre = '';
  let curseur = 0;
  for (const [a, b] of zones) {
    propre += texte.slice(curseur, a);
    curseur = b;
  }
  propre += texte.slice(curseur);
  propre = propre
    .replace(/\[\[(audio_as_voice|as_document)\]\]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { texte: propre, medias };
}

/** Le chemin à demander à la cellule pour lire un fichier de l'agent. */
export function cheminLecture(chemin: string, profil: string): string {
  const q = `path=${encodeURIComponent(chemin)}`;
  return `/api/fs/read-data-url?${q}${profil ? `&profile=${encodeURIComponent(profil)}` : ''}`;
}
