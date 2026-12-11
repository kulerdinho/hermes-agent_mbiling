/**
 * Projets (Mbiling Projets) : le portefeuille des projets de la cellule et la fiche de chacun.
 * Un projet suit un gabarit (société IT, banque, cabinet d'avocats, DBA, comptabilité, ERP, libre…),
 * réunit une équipe d'agents et d'humains avec un rôle par projet, tient un cahier des charges en
 * versions, reçoit les amendements du client et donne à ses groupes leur charte (rôles, carnet, méthode).
 * Tout passe par `/api/projets` ; le catalogue (gabarits, rôles) vient du serveur, rien n'est figé ici.
 */
import { AlertTriangle, CheckCircle2, CircleDot, FolderKanban, Loader2, Play, Plus, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";

import { authedFetch, fetchJSON } from "@/lib/api";
import { cn } from "@/lib/utils";

// ------------------------------------------------------------------------------------------- types

interface Gabarit {
  id: string;
  nom: string;
  description?: string;
  roles?: string[];
  phases?: string[];
  etancheite_recommandee?: boolean;
}
interface Role {
  id: string;
  nom: string;
  mission?: string;
}
interface Catalogue {
  gabarits: Gabarit[];
  roles: Role[];
  roles_humains: Role[];
  types_groupe: { id: string; nom: string; description?: string }[];
}
interface ResumeProjet {
  id: string;
  nom: string;
  gabarit_id: string;
  client: string;
  statut: string;
  sante: string;
  sante_calculee: string;
  raisons: string[];
  jours_restants: number | null;
  actions_en_retard: number;
  membres: number;
  date_fin: string;
  confidentiel: number | boolean;
}
interface Membre {
  membre_id: string;
  nature: string;
  role_id: string;
  niveau_action: number | null;
}
interface Exigence {
  numero: string;
  titre: string;
  texte?: string;
  priorite?: string;
}
interface Amendement {
  id: string;
  texte: string;
  statut: string;
  auteur: string;
  analyse?: { plan?: { op: string; raison: string; tache_id?: string; numeros?: string[] }[] } | null;
}
interface EntreeRegistre {
  id: number;
  type: string;
  texte: string;
  responsable: string;
  echeance: string;
  statut: string;
}
interface FicheProjet extends Omit<ResumeProjet, "membres" | "sante_calculee" | "raisons" | "jours_restants" | "actions_en_retard"> {
  objectif: string;
  responsable: string;
  date_debut: string;
  membres: Membre[];
  jalons: { nom: string; echeance: string; statut: string }[];
  versions: { version: number; statut: string; motif: string }[];
  exigences: Exigence[];
  brouillon: Exigence[];
  groupes: { room_id: string; type_groupe: string; animateur: string; objectif: string; critere_fin: string }[];
  amendements: Amendement[];
  registre: EntreeRegistre[];
  sante_detail: { sante: string; raisons: string[]; jours_restants: number | null };
  carnet: string;
  documents: DocumentProjet[];
  categories_documents: string[];
}
interface DocumentProjet {
  id: string;
  nom: string;
  categorie: string;
  description: string;
  version: number;
  taille: number;
  lecture: string;
  apercu: string;
  ajoute_par: string;
}
interface GroupeDisponible {
  room_id: string;
  nom: string;
  membres: string[];
  projet_id: string;
}

// ----------------------------------------------------------------------------------------- outils

const SANTES: Record<string, { libelle: string; couleur: string }> = {
  bon: { libelle: "Bon", couleur: "var(--mb-ok)" },
  a_surveiller: { libelle: "À surveiller", couleur: "var(--mb-warn)" },
  en_danger: { libelle: "En danger", couleur: "var(--mb-danger)" },
};
const STATUTS: Record<string, string> = {
  brouillon: "Cadrage",
  en_cours: "En cours",
  en_pause: "En pause",
  termine: "Terminé",
  archive: "Archivé",
};
const TYPES_REGISTRE: Record<string, string> = {
  decision: "Décision",
  action: "Action",
  blocage: "Blocage",
  question: "Question",
  risque: "Risque",
  livrable: "Livrable",
  lecon: "Leçon",
};

function message(e: unknown): string {
  if (e && typeof e === "object") {
    const o = e as { detail?: unknown; message?: unknown; body?: { detail?: unknown } };
    const d = o.body?.detail ?? o.detail ?? o.message;
    if (typeof d === "string" && d) return d;
  }
  return "L'opération a échoué.";
}

function envoyer<T>(url: string, methode: string, corps?: unknown): Promise<T> {
  return fetchJSON<T>(url, {
    method: methode,
    headers: { "Content-Type": "application/json" },
    body: corps === undefined ? undefined : JSON.stringify(corps),
  });
}

function Sante({ valeur }: { valeur: string }) {
  const s = SANTES[valeur] ?? { libelle: valeur || "—", couleur: "var(--mb-muted)" };
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: s.couleur }}>
      <span className="mb-dot" style={{ background: s.couleur }} />
      {s.libelle}
    </span>
  );
}

