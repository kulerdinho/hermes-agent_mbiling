/**
 * Fenêtre flottante du navigateur du PC : dès qu'un agent se sert du navigateur du PC, une petite vue
 * en direct (avec reprise de main) s'ouvre sur toutes les pages de Mbiling Web. Réduire la garde en
 * pastille ; Fermer la cache jusqu'à la prochaine série d'actions ; Agrandir ouvre le Centre de contrôle.
 */
import { Maximize2, Minus, MonitorPlay, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";

import { EcranNavigateurPC } from "@/components/EcranNavigateurPC";
import { fetchJSON } from "@/lib/api";
import {
  ACTIVITE_NULLE,
  type Activite,
  fenetreVisible,
  lireActivite,
  lireFermeePour,
  noterFermeePour,
  ROUTE_ACTIVITE,
  RYTHME_ACTIVITE_MS,
} from "@/lib/ecran-activite";
import { cn } from "@/lib/utils";

export function FenetreEcranPC({ enHaut = false }: { enHaut?: boolean }) {
  const { pathname } = useLocation();
  const naviguer = useNavigate();
  const [activite, setActivite] = useState<Activite>(ACTIVITE_NULLE);
  const [fermeePour, setFermeePour] = useState<number | null>(lireFermeePour);
  const [reduite, setReduite] = useState(false);

  const relever = useCallback(async () => {
    if (document.visibilityState !== "visible") return;
    try {
      setActivite(lireActivite(await fetchJSON<unknown>(ROUTE_ACTIVITE)));
    } catch {
      setActivite(ACTIVITE_NULLE); // cellule plus ancienne (404) ou coupée : rien à montrer
    }
  }, []);

  useEffect(() => {
    void relever();
    const minuteur = window.setInterval(() => void relever(), RYTHME_ACTIVITE_MS);
    document.addEventListener("visibilitychange", relever);
    return () => {
      window.clearInterval(minuteur);
      document.removeEventListener("visibilitychange", relever);
    };
  }, [relever]);

  if (!fenetreVisible(activite, fermeePour, pathname)) return null;

  const fermer = () => {
    noterFermeePour(activite.debut);
    setFermeePour(activite.debut);
  };

  return (
    <aside
      aria-label="Navigateur du PC en direct"
      className={cn(
        "fixed right-3 z-50 flex max-h-[80dvh] w-[min(400px,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl border border-border bg-background-base shadow-2xl sm:right-4",
        enHaut ? "top-16" : "bottom-3 sm:bottom-4",
        reduite && "w-auto",
      )}
    >
      <header className="flex items-center gap-2 border-b border-border px-3 py-2">
        <span className="relative flex h-2.5 w-2.5 shrink-0">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-60" style={{ background: "var(--mb-accent)" }} />
          <span className="relative inline-flex h-2.5 w-2.5 rounded-full" style={{ background: "var(--mb-accent)" }} />
        </span>
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs font-semibold text-foreground"
          onClick={() => setReduite((v) => !v)}
          title={reduite ? "Afficher la vue" : "Réduire"}
        >
          <MonitorPlay className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">L'agent utilise le navigateur du PC</span>
        </button>
        <button type="button" className="mb-btn-ghost p-1" onClick={() => setReduite((v) => !v)} aria-label={reduite ? "Afficher la vue" : "Réduire"}>
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button type="button" className="mb-btn-ghost p-1" onClick={() => naviguer("/controle")} aria-label="Agrandir dans le Centre de contrôle">
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
        <button type="button" className="mb-btn-ghost p-1" onClick={fermer} aria-label="Fermer jusqu'à la prochaine fois">
          <X className="h-3.5 w-3.5" />
        </button>
      </header>
      {!reduite && (
        <div className="min-h-0 overflow-y-auto p-3">
          <EcranNavigateurPC compact />
        </div>
      )}
    </aside>
  );
}
