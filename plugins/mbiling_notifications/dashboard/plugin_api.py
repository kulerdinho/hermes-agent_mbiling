"""Routes des notifications : /api/plugins/mbiling_notifications/...

Appelées par Mbiling Mobile avec la session de l'utilisateur (jeton de la connexion native) :

  PUT  /appareils                  inscrire ce téléphone (jeton Expo, nom, fuseau horaire)
  POST /appareils/retirer          le retirer (déconnexion)
  GET  /reglages?jeton=…           ses préférences
  PUT  /reglages                   les changer (types de notifications, heures calmes)
  POST /essai                      envoyer une notification d'essai à ce téléphone
  POST /approbations/{id}          répondre depuis la notification : « once » ou « deny »
"""

from __future__ import annotations

import asyncio
import os
from dataclasses import asdict
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from plugins.mbiling_notifications import approbations, envoi, messages
from plugins.mbiling_notifications.appareils import Registre, jeton_valide

router = APIRouter()


def _utilisateur(request: Request) -> str:
    """L'utilisateur connecté. Un jeton d'administration seul ne suffit pas : un téléphone
    appartient à une personne."""
    session = getattr(request.state, "session", None)
    utilisateur = str(getattr(session, "user_id", "") or "") if session is not None else ""
    if not utilisateur:
        raise HTTPException(status_code=401, detail="connexion requise")
    organisation = os.environ.get("MBILING_ORGANISATION")
    organisation_session = getattr(session, "org_id", None)
    if organisation and organisation_session and organisation_session != organisation:
        raise HTTPException(status_code=403, detail="ce compte n'appartient pas à l'organisation de ce serveur")
    return utilisateur


def _jeton(jeton: str) -> str:
    if not jeton_valide(jeton):
        raise HTTPException(status_code=400, detail="jeton de notification invalide")
    return jeton


class Inscription(BaseModel):
    jeton: str
    nom: str = ""
    plateforme: str = ""
    fuseau: str = "UTC"


class Retrait(BaseModel):
    jeton: str


class Reglages(BaseModel):
    jeton: str
    types: dict[str, bool] | None = None
    calme: dict[str, Any] | None = None


class Reponse(BaseModel):
    choix: str


def _vue(appareil) -> dict[str, Any]:
    d = asdict(appareil)
    d.pop("utilisateur", None)
    return d


@router.put("/appareils")
async def inscrire(demande: Inscription, request: Request) -> dict[str, Any]:
    utilisateur = _utilisateur(request)
    appareil = await asyncio.to_thread(
        Registre.de_la_cellule().inscrire,
        _jeton(demande.jeton),
        utilisateur,
        nom=demande.nom.strip(),
        plateforme=demande.plateforme.strip(),
        fuseau=demande.fuseau.strip() or "UTC",
    )
    return _vue(appareil)


@router.post("/appareils/retirer")
async def retirer(demande: Retrait, request: Request) -> dict[str, Any]:
    utilisateur = _utilisateur(request)
    retires = await asyncio.to_thread(Registre.de_la_cellule().retirer, [_jeton(demande.jeton)], utilisateur)
    return {"retires": retires}


@router.get("/reglages")
async def lire_reglages(jeton: str, request: Request) -> dict[str, Any]:
    utilisateur = _utilisateur(request)
    appareil = await asyncio.to_thread(Registre.de_la_cellule().un, _jeton(jeton))
    if appareil is None or appareil.utilisateur != utilisateur:
        raise HTTPException(status_code=404, detail="téléphone non inscrit")
    return _vue(appareil)


@router.put("/reglages")
async def regler(demande: Reglages, request: Request) -> dict[str, Any]:
    utilisateur = _utilisateur(request)
    try:
        appareil = await asyncio.to_thread(
            Registre.de_la_cellule().regler, _jeton(demande.jeton), utilisateur, types=demande.types, calme=demande.calme
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if appareil is None:
        raise HTTPException(status_code=404, detail="téléphone non inscrit")
    return _vue(appareil)


@router.post("/essai")
async def essai(demande: Retrait, request: Request) -> dict[str, Any]:
    utilisateur = _utilisateur(request)
    jeton = _jeton(demande.jeton)
    registre = Registre.de_la_cellule()
    appareil = await asyncio.to_thread(registre.un, jeton)
    if appareil is None or appareil.utilisateur != utilisateur:
        raise HTTPException(status_code=404, detail="téléphone non inscrit")
    vises = await asyncio.to_thread(envoi.deposer, messages.essai(messages.TEXTES_PAR_DEFAUT), registre, {jeton})
    return {"envoyee": vises > 0}


@router.post("/approbations/{id_demande}")
async def repondre(id_demande: str, demande: Reponse, request: Request) -> dict[str, Any]:
    _utilisateur(request)
    try:
        retenue = await asyncio.to_thread(approbations.repondre, id_demande, demande.choix)
    except approbations.Refus as exc:
        raise HTTPException(status_code=exc.statut, detail=str(exc)) from exc
    return {"resultat": "retenue" if retenue else "deja_reglee"}