function Panneau({ titre, action, children }: { titre: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="mb-card flex min-h-0 flex-col p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-[14px] font-semibold text-foreground">{titre}</h2>
        {action}
      </div>
      <div className="min-h-0 flex-1 text-[13px]">{children}</div>
    </section>
  );
}

function Champ({ libelle, children }: { libelle: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      {libelle}
      {children}
    </label>
  );
}

const SAISIE = "rounded-lg border border-border bg-transparent px-2.5 py-1.5 text-[13px] text-foreground";

/** « E1 | Titre | texte » par ligne → exigences. */
export function lireExigences(texte: string): Exigence[] {
  return texte
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l, i) => {
      const [numero, titre, ...reste] = l.split("|").map((x) => x.trim());
      if (!titre) return { numero: `E${i + 1}`, titre: numero, texte: "" };
      return { numero, titre, texte: reste.join(" | ") };
    });
}

/** « + E5 | titre », « ~ E2 | nouveau titre », « - E3 » par ligne → changements d'un amendement. */
export function lireChangements(texte: string): Record<string, string>[] {
  return texte
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const signe = l[0];
      const [numero, titre = "", ...reste] = l.slice(1).split("|").map((x) => x.trim());
      const action = signe === "+" ? "ajouter" : signe === "-" ? "abandonner" : "modifier";
      const changement: Record<string, string> = { action, numero };
      const texte = reste.join(" | ");
      if (titre) changement.titre = titre;
      if (texte) changement.texte = texte;
      return changement;
    });
}

// ---------------------------------------------------------------------------------- portefeuille

function NouveauProjet({ catalogue, creer }: { catalogue: Catalogue; creer: (id: string) => void }) {
  const [nom, setNom] = useState("");
  const [gabarit, setGabarit] = useState(catalogue.gabarits[0]?.id ?? "");
  const [client, setClient] = useState("");
  const [objectif, setObjectif] = useState("");
  const [debut, setDebut] = useState("");
  const [fin, setFin] = useState("");
  const [erreur, setErreur] = useState("");
  const choisi = catalogue.gabarits.find((g) => g.id === gabarit);

  const valider = async () => {
    setErreur("");
    try {
      const r = await envoyer<{ id: string }>("/api/projets", "POST", {
        nom,
        gabarit_id: gabarit,
        client,
        objectif,
        date_debut: debut,
        date_fin: fin,
      });
      creer(r.id);
    } catch (e) {
      setErreur(message(e));
    }
  };

  return (
    <Panneau titre="Nouveau projet">
      <div className="grid gap-3 md:grid-cols-3">
        <Champ libelle="Nom">
          <input className={SAISIE} value={nom} onChange={(e) => setNom(e.target.value)} />
        </Champ>
        <Champ libelle="Type de projet">
          <select className={SAISIE} value={gabarit} onChange={(e) => setGabarit(e.target.value)}>
            {catalogue.gabarits.map((g) => (
              <option key={g.id} value={g.id}>
                {g.nom}
              </option>
            ))}
          </select>
        </Champ>
        <Champ libelle="Client">
          <input className={SAISIE} value={client} onChange={(e) => setClient(e.target.value)} />
        </Champ>
        <Champ libelle="Résultat attendu">
          <input className={SAISIE} value={objectif} onChange={(e) => setObjectif(e.target.value)} />
        </Champ>
        <Champ libelle="Début">
          <input type="date" className={SAISIE} value={debut} onChange={(e) => setDebut(e.target.value)} />
        </Champ>
        <Champ libelle="Fin">
          <input type="date" className={SAISIE} value={fin} onChange={(e) => setFin(e.target.value)} />
        </Champ>
      </div>
      {choisi?.description && <p className="mt-3 text-xs text-muted-foreground">{choisi.description}</p>}
      {choisi?.etancheite_recommandee && (
        <p className="mt-1 text-xs text-muted-foreground">Ce type de projet est confidentiel par défaut : seuls ses membres le voient.</p>
      )}
      {erreur && <p className="mt-2 text-xs text-[color:var(--mb-danger)]">{erreur}</p>}
      <div className="mt-3">
        <button type="button" className="mb-btn-accent" disabled={!nom.trim() || !gabarit} onClick={valider}>
          <Plus className="h-4 w-4" /> Créer le projet
        </button>
      </div>
    </Panneau>
  );
}

