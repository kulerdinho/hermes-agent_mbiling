/**
 * Mbiling home: what the system is doing, at a glance, and a prompt box that starts a
 * conversation. Three columns (notifications + recent conversations | welcome, figures,
 * prompt | agent tasks + scheduled jobs), collapsing to one on small screens.
 */
import { ArrowUp, Bot, Clock, MessageCircle, Sparkles, SquareKanban, Zap } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";

import { ListeNotifications } from "@/components/mbiling/Coquille";
import { useProfileScope } from "@/contexts/useProfileScope";
import { api } from "@/lib/api";
import type { AuthMeResponse } from "@/lib/api";
import { ilYa, useActivite, type TacheKanban } from "@/lib/mbiling-activite";
import { cn } from "@/lib/utils";

const COLONNES_SUIVIES: { nom: string; libelle: string; couleur: string }[] = [
  { nom: "running", libelle: "En cours", couleur: "var(--mb-accent)" },
  { nom: "ready", libelle: "Prêtes", couleur: "var(--mb-info)" },
  { nom: "todo", libelle: "À faire", couleur: "var(--mb-muted)" },
  { nom: "blocked", libelle: "Bloquées", couleur: "var(--mb-danger)" },
];

function Panneau({
  titre,
  action,
  children,
  className,
}: {
  titre: string;
  action?: React.ReactNode;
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

export default function DashboardPage() {
  const activite = useActivite();
  const naviguer = useNavigate();
  const { profile } = useProfileScope();
  const [moi, setMoi] = useState<AuthMeResponse | null>(null);
  const [demande, setDemande] = useState("");

  useEffect(() => {
    api.getAuthMe().then(setMoi).catch(() => setMoi(null));
  }, []);

  const prenom = (moi?.display_name || "").split(" ")[0];
  const agentActif = activite.profils.find((p) => p.name === (profile || "default")) ?? activite.profils[0];
  const modele = agentActif?.model?.split("/").pop();

  const parColonne = useMemo(() => {
    const m = new Map<string, TacheKanban[]>();
    for (const c of activite.kanban ?? []) m.set(c.name, c.tasks);
    return m;
  }, [activite.kanban]);
  const enCours = parColonne.get("running")?.length ?? 0;
  const ouvertes = COLONNES_SUIVIES.reduce((n, c) => n + (parColonne.get(c.nom)?.length ?? 0), 0);
  const planifieesActives = activite.planifiees.filter((j) => j.enabled);
  const prochaines = [...planifieesActives]
    .sort((a, b) => Date.parse(String((a as { next_run_at?: string }).next_run_at ?? "9999")) - Date.parse(String((b as { next_run_at?: string }).next_run_at ?? "9999")))
    .slice(0, 5);
  const agentsActifs = activite.profils.filter((p) => p.gateway_running).length;

  const envoyer = () => {
    const texte = demande.trim();
    if (!texte) return;
    naviguer(`/chat?prompt=${encodeURIComponent(texte)}`);
  };

  return (
    <div className="grid min-h-0 gap-4 xl:grid-cols-[300px_minmax(0,1fr)_320px]">
      {/* Gauche : ce qui demande l'utilisateur, et où il en était. */}
      <div className="flex min-h-0 flex-col gap-4">
        <Panneau
          titre="Centre de notifications"
          action={<span className="rounded-md bg-raised px-1.5 text-xs text-muted-foreground">{activite.notifications.length}</span>}
        >
          <ListeNotifications notifications={activite.notifications} />
        </Panneau>
        <Panneau
          titre="Conversations récentes"
          action={
            <Link to="/sessions" className="text-xs text-muted-foreground hover:text-foreground">
              Tout voir
            </Link>
          }
        >
          {activite.conversations.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">Aucune conversation pour l'instant.</p>
          ) : (
            <ul className="flex flex-col">
              {activite.conversations.map((c) => (
                <li key={c.id}>
                  <Link
                    to={`/chat?resume=${encodeURIComponent(c.id)}`}
                    className="flex flex-col rounded-lg px-2 py-2 transition-colors hover:bg-raised"
                  >
                    <span className="truncate text-[13.5px] text-foreground">{c.title || c.preview || "Conversation sans titre"}</span>
                    <span className="text-xs text-muted-foreground">
                      {ilYa(c.last_active)} · {c.message_count} messages
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panneau>
      </div>

      {/* Centre : accueil, chiffres, et la demande à l'agent. */}
      <div className="flex min-h-0 flex-col gap-4">
        <div className="mb-card relative overflow-hidden p-6">
          <div
            aria-hidden
            className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full opacity-25 blur-3xl"
            style={{ background: "var(--mb-accent)" }}
          />
          <p className="text-sm text-muted-foreground">{prenom ? `Bonjour ${prenom},` : "Bonjour,"}</p>
          <h1 className="mt-1 text-[24px] font-semibold tracking-tight text-foreground">
            Que doit faire votre agent aujourd'hui ?
          </h1>
          <div className="mt-5 rounded-2xl border border-border bg-background-base p-3 focus-within:border-[var(--mb-accent)]">
            <textarea
              value={demande}
              onChange={(e) => setDemande(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  envoyer();
                }
              }}
              rows={3}
              placeholder="Décrivez la tâche : préparer une facture, résumer mes emails, analyser un fichier…"
              className="w-full resize-none border-0 bg-transparent p-1 text-[14px] text-foreground shadow-none outline-none focus-visible:shadow-none"
            />
            <div className="mt-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Link to="/models" className="mb-chip" title="Changer de modèle">
                  <Sparkles className="h-3.5 w-3.5" style={{ color: "var(--mb-accent-text)" }} />
                  {modele || "Modèle"}
                </Link>
                {agentActif && (
                  <span className="mb-chip">
                    <Bot className="h-3.5 w-3.5" /> {agentActif.display_name || agentActif.name}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={envoyer}
                disabled={!demande.trim()}
                aria-label="Envoyer à l'agent"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--mb-accent)] text-[var(--mb-accent-fg)] transition-opacity disabled:opacity-40"
              >
                <ArrowUp className="h-4 w-4" strokeWidth={2.4} />
              </button>
            </div>
          </div>
        </div>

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
        >
          {activite.kanban == null ? (
            <p className="py-4 text-sm text-muted-foreground">Le tableau des tâches n'est pas activé.</p>
          ) : ouvertes === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">Aucune tâche ouverte.</p>
          ) : (
            <div className="flex flex-col gap-4">
              {COLONNES_SUIVIES.map((c) => {
                const taches = parColonne.get(c.nom) ?? [];
                if (taches.length === 0) return null;
                return (
                  <div key={c.nom} className="flex flex-col gap-2">
                    <span className="mb-section-label flex items-center gap-2 text-[11px] font-medium text-muted-foreground">
                      <span className="mb-dot" style={{ background: c.couleur }} />
                      {c.libelle} · {taches.length}
                    </span>
                    {taches.slice(0, 4).map((t) => (
                      <LigneTache key={t.id} tache={t} couleur={c.couleur} />
                    ))}
                  </div>
                );
              })}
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
        >
          {prochaines.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">Aucune tâche planifiée active.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {prochaines.map((j) => (
                <li key={j.id} className="flex items-start gap-2.5 rounded-lg px-1 py-1.5">
                  <Clock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-[13px] text-foreground">{j.name || j.prompt || j.id}</span>
                    <span className="text-xs text-muted-foreground">
                      {j.schedule_display || j.schedule?.display || ""}
                      {(j as { next_run_at?: string }).next_run_at ? ` · ${ilYa((j as { next_run_at?: string }).next_run_at)}` : ""}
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
