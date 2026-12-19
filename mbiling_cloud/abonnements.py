"""États d'abonnement d'une organisation (1b.2), partagés par Management (qui les fait avancer) et
l'orchestrateur (qui bloque l'accès d'une organisation suspendue ou résiliée).

    essai ──(fin de l'essai)──► impayé ──(fin du délai de grâce)──► suspendu ──(délai)──► résilié
    actif ──(échéance passée sans paiement)──► impayé

Un paiement (1b.3) ou un administrateur remet l'organisation en « actif » jusqu'à une échéance (ou
sans échéance). Les durées sont réglées dans Management ; les textes des emails sont dans
``textes_abonnement.json``. Résilié ne supprime rien : les données restent jusqu'à la suppression
de la cellule par un administrateur.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

ETATS = ("essai", "actif", "impaye", "suspendu", "resilie")
LIBELLES = {"essai": "Essai", "actif": "Actif", "impaye": "Impayé", "suspendu": "Suspendu", "resilie": "Résilié"}
BLOQUES = ("suspendu", "resilie")  # l'accès aux cellules est fermé
JOUR = 86400


def nouvel_abonnement(maintenant: float, reglages: dict[str, Any], *, accueil: bool = False) -> dict[str, Any]:
    """Une organisation qui apparaît commence à l'essai ; l'organisation d'accueil (test) est active sans échéance."""
    if accueil:
        return {"etat": "actif", "depuis": maintenant, "echeance": None}
    return {"etat": "essai", "depuis": maintenant, "echeance": maintenant + float(reglages["essai_jours"]) * JOUR}


def avancer(abonnement: dict[str, Any], reglages: dict[str, Any], maintenant: float) -> dict[str, Any] | None:
    """État suivant si son échéance est passée (sinon None). Plusieurs étapes en retard se rattrapent
    une à une, à raison d'une par appel : chaque étape a son email."""
    etat, echeance = abonnement["etat"], abonnement.get("echeance")
    if echeance is None or maintenant < float(echeance) or etat == "resilie":
        return None
    if etat == "actif" and abonnement.get("annule"):
        # Renouvellement annulé par le client (1b.3) : à l'échéance, l'abonnement se termine sans impayé.
        return {"etat": "resilie", "depuis": maintenant, "echeance": None}
    suivant, duree = {"essai": ("impaye", "grace_jours"), "actif": ("impaye", "grace_jours"),
                      "impaye": ("suspendu", "suspension_jours"), "suspendu": ("resilie", None)}[etat]
    return {"etat": suivant, "depuis": maintenant,
            "echeance": maintenant + float(reglages[duree]) * JOUR if duree else None}


def prolonger(abonnement: dict[str, Any] | None, jours: int, maintenant: float) -> dict[str, Any]:
    """Un paiement (1b.3) : actif pour *jours* de plus, à partir de l'échéance en cours si l'abonnement
    est encore actif (payer en avance ne fait rien perdre), sinon à partir de maintenant. Payer
    rétablit le renouvellement s'il avait été annulé."""
    echeance = (abonnement or {}).get("echeance")
    depart = float(echeance) if (abonnement or {}).get("etat") == "actif" and echeance and float(echeance) > maintenant         else maintenant
    return {"etat": "actif", "depuis": maintenant, "echeance": depart + int(jours) * JOUR}


def rappel_du(abonnement: dict[str, Any], reglages: dict[str, Any], maintenant: float) -> bool:
    """Rappel avant la fin de l'essai (une seule fois)."""
    return (abonnement["etat"] == "essai" and not abonnement.get("rappel_envoye") and abonnement.get("echeance") is not None
            and float(abonnement["echeance"]) - maintenant <= float(reglages["rappel_jours"]) * JOUR)


def charger_textes(chemin: Path | None = None) -> dict[str, dict[str, str]]:
    chemin = chemin or Path(__file__).with_name("textes_abonnement.json")
    return {k: v for k, v in json.loads(chemin.read_text(encoding="utf-8")).items() if not k.startswith("_")}


def verifier_reglages(corps: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    bornes = {"essai_jours": ("Durée de l'essai", 1, 365), "rappel_jours": ("Rappel avant la fin de l'essai", 0, 60),
              "grace_jours": ("Délai de grâce d'un impayé", 0, 90),
              "suspension_jours": ("Suspension avant résiliation", 1, 365)}
    propres, erreurs = {}, []
    for cle, (libelle, bas, haut) in bornes.items():
        try:
            propres[cle] = int(str(corps.get(cle, "")).strip())
            if not bas <= propres[cle] <= haut:
                raise ValueError
        except ValueError:
            erreurs.append(f"« {libelle} » doit être un nombre de jours entre {bas} et {haut}.")
    return propres, erreurs
