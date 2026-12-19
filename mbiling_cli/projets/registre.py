"""Registre d'un groupe : lire les messages typés ([DÉCISION], [ACTION]…) et les inscrire au projet.

Les étiquettes viennent du catalogue (``types_contribution``) ; seules celles qui ont un ``registre`` non vide
sont inscrites. Une [ACTION] garde son responsable (première @mention) et son échéance (AAAA-MM-JJ).
Un [AMENDEMENT] écrit par un humain du groupe devient un amendement déposé sur le projet.
"""

from __future__ import annotations

import re
import sqlite3
import unicodedata
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from typing import Any

from mbiling_cli.projets import amendements, stockage
from mbiling_cli.projets.catalogue import Catalogue

_MENTION = re.compile(r"@([A-Za-z0-9][A-Za-z0-9._:-]*)")
_DATE = re.compile(r"\b(\d{4}-\d{2}-\d{2})\b")
_LIMITE_TEXTE = 2000


def _sans_accents(texte: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", texte) if unicodedata.category(c) != "Mn").casefold()


@dataclass(frozen=True)
class Entree:
    type: str
    texte: str
    responsable: str = ""
    echeance: str = ""


def lire_message(texte: str, catalogue: Catalogue) -> list[Entree]:
    """Découpe un message en segments typés. Le texte avant la première étiquette est ignoré."""
    types = {_sans_accents(t["etiquette"]): str(t.get("registre") or "")
             for t in catalogue.liste("types_contribution")}
    if not types:
        return []
    motif = re.compile(r"\[\s*([^\]\n]{1,40}?)\s*\]")
    reperes = [(m.start(), m.end(), types.get(_sans_accents(m.group(1)))) for m in motif.finditer(texte)]
    reperes = [r for r in reperes if r[2] is not None]
    entrees: list[Entree] = []
    for index, (debut, fin, registre) in enumerate(reperes):
        suite = reperes[index + 1][0] if index + 1 < len(reperes) else len(texte)
        segment = texte[fin:suite].strip()
        if not registre or not segment:
            continue
        responsable = ""
        if registre == "action" and (mention := _MENTION.search(segment)):
            responsable = mention.group(1)
        echeance = m.group(1) if (m := _DATE.search(segment)) else ""
        entrees.append(Entree(registre, segment[:_LIMITE_TEXTE], responsable, echeance))
    return entrees


def synchroniser(conn: sqlite3.Connection, catalogue: Catalogue, *, room_db_path: Any, room_id: str,
                 handles: Mapping[str, str] | None = None, limite: int = 500) -> dict[str, int]:
    """Lit les nouveaux messages d'un groupe rattaché à un projet et tient son registre à jour.

    ``handles`` : member_id → @handle, pour nommer l'auteur d'un message d'agent. Idempotent : chaque message
    n'est inscrit qu'une fois, et la position lue est gardée dans le lien du groupe.
    """
    from gateway import hosted_rooms

    lien = stockage.groupe(conn, room_id)
    if lien is None:
        return {"lus": 0, "inscrits": 0, "amendements": 0}
    projet_id, depuis = lien["projet_id"], int(lien["dernier_seq"])
    page = hosted_rooms.read_events(room_db_path, room_id=room_id, since_seq=depuis, limit=limite)
    handles = dict(handles or {})
    lus = inscrits = deposes = 0
    for evenement in page["events"]:
        lus += 1
        if evenement["kind"] not in ("message.member", "message.user"):
            continue
        texte = str(evenement["payload"].get("text") or "")
        humain = evenement["kind"] == "message.user"
        auteur = ("humain:" + str(evenement["actor"].get("id") or "") if humain
                  else handles.get(str(evenement["payload"].get("member_id")), str(evenement["payload"].get("member_id"))))
        for entree in lire_message(texte, catalogue):
            if entree.type == "amendement":
                if humain:  # un agent propose ; seul un humain amende le besoin
                    amendements.deposer(conn, catalogue, projet_id, texte=entree.texte, auteur=auteur,
                                        source_event_id=str(evenement["event_id"]), verifier_droit=False)
                    deposes += 1
                continue
            if stockage.ajouter_au_registre(conn, projet_id, type=entree.type, texte=entree.texte, auteur=auteur,
                                            room_id=room_id, event_id=str(evenement["event_id"]),
                                            responsable=entree.responsable, echeance=entree.echeance):
                inscrits += 1
    if page["events"]:
        stockage.avancer_groupe(conn, room_id, int(page["events"][-1]["seq"]))
    return {"lus": lus, "inscrits": inscrits, "amendements": deposes}


def resume(conn: sqlite3.Connection, projet_id: str, *, par_type: int = 8,
           types: Iterable[str] = ("decision", "action", "blocage", "question", "risque", "livrable", "lecon")
           ) -> list[str]:
    """Le registre ouvert, en lignes courtes, pour le carnet donné aux agents."""
    noms = {"decision": "Décisions", "action": "Actions ouvertes", "blocage": "Blocages",
            "question": "Questions ouvertes", "risque": "Risques", "livrable": "Livrables annoncés",
            "lecon": "Leçons notées"}
    lignes: list[str] = []
    for type_ in types:
        entrees = stockage.registre(conn, projet_id, types=[type_], limite=par_type)
        if not entrees:
            continue
        lignes.append(f"{noms.get(type_, type_)} :")
        for e in reversed(entrees):
            extra = " ".join(x for x in (f"@{e['responsable']}" if e["responsable"] else "",
                                         f"échéance {e['echeance']}" if e["echeance"] else "") if x)
            lignes.append(f"  - #{e['id']} {e['texte'][:300]}" + (f" ({extra})" if extra else ""))
    return lignes
