"""Pilote automatique d'un projet et portefeuille de l'organisation.

``cycle`` est lancé régulièrement (tâche planifiée, ou ``mbiling projets pilote``) pour chaque projet en cours :
1. il lit les nouveaux messages des groupes du projet et tient le registre à jour ;
2. il calcule la santé du projet (dates, actions en retard, blocages, risques) ;
3. il republie la charte des groupes quand elle a changé ;
4. il publie dans le groupe principal un point d'avancement qui @mentionne les responsables d'actions en
   retard : la mention les fait intervenir, comme un chef de projet humain qui relance.

Les seuils viennent du catalogue (``pilotage``) et du gabarit (``pilotage``) : aucune valeur métier ici.
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
from collections.abc import Mapping
from datetime import date
from typing import Any

from mbiling_cli.projets import charte, registre, stockage
from mbiling_cli.projets.catalogue import Catalogue

_SEUILS_SECOURS = {"jours_alerte_fin": 0, "actions_retard_danger": 1, "blocages_danger": 1, "capacite_agent": 1}


def seuils(catalogue: Catalogue, gabarit: Mapping[str, Any]) -> dict[str, int]:
    valeurs = {**_SEUILS_SECOURS, **dict(catalogue.donnees.get("pilotage") or {}), **dict(gabarit.get("pilotage") or {})}
    return {cle: int(valeur) for cle, valeur in valeurs.items()}


def _date(texte: str) -> date | None:
    try:
        return date.fromisoformat(texte[:10]) if texte else None
    except ValueError:
        return None


def evaluer_sante(conn: sqlite3.Connection, catalogue: Catalogue, projet_id: str, *, aujourdhui: date) -> dict[str, Any]:
    p = stockage.projet(conn, projet_id)
    s = seuils(catalogue, p["gabarit"])
    actions = stockage.registre(conn, projet_id, types=["action"])
    en_retard = [a for a in actions if (d := _date(a["echeance"])) is not None and d < aujourdhui]
    risques = stockage.registre(conn, projet_id, types=["risque"])
    blocages = stockage.registre(conn, projet_id, types=["blocage"])
    fin = _date(p["date_fin"])
    jours_restants = (fin - aujourdhui).days if fin else None
    raisons: list[str] = []
    danger = []
    if jours_restants is not None and jours_restants < 0 and p["statut"] not in ("termine", "archive"):
        danger.append(f"date de fin dépassée de {-jours_restants} jour(s)")
    if en_retard and len(en_retard) >= s["actions_retard_danger"]:
        danger.append(f"{len(en_retard)} action(s) en retard")
    if blocages and len(blocages) >= s["blocages_danger"]:
        danger.append(f"{len(blocages)} blocage(s)")
    surveiller = []
    if en_retard and len(en_retard) < s["actions_retard_danger"]:
        surveiller.append(f"{len(en_retard)} action(s) en retard")
    if blocages and len(blocages) < s["blocages_danger"]:
        surveiller.append(f"{len(blocages)} blocage(s)")
    if risques:
        surveiller.append(f"{len(risques)} risque(s) ouvert(s)")
    if jours_restants is not None and 0 <= jours_restants <= s["jours_alerte_fin"]:
        surveiller.append(f"fin dans {jours_restants} jour(s)")
    sante = "en_danger" if danger else "a_surveiller" if surveiller else "bon"
    raisons = danger + surveiller
    return {"projet_id": projet_id, "sante": sante, "raisons": raisons, "jours_restants": jours_restants,
            "actions_en_retard": en_retard, "risques_ouverts": len(risques), "blocages": len(blocages)}


def point_avancement(conn: sqlite3.Connection, projet_id: str, sante: Mapping[str, Any]) -> str:
    p = stockage.projet(conn, projet_id)
    noms = {"bon": "bonne", "a_surveiller": "à surveiller", "en_danger": "en danger"}
    lignes = [f"[INFO] Point d'avancement du projet « {p['nom']} » : santé {noms.get(sante['sante'], sante['sante'])}"
              + (f" ({'; '.join(sante['raisons'])})" if sante["raisons"] else "") + "."]
    if sante["jours_restants"] is not None:
        lignes.append(f"Jours restants avant la date de fin : {sante['jours_restants']}.")
    version = stockage.version_en_vigueur(conn, projet_id)
    if version:
        lignes.append(f"Cahier des charges en vigueur : version {version}.")
    if sante["actions_en_retard"]:
        lignes.append("Actions en retard — merci de donner l'état, la nouvelle échéance ou le blocage :")
        for a in sante["actions_en_retard"]:
            qui = f"@{a['responsable']}" if a["responsable"] else "(sans responsable)"
            texte = a["texte"]
            if a["responsable"] and texte.startswith(qui):
                texte = texte[len(qui):].lstrip(" :,-")
            lignes.append(f"- {qui} : {texte[:200]} (échéance {a['echeance']})")
    return "\n".join(lignes)


def _charte_a_jour(conn: sqlite3.Connection, catalogue: Catalogue, room_db_path: Any, room_id: str) -> bool:
    """Republie la charte seulement si elle a changé ; renvoie True si elle a été publiée."""
    from gateway import hosted_room_context, hosted_rooms

    etat = hosted_rooms.room_state(room_db_path, room_id=room_id)
    membres = [{"member_id": m.get("member_id"), "profile": m.get("profile"), "handle": m.get("handle")}
               for m in etat.get("members") or ()]
    nouvelle = charte.construire(conn, catalogue, room_id, membres)
    actuelle = hosted_room_context.room_context(room_db_path, room_id=room_id)
    normalisee = hosted_room_context.validate_charter(**nouvelle)
    if all(actuelle.get(cle, "") == normalisee.get(cle, "") for cle in hosted_room_context.CHARTER_LIMITS):
        return False
    # Le dernier numéro du journal rend l'identifiant unique : revenir à une ancienne charte la republie.
    dernier = hosted_rooms.read_events(room_db_path, room_id=room_id, since_seq=0, limit=1)["latest_seq"]
    empreinte = hashlib.sha256((json.dumps(normalisee, sort_keys=True) + f"|{dernier}").encode()).hexdigest()[:32]
    charte.publier(conn, catalogue, room_db_path=room_db_path, room_id=room_id, event_id=f"charte:{empreinte}")
    return True


def cycle(conn: sqlite3.Connection, catalogue: Catalogue, projet_id: str, *, aujourdhui: date,
          room_db_path: Any | None = None, publier_point: bool = True) -> dict[str, Any]:
    from gateway import hosted_room_context, hosted_rooms

    p = stockage.projet(conn, projet_id)
    bilan: dict[str, Any] = {"projet_id": projet_id, "groupes": []}
    groupes = stockage.groupes_du_projet(conn, projet_id) if room_db_path is not None else []
    for lien in groupes:
        etat = hosted_rooms.room_state(room_db_path, room_id=lien["room_id"])
        handles = {str(m.get("member_id")): str(m.get("handle") or m.get("profile") or "")
                   for m in etat.get("members") or ()}
        lus = registre.synchroniser(conn, catalogue, room_db_path=room_db_path, room_id=lien["room_id"],
                                    handles=handles)
        bilan["groupes"].append({"room_id": lien["room_id"], **lus})
    sante = evaluer_sante(conn, catalogue, projet_id, aujourdhui=aujourdhui)
    if not p.get("sante_manuelle") and sante["sante"] != p["sante"]:
        with conn:
            conn.execute("UPDATE projets SET sante=?, modifie_le=? WHERE id=?",
                         (sante["sante"], stockage._maintenant(), projet_id))
            stockage.journaliser(conn, projet_id, "pilote", "sante_calculee", sante=sante["sante"],
                                 raisons=sante["raisons"])
    bilan["sante"] = {k: v for k, v in sante.items() if k != "actions_en_retard"}
    bilan["actions_en_retard"] = len(sante["actions_en_retard"])
    publiees = []
    for lien in groupes:
        if _charte_a_jour(conn, catalogue, room_db_path, lien["room_id"]):
            publiees.append(lien["room_id"])
    bilan["chartes_publiees"] = publiees
    principal = next((g for g in groupes if g["type_groupe"] == "projet"), groupes[0] if groupes else None)
    if publier_point and principal is not None and (sante["sante"] != "bon" or sante["actions_en_retard"]):
        evenement = hosted_room_context.post_scheduled_message(
            room_db_path, room_id=principal["room_id"], job_id=f"pilote-{projet_id}", job_name="Pilote du projet",
            run_key=f"{projet_id}:{aujourdhui.isoformat()}", text=point_avancement(conn, projet_id, sante))
        bilan["point_publie"] = {"room_id": principal["room_id"], "seq": evenement["seq"]}
    stockage.journaliser(conn, projet_id, "pilote", "cycle", jour=aujourdhui.isoformat(),
                         sante=sante["sante"], chartes=publiees)
    return bilan


def cycle_tous(conn: sqlite3.Connection, catalogue: Catalogue, *, aujourdhui: date,
               room_db_path: Any | None = None) -> list[dict[str, Any]]:
    resultats = []
    for p in stockage.lister_projets(conn, statuts=("en_cours",)):
        try:
            resultats.append(cycle(conn, catalogue, p["id"], aujourdhui=aujourdhui, room_db_path=room_db_path))
        except Exception as exc:  # un projet en échec n'arrête pas le pilotage des autres
            resultats.append({"projet_id": p["id"], "erreur": str(exc)})
    return resultats


# ------------------------------------------------------------------------------------------ portefeuille

def portefeuille(conn: sqlite3.Connection, catalogue: Catalogue, *, aujourdhui: date,
                 visible_pour: str | None = None) -> dict[str, Any]:
    projets = []
    for p in stockage.lister_projets(conn, visible_pour=visible_pour):
        sante = evaluer_sante(conn, catalogue, p["id"], aujourdhui=aujourdhui)
        fiche = stockage.projet(conn, p["id"])
        projets.append({**p, "sante_calculee": sante["sante"], "sante": fiche["sante"], "raisons": sante["raisons"],
                        "jours_restants": sante["jours_restants"], "actions_en_retard": len(sante["actions_en_retard"]),
                        "membres": len(stockage.membres(conn, p["id"])),
                        "version_cahier": stockage.version_en_vigueur(conn, p["id"])})
    totaux = {etat: sum(1 for p in projets if p["sante"] == etat) for etat in stockage.SANTES}
    return {"projets": projets, "totaux": totaux}


def charge_agents(conn: sqlite3.Connection, catalogue: Catalogue, *,
                  statuts_taches: Mapping[str, str] | None = None) -> dict[str, dict[str, Any]]:
    """Charge de chaque agent, tous projets confondus, comparée à sa capacité."""
    statuts_taches = statuts_taches or {}
    charges: dict[str, dict[str, Any]] = {}
    agents = conn.execute("SELECT DISTINCT membre_id FROM membres WHERE nature='agent'").fetchall()
    for (agent,) in agents:
        file = charte.mon_travail(conn, agent, statuts_taches=statuts_taches)
        capacite = min((seuils(catalogue, stockage.projet(conn, p["id"])["gabarit"])["capacite_agent"] for p in file),
                       default=seuils(catalogue, {})["capacite_agent"])
        ouvert = sum(len(p["taches"]) + len(p["actions"]) for p in file)
        charges[agent] = {"projets": len(file), "travail_ouvert": ouvert, "capacite": capacite,
                          "surcharge": ouvert > capacite}
    return charges
