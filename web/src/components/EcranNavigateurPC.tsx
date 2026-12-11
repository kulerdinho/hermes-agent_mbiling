/**
 * Écran du navigateur du PC (points 1c.7 et 1c.8) : vue en direct de l'onglet que l'agent pilote
 * sur le PC de l'utilisateur, et reprise de main (clic, saisie, touches, défilement).
 * Routes de la cellule : /api/plugins/mbiling_mains/ecran/… (plugins/mbiling_mains/ecran.py).
 */
import { Download, Hand, Loader2, MonitorPlay, Pause, Play } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { authedFetch, fetchJSON } from "@/lib/api";

interface Onglet {
  id: string;
  titre: string;
  adresse: string;
}

const BASE = "/api/plugins/mbiling_mains/ecran";
const RYTHME_IMAGE_MS = 1_200;
const RYTHME_ONGLETS_MS = 5_000;
const TOUCHES = new Set(["Enter", "Backspace", "Tab", "Escape", "Delete", "ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown", "PageUp", "PageDown", "Home", "End"]);

/**
 * Le navigateur du PC est injoignable (aucun PC relié à l'organisation, application fermée ou
 * navigateur fermé) : dire quoi faire plutôt qu'afficher l'erreur technique, gardée en infobulle.
 */
function AucunPC({ detail }: { detail: string }) {
  return (
    <div className="flex flex-col gap-2 text-sm text-muted-foreground" title={detail}>
      <p className="font-medium text-foreground">Aucun PC relié pour l'instant.</p>
      <p>
        L'agent travaille dans le navigateur de votre PC. Installez Mbiling Desktop sur votre PC et connectez-vous avec
        votre compte : ce que fait l'agent s'affichera ici, en direct.
      </p>
      <p className="text-xs">Déjà installé ? Ouvrez Mbiling Desktop sur votre PC et restez connecté.</p>
      <a href="/telecharger" target="_blank" rel="noopener noreferrer" className="mb-btn-accent inline-flex w-fit items-center gap-1 text-xs">
        <Download className="h-3.5 w-3.5" /> Télécharger Mbiling Desktop
      </a>
    </div>
  );
}

/**
 * `compact` : sans cadre ni titre, pour la fenêtre flottante (FenetreEcranPC).
 * `titre` et `action` permettent de le reprendre ailleurs (tableau de bord : « Écran de l'agent »).
 */
