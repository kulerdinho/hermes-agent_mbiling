"""Écran « Surveillance » de Management et page d'état publique ``/etat`` (1e.4).

Branché par ``creer_app`` : il reçoit les outils de l'application (pages, sessions, stockage) plutôt
que de les recréer. La mesure elle-même et les alertes sont dans ``surveillance.py``.
"""
from __future__ import annotations

import time
from typing import Any, Callable

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import Response

from . import surveillance
from .stockage import Stockage

P = "/management"
SMTP = "smtp"


def installer(app: FastAPI, *, droits: dict[str, Any], stockage: Stockage, page: Callable[..., Response],
              exiger: Callable[[Request, str], Any], csrf_valide: Callable[[Any, Any], bool],
              ip: Callable[[Request], str | None], envoyeur: Callable[..., None],
              client: httpx.Client) -> Callable[[], dict[str, Any]]:
    """Ajoute les routes ; rend la tâche de fond (une mesure + les alertes) à lancer régulièrement."""
    defauts = droits.get("surveillance_defauts", {})
    services = droits.get("surveillance_services", [])
    disques = droits.get("surveillance_disques", [])

    def reglages() -> dict[str, Any]:
        enregistres = {k: v for k, v in (stockage.lire(surveillance.CLE) or {}).items() if not k.startswith("_")}
        return {**defauts, **enregistres}

    def destinataires() -> list[str]:
        return [a.strip() for a in str(reglages().get("destinataires", "")).split(",") if a.strip()]

    def envoyer_alerte(sujet: str, texte: str) -> None:
        smtp = stockage.lire(SMTP)
        if smtp is None:
            raise RuntimeError("emails non configurés (Management → Emails)")
        if not destinataires():
            raise RuntimeError("aucun destinataire d'alerte (Management → Surveillance)")
        envoyeur(smtp, stockage.secret(SMTP), destinataires(), sujet, texte)

    def surveiller() -> dict[str, Any]:
        etat = surveillance.mesurer(services, disques, client)
        stockage.ecrire(surveillance.CLE_ETAT, etat, "système")
        en_cours = {k: v for k, v in (stockage.lire(surveillance.CLE_ALERTES) or {}).items() if not k.startswith("_")}
        suivants = surveillance.alerter(etat, reglages(), en_cours, envoyer_alerte,
                                        lambda action, detail: stockage.journaliser("système", action, detail))
        stockage.ecrire(surveillance.CLE_ALERTES, suivants, "système")
        return etat

    def derniere_mesure() -> dict[str, Any] | None:
        etat = stockage.lire(surveillance.CLE_ETAT)
        return {k: v for k, v in etat.items() if not k.startswith("_")} if etat else None

    def alertes() -> dict[str, Any]:
        return {k: v for k, v in (stockage.lire(surveillance.CLE_ALERTES) or {}).items() if not k.startswith("_")}

    def ecran(session: Any, statut: int = 200, **contexte: Any) -> Response:
        contexte.setdefault("reglages", reglages())
        return page("surveillance.html", session, statut, etat=derniere_mesure(), alertes=alertes(), **contexte)

    @app.get("/etat")
    def etat_public() -> Response:
        etat = derniere_mesure()
        recente = etat is not None and time.time() - etat["quand"] < 15 * 60
        return page("etat.html", None, services=(etat or {}).get("services", []), quand=(etat or {}).get("quand"),
                    recente=recente)

    @app.get(f"{P}/surveillance")
    def voir(request: Request) -> Response:
        session = exiger(request, "surveillance.voir")
        return ecran(session) if not isinstance(session, Response) else session

    @app.post(f"{P}/surveillance")
    async def regler(request: Request) -> Response:
        session = exiger(request, "surveillance.modifier")
        if isinstance(session, Response):
            return session
        formulaire = await request.form()
        if not csrf_valide(session, formulaire):
            return page("message.html", session, 403, titre="Action refusée", texte="Jeton de formulaire invalide.")
        propres, erreurs = surveillance.verifier_reglages(dict(formulaire))
        if erreurs:
            return ecran(session, 400, reglages={**reglages(), **propres}, erreurs=erreurs)
        avant = reglages()
        stockage.ecrire(surveillance.CLE, propres, session.email)
        stockage.journaliser(session.email, "réglages de surveillance modifiés",
                             {"avant": {k: avant.get(k) for k in propres}, "apres": propres}, ip(request))
        return ecran(session, message="Réglages de surveillance enregistrés.")

    @app.post(f"{P}/surveillance/essai")
    async def essai(request: Request) -> Response:
        session = exiger(request, "surveillance.modifier")
        if isinstance(session, Response):
            return session
        if not csrf_valide(session, await request.form()):
            return page("message.html", session, 403, titre="Action refusée", texte="Jeton de formulaire invalide.")
        try:
            envoyer_alerte("Mbiling — alerte de test", "Ceci est une alerte de test envoyée depuis Management → "
                           "Surveillance. Les vraies alertes arriveront de la même façon.\n\n— Mbiling\n")
        except Exception as erreur:  # noqa: BLE001 — smtplib, réseau, réglages : montré à l'administrateur
            return ecran(session, 502, erreurs=[f"Échec de l'envoi : {erreur}"])
        stockage.journaliser(session.email, "alerte de test envoyée", {"a": destinataires()}, ip(request))
        return ecran(session, message=f"Alerte de test envoyée à {', '.join(destinataires())}.")

    return surveiller
