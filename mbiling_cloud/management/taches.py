"""Tâches de fond de Management, lancées toutes les ``taches_secondes`` (``droits.json``).

- Copie du journal du serveur de comptes (C8) dans le journal inaltérable de Management.
- Suppression des comptes dont le délai est écoulé (C10) : demandée par l'utilisateur dans « Mon
  compte », annulable jusque-là, puis exécutée ici, une seule fois, avec sa trace au journal.
"""
from __future__ import annotations

import logging
import threading
import time
from typing import Any, Callable

import httpx

from .evenements import ligne_admin, ligne_evenement, nouveaux
from .keycloak import ErreurComptes, Keycloak
from .relais_client import Relais
from .stockage import Stockage

journal = logging.getLogger("mbiling.management.taches")

# Attributs posés par « Mon compte » sur un compte dont la suppression est demandée.
SUPPRESSION = "mbiling_suppression"
SUPPRESSION_LE = "mbiling_suppression_le"
SUPPRESSION_DEMANDEE_LE = "mbiling_suppression_demandee_le"


def _attribut(compte: dict[str, Any], cle: str) -> str:
    valeurs = (compte.get("attributes") or {}).get(cle) or [""]
    return str(valeurs[0])


def importer_evenements(comptes: Keycloak, stockage: Stockage) -> int:
    """Recopie les nouveaux événements (utilisateurs, puis services) ; rend leur nombre."""
    total = 0
    for cle, lire, traduire in (
            ("curseur_evenements", lambda p, m: comptes.evenements(premier=p, maximum=m), ligne_evenement),
            ("curseur_admin", lambda p, m: comptes.evenements_admin(premier=p, maximum=m), ligne_admin)):
        trouves, suivant = nouveaux(lire, stockage.lire(cle))
        for e in trouves:
            ligne = traduire(e)
            if ligne is None:
                continue
            stockage.journaliser(ligne["qui"], ligne["action"], {
                "utilisateur": ligne["utilisateur"], "application": ligne["application"],
                "erreur": ligne["erreur"], "le": ligne["quand"], "source": "serveur de comptes"}, ligne["ip"] or None)
            total += 1
        stockage.ecrire(cle, suivant, "système")
    return total


def executer_suppressions(comptes: Keycloak, relais: Relais, stockage: Stockage,
                          maintenant: float | None = None) -> list[str]:
    """Supprime les comptes dont l'échéance est passée ; rend leurs identifiants."""
    maintenant = time.time() if maintenant is None else maintenant
    faits = []
    for compte in comptes.avec_attribut(SUPPRESSION, "demandee"):
        try:
            echeance = float(_attribut(compte, SUPPRESSION_LE))
        except ValueError:
            continue
        if echeance > maintenant:
            continue
        utilisateur = compte["id"]
        detail = {"utilisateur": utilisateur, "email": compte.get("email", ""),
                  "demande_le": _attribut(compte, SUPPRESSION_DEMANDEE_LE), "echeance": echeance}
        try:
            # Ordre voulu : Mains coupées, connexions fermées, puis le compte lui-même.
            detail["pc_revoques"] = relais.revoquer(utilisateur)
            comptes.deconnecter_partout(utilisateur)
            comptes.supprimer_utilisateur(utilisateur)
        except (ErreurComptes, httpx.HTTPError) as erreur:
            stockage.journaliser("système", "suppression de compte en échec", {**detail, "erreur": str(erreur)})
            continue
        stockage.journaliser("système", "compte supprimé (demande de l'utilisateur)", detail)
        faits.append(utilisateur)
    return faits


def demarrer(intervalle: float, taches: list[Callable[[], Any]]) -> threading.Event:
    """Lance les tâches à intervalle régulier dans un fil de fond ; rend l'événement qui l'arrête."""
    arret = threading.Event()

    def boucle() -> None:
        while not arret.is_set():
            for tache in taches:
                try:
                    tache()
                except Exception:  # une tâche en panne ne doit pas arrêter les autres ni le service
                    journal.exception("tâche de fond en échec : %s", getattr(tache, "__name__", tache))
            arret.wait(intervalle)

    threading.Thread(target=boucle, name="mbiling-management-taches", daemon=True).start()
    return arret
