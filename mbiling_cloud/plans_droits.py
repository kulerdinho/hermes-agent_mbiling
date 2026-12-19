"""Droits des plans (1b.1), partagés par Management (qui édite les plans) et l'orchestrateur (qui les
applique aux cellules). Le catalogue des droits est un fichier de données : ``catalogue_droits.json``."""
from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

_OUI = {"oui", "true", "1", "on"}
_NON = {"non", "false", "0", "off"}
_ID_LISTE = re.compile(r"[a-z0-9][a-z0-9-]{0,39}")
_AUCUNE = {"aucune", "aucun", "rien"}


def charger_catalogue(chemin: Path | None = None) -> list[dict[str, Any]]:
    chemin = chemin or Path(__file__).with_name("catalogue_droits.json")
    return json.loads(chemin.read_text(encoding="utf-8"))["droits"]


def normaliser(entree: dict[str, Any], valeur: Any) -> Any:
    """Valeur saisie → valeur du droit ; ValueError si refusée. Vide → None (illimité / non accordé).
    Absent (None) d'un plan enregistré avant la création du droit → sa valeur « defaut » s'il en a une."""
    if valeur is None and "defaut" in entree:
        return entree["defaut"]
    if valeur is None or (isinstance(valeur, str) and not valeur.strip()):
        return False if entree["type"] == "interrupteur" else None
    if entree["type"] == "liste":
        return _liste(entree, valeur)
    if entree["type"] == "interrupteur":
        if isinstance(valeur, bool):
            return valeur
        mot = str(valeur).strip().lower()
        if mot in _OUI | _NON:
            return mot in _OUI
        raise ValueError(f"« {entree['libelle']} » : oui ou non.")
    try:
        nombre = int(str(valeur).strip())
    except ValueError:
        nombre = None
    if nombre is None or not entree.get("min", nombre) <= nombre <= entree.get("max", nombre):
        raise ValueError(f"« {entree['libelle']} » doit être un nombre entre {entree.get('min')} et {entree.get('max')} "
                         "(vide : illimité).")
    return nombre


def _liste(entree: dict[str, Any], valeur: Any) -> list[str]:
    """Identifiants séparés par des espaces ou des virgules ; « aucune » : liste vide."""
    morceaux = valeur if isinstance(valeur, list) else str(valeur).replace(",", " ").split()
    if [m for m in morceaux if str(m).lower() in _AUCUNE] == list(morceaux):
        return []
    ids = list(dict.fromkeys(str(m).strip() for m in morceaux))
    if len(ids) > 60 or not all(_ID_LISTE.fullmatch(i) for i in ids):
        raise ValueError(f"« {entree['libelle']} » : identifiants (minuscules, chiffres, -) séparés par des espaces, "
                         "60 au plus (« aucune » : liste vide).")
    return ids


def verifier(catalogue: list[dict[str, Any]], valeurs: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    """Valide les droits d'un plan ; un droit absent de ``valeurs`` est « vide »."""
    propres, erreurs = {}, []
    for entree in catalogue:
        try:
            propres[entree["cle"]] = normaliser(entree, valeurs.get(entree["cle"]))
        except ValueError as erreur:
            erreurs.append(str(erreur))
    inconnus = set(valeurs) - {e["cle"] for e in catalogue}
    erreurs += [f"Droit inconnu : {c}." for c in sorted(inconnus)]
    return propres, erreurs


def configuration(catalogue: list[dict[str, Any]], droits: dict[str, Any]) -> dict[str, Any]:
    """Réglages du moteur imposés par des droits (clé pointée → valeur). Une limite vide n'impose rien ;
    un interrupteur à « non » impose en plus ses réglages « config_si_non » (ex. messageries coupées)."""
    valeurs = {e["config"]: droits[e["cle"]] for e in catalogue
               if e.get("config") and droits.get(e["cle"]) is not None}
    for e in catalogue:
        if e.get("config_si_non") and droits.get(e["cle"]) is False:
            valeurs.update(e["config_si_non"])
    return valeurs
