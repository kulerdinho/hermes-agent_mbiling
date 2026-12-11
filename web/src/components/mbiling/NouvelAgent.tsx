/**
 * « Ajouter dans l'équipe de … » : nom et rôle d'un nouvel agent. Il reçoit le cerveau de l'agent
 * principal et ses fichiers pré-remplis (modèles « membre » de Management), puis sa page s'ouvre.
 */
import { useState } from "react";
import { X } from "lucide-react";

import { Button } from "@nous-research/ui/ui/components/button";
import { useModalBehavior } from "@/hooks/useModalBehavior";
import { equipeApi } from "@/lib/equipe";
import { cn, themedBody } from "@/lib/utils";
import "./equipe.css";

export function NouvelAgent({
  responsable,
  nomResponsable,
  nomPropose = "",
  rolePropose = "",
  fermer,
  cree,
}: {
  responsable: string;
  nomResponsable: string;
  nomPropose?: string;
  rolePropose?: string;
  fermer: () => void;
  cree: (agent: string) => void;
}) {
  const [nom, setNom] = useState(nomPropose);
  const [role, setRole] = useState(rolePropose);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");
  const ref = useModalBehavior({ open: true, onClose: fermer });

  const creer = async () => {
    setEnvoi(true);
    setErreur("");
    try {
      const r = await equipeApi.creerAgent({ nom: nom.trim(), role: role.trim(), responsable });
      cree(r.agent);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
      setEnvoi(false);
    }
  };

  return (
    <div
      ref={ref}
      className="eq fixed inset-0 z-[100] flex items-center justify-center bg-background/85 p-4"
      onClick={(e) => e.target === e.currentTarget && fermer()}
      role="dialog"
      aria-modal="true"
      aria-labelledby="nouvel-agent-titre"
    >
      <div className={cn(themedBody, "mb-panel relative flex w-full max-w-md flex-col shadow-2xl")}>
        <Button ghost size="icon" onClick={fermer} className="absolute right-2 top-2 text-muted-foreground" aria-label="Fermer">
          <X />
        </Button>
        <header className="border-b border-border p-5 pb-3">
          <h2 id="nouvel-agent-titre" className="eq-titre-or text-base font-semibold">
            Nouvel agent dans l'équipe de {nomResponsable}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Il pense avec le même cerveau que votre agent principal. Vous compléterez sa personnalité ensuite.
          </p>
        </header>
        <form
          className="flex flex-col gap-4 p-5"
          onSubmit={(e) => {
            e.preventDefault();
            void creer();
          }}
        >
          <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
            Nom
            <input className="eq-champ" required autoFocus maxLength={64} placeholder="Ex. : Prospero" value={nom} onChange={(e) => setNom(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
            Rôle
            <input
              className="eq-champ"
              required
              maxLength={200}
              placeholder="Ex. : Prospection & leads"
              value={role}
              onChange={(e) => setRole(e.target.value)}
            />
          </label>
          {erreur && <p className="eq-erreur">{erreur}</p>}
          <div className="flex items-center gap-2">
            <button type="button" className="eq-bouton" onClick={fermer}>
              Annuler
            </button>
            <button type="submit" className="eq-bouton-or flex-1 justify-center" disabled={envoi || !nom.trim() || !role.trim()}>
              {envoi ? "Création…" : "Créer l'agent"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
