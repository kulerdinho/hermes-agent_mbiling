"""Route d'inscription automatique d'un PC : /api/plugins/mbiling_mains/appareil.

Mbiling Desktop l'appelle juste après la connexion de l'utilisateur (avec sa session), quand il
autorise l'agent à utiliser son PC. La cellule demande alors au Relais un jeton d'appareil pour
SON organisation et le renvoie au PC, qui le garde chiffré : l'utilisateur ne saisit rien.

Configuration (environnement de la cellule, jamais le code) :
  MBILING_RELAIS_URL, MBILING_RELAIS_JETON, MBILING_ORGANISATION (voir transport.py)
  MBILING_RELAIS_URL_PUBLIQUE  adresse du Relais vue depuis les PC (ex. wss://api.mbiling.com/mains)
"""
from __future__ import annotations

import asyncio
import os
from typing import Any

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel

from plugins.mbiling_mains.transport import ConfigRelais, MainsIndisponibles, inscrire_appareil

router = APIRouter()


class DemandeAppareil(BaseModel):
    nom: str = ""


@router.post("/appareil")
async def inscrire(demande: DemandeAppareil, request: Request) -> dict[str, Any]:
    session = getattr(request.state, "session", None)
    par_jeton = bool(getattr(request.state, "token_authenticated", False))
    if session is None and not par_jeton:
        raise HTTPException(status_code=401, detail="connexion requise")
    try:
        config = ConfigRelais.depuis_environnement()
    except MainsIndisponibles as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    # Une cellule sert une seule organisation : un compte d'une autre organisation est refusé.
    organisation_session = getattr(session, "org_id", None) if session is not None else None
    if organisation_session and organisation_session != config.organisation:
        raise HTTPException(status_code=403, detail="ce compte n'appartient pas à l'organisation de ce serveur")
    utilisateur, sid = _compte_et_session(session)
    try:
        inscrit = await asyncio.to_thread(inscrire_appareil, config, demande.nom.strip()[:120], utilisateur, sid)
    except MainsIndisponibles as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {
        "appareil": inscrit["appareil"],
        "jeton": inscrit["jeton"],
        "relais_url": os.environ.get("MBILING_RELAIS_URL_PUBLIQUE") or None,
    }


def _compte_et_session(session: Any) -> tuple[str, str]:
    """Le compte (``sub``) et la session de connexion (``sid``) qui inscrivent le PC. Le jeton
    d'identité a déjà été vérifié par la porte d'entrée : on ne fait qu'en lire le ``sid``."""
    if session is None:
        return "", ""
    import jwt
    try:
        sid = jwt.decode(getattr(session, "access_token", "") or "", options={"verify_signature": False}).get("sid") or ""
    except jwt.PyJWTError:  # jeton non JWT (autre fournisseur de connexion) : pas de session à rattacher
        sid = ""
    return str(getattr(session, "user_id", "") or ""), str(sid)


# ---- Écran du navigateur du PC (1c.7, 1c.8) : vue en direct et reprise de main --------------------

def _connecte(request: Request) -> bool:
    """Compte connecté (nuage), jeton d'appareil, ticket de Mbiling Desktop, ou jeton de session du
    tableau de bord lui-même (installation locale, sans compte) : les mêmes portes que le reste de /api."""
    if getattr(request.state, "session", None) is not None or getattr(request.state, "token_authenticated", False) \
            or getattr(request.state, "native_http_principal", None):
        return True
    from mbiling_cli.web_server import _has_valid_session_token
    return _has_valid_session_token(request)


def _exiger_vue(request: Request) -> None:
    from plugins.mbiling_mains import ecran
    if not _connecte(request):
        raise HTTPException(status_code=401, detail="connexion requise")
    if not ecran.vue_permise():
        raise HTTPException(status_code=403, detail="vue du navigateur du PC coupée par votre organisation")


class Geste(BaseModel):
    type: str
    x: float = 0
    y: float = 0
    dy: float = 0
    texte: str = ""
    touche: str = ""


