"""Écran « Registre » de Management (1b.4) : écritures comptables, soldes par organisation, état de la
chaîne d'empreintes, écriture manuelle (paiement reçu hors ligne, correction) et export CSV.

La facturation est seule juge des droits : les paiements en ligne (1b.3) et les débits de crédits
(1b.5) s'inscriront ici par ``Registre.inscrire``, avec leur référence pour ne jamais compter double.
"""
from __future__ import annotations

import csv
import io
import re
import secrets
import time
from typing import Any, Callable

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response

from .registre import NATURES, ErreurRegistre, Registre

P = "/management"
CLE_FACTURATION = "facturation"
NATURES_RECUS = ("paiement", "remboursement")
_ALIAS = re.compile(r"^org-[a-z0-9-]{2,40}$")


def numero_recu(ecriture: dict[str, Any]) -> str:
    return f"R-{time.strftime('%Y', time.gmtime(ecriture['quand']))}-{ecriture['id']:06d}"


def installer(app: FastAPI, *, droits: dict[str, Any], registre: Registre, page: Callable[..., Response],
              exiger: Callable[[Request, str], Any], csrf_valide: Callable[[Any, Any], bool], journaliser: Callable[..., None],
              ip: Callable[[Request], str | None], stockage: Any = None, jeton_interne: str = "",
              orchestrateur: httpx.Client | None = None) -> None:
    lignes_max = int(droits.get("registre_lignes", 200))
    devise_defaut = str(droits.get("registre_devise_defaut", "XOF"))
    facturation_defauts = dict(droits.get("facturation_defauts", {}))

    def facturation() -> dict[str, str]:
        propre = (stockage.lire(CLE_FACTURATION) if stockage else None) or {}
        return {**facturation_defauts, **{k: v for k, v in propre.items() if not k.startswith("_")}}

    def ecran(session: Any, organisation: str = "", statut: int = 200, **contexte: Any) -> Response:
        return page("registre.html", session, statut, ecritures=registre.ecritures(organisation or None, lignes_max),
                    soldes=registre.soldes(), intact=registre.intact(), natures=NATURES, filtre=organisation,
                    devise_defaut=devise_defaut, facturation=facturation(), **contexte)

    @app.post(f"{P}/registre/facturation")
    async def poser_facturation(request: Request) -> Response:
        session = exiger(request, "registre.ecrire")
        if isinstance(session, Response):
            return session
        f = await request.form()
        if not csrf_valide(session, f):
            return page("message.html", session, 403, titre="Action refusée", texte="Jeton de formulaire invalide.")
        nouveau = {cle: str(f.get(cle, "")).replace("\r\n", "\n").strip()[:1000] for cle in facturation_defauts}
        if not nouveau.get("emetteur"):
            return ecran(session, statut=400, erreurs=["Le nom de l'émetteur des reçus est obligatoire."])
        avant = facturation()
        stockage.ecrire(CLE_FACTURATION, nouveau, session.email)
        journaliser(session.email, "mentions des reçus modifiées", {"avant": avant, "apres": nouveau}, ip(request))
        return ecran(session, message="Mentions des reçus enregistrées.")

    def organisation_de(sub: str) -> dict[str, str] | None:
        if orchestrateur is None:
            return None
        rep = orchestrateur.get("/interne/cellules")
        rep.raise_for_status()
        for c in rep.json()["cellules"]:
            if any(m.get("sub") == sub for m in c.get("membres_liste") or []):
                return {"alias": c["alias"], "nom": c.get("nom") or c["alias"]}
        return None

    @app.get("/interne/recus")
    def interne_recus(request: Request) -> Response:
        """Reçus de l'organisation d'un compte, pour « Mon compte » (1b.8). Jeton : celui du journal."""
        if not jeton_interne or not secrets.compare_digest(request.headers.get("authorization", ""),
                                                           f"Bearer {jeton_interne}"):
            return Response(status_code=401)
        sub = request.query_params.get("utilisateur", "")
        try:
            org = organisation_de(sub) if sub else None
        except (httpx.HTTPError, ValueError, KeyError):
            return JSONResponse({"erreur": "orchestrateur injoignable"}, status_code=502)
        recus = []
        if org:
            recus = [{**e, "numero": numero_recu(e), "nature_libelle": NATURES[e["nature"]]}
                     for e in registre.ecritures(org["alias"], 1000) if e["nature"] in NATURES_RECUS]
        return JSONResponse({"organisation": org, "recus": recus, "facturation": facturation()})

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
