/**
 * Page d'un agent Mbiling (`/profiles/:nom`) : tout ce qui se réglait en ligne de commande, en mots
 * simples. À gauche sa carte d'identité (et ce qu'il manque pour qu'il soit complet), à droite des
 * onglets : Aperçu, Qui il est, Ce qu'il sait, Routines, Cerveau, Compétences, Activité.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, MessageCircle, UserPlus } from "lucide-react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";

import { EditeurFichier, INFOS_FICHIERS } from "@/components/mbiling/EditeurFichier";
import { MemoireAgent } from "@/components/mbiling/MemoireAgent";
import { PhotoAgent } from "@/components/mbiling/PhotoAgent";
import "@/components/mbiling/equipe.css";
import { accueilApi, marquerRappelVu, type FicheAgent } from "@/lib/accueil";
import { api, type ProfileInfo, type SessionInfo, type SkillInfo } from "@/lib/api";
import { completude, equipeApi, type CleFichier, type Equipe, type ResumeFichier, type Routines } from "@/lib/equipe";

type Onglet = "apercu" | "qui" | "sait" | "routines" | "cerveau" | "competences" | "activite";

const ONGLETS: Array<[Onglet, string]> = [
  ["apercu", "Aperçu"],
  ["qui", "Qui il est"],
  ["sait", "Ce qu'il sait"],
  ["routines", "Routines"],
  ["cerveau", "Cerveau"],
  ["competences", "Compétences"],
  ["activite", "Activité"],
];

const FICHIERS_QUI: CleFichier[] = ["identite", "ame", "regles", "outils"];

function etatFichier(f: ResumeFichier | undefined): { classe: string; texte: string } {
  if (!f || f.taille === 0) return { classe: "vide", texte: f?.modele ? "Vide — modèle Mbiling disponible" : "Vide — facultatif" };
  return { classe: "actif", texte: `Actif · ${f.taille} caractères` };
}

function CarteFichier({
  cle,
  resume,
  choisi,
  choisir,
}: {
  cle: CleFichier;
  resume?: ResumeFichier;
  choisi: boolean;
  choisir: () => void;
}) {
  const info = INFOS_FICHIERS[cle];
  const etat = etatFichier(resume);
  return (
    <button type="button" className="eq-fc" aria-pressed={choisi} onClick={choisir}>
      <span className="t">
        <span className="ic">{info.icone}</span>
        <b>{resume?.titre ?? cle}</b>
        <code>{resume?.fichier}</code>
      </span>
      <p>{info.aide}</p>
      <span className={`eq-etat ${etat.classe}`}>{etat.texte}</span>
    </button>
  );
}

function Interrupteur({ actif, libelle, basculer }: { actif: boolean; libelle: string; basculer: () => void }) {
  return <button type="button" role="switch" aria-checked={actif} aria-label={libelle} className="eq-inter" onClick={basculer} />;
}

export default function AgentPage() {
  const { nom: agent = "default" } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const onglet = (params.get("onglet") as Onglet) || "apercu";
  const choisirOnglet = (o: Onglet) => setParams((p) => ({ ...Object.fromEntries(p), onglet: o }), { replace: true });

  const [profil, setProfil] = useState<ProfileInfo | null>(null);
  const [fiche, setFiche] = useState<FicheAgent | null>(null);
  const [fichiers, setFichiers] = useState<ResumeFichier[]>([]);
  const [routines, setRoutines] = useState<Routines | null>(null);
  const [equipe, setEquipe] = useState<Equipe | null>(null);
  const [erreur, setErreur] = useState("");
  const [fichierQui, setFichierQui] = useState<CleFichier>("ame");
  const [versionFiche, setVersionFiche] = useState(0);

  const recharger = useCallback(() => {
    setErreur("");
    Promise.all([
      api.getProfiles().then((r) => setProfil(r.profiles.find((p) => p.name === agent) ?? null)),
      accueilApi.fiche(agent).then(setFiche),
      equipeApi.fichiers(agent).then((r) => setFichiers(r.fichiers)),
      equipeApi.routines(agent).then(setRoutines),
      equipeApi.equipe().then(setEquipe),
    ]).catch((e: unknown) => setErreur(e instanceof Error ? e.message : String(e)));
  }, [agent]);

  useEffect(() => {
    recharger();
    if (agent === "default") marquerRappelVu();
  }, [agent, recharger]);

  const parCle = useMemo(() => new Map(fichiers.map((f) => [f.cle, f])), [fichiers]);
  const membre = equipe?.agents.find((a) => a.agent === agent);
  const chef = membre?.responsable ? equipe?.agents.find((a) => a.agent === membre.responsable) : null;
  const equipeDirecte = equipe?.agents.filter((a) => a.responsable === agent) ?? [];
  const nomAffiche = fiche?.nom || membre?.nom || agent;
  const etat = completude(fichiers, {
    photo: !!fiche?.photo,
    role: !!fiche?.role,
    routine: !!routines?.routine.actif,
  });
  const majFichier = (f: ResumeFichier) => setFichiers((liste) => liste.map((x) => (x.cle === f.cle ? { ...x, ...f } : x)));

  if (erreur && !fiche) {
    return (
      <div className="eq p-6">
        <p className="eq-erreur">Cet agent n'a pas pu être chargé : {erreur}</p>
        <button type="button" className="eq-bouton mt-3" onClick={recharger}>
          Réessayer
        </button>
      </div>
    );
  }

  return (
    <div className="eq flex flex-col gap-4 p-1">
      <Link to="/profiles" className="inline-flex items-center gap-1.5 text-xs" style={{ color: "var(--eq-doux)" }}>
        <ArrowLeft size={14} /> Équipe d'agents
      </Link>
      <div className="eq-page">
        <aside className="eq-ident">
          <PhotoAgent
            agent={agent}
            nom={nomAffiche}
            photo={!!fiche?.photo}
            taille={96}
            modifiable
            change={(photo) => setFiche((f) => (f ? { ...f, photo } : f))}
          />
          <div className="nm">{nomAffiche}</div>
          <div className="rl">{fiche?.role || "Rôle à préciser"}</div>
          <div className="flex w-full gap-2">
            <button type="button" className="eq-bouton-or flex-1 justify-center" onClick={() => navigate(`/chat?agent=${encodeURIComponent(agent)}`)}>
              <MessageCircle size={14} /> Discuter
            </button>
            <button type="button" className="eq-bouton" onClick={() => navigate(`/profiles?ajouter=${encodeURIComponent(agent)}`)}>
              <UserPlus size={14} /> Équipe
            </button>
          </div>
          <div className="eq-lignes">
            <div>
              Rend compte à <b>{chef ? chef.nom : "Vous"}</b>
            </div>
            <div>
              Équipe <b>{equipeDirecte.length ? `${equipeDirecte.length} agent${equipeDirecte.length > 1 ? "s" : ""}` : "—"}</b>
            </div>
            <div>
              Cerveau <b>{profil?.model ?? "À choisir"}</b>
            </div>
            <div>
              Identifiant <b>{agent}</b>
            </div>
          </div>
          <div
            className="eq-anneau"
            style={{ background: `conic-gradient(#e3ad6a 0 ${etat.pourcent}%, #2c2833 ${etat.pourcent}% 100%)` }}
            aria-label={`Complet à ${etat.pourcent} %`}
          >
            <span>{etat.pourcent} %</span>
          </div>
          <div className="eq-manques">
            {etat.faits.map((f) => (
              <span key={f} className="flex gap-2">
                <span className="ok">✓</span> {f}
              </span>
            ))}
            {etat.manques.map((m) => (
              <button key={m.libelle} type="button" onClick={() => choisirOnglet(m.onglet as Onglet)}>
                <span className="ko">○</span> {m.libelle} — <u>compléter</u>
              </button>
            ))}
          </div>
        </aside>

        <section>
          <div className="eq-onglets" role="tablist">
            {ONGLETS.map(([o, libelle]) => (
              <button key={o} type="button" role="tab" aria-selected={onglet === o} onClick={() => choisirOnglet(o)}>
                {libelle}
              </button>
            ))}
          </div>

          {onglet === "apercu" && (
            <Apercu agent={agent} fichiers={fichiers} routines={routines} ouvrir={choisirOnglet} choisirFichier={setFichierQui} />
          )}

          {onglet === "qui" && (
            <div className="flex flex-col gap-3">
              {fiche && equipe && (
                <FicheCourte
                  key={versionFiche}
                  agent={agent}
                  fiche={fiche}
                  equipe={equipe}
                  enregistre={(f) => {
                    setFiche(f);
                    setVersionFiche((v) => v + 1);
                    recharger();
                  }}
                />
              )}
              <div className="eq-cartes">
                {FICHIERS_QUI.map((cle) => (
                  <CarteFichier key={cle} cle={cle} resume={parCle.get(cle)} choisi={fichierQui === cle} choisir={() => setFichierQui(cle)} />
                ))}
              </div>
              <EditeurFichier key={`${fichierQui}-${versionFiche}`} agent={agent} cle={fichierQui} enregistre={majFichier} />
            </div>
          )}

          {onglet === "sait" && (
            <div className="flex flex-col gap-3">
              <MemoireAgent agent={agent} cle="utilisateur" enregistre={majFichier} />
              <MemoireAgent agent={agent} cle="memoire" enregistre={majFichier} />
            </div>
          )}

          {onglet === "routines" && routines && (
            <OngletRoutines agent={agent} routines={routines} change={setRoutines} majFichier={majFichier} />
          )}

          {onglet === "cerveau" && <OngletCerveau agent={agent} profil={profil} change={recharger} />}
          {onglet === "competences" && <OngletCompetences agent={agent} />}
          {onglet === "activite" && <OngletActivite agent={agent} />}
        </section>
      </div>
    </div>
  );
}

function Apercu({
  agent,
  fichiers,
  routines,
  ouvrir,
  choisirFichier,
}: {
  agent: string;
  fichiers: ResumeFichier[];
  routines: Routines | null;
  ouvrir: (o: Onglet) => void;
  choisirFichier: (c: CleFichier) => void;
}) {
  const ongletDe = (cle: CleFichier): Onglet =>
    cle === "utilisateur" || cle === "memoire" ? "sait" : ["routine", "demarrage", "premiere_rencontre"].includes(cle) ? "routines" : "qui";
  return (
    <div className="flex flex-col gap-4">
      <div className="eq-cartes">
        {fichiers.map((f) => (
          <CarteFichier
            key={f.cle}
            cle={f.cle}
            resume={f}
            choisi={false}
            choisir={() => {
              if (ongletDe(f.cle) === "qui") choisirFichier(f.cle);
              ouvrir(ongletDe(f.cle));
            }}
          />
        ))}
      </div>
      {routines && (
        <p className="text-xs" style={{ color: "var(--eq-doux)" }}>
          Routine régulière : {routines.routine.actif ? `active (${routines.routine.frequence})` : "désactivée"} · Au démarrage :{" "}
          {routines.demarrage.actif ? "active" : "désactivé"} · Première rencontre :{" "}
          {routines.premiere_rencontre.faite ? "déjà faite" : "à venir"}
        </p>
      )}
      <OngletActivite agent={agent} court />
    </div>
  );
}

function FicheCourte({
  agent,
  fiche,
  equipe,
  enregistre,
}: {
  agent: string;
  fiche: FicheAgent;
  equipe: Equipe;
  enregistre: (f: FicheAgent) => void;
}) {
  const membre = equipe.agents.find((a) => a.agent === agent);
  const [nom, setNom] = useState(fiche.nom || agent);
  const [role, setRole] = useState(fiche.role);
  const [chef, setChef] = useState<string>(membre?.responsable ?? "");
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState("");
  const modifie = nom !== (fiche.nom || agent) || role !== fiche.role || chef !== (membre?.responsable ?? "");
  // Un agent ne peut pas se rattacher à lui-même ni à quelqu'un de sa propre équipe (boucle).
  const sousEquipe = useMemo(() => {
    const exclus = new Set([agent]);
    let ajoute = true;
    while (ajoute) {
      ajoute = false;
      for (const a of equipe.agents) {
        if (a.responsable && exclus.has(a.responsable) && !exclus.has(a.agent)) {
          exclus.add(a.agent);
          ajoute = true;
        }
      }
    }
    return exclus;
  }, [agent, equipe.agents]);

  const enregistrer = async () => {
    setEnvoi(true);
    setErreur("");
    try {
      const f = await accueilApi.ecrireFiche(agent, { nom: nom.trim(), role: role.trim(), instructions: fiche.instructions });
      if (agent !== equipe.principal && chef !== (membre?.responsable ?? "")) await equipeApi.rattacher(agent, chef || null);
      enregistre({ ...f, photo: fiche.photo });
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="grid gap-3 rounded-2xl border p-4" style={{ borderColor: "var(--eq-ligne)", background: "var(--eq-fond)" }}>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1.5 text-xs" style={{ color: "var(--eq-doux)" }}>
          Nom
          <input className="eq-champ" maxLength={64} value={nom} onChange={(e) => setNom(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1.5 text-xs" style={{ color: "var(--eq-doux)" }}>
          Rôle
          <input className="eq-champ" maxLength={200} value={role} placeholder="Ex. : Prospection & leads" onChange={(e) => setRole(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1.5 text-xs" style={{ color: "var(--eq-doux)" }}>
          Rend compte à
          {agent === equipe.principal ? (
            <input className="eq-champ" value="Vous" disabled />
          ) : (
            <select className="eq-champ" value={chef} onChange={(e) => setChef(e.target.value)}>
              {equipe.agents
                .filter((a) => !sousEquipe.has(a.agent))
                .map((a) => (
                  <option key={a.agent} value={a.agent}>
                    {a.nom}
                    {a.role ? ` — ${a.role}` : ""}
                  </option>
                ))}
            </select>
          )}
        </label>
      </div>
      <div className="flex items-center gap-2">
        {erreur && <span className="eq-erreur">{erreur}</span>}
        <span className="flex-1" />
        <button type="button" className="eq-bouton-or" disabled={!modifie || envoi || !nom.trim() || !role.trim()} onClick={() => void enregistrer()}>
          {envoi ? "…" : "Enregistrer la fiche"}
        </button>
      </div>
    </div>
  );
}

function OngletRoutines({
  agent,
  routines,
  change,
  majFichier,
}: {
  agent: string;
  routines: Routines;
  change: (r: Routines) => void;
  majFichier: (f: ResumeFichier) => void;
}) {
  const [erreur, setErreur] = useState("");
  const poser = async (choix: Parameters<typeof equipeApi.poserRoutines>[1]) => {
    setErreur("");
    try {
      change({ ...(await equipeApi.poserRoutines(agent, choix)), frequences: routines.frequences });
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className="flex flex-col gap-4">
      {erreur && <p className="eq-erreur">{erreur}</p>}
      <div className="eq-routine">
        <span className="ic">💓</span>
        <div>
          <b>Routine régulière</b>
          <p>{INFOS_FICHIERS.routine.aide} S'il n'y a rien à signaler, il ne vous dérange pas.</p>
          <div className="eq-chips">
            {(routines.frequences ?? []).map((f) => (
              <button
                key={f.programme}
                type="button"
                aria-pressed={routines.routine.frequence === f.programme}
                onClick={() => void poser({ routine: { frequence: f.programme } })}
              >
                {f.libelle}
              </button>
            ))}
          </div>
        </div>
        <Interrupteur
          actif={routines.routine.actif}
          libelle="Activer la routine régulière"
          basculer={() => void poser({ routine: { actif: !routines.routine.actif } })}
        />
      </div>
      <EditeurFichier agent={agent} cle="routine" enregistre={majFichier} />

      <div className="eq-routine">
        <span className="ic">🚀</span>
        <div>
          <b>Au démarrage de l'espace</b>
          <p>{INFOS_FICHIERS.demarrage.aide}</p>
        </div>
        <Interrupteur
          actif={routines.demarrage.actif}
          libelle="Activer au démarrage"
          basculer={() => void poser({ demarrage: { actif: !routines.demarrage.actif } })}
        />
      </div>
      <EditeurFichier agent={agent} cle="demarrage" enregistre={majFichier} />

      <div className="eq-routine">
        <span className="ic">👋</span>
        <div>
          <b>Première rencontre</b>
          <p>{INFOS_FICHIERS.premiere_rencontre.aide}</p>
        </div>
        {routines.premiere_rencontre.faite ? (
          <button
            type="button"
            className="eq-bouton"
            onClick={() =>
              void equipeApi
                .rejouerPremiereRencontre(agent)
                .then(() => change({ ...routines, premiere_rencontre: { faite: false } }))
            }
          >
            Déjà faite · Rejouer
          </button>
        ) : (
          <span className="eq-etat neutre">À la prochaine conversation</span>
        )}
      </div>
      <EditeurFichier agent={agent} cle="premiere_rencontre" enregistre={majFichier} />
    </div>
  );
}

function OngletCerveau({ agent, profil, change }: { agent: string; profil: ProfileInfo | null; change: () => void }) {
  const [choix, setChoix] = useState<Array<{ provider: string; model: string; label: string }> | null>(null);
  const [valeur, setValeur] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => {
    api
      .getModelOptions()
      .then((res) =>
        setChoix(
          (res.providers ?? []).flatMap((p) => (p.models ?? []).map((m) => ({ provider: p.slug, model: m, label: `${p.name} · ${m}` }))),
        ),
      )
      .catch(() => setChoix([]));
  }, []);
  const appliquer = async () => {
    const c = choix?.find((x) => `${x.provider}\u0000${x.model}` === valeur);
    if (!c) return;
    setMessage("");
    try {
      await api.setProfileModel(agent, c.provider, c.model);
      setMessage(`Cerveau changé : ${c.model}`);
      change();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className="eq-routine" style={{ gridTemplateColumns: "auto minmax(0,1fr)" }}>
      <span className="ic">🧠</span>
      <div className="flex flex-col gap-2">
        <b>Son cerveau</b>
        <p>
          Aujourd'hui : <b>{profil?.model ?? "aucun modèle choisi"}</b>
          {profil?.provider ? ` (${profil.provider})` : ""}. Les clés des fournisseurs se règlent dans « Clés et variables ».
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <select className="eq-champ" style={{ maxWidth: 420 }} value={valeur} onChange={(e) => setValeur(e.target.value)} disabled={choix === null}>
            <option value="">{choix === null ? "Chargement des modèles…" : "Choisir un autre modèle"}</option>
            {(choix ?? []).map((c) => (
              <option key={`${c.provider}-${c.model}`} value={`${c.provider}\u0000${c.model}`}>
                {c.label}
              </option>
            ))}
          </select>
          <button type="button" className="eq-bouton-or" disabled={!valeur} onClick={() => void appliquer()}>
            Appliquer
          </button>
        </div>
        {message && <p>{message}</p>}
      </div>
    </div>
  );
}

function OngletCompetences({ agent }: { agent: string }) {
  const [competences, setCompetences] = useState<SkillInfo[] | null>(null);
  const [filtre, setFiltre] = useState("");
  const [erreur, setErreur] = useState("");
  useEffect(() => {
    api
      .getSkills(agent)
      .then(setCompetences)
      .catch((e: unknown) => setErreur(e instanceof Error ? e.message : String(e)));
  }, [agent]);
  const basculer = async (s: SkillInfo) => {
    setCompetences((l) => l?.map((x) => (x.name === s.name ? { ...x, enabled: !s.enabled } : x)) ?? null);
    try {
      await api.toggleSkill(s.name, !s.enabled, agent);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : String(e));
      setCompetences((l) => l?.map((x) => (x.name === s.name ? { ...x, enabled: s.enabled } : x)) ?? null);
    }
  };
  const visibles = (competences ?? []).filter((s) => `${s.name} ${s.description}`.toLowerCase().includes(filtre.toLowerCase()));
  const actives = (competences ?? []).filter((s) => s.enabled).length;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-sm">
          {actives} compétence{actives > 1 ? "s" : ""} active{actives > 1 ? "s" : ""} sur {competences?.length ?? "…"}
        </b>
        <span className="flex-1" />
        <input className="eq-champ" style={{ maxWidth: 260 }} placeholder="Chercher une compétence" value={filtre} onChange={(e) => setFiltre(e.target.value)} />
        <Link to={`/skills?profile=${encodeURIComponent(agent)}`} className="eq-bouton">
          Toutes les compétences
        </Link>
      </div>
      {erreur && <p className="eq-erreur">{erreur}</p>}
      {competences === null && !erreur && <p style={{ color: "var(--eq-doux)" }}>Chargement…</p>}
      <div className="grid gap-2">
        {visibles.slice(0, 60).map((s) => (
          <div key={s.name} className="eq-routine" style={{ gridTemplateColumns: "minmax(0,1fr) auto", padding: 12 }}>
            <div>
              <b>{s.name}</b> <span className="eq-etat neutre">{s.category}</span>
              <p className="line-clamp-2">{s.description}</p>
            </div>
            <Interrupteur actif={s.enabled} libelle={`Activer ${s.name}`} basculer={() => void basculer(s)} />
          </div>
        ))}
      </div>
    </div>
  );
}

function OngletActivite({ agent, court = false }: { agent: string; court?: boolean }) {
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);
  useEffect(() => {
    api
      .getSessions(court ? 5 : 20, 0, { profile: agent, order: "recent" })
      .then((r) => setSessions(r.sessions))
      .catch(() => setSessions([]));
  }, [agent, court]);
  return (
    <div className="flex flex-col gap-2">
      <b className="text-sm">{court ? "Dernières conversations" : "Ses conversations"}</b>
      {sessions === null && <p style={{ color: "var(--eq-doux)" }}>Chargement…</p>}
      {sessions?.length === 0 && <p style={{ color: "var(--eq-doux)", fontSize: 13 }}>Pas encore de conversation.</p>}
      {sessions?.map((s) => (
        <Link
          key={s.id}
          to={`/sessions?profile=${encodeURIComponent(agent)}`}
          className="eq-routine"
          style={{ gridTemplateColumns: "minmax(0,1fr) auto", padding: 12 }}
        >
          <div>
            <b>{s.title || s.preview || "Conversation"}</b>
            <p>
              {s.message_count} messages · {s.source ?? "tableau de bord"}
            </p>
          </div>
          <span className="text-xs" style={{ color: "var(--eq-doux)" }}>
            {new Date(s.last_active * 1000).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}
          </span>
        </Link>
      ))}
      {!court && (
        <Link to="/analytics" className="eq-bouton" style={{ alignSelf: "start" }}>
          Coûts et utilisation
        </Link>
      )}
    </div>
  );
}
