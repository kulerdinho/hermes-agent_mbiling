"""Notifications Mbiling : prévenir le téléphone de l'utilisateur.

- Une approbation est demandée → notification avec « Approuver une fois / Refuser ».
- Une tâche longue se termine, ou échoue → notification d'activité.
- Les téléphones s'inscrivent, règlent leurs préférences et répondent par les routes
  ``/api/plugins/mbiling_notifications/...`` (voir ``dashboard/plugin_api.py``).

Réglages (``config.yaml`` → ``plugins.entries.mbiling-notifications.settings``) :
  textes        modèles des titres et des corps (voir ``messages.TEXTES_PAR_DEFAUT``)
  fin_apres_s   durée minimale d'une tâche pour être signalée « terminée » (60 par défaut)
"""

from __future__ import annotations

from plugins.mbiling_notifications import envoi
from plugins.mbiling_notifications.suivi import Suivi


def _profil_de(ctx) -> str:
    try:
        from gateway.session_context import get_session_env

        profil = get_session_env("MBILING_SESSION_PROFILE")
        if profil:
            return str(profil)
    except Exception:
        pass
    return str(getattr(ctx, "profile_name", "") or "")


def register(ctx) -> None:
    suivi = Suivi(lire_reglage=ctx.get_config, profil=lambda: _profil_de(ctx), deposer=envoi.deposer)
    ctx.register_hook("pre_approval_request", suivi.approbation)
    ctx.register_hook("pre_llm_call", suivi.debut_appel)
    ctx.register_hook("post_llm_call", suivi.reponse)
    ctx.register_hook("on_session_end", suivi.fin_tour)
    ctx.register_hook("api_request_error", suivi.erreur_api)
