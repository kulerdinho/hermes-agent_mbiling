"""Quota de crédits d'IA de l'organisation (1b.7), dans ce greffon parce qu'il est actif dans
toutes les cellules Mbiling.

Quand le quota du mois est atteint, l'orchestrateur écrit dans la couche imposée de la cellule
``mbiling.quota_atteint`` (le message à montrer). Chaque nouvelle demande est alors refusée avant
tout appel à l'IA ; une demande déjà en cours se termine normalement (pause propre en fin d'étape).
Le quota levé (nouveau mois, quota augmenté), la clé disparaît et les demandes repartent.

1b.5 : les crédits ne valent que pour l'IA fournie par Mbiling. Si la couche imposée donne son
adresse (``mbiling.quota_ia``), seule une demande qui part vers elle est refusée ; une demande faite
avec la clé ou l'abonnement de l'utilisateur passe toujours.
"""
from __future__ import annotations

from typing import Any, Optional


def _bloc() -> dict[str, Any]:
    try:
        from mbiling_cli.managed_scope import load_managed_config
        bloc = load_managed_config().get("mbiling")
    except Exception:  # noqa: BLE001 — couche imposée illisible : pas de blocage
        return {}
    return bloc if isinstance(bloc, dict) else {}


def message_quota() -> str:
    valeur = _bloc().get("quota_atteint")
    return valeur.strip() if isinstance(valeur, str) else ""


def avant_demande(base_url: str = "", **_: Any) -> Optional[dict[str, str]]:
    bloc = _bloc()
    message = bloc.get("quota_atteint")
    if not isinstance(message, str) or not message.strip():
        return None
    ia_mbiling = str(bloc.get("quota_ia") or "").strip().rstrip("/")
    if ia_mbiling and str(base_url or "").strip().rstrip("/") != ia_mbiling:
        return None  # la clé ou l'abonnement de l'utilisateur : ne consomme pas les crédits de Mbiling
    return {"action": "block", "message": message.strip()}
