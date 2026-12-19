"""Routines d'un agent Mbiling, branchées sur le planificateur du moteur (``cron``).

- **Routine régulière** (``HEARTBEAT.md``) : une tâche planifiée récurrente dans le magasin de l'agent,
  marquée ``mbiling_routine: "routine"``. Son texte reprend le contenu du fichier ; il est remis à jour à
  chaque enregistrement du fichier ou de la fréquence. Rien à signaler : l'agent répond ``[SILENT]`` et
  le planificateur ne livre rien.
- **Au démarrage de l'espace** (``BOOT.md``) : au démarrage du tableau de bord, une tâche unique
  (``mbiling_routine: "demarrage"``) est posée une minute plus tard.

Le choix (actif, fréquence) est gardé dans ``profile.yaml`` (clé ``mbiling_routines``) ; les consignes
viennent de Management (``fichiers_agent``) avec ``{contenu}`` remplacé par le texte du fichier.
"""
from __future__ import annotations

import logging
from typing import Any, Optional

from mbiling_cli import equipe

_log = logging.getLogger(__name__)

CLE = "mbiling_routines"
MARQUE = "mbiling_routine"
# Repli hors d'une cellule (aucun réglage Management) : le moteur doit pouvoir lancer la routine.
_CONSIGNE_ROUTINE = ("C'est l'heure de ta routine régulière. Fais ce qui suit ; s'il n'y a rien à signaler, "
                     "réponds exactement [SILENT].\n\n{contenu}")
_CONSIGNE_DEMARRAGE = ("L'espace vient de redémarrer. Fais ce qui suit ; s'il n'y a rien à signaler, "
                       "réponds exactement [SILENT].\n\n{contenu}")


def _reglage_fichiers(reglage: Optional[dict[str, Any]]) -> dict[str, Any]:
    bloc = (reglage or {}).get("fichiers_agent")
    return bloc if isinstance(bloc, dict) else {}


