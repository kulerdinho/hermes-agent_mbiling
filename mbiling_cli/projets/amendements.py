"""Amendements : le client change d'avis sans que rien de validé ne casse.

Déroulé : ``deposer`` (le texte du client) → ``proposer_changements`` (l'agent chef de projet traduit le texte
en exigences ajoutées, modifiées, abandonnées : une version N+1 en brouillon et son analyse d'impact) →
``decider`` (l'humain désigné par le gabarit accepte ou refuse) → ``appliquer_plan`` (replanification).

Règles fixes de la replanification :
- tâche à faire : modifiée ou annulée directement ;
- tâche en cours : son agent est prévenu, il finit son étape sans casser puis s'adapte ;
- tâche terminée ou livrable validé : jamais modifié ; une tâche d'évolution est créée, avec non-régression ;
- exigence nouvelle : une tâche de découpage est confiée au chef de projet ;
- nouvelle date de fin : n'est appliquée qu'avec la décision humaine.
"""

from __future__ import annotations

import json
import secrets
import sqlite3
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import asdict, dataclass, field
from typing import Any, Protocol

from mbiling_cli.projets import stockage
from mbiling_cli.projets.catalogue import Catalogue
from mbiling_cli.projets.stockage import ProjetError

# Statuts du tableau de tâches, regroupés pour la replanification (mécanisme, pas valeur métier).
A_FAIRE = frozenset({"triage", "todo", "ready", "scheduled", "blocked"})
EN_COURS = frozenset({"running", "review"})
TERMINEES = frozenset({"done"})
_CHAMPS_COMPARES = ("titre", "texte", "priorite", "criteres")


def difference(ancienne: Sequence[Mapping[str, Any]], nouvelle: Sequence[Mapping[str, Any]]) -> dict[str, list[str]]:
    """Numéros ajoutés, modifiés et abandonnés entre deux versions du cahier des charges."""
    avant = {str(e["numero"]): e for e in ancienne if e.get("statut") != "abandonnee"}
    apres = {str(e["numero"]): e for e in nouvelle if e.get("statut") != "abandonnee"}
    modifiees = [n for n in sorted(set(avant) & set(apres))
                 if any(str(avant[n].get(c) or "") != str(apres[n].get(c) or "") for c in _CHAMPS_COMPARES)]
    return {"ajoutees": sorted(set(apres) - set(avant)), "modifiees": modifiees,
            "abandonnees": sorted(set(avant) - set(apres))}


def analyse_impact(diff: Mapping[str, Sequence[str]], taches_liees: Iterable[Mapping[str, Any]],
                   statuts: Mapping[str, str]) -> dict[str, Any]:
    """Classe les tâches touchées. ``statuts`` donne le statut actuel de chaque tâche du tableau."""
    touchees = set(diff.get("modifiees", ())) | set(diff.get("abandonnees", ()))
    classement: dict[str, list[dict[str, Any]]] = {"a_faire": [], "en_cours": [], "terminees": [], "inconnues": []}
    for tache in taches_liees:
        numeros = set(tache.get("numeros") or ())
        if not numeros & touchees:
            continue
        statut = statuts.get(str(tache["tache_id"]), "")
        entree = {"tache_id": str(tache["tache_id"]), "numeros": sorted(numeros & touchees), "statut": statut,
                  "seulement_abandonnees": numeros <= set(diff.get("abandonnees", ())),
                  "livrable_valide": bool(tache.get("livrable_valide"))}
        if entree["livrable_valide"] or statut in TERMINEES:
            classement["terminees"].append(entree)
        elif statut in EN_COURS:
            classement["en_cours"].append(entree)
        elif statut in A_FAIRE:
            classement["a_faire"].append(entree)
        else:
            classement["inconnues"].append(entree)
    return {"difference": {k: list(v) for k, v in diff.items()}, "taches": classement}


@dataclass(frozen=True)
class Operation:
    op: str            # creer | modifier | annuler | prevenir | creer_evolution
    raison: str
    tache_id: str = ""
    numeros: tuple[str, ...] = ()
    role_id: str = ""


