"""Mbiling Compte : l'espace de chaque utilisateur (phase 1, lot 1 : C6, C7, C8, C10).

Servi par la passerelle sous ``/compte``. Tout compte du serveur de comptes y entre (aucun rôle
requis) et n'y voit que ce qui le concerne :

- **Mes appareils** : ses connexions ouvertes (sessions du serveur de comptes), avec, pour chacune,
  le PC dont les Mains ont été inscrites pendant cette session (nom, système, dernière connexion),
  et les PC encore inscrits dont la session est terminée. Révoquer ferme la session (le serveur de
  comptes prévient aussitôt la cellule, qui refuse ses jetons) et révoque ses PC auprès du Relais
  (Mains coupées, jeton d'appareil refusé). « Déconnecter tous mes appareils » fait de même pour tout.
- **Sécurité** (C7) : double authentification (application d'authentification), codes de secours,
  mot de passe et adresse email. Les écrans de saisie sont ceux du serveur de comptes (actions
  « kc_action ») ; retirer la double authentification exige une connexion récente, et n'est pas
  possible quand Management la rend obligatoire.
- **Activité** (C8) : ses connexions, échecs et changements de sécurité.
- **Mes données** (C10) : export de ce que Mbiling garde sur le compte, et suppression du compte
  au bout du délai réglé dans Management, annulable jusque-là (exécutée par Management).

Chaque action faite ici est aussi inscrite au journal inaltérable de Management (route interne).

Configuration (variables d'environnement, posées par ``serveur/compose.yaml``) :
  MBILING_COMPTE_URL               adresse publique, ex. https://domaine/compte
  MBILING_COMPTE_EMETTEUR          émetteur public des jetons, ex. https://domaine/comptes/realms/mbiling
  MBILING_COMPTE_COMPTES_INTERNE   serveur de comptes sur le réseau interne, ex. http://comptes:8080/comptes
  MBILING_COMPTE_ROYAUME           ex. mbiling
  MBILING_COMPTE_CLIENT_SECRET     secret du client « compte » (connexion + compte de service)
  MBILING_COMPTE_CLE               clé (≥ 32 caractères) qui chiffre les cookies de session
  MBILING_RELAIS_URL               Relais des Mains sur le réseau interne, ex. http://relais:8000
  MBILING_RELAIS_JETON             jeton interne du Relais
  MBILING_COMPTE_JOURNAL_URL       Management sur le réseau interne, ex. http://management:8100
  MBILING_JOURNAL_JETON            jeton de la route interne du journal de Management
"""
from __future__ import annotations

import contextvars

import base64
import hashlib
import json
import logging
import os
import secrets
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import urlencode

import httpx
from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse, Response
from jinja2 import Environment, FileSystemLoader, select_autoescape

from mbiling_cloud.management.evenements import APPLICATIONS, ligne_evenement
from mbiling_cloud.management.keycloak import ErreurComptes, Keycloak
from mbiling_cloud.management.relais_client import Relais
from mbiling_cloud.management.taches import SUPPRESSION, SUPPRESSION_DEMANDEE_LE, SUPPRESSION_LE

ICI = Path(__file__).parent
P = "/compte"
COOKIE_SESSION = "mbiling_compte"
COOKIE_ETAT = "mbiling_compte_etat"
DUREE_SESSION = 8 * 3600
# Écrans du serveur de comptes qu'on peut ouvrir d'ici (actions demandées par l'application).
ACTIONS = {"CONFIGURE_TOTP": "La double authentification est activée.",
           "CONFIGURE_RECOVERY_AUTHN_CODES": "Vos codes de secours sont créés. Gardez-les en lieu sûr.",
           "UPDATE_PASSWORD": "Votre mot de passe est changé.",
           "UPDATE_EMAIL": "Votre adresse email est changée."}
PAGES = ("/appareils", "/securite", "/activite", "/donnees")
CONFIRMATION_SUPPRESSION = "SUPPRIMER"

journal = logging.getLogger("mbiling.compte")


