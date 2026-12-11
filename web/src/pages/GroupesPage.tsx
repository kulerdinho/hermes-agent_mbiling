/**
 * Mbiling « Groupes »: rooms where several agents discuss a subject together (bot rooms).
 * Same shape as the Discussion page: the room list on the left (with « + » to create one),
 * the room's thread in the middle, a plain composer at the bottom (the agents are chosen
 * when the room is created, so no model/agent/terminal picker here).
 * Speaks the gateway's hosted-room JSON-RPC (groups.list / create / context / log / send /
 * state) over /api/ws, like the Desktop's bot rooms; the thread is refreshed by polling the
 * room log from the last seen sequence number.
 * The composer has the same voice tools as the Discussion page: dictation, and a voice call in
 * which each agent's answer is read aloud as it comes, in that agent's voice.
 * Files (photo, image, PDF, Excel, video, audio…) are joined with the paperclip, a paste or a
 * drop: each one is uploaded to the room at once (groups.attachment.upload) and leaves with the
 * message; the agents receive them, and anyone in the room can download them back.
 */
import { Archive, ArrowLeft, ArrowUp, AudioLines, Loader2, Plus, Reply, UsersRound, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Markdown } from "@/components/Markdown";
import { ActionsMessage, citationDe } from "@/components/mbiling/ActionsMessage";
import { AppelVocal, type Reponse as ReponseAppel } from "@/components/mbiling/AppelVocal";
import { BoutonDictee } from "@/components/mbiling/BoutonDictee";
import { MenuElement } from "@/components/mbiling/MenuElement";
import { BoutonJoindre, PucePiece, fichiersDe } from "@/components/mbiling/PiecesJointes";
import { RechercheListe, correspond } from "@/components/mbiling/RechercheListe";
import { api } from "@/lib/api";
import type { ProfileInfo } from "@/lib/api";
import { GatewayClient } from "@/lib/gatewayClient";
import { ilYa } from "@/lib/mbiling-activite";
import { enregistrer, lireBase64, naturePiece, versBlob, type NaturePiece } from "@/lib/mbiling-pieces-jointes";
import { voixDisponible } from "@/lib/mbiling-voix";
import { cn } from "@/lib/utils";

interface Membre {
  member_id?: string | null;
  profile?: string | null;
  handle?: string | null;
  display_name?: string | null;
}

interface Salon {
  room_id: string;
  name: string;
  members: Membre[];
  updated_at: number;
  archived_at?: number | null;
}

interface Evenement {
  seq: number;
  event_id: string;
  kind: string;
  actor: { kind: string; id: string; profile?: string | null; display_name?: string | null };
  payload: Record<string, unknown>;
  created_at: number;
}

/** The user's own voice settings (speech recognition, listening thresholds): the main agent's. */
const PROFIL_VOIX = "default";

const COULEURS = ["#e3ad6a", "#60a5fa", "#34d399", "#c084fc", "#f472b6", "#2dd4bf", "#fb923c"];
const INTERVALLE_MS = 1500;

const uuid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

function nomAgent(profil: string | null | undefined, agents: ProfileInfo[]): string {
  if (!profil) return "Agent";
  if (profil === "default") return "Agent principal";
  return agents.find((a) => a.name === profil)?.display_name || profil;
}

/** Text carried by a room event, whatever its kind (user message, agent reply…). */
function texteEvenement(e: Evenement): string {
  const p = e.payload ?? {};
  for (const cle of ["text", "content", "message", "body"]) {
    const v = p[cle];
    if (typeof v === "string" && v.trim()) return v;
  }
  return "";
}

/** A file of a room message, as the room records it. */
interface Joint {
  attachment_id: string;
  kind: NaturePiece;
  name: string;
  mime: string;
  size: number;
}

/** A file joined in the composer: uploading, ready (its room record), or refused. */
interface PieceGroupe {
  cle: string;
  nom: string;
  nature: NaturePiece;
  mime: string;
  taille: number;
  apercu?: string;
  joint?: Joint;
  erreur?: string;
}

function jointsDe(e: Evenement): Joint[] {
  const a = e.payload?.attachments;
  return Array.isArray(a) ? (a as Joint[]).filter((x) => x && typeof x.attachment_id === "string") : [];
}

/** Same message (a local echo and its room event): same text and same files. */
const signature = (e: Evenement) => `${texteEvenement(e)}\u0000${jointsDe(e).map((j) => j.attachment_id).join(",")}`;

interface Activite {
  member_id: string;
  status: string;
  thread_id?: string | null;
}

/**
 * Members that have picked up a user message (the « 👀 » of Buzz): any room event tied to it
 * (reply, settled turn, silent pass), plus the driver's live activity on its thread.
 */
function vusPar(message: Evenement, evenements: Evenement[], activite: Activite[]): string[] {
  const ids = new Set<string>();
  for (const e of evenements) {
    const p = e.payload ?? {};
    if (p.discussion_event_id === message.event_id && typeof p.member_id === "string") ids.add(p.member_id);
  }
  const fil = message.payload?.thread_id;
  for (const a of activite) if (fil && a.thread_id === fil) ids.add(a.member_id);
  return [...ids];
}