@router.get("/ecran/activite")
async def ecran_activite(request: Request) -> dict[str, Any]:
    """L'agent se sert-il du navigateur du PC ? Lu toutes les quelques secondes par Mbiling Web, Desktop
    et mobile pour ouvrir la fenêtre flottante sur toutes leurs pages. Jamais 403 : une vue coupée
    répond simplement ``actif: false``."""
    from plugins.mbiling_mains import ecran
    if not _connecte(request):
        raise HTTPException(status_code=401, detail="connexion requise")
    etat = await asyncio.to_thread(ecran.activite)
    if etat.get("profil"):
        etat["agent"] = await asyncio.to_thread(ecran.fiche_agent, etat["profil"])
    return etat


@router.get("/ecran/agent/{profil}/photo")
async def ecran_photo_agent(profil: str, request: Request) -> dict[str, Any]:
    """La photo de l'agent en JSON (base64), pour les clients dont la porte REST ne lit que du JSON."""
    import base64

    from plugins.mbiling_mains import ecran
    if not _connecte(request):
        raise HTTPException(status_code=401, detail="connexion requise")
    photo = await asyncio.to_thread(ecran.photo_agent, profil)
    if photo is None:
        raise HTTPException(status_code=404, detail="Pas de photo.")
    return {"type": photo[0], "image": base64.b64encode(photo[1]).decode("ascii")}


@router.get("/ecran/onglets")
async def ecran_onglets(request: Request) -> dict[str, Any]:
    from plugins.mbiling_mains import ecran
    _exiger_vue(request)
    try:
        liste = await asyncio.to_thread(ecran.onglets)
    except MainsIndisponibles as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    # « lieu » : pc ou nuage (vide : navigateur local, sans Relais).
    return {"onglets": [{k: o[k] for k in ("id", "titre", "adresse")} for o in liste], "lieu": ecran.lieu()}


@router.get("/ecran/{onglet}/capture")
async def ecran_capture(onglet: str, request: Request) -> Response:
    from plugins.mbiling_mains import ecran
    _exiger_vue(request)
    try:
        image = await ecran.capture(onglet)
    except (MainsIndisponibles, OSError, asyncio.TimeoutError) as exc:
        raise HTTPException(status_code=503, detail=str(exc) or "navigateur du PC injoignable") from exc
    return Response(content=image, media_type="image/jpeg", headers={"Cache-Control": "no-store"})


@router.get("/ecran/{onglet}/image")
async def ecran_image(onglet: str, request: Request) -> dict[str, Any]:
    """La même capture, en JSON (base64) : pour les clients dont la porte REST ne lit que du JSON
    (Mbiling Desktop par ``ctx.rest``, l'application mobile)."""
    import base64

    from plugins.mbiling_mains import ecran
    _exiger_vue(request)
    try:
        image = await ecran.capture(onglet)
    except (MainsIndisponibles, OSError, asyncio.TimeoutError) as exc:
        raise HTTPException(status_code=503, detail=str(exc) or "navigateur du PC injoignable") from exc
    return {"type": "image/jpeg", "image": base64.b64encode(image).decode("ascii")}


@router.get("/ecran/{onglet}/scene")
async def ecran_scene(onglet: str, request: Request) -> dict[str, Any]:
    """L'image (base64) avec la taille de la vue et le champ qui a le focus : l'écran y dessine le
    curseur de l'agent, ses clics et ce qu'il écrit."""
    from plugins.mbiling_mains import ecran
    _exiger_vue(request)
    try:
        return await ecran.scene(onglet)
    except (MainsIndisponibles, OSError, asyncio.TimeoutError) as exc:
        raise HTTPException(status_code=503, detail=str(exc) or "navigateur du PC injoignable") from exc


@router.post("/ecran/{onglet}/geste")
async def ecran_geste(onglet: str, geste: Geste, request: Request) -> dict[str, Any]:
    from plugins.mbiling_mains import ecran
    _exiger_vue(request)
    try:
        await ecran.agir(onglet, geste.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (MainsIndisponibles, OSError, asyncio.TimeoutError) as exc:
        raise HTTPException(status_code=503, detail=str(exc) or "navigateur du PC injoignable") from exc
    return {"ok": True}