export function EcranNavigateurPC({
  compact = false,
  titre = "Navigateur du PC",
  action,
}: { compact?: boolean; titre?: string; action?: React.ReactNode } = {}) {
  const [onglets, setOnglets] = useState<Onglet[] | null>(null);
  const [choisi, setChoisi] = useState<string>("");
  const [image, setImage] = useState<string>("");
  const [erreur, setErreur] = useState<string>("");
  const [enDirect, setEnDirect] = useState(true);
  const [main, setMain] = useState(false);
  const imageRef = useRef<string>("");

  const chargerOnglets = useCallback(async () => {
    try {
      const r = await fetchJSON<{ onglets: Onglet[] }>(`${BASE}/onglets`);
      setOnglets(r.onglets);
      setErreur("");
      setChoisi((c) => (c && r.onglets.some((o) => o.id === c) ? c : r.onglets[0]?.id ?? ""));
    } catch (e) {
      setOnglets([]);
      setErreur(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void chargerOnglets();
    const minuteur = window.setInterval(() => void chargerOnglets(), RYTHME_ONGLETS_MS);
    return () => window.clearInterval(minuteur);
  }, [chargerOnglets]);

  useEffect(() => {
    if (!choisi || !enDirect) return;
    let vivant = true;
    let enCours = false;
    const rafraichir = async () => {
      if (enCours) return;
      enCours = true;
      try {
        const r = await authedFetch(`${BASE}/${encodeURIComponent(choisi)}/capture`, { cache: "no-store" });
        if (r.ok && vivant) {
          const url = URL.createObjectURL(await r.blob());
          if (imageRef.current) URL.revokeObjectURL(imageRef.current);
          imageRef.current = url;
          setImage(url);
        }
      } catch {
        /* le prochain tour réessaie */
      } finally {
        enCours = false;
      }
    };
    void rafraichir();
    const minuteur = window.setInterval(() => void rafraichir(), RYTHME_IMAGE_MS);
    return () => {
      vivant = false;
      window.clearInterval(minuteur);
    };
  }, [choisi, enDirect]);

  useEffect(() => () => {
    if (imageRef.current) URL.revokeObjectURL(imageRef.current);
  }, []);

  const geste = useCallback(
    async (corps: Record<string, unknown>) => {
      if (!choisi) return;
      try {
        await fetchJSON(`${BASE}/${encodeURIComponent(choisi)}/geste`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(corps),
        });
      } catch (e) {
        setErreur(e instanceof Error ? e.message : String(e));
      }
    },
    [choisi],
  );

  const position = (e: React.MouseEvent<HTMLImageElement> | React.WheelEvent<HTMLImageElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };

  const onglet = onglets?.find((o) => o.id === choisi);

  return (
    <section className={compact ? "flex min-h-0 flex-col" : "mb-card flex min-h-0 flex-col p-4"}>
      <div className={compact ? "mb-2 flex flex-wrap items-center justify-end gap-2" : "mb-3 flex flex-wrap items-center justify-end gap-2"}>
        {!compact && (
          <h2 className="mr-auto flex items-center gap-2 text-[14px] font-semibold text-foreground">
            <MonitorPlay className="h-4 w-4" /> {titre}
          </h2>
        )}
        {action}
        {choisi && (
        <div className="flex flex-wrap items-center gap-2">
          {onglets && onglets.length > 1 && (
            <select
              className="rounded-lg border border-border bg-background-base px-2 py-1 text-xs"
              value={choisi}
              onChange={(e) => setChoisi(e.target.value)}
              aria-label="Onglet affiché"
            >
              {onglets.map((o) => (
                <option key={o.id} value={o.id}>{o.titre || o.adresse}</option>
              ))}
            </select>
          )}
          <button type="button" className="mb-btn-ghost inline-flex items-center gap-1 text-xs" onClick={() => setEnDirect((v) => !v)}>
            {enDirect ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {enDirect ? "Figer" : "En direct"}
          </button>
          <button
            type="button"
            className={main ? "mb-btn-accent inline-flex items-center gap-1 text-xs" : "mb-btn-ghost inline-flex items-center gap-1 text-xs"}
            onClick={() => setMain((v) => !v)}
            disabled={!choisi}
          >
            <Hand className="h-3.5 w-3.5" /> {main ? "Rendre la main" : "Prendre la main"}
          </button>
        </div>
        )}
      </div>

      {onglets === null ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Recherche du navigateur du PC…</p>
      ) : !choisi ? (
        erreur ? (
          <AucunPC detail={erreur} />
        ) : (
          <p className="text-sm text-muted-foreground">
            Votre PC est relié. Aucune page n'est ouverte par l'agent pour l'instant : elle s'affichera ici dès qu'il se servira du navigateur.
          </p>
        )
      ) : (
        <div className="flex flex-col gap-2">
          {onglet && <p className="truncate text-xs text-muted-foreground">{onglet.titre} · {onglet.adresse}</p>}
          {image ? (
            <img
              src={image}
              alt="Vue en direct du navigateur du PC"
              tabIndex={main ? 0 : -1}
              className={main ? "w-full cursor-crosshair rounded-xl border-2 outline-none" : "w-full rounded-xl border border-border"}
              style={main ? { borderColor: "var(--mb-accent)" } : undefined}
              onClick={(e) => main && void geste({ type: "clic", ...position(e) })}
              onWheel={(e) => main && void geste({ type: "defiler", ...position(e), dy: e.deltaY })}
              onKeyDown={(e) => {
                if (!main) return;
                if (TOUCHES.has(e.key)) {
                  e.preventDefault();
                  void geste({ type: "touche", touche: e.key });
                } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
                  e.preventDefault();
                  void geste({ type: "texte", texte: e.key });
                }
              }}
            />
          ) : (
            <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Première image…</p>
          )}
          {main && <p className="text-xs text-muted-foreground">Vous avez la main : cliquez dans l'image, faites défiler, tapez au clavier. L'agent continue en parallèle.</p>}
          {erreur && <p className="text-xs text-destructive">{erreur}</p>}
        </div>
      )}
    </section>
  );
}