function Portefeuille({
  projets,
  totaux,
  catalogue,
  ouvrir,
}: {
  projets: ResumeProjet[];
  totaux: Record<string, number>;
  catalogue: Catalogue;
  ouvrir: (id: string) => void;
}) {
  const nomGabarit = (id: string) => catalogue.gabarits.find((g) => g.id === id)?.nom ?? id;
  return (
    <Panneau
      titre={`Portefeuille (${projets.length})`}
      action={
        <div className="flex gap-3">
          {Object.keys(SANTES).map((s) => (
            <span key={s} className="flex items-center gap-1 text-xs text-muted-foreground">
              <Sante valeur={s} /> {totaux[s] ?? 0}
            </span>
          ))}
        </div>
      }
    >
      {projets.length === 0 ? (
        <p className="text-muted-foreground">Aucun projet pour l'instant. Créez le premier ci-dessous.</p>
      ) : (
        <table className="w-full text-left">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="py-1.5 font-medium">Projet</th>
              <th className="font-medium">Type</th>
              <th className="font-medium">Client</th>
              <th className="font-medium">Statut</th>
              <th className="font-medium">Santé</th>
              <th className="font-medium">Fin</th>
              <th className="font-medium">Équipe</th>
            </tr>
          </thead>
          <tbody>
            {projets.map((p) => (
              <tr
                key={p.id}
                className="cursor-pointer border-t border-border hover:bg-[color:var(--mb-raised)]"
                onClick={() => ouvrir(p.id)}
              >
                <td className="py-2 font-medium text-foreground">{p.nom}</td>
                <td>{nomGabarit(p.gabarit_id)}</td>
                <td>{p.client || "—"}</td>
                <td>{STATUTS[p.statut] ?? p.statut}</td>
                <td title={p.raisons.join(" · ")}>
                  <Sante valeur={p.sante} />
                  {p.actions_en_retard > 0 && (
                    <span className="ml-2 text-xs text-muted-foreground">{p.actions_en_retard} en retard</span>
                  )}
                </td>
                <td>
                  {p.date_fin || "—"}
                  {p.jours_restants !== null && p.jours_restants >= 0 && (
                    <span className="ml-1 text-xs text-muted-foreground">({p.jours_restants} j)</span>
                  )}
                </td>
                <td>{p.membres}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panneau>
  );
}

// ----------------------------------------------------------------------------------------- fiche

const ONGLETS = ["Vue d'ensemble", "Équipe", "Cahier des charges", "Amendements", "Groupes", "Documents", "Carnet"] as const;
type Onglet = (typeof ONGLETS)[number];

function FicheProjetVue({
  id,
  catalogue,
  agents,
  fermer,
}: {
  id: string;
  catalogue: Catalogue;
  agents: string[];
  fermer: () => void;
}) {
  const [fiche, setFiche] = useState<FicheProjet | null>(null);
  const [onglet, setOnglet] = useState<Onglet>("Vue d'ensemble");
  const [erreur, setErreur] = useState("");
  const [occupe, setOccupe] = useState(false);

  const charger = useCallback(async () => {
    try {
      setFiche(await fetchJSON<FicheProjet>(`/api/projets/${encodeURIComponent(id)}`));
      setErreur("");
    } catch (e) {
      setErreur(message(e));
    }
  }, [id]);
  useEffect(() => {
    void charger();
  }, [charger]);

  const agir = async (fn: () => Promise<unknown>) => {
    setOccupe(true);
    setErreur("");
    try {
      await fn();
      await charger();
    } catch (e) {
      setErreur(message(e));
    } finally {
      setOccupe(false);
    }
  };

  if (!fiche) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        {erreur || (
          <>
            <Loader2 className="h-4 w-4 animate-spin" /> Chargement du projet…
          </>
        )}
      </div>
    );
  }

  const gabarit = catalogue.gabarits.find((g) => g.id === fiche.gabarit_id);
  const membres = fiche.membres;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <button type="button" className="text-xs text-muted-foreground hover:underline" onClick={fermer}>
            ← Tous les projets
          </button>
          <h1 className="mt-1 text-xl font-semibold text-foreground">{fiche.nom}</h1>
          <p className="text-[13px] text-muted-foreground">
            {gabarit?.nom ?? fiche.gabarit_id}
            {fiche.client && ` · ${fiche.client}`}
            {fiche.date_fin && ` · fin le ${fiche.date_fin}`}
            {fiche.confidentiel ? " · confidentiel" : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Sante valeur={fiche.sante} />
          <select
            className={SAISIE}
            value={fiche.statut}
            aria-label="Statut du projet"
            onChange={(e) => agir(() => envoyer(`/api/projets/${id}`, "PATCH", { statut: e.target.value }))}
          >
            {Object.entries(STATUTS).map(([s, libelle]) => (
              <option key={s} value={s}>
                {libelle}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="mb-chip"
            disabled={occupe}
            title="Met à jour la santé, le registre et la charte des groupes, et relance les retards"
            onClick={() => agir(() => envoyer(`/api/projets/${id}/pilote`, "POST"))}
          >
            {occupe ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />} Lancer le pilote
          </button>
        </div>
      </div>

      {erreur && <p className="text-xs text-[color:var(--mb-danger)]">{erreur}</p>}

      <div role="tablist" className="flex flex-wrap gap-1">
        {ONGLETS.map((o) => (
          <button key={o} role="tab" type="button" className="mb-tab" aria-selected={onglet === o} onClick={() => setOnglet(o)}>
            {o}
          </button>
        ))}
      </div>

      {onglet === "Vue d'ensemble" && <VueEnsemble fiche={fiche} cloreEntree={(n) => agir(() => envoyer(`/api/projets/${id}/registre/${n}/clore`, "POST"))} />}
      {onglet === "Équipe" && (
        <Equipe
          membres={membres}
          catalogue={catalogue}
          gabarit={gabarit}
          agents={agents}
          ajouter={(m) => agir(() => envoyer(`/api/projets/${id}/membres`, "POST", m))}
          retirer={(m) =>
            agir(() =>
              envoyer(`/api/projets/${id}/membres/${encodeURIComponent(m.membre_id)}?role_id=${encodeURIComponent(m.role_id)}`, "DELETE"),
            )
          }
        />
      )}
      {onglet === "Cahier des charges" && (
        <Cahier
          fiche={fiche}
          proposer={(exigences, motif) => agir(() => envoyer(`/api/projets/${id}/cahier`, "POST", { exigences, motif }))}
          decider={(version, accepte) => agir(() => envoyer(`/api/projets/${id}/cahier/${version}/decision`, "POST", { accepte }))}
        />
      )}
      {onglet === "Amendements" && <Amendements fiche={fiche} agir={agir} />}
      {onglet === "Groupes" && <Groupes fiche={fiche} catalogue={catalogue} agir={agir} />}
      {onglet === "Documents" && <Documents fiche={fiche} agir={agir} />}
      {onglet === "Carnet" && (
        <Panneau titre="Carnet du projet (ce que lisent les agents)">
          <pre className="whitespace-pre-wrap font-sans text-[13px] text-foreground">{fiche.carnet}</pre>
        </Panneau>
      )}
    </div>
  );
}

function VueEnsemble({ fiche, cloreEntree }: { fiche: FicheProjet; cloreEntree: (id: number) => void }) {
  const ouvertes = fiche.registre.filter((r) => r.statut === "ouvert");
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panneau titre="Santé">
        <Sante valeur={fiche.sante_detail.sante} />
        {fiche.sante !== fiche.sante_detail.sante && (
          <p className="mt-1 text-xs text-muted-foreground">Santé posée à la main : « {SANTES[fiche.sante]?.libelle ?? fiche.sante} ».</p>
        )}
        <ul className="mt-2 list-disc pl-5 text-muted-foreground">
          {fiche.sante_detail.raisons.length ? fiche.sante_detail.raisons.map((r) => <li key={r}>{r}</li>) : <li>Rien à signaler.</li>}
        </ul>
        {fiche.objectif && (
          <p className="mt-3">
            <span className="text-muted-foreground">Résultat attendu : </span>
            {fiche.objectif}
          </p>
        )}
      </Panneau>
      <Panneau titre="Jalons">
        <ul className="flex flex-col gap-1">
          {fiche.jalons.map((j) => (
            <li key={j.nom} className="flex justify-between">
              <span className="flex items-center gap-1.5">
                {["atteint", "fait", "termine"].includes(j.statut) ? <CheckCircle2 className="h-3.5 w-3.5 text-[color:var(--mb-ok)]" /> : <CircleDot className="h-3.5 w-3.5 text-muted-foreground" />}
                {j.nom}
              </span>
              <span className="text-muted-foreground">{j.echeance || "—"}</span>
            </li>
          ))}
        </ul>
      </Panneau>
      <div className="lg:col-span-2">
        <Panneau titre={`Registre (${ouvertes.length} ouvert${ouvertes.length > 1 ? "s" : ""})`}>
          <p className="mb-2 text-xs text-muted-foreground">
            Rempli tout seul par les messages typés des groupes : [DÉCISION], [ACTION] @agent AAAA-MM-JJ, [RISQUE], [BLOCAGE], [LEÇON]…
          </p>
          {ouvertes.length === 0 ? (
            <p className="text-muted-foreground">Rien d'ouvert.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {ouvertes.map((r) => (
                <li key={r.id} className="flex items-start justify-between gap-3 py-1.5">
                  <span>
                    <span className="mr-2 text-xs font-semibold uppercase text-muted-foreground">{TYPES_REGISTRE[r.type] ?? r.type}</span>
                    {r.texte}
                    {r.responsable && <span className="ml-2 text-xs text-muted-foreground">@{r.responsable}</span>}
                    {r.echeance && <span className="ml-2 text-xs text-muted-foreground">pour le {r.echeance}</span>}
                  </span>
                  <button type="button" className="mb-btn-ghost text-xs" onClick={() => cloreEntree(r.id)}>
                    Clore
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panneau>
      </div>
    </div>
  );
}

function Equipe({
  membres,
  catalogue,
  gabarit,
  agents,
  ajouter,
  retirer,
}: {
  membres: Membre[];
  catalogue: Catalogue;
  gabarit?: Gabarit;
  agents: string[];
  ajouter: (m: { membre_id: string; nature: string; role_id: string }) => void;
  retirer: (m: Membre) => void;
}) {
  const [nature, setNature] = useState("agent");
  const [membre, setMembre] = useState("");
  const rolesAgents = useMemo(() => {
    const proposes = new Set(gabarit?.roles ?? []);
    return [...catalogue.roles].sort((a, b) => Number(proposes.has(b.id)) - Number(proposes.has(a.id)));
  }, [catalogue.roles, gabarit]);
  const roles = nature === "agent" ? rolesAgents : catalogue.roles_humains;
  const [role, setRole] = useState("");
  const nomRole = (id: string) => [...catalogue.roles, ...catalogue.roles_humains].find((r) => r.id === id)?.nom ?? id;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panneau titre={`Équipe (${membres.length})`}>
        <ul className="flex flex-col divide-y divide-border">
          {membres.map((m) => (
            <li key={`${m.membre_id}:${m.role_id}`} className="flex items-center justify-between py-1.5">
              <span>
                <span className="font-medium text-foreground">{m.nature === "agent" ? `@${m.membre_id}` : m.membre_id}</span>
                <span className="ml-2 text-muted-foreground">{nomRole(m.role_id)}</span>
                {m.niveau_action !== null && <span className="ml-2 text-xs text-muted-foreground">niveau {m.niveau_action}</span>}
              </span>
              <button type="button" className="mb-btn-ghost text-xs" onClick={() => retirer(m)}>
                Retirer
              </button>
            </li>
          ))}
        </ul>
      </Panneau>
      <Panneau titre="Ajouter à l'équipe">
        <div className="flex flex-col gap-3">
          <Champ libelle="Qui">
            <select className={SAISIE} value={nature} onChange={(e) => { setNature(e.target.value); setRole(""); }}>
              <option value="agent">Un agent</option>
              <option value="humain">Une personne</option>
            </select>
          </Champ>
          <Champ libelle={nature === "agent" ? "Agent" : "Compte"}>
            <input className={SAISIE} list="projets-agents" value={membre} onChange={(e) => setMembre(e.target.value)} />
            {nature === "agent" && (
              <datalist id="projets-agents">
                {agents.map((a) => (
                  <option key={a} value={a} />
                ))}
              </datalist>
            )}
          </Champ>
          <Champ libelle="Rôle dans ce projet">
            <select className={SAISIE} value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="">Choisir…</option>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.nom}
                  {nature === "agent" && gabarit?.roles?.includes(r.id) ? " ★" : ""}
                </option>
              ))}
            </select>
          </Champ>
          {roles.find((r) => r.id === role)?.mission && (
            <p className="text-xs text-muted-foreground">{roles.find((r) => r.id === role)?.mission}</p>
          )}
          <button
            type="button"
            className="mb-btn-accent self-start"
            disabled={!membre.trim() || !role}
            onClick={() => {
              ajouter({ membre_id: membre.trim(), nature, role_id: role });
              setMembre("");
            }}
          >
            <Plus className="h-4 w-4" /> Ajouter
          </button>
          <p className="text-xs text-muted-foreground">★ rôle prévu pour ce type de projet. Un agent peut tenir des rôles différents dans plusieurs projets.</p>
        </div>
      </Panneau>
    </div>
  );
}

function Cahier({
  fiche,
  proposer,
  decider,
}: {
  fiche: FicheProjet;
  proposer: (e: Exigence[], motif: string) => void;
  decider: (version: number, accepte: boolean) => void;
}) {
  const [texte, setTexte] = useState("");
  const [motif, setMotif] = useState("");
  const brouillon = fiche.versions.find((v) => v.statut === "brouillon");
  const enVigueur = fiche.versions.find((v) => v.statut === "en_vigueur");

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panneau titre={enVigueur ? `Cahier en vigueur (version ${enVigueur.version})` : "Pas encore de cahier validé"}>
        <ul className="flex flex-col divide-y divide-border">
          {fiche.exigences.map((e) => (
            <li key={e.numero} className="py-1.5">
              <span className="mr-2 font-mono text-xs text-muted-foreground">{e.numero}</span>
              <span className="font-medium text-foreground">{e.titre}</span>
              {e.texte && <p className="text-muted-foreground">{e.texte}</p>}
            </li>
          ))}
        </ul>
        {brouillon && (
          <div className="mt-4 rounded-lg border border-border p-3">
            <p className="font-medium text-foreground">Version {brouillon.version} en attente de validation</p>
            <ul className="mt-1 list-disc pl-5 text-muted-foreground">
              {fiche.brouillon.map((e) => (
                <li key={e.numero}>
                  {e.numero} — {e.titre}
                </li>
              ))}
            </ul>
            <div className="mt-2 flex gap-2">
              <button type="button" className="mb-btn-accent" onClick={() => decider(brouillon.version, true)}>
                Valider
              </button>
              <button type="button" className="mb-btn-ghost" onClick={() => decider(brouillon.version, false)}>
                Refuser
              </button>
            </div>
          </div>
        )}
      </Panneau>
      <Panneau titre="Proposer une version complète">
        <p className="mb-2 text-xs text-muted-foreground">Une exigence par ligne : « E1 | Titre | détail ». Pour un changement du client en cours de projet, passez plutôt par Amendements.</p>
        <textarea className={cn(SAISIE, "h-40 w-full font-mono")} value={texte} onChange={(e) => setTexte(e.target.value)} />
        <input className={cn(SAISIE, "mt-2 w-full")} placeholder="Motif (facultatif)" value={motif} onChange={(e) => setMotif(e.target.value)} />
        <button
          type="button"
          className="mb-btn-accent mt-2"
          disabled={!texte.trim()}
          onClick={() => {
            proposer(lireExigences(texte), motif);
            setTexte("");
          }}
        >
          Proposer la version
        </button>
      </Panneau>
    </div>
  );
}

const ETATS_AMENDEMENT: Record<string, string> = {
  soumis: "Déposé, à analyser",
  analyse: "Analysé, à décider",
  accepte: "Accepté, à replanifier",
  refuse: "Refusé",
  applique: "Appliqué",
};
const OPERATIONS: Record<string, string> = {
  creer: "Nouvelle tâche",
  annuler: "Tâche annulée",
  modifier: "Tâche modifiée",
  prevenir: "Agent prévenu (travail en cours)",
  creer_evolution: "Évolution (travail validé conservé)",
};

function Amendements({ fiche, agir }: { fiche: FicheProjet; agir: (fn: () => Promise<unknown>) => void }) {
  const [texte, setTexte] = useState("");
  const [changements, setChangements] = useState<Record<string, string>>({});
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panneau titre="Amendements du client">
        {fiche.amendements.length === 0 && <p className="text-muted-foreground">Aucun amendement.</p>}
        <ul className="flex flex-col gap-3">
          {[...fiche.amendements].reverse().map((a) => (
            <li key={a.id} className="rounded-lg border border-border p-3">
              <div className="flex justify-between gap-2">
                <span className="text-foreground">{a.texte}</span>
                <span className="whitespace-nowrap text-xs text-muted-foreground">{ETATS_AMENDEMENT[a.statut] ?? a.statut}</span>
              </div>
              {a.analyse?.plan && a.analyse.plan.length > 0 && (
                <ul className="mt-2 list-disc pl-5 text-xs text-muted-foreground">
                  {a.analyse.plan.map((op, i) => (
                    <li key={i}>
                      {OPERATIONS[op.op] ?? op.op} {op.tache_id || (op.numeros ?? []).join(", ")} — {op.raison}
                    </li>
                  ))}
                </ul>
              )}
              {a.statut === "soumis" && (
                <div className="mt-2">
                  <textarea
                    className={cn(SAISIE, "h-20 w-full font-mono")}
                    placeholder={"+ E5 | Export PDF\n~ E2 | Connexion par SMS\n- E3"}
                    value={changements[a.id] ?? ""}
                    onChange={(e) => setChangements({ ...changements, [a.id]: e.target.value })}
                  />
                  <button
                    type="button"
                    className="mb-chip mt-1"
                    disabled={!(changements[a.id] ?? "").trim()}
                    onClick={() =>
                      agir(() => envoyer(`/api/projets/amendements/${a.id}/analyse`, "POST", { changements: lireChangements(changements[a.id] ?? "") }))
                    }
                  >
                    Analyser l'impact
                  </button>
                </div>
              )}
              {a.statut === "analyse" && (
                <div className="mt-2 flex gap-2">
                  <button type="button" className="mb-btn-accent" onClick={() => agir(() => envoyer(`/api/projets/amendements/${a.id}/decision`, "POST", { accepte: true }))}>
                    Accepter
                  </button>
                  <button type="button" className="mb-btn-ghost" onClick={() => agir(() => envoyer(`/api/projets/amendements/${a.id}/decision`, "POST", { accepte: false }))}>
                    Refuser
                  </button>
                </div>
              )}
              {a.statut === "accepte" && (
                <button type="button" className="mb-btn-accent mt-2" onClick={() => agir(() => envoyer(`/api/projets/amendements/${a.id}/replanifier`, "POST"))}>
                  <RefreshCw className="h-4 w-4" /> Replanifier les tâches
                </button>
              )}
            </li>
          ))}
        </ul>
      </Panneau>
      <Panneau titre="Nouvel amendement">
        <p className="mb-2 text-xs text-muted-foreground">
          Le client change d'avis ? Décrivez-le. Mbiling analyse l'impact, un humain décide, puis les tâches sont replanifiées sans casser le travail déjà validé. Un [AMENDEMENT] écrit dans un groupe du projet arrive aussi ici.
        </p>
        <textarea className={cn(SAISIE, "h-28 w-full")} value={texte} onChange={(e) => setTexte(e.target.value)} />
        <button
          type="button"
          className="mb-btn-accent mt-2"
          disabled={!texte.trim()}
          onClick={() => {
            agir(() => envoyer(`/api/projets/${fiche.id}/amendements`, "POST", { texte }));
            setTexte("");
          }}
        >
          Déposer
        </button>
      </Panneau>
    </div>
  );
}