@dataclass(frozen=True)
class Config:
    url_publique: str
    emetteur: str
    comptes_interne: str
    royaume: str
    client_secret: str
    cle: str
    relais_url: str
    relais_jeton: str
    journal_jeton: str
    journal_url: str = "http://management:8100"
    client_id: str = "compte"

    @classmethod
    def depuis_env(cls) -> "Config":
        def lire(nom: str) -> str:
            valeur = os.environ.get(nom, "").strip()
            if not valeur:
                raise RuntimeError(f"{nom} manquant (voir serveur/compose.yaml)")
            return valeur
        return cls(url_publique=lire("MBILING_COMPTE_URL").rstrip("/"),
                   emetteur=lire("MBILING_COMPTE_EMETTEUR").rstrip("/"),
                   comptes_interne=lire("MBILING_COMPTE_COMPTES_INTERNE"),
                   royaume=lire("MBILING_COMPTE_ROYAUME"),
                   client_secret=lire("MBILING_COMPTE_CLIENT_SECRET"),
                   cle=lire("MBILING_COMPTE_CLE"),
                   relais_url=lire("MBILING_RELAIS_URL").rstrip("/"),
                   relais_jeton=lire("MBILING_RELAIS_JETON"),
                   journal_jeton=lire("MBILING_JOURNAL_JETON"),
                   journal_url=os.environ.get("MBILING_COMPTE_JOURNAL_URL", "").strip().rstrip("/") or "http://management:8100")


@dataclass
class Session:
    sub: str
    email: str
    nom: str
    sid: str
    csrf: str
    id_token: str
    auth_time: int = 0


# Vrai pendant une requête venue d'un cadre de Mbiling Web (en-tête Sec-Fetch-Dest).
integre: contextvars.ContextVar[bool] = contextvars.ContextVar("integre", default=False)


def _fernet(cle: str) -> Fernet:
    if len(cle) < 32:
        raise RuntimeError("MBILING_COMPTE_CLE doit faire au moins 32 caractères")
    derivee = HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=b"mbiling-compte/sessions").derive(cle.encode())
    return Fernet(base64.urlsafe_b64encode(derivee))


