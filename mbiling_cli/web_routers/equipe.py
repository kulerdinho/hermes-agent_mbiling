"""``/api/equipe`` et fichiers d'un agent : l'organigramme et la page de l'agent de Mbiling Web.

Tout ce qui se réglait en ligne de commande dans le dossier d'un agent (IDENTITY.md, SOUL.md,
AGENTS.md, TOOLS.md, USER.md, MEMORY.md, HEARTBEAT.md, BOOT.md, BOOTSTRAP.md) se lit et s'écrit ici,
par une clé — jamais par un chemin libre. Les modèles par défaut viennent de Management
(``mbiling.accueil.fichiers_agent``).
"""
from __future__ import annotations

import time
from typing import Any, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from mbiling_cli import equipe
from mbiling_cli import equipe_routines as routines

router = APIRouter()


def _agent(nom: str) -> str:
    try:
        dossier = equipe.dossier_de(nom)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    if not dossier.is_dir():
        raise HTTPException(status_code=404, detail=f"L'agent « {nom} » n'existe pas.")
    return nom


def _cle(cle: str) -> str:
    if cle not in equipe.FICHIERS:
        raise HTTPException(status_code=404, detail=f"Fichier inconnu : {cle}")
    return cle


def _reglage() -> Optional[dict[str, Any]]:
    from mbiling_cli.web_routers.accueil import reglage
    return reglage()


def _etat_accueil() -> dict[str, Any]:
    from mbiling_cli.web_routers.accueil import lire_etat
    try:
        return lire_etat() if _reglage() else {}
    except Exception:  # noqa: BLE001
        return {}


def _modele(agent: str, cle: str) -> str:
    modele = equipe.modeles_pour(agent, _reglage()).get(cle, "")
    if not modele.strip():
        return ""
    etat = _etat_accueil()
    return equipe.remplir(modele, equipe.valeurs_de(agent, str(etat.get("organisation") or ""),
                                                     str(etat.get("mission") or "")))


def _resume(agent: str, cle: str) -> dict[str, Any]:
    f = equipe.FICHIERS[cle]
    chemin = equipe.chemin_de(agent, cle)
    texte = equipe.lire(agent, cle)
    return {"cle": cle, "fichier": f.chemin.split("/")[-1], "titre": f.titre, "taille": len(texte.strip()),
            "limite": equipe.limite_de(cle, agent), "modifie_le": chemin.stat().st_mtime if chemin.is_file() else None,
            "modele": bool(equipe.modeles_pour(agent, _reglage()).get(cle, "").strip())}


def assurer_fichiers_du_nouvel_agent(agent: str) -> list[str]:
    """Fichiers d'un agent qui vient d'être créé, depuis les modèles de Management (s'il y en a)."""
    etat = _etat_accueil()
    return equipe.assurer_fichiers(agent, _reglage(), organisation=str(etat.get("organisation") or ""),
                                   mission=str(etat.get("mission") or ""))


# --- Organigramme ----------------------------------------------------------------------------------

@router.get("/api/equipe")
async def lire_equipe() -> dict[str, Any]:
    def _lire() -> dict[str, Any]:
        from mbiling_cli.web_routers.accueil import photo_de
        responsables = equipe.responsables()
        agents = []
        for nom, chef in responsables.items():
            fiche = equipe.fiche_courte(nom)
            agents.append({"agent": nom, "nom": fiche["nom"], "role": fiche["role"], "responsable": chef,
                           "photo": photo_de(equipe.dossier_de(nom)) is not None})
        proposes = [a for a in (_etat_accueil().get("agents_proposes") or []) if isinstance(a, dict)]
        existants = {a["nom"].casefold() for a in agents}
        return {"principal": equipe.PRINCIPAL, "agents": agents,
                "proposes": [a for a in proposes if str(a.get("nom", "")).casefold() not in existants]}
    return await run_in_threadpool(_lire)


class Rattachement(BaseModel):
    responsable: Optional[str] = Field(default=None, max_length=64)


@router.put("/api/profiles/{name}/rattachement")
async def rattacher(name: str, body: Rattachement) -> dict[str, Any]:
    agent = _agent(name)
    try:
        await run_in_threadpool(equipe.poser_responsable, agent, body.responsable or None)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    return {"ok": True, "responsable": equipe.responsables().get(agent)}


