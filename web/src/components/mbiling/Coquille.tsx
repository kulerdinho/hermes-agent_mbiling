/**
 * Mbiling shell: a slim icon rail on the left, a top bar (agents, notifications,
 * theme, account) and the rounded content panel. Layout inspired by agent
 * consoles (Timon, Paperclip); every destination is an existing page.
 */
import {
  Bell,
  Bot,
  Cable,
  ChartNoAxesColumn,
  Clock,
  Cpu,
  FolderOpen,
  History,
  KeyRound,
  LayoutDashboard,
  Gauge,
  LogOut,
  Menu,
  MessageCircle,
  MessagesSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plug,
  Puzzle,
  RotateCw,
  ScrollText,
  Settings,
  ShieldCheck,
  Sparkles,
  SquareKanban,
  Sun,
  UserRound,
  UsersRound,
  Webhook,
  Wrench,
  X,
  type LucideIcon,
  ChevronDown,
  MessageSquareText,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router";

import { api } from "@/lib/api";
import type { AuthMeResponse } from "@/lib/api";
import { ilYa, type Activite, type Notification } from "@/lib/mbiling-activite";
import { cn } from "@/lib/utils";
import { useTheme } from "@/themes";

import { Recherche } from "./Recherche";

export interface EntreeMenu {
  chemin: string;
  libelle: string;
  icone: LucideIcon;
  /** Sub-entries shown under this one (e.g. Chat → Discussion, Groupes, Conversations). */
  enfants?: EntreeMenu[];
}

/** Every reachable page of the menu, sub-entries included (search, mobile drawer). */
export function entreesAplaties(groupes: EntreeMenu[][]): EntreeMenu[] {
  return groupes.flat().flatMap((e) => (e.enfants ? e.enfants : [e]));
}

/** Rail groups, top to bottom. Plugin pages are appended by the caller when present. */
export function groupesMenu(options: { kanban: boolean; consommation: boolean }): EntreeMenu[][] {
  return [
    [
      { chemin: "/", libelle: "Tableau de bord", icone: LayoutDashboard },
      { chemin: "/controle", libelle: "Centre de contrôle", icone: Gauge },
      {
        chemin: "/chat",
        libelle: "Chat",
        icone: MessageCircle,
        enfants: [
          { chemin: "/chat", libelle: "Discussion", icone: MessageSquareText },
          { chemin: "/chat/groupes", libelle: "Groupes", icone: UsersRound },
          { chemin: "/sessions", libelle: "Conversations", icone: History },
        ],
      },
      ...(options.kanban ? [{ chemin: "/kanban", libelle: "Tâches", icone: SquareKanban }] : []),
      { chemin: "/cron", libelle: "Tâches planifiées", icone: Clock },
    ],
    [
      { chemin: "/profiles", libelle: "Agents", icone: Bot },
      { chemin: "/models", libelle: "Modèles", icone: Cpu },
      { chemin: "/skills", libelle: "Compétences", icone: Sparkles },
      { chemin: "/files", libelle: "Fichiers", icone: FolderOpen },
    ],
    [
      { chemin: "/channels", libelle: "Messageries", icone: MessagesSquare },
      { chemin: "/mcp", libelle: "Connecteurs MCP", icone: Plug },
      { chemin: "/plugins", libelle: "Extensions", icone: Puzzle },
      { chemin: "/webhooks", libelle: "Webhooks", icone: Webhook },
      { chemin: "/pairing", libelle: "Appareils", icone: ShieldCheck },
    ],
    [
      { chemin: "/logs", libelle: "Journaux", icone: ScrollText },
      ...(options.consommation ? [{ chemin: "/analytics", libelle: "Consommation", icone: ChartNoAxesColumn }] : []),
      // Terminal, Succès et Documentation restent accessibles par leur adresse, mais ne sont
      // pas proposés dans le menu pour l'instant (choix produit du 2026-12-01).
    ],
  ];
}

export const MENU_BAS: EntreeMenu[] = [
  { chemin: "/env", libelle: "Clés et secrets", icone: KeyRound },
  { chemin: "/system", libelle: "Système", icone: Wrench },
  { chemin: "/config", libelle: "Paramètres", icone: Settings },
];

function LienRail({ entree, deplie }: { entree: EntreeMenu; deplie: boolean }) {
  const Icone = entree.icone;
  return (
    <NavLink
      to={entree.chemin}
      end={entree.chemin === "/"}
      aria-label={entree.libelle}
      className={({ isActive }) =>
        cn(
          "group/rail relative flex h-10 shrink-0 items-center rounded-xl transition-colors",
          deplie ? "w-full gap-3 px-3" : "w-10 justify-center",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          isActive
            ? "bg-raised text-accent-strong"
            : "text-muted-foreground hover:bg-raised hover:text-foreground",
        )
      }
    >
      <Icone className="h-[18px] w-[18px] shrink-0" strokeWidth={1.8} />
      {deplie ? (
        <span className="truncate text-[13.5px] font-medium">{entree.libelle}</span>
      ) : (
        <span
          role="tooltip"
          className={cn(
            "pointer-events-none absolute left-full top-1/2 z-50 ml-3 -translate-y-1/2 whitespace-nowrap",
            "rounded-lg bg-raised px-2.5 py-1.5 text-xs font-medium text-foreground shadow-lg",
            "border border-border opacity-0 transition-opacity duration-150 group-hover/rail:opacity-100",
            "group-focus-visible/rail:opacity-100",
          )}
        >
          {entree.libelle}
        </span>
      )}
    </NavLink>
  );
}

/** An entry with sub-entries: unfolded menu → the children indented under it; folded rail →
 *  the icon opens the first child and hovering shows the children in a small flyout. */
function GroupeRail({ entree, deplie }: { entree: EntreeMenu; deplie: boolean }) {
  const { pathname } = useLocation();
  const enfants = entree.enfants ?? [];
  const actif = enfants.some((e) => pathname === e.chemin || pathname.startsWith(`${e.chemin}/`));
  const Icone = entree.icone;
  // The sub-menu only shows while one of its pages is open (or after a click on the chevron).
  const [ouvert, setOuvert] = useState(actif);
  useEffect(() => setOuvert(actif), [actif]);
  if (deplie) {
    return (
      <div className="flex flex-col">
        <div
          className={cn(
            "flex h-10 w-full items-center rounded-xl transition-colors",
            actif ? "text-foreground" : "text-muted-foreground hover:bg-raised hover:text-foreground",
          )}
        >
          <NavLink to={entree.chemin} className="flex h-full min-w-0 flex-1 items-center gap-3 pl-3">
            <Icone
              className="h-[18px] w-[18px] shrink-0"
              strokeWidth={1.8}
              style={actif ? { color: "var(--mb-accent-text)" } : undefined}
            />
            <span className="truncate text-[13.5px] font-medium">{entree.libelle}</span>
          </NavLink>
          <button
            type="button"
            onClick={() => setOuvert((o) => !o)}
            aria-expanded={ouvert}
            aria-label={ouvert ? `Replier ${entree.libelle}` : `Déplier ${entree.libelle}`}
            className="mr-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-raised hover:text-foreground"
          >
            <ChevronDown className={cn("h-4 w-4 transition-transform duration-200", !ouvert && "-rotate-90")} />
          </button>
        </div>
        {ouvert && (
          <div className="mb-1 mt-0.5 flex flex-col gap-0.5">
            {enfants.map((e) => {
              const I = e.icone;
              return (
                <NavLink
                  key={e.chemin}
                  to={e.chemin}
                  end
                  className={({ isActive }) =>
                    cn(
                      "relative flex h-9 items-center gap-2.5 rounded-lg pl-[42px] pr-3 text-[13px] transition-colors",
                      isActive
                        ? "bg-[var(--mb-accent-soft)] font-medium text-[var(--mb-accent-text)]"
                        : "text-muted-foreground hover:bg-raised hover:text-foreground",
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      {isActive && (
                        <span className="absolute left-[21px] top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-[var(--mb-accent)]" />
                      )}
                      <I className="h-[15px] w-[15px] shrink-0" strokeWidth={1.9} />
                      <span className="truncate">{e.libelle}</span>
                    </>
                  )}
                </NavLink>
              );
            })}
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="group/rail relative">
      <NavLink
        to={entree.chemin}
        aria-label={entree.libelle}
        className={cn(
          "flex h-10 w-10 items-center justify-center rounded-xl transition-colors",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          actif ? "bg-raised text-accent-strong" : "text-muted-foreground hover:bg-raised hover:text-foreground",
        )}
      >
        <Icone className="h-[18px] w-[18px]" strokeWidth={1.8} />
      </NavLink>
      <div
        className={cn(
          "invisible absolute left-full top-0 z-50 pl-3 opacity-0 transition-opacity duration-150",
          "group-hover/rail:visible group-hover/rail:opacity-100 group-focus-within/rail:visible group-focus-within/rail:opacity-100",
        )}
      >
        <div className="w-44 rounded-xl border border-border bg-popover p-1.5 shadow-xl">
          <p className="px-2.5 pb-1 pt-0.5 text-xs font-semibold text-foreground">{entree.libelle}</p>
          {enfants.map((e) => {
            const I = e.icone;
            return (
              <NavLink
                key={e.chemin}
                to={e.chemin}
                end
                className={({ isActive }) =>
                  cn(
                    "flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px]",
                    isActive ? "bg-raised text-foreground" : "text-muted-foreground hover:bg-raised hover:text-foreground",
                  )
                }
              >
                <I className="h-3.5 w-3.5" /> {e.libelle}
              </NavLink>
            );
          })}
        </div>
      </div>
    </div>
  );
}

const CLE_DEPLIE = "mbiling-menu-deplie";

function lireDeplie(): boolean {
  try {
    return localStorage.getItem(CLE_DEPLIE) === "1";
  } catch {
    return false;
  }
}

/** Desktop menu: icons only, or icons + names once unfolded with the button next to the logo
 *  (the choice is remembered in this browser). */
export function Rail({ groupes }: { groupes: EntreeMenu[][] }) {
  const [deplie, setDeplie] = useState(lireDeplie);
  const basculer = () =>
    setDeplie((v) => {
      try {
        localStorage.setItem(CLE_DEPLIE, v ? "0" : "1");
      } catch {
        /* navigation privée : le choix n'est simplement pas mémorisé */
      }
      return !v;
    });
  const Bascule = deplie ? PanelLeftClose : PanelLeftOpen;
  return (
    <nav
      aria-label="Navigation"
      className={cn(
        "hidden shrink-0 flex-col gap-1 py-3 transition-[width] duration-200 lg:flex",
        deplie ? "w-[224px] items-stretch px-3" : "w-[60px] items-center",
      )}
    >
      <div className={cn("mb-3 flex items-center", deplie ? "justify-between pl-1" : "flex-col gap-2")}>
        <NavLink to="/" aria-label="Mbiling — tableau de bord" className="flex items-center gap-2">
          <img src="/mbiling-logo.png" alt="" className="h-8 w-auto" />
          {deplie && <span className="text-[16px] font-semibold tracking-tight text-foreground">Mbiling</span>}
        </NavLink>
        <button
          type="button"
          onClick={basculer}
          aria-expanded={deplie}
          aria-label={deplie ? "Replier le menu" : "Afficher les noms du menu"}
          title={deplie ? "Replier le menu" : "Afficher les noms du menu"}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-raised hover:text-foreground"
        >
          <Bascule className="h-4 w-4" strokeWidth={1.8} />
        </button>
      </div>
      <div className={cn("flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto scrollbar-none", !deplie && "items-center")}>
        {groupes.map((groupe, i) => (
          <div key={i} className={cn("flex flex-col gap-1", !deplie && "items-center")}>
            {i > 0 && <span aria-hidden className={cn("my-2 h-px bg-border", deplie ? "w-full" : "w-6")} />}
            {groupe.map((e) =>
              e.enfants ? (
                <GroupeRail key={e.libelle} entree={e} deplie={deplie} />
              ) : (
                <LienRail key={e.chemin} entree={e} deplie={deplie} />
              ),
            )}
          </div>
        ))}
      </div>
      <div className={cn("mt-2 flex flex-col gap-1", !deplie && "items-center")}>
        {MENU_BAS.map((e) => (
          <LienRail key={e.chemin} entree={e} deplie={deplie} />
        ))}
      </div>
    </nav>
  );
}

/** Mobile: the same destinations, with labels, in a drawer. */
export function MenuMobile({
  groupes,
  ouvert,
  fermer,
}: {
  groupes: EntreeMenu[][];
  ouvert: boolean;
  fermer: () => void;
}) {
  if (!ouvert) return null;
  return (
    <div className="fixed inset-0 z-50 lg:hidden">
      <button type="button" aria-label="Fermer le menu" onClick={fermer} className="absolute inset-0 bg-black/60" />
      <aside className="absolute inset-y-0 left-0 flex w-72 flex-col bg-background-base p-3 shadow-2xl">
        <div className="mb-3 flex items-center justify-between px-1">
          <span className="flex items-center gap-2">
            <img src="/mbiling-logo.png" alt="" className="h-7 w-auto" />
            <span className="text-[15px] font-semibold">Mbiling</span>
          </span>
          <button type="button" onClick={fermer} aria-label="Fermer le menu" className="rounded-lg p-2 hover:bg-raised">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {[...groupes.map((g) => g.flatMap((e) => e.enfants ?? [e])), MENU_BAS].map((groupe, i) => (
            <div key={i} className={cn("flex flex-col gap-0.5", i > 0 && "mt-2 border-t border-border pt-2")}>
              {groupe.map((e) => {
                const Icone = e.icone;
                return (
                  <NavLink
                    key={e.chemin}
                    to={e.chemin}
                    end={e.chemin === "/" || e.chemin === "/chat"}
                    onClick={fermer}
                    className={({ isActive }) =>
                      cn(
                        "flex items-center gap-3 rounded-lg px-3 py-2 text-sm",
                        isActive ? "bg-raised text-foreground" : "text-muted-foreground hover:bg-raised",
                      )
                    }
                  >
                    <Icone className="h-4 w-4" />
                    {e.libelle}
                  </NavLink>
                );
              })}
            </div>
          ))}
        </div>
      </aside>
    </div>
  );
}

function useClicDehors(ouvert: boolean, fermer: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ouvert) return;
    const surClic = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) fermer();
    };
    const surTouche = (e: KeyboardEvent) => e.key === "Escape" && fermer();
    document.addEventListener("mousedown", surClic);
    document.addEventListener("keydown", surTouche);
    return () => {
      document.removeEventListener("mousedown", surClic);
      document.removeEventListener("keydown", surTouche);
    };
  }, [ouvert, fermer]);
  return ref;
}

