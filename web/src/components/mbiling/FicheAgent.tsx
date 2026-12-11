/**
 * « Modifier l'agent » : sa photo, son nom, son rôle et ses instructions, dans des mots simples
 * (sans passer par le fichier SOUL.md). Ouvert depuis la page Agents, ou depuis le rappel qui
 * clignote après l'accueil.
 */
import { useEffect, useState } from "react";
import { X } from "lucide-react";

import { Button } from "@nous-research/ui/ui/components/button";
import { useModalBehavior } from "@/hooks/useModalBehavior";
import { accueilApi, type FicheAgent as Fiche } from "@/lib/accueil";
import { cn, themedBody } from "@/lib/utils";
import { PhotoAgent } from "./PhotoAgent";

const INSTRUCTIONS_MAX = 20000;

export function FicheAgent({
  agent,
  fermer,
  enregistre,
}: {
  agent: string;
  fermer: () => void;
  enregistre: (fiche: Fiche) => void;
}) {
  const [fiche, setFiche] = useState<Fiche | null>(null);
  const [nom, setNom] = useState("");
  const [role, setRole] = useState("");
  const [instructions, setInstructions] = useState("");
  const [photo, setPhoto] = useState(false);
  const [erreur, setErreur] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const ref = useModalBehavior({ open: true, onClose: fermer });

  useEffect(() => {
    let vivant = true;
    accueilApi
      .fiche(agent)
      .then((f) => {
        if (!vivant) return;
        setFiche(f);
        setNom(f.nom || agent);
        setRole(f.role);
        setInstructions(f.instructions);
        setPhoto(f.photo);
      })
      .catch((e: unknown) => vivant && setErreur(e instanceof Error ? e.message : String(e)));
    return () => {
      vivant = false;
    };
  }, [agent]);

  const enregistrer = async () => {
    setEnvoi(true);
    setErreur("");
    try {
      const f = await accueilApi.ecrireFiche(agent, { nom: nom.trim(), role: role.trim(), instructions });
      enregistre({ ...f, photo });
      fermer();
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    } finally {
      setEnvoi(false);
    }
  };

  const champ =
    "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-[var(--mb-accent)]";

  return (
    <div
      ref={ref}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-background/85 p-4"
      onClick={(e) => e.target === e.currentTarget && fermer()}
      role="dialog"
      aria-modal="true"
      aria-labelledby="fiche-agent-titre"
    >
      <div className={cn(themedBody, "mb-panel relative flex max-h-[92vh] w-full max-w-xl flex-col shadow-2xl")}>
        <Button ghost size="icon" onClick={fermer} className="absolute right-2 top-2 text-muted-foreground" aria-label="Fermer">
          <X />
        </Button>
        <header className="border-b border-border p-5 pb-3">
          <h2 id="fiche-agent-titre" className="text-base font-semibold">
            Modifier l'agent
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Son nom, son rôle et ses instructions : il les suit dans chaque conversation.
          </p>
        </header>

        <form
          className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5"
          onSubmit={(e) => {
            e.preventDefault();
            void enregistrer();
          }}
        >
          {!fiche && !erreur ? (
            <p className="text-sm text-muted-foreground">Chargement…</p>
          ) : (
            <>
              <PhotoAgent agent={agent} nom={nom || agent} photo={photo} taille={56} modifiable change={setPhoto} />
              <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
                Nom
                <input className={champ} required maxLength={64} value={nom} onChange={(e) => setNom(e.target.value)} />
              </label>
              <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
                Rôle
                <input
                  className={champ}
                  required
                  maxLength={200}
                  placeholder="Ex. : CEO — dirige l'équipe d'agents"
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
                Instructions
                <textarea
                  className={cn(champ, "min-h-[220px] resize-y leading-relaxed")}
                  maxLength={INSTRUCTIONS_MAX}
                  placeholder="Ce qu'il doit faire, comment il doit travailler, ce qu'il ne doit jamais faire…"
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                />
                <span className="self-end text-[11px]">
                  {instructions.length} / {INSTRUCTIONS_MAX}
                </span>
              </label>
            </>
          )}
          {erreur && (
            <p className="text-sm" style={{ color: "var(--mb-danger)" }}>
              {erreur}
            </p>
          )}
          <div className="flex items-center gap-2">
            <Button type="button" ghost onClick={fermer}>
              Annuler
            </Button>
            <Button type="submit" className="flex-1" disabled={envoi || !fiche || !nom.trim() || !role.trim()}>
              {envoi ? "…" : "Enregistrer"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
