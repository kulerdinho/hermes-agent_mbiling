"""Les notifications : qui les reçoit, et avec quels textes. Fonctions pures.

Les textes et les réglages par défaut viennent de ``config.yaml``
(``plugins.entries.mbiling-notifications.settings``) ; ceux d'ici ne servent qu'en leur absence,
en attendant que la Console les règle.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, time as heure, timezone, UTC
from typing import Any, Callable
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from plugins.mbiling_notifications.appareils import Appareil

TEXTES_PAR_DEFAUT: dict[str, str] = {
    "approbation_titre": "{agent} demande votre accord",
    "approbation_corps": "{description}",
    "approbation_critique_corps": "{description} · À confirmer dans l'application",
    "fin_titre": "{agent} a terminé",
    "fin_corps": "{apercu}",
    "resultat_titre": "{agent} : tâche planifiée terminée",
    "resultat_corps": "{apercu}",
    "echec_titre": "{agent} a rencontré un problème",
    "echec_corps": "{erreur}",
    "essai_titre": "Notifications Mbiling",
    "essai_corps": "Ce téléphone recevra les demandes de vos agents.",
    "agent_par_defaut": "Votre agent",
}

# Une tâche n'est signalée « terminée » que si elle a duré au moins ce temps (secondes) : une
# simple réponse dans une discussion ouverte n'en vaut pas la peine.
FIN_APRES_S_PAR_DEFAUT = 60

CANAL = {"approbation": "approbations", "fin": "activite", "resultat": "activite", "echec": "activite", "essai": "activite"}
CATEGORIE = {"approbation": "approbation", "approbation_critique": "approbation_critique"}
# Le résultat d'une tâche planifiée suit la préférence « tâche terminée ».
TYPE_PREFERENCE = {"approbation": "approbations", "fin": "fin", "resultat": "fin", "echec": "echec", "essai": None}

LONGUEUR_MAX = 160


@dataclass(frozen=True)
class Notification:
    type: str  # approbation | fin | resultat | echec | essai
    titre: str
    corps: str
    donnees: dict[str, Any]
    categorie: str | None = None


def court(texte: str, n: int = LONGUEUR_MAX) -> str:
    texte = " ".join((texte or "").split())
    return texte if len(texte) <= n else texte[: n - 1].rstrip() + "…"


def nom_agent(profil: str, defaut: str) -> str:
    if not profil or profil == "default":
        return defaut
    brut = profil.replace("_", " ").replace("-", " ").strip()
    return brut[:1].upper() + brut[1:] if brut else defaut


class _Valeurs(dict):
    def __missing__(self, cle: str) -> str:  # un modèle de la Console peut citer un champ absent
        return ""


def rediger(textes: dict[str, str], cle: str, valeurs: dict[str, str]) -> str:
    modele = textes.get(cle) or TEXTES_PAR_DEFAUT.get(cle, "")
    try:
        return court(modele.format_map(_Valeurs(valeurs)))
    except (ValueError, IndexError):
        return court(TEXTES_PAR_DEFAUT.get(cle, "").format_map(_Valeurs(valeurs)))


def approbation(textes: dict[str, str], *, profil: str, id_demande: str, commande: str, description: str,
                critique: bool, session_id: str = "") -> Notification:
    agent = nom_agent(profil, textes.get("agent_par_defaut") or TEXTES_PAR_DEFAUT["agent_par_defaut"])
    valeurs = {"agent": agent, "description": court(description or commande, 120), "commande": court(commande, 120)}
    return Notification(
        type="approbation",
        titre=rediger(textes, "approbation_titre", valeurs),
        corps=rediger(textes, "approbation_critique_corps" if critique else "approbation_corps", valeurs),
        donnees={"type": "approbation", "idDemande": id_demande, "profil": profil, "sessionId": session_id, "critique": critique},
        categorie=CATEGORIE["approbation_critique" if critique else "approbation"],
    )


def fin(textes: dict[str, str], *, profil: str, apercu: str, session_id: str = "") -> Notification:
    agent = nom_agent(profil, textes.get("agent_par_defaut") or TEXTES_PAR_DEFAUT["agent_par_defaut"])
    valeurs = {"agent": agent, "apercu": court(apercu, 140)}
    return Notification("fin", rediger(textes, "fin_titre", valeurs), rediger(textes, "fin_corps", valeurs),
                        {"type": "fin", "profil": profil, "sessionId": session_id})


def resultat(textes: dict[str, str], *, profil: str, apercu: str, session_id: str = "") -> Notification:
    """Une tâche planifiée (cron) a produit son résultat : toujours signalé, quelle que soit sa durée."""
    agent = nom_agent(profil, textes.get("agent_par_defaut") or TEXTES_PAR_DEFAUT["agent_par_defaut"])
    valeurs = {"agent": agent, "apercu": court(apercu, 140)}
    return Notification("resultat", rediger(textes, "resultat_titre", valeurs), rediger(textes, "resultat_corps", valeurs),
                        {"type": "resultat", "profil": profil, "sessionId": session_id})


def echec(textes: dict[str, str], *, profil: str, erreur: str, session_id: str = "") -> Notification:
    agent = nom_agent(profil, textes.get("agent_par_defaut") or TEXTES_PAR_DEFAUT["agent_par_defaut"])
    valeurs = {"agent": agent, "erreur": court(erreur, 140)}
    return Notification("echec", rediger(textes, "echec_titre", valeurs), rediger(textes, "echec_corps", valeurs),
                        {"type": "echec", "profil": profil, "sessionId": session_id})


def essai(textes: dict[str, str]) -> Notification:
    return Notification("essai", rediger(textes, "essai_titre", {}), rediger(textes, "essai_corps", {}), {"type": "essai"})


def _lire_heure(h: str) -> heure:
    hh, mm = h.split(":")
    return heure(int(hh), int(mm))


def en_heures_calmes(appareil: Appareil, maintenant: datetime) -> bool:
    if not appareil.calme.actif:
        return False
    try:
        local = maintenant.astimezone(ZoneInfo(appareil.fuseau))
    except (ZoneInfoNotFoundError, ValueError):
        local = maintenant.astimezone(UTC)
    debut, fin_ = _lire_heure(appareil.calme.debut), _lire_heure(appareil.calme.fin)
    t = local.time().replace(second=0, microsecond=0)
    return debut <= t < fin_ if debut <= fin_ else (t >= debut or t < fin_)


def destinataires(notification: Notification, appareils: list[Appareil], maintenant: datetime) -> list[Appareil]:
    """Les téléphones qui veulent ce type de notification maintenant. Les heures calmes taisent
    tout sauf les approbations : un agent qui attend un accord reste bloqué sans réponse."""
    preference = TYPE_PREFERENCE[notification.type]
    choisis = []
    for a in appareils:
        if preference and not a.types.get(preference, True):
            continue
        if notification.type not in ("approbation", "essai") and en_heures_calmes(a, maintenant):
            continue
        choisis.append(a)
    return choisis


def message_expo(notification: Notification, jeton: str) -> dict[str, Any]:
    message: dict[str, Any] = {
        "to": jeton,
        "title": notification.titre,
        "body": notification.corps,
        "data": notification.donnees,
        "channelId": CANAL[notification.type],
        "priority": "high" if notification.type == "approbation" else "default",
        "sound": "default",
    }
    if notification.categorie:
        message["categoryId"] = notification.categorie
    return message


Horloge = Callable[[], datetime]
