/**
 * Mbiling « Groupes »: rooms where several agents discuss a subject together (bot rooms).
 * Same shape as the Discussion page: the room list on the left (with « + » to create one),
 * the room's thread in the middle, a plain composer at the bottom (the agents are chosen
 * when the room is created, so no model/agent/terminal picker here).
 * Speaks the gateway's hosted-room JSON-RPC (groups.list / create / context / log / send /
 * state) over /api/ws, like the Desktop's bot rooms; the thread is refreshed by polling the
 * room log from the last seen sequence number.
 */
import { ArrowUp, Loader2, Plus, UsersRound, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Markdown } from "@/components/Markdown";
import { RechercheListe, correspond } from "@/components/mbiling/RechercheListe";
import { api } from "@/lib/api";
import type { ProfileInfo } from "@/lib/api";
import { GatewayClient } from "@/lib/gatewayClient";
import { ilYa } from "@/lib/mbiling-activite";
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
}

interface Evenement {
  seq: number;
  event_id: string;
  kind: string;
  actor: { kind: string; id: string; profile?: string | null; display_name?: string | null };
  payload: Record<string, unknown>;
  created_at: number;
}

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
      const r = await requete<{ rooms: Salon[] }>("groups.list", { limit: 100 });
      setSalons(r.rooms ?? []);
    } catch (e) {
      setErreur(`Les groupes n'ont pas pu être chargés : ${e instanceof Error ? e.message : String(e)}`);
    }
  }, [requete]);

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
    setSujet("");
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
                (a) => a.seq > 0 || !nouveaux.some((n) => estHumain(n) && texteEvenement(n) === texteEvenement(a)),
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

  const envoyer = async () => {
    const texte = saisie.trim();
    if (!texte || !choisi) return;
    setSaisie("");
    const id = uuid();
    // Local echo: the message shows at once, the room log replaces it when it comes back.
    const echo: Evenement = {
      seq: -Date.now(),
      event_id: `local:${id}`,
      kind: "message.user",
      actor: { kind: "user", id: "local" },
      payload: { text: texte, thread_id: id },
      created_at: Date.now() / 1000,
    };
    setEvenements((anciens) => [...anciens, echo]);
    try {
      await requete("groups.send", { room_id: choisi, event_id: id, payload: { text: texte, thread_id: id } });
      lireMaintenant.current();
    } catch (e) {
      setEvenements((anciens) => anciens.filter((a) => a.seq !== echo.seq));
      setSaisie(texte);
      setErreur(`Le message n'a pas pu être envoyé : ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const salon = salons.find((s) => s.room_id === choisi);
  const couleurDe = useMemo(() => {
    const m = new Map<string, string>();
    (salon?.members ?? []).forEach((mb, i) => m.set(mb.profile || mb.member_id || String(i), COULEURS[i % COULEURS.length]));
    return m;
  }, [salon]);
  const messages = evenements.filter((e) => texteEvenement(e));

  return (
    <div className="flex min-h-0 flex-1 gap-4 pb-3">
      {/* Groupes */}
      <aside className="mb-card hidden w-72 shrink-0 flex-col p-3 lg:flex">
        <div className="mb-2 flex items-center justify-between px-1">
          <span className="text-[13.5px] font-semibold">Groupes</span>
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
            <li key={s.room_id}>
              <button
                type="button"
                onClick={() => setChoisi(s.room_id)}
                className={cn(
                  "flex w-full flex-col rounded-lg px-2 py-2 text-left transition-colors hover:bg-raised",
                  choisi === s.room_id && "bg-raised",
                )}
              >
                <span className="truncate text-[13px] text-foreground">{s.name}</span>
                <span className="text-[11.5px] text-muted-foreground">
                  {s.members.length} agents · {ilYa(s.updated_at)}
                </span>
              </button>
            </li>
          ))}
          {filtre && salons.length > 0 && !salons.some((s) => correspond(`${s.name} ${s.members.map((m) => m.display_name || nomAgent(m.profile, agents)).join(" ")}`, filtre)) && (
            <li className="px-2 py-3 text-sm text-muted-foreground">Aucun groupe ne correspond.</li>
          )}
          {connecte && salons.length === 0 && (
            <li className="px-2 py-3 text-sm text-muted-foreground">Aucun groupe. Créez-en un avec le bouton « + ».</li>
          )}
        </ul>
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
                      <div key={e.seq} className="flex flex-col items-end gap-1">
                        <div
                          className={cn(
                            "max-w-[80%] rounded-2xl rounded-br-md bg-raised px-4 py-2.5 text-[14px] whitespace-pre-wrap text-foreground",
                            e.seq < 0 && "opacity-70",
                          )}
                        >
                          {texteEvenement(e)}
                        </div>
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
                    <div key={e.seq} className="flex gap-3">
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
            <div className="flex items-end gap-2 rounded-2xl border border-border bg-card p-3 shadow-sm focus-within:border-[var(--mb-accent)]">
              <textarea
                value={saisie}
                onChange={(e) => setSaisie(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void envoyer();
                  }
                }}
                rows={2}
                placeholder="Écrivez au groupe… (Entrée pour envoyer, Maj+Entrée pour aller à la ligne)"
                className="min-w-0 flex-1 resize-none border-0 bg-transparent p-1 text-[14px] text-foreground shadow-none outline-none focus-visible:shadow-none"
              />
              <button
                type="button"
                onClick={() => void envoyer()}
                disabled={!saisie.trim()}
                aria-label="Envoyer au groupe"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--mb-accent)] text-[var(--mb-accent-fg)] transition-opacity disabled:opacity-40"
              >
                <ArrowUp className="h-4 w-4" strokeWidth={2.4} />
              </button>
            </div>
          </div>
        )}
      </section>

      {creation && <CreationGroupe agents={agents} fermer={() => setCreation(false)} creer={creer} />}
    </div>
  );
}