# --- Fichiers --------------------------------------------------------------------------------------

@router.get("/api/profiles/{name}/fichiers")
async def lister_fichiers(name: str) -> dict[str, Any]:
    agent = _agent(name)
    return await run_in_threadpool(lambda: {"agent": agent, "fichiers": [_resume(agent, c) for c in equipe.FICHIERS]})


@router.get("/api/profiles/{name}/fichiers/{cle}")
async def lire_fichier(name: str, cle: str) -> dict[str, Any]:
    agent, cle = _agent(name), _cle(cle)
    return await run_in_threadpool(lambda: {**_resume(agent, cle), "contenu": equipe.lire(agent, cle)})


class Contenu(BaseModel):
    contenu: str = Field(default="", max_length=200_000)


def _ecrire_memoire(agent: str, cle: str, texte: str) -> None:
    """USER.md / MEMORY.md : mêmes entrées séparées par « § » que l'outil mémoire, sous son verrou."""
    from tools.memory_tool_store import ENTRY_DELIMITER, MemoryStore
    from utils import atomic_write_text
    entrees = [e.strip() for e in texte.replace("\r\n", "\n").split(ENTRY_DELIMITER) if e.strip()]
    total = len(ENTRY_DELIMITER.join(entrees))
    if total > (limite := equipe.limite_de(cle, agent)):
        raise ValueError(f"Trop long : {total} caractères pour {limite} au plus.")
    chemin = equipe.chemin_de(agent, cle)
    chemin.parent.mkdir(parents=True, exist_ok=True)
    with MemoryStore._file_lock(chemin):
        atomic_write_text(chemin, ENTRY_DELIMITER.join(entrees), tmp_prefix=".mem_")


@router.put("/api/profiles/{name}/fichiers/{cle}")
async def ecrire_fichier(name: str, cle: str, body: Contenu) -> dict[str, Any]:
    agent, cle = _agent(name), _cle(cle)

    def _ecrire() -> dict[str, Any]:
        if cle in equipe.MEMOIRES:
            _ecrire_memoire(agent, cle, body.contenu)
        else:
            if len(body.contenu.strip()) > (limite := equipe.limite_de(cle, agent)):
                raise ValueError(f"Trop long : {len(body.contenu.strip())} caractères pour {limite} au plus.")
            equipe.ecrire(agent, cle, body.contenu)
        if cle == "routine":
            routines.synchroniser_routine(agent, _reglage())
        return {**_resume(agent, cle), "contenu": equipe.lire(agent, cle)}

    try:
        return await run_in_threadpool(_ecrire)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.get("/api/profiles/{name}/fichiers/{cle}/modele")
async def modele_fichier(name: str, cle: str) -> dict[str, Any]:
    agent, cle = _agent(name), _cle(cle)
    return {"cle": cle, "contenu": await run_in_threadpool(_modele, agent, cle)}


# --- Routines --------------------------------------------------------------------------------------

@router.get("/api/profiles/{name}/routines")
async def lire_routines(name: str) -> dict[str, Any]:
    agent = _agent(name)
    return await run_in_threadpool(routines.lire, agent, _reglage())


class ChoixRoutine(BaseModel):
    actif: Optional[bool] = None
    frequence: Optional[str] = Field(default=None, max_length=80)


class Routines(BaseModel):
    routine: Optional[ChoixRoutine] = None
    demarrage: Optional[ChoixRoutine] = None


@router.put("/api/profiles/{name}/routines")
async def poser_routines(name: str, body: Routines) -> dict[str, Any]:
    agent = _agent(name)

    def _poser() -> dict[str, Any]:
        return routines.poser(
            agent, reglage=_reglage(),
            routine=body.routine.model_dump(exclude_none=True) if body.routine else None,
            demarrage=body.demarrage.model_dump(exclude_none=True) if body.demarrage else None)

    try:
        return await run_in_threadpool(_poser)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.post("/api/profiles/{name}/premiere-rencontre/rejouer")
async def rejouer_premiere_rencontre(name: str) -> dict[str, Any]:
    agent = _agent(name)
    (equipe.dossier_de(agent) / equipe.REPERE_PREMIERE_RENCONTRE).unlink(missing_ok=True)
    return {"ok": True, "le": time.time()}
