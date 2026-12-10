"""Écran « Paiements » de Management (1b.3), routes internes pour « Mon compte » et notifications des
fournisseurs.

- Management → Paiements : fournisseur actif (« aucun » ferme le paiement en ligne), durée payée par
  paiement, attente avant rapprochement ; liste des paiements ; remboursement.
- ``/interne/abonnement`` et ``/interne/paiements`` (jeton interne, comme les reçus) : « Mon compte »
  y lit l'abonnement de l'organisation et lance un paiement ou annule le renouvellement.
- ``/management/paiements/notification/{fournisseur}`` : adresse publique où le fournisseur notifie
  le résultat d'un paiement (vérifié par l'adaptateur).
"""
from __future__ import annotations

import re
import secrets
from typing import Any, Callable

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response

from .paiements import STATUTS, ErreurPaiement, Paiements, montant_lisible, montant_mineur

P = "/management"
CLE_REGLAGES = "paiements_reglages"
CLE_PAWAPAY = "pawapay"
_PAYS = re.compile(r"^([A-Z]{3})?$")
_ALIAS = re.compile(r"^org-[a-z0-9-]{2,40}$")
_IDENT = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")


def installer(app: FastAPI, *, droits: dict[str, Any], stockage: Any, paiements: Paiements, page: Callable[..., Response],
              exiger: Callable[[Request, str], Any], csrf_valide: Callable[[Any, Any], bool],
              ip: Callable[[Request], str | None], jeton_interne: str, orchestrateur: httpx.Client | None,
              origine: str, reglages_pawapay: Callable[[], dict[str, Any]]) -> Callable[..., None]:
    """*origine* : adresse publique du Cloud (ex. https://mbiling.exemple), pour les adresses de retour."""
    """Ajoute les routes ; rend la tâche de fond (rapprochement des paiements en attente)."""
    defauts = dict(droits.get("paiements_defauts", {}))

    def reglages() -> dict[str, Any]:
        propre = {k: v for k, v in (stockage.lire(CLE_REGLAGES) or {}).items() if not k.startswith("_")}
        return {**defauts, **propre}

    def fournisseur_actif() -> str | None:
        nom = str(reglages().get("fournisseur") or "aucun")
        return nom if nom in paiements.fournisseurs else None

    def plans_payables() -> list[dict[str, Any]]:
        jours = int(reglages().get("periode_jours") or 30)
        plans = ((stockage.lire("plans") or {}).get("plans") or {})
        sortie = []
        for ident, plan in plans.items():
            c = plan.get("commercial") or {}
            if not isinstance(c.get("prix"), (int, float)) or c["prix"] <= 0 or not c.get("devise"):
                continue
            montant = montant_mineur(c["prix"], c["devise"])
            sortie.append({"id": ident, "libelle": plan.get("libelle") or ident, "montant": montant, "devise": c["devise"],
                           "prix": montant_lisible(montant, c["devise"]), "periode": c.get("periode") or "",
                           "jours": jours, "ordre": c.get("ordre") or 0})
        return sorted(sortie, key=lambda p: (p["ordre"], p["montant"]))

    # --- Routes internes (Mon compte) -------------------------------------------------------------

    def autorise(request: Request) -> bool:
        return bool(jeton_interne) and secrets.compare_digest(request.headers.get("authorization", ""),
                                                              f"Bearer {jeton_interne}")

    def organisation_de(sub: str) -> dict[str, Any] | None:
        if orchestrateur is None or not sub:
            return None
        rep = orchestrateur.get("/interne/cellules")
        rep.raise_for_status()
        for c in rep.json()["cellules"]:
            if any(m.get("sub") == sub for m in c.get("membres_liste") or []):
                return {"alias": c["alias"], "nom": c.get("nom") or c["alias"], "plan": c.get("plan"),
                        "accueil": bool(c.get("accueil"))}
        return None

    def contexte_org(request: Request, sub: str) -> dict[str, Any] | Response:
        if not autorise(request):
            return Response(status_code=401)
        try:
            org = organisation_de(sub)
        except (httpx.HTTPError, ValueError, KeyError):
            return JSONResponse({"erreur": "orchestrateur injoignable"}, status_code=502)
        if org is None:
            return JSONResponse({"erreur": "aucune organisation"}, status_code=404)
        return org

    @app.get("/interne/abonnement")
    def interne_abonnement(request: Request) -> Response:
        org = contexte_org(request, request.query_params.get("utilisateur", ""))
        if isinstance(org, Response):
            return org
        etats = app.state.etats_abonnement()
        intentions = [{**i, "statut_libelle": STATUTS[i["statut"]], "prix": montant_lisible(i["montant"], i["devise"])}
                      for i in paiements.intentions(org["alias"], 20)]
        return JSONResponse({"organisation": org, "abonnement": etats.get(org["alias"]),
                             "ouvert": fournisseur_actif() is not None and not org["accueil"],
                             "plans": plans_payables(), "paiements": intentions})

    @app.post("/interne/paiements")
    async def interne_payer(request: Request) -> Response:
        corps = await request.json()
        org = contexte_org(request, str(corps.get("utilisateur", "")))
        if isinstance(org, Response):
            return org
        fournisseur = fournisseur_actif()
        plan = next((p for p in plans_payables() if p["id"] == corps.get("plan")), None)
        if fournisseur is None or org["accueil"]:
            return JSONResponse({"erreur": "Le paiement en ligne n'est pas ouvert pour l'instant."}, status_code=409)
        if plan is None:
            return JSONResponse({"erreur": "Ce plan n'est pas payable en ligne."}, status_code=400)
        try:
            intention = paiements.payer(organisation=org["alias"], qui=str(corps.get("email") or corps["utilisateur"]),
                                        plan=plan["id"], montant=plan["montant"], devise=plan["devise"],
                                        jours=plan["jours"], fournisseur=fournisseur,
                                        retour=f"{origine}/compte/abonnement")
        except ErreurPaiement as erreur:
            return JSONResponse({"erreur": str(erreur)}, status_code=502)
        return JSONResponse({"intention": intention["id"], "statut": intention["statut"],
                             "redirection": intention.get("redirection")})

    @app.post("/interne/abonnement/annuler")
    async def interne_annuler(request: Request) -> Response:
        corps = await request.json()
        org = contexte_org(request, str(corps.get("utilisateur", "")))
        if isinstance(org, Response):
            return org
        try:
            etat = app.state.annuler_abonnement(org["alias"], str(corps.get("email") or corps["utilisateur"]),
                                                bool(corps.get("annule", True)))
        except ValueError as erreur:
            return JSONResponse({"erreur": str(erreur)}, status_code=409)
        return JSONResponse({"abonnement": etat})

    # --- Notifications des fournisseurs (publiques, vérifiées par l'adaptateur) ------------------

    @app.post(P + "/paiements/notification/{fournisseur}")
    async def notification(request: Request, fournisseur: str) -> Response:
        corps = await request.body()
        if fournisseur not in paiements.fournisseurs:
            return Response(status_code=404)
        resultat = paiements.notification(fournisseur, corps, {k.lower(): v for k, v in request.headers.items()})
        if resultat is None:
            # Notification refusée ou inconnue : répondre 200 quand même, sinon le fournisseur la renvoie
            # sans fin ; le rapprochement interroge de toute façon le fournisseur.
            stockage.journaliser(f"fournisseur:{fournisseur}", "notification de paiement ignorée", {}, ip(request))
            return Response(status_code=200)
        stockage.journaliser(f"fournisseur:{fournisseur}", "notification de paiement",
                             {"intention": resultat["id"], "statut": resultat["statut"]}, ip(request))
        return Response(status_code=200)

    # --- Écran Management -------------------------------------------------------------------------

    def ecran(session: Any, statut: int = 200, **contexte: Any) -> Response:
        organisation = contexte.pop("filtre", "")
        lignes = [{**i, "statut_libelle": STATUTS[i["statut"]], "prix": montant_lisible(i["montant"], i["devise"])}
                  for i in paiements.intentions(organisation or None, int(droits.get("registre_lignes", 200)))]
        return page("paiements.html", session, statut, reglages=reglages(), lignes=lignes, filtre=organisation,
                    fournisseurs={n: f.libelle for n, f in paiements.fournisseurs.items()}, plans=plans_payables(),
                    adresse_notification=f"{origine}{P}/paiements/notification/", pawapay=reglages_pawapay(),
                    pawapay_jeton=bool(stockage.secret(CLE_PAWAPAY)), **contexte)

    async def formulaire(request: Request, permission: str) -> tuple[Any, Any] | Response:
        session = exiger(request, permission)
        if isinstance(session, Response):
            return session
        f = await request.form()
        if not csrf_valide(session, f):
            return page("message.html", session, 403, titre="Action refusée", texte="Jeton de formulaire invalide.")
        return session, f

    @app.get(f"{P}/paiements")
    def voir(request: Request) -> Response:
        session = exiger(request, "registre.voir")
        if isinstance(session, Response):
            return session
        organisation = request.query_params.get("organisation", "")
        return ecran(session, filtre=organisation if _ALIAS.fullmatch(organisation) else "")

    @app.post(f"{P}/paiements/reglages")
    async def poser_reglages(request: Request) -> Response:
        res = await formulaire(request, "abonnements.modifier")
        if isinstance(res, Response):
            return res
        session, f = res
        erreurs = []
        fournisseur = str(f.get("fournisseur", "aucun"))
        if fournisseur != "aucun" and fournisseur not in paiements.fournisseurs:
            erreurs.append("Fournisseur inconnu.")
        nouveau: dict[str, Any] = {"fournisseur": fournisseur}
        for cle, libelle, bas, haut in (("periode_jours", "Durée payée", 1, 3660),
                                        ("attente_minutes", "Attente avant rapprochement", 1, 1440)):
            try:
                nouveau[cle] = int(str(f.get(cle, "")).strip())
                if not bas <= nouveau[cle] <= haut:
                    raise ValueError
            except ValueError:
                erreurs.append(f"« {libelle} » : un nombre entre {bas} et {haut}.")
        if erreurs:
            return ecran(session, 400, erreurs=erreurs)
        avant = reglages()
        stockage.ecrire(CLE_REGLAGES, nouveau, session.email)
        stockage.journaliser(session.email, "réglages des paiements modifiés", {"avant": avant, "apres": nouveau},
                             ip(request))
        return ecran(session, message="Réglages des paiements enregistrés.")

    @app.post(f"{P}/paiements/pawapay")
    async def poser_pawapay(request: Request) -> Response:
        res = await formulaire(request, "abonnements.modifier")
        if isinstance(res, Response):
            return res
        session, f = res
        avant = reglages_pawapay()
        nouveau = {"environnement": str(f.get("environnement", "")), "langue": str(f.get("langue", "")),
                   "raison": str(f.get("raison", "")).strip()[:50], "pays": str(f.get("pays", "")).strip().upper()}
        erreurs = []
        if nouveau["environnement"] not in (avant.get("urls") or {}):
            erreurs.append("Environnement pawaPay inconnu.")
        if nouveau["langue"] not in ("FR", "EN"):
            erreurs.append("Langue de la page de paiement : FR ou EN.")
        if not _PAYS.fullmatch(nouveau["pays"]):
            erreurs.append("Pays : code ISO de 3 lettres (ex. CMR, CIV, GAB), ou vide.")
        if erreurs:
            return ecran(session, 400, erreurs=erreurs)
        jeton = str(f.get("jeton", "")).strip()
        stockage.ecrire(CLE_PAWAPAY, nouveau, session.email, secret=jeton or None)
        stockage.journaliser(session.email, "réglages pawaPay modifiés",
                             {"avant": {k: avant.get(k) for k in nouveau}, "apres": nouveau, "jeton_change": bool(jeton)},
                             ip(request))
        return ecran(session, message="Réglages pawaPay enregistrés.")

    @app.post(P + "/paiements/{ident}/rembourser")
    async def rembourser(request: Request, ident: str) -> Response:
        res = await formulaire(request, "registre.ecrire")
        if isinstance(res, Response):
            return res
        session, f = res
        if not _IDENT.fullmatch(ident):
            return ecran(session, 404, erreurs=["Paiement introuvable."])
        texte = str(f.get("montant", "")).strip()
        try:
            intention = paiements.intention(ident)
            montant = None if not texte or intention is None else montant_mineur(
                float(texte.replace(" ", "").replace(",", ".")), intention["devise"])
            fait = paiements.rembourser(ident, montant, session.email)
        except (ErreurPaiement, ValueError) as erreur:
            return ecran(session, 400, erreurs=[str(erreur) or "Montant invalide."])
        stockage.journaliser(session.email, "paiement remboursé", {"intention": ident, "detail": fait["detail"]},
                             ip(request))
        return ecran(session, message=f"Remboursement inscrit au registre pour {fait['organisation']}.")

    def tourner(maintenant: float | None = None) -> None:
        conclues = paiements.rapprocher(float(reglages().get("attente_minutes") or 15), maintenant)
        if conclues:
            stockage.journaliser("système", "paiements rapprochés", {"conclus": conclues})

    return tourner
