"""Catalogue de Mbiling Projets : gabarits, rôles, niveaux d'action, types de groupes et de messages.

Les valeurs de départ sont dans ``mbiling_cli/data/projets_catalogue.json``. La clé ``projets.catalogue``
de la configuration (réglage géré poussé par Management, ou réglage propre à l'organisation) les complète :
dans chaque liste, un élément remplace celui qui a le même ``id``, un élément ``{"id": ..., "retire": true}``
le retire, un nouvel ``id`` s'ajoute. Les textes simples (``methode_commune``…) sont remplacés en entier.
Le code ne contient que le mécanisme : aucune valeur métier.
"""

from __future__ import annotations

import copy
import json
import logging
import re
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

LISTES = ("niveaux_action", "types_contribution", "types_groupe", "roles_humains", "roles", "gabarits")
TEXTES = ("methode_commune", "methode_animateur")
_CHEMIN_DEPART = Path(__file__).resolve().parent.parent / "data" / "projets_catalogue.json"


class CatalogueError(ValueError):
    """Catalogue incohérent : référence inconnue, identifiant en double, motif illisible."""


def charger_depart(chemin: Path | None = None) -> dict[str, Any]:
    return json.loads((chemin or _CHEMIN_DEPART).read_text(encoding="utf-8"))


def fusionner(base: Mapping[str, Any], surcharge: Mapping[str, Any] | None) -> dict[str, Any]:
    """Applique ``surcharge`` sur ``base`` sans modifier ni l'une ni l'autre."""
    resultat = copy.deepcopy(dict(base))
    if not surcharge:
        return resultat
    if not isinstance(surcharge, Mapping):
        raise CatalogueError("projets.catalogue doit être un dictionnaire")
    for cle, valeur in surcharge.items():
        if cle in LISTES:
            if not isinstance(valeur, list):
                raise CatalogueError(f"projets.catalogue.{cle} doit être une liste")
            elements = {str(e["id"]): e for e in resultat.get(cle, [])}
            for element in valeur:
                if not isinstance(element, Mapping) or "id" not in element:
                    raise CatalogueError(f"projets.catalogue.{cle} : chaque élément a un id")
                ident = str(element["id"])
                if element.get("retire"):
                    elements.pop(ident, None)
                elif ident in elements:
                    elements[ident] = {**elements[ident], **copy.deepcopy(dict(element))}
                else:
                    elements[ident] = copy.deepcopy(dict(element))
            resultat[cle] = list(elements.values())
        elif cle in TEXTES:
            if not isinstance(valeur, list) or not all(isinstance(ligne, str) for ligne in valeur):
                raise CatalogueError(f"projets.catalogue.{cle} doit être une liste de textes")
            resultat[cle] = list(valeur)
        elif isinstance(valeur, Mapping) and isinstance(resultat.get(cle), Mapping):
            # Réglage partiel (ex. seulement pilotage.capacite_agent) : les autres valeurs restent.
            resultat[cle] = {**resultat[cle], **copy.deepcopy(dict(valeur))}
        elif not cle.startswith("_"):
            resultat[cle] = copy.deepcopy(valeur)
    return resultat


def valider(donnees: Mapping[str, Any]) -> None:
    for liste in LISTES:
        ids = [str(e.get("id")) for e in donnees.get(liste, [])]
        if len(ids) != len(set(ids)):
            raise CatalogueError(f"{liste} : identifiant en double")
    niveaux = {int(n["id"]) for n in donnees.get("niveaux_action", [])}
    roles = {str(r["id"]) for r in donnees.get("roles", [])}
    types_groupe = {str(t["id"]) for t in donnees.get("types_groupe", [])}
    if not niveaux:
        raise CatalogueError("au moins un niveau d'action est nécessaire")
    for role in donnees.get("roles", []):
        if int(role.get("niveau_action", min(niveaux))) not in niveaux:
            raise CatalogueError(f"rôle {role['id']} : niveau d'action inconnu")
    for gabarit in donnees.get("gabarits", []):
        nom = gabarit["id"]
        if inconnus := set(gabarit.get("roles", [])) - roles:
            raise CatalogueError(f"gabarit {nom} : rôles inconnus {sorted(inconnus)}")
        if inconnus := set(gabarit.get("types_groupe", [])) - types_groupe:
            raise CatalogueError(f"gabarit {nom} : types de groupe inconnus {sorted(inconnus)}")
        for regle in gabarit.get("actions_validation", []):
            for motif in regle.get("motifs", []):
                try:
                    re.compile(motif)
                except re.error as exc:
                    raise CatalogueError(f"gabarit {nom} : motif illisible {motif!r} ({exc})") from exc


@dataclass(frozen=True)
class Catalogue:
    donnees: dict[str, Any]

    def _element(self, liste: str, ident: Any) -> dict[str, Any]:
        for element in self.donnees.get(liste, []):
            if str(element["id"]) == str(ident):
                return element
        raise CatalogueError(f"{liste} : « {ident} » inconnu")

    def gabarit(self, ident: str) -> dict[str, Any]:
        return self._element("gabarits", ident)

    def role(self, ident: str) -> dict[str, Any]:
        return self._element("roles", ident)

    def role_humain(self, ident: str) -> dict[str, Any]:
        return self._element("roles_humains", ident)

    def niveau(self, ident: int) -> dict[str, Any]:
        return self._element("niveaux_action", ident)

    def type_groupe(self, ident: str) -> dict[str, Any]:
        return self._element("types_groupe", ident)

    def liste(self, nom: str) -> list[dict[str, Any]]:
        return list(self.donnees.get(nom, []))

    def textes(self, nom: str) -> list[str]:
        return list(self.donnees.get(nom, []))

    def niveau_maximal(self) -> int:
        return max(int(n["id"]) for n in self.donnees["niveaux_action"])


def construire(surcharge: Mapping[str, Any] | None = None, *, depart: Mapping[str, Any] | None = None) -> Catalogue:
    donnees = fusionner(depart if depart is not None else charger_depart(), surcharge)
    valider(donnees)
    return Catalogue(donnees)


def _surcharge_configuree() -> Mapping[str, Any] | None:
    """``projets.catalogue`` de la configuration de la cellule (racine), réglages gérés compris."""
    try:
        from mbiling_cli.config_effective import load_user_config_effective
        from mbiling_constants import get_default_mbiling_root

        config = load_user_config_effective(get_default_mbiling_root() / "config.yaml")
    except Exception:  # configuration illisible : on garde les valeurs de départ
        logger.warning("configuration illisible, catalogue de départ utilisé", exc_info=True)
        return None
    projets = config.get("projets") if isinstance(config, Mapping) else None
    return projets.get("catalogue") if isinstance(projets, Mapping) else None


def charger_catalogue() -> Catalogue:
    """Le catalogue en vigueur dans la cellule. Une surcharge invalide est ignorée (et journalisée) plutôt
    que de rendre tous les projets inutilisables."""
    surcharge = _surcharge_configuree()
    try:
        return construire(surcharge)
    except CatalogueError:
        logger.warning("projets.catalogue ignoré : surcharge invalide", exc_info=True)
        return construire(None)
