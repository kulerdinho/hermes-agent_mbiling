"""Extensions dans une cellule Mbiling : proposer avant d'installer.

Hors terminal (cellule du cloud), ``ensure_import`` installait en silence toute extension manquante.
Dans une cellule (``MBILING_ORGANISATION``) dont la couche imposée porte ``mbiling.extensions``
(réglé dans Management → Cellules → Extensions), il demande d'abord :

* extension **automatique** (ou de départ), ou déjà acceptée par l'utilisateur : installée ;
* extension **bloquée**, hors du plan de l'organisation (``permises``), ou refusée par l'utilisateur :
  refus, la fonction se passe d'elle ;
* toute autre : la demande est notée et la fonction échoue avec un message pour l'agent ; Mbiling Web
  montre une carte « Installer ? » (``/api/extensions``) et l'utilisateur décide.

L'état (demandes, acceptées, refusées, installation en cours) est gardé dans ``extensions.json`` à la
racine de l'espace, partagé par la passerelle (qui demande) et le tableau de bord (qui installe).
Sans réglage (hors cellule, ancienne version de l'orchestrateur) : rien ne change.
"""
from __future__ import annotations

import json
import os
import time
from pathlib import Path
from typing import Any

FICHIER = "extensions.json"
# Une installation sans nouvelles depuis ce délai (tableau de bord redémarré en route) est un échec.
INSTALLATION_PERIMEE_S = 20 * 60


def politique() -> dict[str, Any] | None:
    """Le réglage ``mbiling.extensions`` de la couche imposée, ou ``None`` hors d'une cellule."""
    if not os.environ.get("MBILING_ORGANISATION"):
        return None
    try:
        from mbiling_cli.managed_scope import load_managed_config

        bloc = (load_managed_config().get("mbiling") or {}).get("extensions")
    except Exception:  # noqa: BLE001 — couche illisible : comportement d'avant
        return None
    return bloc if isinstance(bloc, dict) else None


def chemin() -> Path:
    from mbiling_constants import get_default_mbiling_root

    return get_default_mbiling_root() / FICHIER


def lire() -> dict[str, Any]:
    try:
        etat = json.loads(chemin().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        etat = {}
    if not isinstance(etat, dict):
        etat = {}
    for cle in ("acceptees", "refusees"):
        etat[cle] = [e for e in etat.get(cle) or [] if isinstance(e, str)]
    for cle in ("demandes", "installations"):
        etat[cle] = {k: v for k, v in (etat.get(cle) or {}).items() if isinstance(v, dict)}
    return etat


def ecrire(etat: dict[str, Any]) -> None:
    cible = chemin()
    cible.parent.mkdir(parents=True, exist_ok=True)
    provisoire = cible.with_name(f".{FICHIER}.{os.getpid()}.tmp")
    provisoire.write_text(json.dumps(etat, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(provisoire, cible)


def libelle(extra: str, pol: dict[str, Any] | None = None) -> str:
    for entree in (pol or politique() or {}).get("catalogue") or []:
        if isinstance(entree, dict) and entree.get("id") == extra and entree.get("libelle"):
            return str(entree["libelle"])
    return extra


def permise(extra: str, pol: dict[str, Any]) -> bool:
    """Le plan de l'organisation inclut-il cette extension ? (``permises`` absent ou ``None`` : toutes)."""
    permises = pol.get("permises")
    return permises is None or extra in permises or extra in (pol.get("automatiques") or [])


def autoriser(extra: str) -> None:
    """Laisse passer l'installation, ou lève ``InstallError`` (bloquée, refusée, ou à proposer)."""
    pol = politique()
    if pol is None:
        return
    from pm.package import InstallError

    etat = lire()
    nom = libelle(extra, pol)
    if extra in (pol.get("bloquees") or []):
        raise InstallError(extra, f"l'extension « {nom} » n'est pas disponible dans cet espace Mbiling",
                           "fais sans elle, ou dis à l'utilisateur que cette fonction n'est pas disponible")
    if not permise(extra, pol):
        raise InstallError(extra, f"l'extension « {nom} » n'est pas incluse dans le plan de cette organisation",
                           "fais sans elle, ou dis à l'utilisateur qu'un plan supérieur la propose")
    if extra in (pol.get("automatiques") or []) or extra in etat["acceptees"]:
        return
    if extra in etat["refusees"]:
        raise InstallError(extra, f"l'utilisateur a choisi de ne pas installer l'extension « {nom} »",
                           "fais sans elle ; il peut l'installer plus tard depuis Mbiling Web")
    if extra not in etat["demandes"]:
        etat["demandes"][extra] = {"quand": time.time()}
        try:
            ecrire(etat)
        except OSError:
            pass
    raise InstallError(extra, f"cette fonction a besoin de l'extension « {nom} », qui n'est pas encore installée",
                       "Mbiling propose à l'utilisateur de l'installer (carte « Installer ? » dans Mbiling Web) : "
                       "dis-le-lui en une phrase et réessaie quand il l'aura installée")
