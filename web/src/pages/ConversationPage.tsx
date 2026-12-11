/**
 * Mbiling chat: talk to the agent in a chat (not a terminal), pick its model, approve
 * what it asks. Speaks the same tui_gateway JSON-RPC as the Desktop over /api/ws:
 * session.create / session.resume, prompt.submit, streamed message.* and tool.* events,
 * and the server's `approval` requests answered from a card. The embedded terminal is
 * still available at /terminal.
 */
import { Archive, ArrowLeft, ArrowUp, AudioLines, Bot, Check, Clock, UsersRound, ChevronDown, Loader2, MessageCirclePlus, Reply, ShieldAlert, Sparkles, Square, Wrench, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { PhotoAgent } from "@/components/mbiling/PhotoAgent";

import { Markdown } from "@/components/Markdown";
import { ActionsMessage, avecCitation, citationDe, separerCitation } from "@/components/mbiling/ActionsMessage";
import { AppelVocal, type Reponse } from "@/components/mbiling/AppelVocal";
import { BoutonDictee } from "@/components/mbiling/BoutonDictee";
import { MenuElement } from "@/components/mbiling/MenuElement";
import { BoutonJoindre, PucePiece, fichiersDe } from "@/components/mbiling/PiecesJointes";
import { RechercheListe, correspond } from "@/components/mbiling/RechercheListe";
import { ModelPickerDialog } from "@/components/ModelPickerDialog";
import { api } from "@/lib/api";
import type { ProfileInfo, SessionInfo } from "@/lib/api";
import { GatewayClient } from "@/lib/gatewayClient";
import { ilYa } from "@/lib/mbiling-activite";
import {
  libererPieces,
  lireBase64,
  lireDataUrl,
  preparerPieces,
  separerPieces,
  versAffichage,
  type PieceAffichee,
  type PieceLocale,
} from "@/lib/mbiling-pieces-jointes";
import { voixDisponible } from "@/lib/mbiling-voix";
import { garderRelie } from "@/lib/reconnexion-chat";
import { cn } from "@/lib/utils";

type Choix = "once" | "session" | "always" | "deny";

interface Bulle {
  cle: string;
  role: "user" | "assistant" | "tool" | "systeme";
  texte: string;
  /** Files joined to a user message (photo, PDF, Excel, video…). */
  pieces?: PieceAffichee[];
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
      if (role === "user" && texte) {
        // The history keeps joined files as `@image:` / `@file:` lines: they show as chips.
        const { corps, pieces } = separerPieces(texte);
        return { cle: `h${i}`, role: "user", texte: corps, ...(pieces.length ? { pieces } : {}) };
      }
      if (role === "assistant" && texte) return { cle: `h${i}`, role: "assistant", texte };
      return null;
    })
    .filter((b): b is Bulle => b !== null);
}

/**
 * Closes the agent's text in progress: a message that received no text is removed (its place
 * is taken by the tool card or the turn's end), the others stop being "in progress". Without
 * this, the empty message opened at the start of a turn kept its spinner after the turn ended.
 */
function clore(bulles: Bulle[]): Bulle[] {
  return bulles
    .filter((b) => !(b.role === "assistant" && b.enCours && !b.texte))
    .map((b) => (b.enCours ? { ...b, enCours: false } : b));
}

