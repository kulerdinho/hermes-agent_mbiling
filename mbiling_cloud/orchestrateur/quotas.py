"""Consommation d'IA d'une organisation (1b.7), lue dans les bases de sa cellule.

Une cellule = une organisation : le moteur y inscrit, session par session, les jetons consommés et
le coût estimé, dans ``state.db`` (agent principal) et ``profiles/<agent>/state.db`` (autres agents).
L'orchestrateur les lit en lecture seule et convertit les jetons en crédits (réglage
``jetons_par_credit``). Une session compte pour le mois où elle a commencé.
"""
from __future__ import annotations

import calendar
import logging
import math
import sqlite3
import time
from pathlib import Path
from typing import Any

journal = logging.getLogger("mbiling.orchestrateur.quotas")

AGENT_PRINCIPAL = "principal"
_REQUETE = ("SELECT COALESCE(user_id, ''), SUM(COALESCE(input_tokens, 0) + COALESCE(output_tokens, 0) "
            "+ COALESCE(reasoning_tokens, 0) + COALESCE(cache_write_tokens, 0)), "
            "SUM(COALESCE(estimated_cost_usd, 0)) FROM sessions WHERE started_at >= ?{filtre} GROUP BY 1")
# 1b.5 : seules les sessions passées par l'IA de Mbiling comptent. Celles payées avec la clé ou
# l'abonnement de l'utilisateur ne lui coûtent aucun crédit.
_FILTRE_IA = " AND RTRIM(COALESCE(billing_base_url, ''), '/') = ?"


def adresse(url: str | None) -> str:
    """Adresse d'une IA comparable à ``billing_base_url`` (sans « / » final)."""
    return (url or "").strip().rstrip("/")


def debut_mois(t: float) -> float:
    g = time.gmtime(t)
    return float(calendar.timegm((g.tm_year, g.tm_mon, 1, 0, 0, 0)))


def mois(t: float) -> str:
    return time.strftime("%Y-%m", time.gmtime(t))


def _bases(dossier: Path) -> list[tuple[str, Path]]:
    bases = [(AGENT_PRINCIPAL, dossier / "state.db")]
    bases += [(p.parent.name, p) for p in sorted(dossier.glob("profiles/*/state.db"))]
    return [(agent, p) for agent, p in bases if p.is_file()]


def consommation(dossier: Path, depuis: float, ia_mbiling: str | None = None) -> dict[str, Any]:
    """Jetons et coût estimé depuis ``depuis``, au total, par agent et par utilisateur. Avec
    *ia_mbiling* (adresse de l'IA fournie par Mbiling), seules les sessions passées par elle comptent."""
    cible = adresse(ia_mbiling)
    requete = _REQUETE.format(filtre=_FILTRE_IA if cible else "")
    parametres = (depuis, cible) if cible else (depuis,)
    total, cout = 0, 0.0
    par_agent: dict[str, int] = {}
    par_utilisateur: dict[str, int] = {}
    for agent, chemin in _bases(dossier):
        try:
            db = sqlite3.connect(f"file:{chemin.as_posix()}?mode=ro", uri=True, timeout=5)
            try:
                lignes = db.execute(requete, parametres).fetchall()
            finally:
                db.close()
        except sqlite3.Error as erreur:
            journal.warning("consommation illisible dans %s : %s", chemin, erreur)
            continue
        for utilisateur, jetons, usd in lignes:
            jetons = int(jetons or 0)
            total += jetons
            cout += float(usd or 0)
            par_agent[agent] = par_agent.get(agent, 0) + jetons
            if utilisateur:
                par_utilisateur[utilisateur] = par_utilisateur.get(utilisateur, 0) + jetons
    return {"jetons": total, "cout_usd": round(cout, 4), "par_agent": par_agent, "par_utilisateur": par_utilisateur}


def credits(jetons: int, jetons_par_credit: int) -> int:
    return math.ceil(jetons / max(1, int(jetons_par_credit)))


def bilan(conso: dict[str, Any], quota: int | None, jetons_par_credit: int) -> dict[str, Any]:
    """Crédits utilisés, quota du plan (None = illimité), pourcentage et quota atteint."""
    utilises = credits(conso["jetons"], jetons_par_credit)
    pourcent = None if quota is None else (100 if quota == 0 else math.floor(100 * utilises / quota))
    return {**conso, "credits": utilises, "quota": quota, "pourcent": pourcent,
            "atteint": quota is not None and utilises >= quota,
            "credits_par_agent": {a: credits(j, jetons_par_credit) for a, j in conso["par_agent"].items()},
            "credits_par_utilisateur": {u: credits(j, jetons_par_credit) for u, j in conso["par_utilisateur"].items()}}
