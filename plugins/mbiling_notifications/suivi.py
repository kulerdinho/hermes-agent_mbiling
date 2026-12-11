"""Ce que les crochets de l'agent déclenchent : approbation demandée, tâche terminée, échec.

Chaque méthode est appelée sur le fil de l'agent : elle décide vite, dépose la notification dans
la file d'envoi et rend la main. Toute erreur ici est avalée et journalisée : une notification
manquée ne doit jamais casser un tour de l'agent.
"""

from __future__ import annotations

import logging
import time
from collections import OrderedDict
from typing import Any, Callable

from plugins.mbiling_notifications import approbations, messages
from plugins.mbiling_notifications.messages import Notification

_log = logging.getLogger(__name__)

TOURS_SUIVIS_MAX = 500


class Suivi:
    def __init__(
        self,
        *,
        lire_reglage: Callable[[str, Any], Any],
        profil: Callable[[], str],
        deposer: Callable[[Notification], int],
        maintenant: Callable[[], float] = time.time,
        nouvelle_demande: Callable[[str, str, set[str]], dict | None] = approbations.nouvelle_demande,
    ):
        self._reglage = lire_reglage
        self._profil = profil
        self._deposer = deposer
        self._maintenant = maintenant
        self._nouvelle_demande = nouvelle_demande
        self._debuts: OrderedDict[str, float] = OrderedDict()
        self._reponses: OrderedDict[str, str] = OrderedDict()
        self._signales: OrderedDict[str, bool] = OrderedDict()
        self._notifiees: set[str] = set()

    def _textes(self) -> dict[str, str]:
        textes = self._reglage("textes", {}) or {}
        return {**messages.TEXTES_PAR_DEFAUT, **{k: str(v) for k, v in textes.items() if isinstance(v, str)}}

    @staticmethod
    def _garder(d: OrderedDict, cle: str, valeur: Any) -> None:
        d[cle] = valeur
        d.move_to_end(cle)
        while len(d) > TOURS_SUIVIS_MAX:
            d.popitem(last=False)

    def _envoyer(self, notification: Notification) -> None:
        try:
            self._deposer(notification)
        except Exception:
            _log.exception("notifications : dépôt impossible")

    # --- crochets ------------------------------------------------------------------------------

    def approbation(self, **kw: Any) -> None:
        try:
            if kw.get("coalesced"):
                return  # même demande déjà signalée
            session_key = str(kw.get("session_key") or "")
            if not session_key:
                return
            demande = self._nouvelle_demande(session_key, str(kw.get("command") or ""), self._notifiees)
            if not demande or not demande.get("request_id"):
                return
            id_demande = str(demande["request_id"])
            self._notifiees.add(id_demande)
            critique = bool(demande.get("smart_denied"))
            approbations.noter(id_demande, session_key, critique)
            self._envoyer(
                messages.approbation(
                    self._textes(),
                    profil=self._profil(),
                    id_demande=id_demande,
                    commande=str(demande.get("command") or kw.get("command") or ""),
                    description=str(demande.get("description") or kw.get("description") or ""),
                    critique=critique,
                    session_id=str(kw.get("session_id") or ""),
                )
            )
        except Exception:
            _log.exception("notifications : approbation non signalée")

    def debut_appel(self, **kw: Any) -> None:
        tour = str(kw.get("turn_id") or "")
        if tour and tour not in self._debuts:
            self._garder(self._debuts, tour, self._maintenant())

    def reponse(self, **kw: Any) -> None:
        tour = str(kw.get("turn_id") or "")
        texte = kw.get("assistant_response")
        if tour and isinstance(texte, str) and texte.strip():
            self._garder(self._reponses, tour, texte)

    def fin_tour(self, **kw: Any) -> None:
        try:
            tour = str(kw.get("turn_id") or "")
            if not tour or tour in self._signales or kw.get("interrupted"):
                return
            session_id = str(kw.get("session_id") or "")
            if kw.get("failed"):
                self._garder(self._signales, tour, True)
                raison = str(kw.get("turn_exit_reason") or "").strip() or "La tâche n'a pas abouti."
                self._envoyer(messages.echec(self._textes(), profil=self._profil(), erreur=raison, session_id=session_id))
                return
            if not kw.get("completed"):
                return
            if kw.get("platform") == "cron":
                # Personne n'attend devant l'écran : le résultat d'une tâche planifiée est toujours signalé.
                self._garder(self._signales, tour, True)
                self._envoyer(messages.resultat(
                    self._textes(), profil=self._profil(), apercu=self._reponses.get(tour, ""), session_id=session_id))
                return
            debut = self._debuts.get(tour)
            seuil = float(self._reglage("fin_apres_s", messages.FIN_APRES_S_PAR_DEFAUT) or 0)
            if debut is None or self._maintenant() - debut < seuil:
                return
            self._garder(self._signales, tour, True)
            self._envoyer(
                messages.fin(self._textes(), profil=self._profil(), apercu=self._reponses.get(tour, ""), session_id=session_id)
            )
        except Exception:
            _log.exception("notifications : fin de tâche non signalée")

    def erreur_api(self, **kw: Any) -> None:
        """Un tour qui échoue sur l'IA ne passe pas toujours par la fin de tour : on le signale ici,
        à la dernière tentative seulement."""
        try:
            tour = str(kw.get("turn_id") or "")
            if not tour or tour in self._signales:
                return
            derniere = kw.get("retryable") is False or int(kw.get("retry_count") or 0) >= int(kw.get("max_retries") or 0)
            if not derniere:
                return
            self._garder(self._signales, tour, True)
            erreur = kw.get("error") if isinstance(kw.get("error"), dict) else {}
            texte = str(erreur.get("message") or kw.get("reason") or "Le modèle d'IA ne répond pas.")
            self._envoyer(
                messages.echec(self._textes(), profil=self._profil(), erreur=texte, session_id=str(kw.get("session_id") or ""))
            )
        except Exception:
            _log.exception("notifications : échec non signalé")
