"""Écran « Abonnements » de Management (1b.2) : état d'abonnement de chaque organisation (essai, actif,
impayé, suspendu, résilié), durées, textes des emails et du bandeau de Mbiling Web.

Une tâche de fond fait avancer les états échus, envoie les emails aux membres de l'organisation et
pousse à l'orchestrateur l'état et le texte du bandeau (l'orchestrateur ferme l'accès d'une
organisation suspendue ou résiliée). Les durées de départ sont dans ``droits.json``
(« abonnement_defauts »), les textes de départ dans ``mbiling_cloud/textes_abonnement.json`` ; les
deux sont chargés une fois, puis réglés ici.
"""
from __future__ import annotations

import logging
import math
import re
import threading
import time
from typing import Any, Callable

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import Response

from .. import abonnements as ab
from .stockage import Stockage

P = "/management"
CLE_ETATS = "etats_abonnement"
CLE_REGLAGES = "abonnement_reglages"
CLE_TEXTES = "textes_abonnement"
CLE_SMTP = "smtp"
_ALIAS = re.compile(r"^org-[a-z0-9-]{2,40}$")
journal = logging.getLogger("mbiling.management.abonnements")


class _Variables(dict):
    """Une variable inconnue dans un texte réglé par un administrateur reste telle quelle."""

    def __missing__(self, cle: str) -> str:
        return "{" + cle + "}"


def rendre(modele: str, variables: dict[str, Any]) -> str:
    try:
        return modele.format_map(_Variables(variables))
    except (ValueError, IndexError):  # accolade isolée : le texte est montré tel quel
        return modele


def date_lisible(t: float | None) -> str:
    return time.strftime("%d/%m/%Y", time.gmtime(t)) if t else "—"


def envoyer_aux_membres(stockage: Stockage, comptes: Any, envoyeur: Callable[..., None], cellule: dict[str, Any],
                        sujet: str, corps: str) -> str:
    """Un email par membre actif de l'organisation (les adresses des autres ne sont pas montrées) ;
    rend un compte rendu pour le journal."""
    smtp = stockage.lire(CLE_SMTP)
    if not smtp:
        return "email non envoyé : réglages d'email absents"
    adresses = []
    for membre in cellule.get("membres_liste") or []:
        try:
            compte = comptes.utilisateur(membre["sub"])
        except Exception as erreur:  # noqa: BLE001 — serveur de comptes : on continue avec les autres
            journal.warning("compte %s illisible : %s", membre["sub"], erreur)
            continue
        if compte and compte.get("email") and compte.get("enabled", True):
            adresses.append(compte["email"])
    if not adresses:
        return "email non envoyé : aucun membre avec une adresse"
    envoyes = 0
    for adresse in adresses:
        try:
            envoyeur(smtp, stockage.secret(CLE_SMTP), [adresse], sujet, corps)
            envoyes += 1
        except Exception as erreur:  # noqa: BLE001 — smtplib, réseau, TLS
            journal.warning("email non envoyé : %s", erreur)
    return f"email envoyé à {envoyes}/{len(adresses)} membre(s)"


