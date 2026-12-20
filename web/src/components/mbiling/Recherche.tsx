/**
 * Global search in the top bar: find a page, an option or a feature by name or by a
 * familiar word ("telegram", "clé api", "sauvegarde", "thème"…), then open it.
 * Ctrl+K (⌘K) focuses it; arrows move, Enter opens, Escape closes.
 */
import { CornerDownLeft, Search, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";

import { cn } from "@/lib/utils";

import { MENU_BAS, entreesAplaties, type EntreeMenu } from "./Coquille";

interface Resultat {
  cle: string;
  titre: string;
  detail: string;
  chemin: string;
  icone?: LucideIcon;
  motsCles: string;
}

/** Features that live inside a page: what a user would type to find them. */
const FONCTIONNALITES: Omit<Resultat, "cle">[] = [
  { titre: "Brancher Telegram", detail: "Messageries", chemin: "/channels", motsCles: "telegram bot qr code" },
  { titre: "Brancher WhatsApp", detail: "Messageries", chemin: "/channels", motsCles: "whatsapp qr code telephone" },
  { titre: "Brancher Slack ou Discord", detail: "Messageries", chemin: "/channels", motsCles: "slack discord matrix mattermost equipe" },
  { titre: "Ajouter une clé d'API", detail: "Clés et secrets", chemin: "/env", motsCles: "api key cle secret token openai anthropic gemini fournisseur" },
  { titre: "Se connecter à un fournisseur", detail: "Clés et secrets", chemin: "/env", motsCles: "oauth connexion chatgpt claude abonnement fournisseur" },
  { titre: "Enregistrer un mot de passe", detail: "Vault", chemin: "/vault", motsCles: "vault coffre mot de passe identifiant connexion carte adresse 2fa" },
  { titre: "Changer de modèle", detail: "Modèles", chemin: "/models", motsCles: "model llm gpt claude gemini ia intelligence" },
  { titre: "Nouvelle discussion", detail: "Discussion", chemin: "/chat", motsCles: "chat parler agent message demander" },
  { titre: "Reprendre une conversation", detail: "Conversations", chemin: "/sessions", motsCles: "historique session ancienne reprendre" },
  { titre: "Planifier une tâche répétée", detail: "Tâches planifiées", chemin: "/cron", motsCles: "cron automatiser automatisation chaque jour heure rappel routine" },
  { titre: "Créer une tâche pour un agent", detail: "Tâches", chemin: "/kanban", motsCles: "kanban tache todo a faire projet" },
  { titre: "Créer un agent", detail: "Agents", chemin: "/profiles/new", motsCles: "profil nouvel agent equipe assistant" },
  { titre: "Ajouter une compétence", detail: "Compétences", chemin: "/skills", motsCles: "skill competence apprendre savoir faire catalogue" },
  { titre: "Ajouter un connecteur MCP", detail: "Connecteurs MCP", chemin: "/mcp", motsCles: "mcp serveur outil connecteur integration" },
  { titre: "Installer une extension", detail: "Extensions", chemin: "/plugins", motsCles: "plugin extension module catalogue" },
  { titre: "Approuver un appareil", detail: "Appareils", chemin: "/pairing", motsCles: "appairage pairing appareil telephone autoriser" },
  { titre: "Créer un webhook", detail: "Webhooks", chemin: "/webhooks", motsCles: "webhook evenement url" },
  { titre: "Sauvegarder ou restaurer", detail: "Système", chemin: "/system", motsCles: "sauvegarde backup restaurer import export" },
  { titre: "Diagnostic et mise à jour", detail: "Système", chemin: "/system", motsCles: "doctor diagnostic sante mise a jour update version" },
  { titre: "Lire les journaux", detail: "Journaux", chemin: "/logs", motsCles: "logs erreurs journal evenements debug" },
  { titre: "Modifier les paramètres", detail: "Paramètres", chemin: "/config", motsCles: "config configuration reglages yaml options" },
  { titre: "Mémoire de l'agent", detail: "Paramètres", chemin: "/config", motsCles: "memoire memory souvenirs" },
  { titre: "Ouvrir le terminal de l'agent", detail: "Terminal", chemin: "/terminal", motsCles: "terminal console tui ligne de commande" },
  { titre: "Mes appareils et mon compte", detail: "Mon compte", chemin: "/compte/appareils", motsCles: "compte profil appareils deconnecter mot de passe securite" },
  { titre: "Consommation de jetons", detail: "Consommation", chemin: "/analytics", motsCles: "consommation cout tokens jetons depenses statistiques" },
];

function normaliser(texte: string): string {
  return texte.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

export function Recherche({ groupes }: { groupes: EntreeMenu[][] }) {
  const naviguer = useNavigate();
  const [texte, setTexte] = useState("");
  const [ouvert, setOuvert] = useState(false);
  const [actif, setActif] = useState(0);
  const champ = useRef<HTMLInputElement>(null);
  const boite = useRef<HTMLDivElement>(null);

  const index = useMemo<Resultat[]>(() => {
    const pages = [...entreesAplaties(groupes), ...MENU_BAS].map((e) => ({
      cle: `page:${e.chemin}`,
      titre: e.libelle,
      detail: "Page",
      chemin: e.chemin,
      icone: e.icone,
      motsCles: "",
    }));
    const chemins = new Set(pages.map((p) => p.chemin));
    const options = FONCTIONNALITES.filter((f) => f.chemin.startsWith("/compte") || chemins.has(f.chemin.replace(/\/new$/, "")))
      .map((f, i) => ({ ...f, cle: `fonction:${i}` }));
    return [...pages, ...options];
  }, [groupes]);

  const resultats = useMemo(() => {
    const mots = normaliser(texte).split(/\s+/).filter(Boolean);
    if (mots.length === 0) return [];
    return index
      .filter((r) => {
        const cible = normaliser(`${r.titre} ${r.detail} ${r.motsCles}`);
        return mots.every((m) => cible.includes(m));
      })
      .slice(0, 8);
  }, [texte, index]);

  useEffect(() => setActif(0), [texte]);

  // Ctrl+K / ⌘K focuses the search from anywhere.
  useEffect(() => {
    const surTouche = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        champ.current?.focus();
        setOuvert(true);
      }
    };
    const surClic = (e: MouseEvent) => {
      if (boite.current && !boite.current.contains(e.target as Node)) setOuvert(false);
    };
    document.addEventListener("keydown", surTouche);
    document.addEventListener("mousedown", surClic);
    return () => {
      document.removeEventListener("keydown", surTouche);
      document.removeEventListener("mousedown", surClic);
    };
  }, []);

  const ouvrir = (r: Resultat) => {
    setTexte("");
    setOuvert(false);
    champ.current?.blur();
    if (r.chemin.startsWith("/compte")) {
      window.location.assign(r.chemin); // service « Mon compte », hors de cette application
    } else {
      naviguer(r.chemin);
    }
  };

  return (
    <div ref={boite} className="relative w-full max-w-xl">
      <div className="flex h-10 items-center gap-2.5 rounded-xl border border-border bg-card px-3 focus-within:border-[var(--mb-accent)]">
        <Search className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.8} />
        <input
          ref={champ}
          type="search"
          value={texte}
          onChange={(e) => {
            setTexte(e.target.value);
            setOuvert(true);
          }}
          onFocus={() => setOuvert(true)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActif((i) => Math.min(i + 1, resultats.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActif((i) => Math.max(i - 1, 0));
            } else if (e.key === "Enter" && resultats[actif]) {
              e.preventDefault();
              ouvrir(resultats[actif]);
            } else if (e.key === "Escape") {
              setOuvert(false);
              champ.current?.blur();
            }
          }}
          placeholder="Rechercher une page, une option, une fonctionnalité…"
          aria-label="Rechercher dans Mbiling"
          className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-[13.5px] text-foreground shadow-none outline-none focus-visible:shadow-none"
        />
        <kbd className="hidden shrink-0 sm:inline">Ctrl K</kbd>
      </div>

      {ouvert && texte.trim() && (
        <div className="absolute left-0 right-0 top-12 z-50 overflow-hidden rounded-2xl border border-border bg-popover p-1.5 shadow-2xl">
          {resultats.length === 0 ? (
            <p className="px-3 py-4 text-sm text-muted-foreground">Aucun résultat pour « {texte.trim()} ».</p>
          ) : (
            <ul role="listbox" aria-label="Résultats de recherche">
              {resultats.map((r, i) => {
                const Icone = r.icone ?? Search;
                return (
                  <li key={r.cle} role="option" aria-selected={i === actif}>
                    <button
                      type="button"
                      onMouseEnter={() => setActif(i)}
                      onClick={() => ouvrir(r)}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left",
                        i === actif ? "bg-raised" : "hover:bg-raised",
                      )}
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--mb-accent-soft)]">
                        <Icone className="h-4 w-4" style={{ color: "var(--mb-accent-text)" }} />
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-[13.5px] font-medium text-foreground">{r.titre}</span>
                        <span className="truncate text-xs text-muted-foreground">{r.detail}</span>
                      </span>
                      {i === actif && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
