"""Écran « Extensions » de Management : les fonctions facultatives du moteur dans les cellules.

Ce qu'une organisation reçoit dépend de son plan (écran Plans : extensions installées à la création,
extensions qu'elle peut ajouter). Ici, pour tous les espaces : lesquelles s'installent seules quand une
fonction en a besoin, lesquelles sont bloquées quel que soit le plan, et ce que l'utilisateur lit sur la
carte « Installer ? ». On y règle aussi les réglages de départ
du moteur (voix et langue par défaut). Le réglage vit dans l'orchestrateur (clé ``extensions``), qui
l'écrit aussitôt dans la couche imposée de chaque cellule.
"""
from __future__ import annotations

import json
from typing import Any, Callable

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import Response

from .stockage import Stockage

P = "/management"
_PAYANT = {"payant", "payante", "non", "false", "0"}


def _ids(valeur: Any) -> list[str]:
    return str(valeur or "").replace(",", " ").split()


def _catalogue(valeur: Any) -> list[dict[str, Any]]:
    """« identifiant | nom | explication | gratuit ou payant », une ligne par extension."""
    lignes = []
    for ligne in str(valeur or "").splitlines():
        if not ligne.strip():
            continue
        parties = [p.strip() for p in ligne.split("|")]
        lignes.append({"id": parties[0], "libelle": parties[1] if len(parties) > 1 else "",
                       "description": parties[2] if len(parties) > 2 else "",
                       "gratuit": (parties[3].lower() if len(parties) > 3 else "gratuit") not in _PAYANT})
    return lignes


def _valeur(texte: str) -> Any:
    """Une valeur de réglage : nombre ou oui/non quand c'en est un, texte sinon."""
    try:
        valeur = json.loads(texte)
    except ValueError:
        return texte
    return valeur if isinstance(valeur, (bool, int, float)) else texte


def _reglages(valeur: Any) -> dict[str, Any]:
    """« clé.du.réglage = valeur », une ligne par réglage."""
    reglages: dict[str, Any] = {}
    for ligne in str(valeur or "").splitlines():
        if not ligne.strip():
            continue
        cle, _, texte = ligne.partition("=")
        reglages[cle.strip()] = _valeur(texte.strip())
    return reglages


def lire_formulaire(f: Any) -> dict[str, Any]:
    return {"automatiques": _ids(f.get("automatiques")),
            "bloquees": _ids(f.get("bloquees")), "catalogue": _catalogue(f.get("catalogue")),
            "reglages_depart": _reglages(f.get("reglages_depart"))}


def installer(app: FastAPI, *, stockage: Stockage, page: Callable[..., Response], exiger: Callable[[Request, str], Any],
              csrf_valide: Callable[[Any, Any], bool], ip: Callable[[Request], str | None],
              orchestrateur: httpx.Client) -> None:

    def lire() -> dict[str, Any]:
        rep = orchestrateur.get("/interne/reglages")
        rep.raise_for_status()
        return rep.json()["extensions"]

    def indisponible(session: Any, erreur: Exception) -> Response:
        return page("message.html", session, 502, titre="Extensions indisponibles",
                    texte=f"L'orchestrateur ne répond pas ({erreur}). Réessayez dans un instant.")

    def ecran(session: Any, statut: int = 200, extensions: dict[str, Any] | None = None, **contexte: Any) -> Response:
        if extensions is None:
            try:
                extensions = lire()
            except (httpx.HTTPError, ValueError, KeyError) as erreur:
                return indisponible(session, erreur)
        return page("extensions.html", session, statut, rubrique="cellules", extensions=extensions, **contexte)

    @app.get(f"{P}/extensions")
    def extensions_voir(request: Request) -> Response:
        session = exiger(request, "cellules.voir")
        return ecran(session) if not isinstance(session, Response) else session

    @app.post(f"{P}/extensions")
    async def extensions_enregistrer(request: Request) -> Response:
        session = exiger(request, "cellules.modifier")
        if isinstance(session, Response):
            return session
        f = await request.form()
        if not csrf_valide(session, f):
            return page("message.html", session, 403, titre="Action refusée", texte="Jeton de formulaire invalide.")
        try:
            avant = lire()
        except (httpx.HTTPError, ValueError, KeyError) as erreur:
            return indisponible(session, erreur)
        nouveau = lire_formulaire(f)
        try:
            rep = orchestrateur.put("/interne/reglages", json={"extensions": nouveau})
        except httpx.HTTPError as erreur:
            return ecran(session, 502, extensions=nouveau, erreurs=[f"Réglages non appliqués : {erreur}."])
        if rep.status_code == 400:
            return ecran(session, 400, extensions=nouveau, erreurs=rep.json().get("erreurs"))
        if rep.status_code != 200:
            return ecran(session, 502, extensions=nouveau, erreurs=[f"Réglages refusés ({rep.status_code})."])
        stockage.journaliser(session.email, "extensions des cellules modifiées",
                             {"avant": avant, "apres": rep.json()["extensions"]}, ip(request))
        return ecran(session, extensions=rep.json()["extensions"],
                     message="Extensions enregistrées : les espaces les appliquent tout de suite (les nouvelles "
                             "cellules reçoivent les réglages de départ à leur création).")