def plan_replanification(analyse: Mapping[str, Any], *, role_pilote: str = "chef_projet") -> list[Operation]:
    diff, classes = analyse["difference"], analyse["taches"]
    plan: list[Operation] = []
    for numero in diff.get("ajoutees", ()):
        plan.append(Operation("creer", f"Exigence {numero} ajoutée : la découper en tâches.", numeros=(numero,),
                              role_id=role_pilote))
    for t in classes["a_faire"]:
        op = "annuler" if t["seulement_abandonnees"] else "modifier"
        plan.append(Operation(op, ("Exigences abandonnées : " if op == "annuler" else "Exigences modifiées : ")
                              + ", ".join(t["numeros"]), tache_id=t["tache_id"], numeros=tuple(t["numeros"])))
    for t in classes["en_cours"]:
        plan.append(Operation("prevenir", "Exigences changées pendant le travail : terminer l'étape en cours sans "
                              "casser, puis s'adapter à la nouvelle version (" + ", ".join(t["numeros"]) + ").",
                              tache_id=t["tache_id"], numeros=tuple(t["numeros"])))
    for t in classes["terminees"] + classes["inconnues"]:
        plan.append(Operation("creer_evolution", "Travail déjà terminé ou validé : ne pas le modifier ; évolution "
                              "avec contrôle de non-régression (" + ", ".join(t["numeros"]) + ").",
                              tache_id=t["tache_id"], numeros=tuple(t["numeros"])))
    return plan


# ------------------------------------------------------------------------------------------ déroulé

def deposer(conn: sqlite3.Connection, catalogue: Catalogue, projet_id: str, *, texte: str, auteur: str,
            nouvelle_date_fin: str = "", source_event_id: str = "", verifier_droit: bool = True) -> str:
    if not texte.strip():
        raise ProjetError("un amendement a besoin d'un texte")
    if verifier_droit:
        stockage.exiger_droit(conn, catalogue, projet_id, auteur, "amender")
    if source_event_id:
        row = conn.execute("SELECT id FROM amendements WHERE source_event_id=?", (source_event_id,)).fetchone()
        if row is not None:
            return str(row["id"])
    amendement_id = "amd-" + secrets.token_hex(6)
    with conn:
        conn.execute("""INSERT INTO amendements (id, projet_id, texte, auteur, version_base, nouvelle_date_fin,
                        cree_le, source_event_id) VALUES (?,?,?,?,?,?,?,?)""",
                     (amendement_id, projet_id, texte.strip(), auteur, stockage.version_en_vigueur(conn, projet_id),
                      nouvelle_date_fin, stockage._maintenant(), source_event_id))
        stockage.journaliser(conn, projet_id, auteur, "amendement_depose", amendement=amendement_id)
    return amendement_id


def amendement(conn: sqlite3.Connection, amendement_id: str) -> dict[str, Any]:
    row = conn.execute("SELECT * FROM amendements WHERE id=?", (amendement_id,)).fetchone()
    if row is None:
        raise ProjetError(f"amendement « {amendement_id} » inconnu")
    return {**dict(row), "analyse": json.loads(row["analyse_json"])}


def amendements(conn: sqlite3.Connection, projet_id: str, statut: str | None = None) -> list[dict[str, Any]]:
    sql, params = "SELECT id FROM amendements WHERE projet_id=?", [projet_id]
    if statut:
        sql, params = sql + " AND statut=?", [*params, statut]
    return [amendement(conn, r["id"]) for r in conn.execute(sql + " ORDER BY cree_le", params)]


def _appliquer_changements(base: Sequence[Mapping[str, Any]], changements: Iterable[Mapping[str, Any]]
                           ) -> list[dict[str, Any]]:
    exigences = {str(e["numero"]): {k: e[k] for k in ("numero", "titre", "texte", "priorite", "criteres",
                                                       "source", "statut")} for e in base}
    for changement in changements:
        action = changement.get("action")
        numero = str(changement.get("numero") or "").strip()
        if not numero:
            raise ProjetError("chaque changement nomme le numéro de l'exigence")
        if action == "ajouter":
            if numero in exigences and exigences[numero]["statut"] != "abandonnee":
                raise ProjetError(f"l'exigence {numero} existe déjà")
            exigences[numero] = {"numero": numero, "titre": str(changement.get("titre") or ""),
                                 "texte": str(changement.get("texte") or ""),
                                 "priorite": str(changement.get("priorite") or ""),
                                 "criteres": str(changement.get("criteres") or ""),
                                 "source": str(changement.get("source") or ""), "statut": "acceptee"}
        elif action == "modifier":
            if numero not in exigences:
                raise ProjetError(f"l'exigence {numero} n'existe pas")
            for champ in ("titre", "texte", "priorite", "criteres", "source"):
                if champ in changement:
                    exigences[numero][champ] = str(changement[champ] or "")
        elif action == "abandonner":
            if numero not in exigences:
                raise ProjetError(f"l'exigence {numero} n'existe pas")
            exigences[numero]["statut"] = "abandonnee"
        else:
            raise ProjetError("action : ajouter, modifier ou abandonner")
    return list(exigences.values())