def _ip(request: Request) -> str | None:
    return (request.headers.get("cf-connecting-ip")
            or (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
            or (request.client.host if request.client else None))


def lignes_appareils(sessions: list[dict[str, Any]], appareils: list[dict[str, Any]], sid_courant: str) -> list[dict[str, Any]]:
    """Une ligne par connexion ouverte (avec les PC inscrits pendant celle-ci), puis une ligne par PC
    encore inscrit dont la session est terminée. Les plus récentes d'abord."""
    par_session: dict[str, list[dict[str, Any]]] = {}
    for a in appareils:
        par_session.setdefault(a.get("session") or "", []).append(a)
    lignes = []
    for s in sessions:
        pcs = par_session.pop(s["id"], [])
        lignes.append({
            "session": s["id"], "pcs": pcs, "courante": s["id"] == sid_courant,
            "applications": sorted({APPLICATIONS.get(c, c) for c in (s.get("clients") or {}).values()}),
            "ip": s.get("ipAddress") or "", "debut": (s.get("start") or 0) / 1000,
            "activite": (s.get("lastAccess") or 0) / 1000})
    for pcs in par_session.values():
        for a in pcs:
            lignes.append({"session": "", "pcs": [a], "courante": False, "applications": [], "ip": "",
                           "debut": a.get("cree") or 0, "activite": a.get("derniere_connexion") or a.get("cree") or 0})
    return sorted(lignes, key=lambda l: (not l["courante"], -l["activite"]))


def creer_app(config: Config | None = None, *, transport: httpx.BaseTransport | None = None,
              transport_relais: httpx.BaseTransport | None = None,
              transport_journal: httpx.BaseTransport | None = None) -> FastAPI:
    config = config or Config.depuis_env()
    jetons = _fernet(config.cle)
    comptes = Keycloak(interne=config.comptes_interne, royaume=config.royaume, emetteur=config.emetteur,
                       client_id=config.client_id, client_secret=config.client_secret,
                       api_client_id=config.client_id, api_client_secret=config.client_secret, transport=transport)
    relais = Relais(config.relais_url, config.relais_jeton, transport_relais)
    vers_journal = httpx.Client(timeout=5, transport=transport_journal,
                                headers={"Authorization": f"Bearer {config.journal_jeton}"})
    gabarits = Environment(loader=FileSystemLoader(ICI / "gabarits"), autoescape=select_autoescape(["html"]))
    gabarits.filters["date"] = lambda t: time.strftime("%d/%m/%Y %H:%M", time.gmtime(t)) + " UTC" if t else "—"
    retour = f"{config.url_publique}/retour"

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    @app.middleware("http")
    async def entetes_de_securite(request: Request, suivant):
        # Affichée dans Mbiling Web (cadre de la même origine) : la page cache sa propre barre.
        # Dans Mbiling Web, Mon compte s'ouvre dans la fenêtre des paramètres du compte, qui tient
        # lieu de menu : la page cache alors toute sa barre latérale.
        integre.set(request.headers.get("sec-fetch-dest") == "iframe")
        reponse = await suivant(request)
        reponse.headers["Content-Security-Policy"] = (
            "default-src 'none'; style-src 'self'; img-src 'self' data:; form-action 'self'; "
            "frame-ancestors 'self'; base-uri 'none'")
        reponse.headers["X-Content-Type-Options"] = "nosniff"
        reponse.headers["Referrer-Policy"] = "no-referrer"
        # no-transform : Cloudflare ne réécrit pas les pages (adresses email masquées par un script).
        reponse.headers["Cache-Control"] = "no-store, no-transform"
        return reponse

    def page(nom: str, session: Session | None, statut: int = 200, **contexte: Any) -> HTMLResponse:
        contexte.setdefault("message", None)
        contexte.setdefault("rubrique", nom.rsplit(".", 1)[0])
        contexte.setdefault("integre", integre.get())
        return HTMLResponse(gabarits.get_template(nom).render(session=session, P=P, **contexte), status_code=statut)

    def session_de(request: Request) -> Session | None:
        brut = request.cookies.get(COOKIE_SESSION)
        if not brut:
            return None
        try:
            return Session(**json.loads(jetons.decrypt(brut.encode(), ttl=DUREE_SESSION)))
        except (InvalidToken, ValueError, TypeError):
            return None

    def vers_connexion() -> Response:
        reponse = RedirectResponse(f"{P}/connexion", status_code=303)
        reponse.delete_cookie(COOKIE_SESSION, path=P)
        return reponse

    async def action(request: Request) -> tuple[Session | None, Any, Response | None]:
        session = session_de(request)
        if session is None:
            return None, None, vers_connexion()
        formulaire = await request.form()
        if not secrets.compare_digest(str(formulaire.get("csrf", "")), session.csrf):
            return session, formulaire, page("message.html", session, 403, titre="Action refusée",
                                             texte="Jeton de formulaire invalide. Rechargez la page.")
        return session, formulaire, None

    def noter(session: Session, action_faite: str, detail: dict[str, Any], request: Request) -> None:
        """Inscrit l'action au journal inaltérable de Management ; un échec est signalé, pas bloquant
        (le serveur de comptes garde aussi sa trace)."""
        try:
            rep = vers_journal.post(f"{config.journal_url}/interne/journal", json={
                "qui": session.email or session.sub, "action": action_faite,
                "detail": {"utilisateur": session.sub, **detail}, "ip": _ip(request)})
            rep.raise_for_status()
        except httpx.HTTPError as erreur:
            journal.error("journal de Management injoignable (%s) : %s %s", erreur, action_faite, session.sub)

    def reglages() -> dict[str, str]:
        return comptes.reglages()

    def connexion_recente(session: Session) -> bool:
        minutes = int(reglages().get("reauthentification_minutes") or 5)
        return time.time() - session.auth_time <= minutes * 60

    def redemander_connexion(session: Session, suite: str, quoi: str) -> Response:
        return page("message.html", session, 403, titre="Confirmez votre identité",
                    texte=f"Pour {quoi}, reconnectez-vous d'abord (mot de passe, et code si vous en avez un).",
                    lien=f"{P}/connexion?forcer=1&suite={suite}", libelle_lien="Me reconnecter")

    # --- Connexion -----------------------------------------------------------------------------

    @app.get(f"{P}/sante")
    def sante() -> Response:
        return Response("ok", media_type="text/plain")

    @app.get(f"{P}/logo.png")
    def logo() -> Response:
        return FileResponse(ICI.parent / "management" / "gabarits" / "logo.png", media_type="image/png")

    @app.get(f"{P}/style.css")
    def style() -> Response:
        # Même identité visuelle que Management.
        return FileResponse(ICI.parent / "management" / "gabarits" / "style.css", media_type="text/css")

    @app.get(f"{P}/connexion")
    def connexion(action: str = "", suite: str = "", forcer: str = "") -> Response:
        """Connexion ; ``action`` ouvre en plus un écran du serveur de comptes (double authentification,
        mot de passe…), ``forcer`` redemande l'identité même si une session est ouverte."""
        etat, nonce, verificateur = (secrets.token_urlsafe(32) for _ in range(3))
        defi = base64.urlsafe_b64encode(hashlib.sha256(verificateur.encode()).digest()).rstrip(b"=").decode()
        action = action if action in ACTIONS else ""
        suite = suite if suite in PAGES else ("/securite" if action else "/appareils")
        parametres = {
            "client_id": config.client_id, "response_type": "code", "scope": "openid email profile",
            "redirect_uri": retour, "state": etat, "nonce": nonce,
            "code_challenge": defi, "code_challenge_method": "S256"}
        if action:
            parametres["kc_action"] = action
        if forcer:
            parametres["max_age"] = "0"
        reponse = RedirectResponse(comptes.page_connexion + "?" + urlencode(parametres), status_code=303)
        reponse.set_cookie(COOKIE_ETAT, jetons.encrypt(json.dumps([etat, nonce, verificateur, suite, action]).encode()).decode(),
                           max_age=600, path=P, secure=True, httponly=True, samesite="lax")
        return reponse

    @app.get(f"{P}/retour")
    def retour_connexion(request: Request, code: str = "", state: str = "", kc_action_status: str = "") -> Response:
        try:
            etat, nonce, verificateur, suite, action_demandee = json.loads(
                jetons.decrypt(request.cookies.get(COOKIE_ETAT, "").encode(), ttl=600))
        except (InvalidToken, ValueError):
            return page("message.html", None, 400, titre="Connexion expirée", texte="Recommencez la connexion.",
                        lien=f"{P}/connexion")
        if not code or not secrets.compare_digest(state, etat):
            return page("message.html", None, 400, titre="Connexion refusée", texte="Réponse de connexion invalide.",
                        lien=f"{P}/connexion")
        try:
            reponse_jetons = comptes.echanger_code(code, retour, verificateur)
            identite = comptes.verifier(reponse_jetons["id_token"], audience=config.client_id)
            if identite.get("nonce") != nonce:
                raise ErreurComptes("jeton émis pour une autre connexion")
        except (ErreurComptes, KeyError, httpx.HTTPError) as erreur:
            journal.warning("connexion refusée : %s", erreur)
            return page("message.html", None, 502, titre="Connexion impossible",
                        texte="Le serveur de comptes n'a pas confirmé la connexion.", lien=f"{P}/connexion")
        session = {"sub": identite["sub"], "email": identite.get("email", ""),
                   "nom": identite.get("name") or identite.get("email", ""), "sid": identite.get("sid", ""),
                   "csrf": secrets.token_urlsafe(32), "id_token": reponse_jetons["id_token"],
                   "auth_time": int(identite.get("auth_time") or time.time())}
        resultat = ""
        if action_demandee:
            resultat = "fait" if kc_action_status == "success" else "annule"
        cible = f"{P}{suite}" + (f"?resultat={resultat}&action={action_demandee}" if resultat else "")
        reponse = RedirectResponse(cible, status_code=303)
        reponse.set_cookie(COOKIE_SESSION, jetons.encrypt(json.dumps(session).encode()).decode(),
                           max_age=DUREE_SESSION, path=P, secure=True, httponly=True, samesite="lax")
        reponse.delete_cookie(COOKIE_ETAT, path=P)
        return reponse

    @app.post(f"{P}/deconnexion")
    async def deconnexion(request: Request) -> Response:
        session, _, refus = await action(request)
        if refus is not None:
            return refus
        cible = comptes.page_deconnexion + "?" + urlencode({
            "client_id": config.client_id, "id_token_hint": session.id_token,
            "post_logout_redirect_uri": f"{config.url_publique}/"})
        reponse = RedirectResponse(cible, status_code=303)
        reponse.delete_cookie(COOKIE_SESSION, path=P)
        return reponse

    # --- Mes appareils -------------------------------------------------------------------------

    @app.get(P)
    @app.get(f"{P}/")
    def accueil() -> Response:
        return RedirectResponse(f"{P}/appareils", status_code=303)

    def afficher_appareils(session: Session, statut: int = 200, **contexte: Any) -> Response:
        try:
            ouvertes = comptes.sessions(session.sub)
            appareils = relais.appareils(session.sub)
        except (ErreurComptes, httpx.HTTPError) as erreur:
            journal.error("liste des appareils de %s impossible : %s", session.sub, erreur)
            return page("message.html", session, 502, titre="Appareils indisponibles",
                        texte="La liste de vos appareils est momentanément indisponible. Réessayez dans un instant.")
        if not any(s["id"] == session.sid for s in ouvertes):
            # Cette session a été fermée (depuis un autre appareil, ou par l'équipe Mbiling).
            return vers_connexion()
        return page("appareils.html", session, statut, lignes=lignes_appareils(ouvertes, appareils, session.sid), **contexte)

    @app.get(f"{P}/appareils")
    def appareils(request: Request) -> Response:
        session = session_de(request)
        if session is None:
            return vers_connexion()
        return afficher_appareils(session)

    @app.post(f"{P}/appareils/revoquer")
    async def revoquer(request: Request) -> Response:
        session, formulaire, refus = await action(request)
        if refus is not None:
            return refus
        cible_session = str(formulaire.get("session", ""))
        cible_pc = str(formulaire.get("appareil", ""))
        try:
            if cible_session:
                # Uniquement une session de CE compte : l'identifiant vient d'un formulaire.
                if not any(s["id"] == cible_session for s in comptes.sessions(session.sub)):
                    return afficher_appareils(session, 404, erreurs=["Cette connexion n'existe plus."])
                comptes.fermer_session(cible_session)
                revoques = relais.revoquer(session.sub, session=cible_session)
            elif cible_pc:
                revoques = relais.revoquer(session.sub, identifiant=cible_pc)
            else:
                return afficher_appareils(session, 400, erreurs=["Aucun appareil choisi."])
        except (ErreurComptes, httpx.HTTPError) as erreur:
            journal.error("révocation pour %s impossible : %s", session.sub, erreur)
            return afficher_appareils(session, 502, erreurs=["La révocation n'a pas abouti. Réessayez."])
        journal.info("révocation par %s (%s) : session=%s pc=%s", session.sub, _ip(request), cible_session, revoques)
        noter(session, "appareil révoqué", {"session": cible_session, "pc_revoques": revoques}, request)
        if cible_session and cible_session == session.sid:
            return vers_connexion()
        return afficher_appareils(session, message="Appareil révoqué : il revient à la page de connexion.")

    @app.post(f"{P}/appareils/tout")
    async def tout_deconnecter(request: Request) -> Response:
        session, _, refus = await action(request)
        if refus is not None:
            return refus
        try:
            comptes.deconnecter_partout(session.sub)
            revoques = relais.revoquer(session.sub)
        except (ErreurComptes, httpx.HTTPError) as erreur:
            journal.error("déconnexion complète de %s impossible : %s", session.sub, erreur)
            return afficher_appareils(session, 502, erreurs=["La déconnexion n'a pas abouti. Réessayez."])
        journal.info("tous les appareils de %s déconnectés (%s) : pc=%s", session.sub, _ip(request), revoques)
        noter(session, "tous les appareils déconnectés", {"pc_revoques": revoques}, request)
        return vers_connexion()

    # --- Sécurité (C7) -------------------------------------------------------------------------

    def resultat_action(resultat: str, action_faite: str) -> dict[str, Any]:
        if resultat == "fait" and action_faite in ACTIONS:
            return {"message": ACTIONS[action_faite]}
        if resultat == "annule":
            return {"erreurs": ["Opération annulée : rien n'a changé."]}
        return {}

    def afficher_securite(session: Session, statut: int = 200, **contexte: Any) -> Response:
        try:
            facteurs = comptes.identifiants(session.sub)
            obligatoire = reglages().get("double_auth_obligatoire") == "oui"
        except (ErreurComptes, httpx.HTTPError) as erreur:
            journal.error("sécurité de %s illisible : %s", session.sub, erreur)
            return page("message.html", session, 502, titre="Sécurité indisponible",
                        texte="Les réglages de sécurité sont momentanément indisponibles. Réessayez dans un instant.")
        par_type: dict[str, list[dict[str, Any]]] = {}
        for f in facteurs:
            par_type.setdefault(f.get("type", ""), []).append(f)
        return page("securite.html", session, statut, otp=par_type.get("otp", []),
                    codes=par_type.get("recovery-authn-codes", []), mot_de_passe=(par_type.get("password") or [None])[0],
                    obligatoire=obligatoire, **contexte)

    @app.get(f"{P}/securite")
    def securite(request: Request, resultat: str = "", action: str = "") -> Response:
        session = session_de(request)
        if session is None:
            return vers_connexion()
        return afficher_securite(session, **resultat_action(resultat, action))

    @app.post(f"{P}/securite/double/retirer")
    async def retirer_double(request: Request) -> Response:
        session, _, refus = await action(request)
        if refus is not None:
            return refus
        try:
            if reglages().get("double_auth_obligatoire") == "oui":
                return afficher_securite(session, 403, erreurs=[
                    "La double authentification est obligatoire sur Mbiling : elle ne peut pas être retirée."])
            if not connexion_recente(session):
                return redemander_connexion(session, "/securite", "retirer la double authentification")
            retires = [f for f in comptes.identifiants(session.sub) if f.get("type") in ("otp", "recovery-authn-codes")]
            for f in retires:
                comptes.supprimer_identifiant(session.sub, f["id"])
        except (ErreurComptes, httpx.HTTPError) as erreur:
            journal.error("retrait de la double authentification de %s impossible : %s", session.sub, erreur)
            return afficher_securite(session, 502, erreurs=["Le retrait n'a pas abouti. Réessayez."])
        noter(session, "double authentification retirée", {"facteurs": [f.get("type") for f in retires]}, request)
        return afficher_securite(session, message="Double authentification retirée : seul le mot de passe est demandé.")

    # --- Activité (C8) -------------------------------------------------------------------------

    @app.get(f"{P}/activite")
    def activite(request: Request) -> Response:
        session = session_de(request)
        if session is None:
            return vers_connexion()
        try:
            evenements = comptes.evenements(utilisateur=session.sub, maximum=100)
        except (ErreurComptes, httpx.HTTPError) as erreur:
            journal.error("activité de %s illisible : %s", session.sub, erreur)
            return page("message.html", session, 502, titre="Activité indisponible",
                        texte="Votre activité est momentanément indisponible. Réessayez dans un instant.")
        lignes = [l for l in (ligne_evenement(e) for e in evenements) if l is not None]
        return page("activite.html", session, lignes=lignes)

    # --- Mes reçus (1b.8) ----------------------------------------------------------------------

    def recus_de(session: Session) -> dict[str, Any] | Response:
        try:
            rep = vers_journal.get(f"{config.journal_url}/interne/recus", params={"utilisateur": session.sub})
            rep.raise_for_status()
            return rep.json()
        except (httpx.HTTPError, ValueError) as erreur:
            journal.error("reçus de %s illisibles : %s", session.sub, erreur)
            return page("message.html", session, 502, titre="Reçus indisponibles",
                        texte="Vos reçus sont momentanément indisponibles. Réessayez dans un instant.")

    @app.get(f"{P}/recus")
    def recus(request: Request) -> Response:
        session = session_de(request)
        if session is None:
            return vers_connexion()
        donnees_recus = recus_de(session)
        if isinstance(donnees_recus, Response):
            return donnees_recus
        return page("recus.html", session, **donnees_recus)

    @app.get(P + "/recus/{numero}")
    def recu(request: Request, numero: int) -> Response:
        session = session_de(request)
        if session is None:
            return vers_connexion()
        donnees_recus = recus_de(session)
        if isinstance(donnees_recus, Response):
            return donnees_recus
        trouve = next((r for r in donnees_recus.get("recus", []) if r.get("id") == numero), None)
        if trouve is None:
            return page("message.html", session, 404, titre="Reçu introuvable",
                        texte="Ce reçu n'existe pas ou n'appartient pas à votre organisation.")
        return page("recu.html", session, recu=trouve, organisation=donnees_recus["organisation"],
                    facturation=donnees_recus["facturation"])

    # --- Mon abonnement (1b.3) ------------------------------------------------------------------

    def abonnement_de(session: Session, statut: int = 200, **contexte: Any) -> Response:
        try:
            rep = vers_journal.get(f"{config.journal_url}/interne/abonnement", params={"utilisateur": session.sub})
            if rep.status_code == 404:
                return page("abonnement.html", session, statut, organisation=None, **contexte)
            rep.raise_for_status()
            donnees = rep.json()
        except (httpx.HTTPError, ValueError) as erreur:
            journal.error("abonnement de %s illisible : %s", session.sub, erreur)
            return page("message.html", session, 502, titre="Abonnement indisponible",
                        texte="Votre abonnement est momentanément indisponible. Réessayez dans un instant.")
        return page("abonnement.html", session, statut, **donnees, **contexte)

    @app.get(f"{P}/abonnement")
    def abonnement(request: Request) -> Response:
        session = session_de(request)
        if session is None:
            return vers_connexion()
        return abonnement_de(session)

    @app.post(f"{P}/abonnement/payer")
    async def payer(request: Request) -> Response:
        session, formulaire, refus = await action(request)
        if refus is not None:
            return refus
        try:
            # Le fournisseur de paiement peut être lent à répondre : délai plus long que pour le journal.
            rep = vers_journal.post(f"{config.journal_url}/interne/paiements", timeout=30, json={
                "utilisateur": session.sub, "email": session.email, "plan": str(formulaire.get("plan", ""))})
            donnees = rep.json()
        except (httpx.HTTPError, ValueError) as erreur:
            journal.error("paiement de %s non lancé : %s", session.sub, erreur)
            return abonnement_de(session, 502, erreurs=["Le paiement n'a pas pu être lancé. Réessayez dans un instant."])
        if rep.status_code != 200:
            return abonnement_de(session, rep.status_code, erreurs=[donnees.get("erreur") or "Paiement refusé."])
        if donnees.get("redirection"):
            return RedirectResponse(donnees["redirection"], status_code=303)
        message = {"reussi": "Paiement reçu : votre abonnement est prolongé. Le reçu est dans « Mes reçus ».",
                   "echoue": "Le paiement a échoué. Aucun montant n'a été prélevé."}.get(
            donnees.get("statut"), "Paiement en cours : votre abonnement sera prolongé dès sa confirmation.")
        return abonnement_de(session, message=message)

    @app.post(f"{P}/abonnement/renouvellement")
    async def renouvellement(request: Request) -> Response:
        session, formulaire, refus = await action(request)
        if refus is not None:
            return refus
        annule = formulaire.get("annule") == "oui"
        try:
            rep = vers_journal.post(f"{config.journal_url}/interne/abonnement/annuler", json={
                "utilisateur": session.sub, "email": session.email, "annule": annule})
            donnees = rep.json()
        except (httpx.HTTPError, ValueError) as erreur:
            journal.error("renouvellement de %s non changé : %s", session.sub, erreur)
            return abonnement_de(session, 502, erreurs=["Changement impossible pour l'instant. Réessayez dans un instant."])
        if rep.status_code != 200:
            return abonnement_de(session, rep.status_code, erreurs=[donnees.get("erreur") or "Changement refusé."])
        return abonnement_de(session, message="Renouvellement annulé : l'abonnement s'arrêtera à son échéance."
                             if annule else "Renouvellement rétabli.")

    # --- Mes données (C10) ---------------------------------------------------------------------

    def demande_suppression(compte: dict[str, Any]) -> dict[str, float] | None:
        attributs = compte.get("attributes") or {}
        if (attributs.get(SUPPRESSION) or [""])[0] != "demandee":
            return None
        lire = lambda cle: float((attributs.get(cle) or ["0"])[0] or 0)  # noqa: E731
        return {"le": lire(SUPPRESSION_LE), "demandee_le": lire(SUPPRESSION_DEMANDEE_LE)}

    def afficher_donnees(session: Session, statut: int = 200, **contexte: Any) -> Response:
        try:
            compte = comptes.utilisateur(session.sub)
            jours = int(reglages().get("suppression_jours") or 30)
        except (ErreurComptes, httpx.HTTPError) as erreur:
            journal.error("données de %s illisibles : %s", session.sub, erreur)
            return page("message.html", session, 502, titre="Page indisponible",
                        texte="Cette page est momentanément indisponible. Réessayez dans un instant.")
        if compte is None:
            return vers_connexion()
        return page("donnees.html", session, statut, demande=demande_suppression(compte), jours=jours,
                    confirmation=CONFIRMATION_SUPPRESSION, **contexte)

    @app.get(f"{P}/donnees")
    def donnees(request: Request) -> Response:
        session = session_de(request)
        if session is None:
            return vers_connexion()
        return afficher_donnees(session)

    @app.get(f"{P}/donnees/export")
    def exporter(request: Request) -> Response:
        session = session_de(request)
        if session is None:
            return vers_connexion()
        try:
            compte = comptes.utilisateur(session.sub) or {}
            facteurs = comptes.identifiants(session.sub)
            ouvertes = comptes.sessions(session.sub)
            pcs = relais.appareils(session.sub)
            evenements = comptes.evenements(utilisateur=session.sub, maximum=500)
        except (ErreurComptes, httpx.HTTPError) as erreur:
            journal.error("export de %s impossible : %s", session.sub, erreur)
            return page("message.html", session, 502, titre="Export indisponible",
                        texte="L'export n'a pas pu être préparé. Réessayez dans un instant.")
        contenu = {
            "export_le": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "compte": {"identifiant": compte.get("id"), "email": compte.get("email"),
                       "email_verifie": compte.get("emailVerified"), "prenom": compte.get("firstName"),
                       "nom": compte.get("lastName"), "cree_le": (compte.get("createdTimestamp") or 0) / 1000,
                       "suppression": demande_suppression(compte)},
            "facteurs_de_connexion": [{"type": f.get("type"), "nom": f.get("userLabel"),
                                       "cree_le": (f.get("createdDate") or 0) / 1000} for f in facteurs],
            "connexions_ouvertes": [{"adresse_ip": o.get("ipAddress"), "depuis": (o.get("start") or 0) / 1000,
                                     "derniere_activite": (o.get("lastAccess") or 0) / 1000,
                                     "applications": sorted({APPLICATIONS.get(c, c) for c in (o.get("clients") or {}).values()})}
                                    for o in ouvertes],
            "pc": [{k: pc.get(k) for k in ("nom", "systeme", "cree", "derniere_connexion")} for pc in pcs],
            "activite": [l for l in (ligne_evenement(e) for e in evenements) if l is not None],
            "a_savoir": ("Les conversations et fichiers de vos agents restent dans votre espace Mbiling : vous les "
                         "exportez depuis Mbiling (Conversations). Aucun secret (mot de passe, code) n'est exporté."),
        }
        noter(session, "données exportées", {}, request)
        return Response(json.dumps(contenu, ensure_ascii=False, indent=2), media_type="application/json",
                        headers={"Content-Disposition": 'attachment; filename="mbiling-mes-donnees.json"'})

    @app.post(f"{P}/donnees/supprimer")
    async def demander_suppression(request: Request) -> Response:
        session, formulaire, refus = await action(request)
        if refus is not None:
            return refus
        if str(formulaire.get("confirmation", "")).strip() != CONFIRMATION_SUPPRESSION:
            return afficher_donnees(session, 400, erreurs=[f"Écrivez {CONFIRMATION_SUPPRESSION} pour confirmer."])
        try:
            if not connexion_recente(session):
                return redemander_connexion(session, "/donnees", "supprimer votre compte")
            jours = int(reglages().get("suppression_jours") or 30)
            maintenant = time.time()
            echeance = maintenant + jours * 86400
            comptes.poser_attributs(session.sub, {SUPPRESSION: "demandee", SUPPRESSION_LE: str(int(echeance)),
                                                  SUPPRESSION_DEMANDEE_LE: str(int(maintenant))})
        except (ErreurComptes, httpx.HTTPError) as erreur:
            journal.error("demande de suppression de %s impossible : %s", session.sub, erreur)
            return afficher_donnees(session, 502, erreurs=["La demande n'a pas abouti. Réessayez."])
        noter(session, "suppression du compte demandée", {"echeance": int(echeance)}, request)
        return afficher_donnees(session, message="Suppression demandée. Vous pouvez l'annuler jusqu'à la date indiquée.")

    @app.post(f"{P}/donnees/annuler")
    async def annuler_suppression(request: Request) -> Response:
        session, _, refus = await action(request)
        if refus is not None:
            return refus
        try:
            comptes.poser_attributs(session.sub, {SUPPRESSION: None, SUPPRESSION_LE: None, SUPPRESSION_DEMANDEE_LE: None})
        except (ErreurComptes, httpx.HTTPError) as erreur:
            journal.error("annulation de la suppression de %s impossible : %s", session.sub, erreur)
            return afficher_donnees(session, 502, erreurs=["L'annulation n'a pas abouti. Réessayez."])
        noter(session, "suppression du compte annulée", {}, request)
        return afficher_donnees(session, message="Suppression annulée : votre compte est gardé.")

    return app