function Groupes({ fiche, catalogue, agir }: { fiche: FicheProjet; catalogue: Catalogue; agir: (fn: () => Promise<unknown>) => void }) {
  const [disponibles, setDisponibles] = useState<GroupeDisponible[]>([]);
  const [salle, setSalle] = useState("");
  const [type, setType] = useState("projet");
  const [animateur, setAnimateur] = useState("");
  const [objectif, setObjectif] = useState("");
  const [critere, setCritere] = useState("");
  const [echeance, setEcheance] = useState("");

  useEffect(() => {
    fetchJSON<{ groupes: GroupeDisponible[] }>("/api/projets/groupes-disponibles")
      .then((r) => setDisponibles(r.groupes))
      .catch(() => setDisponibles([]));
  }, [fiche.groupes.length]);

  const libres = disponibles.filter((g) => !g.projet_id || g.projet_id === fiche.id);
  const nomSalle = (id: string) => disponibles.find((g) => g.room_id === id)?.nom ?? id;
  const nomType = (id: string) => catalogue.types_groupe.find((t) => t.id === id)?.nom ?? id;
  const choisi = disponibles.find((g) => g.room_id === salle);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panneau titre={`Groupes du projet (${fiche.groupes.length})`}>
        {fiche.groupes.length === 0 && <p className="text-muted-foreground">Aucun groupe rattaché.</p>}
        <ul className="flex flex-col divide-y divide-border">
          {fiche.groupes.map((g) => (
            <li key={g.room_id} className="py-2">
              <span className="font-medium text-foreground">{nomSalle(g.room_id)}</span>
              <span className="ml-2 text-xs text-muted-foreground">{nomType(g.type_groupe)}</span>
              {g.animateur && <span className="ml-2 text-xs text-muted-foreground">animé par @{g.animateur}</span>}
              {g.objectif && <p className="text-muted-foreground">Résultat attendu : {g.objectif}</p>}
              {g.critere_fin && <p className="text-muted-foreground">Terminé quand : {g.critere_fin}</p>}
            </li>
          ))}
        </ul>
      </Panneau>
      <Panneau titre="Rattacher un groupe">
        <p className="mb-2 text-xs text-muted-foreground">
          Le groupe reçoit aussitôt sa charte : chaque agent y lit son rôle, le résultat attendu, le critère de fin, le carnet du projet et la méthode de travail.
        </p>
        <div className="flex flex-col gap-3">
          <Champ libelle="Groupe">
            <select className={SAISIE} value={salle} onChange={(e) => setSalle(e.target.value)}>
              <option value="">Choisir…</option>
              {libres.map((g) => (
                <option key={g.room_id} value={g.room_id}>
                  {g.nom || g.room_id}
                </option>
              ))}
            </select>
          </Champ>
          <Champ libelle="Type de groupe">
            <select className={SAISIE} value={type} onChange={(e) => setType(e.target.value)}>
              {catalogue.types_groupe.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.nom}
                </option>
              ))}
            </select>
          </Champ>
          <Champ libelle="Animateur">
            <select className={SAISIE} value={animateur} onChange={(e) => setAnimateur(e.target.value)}>
              <option value="">Aucun</option>
              {(choisi?.membres ?? []).map((m) => (
                <option key={m} value={m}>
                  @{m}
                </option>
              ))}
            </select>
          </Champ>
          <Champ libelle="Résultat attendu de ce groupe">
            <input className={SAISIE} value={objectif} onChange={(e) => setObjectif(e.target.value)} />
          </Champ>
          <Champ libelle="Terminé quand (vide : critère par défaut du type)">
            <input className={SAISIE} value={critere} onChange={(e) => setCritere(e.target.value)} />
          </Champ>
          <Champ libelle="Échéance">
            <input type="date" className={SAISIE} value={echeance} onChange={(e) => setEcheance(e.target.value)} />
          </Champ>
          <button
            type="button"
            className="mb-btn-accent self-start"
            disabled={!salle}
            onClick={() =>
              agir(() =>
                envoyer(`/api/projets/${fiche.id}/groupes`, "POST", {
                  room_id: salle,
                  type_groupe: type,
                  animateur,
                  objectif,
                  critere_fin: critere,
                  echeance,
                }),
              )
            }
          >
            Rattacher et publier la charte
          </button>
        </div>
      </Panneau>
    </div>
  );
}