def proposer_changements(conn: sqlite3.Connection, amendement_id: str, changements: Sequence[Mapping[str, Any]],
                         *, auteur: str, statuts_taches: Mapping[str, str]) -> dict[str, Any]:
    """Crée la version N+1 en brouillon et son analyse d'impact. ``statuts_taches`` vient du tableau."""
    amd = amendement(conn, amendement_id)
    if amd["statut"] not in ("soumis", "analyse"):
        raise ProjetError(f"l'amendement est déjà {amd['statut']}")
    projet_id = amd["projet_id"]
    base = stockage.exigences(conn, projet_id)
    nouvelle = _appliquer_changements(base, changements)
    version = stockage.creer_version(conn, projet_id, nouvelle, auteur=auteur, motif=f"amendement {amendement_id}")
    analyse = analyse_impact(difference(base, nouvelle), stockage.taches(conn, projet_id), statuts_taches)
    analyse["nouvelle_date_fin"] = amd["nouvelle_date_fin"]
    analyse["plan"] = [asdict(op) | {"numeros": list(op.numeros)} for op in plan_replanification(analyse)]
    with conn:
        if amd["version_cible"]:
            conn.execute("UPDATE cahier_versions SET statut='refusee', motif='remplacée par une nouvelle analyse' "
                         "WHERE projet_id=? AND version=? AND statut='brouillon'", (projet_id, amd["version_cible"]))
        conn.execute("UPDATE amendements SET statut='analyse', version_cible=?, analyse_json=? WHERE id=?",
                     (version, json.dumps(analyse, ensure_ascii=False), amendement_id))
        stockage.journaliser(conn, projet_id, auteur, "amendement_analyse", amendement=amendement_id, version=version)
    return analyse


def decider(conn: sqlite3.Connection, catalogue: Catalogue, amendement_id: str, *, accepte: bool, par: str,
            motif: str = "") -> dict[str, Any]:
    """Seul l'humain désigné par le gabarit (``validation_amendement`` : client ou responsable) décide."""
    amd = amendement(conn, amendement_id)
    if amd["statut"] != "analyse":
        raise ProjetError("l'amendement doit être analysé avant d'être décidé")
    projet_id = amd["projet_id"]
    stockage.exiger_droit(conn, catalogue, projet_id, par, "valider_amendement")
    fiche = stockage.projet(conn, projet_id)
    attendu = str(fiche["gabarit"].get("validation_amendement") or "responsable")
    roles = {r["role_id"] for r in stockage.roles_de(conn, projet_id, par) if r["nature"] == "humain"}
    # Le responsable du projet peut toujours trancher ; sinon il faut le rôle prévu par le gabarit.
    if par != fiche["responsable"] and attendu not in roles:
        raise ProjetError(f"cet amendement doit être décidé par le rôle « {attendu} »")
    stockage.decider_version(conn, projet_id, int(amd["version_cible"]), accepte=accepte, par=par, motif=motif)
    with conn:
        conn.execute("UPDATE amendements SET statut=?, decide_par=?, decide_le=?, motif_decision=? WHERE id=?",
                     ("accepte" if accepte else "refuse", par, stockage._maintenant(), motif, amendement_id))
        stockage.journaliser(conn, projet_id, par, "amendement_accepte" if accepte else "amendement_refuse",
                             amendement=amendement_id)
    if accepte and amd["nouvelle_date_fin"]:
        stockage.changer_date_fin(conn, projet_id, amd["nouvelle_date_fin"], valide_par=par)
    return amendement(conn, amendement_id)


class Executeur(Protocol):
    def creer(self, *, titre: str, corps: str, role_id: str) -> str: ...
    def modifier(self, tache_id: str, note: str) -> None: ...
    def annuler(self, tache_id: str, note: str) -> None: ...
    def prevenir(self, tache_id: str, note: str) -> None: ...
    def creer_evolution(self, tache_id: str, *, titre: str, corps: str) -> str: ...


@dataclass
class Bilan:
    faites: list[dict[str, Any]] = field(default_factory=list)
    erreurs: list[dict[str, Any]] = field(default_factory=list)


