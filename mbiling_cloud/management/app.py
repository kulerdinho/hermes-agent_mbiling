"""Management Mbiling : l'espace d'administration du Cloud (phase 1, lot 1).

Servi par la passerelle sous ``/management``. Seuls les comptes du serveur de comptes qui ont un rôle
``management-*`` (voir ``droits.json``) et une double authentification configurée y entrent ; le
serveur de comptes impose en plus l'OTP à chaque connexion à ce client (flux « navigateur-management »).

Premier lot : réglages d'envoi des emails (SMTP, mot de passe chiffré, jamais réaffiché, email de
test), poussés vers le serveur de comptes, et journal d'audit inaltérable.
Écran Comptes (C9) : chercher un compte, voir ses connexions, ses PC et son journal, le suspendre
(connexion impossible, sessions fermées, Mains coupées, données gardées) ou le réactiver.
Écran Sécurité (C4, C7, C8, C10) : voir ``securite.py``. Tâches de fond (journal du serveur de comptes
recopié, suppressions de comptes échues) : voir ``taches.py``. Route interne ``/interne/journal`` (réseau
du serveur seulement, la passerelle la bloque) : « Mon compte » y inscrit les actions de chacun.

Configuration (variables d'environnement, posées par ``serveur/compose.yaml``) :
  MBILING_MANAGEMENT_URL               adresse publique, ex. https://domaine/management
  MBILING_MANAGEMENT_EMETTEUR          émetteur public des jetons, ex. https://domaine/comptes/realms/mbiling
  MBILING_MANAGEMENT_COMPTES_INTERNE   serveur de comptes sur le réseau interne, ex. http://comptes:8080/comptes
  MBILING_MANAGEMENT_ROYAUME           ex. mbiling
  MBILING_MANAGEMENT_CLIENT_SECRET     secret du client « management »
  MBILING_MANAGEMENT_API_SECRET        secret du compte de service « management-api »
  MBILING_MANAGEMENT_CLE               clé maîtresse (≥ 32 caractères) : chiffre secrets et sessions
  MBILING_MANAGEMENT_BASE              fichier SQLite, ex. /opt/data/management.db
  MBILING_RELAIS_URL                   Relais des Mains sur le réseau interne, ex. http://relais:8000
  MBILING_RELAIS_JETON                 jeton interne du Relais
  MBILING_JOURNAL_JETON                jeton de la route interne /interne/journal (« Mon compte »)
  MBILING_ORCHESTRATEUR_URL            orchestrateur des cellules, ex. http://orchestrateur:8120
  MBILING_ORCHESTRATEUR_JETON          jeton de ses routes /interne/* (écran « Cellules »)
  MBILING_EMAIL_*                      réglages d'emails de .env, importés une seule fois (base vide)
"""
from __future__ import annotations

import contextvars

import base64
import hashlib
import json
import os
import re
import secrets
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urlencode, urlsplit

import httpx
from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse, Response
from jinja2 import Environment, FileSystemLoader, select_autoescape

from . import (ecran_abonnements, ecran_consommation, ecran_extensions, ecran_landing, ecran_paiements, ecran_plans, ecran_registre,
               ecran_premiers_pas, ecran_site, ecran_surveillance, ecran_textes, inscription, securite, taches)
from .emails import envoyer, envoyer_essai
from .keycloak import ErreurComptes, Keycloak
from .relais_client import Relais
from .paiements import FournisseurEssai, Paiements
from .pawapay import FournisseurPawapay
from .registre import Registre
from .stockage import Stockage

ICI = Path(__file__).parent
P = "/management"
COOKIE_SESSION = "mbiling_management"
COOKIE_ETAT = "mbiling_management_etat"
SMTP = "smtp"
_HOTE = re.compile(r"^[A-Za-z0-9.-]{1,253}$")
_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_ID_COMPTE = re.compile(r"^[A-Za-z0-9-]{1,64}$")


@dataclass(frozen=True)
class Config:
    url_publique: str
    emetteur: str
    comptes_interne: str
    royaume: str
    client_secret: str
    api_secret: str
    cle: str
    base: Path
    relais_url: str
    relais_jeton: str
    journal_jeton: str
    client_id: str = "management"
    api_client_id: str = "management-api"
    droits: Path = ICI / "droits.json"
    # Tâches de fond (journal du serveur de comptes, suppressions échues) ; coupées dans les tests.
    taches: bool = True
    orchestrateur_url: str = "http://orchestrateur:8120"
    orchestrateur_jeton: str = ""

    @classmethod
    def depuis_env(cls) -> "Config":
        def lire(nom: str) -> str:
            valeur = os.environ.get(nom, "").strip()
            if not valeur:
                raise RuntimeError(f"{nom} manquant (voir serveur/compose.yaml)")
            return valeur
        return cls(url_publique=lire("MBILING_MANAGEMENT_URL").rstrip("/"),
                   emetteur=lire("MBILING_MANAGEMENT_EMETTEUR").rstrip("/"),
                   comptes_interne=lire("MBILING_MANAGEMENT_COMPTES_INTERNE"),
                   royaume=lire("MBILING_MANAGEMENT_ROYAUME"),
                   client_secret=lire("MBILING_MANAGEMENT_CLIENT_SECRET"),
                   api_secret=lire("MBILING_MANAGEMENT_API_SECRET"),
                   cle=lire("MBILING_MANAGEMENT_CLE"),
                   base=Path(lire("MBILING_MANAGEMENT_BASE")),
                   relais_url=lire("MBILING_RELAIS_URL"), relais_jeton=lire("MBILING_RELAIS_JETON"),
                   journal_jeton=lire("MBILING_JOURNAL_JETON"),
                   orchestrateur_url=os.environ.get("MBILING_ORCHESTRATEUR_URL", "").strip() or "http://orchestrateur:8120",
                   orchestrateur_jeton=os.environ.get("MBILING_ORCHESTRATEUR_JETON", "").strip())


