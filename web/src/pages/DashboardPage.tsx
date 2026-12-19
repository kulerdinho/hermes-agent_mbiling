/**
 * Mbiling home: what the system is doing, at a glance. Three columns (notifications +
 * the agent's live screen | key figures + shortcuts | agent tasks + scheduled jobs),
 * collapsing to one on small screens. Agent tasks and scheduled jobs are paginated.
 */
import { Bot, Clock, MessageCircle, Sparkles, SquareKanban, Zap } from "lucide-react";
import { useMemo } from "react";
import { Link } from "react-router";

import { EcranNavigateurPC } from "@/components/EcranNavigateurPC";
import { ListeNotifications } from "@/components/mbiling/Coquille";
import { Consommation } from "@/components/mbiling/Consommation";
import { Pagination, usePagination } from "@/components/mbiling/Pagination";
import { ilYa, useActivite, type TacheKanban } from "@/lib/mbiling-activite";
import { cn } from "@/lib/utils";

const COLONNES_SUIVIES: { nom: string; libelle: string; couleur: string }[] = [
  { nom: "running", libelle: "En cours", couleur: "var(--mb-accent)" },
  { nom: "ready", libelle: "Prêtes", couleur: "var(--mb-info)" },
  { nom: "todo", libelle: "À faire", couleur: "var(--mb-muted)" },
  { nom: "blocked", libelle: "Bloquées", couleur: "var(--mb-danger)" },
];

const TACHES_PAR_PAGE = 5;
const PLANIFIEES_PAR_PAGE = 5;

type Colonne = (typeof COLONNES_SUIVIES)[number];

function Panneau({
  titre,
  action,
  pied,
  children,
  className,
}: {
  titre: string;
  action?: React.ReactNode;
  pied?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("mb-card flex min-h-0 flex-col p-4", className)}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-[14px] font-semibold text-foreground">{titre}</h2>
        {action}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      {pied}
    </section>
  );
}

function Chiffre({ valeur, libelle, detail, icone: Icone }: { valeur: string | number; libelle: string; detail: string; icone: typeof Bot }) {
  return (
    <div className="mb-card flex flex-col gap-1 p-4">
      <div className="flex items-start justify-between">
        <span className="text-[26px] font-semibold leading-none tracking-tight text-foreground">{valeur}</span>
        <Icone className="h-4 w-4 text-muted-foreground" strokeWidth={1.8} />
      </div>
      <span className="mt-1 text-[13px] font-medium text-foreground">{libelle}</span>
      <span className="text-xs text-muted-foreground">{detail}</span>
    </div>
  );
}

function LigneTache({ tache, couleur }: { tache: TacheKanban; couleur: string }) {
  return (
    <Link to="/kanban" className="mb-card block px-3 py-2.5 transition-colors hover:bg-raised">
      <span className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="mb-dot" style={{ background: couleur }} />
        {tache.assignee || "Sans agent"}
      </span>
      <span className="mt-1 block text-[13px] text-foreground">{tache.title}</span>
    </Link>
  );
}

const prochaineExecution = (j: object) => (j as { next_run_at?: string }).next_run_at;

