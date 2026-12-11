"""Pilote automatique planifié : une tâche planifiée de la cellule, sans agent ni coût d'IA.

Le script ``mbiling_projets_pilote.py`` (dossier ``scripts`` de la cellule) lance un cycle du pilote sur
chaque projet en cours : registre synchronisé, santé, charte des groupes, point d'avancement. Il n'écrit
rien quand tout va bien (exécution silencieuse) et signale seulement les projets en échec.

L'horaire vient du catalogue (« pilote_auto ») : rien n'est figé ici, Management peut le changer ou
couper le pilote (« actif »: false).
"""

from __future__ import annotations

from typing import Any

from mbiling_cli.projets.catalogue import Catalogue

NOM_TACHE = "Pilote des projets"
NOM_SCRIPT = "mbiling_projets_pilote.py"
_SECOURS = {"actif": True, "horaire": "0 7 * * *"}

SCRIPT = '''"""Pilote automatique de Mbiling Projets (écrit par Mbiling ; réécrit à chaque installation)."""
from datetime import date

from gateway import hosted_rooms
from mbiling_cli.projets import pilote, stockage
from mbiling_cli.projets.catalogue import charger_catalogue

conn = stockage.ouvrir()
try:
    bilans = pilote.cycle_tous(conn, charger_catalogue(), aujourdhui=date.today(),
                               room_db_path=hosted_rooms.default_db_path())
finally:
    conn.close()
for bilan in bilans:
    if bilan.get("erreur"):
        print(f"Projet {bilan['projet_id']} : {bilan['erreur']}")

# L'horaire ou l'arrêt choisis dans la Console prennent effet ici, sans autre intervention.
from mbiling_cli.projets import planification  # noqa: E402

planification.assurer(charger_catalogue())
'''


def reglage(catalogue: Catalogue) -> dict[str, Any]:
    return {**_SECOURS, **dict(catalogue.donnees.get("pilote_auto") or {})}


def _tache_existante() -> dict[str, Any] | None:
    from cron import jobs

    return next((j for j in jobs.list_jobs(include_disabled=True) if j.get("name") == NOM_TACHE), None)


def installer(catalogue: Catalogue, *, horaire: str | None = None) -> dict[str, Any]:
    """Écrit le script et crée (ou met à l'heure) la tâche planifiée. Idempotent."""
    from cron import jobs
    from mbiling_constants import get_mbiling_home

    dossier = get_mbiling_home() / "scripts"
    dossier.mkdir(parents=True, exist_ok=True)
    chemin = dossier / NOM_SCRIPT
    if not chemin.exists() or chemin.read_text(encoding="utf-8") != SCRIPT:
        chemin.write_text(SCRIPT, encoding="utf-8")
    horaire = horaire or str(reglage(catalogue)["horaire"])
    tache = _tache_existante()
    if tache is None:
        return jobs.create_job(None, horaire, name=NOM_TACHE, script=NOM_SCRIPT, no_agent=True)
    if tache.get("schedule_display") != horaire and (tache.get("schedule") or {}).get("expr") != horaire:
        tache = jobs.update_job(tache["id"], {"schedule": horaire}) or tache
    return tache


def assurer(catalogue: Catalogue) -> dict[str, Any] | None:
    """Accorde la tâche planifiée au réglage en vigueur (Console → catalogue « pilote_auto ») : installée et
    à l'heure s'il est actif, retirée sinon. Idempotent et jamais bloquant."""
    try:
        if not reglage(catalogue).get("actif"):
            retirer()
            return None
        return installer(catalogue)
    except Exception:  # un projet ou un passage du pilote ne doit jamais échouer à cause de la planification
        return None


def retirer() -> bool:
    from cron import jobs

    tache = _tache_existante()
    return bool(tache and jobs.remove_job(tache["id"]))
