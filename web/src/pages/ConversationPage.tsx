/**
 * Mbiling chat: talk to the agent in a chat (not a terminal), pick its model, approve
 * what it asks. Speaks the same tui_gateway JSON-RPC as the Desktop over /api/ws:
 * session.create / session.resume, prompt.submit, streamed message.* and tool.* events,
 * and the server's `approval` requests answered from a card. The embedded terminal is
 * still available at /terminal.
 */
import { Archive, ArrowLeft, ArrowUp, AudioLines, Bot, Check, UsersRound, ChevronDown, Loader2, MessageCirclePlus, ShieldAlert, Sparkles, Square, Wrench } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";

import { Markdown } from "@/components/Markdown";
import { AppelVocal, type Reponse } from "@/components/mbiling/AppelVocal";
import { BoutonDictee } from "@/components/mbiling/BoutonDictee";
import { MenuElement } from "@/components/mbiling/MenuElement";
import { RechercheListe, correspond } from "@/components/mbiling/RechercheListe";
import { ModelPickerDialog } from "@/components/ModelPickerDialog";
import { api } from "@/lib/api";
import type { ProfileInfo, SessionInfo } from "@/lib/api";
import { GatewayClient } from "@/lib/gatewayClient";
import { ilYa } from "@/lib/mbiling-activite";
import { voixDisponible } from "@/lib/mbiling-voix";
import { cn } from "@/lib/utils";

type Choix = "once" | "session" | "always" | "deny";

interface Bulle {
  cle: string;
  role: "user" | "assistant" | "tool" | "systeme";
  texte: string;
  enCours?: boolean;
  outil?: { nom: string; apercu?: string; resume?: string; fini: boolean; duree?: number | null };
}

interface DemandeApprobation {
  repondre: (resultat: Record<string, unknown>) => void;
  commande: string;
  description: string;
  outil: string;
  session: boolean;
  permanent: boolean;
}

const TEXTE_OUTIL: Record<string, string> = {
  terminal: "Commande",
  read_file: "Lecture de fichier",
  write_file: "Écriture de fichier",
  patch: "Modification de fichier",
  search_files: "Recherche de fichiers",
  web_search: "Recherche web",
  web_extract: "Lecture d'une page web",
  browser_navigate: "Navigation",
  execute_code: "Exécution de code",
  todo: "Liste de tâches",
  memory: "Mémoire",
  delegate_task: "Délégation à un sous-agent",
};

function texteDe(valeur: unknown): string {
  if (typeof valeur === "string") return valeur;
  if (Array.isArray(valeur)) {
    return valeur
      .map((v) => (typeof v === "string" ? v : typeof v === "object" && v && "text" in v ? String((v as { text: unknown }).text ?? "") : ""))
      .join("");
  }
  return "";
}

function versBulles(messages: Array<Record<string, unknown>>): Bulle[] {
  return messages
    .map((m, i): Bulle | null => {
      const role = String(m.role ?? "");
      const texte = texteDe(m.text ?? m.content);
      if (role === "user" && texte) return { cle: `h${i}`, role: "user", texte };
      if (role === "assistant" && texte) return { cle: `h${i}`, role: "assistant", texte };
      return null;
    })
    .filter((b): b is Bulle => b !== null);
}

function CarteOutil({ bulle }: { bulle: Bulle }) {
  const [ouvert, setOuvert] = useState(false);
  const o = bulle.outil!;
  return (
    <div className="mb-card w-full max-w-[680px] overflow-hidden">
      <button
        type="button"
        onClick={() => setOuvert((v) => !v)}
        className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px]"
      >
        {o.fini ? (
          <Check className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--mb-ok)" }} />
        ) : (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" style={{ color: "var(--mb-accent-text)" }} />
        )}
        <span className="font-medium text-foreground">{TEXTE_OUTIL[o.nom] ?? o.nom}</span>
        {o.apercu && <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">{o.apercu}</span>}
        {o.duree != null && <span className="shrink-0 text-xs text-muted-foreground">{o.duree.toFixed(1)} s</span>}
        <ChevronDown className={cn("h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform", ouvert && "rotate-180")} />
      </button>
      {ouvert && (o.resume || o.apercu) && (
        <pre className="max-h-64 overflow-auto border-t border-border px-3 py-2 font-mono text-xs whitespace-pre-wrap text-muted-foreground">
          {o.resume || o.apercu}
        </pre>
      )}
    </div>
  );
}