def installer(app: FastAPI, *, droits: dict[str, Any], stockage: Stockage, page: Callable[..., Response],
              exiger: Callable[[Request, str], Any], csrf_valide: Callable[[Any, Any], bool],
              ip: Callable[[Request], str | None], orchestrateur: httpx.Client, actif: bool,
              comptes: Any, envoyeur: Callable[..., None]) -> Callable[..., None]:
    """Ajoute les routes ; rend la tâche de fond (un tour : ``tourner(maintenant=None)``)."""
    if stockage.lire(CLE_REGLAGES) is None:
        stockage.ecrire(CLE_REGLAGES, dict(droits.get("abonnement_defauts", {})), "système")
    if stockage.lire(CLE_TEXTES) is None:
        stockage.ecrire(CLE_TEXTES, ab.charger_textes(), "système")

    # La tâche de fond et les paiements écrivent les mêmes états : un seul à la fois.
    verrou = threading.RLock()

    def propre(valeur: dict[str, Any] | None) -> dict[str, Any]:
        return {k: v for k, v in (valeur or {}).items() if not k.startswith("_")}

    def reglages() -> dict[str, Any]:
        return {**droits.get("abonnement_defauts", {}), **propre(stockage.lire(CLE_REGLAGES))}

    def textes() -> dict[str, dict[str, str]]:
        return propre(stockage.lire(CLE_TEXTES))

    def etats() -> dict[str, dict[str, Any]]:
        return propre(stockage.lire(CLE_ETATS))

    def libelle_plan(plan_id: str | None) -> str:
        plans = propre(stockage.lire("plans")).get("plans", {})
        return plans.get(plan_id or "", {}).get("libelle", plan_id or "—")

    def variables(cellule: dict[str, Any], etat: dict[str, Any], maintenant: float) -> dict[str, Any]:
        echeance = etat.get("echeance")
        jours = max(0, math.ceil((float(echeance) - maintenant) / ab.JOUR)) if echeance else ""
        return {"organisation": cellule.get("nom") or cellule["alias"], "plan": libelle_plan(cellule.get("plan")),
                "date": date_lisible(echeance), "jours": jours}

    def bandeau(cellule: dict[str, Any], etat: dict[str, Any], maintenant: float) -> str:
        modele = textes().get(etat["etat"], {}).get("bandeau", "")
        return rendre(modele, variables(cellule, etat, maintenant)) if modele else ""

    def pousser(cellule: dict[str, Any], etat: dict[str, Any], maintenant: float) -> None:
        corps = {"etat": etat["etat"], "echeance": etat.get("echeance"), "bandeau": bandeau(cellule, etat, maintenant)}
        deja = cellule.get("abonnement") or {}
        if all(deja.get(k) == v for k, v in corps.items()):
            return
        rep = orchestrateur.put(f"/interne/abonnement/{cellule['alias']}", json=corps)
        if rep.status_code != 404:
            rep.raise_for_status()
        cellule["abonnement"] = corps

    def prevenir(cellule: dict[str, Any], cle_texte: str, etat: dict[str, Any], maintenant: float) -> str:
        """Email aux membres de l'organisation ; rend un compte rendu pour le journal."""
        modele = textes().get(cle_texte, {})
        if not modele.get("sujet") or not modele.get("corps"):
            return "pas d'email pour cet état"
        vars_ = variables(cellule, etat, maintenant)
        return envoyer_aux_membres(stockage, comptes, envoyeur, cellule, rendre(modele["sujet"], vars_),
                                   rendre(modele["corps"], vars_))

    def cellules() -> list[dict[str, Any]] | None:
        try:
            rep = orchestrateur.get("/interne/cellules")
            rep.raise_for_status()
            return rep.json()["cellules"]
        except (httpx.HTTPError, ValueError, KeyError) as erreur:
            journal.info("orchestrateur injoignable pour les abonnements : %s", erreur)
            return None

    def tourner(maintenant: float | None = None) -> None:
        """Un tour : nouvelles organisations, rappels, états échus, bandeaux à jour."""
        if not actif:
            return
        with verrou:
            _tourner(maintenant)

    def _tourner(maintenant: float | None) -> None:
        maintenant = time.time() if maintenant is None else maintenant
        liste = cellules()
        if liste is None:
            return
        tous, r, change = etats(), reglages(), False
        for c in liste:
            alias = c["alias"]
            etat = tous.get(alias)
            if etat is None:
                etat = tous[alias] = ab.nouvel_abonnement(maintenant, r, accueil=bool(c.get("accueil")))
                stockage.journaliser("système", "abonnement ouvert", {"organisation": alias, **etat})
                change = True
            if ab.rappel_du(etat, r, maintenant):
                etat["rappel_envoye"] = True
                stockage.journaliser("système", "rappel de fin d'essai",
                                     {"organisation": alias, "envoi": prevenir(c, "rappel", etat, maintenant)})
                change = True
            suivant = ab.avancer(etat, r, maintenant)
            if suivant is not None:
                avant, etat = etat["etat"], suivant
                tous[alias] = etat
                stockage.journaliser("système", "abonnement : changement d'état",
                                     {"organisation": alias, "avant": avant, "apres": etat["etat"],
                                      "envoi": prevenir(c, etat["etat"], etat, maintenant)})
                change = True
            try:
                pousser(c, etat, maintenant)
            except httpx.HTTPError as erreur:
                journal.warning("état d'abonnement de %s non poussé : %s", alias, erreur)
        presents = {c["alias"] for c in liste}
        for disparu in [a for a in tous if a not in presents]:
            del tous[disparu]
            change = True
        if change:
            stockage.ecrire(CLE_ETATS, tous, "système")

    def changer(alias: str, calcul: Callable[[dict[str, Any] | None, float], dict[str, Any]], qui: str,
                action: str) -> dict[str, Any]:
        """Applique un changement venu d'un paiement (1b.3) ; si l'orchestrateur est injoignable, l'état
        est enregistré et sera poussé au prochain tour."""
        maintenant = time.time()
        with verrou:
            tous = etats()
            avant = tous.get(alias)
            nouveau = tous[alias] = calcul(avant, maintenant)
            stockage.ecrire(CLE_ETATS, tous, qui)
        stockage.journaliser(qui, action, {"organisation": alias, "avant": avant, "apres": nouveau})
        cellule = next((c for c in (cellules() or []) if c["alias"] == alias), None)
        if cellule is not None:
            try:
                pousser(cellule, nouveau, maintenant)
            except httpx.HTTPError as erreur:
                journal.warning("état d'abonnement de %s non poussé : %s", alias, erreur)
        return nouveau

    def prolonger(alias: str, jours: int, qui: str) -> None:
        changer(alias, lambda avant, t: ab.prolonger(avant, jours, t), qui, "abonnement payé")

    def annuler(alias: str, qui: str, annule: bool = True) -> dict[str, Any]:
        def calcul(avant: dict[str, Any] | None, t: float) -> dict[str, Any]:
            if not avant or avant.get("etat") != "actif":
                raise ValueError("Seul un abonnement actif se renouvelle ou s'annule.")
            return {**avant, "annule": annule}
        return changer(alias, calcul, qui, "renouvellement annulé" if annule else "renouvellement rétabli")

    app.state.prolonger_abonnement = prolonger
    app.state.annuler_abonnement = annuler
    app.state.etats_abonnement = etats

    def ecran(session: Any, statut: int = 200, **contexte: Any) -> Response:
        liste = cellules() if actif else None
        maintenant = time.time()
        lignes = None
        if liste is not None:
            tous = etats()
            lignes = [{"alias": c["alias"], "nom": c.get("nom"), "plan": libelle_plan(c.get("plan")),
                       "etat": tous.get(c["alias"]), "bandeau": bandeau(c, tous[c["alias"]], maintenant)
                       if c["alias"] in tous else ""} for c in liste]
        return page("abonnements.html", session, statut, reglages=reglages(), textes=textes(), lignes=lignes,
                    libelles=ab.LIBELLES, etats_possibles=ab.ETATS, date_lisible=date_lisible, **contexte)

    async def formulaire(request: Request, permission: str) -> tuple[Any, Any] | Response:
        session = exiger(request, permission)
        if isinstance(session, Response):
            return session
        f = await request.form()
        if not csrf_valide(session, f):
            return page("message.html", session, 403, titre="Action refusée", texte="Jeton de formulaire invalide.")
        return session, f

    @app.get(f"{P}/abonnements")
    def voir(request: Request) -> Response:
        session = exiger(request, "abonnements.voir")
        return session if isinstance(session, Response) else ecran(session)

    @app.post(f"{P}/abonnements/reglages")
    async def poser_reglages(request: Request) -> Response:
        res = await formulaire(request, "abonnements.modifier")
        if isinstance(res, Response):
            return res
        session, f = res
        nouveaux, erreurs = ab.verifier_reglages(dict(f))
        if erreurs:
            return ecran(session, 400, erreurs=erreurs)
        avant = reglages()
        stockage.ecrire(CLE_REGLAGES, nouveaux, session.email)
        stockage.journaliser(session.email, "durées d'abonnement modifiées", {"avant": avant, "apres": nouveaux}, ip(request))
        return ecran(session, message="Durées enregistrées. Elles comptent pour les prochains changements d'état.")

    @app.post(f"{P}/abonnements/textes")
    async def poser_textes(request: Request) -> Response:
        res = await formulaire(request, "abonnements.modifier")
        if isinstance(res, Response):
            return res
        session, f = res
        avant, nouveaux = textes(), {}
        for cle, modele in avant.items():
            nouveaux[cle] = {champ: str(f.get(f"{champ}:{cle}", valeur)).replace("\r\n", "\n")[:4000]
                             for champ, valeur in modele.items()}
        stockage.ecrire(CLE_TEXTES, nouveaux, session.email)
        stockage.journaliser(session.email, "textes d'abonnement modifiés",
                             {"cles": [k for k in nouveaux if nouveaux[k] != avant.get(k)]}, ip(request))
        tourner()  # les bandeaux suivent tout de suite
        return ecran(session, message="Textes enregistrés.")

    @app.post(f"{P}/abonnements/{{alias}}")
    async def changer_etat(request: Request, alias: str) -> Response:
        res = await formulaire(request, "abonnements.modifier")
        if isinstance(res, Response):
            return res
        session, f = res
        etat, jours = str(f.get("etat", "")), str(f.get("jours", "")).strip()
        liste = cellules() or []
        cellule = next((c for c in liste if c["alias"] == alias), None)
        if not _ALIAS.fullmatch(alias) or cellule is None or etat not in ab.ETATS:
            return ecran(session, 400, erreurs=["Organisation ou état inconnu."])
        try:
            duree = None if jours == "" else int(jours)
            if duree is not None and not 0 <= duree <= 3660:
                raise ValueError
        except ValueError:
            return ecran(session, 400, erreurs=["L'échéance est un nombre de jours (0 à 3660), ou vide : sans échéance."])
        maintenant = time.time()
        if etat == "resilie" and duree is not None:
            duree = None  # résilié n'avance plus
        tous = etats()
        avant = tous.get(alias)
        nouveau = {"etat": etat, "depuis": maintenant, "echeance": maintenant + duree * ab.JOUR if duree is not None else None}
        tous[alias] = nouveau
        stockage.ecrire(CLE_ETATS, tous, session.email)
        envoi = prevenir(cellule, etat, nouveau, maintenant) if f.get("prevenir") else "membres non prévenus"
        detail = {"organisation": alias, "avant": avant, "apres": nouveau, "envoi": envoi}
        try:
            pousser(cellule, nouveau, maintenant)
        except httpx.HTTPError as erreur:
            stockage.journaliser(session.email, "abonnement changé (non appliqué)", {**detail, "erreur": str(erreur)},
                                 ip(request))
            return ecran(session, 502, erreurs=[f"Enregistré, mais pas encore appliqué : {erreur}. "
                                                "Ce sera refait au prochain tour de la tâche de fond."])
        stockage.journaliser(session.email, "abonnement changé", detail, ip(request))
        return ecran(session, message=f"{alias} : {ab.LIBELLES[etat]} ({envoi}).")

    return tourner
