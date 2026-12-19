"""Écran « Consommation » de Management (1b.7) : crédits d'IA utilisés ce mois par organisation, par
agent et par utilisateur, face au quota du plan ; alertes par email aux membres.

L'orchestrateur compte (dans les bases des cellules) et, quota atteint, coupe les nouvelles demandes
de la cellule ; Management affiche, règle (conversion jetons → crédits, message, seuil d'alerte,
textes des emails) et prévient une fois par seuil et par mois. Valeurs de départ : ``droits.json``
(« quota_defauts », « quota_textes »).
"""
from __future__ import annotations

import logging
import time
from typing import Any, Callable

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import Response

from .ecran_abonnements import envoyer_aux_membres, rendre
from .stockage import Stockage

P = "/management"
CLE_REGLAGES = "quota_reglages"
CLE_TEXTES = "textes_quota"
CLE_ALERTES = "alertes_quota"  # alias -> {"mois": "AAAA-MM", "envoyes": ["alerte", "atteint"]}
journal = logging.getLogger("mbiling.management.consommation")


def alertes_dues(pourcent: int | None, seuil_alerte: int, envoyes: list[str]) -> list[str]:
    """Alertes à envoyer maintenant ; quota atteint d'un coup, seule celle de 100 % part."""
    if pourcent is None or "atteint" in envoyes:
        return []
    if pourcent >= 100:
        return ["atteint"]
    return ["alerte"] if pourcent >= seuil_alerte and "alerte" not in envoyes else []