const LECTURES: Record<string, string> = {
  texte: "lu par les agents",
  image: "image",
  non_lu: "format non lu",
  erreur: "texte non extrait",
};

function taille(octets: number): string {
  if (octets < 1024) return `${octets} o`;
  if (octets < 1024 * 1024) return `${Math.round(octets / 1024)} Ko`;
  return `${(octets / 1024 / 1024).toFixed(1)} Mo`;
}

async function telecharger(d: DocumentProjet) {
  const reponse = await authedFetch(`/api/projets/documents/${encodeURIComponent(d.id)}/fichier`);
  if (!reponse.ok) return;
  const adresse = URL.createObjectURL(await reponse.blob());
  const lien = document.createElement("a");
  lien.href = adresse;
  lien.download = d.nom;
  lien.click();
  setTimeout(() => URL.revokeObjectURL(adresse), 10_000);
}

function Documents({ fiche, agir }: { fiche: FicheProjet; agir: (fn: () => Promise<unknown>) => void }) {
  const [fichiers, setFichiers] = useState<File[]>([]);
  const [categorie, setCategorie] = useState("");
  const [description, setDescription] = useState("");
  const [saisie, setSaisie] = useState(0);

  const deposer = () =>
    agir(async () => {
      for (const f of fichiers) {
        const corps = new FormData();
        corps.append("fichier", f);
        corps.append("categorie", categorie);
        corps.append("description", description);
        await fetchJSON(`/api/projets/${encodeURIComponent(fiche.id)}/documents`, { method: "POST", body: corps });
      }
      setFichiers([]);
      setDescription("");
      setSaisie((n) => n + 1);
    });

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panneau titre={`Bibliothèque (${fiche.documents.length})`}>
        {fiche.documents.length === 0 && <p className="text-muted-foreground">Aucun document. Déposez le cahier des charges, les maquettes, les pièces du client…</p>}
        <ul className="flex flex-col divide-y divide-border">
          {fiche.documents.map((d) => (
            <li key={d.id} className="flex items-start justify-between gap-3 py-2">
              <div className="min-w-0">
                <button type="button" className="font-medium text-foreground hover:underline" onClick={() => telecharger(d)}>
                  {d.nom}
                </button>
                {d.version > 1 && <span className="ml-1.5 text-xs text-muted-foreground">v{d.version}</span>}
                <p className="text-xs text-muted-foreground">
                  {[d.categorie, taille(d.taille), LECTURES[d.lecture] ?? d.lecture, d.ajoute_par && `par ${d.ajoute_par}`].filter(Boolean).join(" · ")}
                </p>
                {d.description && <p className="text-xs text-muted-foreground">{d.description}</p>}
                {d.apercu && <p className="truncate text-xs text-muted-foreground/80">{d.apercu}</p>}
              </div>
              <button type="button" className="mb-btn-ghost text-xs" onClick={() => agir(() => envoyer(`/api/projets/documents/${encodeURIComponent(d.id)}`, "DELETE"))}>
                Retirer
              </button>
            </li>
          ))}
        </ul>
      </Panneau>
      <Panneau titre="Déposer des documents">
        <p className="mb-2 text-xs text-muted-foreground">
          Les agents du projet voient la liste dans leur carnet et lisent le texte des fichiers (texte, Word, Excel ; PDF quand le lecteur est installé) pour citer leurs sources. Déposer un fichier du même nom crée une nouvelle version sans effacer l'ancienne.
        </p>
        <div className="flex flex-col gap-3">
          <input key={saisie} type="file" multiple className="text-[13px]" onChange={(e) => setFichiers(Array.from(e.target.files ?? []))} />
          <Champ libelle="Catégorie">
            <input className={SAISIE} list="projets-categories" value={categorie} onChange={(e) => setCategorie(e.target.value)} />
            <datalist id="projets-categories">
              {fiche.categories_documents.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </Champ>
          <Champ libelle="Description (facultatif)">
            <input className={SAISIE} value={description} onChange={(e) => setDescription(e.target.value)} />
          </Champ>
          <button type="button" className="mb-btn-accent self-start" disabled={fichiers.length === 0} onClick={deposer}>
            <Plus className="h-4 w-4" /> Déposer {fichiers.length > 1 ? `${fichiers.length} fichiers` : ""}
          </button>
        </div>
      </Panneau>
    </div>
  );
}