# Vrai pendant une requête venue d'un cadre de Mbiling Web (en-tête Sec-Fetch-Dest).
integre: contextvars.ContextVar[bool] = contextvars.ContextVar("integre", default=False)


def _fernet(cle: str, usage: bytes) -> Fernet:
    if len(cle) < 32:
        raise RuntimeError("MBILING_MANAGEMENT_CLE doit faire au moins 32 caractères")
    derivee = HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=b"mbiling-management/" + usage).derive(cle.encode())
    return Fernet(base64.urlsafe_b64encode(derivee))


@dataclass
class Session:
    sub: str
    email: str
    nom: str
    roles: list[str]
    csrf: str
    id_token: str = ""
    permissions: set[str] = field(default_factory=set)

    def peut(self, permission: str) -> bool:
        return "*" in self.permissions or permission in self.permissions


def _ip(request: Request) -> str | None:
    return (request.headers.get("cf-connecting-ip")
            or (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
            or (request.client.host if request.client else None))


def creer_app(config: Config | None = None, *, transport: httpx.BaseTransport | None = None,
              transport_relais: httpx.BaseTransport | None = None,
              transport_orchestrateur: httpx.BaseTransport | None = None,
              envoyeur: Callable[[dict[str, Any], str | None, str], None] = envoyer_essai,
              envoyeur_alertes: Callable[..., None] = envoyer,
              transport_sondes: httpx.BaseTransport | None = None,
              transport_pawapay: httpx.BaseTransport | None = None,
              transport_sms: httpx.BaseTransport | None = None) -> FastAPI:
    config = config or Config.depuis_env()
    droits = json.loads(config.droits.read_text(encoding="utf-8"))
    roles_connus: dict[str, dict[str, Any]] = droits["roles"]
    duree_session = int(droits.get("session_minutes", 480)) * 60
    coffre = _fernet(config.cle, b"secrets")
    jetons = _fernet(config.cle, b"sessions")
    stockage = Stockage(config.base, coffre)
    comptes = Keycloak(interne=config.comptes_interne, royaume=config.royaume, emetteur=config.emetteur,
                       client_id=config.client_id, client_secret=config.client_secret,
                       api_client_id=config.api_client_id, api_client_secret=config.api_secret, transport=transport)
    relais = Relais(config.relais_url, config.relais_jeton, transport_relais)
    orchestrateur = httpx.Client(base_url=config.orchestrateur_url, timeout=120, transport=transport_orchestrateur,
                                 headers={"Authorization": f"Bearer {config.orchestrateur_jeton}"})
    gabarits = Environment(loader=FileSystemLoader(ICI / "gabarits"), autoescape=select_autoescape(["html"]))
    gabarits.filters["date"] = lambda t: time.strftime("%d/%m/%Y %H:%M:%S", time.gmtime(t)) + " UTC" if t else "—"
    retour = f"{config.url_publique}/retour"

    _importer_smtp_de_env(stockage)
    defauts_securite: dict[str, Any] = droits.get("securite_defauts", {})

    def reglages_securite() -> dict[str, Any]:
        return {**defauts_securite, **{k: v for k, v in (stockage.lire(securite.CLE) or {}).items()}}

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    app.state.importer_evenements = lambda: taches.importer_evenements(comptes, stockage)
    app.state.executer_suppressions = lambda maintenant=None: taches.executer_suppressions(comptes, relais, stockage, maintenant)

    @app.middleware("http")
    async def entetes_de_securite(request: Request, suivant):
        # Affichée dans Mbiling Web (cadre de la même origine) : la page cache sa propre barre.
        integre.set(request.headers.get("sec-fetch-dest") == "iframe")
        reponse = await suivant(request)
        reponse.headers["Content-Security-Policy"] = (
            "default-src 'none'; style-src 'self'; img-src 'self' data:; form-action 'self'; "
            "frame-ancestors 'self'; base-uri 'none'")
        reponse.headers["X-Content-Type-Options"] = "nosniff"
        reponse.headers["Referrer-Policy"] = "no-referrer"
        # no-transform : Cloudflare ne réécrit pas les pages (sinon il masque les adresses email
        # derrière un script, que la politique de sécurité ci-dessus bloque à juste titre).
        reponse.headers["Cache-Control"] = "no-store, no-transform"
        return reponse

    def page(nom: str, session: Session | None, statut: int = 200, **contexte: Any) -> HTMLResponse:
        contexte.setdefault("message", None)
        contexte.setdefault("rubrique", nom.rsplit(".", 1)[0])
        contexte.setdefault("integre", integre.get())
        return HTMLResponse(gabarits.get_template(nom).render(
            session=session, P=P, roles_connus=roles_connus, **contexte), status_code=statut)

    def session_de(request: Request) -> Session | None:
        brut = request.cookies.get(COOKIE_SESSION)
        if not brut:
            return None
        try:
            d = json.loads(jetons.decrypt(brut.encode(), ttl=duree_session))
        except (InvalidToken, ValueError):
            return None
        s = Session(**d)
        for role in s.roles:
            s.permissions.update(roles_connus.get(role, {}).get("permissions", []))
        return s

    def exiger(request: Request, permission: str) -> Session | Response:
        session = session_de(request)
        if session is None:
            return RedirectResponse(f"{P}/connexion", status_code=303)
        if not session.peut(permission):
            return page("message.html", session, 403, titre="Accès refusé",
                        texte="Votre rôle ne donne pas accès à cette page.")
        return session

    def csrf_valide(session: Session, formulaire: Any) -> bool:
        return secrets.compare_digest(str(formulaire.get("csrf", "")), session.csrf)

    # Surveillance (1e.4) : écran, page d'état publique et tâche de mesure.
    app.state.surveiller = ecran_surveillance.installer(
        app, droits=droits, stockage=stockage, page=page, exiger=exiger, csrf_valide=csrf_valide, ip=_ip,
        envoyeur=envoyeur_alertes, client=httpx.Client(timeout=5, transport=transport_sondes),
        dossier=config.base.parent)
    # Plans et droits (1b.1).
    app.state.synchroniser_plans = ecran_plans.installer(
        app, stockage=stockage, page=page, exiger=exiger, csrf_valide=csrf_valide, ip=_ip, orchestrateur=orchestrateur,
        actif=bool(config.orchestrateur_jeton), depart=ICI / "plans.json",
        devise_defaut=str(droits.get("registre_devise_defaut", "")))
    # Premiers pas d'un nouvel espace (lot 2), réglage gardé par l'orchestrateur.
    ecran_premiers_pas.installer(app, stockage=stockage, page=page, exiger=exiger, csrf_valide=csrf_valide, ip=_ip,
                                 orchestrateur=orchestrateur)
    # Extensions des cellules (voix, dictée, recherche…) : installées d'office, automatiques, bloquées ou proposées.
    ecran_extensions.installer(app, stockage=stockage, page=page, exiger=exiger, csrf_valide=csrf_valide, ip=_ip,
                               orchestrateur=orchestrateur)
    # Landing page : le diaporama du haut de l'accueil du site.
    landing = ecran_landing.installer(app, stockage=stockage, page=page, exiger=exiger, csrf_valide=csrf_valide,
                                      ip=_ip, defauts=droits.get("landing_defauts", {}))
    # Site public : offres visibles, téléchargements, contact (données lues par /site/donnees.json).
    ecran_site.installer(
        app, stockage=stockage, page=page, exiger=exiger, csrf_valide=csrf_valide, ip=_ip,
        inscription_ouverte=lambda: bool(reglages_securite().get("inscription_ouverte")),
        defauts=droits.get("site_defauts", {}), landing=landing)
    # Inscription depuis le site : formulaire de « Commencer », comptes créés au serveur de comptes.
    inscription.installer(
        app, stockage=stockage, comptes=comptes, page=page, exiger=exiger, csrf_valide=csrf_valide, ip=_ip,
        origine="{0.scheme}://{0.netloc}".format(urlsplit(config.url_publique)),
        defauts=droits.get("inscription_defauts", {}), reglages_securite=reglages_securite, transport_sms=transport_sms)
    # Textes des emails du serveur de comptes (1a.7).
    app.state.reposer_textes = ecran_textes.installer(
        app, stockage=stockage, comptes=comptes, page=page, exiger=exiger, csrf_valide=csrf_valide, ip=_ip,
        actif=config.taches)
    # Registre comptable (1b.4), dans sa propre base à côté de celle de Management.
    app.state.stockage = stockage
    app.state.registre = Registre(config.base.parent / "registre.db")
    ecran_registre.installer(app, droits=droits, registre=app.state.registre, page=page, exiger=exiger,
                             csrf_valide=csrf_valide, journaliser=stockage.journaliser, ip=_ip, stockage=stockage,
                             jeton_interne=config.journal_jeton,
                             orchestrateur=orchestrateur if config.orchestrateur_jeton else None)
    # États d'abonnement (1b.2).
    app.state.tourner_abonnements = ecran_abonnements.installer(
        app, droits=droits, stockage=stockage, page=page, exiger=exiger, csrf_valide=csrf_valide, ip=_ip,
        orchestrateur=orchestrateur, actif=bool(config.orchestrateur_jeton), comptes=comptes, envoyeur=envoyeur_alertes)
    # Cœur de paiement (1b.3) : intentions dans leur propre base, à côté du registre.
    def reglages_pawapay() -> dict[str, Any]:
        propre = {k: v for k, v in (stockage.lire(ecran_paiements.CLE_PAWAPAY) or {}).items() if not k.startswith("_")}
        return {**droits.get("pawapay_defauts", {}), **propre}

    app.state.paiements = Paiements(config.base.parent / "paiements.db", app.state.registre,
                                    {"essai": FournisseurEssai(),
                                     "pawapay": FournisseurPawapay(reglages_pawapay,
                                                                   lambda: stockage.secret(ecran_paiements.CLE_PAWAPAY),
                                                                   transport=transport_pawapay)},
                                    lambda alias, jours, qui: app.state.prolonger_abonnement(alias, jours, qui))
    origine = "{0.scheme}://{0.netloc}".format(urlsplit(config.url_publique))
    app.state.rapprocher_paiements = ecran_paiements.installer(
        app, droits=droits, stockage=stockage, paiements=app.state.paiements, page=page, exiger=exiger,
        csrf_valide=csrf_valide, ip=_ip, jeton_interne=config.journal_jeton,
        orchestrateur=orchestrateur if config.orchestrateur_jeton else None, origine=origine,
        reglages_pawapay=reglages_pawapay)
    # Quotas de crédits d'IA (1b.7).
    app.state.tourner_quotas = ecran_consommation.installer(
        app, droits=droits, stockage=stockage, page=page, exiger=exiger, csrf_valide=csrf_valide, ip=_ip,
        orchestrateur=orchestrateur, actif=bool(config.orchestrateur_jeton), comptes=comptes, envoyeur=envoyeur_alertes)
    if config.taches:
        app.state.arret_taches = taches.demarrer(float(droits.get("taches_secondes", 60)),
                                                 [app.state.importer_evenements, app.state.executer_suppressions,
                                                  app.state.surveiller, app.state.synchroniser_plans,
                                                  app.state.tourner_abonnements, app.state.reposer_textes,
                                                  app.state.tourner_quotas, app.state.rapprocher_paiements])

    # --- Connexion -----------------------------------------------------------------------------

    @app.get(f"{P}/sante")
    def sante() -> Response:
        return Response("ok", media_type="text/plain")

    @app.get(f"{P}/logo.png")
    def logo() -> Response:
        return FileResponse(ICI / "gabarits" / "logo.png", media_type="image/png")

    @app.get(f"{P}/style.css")
    def style() -> Response:
        return FileResponse(ICI / "gabarits" / "style.css", media_type="text/css")

    @app.get(f"{P}/connexion")
    def connexion() -> Response:
        etat, nonce, verificateur = (secrets.token_urlsafe(32) for _ in range(3))
        defi = base64.urlsafe_b64encode(hashlib.sha256(verificateur.encode()).digest()).rstrip(b"=").decode()
        cible = comptes.page_connexion + "?" + urlencode({
            "client_id": config.client_id, "response_type": "code", "scope": "openid email profile",
            "redirect_uri": retour, "state": etat, "nonce": nonce,
            "code_challenge": defi, "code_challenge_method": "S256"})
        reponse = RedirectResponse(cible, status_code=303)
        reponse.set_cookie(COOKIE_ETAT, jetons.encrypt(json.dumps([etat, nonce, verificateur]).encode()).decode(),
                           max_age=600, path=P, secure=True, httponly=True, samesite="lax")
        return reponse

    @app.get(f"{P}/retour")
    def retour_connexion(request: Request, code: str = "", state: str = "") -> Response:
        try:
            etat, nonce, verificateur = json.loads(jetons.decrypt(request.cookies.get(COOKIE_ETAT, "").encode(), ttl=600))
        except (InvalidToken, ValueError):
            return page("message.html", None, 400, titre="Connexion expirée", texte="Recommencez la connexion.",
                        lien=f"{P}/connexion")
        if not code or not secrets.compare_digest(state, etat):
            return page("message.html", None, 400, titre="Connexion refusée", texte="Réponse de connexion invalide.",
                        lien=f"{P}/connexion")
        try:
            reponse_jetons = comptes.echanger_code(code, retour, verificateur)
            identite = comptes.verifier(reponse_jetons["id_token"], audience=config.client_id)
            acces = comptes.verifier(reponse_jetons["access_token"], audience=None)
            if identite.get("nonce") != nonce or acces.get("azp") != config.client_id:
                raise ErreurComptes("jeton émis pour une autre connexion")
            roles = sorted(r for r in (acces.get("realm_access") or {}).get("roles", []) if r in roles_connus)
            qui = identite.get("email") or identite["sub"]
            if not roles:
                stockage.journaliser(qui, "connexion refusée", {"raison": "aucun rôle Management"}, _ip(request))
                return page("message.html", None, 403, titre="Accès refusé",
                            texte="Ce compte n'a pas accès à Management.")
            if not comptes.a_double_authentification(identite["sub"]):
                stockage.journaliser(qui, "connexion refusée", {"raison": "double authentification absente"}, _ip(request))
                return page("message.html", None, 403, titre="Double authentification requise",
                            texte="Configurez la double authentification de votre compte, puis reconnectez-vous.",
                            lien=f"{P}/connexion")
        except (ErreurComptes, KeyError, httpx.HTTPError) as erreur:
            stockage.journaliser("inconnu", "connexion refusée", {"raison": str(erreur)}, _ip(request))
            return page("message.html", None, 502, titre="Connexion impossible",
                        texte="Le serveur de comptes n'a pas confirmé la connexion.", lien=f"{P}/connexion")
        session = {"sub": identite["sub"], "email": identite.get("email", ""), "roles": roles,
                   "nom": identite.get("name") or identite.get("email", ""), "csrf": secrets.token_urlsafe(32),
                   "id_token": reponse_jetons["id_token"]}
        stockage.journaliser(qui, "connexion", {"roles": roles}, _ip(request))
        reponse = RedirectResponse(f"{P}/", status_code=303)
        reponse.set_cookie(COOKIE_SESSION, jetons.encrypt(json.dumps(session).encode()).decode(),
                           max_age=duree_session, path=P, secure=True, httponly=True, samesite="lax")
        reponse.delete_cookie(COOKIE_ETAT, path=P)
        return reponse

    @app.post(f"{P}/deconnexion")
    async def deconnexion(request: Request) -> Response:
        session = session_de(request)
        if session is None:
            return RedirectResponse(f"{P}/connexion", status_code=303)
        if not csrf_valide(session, await request.form()):
            return page("message.html", session, 403, titre="Action refusée", texte="Jeton de formulaire invalide.")
        stockage.journaliser(session.email, "déconnexion", None, _ip(request))
        cible = comptes.page_deconnexion + "?" + urlencode({
            "client_id": config.client_id, "id_token_hint": session.id_token,
            "post_logout_redirect_uri": f"{config.url_publique}/"})
        reponse = RedirectResponse(cible, status_code=303)
        reponse.delete_cookie(COOKIE_SESSION, path=P)
        return reponse

    # --- Pages ---------------------------------------------------------------------------------

    @app.get(P)
    def sans_barre() -> Response:
        return RedirectResponse(f"{P}/", status_code=307)

    @app.get(f"{P}/")
    def accueil(request: Request) -> Response:
        session = exiger(request, "accueil.voir")
        if not isinstance(session, Session):
            return session
        return page("accueil.html", session, smtp=stockage.lire(SMTP))

    @app.get(f"{P}/email")
    def email(request: Request) -> Response:
        session = exiger(request, "email.voir")
        if not isinstance(session, Session):
            return session
        return page("email.html", session, smtp=stockage.lire(SMTP),
                    secret_present=stockage.secret(SMTP) is not None)

    @app.post(f"{P}/email")
    async def email_enregistrer(request: Request) -> Response:
        session = exiger(request, "email.modifier")
        if not isinstance(session, Session):
            return session
        f = await request.form()
        if not csrf_valide(session, f):
            return page("message.html", session, 403, titre="Action refusée", texte="Jeton de formulaire invalide.")
        avant = stockage.lire(SMTP)
        nouveau = {"serveur": str(f.get("serveur", "")).strip(), "expediteur": str(f.get("expediteur", "")).strip(),
                   "identifiant": str(f.get("identifiant", "")).strip(), "starttls": f.get("starttls") == "on",
                   "nom_affiche": str(f.get("nom_affiche", "")).strip() or "Mbiling"}
        mot_de_passe = str(f.get("mot_de_passe", "")) or None
        erreurs = []
        try:
            nouveau["port"] = int(str(f.get("port", "")).strip())
            if not 1 <= nouveau["port"] <= 65535:
                raise ValueError
        except ValueError:
            erreurs.append("Le port doit être un nombre entre 1 et 65535.")
        if not _HOTE.match(nouveau["serveur"]):
            erreurs.append("Le serveur SMTP doit être un nom d'hôte (ex. smtp.exemple.com).")
        if not _EMAIL.match(nouveau["expediteur"]):
            erreurs.append("L'adresse d'expéditeur n'est pas une adresse email.")
        if erreurs:
            return page("email.html", session, 400, smtp={**(avant or {}), **nouveau},
                        secret_present=stockage.secret(SMTP) is not None, erreurs=erreurs)
        secret_effectif = mot_de_passe if mot_de_passe is not None else stockage.secret(SMTP)
        try:
            comptes.appliquer_smtp(nouveau, secret_effectif)
        except (ErreurComptes, httpx.HTTPError) as erreur:
            return page("email.html", session, 502, smtp={**(avant or {}), **nouveau},
                        secret_present=stockage.secret(SMTP) is not None,
                        erreurs=[f"Réglages non enregistrés : {erreur}."])
        stockage.ecrire(SMTP, nouveau, session.email, mot_de_passe)
        propre = lambda r: {k: v for k, v in (r or {}).items() if not k.startswith("_")}  # noqa: E731
        stockage.journaliser(session.email, "réglages d'emails modifiés", {
            "avant": propre(avant), "apres": nouveau,
            "mot_de_passe": "remplacé" if mot_de_passe is not None else "inchangé"}, _ip(request))
        return page("email.html", session, smtp=stockage.lire(SMTP), secret_present=stockage.secret(SMTP) is not None,
                    message="Réglages enregistrés et appliqués au serveur de comptes.")

    @app.post(f"{P}/email/essai")
    async def email_essai(request: Request) -> Response:
        session = exiger(request, "email.modifier")
        if not isinstance(session, Session):
            return session
        if not csrf_valide(session, await request.form()):
            return page("message.html", session, 403, titre="Action refusée", texte="Jeton de formulaire invalide.")
        smtp = stockage.lire(SMTP)
        contexte = {"smtp": smtp, "secret_present": stockage.secret(SMTP) is not None}
        if smtp is None or not session.email:
            return page("email.html", session, 400, erreurs=["Enregistrez d'abord les réglages."], **contexte)
        try:
            envoyeur(smtp, stockage.secret(SMTP), session.email)
        except Exception as erreur:  # smtplib, réseau, TLS : le message est montré à l'administrateur
            stockage.journaliser(session.email, "email de test en échec", {"erreur": str(erreur)}, _ip(request))
            return page("email.html", session, 502, erreurs=[f"Échec de l'envoi : {erreur}"], **contexte)
        stockage.journaliser(session.email, "email de test envoyé", {"a": session.email}, _ip(request))
        return page("email.html", session, message=f"Email de test envoyé à {session.email}.", **contexte)

    @app.get(f"{P}/journal")
    def journal(request: Request) -> Response:
        session = exiger(request, "journal.voir")
        if not isinstance(session, Session):
            return session
        return page("journal.html", session, lignes=stockage.journal(int(droits.get("journal_lignes", 200))),
                    intact=stockage.journal_intact())

    # --- Comptes (C9) ---------------------------------------------------------------------------

    @app.get(f"{P}/comptes")
    def comptes_liste(request: Request, q: str = "") -> Response:
        session = exiger(request, "comptes.voir")
        if not isinstance(session, Session):
            return session
        q = q.strip()[:120]
        trouves: list[dict[str, Any]] = []
        if q:
            try:
                trouves = comptes.chercher(q, int(droits.get("comptes_recherche_max", 50)))
            except (ErreurComptes, httpx.HTTPError) as erreur:
                return page("comptes.html", session, 502, q=q, trouves=[], erreurs=[f"Recherche impossible : {erreur}."])
        return page("comptes.html", session, q=q, trouves=trouves)

    def introuvable(session: Session) -> Response:
        return page("message.html", session, 404, titre="Compte introuvable", texte="Ce compte n'existe pas.")

    def fiche(session: Session, utilisateur: str, statut: int = 200, **contexte: Any) -> Response:
        if not _ID_COMPTE.match(utilisateur):
            return introuvable(session)
        try:
            compte = comptes.utilisateur(utilisateur)
            if compte is None:
                return introuvable(session)
            roles = sorted(r for r in comptes.roles_royaume(utilisateur) if r in roles_connus)
            sessions = comptes.sessions(utilisateur)
            double = comptes.a_double_authentification(utilisateur)
            pcs = relais.appareils(utilisateur)
        except (ErreurComptes, httpx.HTTPError) as erreur:
            return page("message.html", session, 502, titre="Compte indisponible",
                        texte=f"Lecture du compte impossible : {erreur}.")
        lignes = int(droits.get("compte_journal_lignes", 50))
        attributs = compte.get("attributes") or {}
        suppression = None
        if (attributs.get(taches.SUPPRESSION) or [""])[0] == "demandee":
            suppression = float((attributs.get(taches.SUPPRESSION_LE) or ["0"])[0] or 0)
        return page("compte.html", session, statut, compte=compte, roles=roles, sessions=sessions, pcs=pcs,
                    double=double, suppression=suppression, journal=stockage.journal_de(utilisateur, lignes), **contexte)

    @app.get(f"{P}/comptes/{{utilisateur}}")
    def compte_fiche(request: Request, utilisateur: str) -> Response:
        session = exiger(request, "comptes.voir")
        if not isinstance(session, Session):
            return session
        return fiche(session, utilisateur)

    async def changement(request: Request, utilisateur: str) -> tuple[Session | None, Any, Response | None]:
        session = exiger(request, "comptes.suspendre")
        if not isinstance(session, Session):
            return None, None, session
        f = await request.form()
        if not csrf_valide(session, f):
            return session, f, page("message.html", session, 403, titre="Action refusée",
                                    texte="Jeton de formulaire invalide.")
        if not _ID_COMPTE.match(utilisateur):
            return session, f, introuvable(session)
        return session, f, None

    @app.post(f"{P}/comptes/{{utilisateur}}/suspendre")
    async def compte_suspendre(request: Request, utilisateur: str) -> Response:
        session, f, refus = await changement(request, utilisateur)
        if refus is not None:
            return refus
        motif = str(f.get("motif", "")).strip()[:500]
        if utilisateur == session.sub:
            return fiche(session, utilisateur, 400, erreurs=["Vous ne pouvez pas suspendre votre propre compte."])
        if not motif:
            return fiche(session, utilisateur, 400, erreurs=["Indiquez le motif de la suspension."])
        try:
            compte = comptes.utilisateur(utilisateur)
            if compte is None:
                return introuvable(session)
            if (any(r in roles_connus for r in comptes.roles_royaume(utilisateur))
                    and not session.peut("comptes.suspendre_management")):
                return fiche(session, utilisateur, 403,
                             erreurs=["Seul un Super-admin peut suspendre un compte de l'équipe Management."])
            # Ordre voulu : plus de nouvelle connexion, puis fermeture des sessions ouvertes (la
            # cellule en est prévenue aussitôt), puis Mains coupées. Les données restent.
            comptes.activer(utilisateur, False)
            comptes.deconnecter_partout(utilisateur)
            pcs = relais.revoquer(utilisateur)
        except (ErreurComptes, httpx.HTTPError) as erreur:
            stockage.journaliser(session.email, "suspension en échec",
                                 {"utilisateur": utilisateur, "erreur": str(erreur)}, _ip(request))
            return fiche(session, utilisateur, 502, erreurs=[f"Suspension incomplète : {erreur}. Réessayez."])
        stockage.journaliser(session.email, "compte suspendu", {
            "utilisateur": utilisateur, "email": compte.get("email", ""), "motif": motif, "pc_revoques": pcs},
            _ip(request))
        return fiche(session, utilisateur, message="Compte suspendu : connexions fermées, PC révoqués, données gardées.")

    @app.post(f"{P}/comptes/{{utilisateur}}/reactiver")
    async def compte_reactiver(request: Request, utilisateur: str) -> Response:
        session, _, refus = await changement(request, utilisateur)
        if refus is not None:
            return refus
        try:
            compte = comptes.utilisateur(utilisateur)
            if compte is None:
                return introuvable(session)
            comptes.activer(utilisateur, True)
        except (ErreurComptes, httpx.HTTPError) as erreur:
            return fiche(session, utilisateur, 502, erreurs=[f"Réactivation impossible : {erreur}."])
        stockage.journaliser(session.email, "compte réactivé",
                             {"utilisateur": utilisateur, "email": compte.get("email", "")}, _ip(request))
        return fiche(session, utilisateur, message="Compte réactivé : il peut de nouveau se connecter.")

    # --- Sécurité (C4, C7, C8, C10) -------------------------------------------------------------

    url_retour_google = f"{config.emetteur}/broker/google/endpoint"

    def page_securite(session: Session, statut: int = 200, **contexte: Any) -> Response:
        contexte.setdefault("reglages", reglages_securite())
        return page("securite.html", session, statut, url_retour_google=url_retour_google,
                    secret_google=stockage.secret(securite.CLE) is not None, **contexte)

    @app.get(f"{P}/securite")
    def securite_voir(request: Request) -> Response:
        session = exiger(request, "securite.voir")
        if not isinstance(session, Session):
            return session
        return page_securite(session)

    @app.post(f"{P}/securite")
    async def securite_enregistrer(request: Request) -> Response:
        session = exiger(request, "securite.modifier")
        if not isinstance(session, Session):
            return session
        f = await request.form()
        if not csrf_valide(session, f):
            return page("message.html", session, 403, titre="Action refusée", texte="Jeton de formulaire invalide.")
        avant = reglages_securite()
        nouveau, secret_google, erreurs = securite.lire_formulaire(f)
        if erreurs:
            return page_securite(session, 400, reglages={**avant, **nouveau}, erreurs=erreurs)
        secret_effectif = secret_google if secret_google is not None else stockage.secret(securite.CLE)
        try:
            remarques = securite.appliquer(comptes, nouveau, avant, secret_effectif)
        except (ErreurComptes, httpx.HTTPError) as erreur:
            return page_securite(session, 502, reglages={**avant, **nouveau},
                                 erreurs=[f"Réglages non appliqués : {erreur}."])
        stockage.ecrire(securite.CLE, nouveau, session.email, secret_google)
        propre = {k: v for k, v in avant.items() if not k.startswith("_")}
        stockage.journaliser(session.email, "réglages de sécurité modifiés", {
            "avant": propre, "apres": nouveau,
            "secret_google": "remplacé" if secret_google is not None else "inchangé"}, _ip(request))
        return page_securite(session, erreurs=remarques or None,
                             message="Réglages enregistrés et appliqués au serveur de comptes.")

    # --- Cellules (1a.4) ------------------------------------------------------------------------

    def page_cellules(session: Session, statut: int = 200, **contexte: Any) -> Response:
        if not config.orchestrateur_jeton:
            return page("message.html", session, 503, titre="Cellules",
                        texte="L'orchestrateur des cellules n'est pas configuré sur ce serveur.")
        try:
            rep = orchestrateur.get("/interne/cellules")
            rep.raise_for_status()
            donnees = rep.json()
        except httpx.HTTPError as erreur:
            return page("message.html", session, 502, titre="Cellules indisponibles",
                        texte=f"L'orchestrateur ne répond pas ({erreur}). Réessayez dans un instant.")
        emails: dict[str, str] = {}
        for cellule in donnees["cellules"]:
            for membre in cellule.get("membres_liste", [])[:50]:
                try:
                    compte = comptes.utilisateur(membre["sub"]) or {}
                except (ErreurComptes, httpx.HTTPError):
                    compte = {}
                emails[membre["sub"]] = compte.get("email") or membre.get("nom") or membre["sub"]
        contexte.setdefault("reglages", donnees["reglages"])
        return page("cellules.html", session, statut, cellules=donnees["cellules"], emails=emails, **contexte)

    async def action_cellules(request: Request) -> tuple[Session | None, Any, Response | None]:
        session = exiger(request, "cellules.modifier")
        if not isinstance(session, Session):
            return None, None, session
        f = await request.form()
        if not csrf_valide(session, f):
            return session, f, page("message.html", session, 403, titre="Action refusée", texte="Jeton de formulaire invalide.")
        return session, f, None

    @app.get(f"{P}/cellules")
    def cellules_voir(request: Request) -> Response:
        session = exiger(request, "cellules.voir")
        if not isinstance(session, Session):
            return session
        return page_cellules(session)

    @app.post(f"{P}/cellules/reglages")
    async def cellules_reglages(request: Request) -> Response:
        session, f, refus = await action_cellules(request)
        if refus is not None:
            return refus
        nouveau = {
            "veille_minutes": str(f.get("veille_minutes", "")).strip(),
            "cellules_actives_max": str(f.get("cellules_actives_max", "")).strip(),
            "demarrage_secondes": str(f.get("demarrage_secondes", "")).strip(),
            "memoire": str(f.get("memoire", "")).strip(), "cpu": str(f.get("cpu", "")).strip(),
            "affectation": str(f.get("affectation", "")).strip(),
            "organisation_defaut": str(f.get("organisation_defaut", "")).strip(),
            "disque": str(f.get("disque", "")).strip(),
            "agents_depart": str(f.get("agents_depart", "")).replace(",", " ").split(),
            "demarrer_passerelle": f.get("demarrer_passerelle") == "oui",
            "messageries_masquees": str(f.get("messageries_masquees", "")).replace(",", " ").split()}
        try:
            rep = orchestrateur.put("/interne/reglages", json=nouveau)
        except httpx.HTTPError as erreur:
            return page_cellules(session, 502, erreurs=[f"Réglages non appliqués : {erreur}."])
        if rep.status_code == 400:
            return page_cellules(session, 400, reglages=nouveau, erreurs=rep.json().get("erreurs"))
        if rep.status_code != 200:
            return page_cellules(session, 502, erreurs=[f"Réglages refusés ({rep.status_code})."])
        stockage.journaliser(session.email, "réglages des cellules modifiés", {"apres": nouveau}, _ip(request))
        return page_cellules(session, message="Réglages des cellules enregistrés.")

    @app.post(f"{P}/cellules/nouvelle")
    async def cellules_nouvelle(request: Request) -> Response:
        """Crée une organisation (et sa cellule, au premier réveil) avant que ses membres ne se connectent."""
        session, f, refus = await action_cellules(request)
        if refus is not None:
            return refus
        nom = str(f.get("nom", "")).strip()[:120]
        if not nom:
            return page_cellules(session, 400, erreurs=["Le nom de l'organisation est obligatoire."])
        try:
            rep = orchestrateur.post("/interne/organisations", json={"nom": nom})
            rep.raise_for_status()
        except httpx.HTTPError as erreur:
            return page_cellules(session, 502, erreurs=[f"Création impossible : {erreur}."])
        alias = rep.json()["alias"]
        stockage.journaliser(session.email, "organisation créée", {"organisation": alias, "nom": nom}, _ip(request))
        return page_cellules(session, message=f"Organisation « {nom} » créée ({alias}). Rattachez-y des comptes ci-dessous.")

    @app.post(f"{P}/cellules/rattacher")
    async def cellules_rattacher(request: Request) -> Response:
        session, f, refus = await action_cellules(request)
        if refus is not None:
            return refus
        email = str(f.get("email", "")).strip().lower()
        alias = str(f.get("organisation", "")).strip()
        try:
            trouves = [c for c in comptes.chercher(email, 20) if (c.get("email") or "").lower() == email]
        except (ErreurComptes, httpx.HTTPError) as erreur:
            return page_cellules(session, 502, erreurs=[f"Recherche du compte impossible : {erreur}."])
        if len(trouves) != 1:
            return page_cellules(session, 400, erreurs=[f"Aucun compte avec l'adresse {email}."])
        try:
            rep = orchestrateur.post("/interne/membres", json={"sub": trouves[0]["id"], "organisation": alias, "nom": email})
        except httpx.HTTPError as erreur:
            return page_cellules(session, 502, erreurs=[f"Rattachement impossible : {erreur}."])
        if rep.status_code != 200:
            return page_cellules(session, 400, erreurs=[rep.json().get("erreur", "Rattachement refusé.")])
        stockage.journaliser(session.email, "compte rattaché à une organisation",
                             {"utilisateur": trouves[0]["id"], "email": email, "organisation": alias}, _ip(request))
        return page_cellules(session, message=f"{email} utilise désormais l'organisation {alias} (à sa prochaine requête).")

    # --- Plan de configuration (1a.6) : réglages imposés aux cellules ---------------------------

    def page_imposes(session: Session, nom: str, statut: int = 200, **contexte: Any) -> Response:
        if not config.orchestrateur_jeton:
            return page("message.html", session, 503, titre="Réglages imposés",
                        texte="L'orchestrateur des cellules n'est pas configuré sur ce serveur.")
        try:
            rep = orchestrateur.get(f"/interne/imposes/{nom}")
            if rep.status_code == 404:
                return page("message.html", session, 404, titre="Réglages imposés", texte="Organisation inconnue.")
            rep.raise_for_status()
        except httpx.HTTPError as erreur:
            return page("message.html", session, 502, titre="Réglages imposés",
                        texte=f"L'orchestrateur ne répond pas ({erreur}). Réessayez dans un instant.")
        return page("imposes.html", session, statut, portee=nom, toutes=nom == "toutes", **rep.json(), **contexte)

    def nom_valide(nom: str) -> bool:
        return nom == "toutes" or re.fullmatch(r"org-[a-z0-9-]{2,40}", nom) is not None

    @app.get(f"{P}/cellules/{{nom}}/imposes")
    def imposes_voir(request: Request, nom: str) -> Response:
        session = exiger(request, "cellules.voir")
        if not isinstance(session, Session):
            return session
        if not nom_valide(nom):
            return page("message.html", session, 404, titre="Réglages imposés", texte="Organisation inconnue.")
        return page_imposes(session, nom)

    @app.post(f"{P}/cellules/{{nom}}/imposes")
    async def imposes_poser(request: Request, nom: str) -> Response:
        session, f, refus = await action_cellules(request)
        if refus is not None:
            return refus
        if not nom_valide(nom):
            return page("message.html", session, 404, titre="Réglages imposés", texte="Organisation inconnue.")
        valeurs = {cle.removeprefix("r:"): str(v).strip() or None for cle, v in f.multi_items() if cle.startswith("r:")}
        try:
            rep = orchestrateur.put(f"/interne/imposes/{nom}", json=valeurs)
        except httpx.HTTPError as erreur:
            return page_imposes(session, nom, 502, erreurs=[f"Réglages non appliqués : {erreur}."])
        if rep.status_code == 400:
            return page_imposes(session, nom, 400, erreurs=rep.json().get("erreurs"))
        if rep.status_code != 200:
            return page_imposes(session, nom, 502, erreurs=[f"Réglages refusés ({rep.status_code})."])
        stockage.journaliser(session.email, "réglages imposés modifiés",
                             {"portee": nom, "valeurs": valeurs}, _ip(request))
        return page_imposes(session, nom, message="Réglages enregistrés : les cellules les appliquent tout de suite.")

    LIBELLES_CELLULES = {"reveiller": "cellule réveillée", "endormir": "cellule mise en veille",
                         "supprimer": "cellule supprimée", "toujours": "cellule « toujours active » modifiée"}

    @app.post(f"{P}/cellules/{{alias}}/{{action_cellule}}")
    async def cellules_action(request: Request, alias: str, action_cellule: str) -> Response:
        session, f, refus = await action_cellules(request)
        if refus is not None:
            return refus
        if action_cellule not in LIBELLES_CELLULES or not re.fullmatch(r"org-[a-z0-9-]{2,40}", alias):
            return page_cellules(session, 404, erreurs=["Action inconnue."])
        corps: dict[str, Any] | None = None
        if action_cellule == "supprimer" and str(f.get("confirmation", "")).strip() != alias:
            return page_cellules(session, 400, erreurs=[f"Écrivez {alias} pour confirmer la suppression."])
        if action_cellule == "toujours":
            corps = {"active": f.get("active") == "oui"}
        try:
            rep = orchestrateur.post(f"/interne/cellules/{alias}/{action_cellule}", json=corps)
        except httpx.HTTPError as erreur:
            return page_cellules(session, 502, erreurs=[f"Action impossible : {erreur}."])
        if rep.status_code != 200:
            return page_cellules(session, rep.status_code if rep.status_code in (404, 409) else 502,
                                 erreurs=[rep.json().get("erreur", f"Action refusée ({rep.status_code}).")])
        detail = {"organisation": alias, **(corps or {}), **rep.json()}
        detail.pop("ok", None)
        stockage.journaliser(session.email, LIBELLES_CELLULES[action_cellule], detail, _ip(request))
        messages = {"reveiller": "Réveil demandé : la cellule sera prête dans quelques secondes.",
                    "endormir": "Cellule mise en veille : elle se réveillera à la prochaine requête.",
                    "supprimer": "Cellule supprimée ; ses données sont archivées.",
                    "toujours": "Réglage enregistré."}
        return page_cellules(session, message=messages[action_cellule])

    # --- Route interne : actions faites dans « Mon compte » -------------------------------------

    @app.post("/interne/journal")
    async def interne_journal(request: Request) -> Response:
        attendu = f"Bearer {config.journal_jeton}"
        if not secrets.compare_digest(request.headers.get("authorization", ""), attendu):
            return Response(status_code=401)
        corps = await request.json()
        action = str(corps.get("action", ""))
        if action not in ACTIONS_MON_COMPTE:
            return Response(status_code=400)
        detail = corps.get("detail") if isinstance(corps.get("detail"), dict) else {}
        stockage.journaliser(str(corps.get("qui", ""))[:200] or "inconnu", action,
                             {**detail, "source": "Mon compte"}, str(corps.get("ip") or "")[:64] or None)
        return Response(status_code=204)

    return app


# Ce que « Mon compte » peut inscrire au journal (rien d'autre n'est accepté).
ACTIONS_MON_COMPTE = frozenset({
    "appareil révoqué", "tous les appareils déconnectés", "double authentification retirée",
    "suppression du compte demandée", "suppression du compte annulée", "données exportées"})


def _importer_smtp_de_env(stockage: Stockage) -> None:
    """Base vide : reprend une seule fois les réglages d'emails de serveur/.env (installation de la phase 1)."""
    serveur = os.environ.get("MBILING_EMAIL_SERVEUR", "").strip()
    if stockage.lire(SMTP) is not None or not serveur:
        return
    smtp = {"serveur": serveur, "port": int(os.environ.get("MBILING_EMAIL_PORT") or 587),
            "expediteur": os.environ.get("MBILING_EMAIL_EXPEDITEUR", "").strip(),
            "identifiant": os.environ.get("MBILING_EMAIL_IDENTIFIANT", "").strip(),
            "starttls": True, "nom_affiche": "Mbiling"}
    stockage.ecrire(SMTP, smtp, "système", os.environ.get("MBILING_EMAIL_MOT_DE_PASSE") or None)
    stockage.journaliser("système", "réglages d'emails importés depuis .env", {"apres": smtp})
