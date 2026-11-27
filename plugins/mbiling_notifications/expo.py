"""Envoi des notifications par le service Expo (qui passe par Firebase pour Android).

``POST https://exp.host/--/api/v2/push/send`` : jusqu'à 100 messages par appel. Chaque message
reçoit un « ticket » ; un ticket ``DeviceNotRegistered`` veut dire que l'application a été
désinstallée ou le jeton remplacé : le téléphone est retiré de la liste.

Jeton d'accès Expo facultatif (« sécurité renforcée » du projet Expo) : secret
``MBILING_EXPO_JETON_ACCES`` dans le ``.env`` de la cellule.
"""

from __future__ import annotations

import logging
import time
from dataclasses import dataclass, field
from typing import Any, Callable

_log = logging.getLogger(__name__)

ADRESSE = "https://exp.host/--/api/v2/push/send"
PAR_LOT = 100
SECRET_JETON = "MBILING_EXPO_JETON_ACCES"

# (url, corps, entêtes) -> (statut HTTP, corps JSON). Remplaçable dans les tests.
Poster = Callable[[str, list[dict[str, Any]], dict[str, str]], tuple[int, Any]]


def poster_httpx(url: str, corps: list[dict[str, Any]], entetes: dict[str, str]) -> tuple[int, Any]:
    import httpx

    reponse = httpx.post(url, json=corps, headers=entetes, timeout=10.0)
    try:
        return reponse.status_code, reponse.json()
    except ValueError:
        return reponse.status_code, None


def _jeton_acces() -> str:
    try:
        from agent.secret_scope import get_secret

        return (get_secret(SECRET_JETON, "") or "").strip()
    except Exception:  # cellule sans portée de secrets : pas de jeton, envoi anonyme
        return ""


@dataclass
class Bilan:
    envoyes: int = 0
    refuses: int = 0
    a_retirer: list[str] = field(default_factory=list)


def envoyer(messages: list[dict[str, Any]], poster: Poster = poster_httpx, *, pause: Callable[[float], None] = time.sleep) -> Bilan:
    """Envoie les messages par lots. Une erreur passagère (429, 5xx, réseau) est retentée une fois."""
    bilan = Bilan()
    entetes = {"Accept": "application/json", "Content-Type": "application/json"}
    jeton = _jeton_acces()
    if jeton:
        entetes["Authorization"] = f"Bearer {jeton}"

    for i in range(0, len(messages), PAR_LOT):
        lot = messages[i : i + PAR_LOT]
        statut, corps = 0, None
        for essai in range(2):
            try:
                statut, corps = poster(ADRESSE, lot, entetes)
            except Exception as exc:  # réseau : on retente une fois, puis on abandonne ce lot
                _log.warning("notifications : envoi impossible (%s)", type(exc).__name__)
                statut = 0
            if statut == 200 or (statut and statut < 500 and statut != 429):
                break
            if essai == 0:
                pause(2.0)
        if statut != 200 or not isinstance(corps, dict):
            _log.warning("notifications : le service Expo a répondu %s", statut)
            bilan.refuses += len(lot)
            continue
        tickets = corps.get("data") or []
        for message, ticket in zip(lot, tickets):
            if isinstance(ticket, dict) and ticket.get("status") == "ok":
                bilan.envoyes += 1
                continue
            bilan.refuses += 1
            details = (ticket or {}).get("details") or {}
            if details.get("error") == "DeviceNotRegistered":
                bilan.a_retirer.append(str(message.get("to")))
            else:
                _log.warning("notifications : refusée (%s)", details.get("error") or (ticket or {}).get("message"))
    return bilan
