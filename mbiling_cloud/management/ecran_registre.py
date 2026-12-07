"""Écran « Registre » de Management (1b.4) : écritures comptables, soldes par organisation, état de la
chaîne d'empreintes, écriture manuelle (paiement reçu hors ligne, correction) et export CSV.

La facturation est seule juge des droits : les paiements en ligne (1b.3) et les débits de crédits
(1b.5) s'inscriront ici par ``Registre.inscrire``, avec leur référence pour ne jamais compter double.
"""
from __future__ import annotations

import csv
import io
import re
import time
from typing import Any, Callable

from fastapi import FastAPI, Request
from fastapi.responses import Response

from .registre import NATURES, ErreurRegistre, Registre

P = "/management"
_ALIAS = re.compile(r"^org-[a-z0-9-]{2,40}$")


def installer(app: FastAPI, *, droits: dict[str, Any], registre: Registre, page: Callable[..., Response],
              exiger: Callable[[Request, str], Any], csrf_valide: Callable[[Any, Any], bool], journaliser: Callable[..., None],
              ip: Callable[[Request], str | None]) -> None:
    lignes_max = int(droits.get("registre_lignes", 200))
    devise_defaut = str(droits.get("registre_devise_defaut", "XOF"))

    def ecran(session: Any, organisation: str = "", statut: int = 200, **contexte: Any) -> Response:
        return page("registre.html", session, statut, ecritures=registre.ecritures(organisation or None, lignes_max),
                    soldes=registre.soldes(), intact=registre.intact(), natures=NATURES, filtre=organisation,
                    devise_defaut=devise_defaut, **contexte)

    @app.get(f"{P}/registre")
    def voir(request: Request) -> Response:
        session = exiger(request, "registre.voir")
        if isinstance(session, Response):
            return session
        organisation = request.query_params.get("organisation", "")
        return ecran(session, organisation if _ALIAS.fullmatch(organisation) else "")

    @app.get(f"{P}/registre.csv")
    def exporter(request: Request) -> Response:
        session = exiger(request, "registre.voir")
        if isinstance(session, Response):
            return session
        sortie = io.StringIO()
        ecrivain = csv.writer(sortie, delimiter=";")
        ecrivain.writerow(["id", "date (UTC)", "organisation", "nature", "montant", "devise", "credits", "source",
                           "reference", "auteur", "libelle"])
        for e in registre.toutes():
            ecrivain.writerow([e["id"], time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime(e["quand"])), e["organisation"],
                               e["nature"], e["montant"], e["devise"], e["credits"], e["source"], e["reference"] or "",
                               e["qui"], e["libelle"]])
        journaliser(session.email, "registre exporté", {}, ip(request))
        return Response("﻿" + sortie.getvalue(), media_type="text/csv; charset=utf-8",
                        headers={"Content-Disposition": 'attachment; filename="registre-mbiling.csv"'})

    @app.post(f"{P}/registre")
    async def ecrire(request: Request) -> Response:
        session = exiger(request, "registre.ecrire")
        if isinstance(session, Response):
            return session
        f = await request.form()
        if not csrf_valide(session, f):
            return page("message.html", session, 403, titre="Action refusée", texte="Jeton de formulaire invalide.")
        organisation = str(f.get("organisation", "")).strip()
        erreurs = [] if _ALIAS.fullmatch(organisation) else ["Organisation : un alias du type org-…"]
        try:
            montant = int(str(f.get("montant", "") or "0").replace(" ", ""))
            credits = int(str(f.get("credits", "") or "0").replace(" ", ""))
        except ValueError:
            erreurs.append("Montant et crédits sont des nombres entiers.")
            montant = credits = 0
        libelle = str(f.get("libelle", "")).strip()
        if not libelle:
            erreurs.append("Le motif est obligatoire : il reste dans le registre.")
        if not erreurs:
            try:
                e = registre.inscrire(organisation=organisation, nature=str(f.get("nature", "")), qui=session.email,
                                      source="management", montant=montant,
                                      devise=str(f.get("devise", "")).strip().upper(), credits=credits,
                                      reference=str(f.get("reference", "")), libelle=libelle)
            except ErreurRegistre as erreur:
                erreurs.append(str(erreur)[:1].upper() + str(erreur)[1:] + ".")
        if erreurs:
            return ecran(session, organisation if _ALIAS.fullmatch(organisation) else "", 400, erreurs=erreurs)
        journaliser(session.email, "écriture au registre", {"ecriture": e["id"], "organisation": organisation,
                                                            "nature": e["nature"], "montant": e["montant"],
                                                            "devise": e["devise"], "credits": e["credits"]}, ip(request))
        return ecran(session, organisation, message=f"Écriture n° {e['id']} inscrite.")
