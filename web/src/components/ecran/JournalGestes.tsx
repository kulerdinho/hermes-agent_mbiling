/** « Ce que je fais » : le journal des gestes de l'agent, à la première personne, le plus récent en haut. */
import { Check, Globe, Keyboard, Loader2, MousePointerClick, MoveVertical, ScanEye, TriangleAlert } from "lucide-react";

import type { Geste, GenreGeste } from "@/lib/ecran-scene";
import { cn } from "@/lib/utils";

const ICONES: Partial<Record<GenreGeste, typeof Globe>> = {
  ouvrir: Globe,
  ecrire: Keyboard,
  touche: Keyboard,
  cliquer: MousePointerClick,
  defiler: MoveVertical,
};

const heure = (t: number) =>
  t ? new Date(t * 1000).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "";

export function JournalGestes({ gestes, max = 12, nom }: { gestes: Geste[]; max?: number; nom: string }) {
  const visibles = gestes.slice(-max).reverse();
  if (!visibles.length) {
    return <p className="text-xs text-muted-foreground">Le récit de {nom} apparaîtra ici, geste par geste.</p>;
  }
  return (
    <ol className="flex flex-col gap-1.5" aria-label={`Ce que fait ${nom}`}>
      {visibles.map((g, i) => {
        const Icone = ICONES[g.genre] ?? ScanEye;
        return (
          <li key={g.n} className={cn("mb-ecran-ligne", i === 0 && "mb-ecran-ligne-neuve")}>
            <span className={cn("mb-ecran-ligne-icone", g.etat === "echec" && "text-destructive")}>
              <Icone className="h-3.5 w-3.5" strokeWidth={2} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12.5px] text-foreground">{g.texte}</span>
              {g.etat === "echec" && <span className="block text-[11px] text-destructive">Ça n'a pas marché, je m'adapte.</span>}
            </span>
            <span className="flex shrink-0 items-center gap-1 text-[10.5px] tabular-nums text-muted-foreground">
              {heure(g.t)}
              {g.etat === "fait" && <Check className="h-3 w-3" style={{ color: "var(--mb-ok)" }} aria-label="fait" />}
              {g.etat === "en_cours" && <Loader2 className="h-3 w-3 animate-spin" aria-label="en cours" />}
              {g.etat === "echec" && <TriangleAlert className="h-3 w-3 text-destructive" aria-label="échec" />}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
