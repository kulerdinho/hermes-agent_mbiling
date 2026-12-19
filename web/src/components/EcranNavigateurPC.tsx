/**
 * Écran de l'agent (points 1c.7 et 1c.8) : l'onglet qu'il pilote sur le PC de l'utilisateur, montré comme
 * l'écran d'un collègue au travail. Son visage et son nom, ce qu'il est en train de faire à la première
 * personne, son curseur à son nom qui va cliquer, ce qu'il écrit, et le journal « Ce que je fais ».
 * L'utilisateur peut figer l'image ou prendre la main (clic, saisie, touches, défilement).
 * Routes de la cellule : /api/plugins/mbiling_mains/ecran/… (plugins/mbiling_mains/ecran.py, recit.py).
 */
import { Download, Hand, Loader2, Pause, Play } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { AvatarAgent } from "@/components/ecran/AvatarAgent";
import { JournalGestes } from "@/components/ecran/JournalGestes";
import { SceneNavigateur } from "@/components/ecran/SceneNavigateur";
import { collegue, useLecture, useRecit } from "@/components/ecran/useCollegue";
import { authedFetch, fetchJSON } from "@/lib/api";
import { dureeTravail, lireScene, type Scene } from "@mbiling/shared";
import { cn } from "@/lib/utils";

interface Onglet {
  id: string;
  titre: string;
  adresse: string;
}

const BASE = "/api/plugins/mbiling_mains/ecran";
const RYTHME_IMAGE_MS = 1_000;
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

