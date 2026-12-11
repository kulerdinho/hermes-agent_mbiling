/**
 * Centre de contrôle (1c.6) : ce que font les agents en ce moment, et la main pour agir.
 * Conversations en cours (arrêter, réorienter, glisser une consigne), autorisations en attente
 * (autoriser, refuser), pause des sous-agents, compteurs (dont les crédits d'IA du mois servis par
 * l'orchestrateur du Cloud) et fil d'activité des dernières conversations.
 * Tout passe par le canal JSON-RPC du tableau de bord (`/api/ws`), interrogé toutes les 5 secondes.
 */
import { Activity, CirclePause, CirclePlay, Coins, Hand, Loader2, MessageCircle, Square, ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";

import { EcranNavigateurPC } from "@/components/EcranNavigateurPC";
import { Pagination, usePagination } from "@/components/mbiling/Pagination";
import { GatewayClient } from "@/lib/gatewayClient";
import { ilYa, useActivite } from "@/lib/mbiling-activite";
import { cn } from "@/lib/utils";

interface SessionVivante {
  id: string;
  title: string;
  status: string;
  model: string;
  preview: string;
  message_count: number;
  started_at: number;
  last_active: number;
}

interface Approbation {
  request_id?: string;
  command?: string;
  description?: string;
  tool_name?: string;
  allow_session?: boolean;
  allow_permanent?: boolean;
}

interface Consommation {
  credits: number;
  quota: number | null;
  pourcent: number | null;
  atteint: boolean;
}

const RYTHME_MS = 5_000;
const SESSIONS_PAR_PAGE = 5;
const ACTIVITE_PAR_PAGE = 5;

const ETATS: Record<string, { libelle: string; couleur: string }> = {
  working: { libelle: "Au travail", couleur: "var(--mb-accent)" },
  waiting: { libelle: "Attend votre accord", couleur: "var(--mb-danger)" },
  starting: { libelle: "Démarre", couleur: "var(--mb-info)" },
  idle: { libelle: "En attente d'un message", couleur: "var(--mb-muted)" },
};

function Panneau({ titre, action, children }: { titre: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="mb-card flex min-h-0 flex-col p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-[14px] font-semibold text-foreground">{titre}</h2>
        {action}
      </div>
      <div className="min-h-0 flex-1">{children}</div>
    </section>
  );
}

function Chiffre({ valeur, libelle, detail, icone: Icone }: { valeur: string | number; libelle: string; detail: string; icone: typeof Activity }) {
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

function LigneSession({
  s,
  agir,
}: {
  s: SessionVivante;
  agir: (methode: string, params: Record<string, unknown>, reussite: string) => Promise<void>;
}) {
  const [texte, setTexte] = useState("");
  const etat = ETATS[s.status] ?? { libelle: s.status, couleur: "var(--mb-muted)" };
  const occupe = s.status === "working" || s.status === "waiting";
  const envoyer = async (methode: "session.redirect" | "session.steer") => {
    if (!texte.trim()) return;
    await agir(methode, { session_id: s.id, text: texte.trim() },
      methode === "session.redirect" ? "Consigne envoyée : l'agent change de cap." : "Consigne glissée dans l'étape en cours.");
    setTexte("");
  };
  return (
    <li className="mb-card px-3 py-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span className="mb-dot" style={{ background: etat.couleur }} />
        <span className="font-medium text-foreground">{etat.libelle}</span>
        <span>· {s.model}</span>
        <span>· {s.message_count} messages</span>
        <span>· actif {ilYa(s.last_active)}</span>
      </div>
      <p className="mt-1 text-[13.5px] font-medium text-foreground">{s.title || "Conversation sans titre"}</p>
      {s.preview && <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{s.preview}</p>}
      {occupe && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" className="mb-btn-ghost inline-flex items-center gap-1" onClick={() => void agir("session.interrupt", { session_id: s.id }, "Agent arrêté.")}>
            <Square className="h-3.5 w-3.5" /> Arrêter
          </button>
          <input
            className="min-w-[200px] flex-1 rounded-lg border border-border bg-background-base px-2 py-1 text-sm"
            placeholder="Nouvelle consigne pour cet agent…"
            value={texte}
            onChange={(e) => setTexte(e.target.value)}
            maxLength={2000}
          />
          <button type="button" className="mb-btn-accent" disabled={!texte.trim()} onClick={() => void envoyer("session.redirect")}>
            Réorienter
          </button>
          <button type="button" className="mb-btn-ghost" disabled={!texte.trim()} onClick={() => void envoyer("session.steer")}
            title="Ajoute la consigne à l'étape en cours sans interrompre l'agent">
            Glisser la consigne
          </button>
        </div>
      )}
    </li>
  );
}

export default function ControlePage() {
  const gwRef = useRef<GatewayClient | null>(null);
  const [sessions, setSessions] = useState<SessionVivante[] | null>(null);
  const [approbations, setApprobations] = useState<{ session: SessionVivante; demande: Approbation }[]>([]);
  const [pauseSousAgents, setPauseSousAgents] = useState<boolean | null>(null);
  const [conso, setConso] = useState<Consommation | null>(null);
  const [message, setMessage] = useState<{ texte: string; erreur: boolean } | null>(null);
  const activite = useActivite(30_000);

  const requete = useCallback(async <T,>(methode: string, params: Record<string, unknown>) => {
    const gw = gwRef.current;
    if (!gw) throw new Error("non connecté");
    if (gw.connectionState !== "open") await gw.connect();
    return gw.request<T>(methode, params);
  }, []);

  const charger = useCallback(async () => {
    try {
      const r = await requete<{ sessions: SessionVivante[] }>("session.active_list", {});
      const liste = (r.sessions ?? []).sort((a, b) => b.last_active - a.last_active);
      setSessions(liste);
      const attente = await Promise.all(
        liste.filter((s) => s.status === "waiting").map(async (s) => {
          try {
            const a = await requete<{ approvals: Approbation[] }>("approval.pending", { session_id: s.id });
            return (a.approvals ?? []).map((demande) => ({ session: s, demande }));
          } catch {
            return [];
          }
        }),
      );
      setApprobations(attente.flat());
      try {
        const d = await requete<{ paused?: boolean }>("delegation.status", {});
        setPauseSousAgents(Boolean(d.paused));
      } catch {
        setPauseSousAgents(null);
      }
    } catch (e) {
      setSessions([]);
      setMessage({ texte: `État des agents illisible : ${e instanceof Error ? e.message : String(e)}`, erreur: true });
    }
  }, [requete]);

  useEffect(() => {
    const gw = new GatewayClient();
    gwRef.current = gw;
    let vivant = true;
    gw.connect().then(() => vivant && void charger()).catch(() => vivant && setSessions([]));
    const minuteur = window.setInterval(() => void charger(), RYTHME_MS);
    return () => {
      vivant = false;
      window.clearInterval(minuteur);
      gw.close();
    };
  }, [charger]);

  useEffect(() => {
    let actif = true;
    fetch("/mbiling/consommation", { credentials: "include", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => actif && c && typeof c.credits === "number" && setConso(c as Consommation))
      .catch(() => undefined); // hors du Cloud : pas de compteur de crédits
    return () => {
      actif = false;
    };
  }, []);

  const agir = useCallback(
    async (methode: string, params: Record<string, unknown>, reussite: string) => {
      try {
        await requete(methode, params);
        setMessage({ texte: reussite, erreur: false });
      } catch (e) {
        setMessage({ texte: `Action refusée : ${e instanceof Error ? e.message : String(e)}`, erreur: true });
      }
      void charger();
    },
    [requete, charger],
  );

  const repondre = (sessionId: string, demande: Approbation, choix: "once" | "session" | "always" | "deny") =>
    agir("approval.respond", { session_id: sessionId, choice: choix, request_id: demande.request_id },
      choix === "deny" ? "Action refusée à l'agent." : "Action autorisée.");

  const pageSessions = usePagination(sessions ?? [], SESSIONS_PAR_PAGE);
  const pageActivite = usePagination(activite.conversations, ACTIVITE_PAR_PAGE);
  const auTravail = sessions?.filter((s) => s.status === "working").length ?? 0;
  const enAttente = sessions?.filter((s) => s.status === "waiting").length ?? 0;

  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-4 p-4">
      <header>
        <h1 className="text-xl font-semibold text-foreground">Centre de contrôle</h1>
        <p className="text-sm text-muted-foreground">Ce que font vos agents en ce moment. Mis à jour toutes les 5 secondes.</p>
      </header>

      {message && (
        <p role="status" className={cn("rounded-xl border px-3 py-2 text-sm", message.erreur ? "border-destructive text-destructive" : "border-border text-foreground")}>
          {message.texte}
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Chiffre valeur={auTravail} libelle="Agents au travail" detail="Conversations en cours de traitement" icone={Activity} />
        <Chiffre valeur={enAttente} libelle="Attendent votre accord" detail={`${approbations.length} autorisation(s) en attente`} icone={Hand} />
        <Chiffre valeur={sessions?.length ?? "…"} libelle="Conversations ouvertes" detail="Dans ce navigateur et les autres clients" icone={MessageCircle} />
        <Chiffre
          valeur={conso ? (conso.quota != null ? `${conso.credits} / ${conso.quota}` : conso.credits) : "—"}
          libelle="Crédits d'IA ce mois"
          detail={conso ? (conso.atteint ? "Quota atteint : nouvelles demandes refusées" : conso.quota != null ? `${conso.pourcent} % du quota` : "Sans quota") : "Hors du Cloud Mbiling"}
          icone={Coins}
        />
      </div>

      {approbations.length > 0 && (
        <Panneau titre="Autorisations en attente">
          <ul className="flex flex-col gap-2">
            {approbations.map(({ session, demande }, i) => (
              <li key={demande.request_id ?? i} className="rounded-2xl border p-3" style={{ borderColor: "var(--mb-accent)", background: "var(--mb-accent-soft)" }}>
                <p className="flex items-center gap-2 text-[13.5px] font-semibold text-foreground">
                  <ShieldAlert className="h-4 w-4" /> {session.title || "Conversation"} : {demande.tool_name ?? "action"}
                </p>
                {demande.description && <p className="mt-1 text-sm text-muted-foreground">{demande.description}</p>}
                {demande.command && (
                  <pre className="mt-2 max-h-40 overflow-auto rounded-xl border border-border bg-background-base p-2 font-mono text-xs whitespace-pre-wrap">{demande.command}</pre>
                )}
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" className="mb-btn-accent" onClick={() => void repondre(session.id, demande, "once")}>Autoriser</button>
                  {demande.allow_session && (
                    <button type="button" className="mb-btn-ghost" onClick={() => void repondre(session.id, demande, "session")}>Pour cette conversation</button>
                  )}
                  <button type="button" className="mb-btn-ghost" onClick={() => void repondre(session.id, demande, "deny")}>Refuser</button>
                </div>
              </li>
            ))}
          </ul>
        </Panneau>
      )}

      <EcranNavigateurPC />

      <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
        <Panneau
          titre="Conversations en cours"
          action={
            pauseSousAgents !== null && (
              <button
                type="button"
                className="mb-btn-ghost inline-flex items-center gap-1 text-xs"
                onClick={() => void agir("delegation.pause", { paused: !pauseSousAgents },
                  pauseSousAgents ? "Les sous-agents peuvent de nouveau démarrer." : "Nouveaux sous-agents en pause.")}
              >
                {pauseSousAgents ? <CirclePlay className="h-3.5 w-3.5" /> : <CirclePause className="h-3.5 w-3.5" />}
                {pauseSousAgents ? "Reprendre les sous-agents" : "Mettre les sous-agents en pause"}
              </button>
            )
          }
        >
          {sessions === null ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Chargement…</p>
          ) : sessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">Aucune conversation ouverte. <Link to="/chat" className="text-primary hover:underline">Démarrer une discussion</Link></p>
          ) : (
            <>
              <ul className="flex flex-col gap-2">
                {pageSessions.visibles.map((s) => <LigneSession key={s.id} s={s} agir={agir} />)}
              </ul>
              <Pagination etat={pageSessions} libelle="Pages des conversations en cours" />
            </>
          )}
        </Panneau>

        <Panneau titre="Fil d'activité" action={<Link to="/sessions" className="text-xs text-primary hover:underline">Tout voir</Link>}>
          <ul className="flex flex-col gap-2">
            {pageActivite.visibles.map((c) => (
              <li key={c.id} className="text-[13px]">
                <span className="text-foreground">{c.title || "Conversation sans titre"}</span>
                <span className="block text-xs text-muted-foreground">
                  {c.source} · {ilYa(c.last_active ?? c.started_at)}
                </span>
              </li>
            ))}
            {activite.conversations.length === 0 && <li className="text-sm text-muted-foreground">Rien pour l'instant.</li>}
          </ul>
          <Pagination etat={pageActivite} libelle="Pages du fil d'activité" />
        </Panneau>
      </div>
    </div>
  );
}