/** A message typed while the agent works: sent as soon as it finishes, one at a time. */
interface EnAttente {
  cle: string;
  texte: string;
  pieces?: PieceLocale[];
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

/** A conversation's name in the list, without the paths of the files joined to its first message. */
function titreConversation(c: SessionInfo): string {
  const brut = c.title || c.preview || "";
  return brut.split(/\s@(?:file|image):/)[0].trim() || (brut ? "Fichiers joints" : "Conversation sans titre");
}

/** Affiché pendant que la discussion se reconnecte seule à l'agent. */
const MESSAGE_COUPURE = "Liaison avec l'agent interrompue (mise à jour ou réseau). Reconnexion automatique en cours…";

export default function ConversationPage() {
  // The agent this chat talks to: the main agent ("default") unless the user picks another.
  // `?agent=<nom>` (bouton « Discuter » de la page d'un agent) ouvre la discussion avec cet agent.
  const [agent, setAgent] = useState(() => {
    const demande = new URLSearchParams(window.location.search).get("agent") ?? "";
    return /^[a-z0-9][a-z0-9_-]{0,63}$/.test(demande) ? demande : "default";
  });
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
  // Files joined to the message being written: they leave with it.
  const [pieces, setPieces] = useState<PieceLocale[]>([]);
  const [depot, setDepot] = useState(false);
  const [filtre, setFiltre] = useState("");
  const [modele, setModele] = useState<string>("");
  const [choixModele, setChoixModele] = useState(false);
  const [approbation, setApprobation] = useState<DemandeApprobation | null>(null);
  const [conversations, setConversations] = useState<SessionInfo[]>([]);
  // Messages waiting for the agent to finish (sent one at a time, in order).
  const [file, setFile] = useState<EnAttente[]>([]);
  // The agent message being answered: its quote shows above the text, then in the sent message.
  const [reponse, setReponse] = useState<{ citation: string } | null>(null);
  // The list shows the archived conversations instead of the current ones.
  const [vueArchives, setVueArchives] = useState(false);
  // Voice call in progress: the composer is replaced by the call bar.
  const [appel, setAppel] = useState(false);
  const voix = useMemo(voixDisponible, []);
  const finRef = useRef<HTMLDivElement>(null);
  const saisieRef = useRef<HTMLTextAreaElement>(null);
  const sessionRef = useRef<string | null>(null);
  sessionRef.current = sessionId;
  const fileRef = useRef<EnAttente[]>([]);
  fileRef.current = file;
  const storedRef = useRef<string | null>(null);
  storedRef.current = storedId;
  const reprendreRef = useRef<((id: string) => Promise<void>) | null>(null);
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
        // The text bubble opens with the first words; until then the "working" line shows.
        setOccupe(true);
        setBulles(clore);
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
          const close = clore(suite);
          return echec ? [...close, { cle: `e${Date.now()}`, role: "systeme", texte: String(echec) }] : close;
        });
        setOccupe(false);
        chargerConversations();
      }),
      gw.on("tool.start", (ev) => {
        if (!ici(ev) || !ev.payload) return;
        const p = ev.payload;
        setBulles((b) => [
          ...clore(b),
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

    // Liaison gardée ouverte : après une coupure (cellule redémarrée, réseau), elle se rouvre seule
    // et la conversation affichée reprend (session.resume réutilise la session si elle vit encore).
    const arreter = garderRelie(gw, {
      ouvert: (reprise) => {
        if (!vivant) return;
        setConnecte(true);
        setErreur((e) => (e === MESSAGE_COUPURE ? null : e));
        const id = storedRef.current;
        if (reprise && id) void reprendreRef.current?.(id);
      },
      coupe: () => {
        if (!vivant) return;
        setConnecte(false);
        setErreur(MESSAGE_COUPURE);
      },
    });

    return () => {
      vivant = false;
      arreter();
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

  /** Messages that did not leave come back to the composer, so nothing typed is lost. */
  const rendreFile = useCallback(() => {
    const attente = fileRef.current;
    if (attente.length === 0) return;
    const textes = attente.map((m) => m.texte);
    setSaisie((s) => [...textes, s.trim()].filter(Boolean).join("\n\n"));
    const joints = attente.flatMap((m) => m.pieces ?? []);
    if (joints.length) setPieces((p) => [...joints, ...p]);
    setFile([]);
  }, []);

  const reprendre = useCallback(
    async (id: string) => {
      const gw = gwRef.current;
      if (!gw) return;
      setErreur(null);
      setApprobation(null);
      // Another conversation: what waited goes back to the composer. The same one (the automatic
      // resume after a reconnection) keeps its queue and the reply being written.
      if (id !== storedRef.current) {
        setReponse(null);
        rendreFile();
      }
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
    [profilRpc, rendreFile],
  );
  reprendreRef.current = reprendre;

  /**
   * Hands the joined files to the agent's session, right before the message: an image is attached
   * so that the agent sees it, any other file (PDF, Excel, video, audio…) is copied next to the
   * agent, which opens it with its tools. Returns the lines to add to the message.
   */
  const joindre = useCallback(
    async (sid: string, joints: PieceLocale[]): Promise<string[]> => {
      const gw = gwRef.current;
      if (!gw) throw new Error("non connecté");
      const lignes: string[] = [];
      for (const p of joints) {
        try {
          if (p.nature === "image") {
            const r = await gw.request<{ attached?: boolean; message?: string }>("image.attach_bytes", {
              session_id: sid,
              profile: profilRpc,
              content_base64: await lireBase64(p.fichier),
              filename: p.fichier.name,
            });
            if (r.attached === false) throw new Error(r.message || "refusé");
          } else {
            const r = await gw.request<{ attached?: boolean; message?: string; ref_text?: string }>("file.attach", {
              session_id: sid,
              profile: profilRpc,
              name: p.fichier.name,
              data_url: await lireDataUrl(p.fichier),
            });
            if (r.attached === false || !r.ref_text) throw new Error(r.message || "refusé");
            lignes.push(r.ref_text);
          }
        } catch (e) {
          throw new Error(`Le fichier « ${p.fichier.name} » n'a pas pu être joint : ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      return lignes;
    },
    [profilRpc],
  );

  /** Starts a turn with this text and these files (the agent must be idle). */
  const soumettre = useCallback(
    async (texte: string, deLaFile = false, joints: PieceLocale[] = []) => {
      const gw = gwRef.current;
      if (!gw) return;
      setErreur(null);
      setBulles((b) => [
        ...clore(b),
        { cle: `u${Date.now()}`, role: "user", texte, ...(joints.length ? { pieces: joints.map(versAffichage) } : {}) },
      ]);
      setOccupe(true);
      try {
        const sid = sessionRef.current ?? (await nouvelleSession());
        const refs = joints.length ? await joindre(sid, joints) : [];
        // Files alone: a short line names them, so that the message is never empty.
        const corps = texte || (joints.length ? `Fichiers joints : ${joints.map((p) => p.fichier.name).join(", ")}` : "");
        // `queued`: should the server still be closing the previous turn, it holds this message
        // for after it instead of treating it as a correction of the running turn.
        await gw.request("prompt.submit", {
          session_id: sid,
          profile: profilRpc,
          text: [corps, ...refs].join("\n"),
          surface: "dashboard",
          ...(deLaFile ? { queued: true } : {}),
        });
      } catch (e) {
        setOccupe(false);
        setErreur(e instanceof Error ? e.message : String(e));
        // Nothing is lost: the files come back to the composer.
        if (joints.length) setPieces((p) => [...joints, ...p]);
      }
    },
    [nouvelleSession, profilRpc, joindre],
  );

  /**
   * Sends the composer's text (or a given text). While the agent works, the message waits in
   * the queue and leaves when the agent finishes, like Claude Code: nothing is interrupted.
   */
  const envoyer = useCallback(
    async (texteForce?: string) => {
      const brut = (texteForce ?? saisie).trim();
      // The files joined in the composer leave with the composer's text (not with a forced text).
      const joints = texteForce === undefined ? pieces : [];
      if ((!brut && joints.length === 0) || !gwRef.current) return;
      let texte = brut;
      if (texteForce === undefined) {
        if (reponse && brut) texte = avecCitation(reponse.citation, brut);
        setSaisie("");
        setReponse(null);
        setPieces([]);
      }
      if (occupe) {
        setFile((f) => [...f, { cle: `q${Date.now()}`, texte, ...(joints.length ? { pieces: joints } : {}) }]);
        return;
      }
      await soumettre(texte, false, joints);
    },
    [saisie, reponse, occupe, soumettre, pieces],
  );

  const ajouterPieces = useCallback((fichiers: File[]) => {
    if (fichiers.length === 0) return;
    const nouvelles = preparerPieces(fichiers);
    setPieces((p) => [...p, ...nouvelles]);
    window.setTimeout(() => saisieRef.current?.focus(), 0);
  }, []);

  const retirerPiece = (cle: string) =>
    setPieces((p) => {
      libererPieces(p.filter((x) => x.cle === cle));
      return p.filter((x) => x.cle !== cle);
    });

  /** The voice call speaks to the agent directly: never through the queue. */
  const envoyerVocal = useCallback(
    async (texte: string) => {
      if (!occupe && texte.trim()) await soumettre(texte.trim());
    },
    [occupe, soumettre],
  );

  // The agent finished and messages wait: the first one leaves, the next on the following end.
  useEffect(() => {
    if (occupe || !connecte || approbation || file.length === 0) return;
    const [suivant, ...reste] = file;
    setFile(reste);
    void soumettre(suivant.texte, true, suivant.pieces ?? []);
  }, [occupe, connecte, approbation, file, soumettre]);

  const arreter = () => {
    const gw = gwRef.current;
    // Stop also means "wait": the queued messages go back to the composer instead of leaving.
    rendreFile();
    if (gw && sessionRef.current) void gw.request("session.interrupt", { session_id: sessionRef.current, profile: profilRpc });
  };

  const repondreA = (b: Bulle) => {
    setReponse({ citation: citationDe(b.texte) });
    window.setTimeout(() => saisieRef.current?.focus(), 0);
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
    setReponse(null);
    rendreFile();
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
                <span className="truncate text-[13px] text-foreground">{titreConversation(c)}</span>
                <span className="text-[11.5px] text-muted-foreground">{ilYa(c.last_active)}</span>
              </button>
              <MenuElement
                nature="conversation"
                nom={titreConversation(c)}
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
                  <div key={b.cle} className="group/message flex flex-col items-end gap-1.5">
                    {b.pieces && b.pieces.length > 0 && (
                      <div className="flex max-w-[80%] flex-wrap justify-end gap-1.5" aria-label="Fichiers joints">
                        {b.pieces.map((p, i) =>
                          p.apercu ? (
                            <img key={i} src={p.apercu} alt={p.nom} title={p.nom} className="max-h-48 max-w-[240px] rounded-xl border border-border object-cover" />
                          ) : (
                            <PucePiece key={i} piece={p} />
                          ),
                        )}
                      </div>
                    )}
                    {b.texte && (
                    <div className="max-w-[80%] rounded-2xl rounded-br-md bg-raised px-4 py-2.5 text-[14px] whitespace-pre-wrap text-foreground">
                      {(() => {
                        const { citation, corps } = separerCitation(b.texte);
                        return (
                          <>
                            {citation && (
                              <div className="mb-1.5 rounded-lg border-l-[3px] border-[var(--mb-accent)] bg-[var(--mb-card)] px-2.5 py-1.5 text-[12.5px] whitespace-normal">
                                <p className="font-medium" style={{ color: "var(--mb-accent-text)" }}>{nomAgent(agent, agents)}</p>
                                <p className="line-clamp-2 text-muted-foreground">{citation}</p>
                              </div>
                            )}
                            {corps}
                          </>
                        );
                      })()}
                    </div>
                    )}
                    {b.texte && <ActionsMessage texte={separerCitation(b.texte).corps} />}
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
                  <div key={b.cle} className="group/message flex gap-3">
                    {agents.find((x) => x.name === agent)?.photo ? (
                      <PhotoAgent agent={agent} nom={nomAgent(agent, agents)} photo taille={32} />
                    ) : (
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--mb-accent-soft)]">
                        <Sparkles className="h-4 w-4" style={{ color: "var(--mb-accent-text)" }} />
                      </span>
                    )}
                    <div className="min-w-0 flex-1 pt-1 text-[14px]">
                      <Markdown content={b.texte} streaming={b.enCours} />
                      {!b.enCours && b.texte && <ActionsMessage texte={b.texte} repondre={() => repondreA(b)} />}
                    </div>
                  </div>
                ),
              )}
              {/* One "working" line while the turn runs (except while its text streams): it goes away with the turn. */}
              {occupe && !(bulles[bulles.length - 1]?.role === "assistant" && bulles[bulles.length - 1]?.enCours) && (
                <div className="flex items-center gap-3 pl-1 text-sm text-muted-foreground" role="status">
                  <Loader2 className="h-4 w-4 animate-spin" style={{ color: "var(--mb-accent-text)" }} />
                  {bulles[bulles.length - 1]?.role === "user" ? "L'agent réfléchit…" : "L'agent travaille…"}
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
              envoyer={envoyerVocal}
              occupe={occupe}
              reponses={derniereReponse}
              interrompreAgent={arreter}
              raccrocher={() => setAppel(false)}
            />
          ) : (
          <div
            className={cn(
              "rounded-2xl border border-border bg-card p-3 shadow-sm focus-within:border-[var(--mb-accent)]",
              depot && "border-[var(--mb-accent)] bg-[var(--mb-accent-soft)]",
            )}
            // Files dropped on the composer are joined to the message.
            onDragOver={(e) => {
              if (!connecte || !Array.from(e.dataTransfer.types).includes("Files")) return;
              e.preventDefault();
              setDepot(true);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDepot(false);
            }}
            onDrop={(e) => {
              setDepot(false);
              const fichiers = fichiersDe(e.dataTransfer);
              if (!connecte || fichiers.length === 0) return;
              e.preventDefault();
              ajouterPieces(fichiers);
            }}
          >
            {/* Queue: what was typed while the agent works, sent in order when it finishes. */}
            {file.length > 0 && (
              <div className="mb-2 flex flex-col gap-1" aria-label="Messages en attente">
                <p className="flex items-center gap-1.5 px-1 text-[11.5px] text-muted-foreground">
                  <Clock className="h-3 w-3" />
                  {file.length === 1 ? "1 message en attente" : `${file.length} messages en attente`} · envoyé{file.length > 1 ? "s un par un" : ""} dès que l'agent a fini
                </p>
                {file.map((m) => (
                  <div key={m.cle} className="flex items-start gap-2 rounded-lg bg-raised px-3 py-1.5">
                    <p className="min-w-0 flex-1 truncate text-[13px] text-foreground" title={separerCitation(m.texte).corps}>
                      {separerCitation(m.texte).citation && <Reply className="mr-1 inline h-3 w-3 text-muted-foreground" />}
                      {separerCitation(m.texte).corps}
                      {m.pieces?.length ? (
                        <span className="ml-1.5 text-muted-foreground">
                          · {m.pieces.length === 1 ? m.pieces[0].fichier.name : `${m.pieces.length} fichiers`}
                        </span>
                      ) : null}
                    </p>
                    <button
                      type="button"
                      onClick={() => setFile((f) => f.filter((x) => x.cle !== m.cle))}
                      aria-label="Retirer ce message de la file"
                      title="Retirer de la file"
                      className="rounded-md p-0.5 text-muted-foreground hover:bg-card hover:text-foreground"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {/* Replying to one of the agent's messages, like in the groups: its quote above the text. */}
            {reponse && (
              <div className="mb-2 flex items-start gap-2 rounded-lg border-l-[3px] border-[var(--mb-accent)] bg-raised px-3 py-2">
                <Reply className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: "var(--mb-accent-text)" }} />
                <div className="min-w-0 flex-1 text-[12.5px]">
                  <p className="font-medium" style={{ color: "var(--mb-accent-text)" }}>Réponse à {nomAgent(agent, agents)}</p>
                  <p className="line-clamp-2 text-muted-foreground">{reponse.citation}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setReponse(null)}
                  aria-label="Annuler la réponse"
                  className="rounded-md p-1 text-muted-foreground hover:bg-card hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
            {/* Files joined to the message: thumbnail or icon, removable until it leaves. */}
            {pieces.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-1.5" aria-label="Fichiers joints">
                {pieces.map((p) => (
                  <PucePiece key={p.cle} piece={versAffichage(p)} retirer={() => retirerPiece(p.cle)} />
                ))}
              </div>
            )}
            <textarea
              ref={saisieRef}
              value={saisie}
              onChange={(e) => setSaisie(e.target.value)}
              onPaste={(e) => {
                // A copied screenshot or file is joined instead of pasted as text.
                const fichiers = fichiersDe(e.clipboardData);
                if (fichiers.length === 0) return;
                e.preventDefault();
                ajouterPieces(fichiers);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void envoyer();
                }
              }}
              rows={2}
              disabled={!connecte}
              placeholder={
                !connecte
                  ? "Connexion à l'agent…"
                  : occupe
                    ? "L'agent travaille : écrivez la suite, elle partira dès qu'il a fini…"
                    : "Écrivez à l'agent… (Entrée pour envoyer, Maj+Entrée pour aller à la ligne)"
              }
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
              <BoutonJoindre ajouter={ajouterPieces} desactive={!connecte} />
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
              {occupe && (
                <button
                  type="button"
                  onClick={arreter}
                  aria-label="Arrêter"
                  title={file.length ? "Arrêter (les messages en attente reviennent dans la saisie)" : "Arrêter"}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-raised text-foreground"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                </button>
              )}
              {/* While the agent works, sending puts the message in the queue (shown when there is text). */}
              {(!occupe || saisie.trim() || pieces.length > 0) && (
                <button
                  type="button"
                  onClick={() => void envoyer()}
                  disabled={(!saisie.trim() && pieces.length === 0) || !connecte}
                  aria-label={occupe ? "Mettre en attente" : "Envoyer"}
                  title={occupe ? "Envoyer dès que l'agent a fini" : "Envoyer"}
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