// ------------------------------------------------------------------------------------------ page

export default function ProjetsPage() {
  const [params, setParams] = useSearchParams();
  const ouvert = params.get("projet") ?? "";
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null);
  const [vue, setVue] = useState<{ projets: ResumeProjet[]; totaux: Record<string, number> } | null>(null);
  const [agents, setAgents] = useState<string[]>([]);
  const [erreur, setErreur] = useState("");

  const charger = useCallback(async () => {
    try {
      const [c, v] = await Promise.all([
        fetchJSON<Catalogue>("/api/projets/catalogue"),
        fetchJSON<{ projets: ResumeProjet[]; totaux: Record<string, number> }>("/api/projets"),
      ]);
      setCatalogue(c);
      setVue(v);
      setErreur("");
    } catch (e) {
      setErreur(message(e));
    }
  }, []);

  useEffect(() => {
    void charger();
    fetchJSON<{ profiles: { name: string }[] }>("/api/profiles")
      .then((r) => setAgents(r.profiles.map((p) => p.name)))
      .catch(() => setAgents([]));
  }, [charger]);

  const ouvrir = (id: string) => setParams(id ? { projet: id } : {});

  if (!catalogue || !vue) {
    return (
      <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
        {erreur ? (
          <>
            <AlertTriangle className="h-4 w-4" /> {erreur}
          </>
        ) : (
          <>
            <Loader2 className="h-4 w-4 animate-spin" /> Chargement des projets…
          </>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      {ouvert ? (
        <FicheProjetVue
          id={ouvert}
          catalogue={catalogue}
          agents={agents}
          fermer={() => {
            ouvrir("");
            void charger();
          }}
        />
      ) : (
        <>
          <div className="flex items-center gap-2">
            <FolderKanban className="h-5 w-5 text-muted-foreground" />
            <h1 className="text-xl font-semibold text-foreground">Projets</h1>
          </div>
          {erreur && <p className="text-xs text-[color:var(--mb-danger)]">{erreur}</p>}
          <Portefeuille projets={vue.projets} totaux={vue.totaux} catalogue={catalogue} ouvrir={ouvrir} />
          <NouveauProjet catalogue={catalogue} creer={(id) => ouvrir(id)} />
        </>
      )}
    </div>
  );
}