def lire(agent: str, reglage: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    r = _reglage_fichiers(reglage)
    stocke = equipe._lire_yaml(equipe.dossier_de(agent) / "profile.yaml").get(CLE)
    stocke = stocke if isinstance(stocke, dict) else {}
    routine = stocke.get("routine") if isinstance(stocke.get("routine"), dict) else {}
    demarrage = stocke.get("demarrage") if isinstance(stocke.get("demarrage"), dict) else {}
    return {
        "routine": {"actif": bool(routine.get("actif", r.get("routine_active", False))),
                    "frequence": str(routine.get("frequence") or r.get("routine_frequence") or "every 1h")},
        "demarrage": {"actif": bool(demarrage.get("actif", r.get("demarrage_actif", False)))},
        "premiere_rencontre": {"faite": (equipe.dossier_de(agent) / equipe.REPERE_PREMIERE_RENCONTRE).exists()},
    }


def verifier_frequence(frequence: str) -> str:
    from cron.jobs import parse_schedule
    frequence = " ".join(str(frequence).split())
    try:
        programme = parse_schedule(frequence)
    except ValueError as e:
        raise ValueError(f"Fréquence illisible : {e}") from e
    if programme.get("kind") == "once":
        raise ValueError("La routine régulière doit se répéter (par exemple « every 1h »).")
    return frequence


def poser(agent: str, *, routine: Optional[dict[str, Any]] = None, demarrage: Optional[dict[str, Any]] = None,
          reglage: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    from utils import atomic_yaml_write
    actuel = lire(agent, reglage)
    if routine is not None:
        actuel["routine"] = {"actif": bool(routine.get("actif", actuel["routine"]["actif"])),
                             "frequence": verifier_frequence(routine.get("frequence") or actuel["routine"]["frequence"])}
    if demarrage is not None:
        actuel["demarrage"] = {"actif": bool(demarrage.get("actif", actuel["demarrage"]["actif"]))}
    chemin = equipe.dossier_de(agent) / "profile.yaml"
    donnees = equipe._lire_yaml(chemin)
    donnees[CLE] = {"routine": actuel["routine"], "demarrage": actuel["demarrage"]}
    atomic_yaml_write(chemin, donnees, sort_keys=False)
    synchroniser_routine(agent, reglage)
    return lire(agent, reglage)


def _taches(agent: str, marque: str) -> list[dict[str, Any]]:
    from mbiling_cli.web_server_cron import _call_cron_for_profile
    return [j for j in _call_cron_for_profile(agent, "list_jobs", True) if j.get(MARQUE) == marque]


def synchroniser_routine(agent: str, reglage: Optional[dict[str, Any]] = None) -> Optional[str]:
    """Met la tâche planifiée de la routine régulière en accord avec le choix et le fichier.
    Retourne l'identifiant de la tâche active, ou ``None``."""
    from mbiling_cli.web_server_cron import _mutate_cron_for_profile
    choix = lire(agent, reglage)["routine"]
    contenu = equipe.lire(agent, "routine").strip()
    existantes = _taches(agent, "routine")
    if not (choix["actif"] and contenu):
        for tache in existantes:
            _mutate_cron_for_profile(agent, "remove_job", tache["id"])
        return None
    consigne = str(_reglage_fichiers(reglage).get("consigne_routine") or _CONSIGNE_ROUTINE)
    texte = equipe.remplir(consigne, {"contenu": contenu, **equipe.valeurs_de(agent)})
    nom = f"Routine régulière — {equipe.fiche_courte(agent)['nom']}"
    if existantes:
        premiere, *doublons = existantes
        for tache in doublons:
            _mutate_cron_for_profile(agent, "remove_job", tache["id"])
        maj: dict[str, Any] = {"prompt": texte, "name": nom}
        if premiere.get("schedule_display") != choix["frequence"] and premiere.get("schedule_raw") != choix["frequence"]:
            from cron.jobs import parse_schedule
            maj["schedule"] = parse_schedule(choix["frequence"])
        if not premiere.get("enabled", True):
            maj.update(enabled=True, state="scheduled", paused_reason=None)
        _mutate_cron_for_profile(agent, "update_job", premiere["id"], maj)
        return premiere["id"]
    tache = _mutate_cron_for_profile(agent, "create_job", prompt=texte, schedule=choix["frequence"], name=nom)
    _mutate_cron_for_profile(agent, "update_job", tache["id"], {MARQUE: "routine", "schedule_raw": choix["frequence"]})
    return tache["id"]


def lancer_demarrage(agent: str, reglage: Optional[dict[str, Any]] = None) -> Optional[str]:
    """Pose la tâche unique « au démarrage » si l'agent l'a activée et que BOOT.md a du contenu."""
    from mbiling_cli.web_server_cron import _mutate_cron_for_profile
    if not lire(agent, reglage)["demarrage"]["actif"]:
        return None
    contenu = equipe.lire(agent, "demarrage").strip()
    if not contenu:
        return None
    for tache in _taches(agent, "demarrage"):
        _mutate_cron_for_profile(agent, "remove_job", tache["id"])
    consigne = str(_reglage_fichiers(reglage).get("consigne_demarrage") or _CONSIGNE_DEMARRAGE)
    texte = equipe.remplir(consigne, {"contenu": contenu, **equipe.valeurs_de(agent)})
    tache = _mutate_cron_for_profile(agent, "create_job", prompt=texte, schedule="in 1m",
                                     name=f"Au démarrage — {equipe.fiche_courte(agent)['nom']}")
    _mutate_cron_for_profile(agent, "update_job", tache["id"], {MARQUE: "demarrage"})
    return tache["id"]


def au_demarrage_de_l_espace() -> None:
    """Au démarrage du tableau de bord : fichiers manquants depuis les modèles, puis routines de
    démarrage. Ne lève jamais : un agent en erreur n'empêche pas les autres."""
    from mbiling_cli.web_routers.accueil import lire_etat, reglage as reglage_accueil
    reglage = reglage_accueil()
    try:
        etat = lire_etat() if reglage else {}
    except Exception:  # noqa: BLE001
        etat = {}
    for agent in equipe.noms_des_agents():
        try:
            equipe.assurer_fichiers(agent, reglage, organisation=str(etat.get("organisation") or ""),
                                    mission=str(etat.get("mission") or ""))
            synchroniser_routine(agent, reglage)
            lancer_demarrage(agent, reglage)
        except Exception as e:  # noqa: BLE001
            _log.warning("Routines de l'agent %s non préparées : %s", agent, e)
