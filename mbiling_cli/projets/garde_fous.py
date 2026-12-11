"""Garde-fous de Mbiling Projets : ce qu'un rôle peut faire, selon son niveau d'action et le gabarit.

``evaluer`` rend un verdict : ``autorise``, ``validation`` (une approbation humaine est nécessaire) ou ``refuse``
(le niveau ne le permet pas : l'agent doit le proposer). Les actions listées par le gabarit dans
``actions_validation`` demandent toujours une validation, quel que soit le niveau.

C'est une garantie « de bonne foi » (§14.1 de la conception) : elle oriente l'agent et alimente les
approbations, elle ne remplace ni des comptes à droits minimaux ni, pour les gabarits sensibles, des outils
gardés qui ne donnent jamais les accès de production à l'agent.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from mbiling_cli.projets.catalogue import Catalogue

CIBLES = ("lecture", "brouillon", "test", "reel")


@dataclass(frozen=True)
class Verdict:
    decision: str  # autorise | validation | refuse
    motif: str


def actions_sensibles(gabarit: Mapping[str, Any], action: str) -> list[str]:
    """Les motifs du gabarit que l'action déclenche."""
    trouves = []
    for regle in gabarit.get("actions_validation", []):
        if any(re.search(motif, action, re.IGNORECASE) for motif in regle.get("motifs", [])):
            trouves.append(str(regle.get("motif") or "action sensible"))
    return trouves


def evaluer(catalogue: Catalogue, gabarit: Mapping[str, Any], niveau_action: int, action: str, *,
            cible: str = "reel", livrable_verrouille: bool = False) -> Verdict:
    if cible not in CIBLES:
        raise ValueError(f"cible : {', '.join(CIBLES)}")
    niveau = catalogue.niveau(niveau_action)
    if cible == "lecture":
        return Verdict("autorise", "lecture") if niveau.get("lire") else Verdict("refuse", "lecture non permise")
    if cible == "brouillon":
        return (Verdict("autorise", "brouillon") if niveau.get("proposer")
                else Verdict("refuse", f"niveau « {niveau['nom']} » : observer seulement"))
    if livrable_verrouille:
        return Verdict("refuse", "livrable validé : proposer une évolution au lieu de le modifier")
    if cible == "test" and not niveau.get("executer_test"):
        return Verdict("refuse", f"niveau « {niveau['nom']} » : proposer l'action, ne pas l'exécuter")
    if cible == "reel" and not niveau.get("executer_reel"):
        return Verdict("refuse", f"niveau « {niveau['nom']} » : pas d'action sur le réel ; la proposer"
                       + (" ou l'essayer en test" if niveau.get("executer_test") else ""))
    if sensibles := actions_sensibles(gabarit, action):
        return Verdict("validation", "toujours soumis à validation : " + ", ".join(sensibles))
    if cible == "reel" and not niveau.get("sans_validation"):
        return Verdict("validation", f"niveau « {niveau['nom']} » : action sur le réel validée par un humain")
    return Verdict("autorise", "dans le périmètre du rôle")


def consignes(catalogue: Catalogue, gabarit: Mapping[str, Any], niveau_action: int) -> list[str]:
    """Le texte donné à l'agent : son niveau et la liste des actions toujours soumises à validation."""
    niveau = catalogue.niveau(niveau_action)
    lignes = [f"Ton niveau d'action : {niveau['id']}. {niveau['nom']} — {niveau.get('description', '')}".rstrip()]
    motifs = [str(r.get("motif")) for r in gabarit.get("actions_validation", []) if r.get("motif")]
    if motifs:
        lignes.append("Toujours soumis à validation humaine dans ce projet : " + "; ".join(motifs) + ".")
    return lignes