/** L'image et ce qu'il faut pour y dessiner l'agent ; une cellule plus ancienne n'a que la capture JPEG. */
function useScene(onglet: string, enDirect: boolean): Scene | null {
  const [scene, setScene] = useState<Scene | null>(null);
  const urlObjet = useRef("");
  const sansScene = useRef(false);

  useEffect(() => {
    setScene(null);
  }, [onglet]);

  useEffect(() => {
    if (!onglet || !enDirect) return;
    let vivant = true;
    let enCours = false;
    const rafraichir = async () => {
      if (enCours || document.visibilityState !== "visible") return;
      enCours = true;
      try {
        if (!sansScene.current) {
          try {
            const s = lireScene(await fetchJSON<unknown>(`${BASE}/${encodeURIComponent(onglet)}/scene`));
            if (s && vivant) setScene(s);
            return;
          } catch (e) {
            // Une cellule plus ancienne n'a pas la route : on se contente de la capture JPEG.
            if ((e as { status?: number })?.status !== 404) return; // le prochain tour réessaie
            sansScene.current = true;
          }
        }
        const r = await authedFetch(`${BASE}/${encodeURIComponent(onglet)}/capture`, { cache: "no-store" });
        if (r.ok && vivant) {
          const url = URL.createObjectURL(await r.blob());
          if (urlObjet.current) URL.revokeObjectURL(urlObjet.current);
          urlObjet.current = url;
          setScene({ image: url, largeur: null, hauteur: null, champ: null });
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
  }, [onglet, enDirect]);

  useEffect(() => () => {
    if (urlObjet.current) URL.revokeObjectURL(urlObjet.current);
  }, []);
  return scene;
}

/** Re-rendu chaque minute pour « au travail depuis … ». */
function useHorloge(ms = 30_000) {
  const [, setT] = useState(0);
  useEffect(() => {
    const m = window.setInterval(() => setT((t) => t + 1), ms);
    return () => window.clearInterval(m);
  }, [ms]);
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
  // Où travaille l'agent : navigateur du PC, ou navigateur du nuage quand aucun PC n'est relié.
  const [lieu, setLieu] = useState<"pc" | "nuage" | "">("");
  const [choisi, setChoisi] = useState<string>("");
  const [erreur, setErreur] = useState<string>("");
  const [enDirect, setEnDirect] = useState(true);
  const [main, setMain] = useState(false);
  useHorloge();

  const { recit, charge } = useRecit(enDirect);
  const fiche = collegue(recit);
  const { courant, joues } = useLecture(recit.gestes, charge);
  const scene = useScene(choisi, enDirect);

  const chargerOnglets = useCallback(async () => {
    try {
      const r = await fetchJSON<{ onglets: Onglet[]; lieu?: string }>(`${BASE}/onglets`);
      setOnglets(r.onglets);
      setLieu(r.lieu === "pc" || r.lieu === "nuage" ? r.lieu : "");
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

  const onglet = onglets?.find((o) => o.id === choisi);
  const auTravail = recit.actif && !!choisi;
  const prenom = fiche.nom.split(/\s+/)[0] || fiche.nom;
  const statut = !choisi
    ? onglets === null ? "Je cherche le navigateur du PC…" : erreur ? "Hors ligne" : "Disponible"
    : main
      ? "Je vous laisse la main, je regarde."
      : auTravail && courant
        ? courant.texte
        : "Disponible : je n'utilise pas le navigateur en ce moment.";

  return (
    <section className={cn("mb-ecran", compact ? "flex min-h-0 flex-col gap-2" : "mb-card flex min-h-0 flex-col gap-3 p-4")}>
      {/* Présence : qui travaille, et ce qu'il fait, à la première personne. */}
      <header className="flex flex-wrap items-center gap-3">
        <AvatarAgent nom={fiche.nom} photo={fiche.photo} taille={compact ? 34 : 44} auTravail={auTravail && !main} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-baseline gap-x-2 text-[14px] font-semibold leading-tight text-foreground">
            <span className="truncate">{fiche.nom}</span>
            {!compact && (fiche.role || titre) && (
              <span className="truncate text-xs font-normal text-muted-foreground">{fiche.role || titre}</span>
            )}
          </p>
          <p className="mb-ecran-statut" aria-live="polite">
            <span className="truncate">{statut}</span>
            {auTravail && !main && courant?.etat === "en_cours" && (
              <span className="mb-ecran-points" aria-hidden><i /><i /><i /></span>
            )}
            {auTravail && recit.debut && !compact && (
              <span className="shrink-0 text-muted-foreground">· au travail {dureeTravail(recit.debut)}</span>
            )}
          </p>
        </div>
        {action}
        {choisi && (
          <div className="flex flex-wrap items-center gap-2">
            {onglets && onglets.length > 1 && (
              <select
                className="max-w-[180px] rounded-lg border border-border bg-background-base px-2 py-1 text-xs"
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
            >
              <Hand className="h-3.5 w-3.5" /> {main ? "Rendre la main" : "Prendre la main"}
            </button>
          </div>
        )}
      </header>

      {onglets === null ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Recherche du navigateur du PC…</p>
      ) : !choisi ? (
        erreur ? (
          <AucunPC detail={erreur} />
        ) : (
          <div className="mb-ecran-repos">
            <AvatarAgent nom={fiche.nom} photo={fiche.photo} taille={compact ? 48 : 64} />
            <p className="text-sm text-muted-foreground">
              Votre PC est relié. {prenom} n'a ouvert aucune page pour l'instant : dès qu'une page s'ouvrira, vous verrez{" "}
              {prenom} y travailler ici, en direct.
            </p>
          </div>
        )
      ) : (
        <div className={cn("grid gap-3", !compact && "xl:grid-cols-[minmax(0,1fr)_260px]")}>
          <SceneNavigateur
            scene={scene}
            adresse={onglet?.adresse ?? ""}
            titre={onglet?.titre ?? ""}
            nom={prenom}
            courant={auTravail ? courant : null}
            main={main}
            enDirect={enDirect}
            lieu={lieu}
            surClic={(x, y) => void geste({ type: "clic", x, y })}
            surDefiler={(x, y, dy) => void geste({ type: "defiler", x, y, dy })}
            surTouche={(e) => {
              if (TOUCHES.has(e.key)) {
                e.preventDefault();
                void geste({ type: "touche", touche: e.key });
              } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
                e.preventDefault();
                void geste({ type: "texte", texte: e.key });
              }
            }}
          />
          <aside className={cn("mb-ecran-journal", compact && "mb-ecran-journal-compact")}>
            {!compact && <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-muted-foreground">Ce que je fais</h3>}
            <JournalGestes gestes={joues} max={compact ? 3 : 14} nom={prenom} />
          </aside>
        </div>
      )}
      {main && <p className="text-xs text-muted-foreground">Vous avez la main : cliquez dans l'image, faites défiler, tapez au clavier. {prenom} continue en parallèle.</p>}
      {erreur && choisi && <p className="text-xs text-destructive">{erreur}</p>}
    </section>
  );
}
