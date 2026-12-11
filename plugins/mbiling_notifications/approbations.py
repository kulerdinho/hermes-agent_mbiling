"""Approbations en attente : retrouver celle visée par une notification, et y répondre.

Le crochet ``pre_approval_request`` note, pour chaque demande, sa conversation (``session_key``)
et si elle est critique. La route de réponse lit cette note : les deux partagent ce module (import
absolu ``plugins.mbiling_notifications.approbations``) dans le même processus.

Limite connue : une approbation est tenue par le processus qui fait tourner le tour. Celles des
discussions du Desktop et du téléphone sont dans le processus de l'interface web, où vit aussi
la route ; celles des messageries (passerelle) ne peuvent pas être réglées d'ici : la route
répond alors « introuvable », et le téléphone propose d'ouvrir l'application.
"""

from __future__ import annotations

import threading
import time
from dataclasses import dataclass

CHOIX_DEPUIS_NOTIFICATION = ("once", "deny")
DUREE_MEMOIRE_S = 24 * 3600


@dataclass(frozen=True)
class Note:
    session_key: str
    critique: bool
    a: float


_notes: dict[str, Note] = {}
_verrou = threading.Lock()


def noter(id_demande: str, session_key: str, critique: bool) -> None:
    maintenant = time.time()
    with _verrou:
        for cle in [c for c, n in _notes.items() if maintenant - n.a > DUREE_MEMOIRE_S]:
            del _notes[cle]
        _notes[id_demande] = Note(session_key, critique, maintenant)


def retrouver(id_demande: str) -> Note | None:
    with _verrou:
        return _notes.get(id_demande)


def nouvelle_demande(session_key: str, commande: str, deja: set[str]) -> dict | None:
    """La demande qui vient d'être mise en file pour cette conversation (le crochet ne donne pas
    son identifiant) : la plus récente, de même commande, pas encore notifiée."""
    from tools.approval import list_gateway_approvals

    candidates = [a for a in list_gateway_approvals(session_key) if str(a.get("request_id", "")) not in deja]
    meme = [a for a in candidates if a.get("command") == commande]
    return (meme or candidates or [None])[-1]


class Refus(Exception):
    """La réponse depuis une notification n'est pas permise (code HTTP, message)."""

    def __init__(self, statut: int, message: str):
        super().__init__(message)
        self.statut = statut


def repondre(id_demande: str, choix: str) -> bool:
    """Répond à la demande. Vrai si notre réponse l'a emporté, faux si elle était déjà réglée."""
    if choix not in CHOIX_DEPUIS_NOTIFICATION:
        raise Refus(400, "depuis une notification, seuls « une fois » et « refuser » sont possibles")
    note = retrouver(id_demande)
    if note is None:
        raise Refus(404, "demande introuvable ici : ouvrez Mbiling pour répondre")
    if note.critique and choix != "deny":
        raise Refus(403, "action critique : à confirmer dans l'application, avec l'empreinte")
    from tools.approval import resolve_gateway_approval

    return resolve_gateway_approval(note.session_key, choix, request_id=id_demande) > 0
