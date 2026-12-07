"""Quota de crédits d'IA de l'organisation (1b.7), dans ce greffon parce qu'il est actif dans
toutes les cellules Mbiling.

Quand le quota du mois est atteint, l'orchestrateur écrit dans la couche imposée de la cellule
``mbiling.quota_atteint`` (le message à montrer). Chaque nouvelle demande est alors refusée avant
tout appel à l'IA ; une demande déjà en cours se termine normalement (pause propre en fin d'étape).
Le quota levé (nouveau mois, quota augmenté), la clé disparaît et les demandes repartent.
"""
from __future__ import annotations

from typing import Any, Optional


def message_quota() -> str:
    try:
        from mbiling_cli.managed_scope import load_managed_config
        bloc = load_managed_config().get("mbiling")
        valeur = bloc.get("quota_atteint") if isinstance(bloc, dict) else None
    except Exception:  # noqa: BLE001 — couche imposée illisible : pas de blocage
        return ""
    return valeur.strip() if isinstance(valeur, str) else ""


def avant_demande(**_: Any) -> Optional[dict[str, str]]:
    message = message_quota()
    return {"action": "block", "message": message} if message else None
