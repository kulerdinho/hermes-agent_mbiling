/**
 * The « … » menu of a chat list row (a conversation, a group): Renommer, Archiver (or
 * Désarchiver in the archived view), Supprimer. The menu floats in a portal so the scrolling
 * list never clips it; renaming and deleting open a small dialog. Each action is the caller's
 * promise: a failure stays shown in the dialog (or under the menu row) and nothing is lost.
 */
import { Archive, ArchiveRestore, Loader2, MoreHorizontal, Pencil, Trash2, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { cn } from "@/lib/utils";

interface Props {
  /** What the row is, for the texts: « la conversation », « le groupe ». */
  nature: "conversation" | "groupe";
  nom: string;
  archive: boolean;
  renommer: (nom: string) => Promise<void>;
  archiver: (archive: boolean) => Promise<void>;
  supprimer: () => Promise<void>;
  className?: string;
}

const LARGEUR_MENU = 190;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function Dialogue({ titre, fermer, children }: { titre: string; fermer: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const echap = (e: KeyboardEvent) => e.key === "Escape" && fermer();
    window.addEventListener("keydown", echap);
    return () => window.removeEventListener("keydown", echap);
  }, [fermer]);
  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={titre}
      onMouseDown={(e) => e.target === e.currentTarget && fermer()}
    >
      <div className="mb-panel w-full max-w-md p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[16px] font-semibold text-foreground">{titre}</h2>
          <button type="button" onClick={fermer} aria-label="Fermer" className="rounded-lg p-1.5 text-muted-foreground hover:bg-raised">
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function MenuElement({ nature, nom, archive, renommer, archiver, supprimer, className }: Props) {
  const article = nature === "groupe" ? "le groupe" : "la conversation";
  const boutonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [ouvert, setOuvert] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const [dialogue, setDialogue] = useState<"renommer" | "supprimer" | null>(null);
  const [nouveauNom, setNouveauNom] = useState(nom);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  // Below the button, right-aligned; above it when the menu would leave the window.
  useLayoutEffect(() => {
    if (!ouvert || !boutonRef.current) return;
    const r = boutonRef.current.getBoundingClientRect();
    const hauteur = menuRef.current?.offsetHeight ?? 130;
    const enBas = r.bottom + 4 + hauteur <= window.innerHeight - 8;
    setPosition({
      top: enBas ? r.bottom + 4 : Math.max(8, r.top - 4 - hauteur),
      left: Math.max(8, Math.min(r.right - LARGEUR_MENU, window.innerWidth - LARGEUR_MENU - 8)),
    });
  }, [ouvert]);

  useEffect(() => {
    if (!ouvert) return;
    const fermer = () => setOuvert(false);
    const dehors = (e: MouseEvent) => {
      const cible = e.target as Node;
      if (!menuRef.current?.contains(cible) && !boutonRef.current?.contains(cible)) fermer();
    };
    const echap = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        fermer();
        boutonRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", dehors);
    window.addEventListener("keydown", echap);
    window.addEventListener("resize", fermer);
    // The list scrolls under a fixed menu: close rather than float away from its row.
    window.addEventListener("scroll", fermer, true);
    return () => {
      document.removeEventListener("mousedown", dehors);
      window.removeEventListener("keydown", echap);
      window.removeEventListener("resize", fermer);
      window.removeEventListener("scroll", fermer, true);
    };
  }, [ouvert]);

  const executer = async (action: () => Promise<void>) => {
    setEnvoi(true);
    setErreur(null);
    try {
      await action();
      setDialogue(null);
      setOuvert(false);
    } catch (e) {
      setErreur(message(e));
    } finally {
      setEnvoi(false);
    }
  };

  const entree =
    "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] text-foreground transition-colors hover:bg-raised disabled:opacity-40";

  return (
    <>
      <button
        ref={boutonRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setErreur(null);
          setOuvert((v) => !v);
        }}
        aria-label={`Actions sur ${article} « ${nom} »`}
        aria-haspopup="menu"
        aria-expanded={ouvert}
        title="Plus d'actions"
        className={cn(
          "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-card hover:text-foreground",
          ouvert && "bg-card text-foreground",
          className,
        )}
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>

      {ouvert &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={`Actions sur ${article}`}
            className="fixed z-50 rounded-xl border border-border bg-popover p-1.5 shadow-2xl"
            style={{ width: LARGEUR_MENU, top: position?.top ?? -9999, left: position?.left ?? -9999 }}
          >
            <button
              type="button"
              role="menuitem"
              autoFocus
              className={entree}
              onClick={() => {
                setNouveauNom(nom);
                setErreur(null);
                setOuvert(false);
                setDialogue("renommer");
              }}
            >
              <Pencil className="h-3.5 w-3.5 text-muted-foreground" /> Renommer
            </button>
            <button type="button" role="menuitem" className={entree} disabled={envoi} onClick={() => void executer(() => archiver(!archive))}>
              {envoi ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
              ) : archive ? (
                <ArchiveRestore className="h-3.5 w-3.5 text-muted-foreground" />
              ) : (
                <Archive className="h-3.5 w-3.5 text-muted-foreground" />
              )}
              {archive ? "Désarchiver" : "Archiver"}
            </button>
            <div className="my-1 h-px bg-border" />
            <button
              type="button"
              role="menuitem"
              className={entree}
              style={{ color: "var(--mb-danger)" }}
              onClick={() => {
                setErreur(null);
                setOuvert(false);
                setDialogue("supprimer");
              }}
            >
              <Trash2 className="h-3.5 w-3.5" /> Supprimer
            </button>
            {erreur && !dialogue && (
              <p className="px-2.5 pt-1.5 pb-1 text-xs" style={{ color: "var(--mb-danger)" }}>
                {erreur}
              </p>
            )}
          </div>,
          document.body,
        )}

      {dialogue === "renommer" && (
        <Dialogue titre={nature === "groupe" ? "Renommer le groupe" : "Renommer la conversation"} fermer={() => setDialogue(null)}>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              const propre = nouveauNom.trim();
              if (propre && propre !== nom) void executer(() => renommer(propre));
              else setDialogue(null);
            }}
          >
            <input
              autoFocus
              value={nouveauNom}
              onChange={(e) => setNouveauNom(e.target.value)}
              onFocus={(e) => e.target.select()}
              maxLength={200}
              aria-label="Nouveau nom"
              className="h-10 border px-3"
            />
            {erreur && <p className="text-sm" style={{ color: "var(--mb-danger)" }}>Le nom n'a pas pu être changé : {erreur}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" className="mb-btn-ghost" onClick={() => setDialogue(null)}>
                Annuler
              </button>
              <button type="submit" className="mb-btn-accent disabled:opacity-40" disabled={!nouveauNom.trim() || envoi}>
                {envoi && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Renommer
              </button>
            </div>
          </form>
        </Dialogue>
      )}

      {dialogue === "supprimer" && (
        <Dialogue titre={nature === "groupe" ? "Supprimer le groupe ?" : "Supprimer la conversation ?"} fermer={() => setDialogue(null)}>
          <p className="text-sm text-muted-foreground">
            {nature === "groupe"
              ? `« ${nom} » et toute sa discussion seront supprimés définitivement. Les agents arrêteront d'y travailler.`
              : `« ${nom} » et tous ses messages seront supprimés définitivement.`}{" "}
            {nature === "groupe"
              ? "Pour le garder hors de la liste sans le perdre, utilisez plutôt « Archiver »."
              : "Pour la garder hors de la liste sans la perdre, utilisez plutôt « Archiver »."}
          </p>
          {erreur && <p className="mt-3 text-sm" style={{ color: "var(--mb-danger)" }}>La suppression a échoué : {erreur}</p>}
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className="mb-btn-ghost" onClick={() => setDialogue(null)}>
              Annuler
            </button>
            <button
              type="button"
              autoFocus
              className="mb-btn-accent disabled:opacity-40"
              style={{ background: "var(--mb-danger)", color: "#fff" }}
              disabled={envoi}
              onClick={() => void executer(supprimer)}
            >
              {envoi && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Supprimer
            </button>
          </div>
        </Dialogue>
      )}
    </>
  );
}
