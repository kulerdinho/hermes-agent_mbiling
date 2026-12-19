/**
 * Mbiling: the composer's « Joindre » button and the chips of joined files, shared by the
 * Discussion page and the Groupes page.
 */
import { Download, File, FileAudio, FileSpreadsheet, FileText, FileVideo, ImageIcon, Loader2, Paperclip, X } from "lucide-react";
import { useRef } from "react";

import { genrePiece, tailleLisible, type PieceAffichee } from "@/lib/mbiling-pieces-jointes";
import { cn } from "@/lib/utils";

/** The paperclip: opens the file picker (several files at once, any type). */
export function BoutonJoindre({
  ajouter,
  desactive,
  libelle = "Joindre des fichiers",
}: {
  ajouter: (fichiers: File[]) => void;
  desactive?: boolean;
  libelle?: string;
}) {
  const entree = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={entree}
        type="file"
        multiple
        hidden
        data-testid="choix-fichiers"
        onChange={(e) => {
          const fichiers = Array.from(e.target.files ?? []);
          e.currentTarget.value = "";
          if (fichiers.length) ajouter(fichiers);
        }}
      />
      <button
        type="button"
        onClick={() => entree.current?.click()}
        disabled={desactive}
        aria-label={libelle}
        title={`${libelle} (photo, image, PDF, Excel, vidéo, audio…)`}
        className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-raised hover:text-foreground disabled:opacity-40"
      >
        <Paperclip className="h-[18px] w-[18px]" />
      </button>
    </>
  );
}

const ICONES = {
  image: ImageIcon,
  pdf: FileText,
  tableur: FileSpreadsheet,
  video: FileVideo,
  audio: FileAudio,
  fichier: File,
};

/** One joined file: its thumbnail (image) or icon, name and size; remove or download on demand. */
export function PucePiece({
  piece,
  retirer,
  telecharger,
  envoi,
  erreur,
}: {
  piece: PieceAffichee;
  retirer?: () => void;
  telecharger?: () => void;
  envoi?: boolean;
  erreur?: string;
}) {
  const Icone = ICONES[genrePiece(piece)];
  const taille = tailleLisible(piece.taille);
  return (
    <span
      className={cn(
        "inline-flex max-w-full min-w-0 items-center gap-2 rounded-xl border bg-card py-1 pr-1 pl-1 text-[12.5px] text-foreground",
        erreur ? "border-[var(--mb-danger)]" : "border-border",
      )}
      title={erreur ? `${piece.nom} : ${erreur}` : piece.nom}
    >
      {piece.apercu ? (
        <img src={piece.apercu} alt="" className="h-8 w-8 shrink-0 rounded-lg object-cover" />
      ) : (
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-raised">
          <Icone className="h-4 w-4" style={{ color: "var(--mb-accent-text)" }} />
        </span>
      )}
      <span className="flex min-w-0 flex-col pr-1 leading-tight">
        <span className="max-w-48 truncate">{piece.nom}</span>
        {(taille || envoi || erreur) && (
          <span className={cn("text-[11px]", erreur ? "text-[var(--mb-danger)]" : "text-muted-foreground")}>
            {erreur ? "Échec de l'envoi" : envoi ? "Envoi…" : taille}
          </span>
        )}
      </span>
      {envoi && <Loader2 className="mr-1 h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />}
      {telecharger && (
        <button
          type="button"
          onClick={telecharger}
          aria-label={`Télécharger ${piece.nom}`}
          title="Télécharger"
          className="rounded-md p-1 text-muted-foreground hover:bg-raised hover:text-foreground"
        >
          <Download className="h-3.5 w-3.5" />
        </button>
      )}
      {retirer && (
        <button
          type="button"
          onClick={retirer}
          aria-label={`Retirer ${piece.nom}`}
          title="Retirer"
          className="rounded-md p-1 text-muted-foreground hover:bg-raised hover:text-foreground"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </span>
  );
}

/** The files pasted (Ctrl+V) or dropped on the composer. */
export function fichiersDe(donnees: DataTransfer | null): File[] {
  if (!donnees) return [];
  if (donnees.files?.length) return Array.from(donnees.files);
  return Array.from(donnees.items ?? [])
    .filter((i) => i.kind === "file")
    .map((i) => i.getAsFile())
    .filter((f): f is File => f !== null);
}