function CarteApprobation({ demande, repondre }: { demande: DemandeApprobation; repondre: (c: Choix) => void }) {
  return (
    <div className="w-full max-w-[680px] rounded-2xl border p-4" style={{ borderColor: "var(--mb-accent)", background: "var(--mb-accent-soft)" }}>
      <p className="flex items-center gap-2 text-[13.5px] font-semibold text-foreground">
        <ShieldAlert className="h-4 w-4" style={{ color: "var(--mb-accent-text)" }} />
        L'agent demande l'autorisation : {TEXTE_OUTIL[demande.outil] ?? demande.outil ?? "action"}
      </p>
      {demande.description && <p className="mt-1 text-sm text-muted-foreground">{demande.description}</p>}
      {demande.commande && (
        <pre className="mt-3 max-h-48 overflow-auto rounded-xl border border-border bg-background-base p-3 font-mono text-xs whitespace-pre-wrap text-foreground">
          {demande.commande}
        </pre>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="mb-btn-accent" onClick={() => repondre("once")}>
          Autoriser
        </button>
        {demande.session && (
          <button type="button" className="mb-btn-ghost" onClick={() => repondre("session")}>
            Autoriser pour cette conversation
          </button>
        )}
        {demande.permanent && (
          <button type="button" className="mb-btn-ghost" onClick={() => repondre("always")}>
            Toujours autoriser
          </button>
        )}
        <button type="button" className="mb-btn-ghost" style={{ color: "var(--mb-danger)" }} onClick={() => repondre("deny")}>
          Refuser
        </button>
      </div>
    </div>
  );
}

/** The main agent is the "default" profile; other agents show their display name. */
function nomAgent(nom: string, agents: ProfileInfo[]): string {
  if (nom === "default") return "Agent principal";
  const a = agents.find((x) => x.name === nom);
  return a?.display_name || nom;
}

export default function ConversationPage() {
  // The agent this chat talks to: the main agent ("default") unless the user picks another.
  const [agent, setAgent] = useState("default");
  const [agents, setAgents] = useState<ProfileInfo[]>([]);
  const [choixAgent, setChoixAgent] = useState(false);
  const profile = agent;
  const [params, setParams] = useSearchParams();
  const gwRef = useRef<GatewayClient | null>(null);
  const [connecte, setConnecte] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [storedId, setStoredId] = useState<string | null>(null);
  const [bulles, setBulles] = useState<Bulle[]>([]);
  const [occupe, setOccupe] = useState(false);
  const [saisie, setSaisie] = useState("");
  const [filtre, setFiltre] = useState("");
  const [modele, setModele] = useState<string>("");
  const [choixModele, setChoixModele] = useState(false);
  const [approbation, setApprobation] = useState<DemandeApprobation | null>(null);
  const [conversations, setConversations] = useState<SessionInfo[]>([]);
  // The list shows the archived conversations instead of the current ones.
  const [vueArchives, setVueArchives] = useState(false);
  // Voice call in progress: the composer is replaced by the call bar.
  const [appel, setAppel] = useState(false);
  const voix = useMemo(voixDisponible, []);
  const finRef = useRef<HTMLDivElement>(null);
  const saisieRef = useRef<HTMLTextAreaElement>(null);
  const sessionRef = useRef<string | null>(null);
  sessionRef.current = sessionId;
  const profilRpc = agent === "default" ? undefined : agent;

  const chargerConversations = useCallback(() => {
    api
      .getSessions(30, 0, { profile, order: "recent", archived: vueArchives ? "only" : "exclude" })
      .then((r) => setConversations(r.sessions))
      .catch(() => setConversations([]));
  }, [profile, vueArchives]);

  const rafraichirModele = useCallback(() => {
    api
      .getModelInfo(profile)
      .then((m) => setModele(m.model || ""))
      .catch(() => undefined);
  }, [profile]);

  // Connection + event wiring, once per page (and profile).
  useEffect(() => {
    const gw = new GatewayClient();
    gwRef.current = gw;
    let vivant = true;
    const ici = (ev: { session_id?: string }) => !ev.session_id || ev.session_id === sessionRef.current;

    const desabonner = [
      gw.on("message.start", (ev) => {
        if (!ici(ev)) return;
        setOccupe(true);
        setBulles((b) => [...b, { cle: `a${Date.now()}`, role: "assistant", texte: "", enCours: true }]);
      }),
      gw.on("message.delta", (ev) => {
        if (!ici(ev)) return;
        const morceau = ev.payload?.text ?? "";
        if (!morceau) return;
        setBulles((b) => {
          const dernier = b[b.length - 1];
          if (dernier?.role === "assistant" && dernier.enCours) {
            return [...b.slice(0, -1), { ...dernier, texte: dernier.texte + morceau }];
          }
          return [...b, { cle: `a${Date.now()}`, role: "assistant", texte: morceau, enCours: true }];
        });
      }),
      gw.on("message.complete", (ev) => {
        if (!ici(ev)) return;
        const final = typeof ev.payload?.text === "string" ? ev.payload.text : "";
        const echec = ev.payload?.error || ev.payload?.failure_reason;
        setBulles((b) => {
          const dernier = b[b.length - 1];
          const suite =
            dernier?.role === "assistant" && dernier.enCours
              ? [...b.slice(0, -1), { ...dernier, texte: final || dernier.texte, enCours: false }]
              : final
                ? [...b, { cle: `a${Date.now()}`, role: "assistant" as const, texte: final }]
                : b;
          return echec ? [...suite, { cle: `e${Date.now()}`, role: "systeme", texte: String(echec) }] : suite;
        });
        setOccupe(false);
        chargerConversations();
      }),
      gw.on("tool.start", (ev) => {
        if (!ici(ev) || !ev.payload) return;
        const p = ev.payload;
        setBulles((b) => [
          ...b,
          {
            cle: `t${p.tool_id}`,
            role: "tool",
            texte: "",
            outil: { nom: p.name, apercu: p.preview || p.args_text || p.context || undefined, fini: false },
          },
        ]);
      }),
      gw.on("tool.complete", (ev) => {
        if (!ici(ev) || !ev.payload) return;
        const p = ev.payload;
        setBulles((b) =>
          b.map((x) =>
            x.cle === `t${p.tool_id}` && x.outil
              ? { ...x, outil: { ...x.outil, fini: true, duree: p.duration_s, resume: p.summary || p.result_text || undefined } }
              : x,
          ),
        );
      }),
      gw.onRequest((requete) => {
        if (requete.method !== "approval") return false;
        if (requete.params.session_id && requete.params.session_id !== sessionRef.current) return false;
        const p = requete.params as Record<string, unknown>;
        setApprobation({
          repondre: requete.respond,
          commande: String(p.command ?? ""),
          description: String(p.description ?? ""),
          outil: String(p.tool_name ?? "terminal"),
          session: p.allow_session !== false,
          permanent: p.allow_permanent === true,
        });
        return true;
      }),
    ];

    gw.connect()
      .then(() => vivant && setConnecte(true))
      .catch((e: unknown) => vivant && setErreur(e instanceof Error ? e.message : String(e)));

    return () => {
      vivant = false;
      desabonner.forEach((d) => d());
      gw.close();
      gwRef.current = null;
    };
  }, [profilRpc, chargerConversations]);

  useEffect(() => {
    chargerConversations();
    rafraichirModele();
  }, [chargerConversations, rafraichirModele]);

  useEffect(() => {
    api
      .getProfiles()
      .then((r) => setAgents(r.profiles))
      .catch(() => setAgents([]));
  }, []);

  useEffect(() => {
    finRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [bulles, approbation]);

  const nouvelleSession = useCallback(async () => {
    const gw = gwRef.current;
    if (!gw) throw new Error("non connecté");
    const r = await gw.request<{ session_id: string; stored_session_id?: string; info?: { model?: string } }>("session.create", {
      profile: profilRpc,
      source: "dashboard",
    });
    setSessionId(r.session_id);
    setStoredId(r.stored_session_id ?? null);
    if (r.info?.model) setModele(r.info.model);
    return r.session_id;
  }, [profilRpc]);

  const reprendre = useCallback(
    async (id: string) => {
      const gw = gwRef.current;
      if (!gw) return;
      setErreur(null);
      setApprobation(null);
      try {
        const r = await gw.request<{
          session_id: string;
          messages?: Array<Record<string, unknown>>;
          info?: { model?: string };
          running?: boolean | null;
        }>("session.resume", { session_id: id, profile: profilRpc, source: "dashboard" });
        setSessionId(r.session_id);
        setStoredId(id);
        setBulles(versBulles(r.messages ?? []));
        setOccupe(Boolean(r.running));
        if (r.info?.model) setModele(r.info.model);
      } catch (e) {
        setErreur(e instanceof Error ? e.message : String(e));
      }
    },
    [profilRpc],
  );

  const envoyer = useCallback(
    async (texteForce?: string) => {
      const texte = (texteForce ?? saisie).trim();
      const gw = gwRef.current;
      if (!texte || !gw || occupe) return;
      setErreur(null);
      setSaisie("");
      setBulles((b) => [...b, { cle: `u${Date.now()}`, role: "user", texte }]);
      setOccupe(true);
      try {
        const sid = sessionRef.current ?? (await nouvelleSession());
        await gw.request("prompt.submit", { session_id: sid, profile: profilRpc, text: texte, surface: "dashboard" });
      } catch (e) {
        setOccupe(false);
        setErreur(e instanceof Error ? e.message : String(e));
      }
    },
    [saisie, occupe, nouvelleSession, profilRpc],
  );

  const arreter = () => {
    const gw = gwRef.current;
    if (gw && sessionRef.current) void gw.request("session.interrupt", { session_id: sessionRef.current, profile: profilRpc });
  };

  const repondreApprobation = (choix: Choix) => {
    approbation?.repondre({ choice: choix });
    setApprobation(null);
  };

  const nouvelle = () => {
    setSessionId(null);
    setStoredId(null);
    setBulles([]);
    setOccupe(false);
    setApprobation(null);
    setParams({}, { replace: true });
  };

  // Deep links: ?resume=<id> (conversation list, sessions page), ?prompt= / ?learn= (dashboard, skills).
  useEffect(() => {
    if (!connecte) return;
    const aReprendre = params.get("resume");
    const aEnvoyer = params.get("prompt") || params.get("learn");
    if (aReprendre) {
      void reprendre(aReprendre);
      setParams({}, { replace: true });
    } else if (aEnvoyer) {
      setParams({}, { replace: true });
      void envoyer(aEnvoyer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connecte, params]);

  // The « … » menu of a row: each action reloads the list; the open conversation is left when deleted.
  const actionsConversation = (c: SessionInfo) => ({
    renommer: async (titre: string) => {
      await api.renameSession(c.id, titre, profile);
      chargerConversations();
    },
    archiver: async (archive: boolean) => {
      await api.archiveSession(c.id, archive, profile);
      chargerConversations();
    },
    supprimer: async () => {
      await api.deleteSession(c.id, profile);
      if (storedId === c.id) nouvelle();
      chargerConversations();
    },
  });

  // The call reads the agent's latest finished answer once its turn ends.
  const derniereReponse = useMemo<Reponse[]>(() => {
    for (let i = bulles.length - 1; i >= 0; i--) {
      const b = bulles[i];
      if (b.role === "assistant" && !b.enCours) return [{ cle: b.cle, texte: b.texte }];
    }
    return [];
  }, [bulles]);

  const ajouterDictee = (texte: string) => {
    setSaisie((s) => (s.trim() ? `${s.trimEnd()} ${texte}` : texte));
    saisieRef.current?.focus();
  };

  const modeleCourt = useMemo(() => (modele ? modele.split("/").pop() : "Modèle"), [modele]);

  return (
    <div className="flex min-h-0 flex-1 gap-4 pb-3">
      {/* Conversations */}
      <aside className="mb-card hidden w-72 shrink-0 flex-col p-3 lg:flex">
        <div className="mb-2 flex items-center justify-between px-1">
          <span className="text-[13.5px] font-semibold">{vueArchives ? "Conversations archivées" : "Conversations"}</span>
          <button type="button" onClick={nouvelle} className="rounded-lg p-1.5 text-muted-foreground hover:bg-raised hover:text-foreground" aria-label="Nouvelle conversation" title="Nouvelle conversation">
            <MessageCirclePlus className="h-4 w-4" />
          </button>
        </div>
        <RechercheListe valeur={filtre} changer={setFiltre} placeholder="Rechercher une conversation…" />
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {conversations.filter((c) => correspond(`${c.title ?? ""} ${c.preview ?? ""}`, filtre)).map((c) => (
            <li
              key={c.id}
              className={cn(
                "group/ligne flex items-center gap-1 rounded-lg pr-1 transition-colors hover:bg-raised",
                storedId === c.id && "bg-raised",
              )}
            >
              <button type="button" onClick={() => void reprendre(c.id)} className="flex min-w-0 flex-1 flex-col px-2 py-2 text-left">
                <span className="truncate text-[13px] text-foreground">{c.title || c.preview || "Conversation sans titre"}</span>
                <span className="text-[11.5px] text-muted-foreground">{ilYa(c.last_active)}</span>
              </button>
              <MenuElement
                nature="conversation"
                nom={c.title || c.preview || "Conversation sans titre"}
                archive={vueArchives}
                className="opacity-0 group-hover/ligne:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 [@media(hover:none)]:opacity-100"
                {...actionsConversation(c)}
              />
            </li>
          ))}
          {filtre && conversations.length > 0 && !conversations.some((c) => correspond(`${c.title ?? ""} ${c.preview ?? ""}`, filtre)) && (
            <li className="px-2 py-3 text-sm text-muted-foreground">Aucune conversation ne correspond.</li>
          )}
          {conversations.length === 0 && (
            <li className="px-2 py-3 text-sm text-muted-foreground">
              {vueArchives ? "Aucune conversation archivée." : "Aucune conversation."}
            </li>
          )}
        </ul>
        <button
          type="button"
          onClick={() => setVueArchives((v) => !v)}
          className="mt-2 flex items-center gap-2 rounded-lg px-2 py-2 text-[12.5px] text-muted-foreground transition-colors hover:bg-raised hover:text-foreground"
        >
          {vueArchives ? <ArrowLeft className="h-3.5 w-3.5" /> : <Archive className="h-3.5 w-3.5" />}
          {vueArchives ? "Retour aux conversations" : "Conversations archivées"}
        </button>
      </aside>

      {/* Discussion */}
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto px-1">
          {bulles.length === 0 && !approbation ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--mb-accent-soft)]">
                <Bot className="h-6 w-6" style={{ color: "var(--mb-accent-text)" }} />
              </span>
              <p className="text-[17px] font-semibold text-foreground">Nouvelle conversation</p>
              <p className="max-w-md text-sm text-muted-foreground">
                Écrivez ce que l'agent doit faire. Il peut travailler sur votre PC, chercher sur le web et utiliser ses compétences.
              </p>
            </div>
          ) : (
            <div className="mx-auto flex max-w-[760px] flex-col gap-4 py-4">
              {bulles.map((b) =>
                b.role === "user" ? (
                  <div key={b.cle} className="flex justify-end">
                    <div className="max-w-[80%] rounded-2xl rounded-br-md bg-raised px-4 py-2.5 text-[14px] whitespace-pre-wrap text-foreground">
                      {b.texte}
                    </div>
                  </div>
                ) : b.role === "tool" ? (
                  <div key={b.cle} className="flex gap-3 pl-11">
                    <CarteOutil bulle={b} />
                  </div>
                ) : b.role === "systeme" ? (
                  <p key={b.cle} className="rounded-xl border px-3 py-2 text-sm" style={{ borderColor: "var(--mb-danger)", color: "var(--mb-danger)" }}>
                    {b.texte}
                  </p>
                ) : (
                  <div key={b.cle} className="flex gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--mb-accent-soft)]">
                      <Sparkles className="h-4 w-4" style={{ color: "var(--mb-accent-text)" }} />
                    </span>
                    <div className="min-w-0 flex-1 pt-1 text-[14px]">
                      {b.texte ? <Markdown content={b.texte} streaming={b.enCours} /> : <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                    </div>
                  </div>
                ),
              )}
              {occupe && bulles[bulles.length - 1]?.role === "user" && (
                <div className="flex items-center gap-3 pl-1 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" style={{ color: "var(--mb-accent-text)" }} /> L'agent réfléchit…
                </div>
              )}
              {approbation && (
                <div className="flex gap-3 pl-11">
                  <CarteApprobation demande={approbation} repondre={repondreApprobation} />
                </div>
              )}
              <div ref={finRef} />
            </div>
          )}
        </div>

        {erreur && (
          <p className="mx-auto mb-2 w-full max-w-[760px] rounded-xl border px-3 py-2 text-sm" style={{ borderColor: "var(--mb-danger)", color: "var(--mb-danger)" }}>
            {erreur}
          </p>
        )}

        {/* Composer */}
        <div className="mx-auto w-full max-w-[760px]">
          {appel ? (
            <AppelVocal
              profil={profile}
              envoyer={envoyer}
              occupe={occupe}
              reponses={derniereReponse}
              interrompreAgent={arreter}
              raccrocher={() => setAppel(false)}
            />
          ) : (
          <div className="rounded-2xl border border-border bg-card p-3 shadow-sm focus-within:border-[var(--mb-accent)]">
            <textarea
              ref={saisieRef}
              value={saisie}
              onChange={(e) => setSaisie(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void envoyer();
                }
              }}
              rows={2}
              disabled={!connecte}
              placeholder={connecte ? "Écrivez à l'agent… (Entrée pour envoyer, Maj+Entrée pour aller à la ligne)" : "Connexion à l'agent…"}
              className="w-full resize-none border-0 bg-transparent p-1 text-[14px] text-foreground shadow-none outline-none focus-visible:shadow-none"
            />
            <div className="mt-1 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button type="button" className="mb-chip" onClick={() => setChoixModele(true)} title="Choisir le modèle">
                  <Sparkles className="h-3.5 w-3.5" style={{ color: "var(--mb-accent-text)" }} />
                  {modeleCourt}
                  <ChevronDown className="h-3 w-3 text-muted-foreground" />
                </button>
                <div className="relative">
                  <button type="button" className="mb-chip" onClick={() => setChoixAgent((v) => !v)} title="Choisir l'agent">
                    <UsersRound className="h-3.5 w-3.5" style={{ color: "var(--mb-accent-text)" }} />
                    {nomAgent(agent, agents)}
                    <ChevronDown className="h-3 w-3 text-muted-foreground" />
                  </button>
                  {choixAgent && (
                    <ul className="absolute bottom-10 left-0 z-50 max-h-72 w-64 overflow-y-auto rounded-2xl border border-border bg-popover p-1.5 shadow-2xl">
                      {(agents.length ? agents : [{ name: "default" } as ProfileInfo]).map((a) => (
                        <li key={a.name}>
                          <button
                            type="button"
                            onClick={() => {
                              setChoixAgent(false);
                              if (a.name !== agent) {
                                setAgent(a.name);
                                nouvelle();
                              }
                            }}
                            className={cn(
                              "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left hover:bg-raised",
                              a.name === agent && "bg-raised",
                            )}
                          >
                            <Bot className="h-4 w-4 shrink-0" style={{ color: "var(--mb-accent-text)" }} />
                            <span className="flex min-w-0 flex-col">
                              <span className="truncate text-[13px] font-medium text-foreground">{nomAgent(a.name, agents)}</span>
                              {a.model && <span className="truncate text-xs text-muted-foreground">{a.model.split("/").pop()}</span>}
                            </span>
                            {a.name === agent && <Check className="ml-auto h-3.5 w-3.5 shrink-0" style={{ color: "var(--mb-ok)" }} />}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <Link to="/terminal" className="mb-chip" title="Ouvrir l'agent en mode terminal">
                  <Wrench className="h-3.5 w-3.5" /> Terminal
                </Link>
              </div>
              <div className="flex items-center gap-1.5">
              {voix && (
                <>
                  <BoutonDictee profil={profile} desactive={!connecte} ajouter={ajouterDictee} signalerErreur={setErreur} />
                  <button
                    type="button"
                    onClick={() => {
                      setErreur(null);
                      setAppel(true);
                    }}
                    disabled={!connecte}
                    aria-label="Appel vocal avec l'agent"
                    title="Appel vocal avec l'agent"
                    className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-raised hover:text-foreground disabled:opacity-40"
                  >
                    <AudioLines className="h-[18px] w-[18px]" />
                  </button>
                </>
              )}
              {occupe ? (
                <button
                  type="button"
                  onClick={arreter}
                  aria-label="Arrêter"
                  title="Arrêter"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-raised text-foreground"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void envoyer()}
                  disabled={!saisie.trim() || !connecte}
                  aria-label="Envoyer"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--mb-accent)] text-[var(--mb-accent-fg)] transition-opacity disabled:opacity-40"
                >
                  <ArrowUp className="h-4 w-4" strokeWidth={2.4} />
                </button>
              )}
              </div>
            </div>
          </div>
          )}
        </div>
      </section>

      {choixModele && (
        <ModelPickerDialog
          title="Choisir le modèle"
          loader={() => api.getModelOptions(profile)}
          alwaysGlobal
          onApply={async ({ provider, model, confirmExpensiveModel }) => {
            const resultat = await api.setModelAssignment(
              { confirm_expensive_model: confirmExpensiveModel, scope: "main", provider, model },
              profile,
            );
            if (!resultat.confirm_required) {
              setModele(model);
              // A new model applies to new conversations: start one.
              nouvelle();
            }
            return resultat;
          }}
          onClose={() => {
            setChoixModele(false);
            rafraichirModele();
          }}
        />
      )}
    </div>
  );
}
