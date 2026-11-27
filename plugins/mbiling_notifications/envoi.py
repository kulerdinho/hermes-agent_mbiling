"""File d'envoi : les crochets de l'agent déposent une notification et rendent la main tout de
suite ; un fil dédié l'envoie. Un agent ne doit jamais attendre le réseau pour une notification.

Les destinataires sont choisis au moment du dépôt (préférences et heures calmes) ; le fil ne fait
que l'envoi, il n'a besoin d'aucun contexte de profil.
"""

from __future__ import annotations

import logging
import queue
import threading
from datetime import datetime, timezone, UTC
from typing import Callable

from plugins.mbiling_notifications import expo
from plugins.mbiling_notifications.appareils import Registre
from plugins.mbiling_notifications.messages import Notification, destinataires, message_expo

_log = logging.getLogger(__name__)

_file: queue.Queue[list[dict]] = queue.Queue(maxsize=500)
_fil: threading.Thread | None = None
_verrou = threading.Lock()


def preparer(notification: Notification, registre: Registre, maintenant: datetime | None = None,
             jetons: set[str] | None = None) -> list[dict]:
    instant = maintenant or datetime.now(UTC)
    appareils = [a for a in registre.tous() if jetons is None or a.jeton in jetons]
    return [message_expo(notification, a.jeton) for a in destinataires(notification, appareils, instant)]


def traiter(messages: list[dict], registre: Registre, poster: expo.Poster = expo.poster_httpx) -> expo.Bilan:
    bilan = expo.envoyer(messages, poster)
    if bilan.a_retirer:
        registre.retirer(bilan.a_retirer)
    return bilan


def _boucle(registre_de: Callable[[], Registre]) -> None:
    while True:
        messages = _file.get()
        try:
            traiter(messages, registre_de())
        except Exception:
            _log.exception("notifications : échec de l'envoi")
        finally:
            _file.task_done()


def deposer(notification: Notification, registre: Registre | None = None, jetons: set[str] | None = None) -> int:
    """Prépare et dépose la notification (pour tous les téléphones, ou seulement ``jetons``) ;
    rend le nombre de téléphones visés. Ne bloque jamais."""
    reg = registre or Registre.de_la_cellule()
    messages = preparer(notification, reg, jetons=jetons)
    if not messages:
        return 0
    global _fil
    with _verrou:
        if _fil is None or not _fil.is_alive():
            _fil = threading.Thread(target=_boucle, args=(Registre.de_la_cellule,), name="mbiling-notifications", daemon=True)
            _fil.start()
    try:
        _file.put_nowait(messages)
    except queue.Full:
        _log.warning("notifications : file pleine, notification abandonnée")
        return 0
    return len(messages)
