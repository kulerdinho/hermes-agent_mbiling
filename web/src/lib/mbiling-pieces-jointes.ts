/**
 * Mbiling: files joined to a chat message (photo, image, PDF, Excel, video, audio, any file).
 *
 * The browser keeps the chosen files until the message leaves; each page then hands them to the
 * gateway its own way (a discussion attaches them to the agent's session, a group uploads them
 * to the room). The size limits are the server's: it refuses a file that is too large and its
 * message is shown to the user.
 */

/** How the gateway carries a file: an image the agent sees, a PDF, or any other file. */
export type NaturePiece = "image" | "pdf" | "file";

/** A file chosen in the composer, not sent yet. */
export interface PieceLocale {
  cle: string;
  fichier: File;
  nature: NaturePiece;
  /** Thumbnail of an image (an object URL, freed with `libererPieces`). */
  apercu?: string;
}

/** A file shown in a message bubble. */
export interface PieceAffichee {
  nom: string;
  nature: NaturePiece;
  mime?: string;
  taille?: number;
  apercu?: string;
}

/** Image types the models read directly; other images travel as plain files. */
const IMAGES_VUES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export function naturePiece(fichier: { type: string; name: string }): NaturePiece {
  const type = (fichier.type || "").toLowerCase();
  if (IMAGES_VUES.has(type)) return "image";
  if (type === "application/pdf" || fichier.name.toLowerCase().endsWith(".pdf")) return "pdf";
  return "file";
}

let compteur = 0;

/** The files picked, pasted or dropped, ready to show as chips. */
export function preparerPieces(fichiers: FileList | File[] | null | undefined): PieceLocale[] {
  return Array.from(fichiers ?? []).map((fichier) => {
    const nature = naturePiece(fichier);
    compteur += 1;
    return {
      cle: `pj${Date.now()}-${compteur}`,
      fichier,
      nature,
      apercu: nature === "image" && typeof URL.createObjectURL === "function" ? URL.createObjectURL(fichier) : undefined,
    };
  });
}

export function libererPieces(pieces: PieceLocale[]) {
  for (const p of pieces) if (p.apercu && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(p.apercu);
}

export function versAffichage(p: PieceLocale): PieceAffichee {
  return { nom: p.fichier.name, nature: p.nature, mime: p.fichier.type, taille: p.fichier.size, apercu: p.apercu };
}

/** The file as a data URL (`data:<type>;base64,…`). */
export function lireDataUrl(fichier: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const lecteur = new FileReader();
    lecteur.onerror = () => reject(lecteur.error ?? new Error("lecture du fichier impossible"));
    lecteur.onload = () =>
      typeof lecteur.result === "string" ? resolve(lecteur.result) : reject(new Error("lecture du fichier impossible"));
    lecteur.readAsDataURL(fichier);
  });
}

/** The file's bytes in base64 (without the data URL prefix). */
export async function lireBase64(fichier: Blob): Promise<string> {
  const url = await lireDataUrl(fichier);
  return url.slice(url.indexOf(",") + 1);
}

/** A file received in base64, saved by the browser under its name. */
export function enregistrer(base64: string, nom: string, mime: string) {
  const url = URL.createObjectURL(versBlob(base64, mime));
  const lien = document.createElement("a");
  lien.href = url;
  lien.download = nom;
  document.body.appendChild(lien);
  lien.click();
  lien.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function versBlob(base64: string, mime: string): Blob {
  const brut = atob(base64);
  const octets = new Uint8Array(brut.length);
  for (let i = 0; i < brut.length; i += 1) octets[i] = brut.charCodeAt(i);
  return new Blob([octets], { type: mime || "application/octet-stream" });
}

/** « 2,4 Mo », « 830 Ko »… */
export function tailleLisible(octets?: number): string {
  if (octets == null) return "";
  if (octets < 1024) return `${octets} o`;
  if (octets < 1024 * 1024) return `${Math.round(octets / 1024)} Ko`;
  return `${(octets / (1024 * 1024)).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} Mo`;
}

/** Kind of file for its icon: image, pdf, sheet, video, audio or other. */
export function genrePiece(p: { nom: string; nature: NaturePiece; mime?: string }):
  | "image"
  | "pdf"
  | "tableur"
  | "video"
  | "audio"
  | "fichier" {
  const mime = (p.mime || "").toLowerCase();
  const ext = p.nom.toLowerCase().split(".").pop() ?? "";
  if (p.nature === "image" || mime.startsWith("image/")) return "image";
  if (p.nature === "pdf") return "pdf";
  if (mime.startsWith("video/") || ["mp4", "mov", "webm", "mkv", "avi"].includes(ext)) return "video";
  if (mime.startsWith("audio/") || ["mp3", "wav", "ogg", "m4a", "aac", "flac", "opus"].includes(ext)) return "audio";
  if (mime.includes("spreadsheet") || mime.includes("excel") || ["xls", "xlsx", "csv", "ods"].includes(ext)) return "tableur";
  return "fichier";
}

const LIGNE_REF = /^@(image|file):(.+)$/;

function sansGuillemets(v: string): string {
  const t = v.trim();
  const q = t[0];
  return (q === "`" || q === '"' || q === "'") && t.endsWith(q) && t.length > 1 ? t.slice(1, -1) : t;
}

/**
 * A message read back from the history carries its files as `@image:<path>` / `@file:<path>`
 * lines: they become chips, the rest stays the text.
 */
export function separerPieces(texte: string): { corps: string; pieces: PieceAffichee[] } {
  const pieces: PieceAffichee[] = [];
  const lignes = texte.split("\n").filter((ligne) => {
    const m = LIGNE_REF.exec(ligne.trim());
    if (!m) return true;
    const chemin = sansGuillemets(m[2]);
    const nom = chemin.split(/[\\/]/).pop() || chemin;
    pieces.push({ nom, nature: m[1] === "image" ? "image" : naturePiece({ type: "", name: nom }) });
    return false;
  });
  if (pieces.length === 0) return { corps: texte, pieces };
  return { corps: lignes.join("\n").trim(), pieces };
}
