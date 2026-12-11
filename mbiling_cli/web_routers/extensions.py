"""``/api/extensions`` : les extensions d'une cellule Mbiling, proposées avant d'être installées.

Quand une fonction a besoin d'une extension absente (voix hors ligne, réunions Google Meet…), le moteur
note la demande au lieu d'installer en silence (``pm.extensions_cellule``). Mbiling Web lit ces
demandes ici et montre une carte « Installer ? » : l'utilisateur installe ou refuse (refus retenu).
Le réglage (automatiques, permises par le plan de l'organisation, bloquées, catalogue) vient de
Management par la couche imposée
(``mbiling.extensions``). Hors d'une cellule Mbiling, ou sans réglage : ``{"actif": false}``.

L'installation tourne en arrière-plan (``mbiling pm install --extra X``) ; ensuite l'espace redémarre
de lui-même pour charger l'extension (``mbiling_cli.dependency_restart``).
"""
from __future__ import annotations

import logging
import shutil
import subprocess
import sys
import threading
import time
from typing import Any

from fastapi import APIRouter, HTTPException
from starlette.concurrency import run_in_threadpool

from pm import extensions_cellule as cellule

_log = logging.getLogger("mbiling_cli.web_server")
router = APIRouter()
_garde = threading.Lock()
DUREE_MAX_S = 15 * 60


def _commande(extra: str) -> list[str]:
    lanceur = shutil.which("mbiling")
    base = [lanceur] if lanceur else [sys.executable, "-m", "mbiling_cli.main"]
    return [*base, "pm", "install", "--extra", extra]


def _installee(extra: str, etat: dict[str, Any]) -> bool:
    from pm.extras import available

    return available(extra) or (etat["installations"].get(extra) or {}).get("etat") == "installee"


def _etat_de(extra: str, pol: dict[str, Any], etat: dict[str, Any]) -> dict[str, Any]:
    installation = etat["installations"].get(extra) or {}
    if installation.get("etat") == "en_cours" and time.time() - float(installation.get("quand") or 0) < cellule.INSTALLATION_PERIMEE_S:
        return {"etat": "installation"}
    if _installee(extra, etat):
        return {"etat": "installee"}
    if extra in (pol.get("bloquees") or []):
        return {"etat": "bloquee"}
    if not cellule.permise(extra, pol):
        return {"etat": "hors_plan"}
    if installation.get("etat") in {"echec", "en_cours"}:
        return {"etat": "echec", "erreur": str(installation.get("erreur") or "L'installation s'est arrêtée en route.")}
    if extra in etat["demandes"]:
        return {"etat": "demandee"}
    if extra in etat["refusees"]:
        return {"etat": "refusee"}
    return {"etat": "disponible"}


def _liste() -> dict[str, Any]:
    pol = cellule.politique()
    if pol is None:
        return {"actif": False, "extensions": []}
    etat = cellule.lire()
    catalogue = {e["id"]: e for e in pol.get("catalogue") or [] if isinstance(e, dict) and isinstance(e.get("id"), str)}
    ids = list(catalogue) + [e for e in [*etat["demandes"], *etat["installations"]] if e not in catalogue]
    from pm.extras import ANCHORS, extra_supported

    extensions = []
    for extra in ids:
        if extra in ANCHORS and not extra_supported(extra):
            continue  # impossible sur ce serveur (ex. NeuTTS avec ce Python) : rien à proposer
        entree = catalogue.get(extra) or {}
        extensions.append({"id": extra, "libelle": str(entree.get("libelle") or extra),
                           "description": str(entree.get("description") or ""),
                           "gratuit": bool(entree.get("gratuit", True)), **_etat_de(extra, pol, etat)})
    return {"actif": True, "extensions": extensions}


def _verifier(extra: str) -> dict[str, Any]:
    from pm.extras import ANCHORS, extra_supported

    pol = cellule.politique()
    if pol is None:
        raise HTTPException(404, "Pas d'extensions hors d'un espace Mbiling.")
    if extra not in ANCHORS:
        raise HTTPException(404, "Extension inconnue.")
    if extra in (pol.get("bloquees") or []) or not extra_supported(extra):
        raise HTTPException(403, "Cette extension n'est pas disponible dans votre espace.")
    if not cellule.permise(extra, pol):
        raise HTTPException(403, "Cette extension n'est pas incluse dans le plan de votre organisation.")
    return pol


def _installer(extra: str) -> None:
    try:
        fin = subprocess.run(_commande(extra), capture_output=True, text=True, timeout=DUREE_MAX_S, check=False)
        resultat = {"etat": "installee", "quand": time.time()} if fin.returncode == 0 else {
            "etat": "echec", "quand": time.time(),
            "erreur": ((fin.stderr or fin.stdout or "").strip().splitlines() or ["erreur inconnue"])[-1][-300:]}
    except (OSError, subprocess.SubprocessError) as erreur:
        resultat = {"etat": "echec", "quand": time.time(), "erreur": str(erreur)[-300:]}
    if resultat["etat"] == "echec":
        _log.warning("extension %s non installée : %s", extra, resultat.get("erreur"))
    with _garde:
        etat = cellule.lire()
        etat["installations"][extra] = resultat
        cellule.ecrire(etat)


@router.get("/api/extensions")
async def lister() -> dict[str, Any]:
    return await run_in_threadpool(_liste)


@router.post("/api/extensions/{extra}/installer")
async def installer(extra: str) -> dict[str, Any]:
    await run_in_threadpool(_verifier, extra)

    def _lancer() -> bool:
        with _garde:
            etat = cellule.lire()
            if _installee(extra, etat):
                return False
            en_cours = etat["installations"].get(extra) or {}
            if en_cours.get("etat") == "en_cours" and time.time() - float(en_cours.get("quand") or 0) < cellule.INSTALLATION_PERIMEE_S:
                return False
            etat["acceptees"] = sorted(set(etat["acceptees"]) | {extra})
            etat["refusees"] = [e for e in etat["refusees"] if e != extra]
            etat["demandes"].pop(extra, None)
            etat["installations"][extra] = {"etat": "en_cours", "quand": time.time()}
            cellule.ecrire(etat)
            return True

    if await run_in_threadpool(_lancer):
        threading.Thread(target=_installer, args=(extra,), name=f"extension-{extra}", daemon=True).start()
    return {"id": extra, **_etat_de(extra, cellule.politique() or {}, cellule.lire())}


@router.post("/api/extensions/{extra}/refuser")
async def refuser(extra: str) -> dict[str, Any]:
    pol = await run_in_threadpool(_verifier, extra)

    def _noter() -> dict[str, Any]:
        with _garde:
            etat = cellule.lire()
            etat["refusees"] = sorted(set(etat["refusees"]) | {extra})
            etat["acceptees"] = [e for e in etat["acceptees"] if e != extra]
            etat["demandes"].pop(extra, None)
            if (etat["installations"].get(extra) or {}).get("etat") == "echec":
                etat["installations"].pop(extra)
            cellule.ecrire(etat)
            return etat

    return {"id": extra, **_etat_de(extra, pol, await run_in_threadpool(_noter))}