interface Reponse {
  membre: Membre;
  nom: string;
  citation: string;
  fil?: string;
}

const estHumain = (e: Evenement) => ["user", "human", "viewer", "owner"].includes(e.actor?.kind);

function CreationGroupe({
  agents,
  fermer,
  creer,
}: {
  agents: ProfileInfo[];
  fermer: () => void;
  creer: (nom: string, sujet: string, profils: string[]) => Promise<void>;
}) {
  const [nom, setNom] = useState("");
  const [sujet, setSujet] = useState("");
  const [choisis, setChoisis] = useState<string[]>([]);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const valide = nom.trim() && choisis.length >= 2;

  const basculer = (p: string) => setChoisis((c) => (c.includes(p) ? c.filter((x) => x !== p) : [...c, p]));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="Nouveau groupe">
      <div className="mb-panel w-full max-w-lg p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[16px] font-semibold text-foreground">Nouveau groupe</h2>
          <button type="button" onClick={fermer} aria-label="Fermer" className="rounded-lg p-1.5 text-muted-foreground hover:bg-raised">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5 text-[13px] font-medium text-foreground">
            Nom du groupe
            <input value={nom} onChange={(e) => setNom(e.target.value)} placeholder="Ex. Stratégie commerciale" className="h-10 border px-3" />
          </label>
          <label className="flex flex-col gap-1.5 text-[13px] font-medium text-foreground">
            Sujet de discussion
            <textarea
              value={sujet}
              onChange={(e) => setSujet(e.target.value)}
              rows={3}
              placeholder="Ex. Comparez trois façons de trouver de nouveaux clients et proposez la meilleure."
              className="resize-none border px-3 py-2"
            />
          </label>
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium text-foreground">Agents participants (au moins deux)</span>
            <div className="flex flex-col gap-1.5">
              {agents.map((a, i) => {
                const coche = choisis.includes(a.name);
                return (
                  <button
                    key={a.name}
                    type="button"
                    onClick={() => basculer(a.name)}
                    aria-pressed={coche}
                    className={cn(
                      "flex items-center gap-3 rounded-xl border px-3 py-2 text-left transition-colors",
                      coche ? "border-[var(--mb-accent)] bg-raised" : "border-border hover:bg-raised",
                    )}
                  >
                    <span
                      className="flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-semibold text-[#1f160b]"
                      style={{ background: COULEURS[i % COULEURS.length] }}
                    >
                      {nomAgent(a.name, agents).slice(0, 1).toUpperCase()}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[13px] font-medium text-foreground">{nomAgent(a.name, agents)}</span>
                      {a.model && <span className="truncate text-xs text-muted-foreground">{a.model.split("/").pop()}</span>}
                    </span>
                    <span
                      className={cn("h-4 w-4 rounded-md border", coche ? "border-transparent" : "border-border")}
                      style={coche ? { background: "var(--mb-accent)" } : undefined}
                    />
                  </button>
                );
              })}
              {agents.length < 2 && (
                <p className="text-xs text-muted-foreground">Il faut au moins deux agents. Créez-en un dans la page Agents.</p>
              )}
            </div>
          </div>
          {erreur && <p className="text-sm" style={{ color: "var(--mb-danger)" }}>{erreur}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="mb-btn-ghost" onClick={fermer}>
              Annuler
            </button>
            <button
              type="button"
              className="mb-btn-accent disabled:opacity-40"
              disabled={!valide || envoi}
              onClick={async () => {
                setEnvoi(true);
                setErreur(null);
                try {
                  await creer(nom.trim(), sujet.trim(), choisis);
                } catch (e) {
                  setErreur(`Le groupe n'a pas pu être créé : ${e instanceof Error ? e.message : String(e)}`);
                  setEnvoi(false);
                }
              }}
            >
              {envoi && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Créer le groupe
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function GroupesPage() {
  const gwRef = useRef<GatewayClient | null>(null);
  const [connecte, setConnecte] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [salons, setSalons] = useState<Salon[]>([]);
  const [agents, setAgents] = useState<ProfileInfo[]>([]);
  const [choisi, setChoisi] = useState<string | null>(null);
  const [sujet, setSujet] = useState("");
  const [activite, setActivite] = useState<Activite[]>([]);
  const enCours = activite.filter((a) => a.status === "running").map((a) => a.member_id);
  const lireMaintenant = useRef<() => void>(() => undefined);
  const [evenements, setEvenements] = useState<Evenement[]>([]);
  const [saisie, setSaisie] = useState("");
  const [creation, setCreation] = useState(false);
  const [filtre, setFiltre] = useState("");
  // The list shows the archived groups instead of the current ones.
  const [vueArchives, setVueArchives] = useState(false);
  const [reponse, setReponse] = useState<Reponse | null>(null);
  // Voice call in progress: the composer is replaced by the call bar.
  const [appel, setAppel] = useState(false);
  const voix = useMemo(voixDisponible, []);
  // Files joined to the message being written (uploaded to the room as soon as they are chosen).
  const [pieces, setPieces] = useState<PieceGroupe[]>([]);
  const [depot, setDepot] = useState(false);
  // Thumbnails of the room's images, by file id (loaded once, kept while the page lives).
  const [apercus, setApercus] = useState<Record<string, string>>({});
  const apercusDemandes = useRef(new Set<string>());
  const saisieRef = useRef<HTMLTextAreaElement>(null);
  const curseur = useRef(0);
  const finRef = useRef<HTMLDivElement>(null);

  const requete = useCallback(async <T,>(methode: string, params: Record<string, unknown>) => {
    const gw = gwRef.current;
    if (!gw) throw new Error("non connecté");
    // The socket drops when the server restarts: reconnect (new ticket) before the request.
    if (gw.connectionState !== "open") await gw.connect();
    return gw.request<T>(methode, params);
  }, []);

  const chargerSalons = useCallback(async () => {
    try {
      const r = await requete<{ rooms: Salon[] }>("groups.list", { limit: 100, archived: vueArchives ? "only" : "exclude" });
      setSalons(r.rooms ?? []);
    } catch (e) {
      setErreur(`Les groupes n'ont pas pu être chargés : ${e instanceof Error ? e.message : String(e)}`);
    }
  }, [requete, vueArchives]);

  useEffect(() => {
    const gw = new GatewayClient();
    gwRef.current = gw;
    let vivant = true;
    gw.connect()
      .then(() => vivant && setConnecte(true))
      .catch((e: unknown) => vivant && setErreur(e instanceof Error ? e.message : String(e)));
    api
      .getProfiles()
      .then((r) => vivant && setAgents(r.profiles))
      .catch(() => undefined);
    return () => {
      vivant = false;
      gw.close();
      gwRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (connecte) void chargerSalons();
  }, [connecte, chargerSalons]);

  // The selected room: its subject, then its log (polled from the last sequence number).
  useEffect(() => {
    if (!connecte || !choisi) return;
    let vivant = true;
    curseur.current = 0;
    setEvenements([]);
    setActivite([]);
    setReponse(null);
    setSujet("");
    setAppel(false);
    setPieces([]);
    requete<{ context?: { purpose?: string } | null }>("groups.state", { room_id: choisi })
      .then((s) => vivant && setSujet(s.context?.purpose ?? ""))
      .catch(() => undefined);
    const lire = async () => {
      // Who is writing right now (the room driver's live activity).
      requete<{ driver_status?: { member_activity?: Activite[] } }>("groups.state", { room_id: choisi })
        .then((s) => {
          if (!vivant) return;
          const a = s.driver_status?.member_activity ?? [];
          setActivite((avant) => (JSON.stringify(avant) === JSON.stringify(a) ? avant : a));
        })
        .catch(() => undefined);
      try {
        let encore = true;
        while (encore && vivant) {
          const r = await requete<{ events: Evenement[]; has_more: boolean; latest_seq: number }>("groups.log", {
            room_id: choisi,
            since_seq: curseur.current,
            limit: 100,
          });
          if (!vivant) return;
          if (r.events?.length) {
            curseur.current = Math.max(curseur.current, ...r.events.map((e) => e.seq));
            setEvenements((anciens) => {
              const nouveaux = r.events.filter((e) => !anciens.some((a) => a.seq === e.seq));
              // A real event replaces its local echo (same text, sent from here).
              const restants = anciens.filter(
                (a) => a.seq > 0 || !nouveaux.some((n) => estHumain(n) && signature(n) === signature(a)),
              );
              return [...restants, ...nouveaux];
            });
          }
          encore = Boolean(r.has_more);
        }
        setErreur((avant) => (avant?.startsWith("Le fil du groupe") ? null : avant));
      } catch (e) {
        if (vivant) setErreur("Le fil du groupe n'a pas pu être lu : connexion au serveur perdue, nouvelle tentative…");
      }
    };
    lireMaintenant.current = () => void lire();
    void lire();
    const minuteur = window.setInterval(() => void lire(), INTERVALLE_MS);
    return () => {
      vivant = false;
      window.clearInterval(minuteur);
    };
  }, [connecte, choisi, requete]);

  useEffect(() => {
    finRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [evenements, enCours.join()]);

  const creer = async (nom: string, sujetGroupe: string, profils: string[]) => {
    const membres = profils.map((p) => ({ member_id: p, profile: p, handle: p, target: { kind: "local", profile: p } }));
    const r = await requete<{ room: Salon }>("groups.create", { room_id: uuid(), name: nom, members: membres });
    if (sujetGroupe) {
      await requete("groups.context", {
        room_id: r.room.room_id,
        event_id: uuid(),
        purpose: sujetGroupe,
        notes: "",
        routing: "everyone",
      });
    }
    setCreation(false);
    await chargerSalons();
    setChoisi(r.room.room_id);
  };

  // The « … » menu of a row. Archiving or deleting the open group closes it (it leaves this list).
  const actionsSalon = (s: Salon) => ({
    renommer: async (nom: string) => {
      await requete("groups.rename", { room_id: s.room_id, event_id: uuid(), name: nom });
      await chargerSalons();
    },
    archiver: async (archive: boolean) => {
      await requete("groups.archive", { room_id: s.room_id, archived: archive });
      if (choisi === s.room_id) setChoisi(null);
      await chargerSalons();
    },
    supprimer: async () => {
      await requete("groups.disband", { room_id: s.room_id });
      if (choisi === s.room_id) setChoisi(null);
      await chargerSalons();
    },
  });

  /** Post one user message to the open group; false when it could not be sent. */
  const envoyerTexte = async (texte: string, joints: Joint[] = []): Promise<boolean> => {
    if ((!texte && joints.length === 0) || !choisi) return false;
    const id = uuid();
    // A reply continues the answered message's thread; the @handle in the text targets the agent.
    const fil = reponse?.fil ?? id;
    setReponse(null);
    // Local echo: the message shows at once, the room log replaces it when it comes back.
    const echo: Evenement = {
      seq: -Date.now(),
      event_id: `local:${id}`,
      kind: "message.user",
      actor: { kind: "user", id: "local" },
      payload: { text: texte, thread_id: fil, ...(joints.length ? { attachments: joints } : {}) },
      created_at: Date.now() / 1000,
    };
    setEvenements((anciens) => [...anciens, echo]);
    try {
      await requete("groups.send", {
        room_id: choisi,
        event_id: id,
        payload: { text: texte, thread_id: fil, ...(joints.length ? { attachments: joints } : {}) },
      });
      lireMaintenant.current();
      return true;
    } catch (e) {
      setEvenements((anciens) => anciens.filter((a) => a.seq !== echo.seq));
      setErreur(`Le message n'a pas pu être envoyé : ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
  };

  const envoiPieces = pieces.some((p) => !p.joint && !p.erreur);
  const prets = pieces.filter((p) => p.joint);

  const envoyer = async () => {
    const texte = saisie.trim();
    if ((!texte && prets.length === 0) || !choisi || envoiPieces) return;
    const joints = prets.map((p) => p.joint!);
    const gardees = pieces;
    setSaisie("");
    setPieces([]);
    if (!(await envoyerTexte(texte, joints))) {
      setSaisie(texte);
      setPieces(gardees);
    }
  };

  /** Uploads each chosen file to the open room; it can leave with the message once uploaded. */
  const ajouterPieces = (fichiers: File[]) => {
    const salonId = choisi;
    if (!salonId || fichiers.length === 0) return;
    const nouvelles = fichiers.map((f, i): PieceGroupe & { fichier: File } => {
      const nature = naturePiece(f);
      return {
        cle: `pj${Date.now()}-${i}`,
        nom: f.name,
        nature,
        mime: f.type || "application/octet-stream",
        taille: f.size,
        apercu: nature === "image" ? URL.createObjectURL(f) : undefined,
        fichier: f,
      };
    });
    setPieces((p) => [...p, ...nouvelles.map(({ fichier: _f, ...piece }) => piece)]);
    window.setTimeout(() => saisieRef.current?.focus(), 0);
    void (async () => {
      for (const n of nouvelles) {
        try {
          const r = await requete<Joint>("groups.attachment.upload", {
            room_id: salonId,
            upload_id: uuid(),
            kind: n.nature,
            name: n.nom,
            mime: n.mime,
            data_base64: await lireBase64(n.fichier),
          });
          // The receipt has storage details; the message carries only the file's record.
          const joint: Joint = { attachment_id: r.attachment_id, kind: r.kind, name: r.name, mime: r.mime, size: r.size };
          if (n.apercu) {
            apercusDemandes.current.add(joint.attachment_id);
            setApercus((a) => ({ ...a, [joint.attachment_id]: n.apercu! }));
          }
          setPieces((p) => p.map((x) => (x.cle === n.cle ? { ...x, joint } : x)));
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          setPieces((p) => p.map((x) => (x.cle === n.cle ? { ...x, erreur: message } : x)));
          setErreur(`Le fichier « ${n.nom} » n'a pas pu être joint : ${message}`);
        }
      }
    })();
  };

  /** Reads one file of a room message back from the room. */
  const lireJoint = useCallback(
    async (e: Evenement, j: Joint) => {
      if (!choisi) throw new Error("aucun groupe");
      const r = await requete<{ data_base64: string; name?: string; mime?: string }>("groups.attachment.download", {
        room_id: choisi,
        event_id: e.event_id,
        attachment_id: j.attachment_id,
      });
      return { base64: r.data_base64, nom: r.name || j.name, mime: r.mime || j.mime };
    },
    [choisi, requete],
  );

  const telecharger = (e: Evenement, j: Joint) => {
    lireJoint(e, j)
      .then((f) => enregistrer(f.base64, f.nom, f.mime))
      .catch((err: unknown) =>
        setErreur(`« ${j.name} » n'a pas pu être téléchargé : ${err instanceof Error ? err.message : String(err)}`),
      );
  };

  const ajouterDictee = (texte: string) => {
    setSaisie((s) => (s.trim() ? `${s.trimEnd()} ${texte}` : texte));
    saisieRef.current?.focus();
  };

  const arreterGroupe = () => {
    if (!choisi) return;
    requete("groups.stop", { room_id: choisi }).catch((e: unknown) =>
      setErreur(`Le groupe n'a pas pu être arrêté : ${e instanceof Error ? e.message : String(e)}`),
    );
  };

  // The agents are on the latest user message until the room marks its discussion settled or
  // bounded (room.activity), or a stop is requested after it; a message still being sent counts.
  const discussionEnCours = useMemo(() => {
    if (evenements.some((e) => e.seq < 0)) return true;
    const derniere = [...evenements].reverse().find((e) => e.kind === "message.user");
    if (!derniere) return false;
    return !evenements.some(
      (e) =>
        (e.kind === "room.activity" && e.payload?.discussion_event_id === derniere.event_id) ||
        (e.kind === "room.stop_requested" && e.seq > derniere.seq),
    );
  }, [evenements]);
  const occupe = discussionEnCours || enCours.length > 0;

  // What the call reads aloud: each agent message, introduced by its author, in its author's voice.
  const reponsesAppel = useMemo<ReponseAppel[]>(
    () =>
      evenements
        .filter((e) => e.seq > 0 && e.kind === "message.member" && texteEvenement(e) && texteEvenement(e).trim() !== "(pass)")
        .map((e) => {
          const nom = e.actor.display_name || nomAgent(e.actor.profile || e.actor.id, agents);
          return { cle: e.event_id, texte: `${nom}. ${texteEvenement(e)}`, profil: e.actor.profile || undefined, nom };
        }),
    [evenements, agents],
  );

  const salon = salons.find((s) => s.room_id === choisi);

  const repondreA = (e: Evenement) => {
    const membre = salon?.members.find((m) => m.member_id === (e.actor.id || e.actor.profile));
    if (!membre) return;
    const fil = typeof e.payload?.thread_id === "string" ? e.payload.thread_id : undefined;
    setReponse({ membre, nom: membre.display_name || nomAgent(membre.profile, agents), citation: citationDe(texteEvenement(e)), fil });
    const tag = `@${membre.handle || membre.member_id}`;
    setSaisie((t) => (t.trimStart().startsWith(tag) ? t : `${tag} ${t.trimStart()}`));
    window.setTimeout(() => saisieRef.current?.focus(), 0);
  };

  // « @… » being typed at the end of the composer: suggest the room's agents.
  const debutMention = /(^|\s)@([\w.-]*)$/.exec(saisie);
  const suggestions = debutMention
    ? (salon?.members ?? []).filter((m) =>
        `${m.handle ?? ""} ${m.display_name ?? ""} ${nomAgent(m.profile, agents)}`
          .toLowerCase()
          .includes(debutMention[2].toLowerCase()),
      )
    : [];
  const mentionner = (m: Membre) => {
    setSaisie((t) => t.replace(/@([\w.-]*)$/, `@${m.handle || m.member_id} `));
    saisieRef.current?.focus();
  };

  /** The agent message a user reply answers: same thread, written before it by the @-named agent. */
  const citationReponse = (e: Evenement): { nom: string; citation: string } | null => {
    const m = /^@([\w.-]+)/.exec(texteEvenement(e));
    const fil = e.payload?.thread_id;
    if (!m || !fil || !salon) return null;
    const membre = salon.members.find((x) => (x.handle || x.member_id) === m[1]);
    if (!membre) return null;
    const avant = evenements.filter(
      (x) =>
        !estHumain(x) &&
        x.payload?.thread_id === fil &&
        x.actor.id === membre.member_id &&
        (e.seq < 0 || x.seq < e.seq) &&
        texteEvenement(x),
    );
    const cible = avant[avant.length - 1];
    return cible ? { nom: membre.display_name || nomAgent(membre.profile, agents), citation: citationDe(texteEvenement(cible)) } : null;
  };
  const couleurDe = useMemo(() => {
    const m = new Map<string, string>();
    (salon?.members ?? []).forEach((mb, i) => m.set(mb.profile || mb.member_id || String(i), COULEURS[i % COULEURS.length]));
    return m;
  }, [salon]);
  const messages = evenements.filter((e) => texteEvenement(e) || jointsDe(e).length > 0);

  // The images of the room's messages show as thumbnails: each one is read once from the room.
  useEffect(() => {
    for (const e of evenements) {
      if (e.seq <= 0) continue;
      for (const j of jointsDe(e)) {
        if (j.kind !== "image" || apercusDemandes.current.has(j.attachment_id)) continue;
        apercusDemandes.current.add(j.attachment_id);
        lireJoint(e, j)
          .then((f) => setApercus((a) => ({ ...a, [j.attachment_id]: URL.createObjectURL(versBlob(f.base64, f.mime)) })))
          .catch(() => apercusDemandes.current.delete(j.attachment_id));
      }
    }
  }, [evenements, lireJoint]);

  /** The files of a message: images as thumbnails, the others as chips; all downloadable. */
  const fichiersMessage = (e: Evenement, aDroite: boolean) => {
    const joints = jointsDe(e);
    if (joints.length === 0) return null;
    return (
      <div className={cn("flex max-w-[80%] flex-wrap gap-1.5", aDroite && "justify-end")} aria-label="Fichiers joints">
        {joints.map((j) => {
          const apercu = apercus[j.attachment_id];
          return apercu ? (
            <button
              key={j.attachment_id}
              type="button"
              onClick={() => e.seq > 0 && telecharger(e, j)}
              title={`${j.name} — télécharger`}
              className="overflow-hidden rounded-xl border border-border"
            >
              <img src={apercu} alt={j.name} className="max-h-48 max-w-[240px] object-cover" />
            </button>
          ) : (
            <PucePiece
              key={j.attachment_id}
              piece={{ nom: j.name, nature: j.kind, mime: j.mime, taille: j.size }}
              telecharger={e.seq > 0 ? () => telecharger(e, j) : undefined}
            />
          );
        })}
      </div>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 gap-4 pb-3">
      {/* Groupes */}
      <aside className="mb-card hidden w-72 shrink-0 flex-col p-3 lg:flex">
        <div className="mb-2 flex items-center justify-between px-1">
          <span className="text-[13.5px] font-semibold">{vueArchives ? "Groupes archivés" : "Groupes"}</span>
          <button
            type="button"
            onClick={() => setCreation(true)}
            disabled={!connecte}
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-raised hover:text-foreground disabled:opacity-40"
            aria-label="Nouveau groupe"
            title="Nouveau groupe"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>
        <RechercheListe valeur={filtre} changer={setFiltre} placeholder="Rechercher un groupe…" />
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {salons
            .filter((s) => correspond(`${s.name} ${s.members.map((m) => m.display_name || nomAgent(m.profile, agents)).join(" ")}`, filtre))
            .map((s) => (
            <li
              key={s.room_id}
              className={cn(
                "group/ligne flex items-center gap-1 rounded-lg pr-1 transition-colors hover:bg-raised",
                choisi === s.room_id && "bg-raised",
              )}
            >
              <button type="button" onClick={() => setChoisi(s.room_id)} className="flex min-w-0 flex-1 flex-col px-2 py-2 text-left">
                <span className="truncate text-[13px] text-foreground">{s.name}</span>
                <span className="text-[11.5px] text-muted-foreground">
                  {s.members.length} agents · {ilYa(s.updated_at)}
                </span>
              </button>
              <MenuElement
                nature="groupe"
                nom={s.name}
                archive={vueArchives}
                className="opacity-0 group-hover/ligne:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 [@media(hover:none)]:opacity-100"
                {...actionsSalon(s)}
              />
            </li>
          ))}
          {filtre && salons.length > 0 && !salons.some((s) => correspond(`${s.name} ${s.members.map((m) => m.display_name || nomAgent(m.profile, agents)).join(" ")}`, filtre)) && (
            <li className="px-2 py-3 text-sm text-muted-foreground">Aucun groupe ne correspond.</li>
          )}
          {connecte && salons.length === 0 && (
            <li className="px-2 py-3 text-sm text-muted-foreground">
              {vueArchives ? "Aucun groupe archivé." : "Aucun groupe. Créez-en un avec le bouton « + »."}
            </li>
          )}
        </ul>
        <button
          type="button"
          onClick={() => {
            setVueArchives((v) => !v);
            setChoisi(null);
          }}
          className="mt-2 flex items-center gap-2 rounded-lg px-2 py-2 text-[12.5px] text-muted-foreground transition-colors hover:bg-raised hover:text-foreground"
        >
          {vueArchives ? <ArrowLeft className="h-3.5 w-3.5" /> : <Archive className="h-3.5 w-3.5" />}
          {vueArchives ? "Retour aux groupes" : "Groupes archivés"}
        </button>
      </aside>

      {/* Fil du groupe */}
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        {!salon ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--mb-accent-soft)]">
              <UsersRound className="h-6 w-6" style={{ color: "var(--mb-accent-text)" }} />
            </span>
            <p className="text-[17px] font-semibold text-foreground">Faites discuter vos agents</p>
            <p className="max-w-md text-sm text-muted-foreground">
              Un groupe réunit plusieurs agents autour d'un sujet : ils en débattent entre eux, et vous pouvez intervenir à tout moment.
            </p>
            <button type="button" className="mb-btn-accent mt-1" onClick={() => setCreation(true)} disabled={!connecte}>
              <Plus className="h-4 w-4" /> Nouveau groupe
            </button>
          </div>
        ) : (
          <>
            <div className="mx-auto w-full max-w-[760px] border-b border-border pb-3">
              <p className="text-[15px] font-semibold text-foreground">{salon.name}</p>
              {sujet && <p className="mt-0.5 text-sm text-muted-foreground">Sujet : {sujet}</p>}
              <div className="mt-2 flex flex-wrap gap-1.5">
                {salon.members.map((m, i) => (
                  <span key={m.member_id ?? i} className="mb-chip">
                    <span className="mb-dot" style={{ background: COULEURS[i % COULEURS.length] }} />
                    {m.display_name || nomAgent(m.profile, agents)}
                  </span>
                ))}
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-1">
              <div className="mx-auto flex max-w-[760px] flex-col gap-4 py-4">
                {messages.length === 0 && (
                  <p className="py-8 text-center text-sm text-muted-foreground">
                    Lancez la discussion : écrivez un premier message, les agents se répondront.
                  </p>
                )}
                {messages.map((e) => {
                  if (estHumain(e)) {
                    const vus = e.seq > 0 ? vusPar(e, evenements, activite) : [];
                    const noms = vus.map((id) => nomAgent(salon.members.find((m) => m.member_id === id)?.profile ?? id, agents));
                    return (
                      <div key={e.seq} className="group/message flex flex-col items-end gap-1">
                        {fichiersMessage(e, true)}
                        {texteEvenement(e) && (
                        <div
                          className={cn(
                            "max-w-[80%] rounded-2xl rounded-br-md bg-raised px-4 py-2.5 text-[14px] whitespace-pre-wrap text-foreground",
                            e.seq < 0 && "opacity-70",
                          )}
                        >
                          {(() => {
                            const c = citationReponse(e);
                            return c ? (
                              <div className="mb-1.5 rounded-lg border-l-[3px] border-[var(--mb-accent)] bg-[var(--mb-card)] px-2.5 py-1.5 text-[12.5px] whitespace-normal">
                                <p className="font-medium" style={{ color: "var(--mb-accent-text)" }}>{c.nom}</p>
                                <p className="line-clamp-2 text-muted-foreground">{c.citation}</p>
                              </div>
                            ) : null;
                          })()}
                          {texteEvenement(e)}
                        </div>
                        )}
                        {e.seq > 0 && texteEvenement(e) && <ActionsMessage texte={texteEvenement(e)} />}
                        {e.seq < 0 ? (
                          <span className="text-[11px] text-muted-foreground">Envoi…</span>
                        ) : vus.length > 0 ? (
                          <span
                            className="flex items-center gap-1 rounded-full border border-border bg-card px-1.5 py-0.5 text-[11px] text-muted-foreground"
                            title={`Vu par ${noms.join(", ")}`}
                          >
                            <span aria-hidden>👀</span>
                            <span className="flex -space-x-1">
                              {vus.map((id) => {
                                const profil = salon.members.find((m) => m.member_id === id)?.profile ?? id;
                                return (
                                  <span
                                    key={id}
                                    className="flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-semibold text-[#1f160b] ring-1 ring-[var(--mb-card)]"
                                    style={{ background: couleurDe.get(profil) ?? COULEURS[0] }}
                                  >
                                    {nomAgent(profil, agents).slice(0, 1).toUpperCase()}
                                  </span>
                                );
                              })}
                            </span>
                            <span className="sr-only">Vu par {noms.join(", ")}</span>
                          </span>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">Envoyé</span>
                        )}
                      </div>
                    );
                  }
                  const profil = e.actor.profile || e.actor.id;
                  const nom = e.actor.display_name || nomAgent(profil, agents);
                  const couleur = couleurDe.get(profil) ?? COULEURS[0];
                  return (
                    <div key={e.seq} className="group/message flex gap-3">
                      <span
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-[#1f160b]"
                        style={{ background: couleur }}
                      >
                        {nom.slice(0, 1).toUpperCase()}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium" style={{ color: couleur }}>
                          {nom} <span className="font-normal text-muted-foreground">· {ilYa(e.created_at)}</span>
                        </p>
                        <div className="mt-1 text-[14px]">
                          <Markdown content={texteEvenement(e)} />
                        </div>
                        {fichiersMessage(e, false)}
                        <ActionsMessage texte={texteEvenement(e)} repondre={() => repondreA(e)} />
                      </div>
                    </div>
                  );
                })}
                <div ref={finRef} />
              </div>
            </div>
          </>
        )}

        {erreur && (
          <p className="mx-auto mb-2 w-full max-w-[760px] rounded-xl border px-3 py-2 text-sm" style={{ borderColor: "var(--mb-danger)", color: "var(--mb-danger)" }}>
            {erreur}
          </p>
        )}

        {salon && (
          <div className="mx-auto w-full max-w-[760px]">
            {/* Who is writing: always visible right above the composer, never scrolled away. */}
            <div className="flex h-7 items-center gap-2 px-1 text-xs text-muted-foreground" aria-live="polite">
              {enCours.length > 0 && (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" style={{ color: "var(--mb-accent-text)" }} />
                  <span>
                    {enCours
                      .map((id) => nomAgent(salon.members.find((m) => m.member_id === id)?.profile ?? id, agents))
                      .join(", ")}{" "}
                    {enCours.length > 1 ? "écrivent…" : "écrit…"}
                  </span>
                </>
              )}
            </div>
            {appel ? (
              <AppelVocal
                profil={PROFIL_VOIX}
                envoyer={async (texte) => void (await envoyerTexte(texte))}
                occupe={occupe}
                reponses={reponsesAppel}
                lireAuFil
                libelleAttente="Les agents réfléchissent…"
                interrompreAgent={arreterGroupe}
                raccrocher={() => setAppel(false)}
              />
            ) : (
            <div
              className={cn(
                "relative rounded-2xl border border-border bg-card shadow-sm focus-within:border-[var(--mb-accent)]",
                depot && "border-[var(--mb-accent)] bg-[var(--mb-accent-soft)]",
              )}
              // Files dropped on the composer are joined to the message.
              onDragOver={(ev) => {
                if (!connecte || !Array.from(ev.dataTransfer.types).includes("Files")) return;
                ev.preventDefault();
                setDepot(true);
              }}
              onDragLeave={(ev) => {
                if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) setDepot(false);
              }}
              onDrop={(ev) => {
                setDepot(false);
                const fichiers = fichiersDe(ev.dataTransfer);
                if (!connecte || fichiers.length === 0) return;
                ev.preventDefault();
                ajouterPieces(fichiers);
              }}
            >
              {/* « @… » suggestions: pick the agent to address. */}
              {suggestions.length > 0 && (
                <div className="absolute bottom-full left-3 z-20 mb-2 w-64 rounded-xl border border-border bg-popover p-1.5 shadow-xl" role="listbox" aria-label="Agents du groupe">
                  <p className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">Mentionner un agent</p>
                  {suggestions.map((m, i) => (
                    <button
                      key={m.member_id ?? i}
                      type="button"
                      role="option"
                      aria-selected={i === 0}
                      onMouseDown={(ev) => {
                        ev.preventDefault();
                        mentionner(m);
                      }}
                      className={cn("flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-raised", i === 0 && "bg-raised")}
                    >
                      <span
                        className="flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-semibold text-[#1f160b]"
                        style={{ background: couleurDe.get(m.profile || m.member_id || "") ?? COULEURS[0] }}
                      >
                        {nomAgent(m.profile, agents).slice(0, 1).toUpperCase()}
                      </span>
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate text-[13px] text-foreground">{m.display_name || nomAgent(m.profile, agents)}</span>
                        <span className="truncate text-[11px] text-muted-foreground">@{m.handle || m.member_id}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {/* Replying to one agent, like WhatsApp: the quoted message above the text. */}
              {reponse && (
                <div className="mx-3 mt-3 flex items-start gap-2 rounded-lg border-l-[3px] border-[var(--mb-accent)] bg-raised px-3 py-2">
                  <Reply className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: "var(--mb-accent-text)" }} />
                  <div className="min-w-0 flex-1 text-[12.5px]">
                    <p className="font-medium" style={{ color: "var(--mb-accent-text)" }}>Réponse à {reponse.nom}</p>
                    <p className="line-clamp-2 text-muted-foreground">{reponse.citation}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const tag = `@${reponse.membre.handle || reponse.membre.member_id} `;
                      setSaisie((t) => (t.startsWith(tag) ? t.slice(tag.length) : t));
                      setReponse(null);
                    }}
                    aria-label="Annuler la réponse"
                    className="rounded-md p-1 text-muted-foreground hover:bg-card hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
              {/* Files joined to the message: uploaded to the room, removable until it leaves. */}
              {pieces.length > 0 && (
                <div className="mx-3 mt-3 flex flex-wrap gap-1.5" aria-label="Fichiers joints">
                  {pieces.map((p) => (
                    <PucePiece
                      key={p.cle}
                      piece={{ nom: p.nom, nature: p.nature, mime: p.mime, taille: p.taille, apercu: p.apercu }}
                      envoi={!p.joint && !p.erreur}
                      erreur={p.erreur}
                      retirer={() => setPieces((liste) => liste.filter((x) => x.cle !== p.cle))}
                    />
                  ))}
                </div>
              )}
              <div className="flex items-end gap-2 p-3">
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
                  if (suggestions.length > 0 && (e.key === "Enter" || e.key === "Tab")) {
                    e.preventDefault();
                    mentionner(suggestions[0]);
                    return;
                  }
                  if (e.key === "Escape" && reponse) {
                    setReponse(null);
                    return;
                  }
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void envoyer();
                  }
                }}
                rows={2}
                placeholder="Écrivez au groupe… (@ pour viser un agent, Entrée pour envoyer)"
                className="min-w-0 flex-1 resize-none border-0 bg-transparent p-1 text-[14px] text-foreground shadow-none outline-none focus-visible:shadow-none"
              />
              <div className="flex shrink-0 items-center gap-1.5">
                <BoutonJoindre ajouter={ajouterPieces} desactive={!connecte} />
                {voix && (
                  <>
                    <BoutonDictee profil={PROFIL_VOIX} desactive={!connecte} ajouter={ajouterDictee} signalerErreur={setErreur} />
                    <button
                      type="button"
                      onClick={() => {
                        setErreur(null);
                        setAppel(true);
                      }}
                      disabled={!connecte}
                      aria-label="Appel vocal avec le groupe"
                      title="Appel vocal avec le groupe"
                      className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-raised hover:text-foreground disabled:opacity-40"
                    >
                      <AudioLines className="h-[18px] w-[18px]" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => void envoyer()}
                  disabled={(!saisie.trim() && prets.length === 0) || envoiPieces}
                  aria-label="Envoyer au groupe"
                  title={envoiPieces ? "Envoi des fichiers en cours…" : "Envoyer au groupe"}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--mb-accent)] text-[var(--mb-accent-fg)] transition-opacity disabled:opacity-40"
                >
                  <ArrowUp className="h-4 w-4" strokeWidth={2.4} />
                </button>
              </div>
              </div>
            </div>
            )}
          </div>
        )}
      </section>

      {creation && <CreationGroupe agents={agents} fermer={() => setCreation(false)} creer={creer} />}
    </div>
  );
}
