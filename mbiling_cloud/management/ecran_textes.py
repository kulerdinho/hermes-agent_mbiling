"""Écran « Textes des comptes » de Management (1a.7) : sujet et corps des emails envoyés par le
serveur de comptes (vérification d'adresse, mot de passe oublié…). Les textes Mbiling sont gardés par
Management et posés dans le serveur de comptes, où ils remplacent ceux d'origine ; vider un email le
ramène au texte d'origine. Après un démarrage, les textes enregistrés sont reposés une fois (cas d'un
serveur de comptes restauré ou réinstallé).
"""
from __future__ import annotations

from typing import Any, Callable

from fastapi import FastAPI, Request
from fastapi.responses import Response

from . import textes_comptes
from .keycloak import ErreurComptes
from .stockage import Stockage

P = "/management"
CLE = "textes_comptes"


def installer(app: FastAPI, *, stockage: Stockage, comptes: Any, page: Callable[..., Response],
              exiger: Callable[[Request, str], Any], csrf_valide: Callable[[Any, Any], bool],
              ip: Callable[[Request], str | None], actif: bool) -> Callable[[], None]:
    catalogue = textes_comptes.charger()
    langue, emails = catalogue["langue"], {e["id"]: e for e in catalogue["emails"]}
    repose = {"fait": not actif}

    def enregistres() -> dict[str, dict[str, str]]:
        return {k: v for k, v in (stockage.lire(CLE) or {}).items() if not k.startswith("_")}

    def appliquer(email: dict[str, Any], texte: dict[str, str] | None) -> None:
        if texte is None:
            for cle in email["cles"].values():
                comptes.retirer_texte(langue, cle)
            return
        for cle, valeur in textes_comptes.traduire(email, texte["sujet"], texte["corps"]).items():
            comptes.poser_texte(langue, cle, valeur)

    def reposer() -> None:
        if repose["fait"]:
            return
        for id_, texte in enregistres().items():
            if id_ in emails:
                appliquer(emails[id_], texte)
        repose["fait"] = True

    def ecran(session: Any, statut: int = 200, **contexte: Any) -> Response:
        return page("textes.html", session, statut, emails=list(emails.values()), textes=enregistres(), **contexte)

    @app.get(f"{P}/textes")
    def voir(request: Request) -> Response:
        session = exiger(request, "email.voir")
        return session if isinstance(session, Response) else ecran(session)

    @app.post(f"{P}/textes/{{id_}}")
    async def modifier(request: Request, id_: str) -> Response:
        session = exiger(request, "email.modifier")
        if isinstance(session, Response):
            return session
        f = await request.form()
        if not csrf_valide(session, f):
            return page("message.html", session, 403, titre="Action refusée", texte="Jeton de formulaire invalide.")
        email = emails.get(id_)
        if email is None:
            return ecran(session, 404, erreurs=["Email inconnu."])
        sujet, corps = str(f.get("sujet", ""))[:300], str(f.get("corps", "")).replace("\r\n", "\n")[:6000]
        tous = enregistres()
        avant = tous.get(id_)
        if not sujet.strip() and not corps.strip():
            texte = None
        else:
            erreurs = textes_comptes.verifier(email, sujet, corps)
            if erreurs:
                return ecran(session, 400, erreurs=erreurs, saisie={"id": id_, "sujet": sujet, "corps": corps})
            texte = {"sujet": sujet.strip(), "corps": corps.strip()}
        try:
            appliquer(email, texte)
        except ErreurComptes as erreur:
            return ecran(session, 502, erreurs=[f"Le serveur de comptes n'a pas pris le texte : {erreur}. Rien n'est changé."],
                         saisie={"id": id_, "sujet": sujet, "corps": corps})
        if texte is None:
            tous.pop(id_, None)
        else:
            tous[id_] = texte
        stockage.ecrire(CLE, tous, session.email)
        stockage.journaliser(session.email, "texte d'email des comptes modifié",
                             {"email": id_, "avant": avant, "apres": texte or "(texte d'origine)"}, ip(request))
        return ecran(session, message=f"« {email['libelle']} » : "
                                      + ("texte d'origine rétabli." if texte is None else "texte enregistré."))

    return reposer
