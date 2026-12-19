/**
 * Pièces jointes d'un message : une image est montrée à l'agent (`image.attach_bytes`, il la
 * voit) ; tout autre fichier (PDF, Excel, audio, vidéo…) est copié à côté de lui (`file.attach`)
 * et il l'ouvre avec ses outils. Comme Mbiling Web et le Desktop. Fonctions pures.
 */

export type NaturePiece = 'image' | 'fichier';

/** Ce que l'écran garde d'une pièce (aperçu, nom). */
export type ApercuPiece = { cle: string; nom: string; nature: NaturePiece; uri: string; taille: number };

/** Une pièce prête à partir : son contenu en base64. */
export type PieceEnvoi = ApercuPiece & { mime: string; base64: string };

/** Taille maximale d'une pièce envoyée du téléphone (la cellule refuse une image au-delà). */
export const TAILLE_MAX_PIECE = 25 * 1024 * 1024;

/** Nombre maximal de pièces dans un message. */
export const PIECES_MAX = 10;

const IMAGES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/bmp']);

export function naturePiece(mime: string, nom: string): NaturePiece {
  const m = mime.toLowerCase();
  if (IMAGES.has(m)) return 'image';
  if (!m || m === 'application/octet-stream') return /\.(jpe?g|png|gif|webp|bmp)$/i.test(nom) ? 'image' : 'fichier';
  return 'fichier';
}

/** Taille lisible : « 850 Ko », « 3,4 Mo ». */
export function tailleLisible(octets: number): string {
  if (octets < 1024 * 1024) return `${Math.max(1, Math.round(octets / 1024))} Ko`;
  return `${(octets / (1024 * 1024)).toFixed(1).replace('.', ',')} Mo`;
}

/** Le texte envoyé : le message, puis les références des fichiers copiés près de l'agent. */
export function texteAvecPieces(texte: string, pieces: Pick<ApercuPiece, 'nom'>[], refs: string[]): string {
  const corps = texte.trim() || (pieces.length ? `Fichiers joints : ${pieces.map((p) => p.nom).join(', ')}` : '');
  return [corps, ...refs].filter(Boolean).join('\n');
}

/** Un fichier déposé près de l'agent pendant son travail : son chemin côté cellule. */
export type FichierGlisse = { nom: string; chemin: string };

/**
 * Le texte d'un message glissé pendant le travail de l'agent : le message, puis la liste des
 * fichiers déposés avec leur chemin. Il arrive au milieu de son tour (pas de nouveau tour), donc
 * l'agent ouvre lui-même chaque chemin (image, vidéo, document). Même forme que le Desktop.
 */
export function texteGlisse(texte: string, fichiers: FichierGlisse[]): string {
  const corps = texte.trim() || (fichiers.length ? `Fichiers joints : ${fichiers.map((f) => f.nom).join(', ')}` : '');
  if (!fichiers.length) return corps;
  return `${corps}\n\nAttached files:\n${fichiers.map((f) => `- ${f.nom}: ${f.chemin}`).join('\n')}`;
}

type Requete = (methode: string, params: Record<string, unknown>) => Promise<unknown>;

export class ErreurPiece extends Error {
  constructor(public readonly nom: string, message: string) {
    super(message);
  }
}

/** Remet les pièces à la conversation de la cellule ; rend les lignes à ajouter au message. */
export async function joindrePieces(requete: Requete, sessionId: string, profil: string, pieces: PieceEnvoi[]): Promise<string[]> {
  const refs: string[] = [];
  for (const p of pieces) {
    // Une coupure du réseau remonte telle quelle : le message attend alors son retour.
    const r = ((await (p.nature === 'image'
      ? requete('image.attach_bytes', { session_id: sessionId, profile: profil, content_base64: p.base64, filename: p.nom })
      : requete('file.attach', { session_id: sessionId, profile: profil, name: p.nom, data_url: `data:${p.mime || 'application/octet-stream'};base64,${p.base64}` }))) ?? {}) as {
      attached?: unknown;
      message?: unknown;
      ref_text?: unknown;
    };
    if (r.attached === false) throw new ErreurPiece(p.nom, typeof r.message === 'string' ? r.message : 'refusé');
    if (p.nature === 'fichier') {
      if (typeof r.ref_text !== 'string' || !r.ref_text) throw new ErreurPiece(p.nom, 'refusé');
      refs.push(r.ref_text);
    }
  }
  return refs;
}

/**
 * Dépose les pièces d'un message glissé près de l'agent (`file.attach`, images comprises :
 * `image.attach_bytes` les garderait pour le prochain tour, que le glissé ne démarre pas).
 */
export async function deposerPourGlisser(requete: Requete, sessionId: string, profil: string, pieces: PieceEnvoi[]): Promise<FichierGlisse[]> {
  const fichiers: FichierGlisse[] = [];
  for (const p of pieces) {
    const r = ((await requete('file.attach', {
      session_id: sessionId,
      profile: profil,
      name: p.nom,
      data_url: `data:${p.mime || 'application/octet-stream'};base64,${p.base64}`,
    })) ?? {}) as { attached?: unknown; message?: unknown; path?: unknown };
    if (r.attached === false || typeof r.path !== 'string' || !r.path) {
      throw new ErreurPiece(p.nom, typeof r.message === 'string' ? r.message : 'refusé');
    }
    fichiers.push({ nom: p.nom, chemin: r.path });
  }
  return fichiers;
}