def installer(app: FastAPI, *, droits: dict[str, Any], stockage: Stockage, page: Callable[..., Response],
              exiger: Callable[[Request, str], Any], csrf_valide: Callable[[Any, Any], bool],
              ip: Callable[[Request], str | None], orchestrateur: httpx.Client, actif: bool,
              comptes: Any, envoyeur: Callable[..., None]) -> Callable[..., None]:
    """Ajoute les routes ; rend la tâche de fond (un tour : ``tourner()``)."""
    if stockage.lire(CLE_REGLAGES) is None:
        stockage.ecrire(CLE_REGLAGES, dict(droits.get("quota_defauts", {"alerte_pourcent": 80})), "système")
    if stockage.lire(CLE_TEXTES) is None:
        stockage.ecrire(CLE_TEXTES, dict(droits.get("quota_textes", {})), "système")

    def reglages() -> dict[str, Any]:
        return {k: v for k, v in (stockage.lire(CLE_REGLAGES) or {}).items() if not k.startswith("_")}

    def textes() -> dict[str, dict[str, str]]:
        return {k: v for k, v in (stockage.lire(CLE_TEXTES) or {}).items() if not k.startswith("_")}

    def lire_orchestrateur() -> tuple[dict[str, Any], list[dict[str, Any]]] | None:
        try:
            conso = orchestrateur.get("/interne/consommation")
            conso.raise_for_status()
            cellules = orchestrateur.get("/interne/cellules")
            cellules.raise_for_status()
            return conso.json(), cellules.json()["cellules"]
        except (httpx.HTTPError, ValueError, KeyError) as erreur:
            journal.info("orchestrateur injoignable pour la consommation : %s", erreur)
            return None

    def tourner() -> None:
        if not actif:
            return
        lu = lire_orchestrateur()
        if lu is None:
            return
        conso, cellules = lu
        seuil = int(reglages().get("alerte_pourcent", 80))
        tous, change = stockage.lire(CLE_ALERTES) or {}, False
        for c in cellules:
            mesure = conso["organisations"].get(c["alias"])
            if not mesure:
                continue
            etat = tous.get(c["alias"])
            if not etat or etat.get("mois") != mesure["mois"]:
                etat = tous[c["alias"]] = {"mois": mesure["mois"], "envoyes": []}
                change = True
            for cle in alertes_dues(mesure.get("pourcent"), seuil, etat["envoyes"]):
                modele = textes().get(cle, {})
                vars_ = {"organisation": c.get("nom") or c["alias"], "credits": mesure["credits"],
                         "quota": mesure["quota"], "pourcent": mesure["pourcent"]}
                envoi = (envoyer_aux_membres(stockage, comptes, envoyeur, c, rendre(modele["sujet"], vars_),
                                             rendre(modele["corps"], vars_))
                         if modele.get("sujet") and modele.get("corps") else "pas d'email pour cette alerte")
                etat["envoyes"].append(cle)
                change = True
                stockage.journaliser("système", "quota d'IA : " + ("atteint" if cle == "atteint" else "seuil d'alerte"),
                                     {"organisation": c["alias"], "credits": mesure["credits"], "quota": mesure["quota"],
                                      "envoi": envoi})
        if change:
            stockage.ecrire(CLE_ALERTES, tous, "système")

    def ecran(session: Any, statut: int = 200, **contexte: Any) -> Response:
        lu = lire_orchestrateur() if actif else None
        lignes, orch = None, {}
        if lu is not None:
            conso, cellules = lu
            orch = conso.get("reglages", {})
            lignes = []
            for c in cellules:
                noms = {m["sub"]: m.get("nom") or m["sub"] for m in c.get("membres_liste") or []}
                mesure = conso["organisations"].get(c["alias"])
                if mesure:
                    mesure = {**mesure, "credits_par_utilisateur": {noms.get(u, u): n for u, n in
                                                                    mesure["credits_par_utilisateur"].items()}}
                lignes.append({"alias": c["alias"], "nom": c.get("nom") or c["alias"], "plan": c.get("plan"),
                               "mesure": mesure})
        return page("consommation.html", session, statut, lignes=lignes, reglages=reglages(), textes=textes(),
                    orch=orch, mois=time.strftime("%m/%Y", time.gmtime()), **contexte)

    async def formulaire(request: Request) -> tuple[Any, Any] | Response:
        session = exiger(request, "consommation.modifier")
        if isinstance(session, Response):
            return session
        f = await request.form()
        if not csrf_valide(session, f):
            return page("message.html", session, 403, titre="Action refusée", texte="Jeton de formulaire invalide.")
        return session, f

    @app.get(f"{P}/consommation")
    def voir(request: Request) -> Response:
        session = exiger(request, "consommation.voir")
        return session if isinstance(session, Response) else ecran(session)

    @app.post(f"{P}/consommation/reglages")
    async def poser_reglages(request: Request) -> Response:
        lu = await formulaire(request)
        if isinstance(lu, Response):
            return lu
        session, f = lu
        try:
            alerte = int(str(f.get("alerte_pourcent", "")).strip())
            if not 1 <= alerte <= 99:
                raise ValueError
        except ValueError:
            return ecran(session, 400, erreurs=["Le seuil d'alerte est un pourcentage entre 1 et 99."])
        vers_orch = {"jetons_par_credit": str(f.get("jetons_par_credit", "")).strip(),
                     "quota_message": str(f.get("quota_message", "")).strip()}
        try:
            rep = orchestrateur.put("/interne/reglages", json=vers_orch)
        except httpx.HTTPError as erreur:
            return ecran(session, 502, erreurs=[f"Réglages non appliqués : {erreur}."])
        if rep.status_code == 400:
            return ecran(session, 400, erreurs=rep.json().get("erreurs"))
        if rep.status_code != 200:
            return ecran(session, 502, erreurs=[f"Réglages refusés ({rep.status_code})."])
        stockage.ecrire(CLE_REGLAGES, {"alerte_pourcent": alerte}, session.email)
        stockage.journaliser(session.email, "réglages des quotas modifiés", {"alerte_pourcent": alerte, **vers_orch},
                             ip(request))
        return ecran(session, message="Réglages des quotas enregistrés.")

    @app.post(f"{P}/consommation/textes")
    async def poser_textes(request: Request) -> Response:
        lu = await formulaire(request)
        if isinstance(lu, Response):
            return lu
        session, f = lu
        nouveaux = {cle: {"sujet": str(f.get(f"{cle}_sujet", "")).strip()[:200],
                          "corps": str(f.get(f"{cle}_corps", "")).replace("\r\n", "\n").strip()[:4000]}
                    for cle in ("alerte", "atteint")}
        stockage.ecrire(CLE_TEXTES, nouveaux, session.email)
        stockage.journaliser(session.email, "textes des alertes de quota modifiés", {}, ip(request))
        return ecran(session, message="Textes des alertes enregistrés (un sujet ou un corps vide : pas d'email).")

    return tourner
