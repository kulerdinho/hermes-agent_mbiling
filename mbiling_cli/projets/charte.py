"""Charte d'un groupe rattaché à un projet : ce que chaque agent du groupe reçoit à chaque prise de parole.

- ``objective`` / ``end_criterion`` : le résultat attendu du groupe et le critère de fin ;
- ``brief`` : le carnet du projet (état, dates, cahier des charges en vigueur, registre ouvert, garde-fous) ;
- ``roles`` : la fiche de rôle de chaque membre du groupe, par ``member_id`` ;
- ``method`` : la méthode de travail commune, celle du type de groupe, et celle de l'animateur.

La charte est écrite dans le journal du groupe (``gateway.hosted_room_context.set_room_context``) : le planificateur
des discussions reste une fonction pure de l'état durable du groupe. On la republie quand le projet change
(amendement accepté, nouveau membre, registre) ; elle s'applique à partir du message suivant.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Mapping, Sequence
from typing import Any

from mbiling_cli.projets import documents, garde_fous, registre, stockage
from mbiling_cli.projets.catalogue import Catalogue, CatalogueError

_LIMITE_EXIGENCES = 60


def fiche_role(catalogue: Catalogue, gabarit: Mapping[str, Any], role_id: str, niveau_action: int | None, *,
               animateur: bool = False) -> str:
    role = catalogue.role(role_id)
    lignes = [f"{role['nom']} — {role.get('mission', '')}".rstrip(" —")]
    for titre, cle in (("Responsabilités", "responsabilites"), ("Hors de ton périmètre", "hors_perimetre"),
                       ("Livrables", "livrables"), ("Méthode", "methode")):
        if valeurs := role.get(cle):
            lignes.append(f"{titre} : " + "; ".join(valeurs) + ".")
    if role.get("rend_compte_a"):
        lignes.append(f"Tu rends compte à : {role['rend_compte_a']}.")
    if role.get("consulte"):
        lignes.append("Tu consultes : " + ", ".join(role["consulte"]) + ".")
    niveau = int(role.get("niveau_action", 0)) if niveau_action is None else int(niveau_action)
    lignes += garde_fous.consignes(catalogue, gabarit, niveau)
    if animateur:
        lignes += ["Tu es l'animateur de ce groupe."] + catalogue.textes("methode_animateur")
    return "\n".join(lignes)


def carnet(conn: sqlite3.Connection, projet_id: str) -> str:
    """L'état du projet en quelques lignes : ce que l'agent lit avant d'intervenir, au lieu de tout l'historique."""
    p = stockage.projet(conn, projet_id)
    vocabulaire = p["gabarit"].get("vocabulaire") or {}
    lignes = [f"{vocabulaire.get('projet', 'projet').capitalize()} : {p['nom']} ({p['gabarit'].get('nom', '')})",
              f"Objectif : {p['objectif'] or 'à préciser'}"]
    if p["client"]:
        lignes.append(f"{vocabulaire.get('client', 'client').capitalize()} : {p['client']}")
    if p["date_debut"] or p["date_fin"]:
        lignes.append(f"Dates : du {p['date_debut'] or '?'} au {p['date_fin'] or '?'}")
    lignes.append(f"Statut : {p['statut']} ; santé : {p['sante']}")
    for champ in p["gabarit"].get("champs", []):
        if valeur := p["champs"].get(champ["id"]):
            lignes.append(f"{champ['libelle']} : {valeur}")
    if jalons := [j for j in stockage.jalons(conn, projet_id)]:
        lignes.append("Jalons : " + "; ".join(
            f"{j['nom']}" + (f" ({j['echeance']})" if j["echeance"] else "") + (f" [{j['statut']}]") for j in jalons))
    version = stockage.version_en_vigueur(conn, projet_id)
    exig = stockage.exigences(conn, projet_id, version) if version else []
    if version:
        actives = [e for e in exig if e["statut"] != "abandonnee"]
        lignes.append(f"Cahier des charges en vigueur : version {version} ({len(actives)} exigences)")
        for e in actives[:_LIMITE_EXIGENCES]:
            lignes.append(f"  {e['numero']} {e['titre']}" + (f" — {e['criteres']}" if e["criteres"] else ""))
        if len(actives) > _LIMITE_EXIGENCES:
            lignes.append(f"  … {len(actives) - _LIMITE_EXIGENCES} autres exigences dans le projet")
    else:
        lignes.append("Cahier des charges : pas encore validé (aucune version en vigueur).")
    if attente := [a for a in conn.execute(
            "SELECT id, statut FROM amendements WHERE projet_id=? AND statut IN ('soumis','analyse')", (projet_id,))]:
        lignes.append("Amendements en attente : " + ", ".join(f"{a['id']} ({a['statut']})" for a in attente))
    lignes += registre.resume(conn, projet_id)
    lignes += documents.lignes_carnet(conn, projet_id)
    if lecons := stockage.lecons(conn, p["gabarit_id"], limite=5):
        lignes.append("Leçons des projets précédents du même type :")
        lignes += [f"  - {lecon['texte'][:300]}" for lecon in lecons]
    return "\n".join(lignes)


def construire(conn: sqlite3.Connection, catalogue: Catalogue, room_id: str,
               membres_groupe: Sequence[Mapping[str, Any]]) -> dict[str, str]:
    """La charte du groupe ``room_id``. ``membres_groupe`` : les membres du groupe tels que le groupe les
    connaît (``member_id``, ``profile``, ``handle``) ; un agent est relié au projet par son profil."""
    lien = stockage.groupe(conn, room_id)
    if lien is None:
        raise stockage.ProjetError("ce groupe n'est rattaché à aucun projet")
    p = stockage.projet(conn, lien["projet_id"])
    type_groupe = catalogue.type_groupe(lien["type_groupe"])
    par_membre: dict[str, list[dict[str, Any]]] = {}
    for m in stockage.membres(conn, p["id"]):
        if m["nature"] == "agent":
            par_membre.setdefault(m["membre_id"], []).append(m)
    roles: dict[str, str] = {}
    for membre in membres_groupe:
        profil, handle = str(membre.get("profile") or ""), str(membre.get("handle") or "")
        lignes_roles = par_membre.get(profil) or par_membre.get(handle) or []
        fiches = []
        for ligne in lignes_roles:
            try:
                fiches.append(fiche_role(catalogue, p["gabarit"], ligne["role_id"], ligne["niveau_action"],
                                         animateur=bool(lien["animateur"]) and lien["animateur"] in (profil, handle)))
            except CatalogueError:
                continue
        if not fiches:
            fiches.append("Tu n'as pas de rôle dans ce projet : n'interviens que si on te le demande, et dis-le.")
        roles[str(membre["member_id"])] = "\n\n".join(fiches)
    methode = catalogue.textes("methode_commune") + list(type_groupe.get("regles", []))
    if lien["animateur"]:
        methode.append(f"L'animateur du groupe est @{lien['animateur']}.")
    if lien["ordre_du_jour"]:
        methode.append("Ordre du jour : " + lien["ordre_du_jour"])
    if lien["echeance"]:
        methode.append(f"Échéance du groupe : {lien['echeance']}.")
    return {
        "group_type": lien["type_groupe"],
        "objective": lien["objectif"] or p["objectif"],
        "end_criterion": lien["critere_fin"] or str(type_groupe.get("critere_fin_defaut") or ""),
        "project_id": p["id"],
        "brief": carnet(conn, p["id"]),
        "roles": json.dumps(roles, ensure_ascii=False, sort_keys=True),
        "method": "\n".join(methode),
    }


def publier(conn: sqlite3.Connection, catalogue: Catalogue, *, room_db_path: Any, room_id: str,
            event_id: str) -> dict[str, Any]:
    """Écrit la charte dans le journal du groupe, en gardant le but, les notes et le routage du groupe."""
    from gateway import hosted_room_context, hosted_rooms

    etat = hosted_rooms.room_state(room_db_path, room_id=room_id)
    membres = [{"member_id": m.get("member_id"), "profile": m.get("profile"), "handle": m.get("handle")}
               for m in etat.get("members") or ()]
    charte = construire(conn, catalogue, room_id, membres)
    actuel = hosted_room_context.room_context(room_db_path, room_id=room_id)
    resultat = hosted_room_context.set_room_context(
        room_db_path, room_id=room_id, event_id=event_id, purpose=actuel["purpose"], notes=actuel["notes"],
        **charte)
    stockage.journaliser(conn, charte["project_id"], "mbiling", "charte_publiee", groupe=room_id, evenement=event_id)
    return resultat


def mon_travail(conn: sqlite3.Connection, membre_id: str, *, statuts_taches: Mapping[str, str] | None = None
                ) -> list[dict[str, Any]]:
    """Une file unique pour un agent sur plusieurs projets : par projet, ses rôles, ses actions ouvertes
    et ses tâches reliées non terminées, triés par date de fin du projet."""
    file = []
    for p in stockage.projets_de_membre(conn, membre_id):
        roles = {r["role_id"] for r in p["roles"]}
        actions = [e for e in stockage.registre(conn, p["id"], types=["action"]) if e["responsable"] == membre_id]
        taches = [t for t in stockage.taches(conn, p["id"]) if t["role_id"] in roles and not t["livrable_valide"]
                  and (statuts_taches or {}).get(t["tache_id"], "") not in ("done", "archived")]
        file.append({**p, "actions": actions, "taches": taches})
    return file