const COULEUR_GRAVITE: Record<Notification["gravite"], string> = {
  urgent: "var(--mb-danger)",
  alerte: "var(--mb-warn)",
  info: "var(--mb-info)",
};

export function ListeNotifications({ notifications, compact = false }: { notifications: Notification[]; compact?: boolean }) {
  const naviguer = useNavigate();
  if (notifications.length === 0) {
    return (
      <p className={cn("text-sm text-muted-foreground", compact ? "px-3 py-4" : "py-6 text-center")}>
        Rien à signaler. Tout fonctionne.
      </p>
    );
  }
  return (
    <ul className="flex flex-col gap-2">
      {notifications.map((n) => (
        <li key={n.id}>
          <button
            type="button"
            onClick={() => naviguer(n.lien)}
            className="mb-card w-full px-3 py-2.5 text-left transition-colors hover:bg-raised"
          >
            <span className="flex items-center gap-2 text-[11px] font-medium" style={{ color: COULEUR_GRAVITE[n.gravite] }}>
              <span className="mb-dot" style={{ background: COULEUR_GRAVITE[n.gravite] }} />
              {n.gravite === "urgent" ? "Urgent" : n.gravite === "alerte" ? "À traiter" : "Info"}
            </span>
            <span className="mt-1 block text-[13.5px] font-semibold text-foreground">{n.titre}</span>
            <span className="mt-0.5 block text-xs text-muted-foreground">{n.detail}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Cloche({ notifications }: { notifications: Notification[] }) {
  const [ouvert, setOuvert] = useState(false);
  const ref = useClicDehors(ouvert, () => setOuvert(false));
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOuvert((v) => !v)}
        aria-label={`Notifications (${notifications.length})`}
        className="relative flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground hover:bg-raised hover:text-foreground"
      >
        <Bell className="h-[18px] w-[18px]" strokeWidth={1.8} />
        {notifications.length > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--mb-danger)] px-1 text-[10px] font-semibold text-white">
            {notifications.length}
          </span>
        )}
      </button>
      {ouvert && (
        <div className="absolute right-0 top-11 z-50 w-80 rounded-2xl border border-border bg-popover p-3 shadow-2xl">
          <p className="mb-2 px-1 text-sm font-semibold">Centre de notifications</p>
          <div className="max-h-96 overflow-y-auto" onClick={() => setOuvert(false)}>
            <ListeNotifications notifications={notifications} compact />
          </div>
        </div>
      )}
    </div>
  );
}