def appliquer_plan(conn: sqlite3.Connection, amendement_id: str, executeur: Executeur, *, auteur: str) -> Bilan:
    """Exécute la replanification d'un amendement accepté. Chaque opération est journalisée ; une erreur sur
    une tâche n'arrête pas les autres et reste visible dans le bilan."""
    amd = amendement(conn, amendement_id)
    if amd["statut"] != "accepte":
        raise ProjetError("seul un amendement accepté se replanifie")
    projet_id, version = amd["projet_id"], amd["version_cible"]
    exig = {e["numero"]: e for e in stockage.exigences(conn, projet_id, version)}
    bilan = Bilan()
    for brut in amd["analyse"].get("plan", []):
        op = Operation(brut["op"], brut["raison"], brut.get("tache_id", ""), tuple(brut.get("numeros", ())),
                       brut.get("role_id", ""))
        details = "\n".join(f"- {n} : {exig[n]['titre']} — {exig[n]['texte']}".rstrip(" —")
                            for n in op.numeros if n in exig)
        note = f"[Amendement {amendement_id}, version {version}] {op.raison}" + (f"\n{details}" if details else "")
        try:
            if op.op == "creer":
                nouvelle = executeur.creer(titre=f"Exigence {', '.join(op.numeros)} : "
                                           + "; ".join(exig[n]["titre"] for n in op.numeros if n in exig),
                                           corps=note, role_id=op.role_id)
                stockage.lier_tache(conn, projet_id, nouvelle, op.numeros, auteur=auteur, role_id=op.role_id)
                resultat = {"op": op.op, "tache_id": nouvelle}
            elif op.op == "creer_evolution":
                nouvelle = executeur.creer_evolution(op.tache_id, titre=f"Évolution de {op.tache_id} "
                                                     f"({', '.join(op.numeros)})", corps=note)
                stockage.lier_tache(conn, projet_id, nouvelle, op.numeros, auteur=auteur)
                resultat = {"op": op.op, "tache_id": nouvelle, "origine": op.tache_id}
            else:
                getattr(executeur, op.op)(op.tache_id, note)
                if op.op == "modifier":
                    stockage.lier_tache(conn, projet_id, op.tache_id,
                                        [n for t in stockage.taches(conn, projet_id) if t["tache_id"] == op.tache_id
                                         for n in t["numeros"]], auteur=auteur)
                resultat = {"op": op.op, "tache_id": op.tache_id}
            bilan.faites.append(resultat)
        except Exception as exc:  # une tâche en échec n'empêche pas les autres
            bilan.erreurs.append({"op": op.op, "tache_id": op.tache_id, "erreur": str(exc)})
    with conn:
        conn.execute("UPDATE amendements SET statut='applique' WHERE id=?", (amendement_id,))
        stockage.journaliser(conn, projet_id, auteur, "amendement_applique", amendement=amendement_id,
                             faites=bilan.faites, erreurs=bilan.erreurs)
    return bilan


class ExecuteurTableau:
    """Replanification sur le tableau de tâches existant (``mbiling_cli.kanban_db``)."""

    def __init__(self, conn_tableau: sqlite3.Connection, *, auteur: str, projet: Mapping[str, Any],
                 agents_par_role: Mapping[str, str]):
        self.conn, self.auteur, self.projet, self.agents = conn_tableau, auteur, projet, agents_par_role

    def _kb(self):
        from mbiling_cli import kanban_db

        return kanban_db

    def creer(self, *, titre: str, corps: str, role_id: str) -> str:
        return self._kb().create_task(self.conn, title=titre, body=corps, assignee=self.agents.get(role_id) or None,
                                      created_by=self.auteur, triage=True, workspace_kind="scratch")

    def modifier(self, tache_id: str, note: str) -> None:
        self._kb().add_comment(self.conn, tache_id, self.auteur, note)

    def prevenir(self, tache_id: str, note: str) -> None:
        self._kb().add_comment(self.conn, tache_id, self.auteur, note)

    def annuler(self, tache_id: str, note: str) -> None:
        self._kb().add_comment(self.conn, tache_id, self.auteur, note)
        self._kb().archive_task(self.conn, tache_id)

    def creer_evolution(self, tache_id: str, *, titre: str, corps: str) -> str:
        origine = self._kb().get_task(self.conn, tache_id)
        return self._kb().create_task(self.conn, title=titre, body=corps,
                                      assignee=getattr(origine, "assignee", None) if origine else None,
                                      created_by=self.auteur, triage=True, workspace_kind="scratch")


def nouvel_id_evenement() -> str:
    return "projets:" + secrets.token_hex(8)