export default function DashboardPage() {
  const activite = useActivite();

  const parColonne = useMemo(() => {
    const m = new Map<string, TacheKanban[]>();
    for (const c of activite.kanban ?? []) m.set(c.name, c.tasks);
    return m;
  }, [activite.kanban]);
  const enCours = parColonne.get("running")?.length ?? 0;
  const tachesSuivies = useMemo(
    () => COLONNES_SUIVIES.flatMap((colonne) => (parColonne.get(colonne.nom) ?? []).map((tache) => ({ tache, colonne }))),
    [parColonne],
  );
  const ouvertes = tachesSuivies.length;
  const pageTaches = usePagination(tachesSuivies, TACHES_PAR_PAGE);
  // Les tâches de la page, regroupées par colonne (l'ordre de COLONNES_SUIVIES est conservé).
  const groupesPage = useMemo(() => {
    const groupes: { colonne: Colonne; taches: TacheKanban[] }[] = [];
    for (const { tache, colonne } of pageTaches.visibles) {
      const dernier = groupes[groupes.length - 1];
      if (dernier?.colonne.nom === colonne.nom) dernier.taches.push(tache);
      else groupes.push({ colonne, taches: [tache] });
    }
    return groupes;
  }, [pageTaches.visibles]);

  const planifieesActives = activite.planifiees.filter((j) => j.enabled);
  const prochaines = useMemo(
    () =>
      activite.planifiees
        .filter((j) => j.enabled)
        .sort((a, b) => Date.parse(String(prochaineExecution(a) ?? "9999")) - Date.parse(String(prochaineExecution(b) ?? "9999"))),
    [activite.planifiees],
  );
  const pagePlanifiees = usePagination(prochaines, PLANIFIEES_PAR_PAGE);
  const agentsActifs = activite.profils.filter((p) => p.gateway_running).length;

  return (
    <div className="grid min-h-0 gap-4 xl:grid-cols-[300px_minmax(0,1fr)_320px]">
      {/* Gauche : ce qui demande l'utilisateur, et ce que l'agent a sous les yeux. */}
      <div className="flex min-h-0 flex-col gap-4">
        <Panneau
          titre="Centre de notifications"
          action={<span className="rounded-md bg-raised px-1.5 text-xs text-muted-foreground">{activite.notifications.length}</span>}
        >
          <ListeNotifications notifications={activite.notifications} />
        </Panneau>
        <EcranNavigateurPC
          titre="Écran de l'agent"
          action={
            <Link to="/controle" className="text-xs text-muted-foreground hover:text-foreground">
              Agrandir
            </Link>
          }
        />
      </div>

      {/* Centre : les chiffres clés et les raccourcis. */}
      <div className="flex min-h-0 flex-col gap-4">
        <div className="grid grid-cols-2 gap-4 2xl:grid-cols-4">
          <Chiffre
            valeur={activite.statut?.active_sessions ?? 0}
            libelle="Conversations actives"
            detail={`${activite.conversations.length} récentes`}
            icone={MessageCircle}
          />
          <Chiffre
            valeur={agentsActifs}
            libelle="Agents actifs"
            detail={`${activite.profils.length} agent${activite.profils.length > 1 ? "s" : ""} au total`}
            icone={Bot}
          />
          <Chiffre valeur={enCours} libelle="Tâches en cours" detail={`${ouvertes} ouvertes`} icone={SquareKanban} />
          <Chiffre
            valeur={planifieesActives.length}
            libelle="Tâches planifiées"
            detail={`${activite.planifiees.length - planifieesActives.length} en pause`}
            icone={Clock}
          />
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          {[
            { to: "/chat", titre: "Nouvelle discussion", texte: "Parler à l'agent", icone: MessageCircle },
            { to: "/cron", titre: "Automatiser", texte: "Planifier une tâche répétée", icone: Zap },
            { to: "/skills", titre: "Compétences", texte: "Ce que l'agent sait faire", icone: Sparkles },
          ].map(({ to, titre, texte, icone: Icone }) => (
            <Link key={to} to={to} className="mb-card group flex items-center gap-3 p-4 transition-colors hover:bg-raised">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--mb-accent-soft)]">
                <Icone className="h-4 w-4" style={{ color: "var(--mb-accent-text)" }} />
              </span>
              <span className="flex flex-col">
                <span className="text-[13.5px] font-semibold text-foreground">{titre}</span>
                <span className="text-xs text-muted-foreground">{texte}</span>
              </span>
            </Link>
          ))}
        </div>

        <Consommation profils={activite.profils} />
      </div>

      {/* Droite : le travail des agents. */}
      <div className="flex min-h-0 flex-col gap-4">
        <Panneau
          titre="Tâches des agents"
          action={
            <Link to="/kanban" className="mb-btn-ghost h-7 px-2.5 text-xs">
              + Nouvelle
            </Link>
          }
          pied={<Pagination etat={pageTaches} libelle="Pages des tâches des agents" />}
        >
          {activite.kanban == null ? (
            <p className="py-4 text-sm text-muted-foreground">Le tableau des tâches n'est pas activé.</p>
          ) : ouvertes === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">Aucune tâche ouverte.</p>
          ) : (
            <div className="flex flex-col gap-4">
              {groupesPage.map(({ colonne: c, taches }) => (
                <div key={c.nom} className="flex flex-col gap-2">
                  <span className="mb-section-label flex items-center gap-2 text-[11px] font-medium text-muted-foreground">
                    <span className="mb-dot" style={{ background: c.couleur }} />
                    {c.libelle} · {parColonne.get(c.nom)?.length ?? 0}
                  </span>
                  {taches.map((t) => (
                    <LigneTache key={t.id} tache={t} couleur={c.couleur} />
                  ))}
                </div>
              ))}
            </div>
          )}
        </Panneau>
        <Panneau
          titre="Prochaines tâches planifiées"
          action={
            <Link to="/cron" className="text-xs text-muted-foreground hover:text-foreground">
              Tout voir
            </Link>
          }
          pied={<Pagination etat={pagePlanifiees} libelle="Pages des tâches planifiées" />}
        >
          {prochaines.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">Aucune tâche planifiée active.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {pagePlanifiees.visibles.map((j) => (
                <li key={j.id} className="flex items-start gap-2.5 rounded-lg px-1 py-1.5">
                  <Clock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-[13px] text-foreground">{j.name || j.prompt || j.id}</span>
                    <span className="text-xs text-muted-foreground">
                      {j.schedule_display || j.schedule?.display || ""}
                      {prochaineExecution(j) ? ` · ${ilYa(prochaineExecution(j))}` : ""}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panneau>
      </div>
    </div>
  );
}