function BasculeTheme() {
  const { themeName, setTheme } = useTheme();
  const clair = themeName === "mbiling-clair";
  return (
    <button
      type="button"
      onClick={() => setTheme(clair ? "default" : "mbiling-clair")}
      aria-label={clair ? "Passer en sombre" : "Passer en clair"}
      title={clair ? "Passer en sombre" : "Passer en clair"}
      className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground hover:bg-raised hover:text-foreground"
    >
      {clair ? <Moon className="h-[18px] w-[18px]" strokeWidth={1.8} /> : <Sun className="h-[18px] w-[18px]" strokeWidth={1.8} />}
    </button>
  );
}

function Compte({ redemarrer }: { redemarrer: () => void }) {
  const [moi, setMoi] = useState<AuthMeResponse | null>(null);
  const [ouvert, setOuvert] = useState(false);
  const ref = useClicDehors(ouvert, () => setOuvert(false));
  useEffect(() => {
    api.getAuthMe().then(setMoi).catch(() => setMoi(null));
  }, []);
  const nom = moi?.display_name || moi?.email || "";
  const initiales =
    nom
      .split(/[\s@.]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((m) => m[0]?.toUpperCase() ?? "")
      .join("") || "M";
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOuvert((v) => !v)}
        aria-label="Mon compte"
        className="flex h-9 w-9 items-center justify-center rounded-full border border-border bg-raised text-xs font-semibold text-foreground hover:border-[var(--mb-accent)]"
      >
        {initiales}
      </button>
      {ouvert && (
        <div className="absolute right-0 top-11 z-50 w-64 rounded-2xl border border-border bg-popover p-2 shadow-2xl">
          {nom && (
            <div className="border-b border-border px-3 pb-2 pt-1">
              <p className="truncate text-sm font-semibold">{moi?.display_name || nom}</p>
              {moi?.email && <p className="truncate text-xs text-muted-foreground">{moi.email}</p>}
            </div>
          )}
          <div className="flex flex-col py-1">
            <a href="/compte/appareils" className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm hover:bg-raised">
              <UserRound className="h-4 w-4 text-muted-foreground" /> Mon compte et mes appareils
            </a>
            <button
              type="button"
              onClick={() => {
                setOuvert(false);
                redemarrer();
              }}
              className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm hover:bg-raised"
            >
              <RotateCw className="h-4 w-4 text-muted-foreground" /> Redémarrer la passerelle
            </button>
            {moi && (
              <button
                type="button"
                onClick={() => void api.logout()}
                className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-[var(--mb-danger)] hover:bg-raised"
              >
                <LogOut className="h-4 w-4" /> Se déconnecter
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function BarreHaut({
  activite,
  groupes,
  ouvrirMenu,
  redemarrer,
}: {
  activite: Activite;
  groupes: EntreeMenu[][];
  ouvrirMenu: () => void;
  redemarrer: () => void;
}) {
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 px-3 lg:pl-0 lg:pr-4">
      <button
        type="button"
        onClick={ouvrirMenu}
        aria-label="Ouvrir le menu"
        className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-raised lg:hidden"
      >
        <Menu className="h-5 w-5" />
      </button>
      <img src="/mbiling-logo.png" alt="" className="h-7 w-auto lg:hidden" />
      <div className="flex min-w-0 flex-1 justify-center">
        <Recherche groupes={groupes} />
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <span
          className="hidden items-center gap-1.5 rounded-full px-2.5 py-1 text-xs text-muted-foreground sm:flex"
          title={activite.statut?.gateway_state ?? ""}
        >
          <Cable className="h-3.5 w-3.5" />
          <span className="mb-dot" style={{ background: activite.statut?.gateway_running ? "var(--mb-ok)" : "var(--mb-danger)" }} />
          {activite.statut?.gateway_running ? "En ligne" : "Arrêtée"}
        </span>
        <Cloche notifications={activite.notifications} />
        <BasculeTheme />
        <Compte redemarrer={redemarrer} />
      </div>
    </header>
  );
}

export { ilYa };
