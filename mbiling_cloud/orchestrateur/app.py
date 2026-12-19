"""Service orchestrateur (réseau interne seulement, port 8120).

- ``GET /aiguiller`` : appelé par la passerelle (Caddy ``forward_auth``) pour chaque requête des
  clients ; répond l'en-tête ``X-Mbiling-Cellule`` (conteneur de la cellule de l'organisation du
  compte), après avoir créé ou réveillé la cellule si besoin ; sinon 503 « Votre espace démarre ».
- ``POST /interne/backchannel-logout`` : déconnexion poussée du serveur de comptes, renvoyée à
  toutes les cellules allumées.
- ``/interne/cellules…``, ``/interne/reglages`` : pilotage par Management (jeton interne).

Configuration (variables d'environnement, posées par ``serveur/compose.yaml``) :
  MBILING_ORCH_JETON          jeton des routes /interne/* (Management)
  MBILING_ORCH_CLE            clé maîtresse (≥ 32 caractères) : chiffre les jetons des cellules
  MBILING_ORCH_BASE           fichier SQLite
  MBILING_ORCH_DOCKER         mandataire du socket Docker, ex. http://docker:2375
  MBILING_ORCH_COMPTES_INTERNE, MBILING_ORCH_EMETTEUR, MBILING_ORCH_ROYAUME   serveur de comptes
  MBILING_ORCH_ACCUEIL        organisation de la cellule d'accueil (service « cellule »), ex. org-test
  MBILING_ORCH_ACCUEIL_HOTE   nom réseau de la cellule d'accueil, ex. cellule
  MBILING_ORCH_IMAGE, MBILING_ORCH_RESEAU, MBILING_DOMAINE
  MBILING_ORCH_DONNEES_HOTE, MBILING_ORCH_DEPOT_HOTE   chemins sur l'hôte (montages des cellules)
  MBILING_ORCH_ENV_CELLULE    noms des variables transmises telles quelles aux cellules (séparés par des espaces)
  MBILING_MODELE, MBILING_IA_URL, MBILING_MODELE_SECOURS, MBILING_MODELE_VISION,
  MBILING_CLE_IA_VARIABLE, MBILING_CLE_IA, MBILING_RELAIS_JETON_INTERNE   comme installer.sh
"""
from __future__ import annotations

import base64
import hashlib
import json
import logging
import os
import re
import secrets
import threading
import time
from dataclasses import dataclass
from html import escape
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

import httpx
from cryptography.fernet import Fernet
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse, JSONResponse, Response

from ..management.keycloak import ErreurComptes, Keycloak
from .cellules import ALIAS, ConfigCellules, Parc, memoire_octets, nouvel_alias
from .. import abonnements, plans_droits
from . import accueil as premiers_pas, extensions as extensions_cellules, quotas
from .imposes import TOUTES, charger_catalogue, effectifs, initialiser, verifier
from .docker_client import Docker
from .navigateurs import NavigateursNuage
from .stockage import Stockage

journal = logging.getLogger("mbiling.orchestrateur")
ICI = Path(__file__).resolve().parent
DROITS_MANAGEMENT = ICI.parent / "management" / "droits.json"
EN_TETE = "X-Mbiling-Cellule"
COOKIES_SESSION = ("__Host-mbiling_session_at", "__Secure-mbiling_session_at", "mbiling_session_at")
# Toujours servis par la cellule d'accueil : le début et la fin d'une connexion doivent tomber dans
# la même cellule (état PKCE), et ces pages ne dépendent d'aucune organisation.
CHEMINS_ACCUEIL = re.compile(r"^/(auth/|login(/|$))")
AFFECTATIONS = ("defaut", "personnelle")


@dataclass
class Config:
    jeton: str
    cle: str
    base: Path
    docker: str
    comptes_interne: str
    emetteur: str
    royaume: str
    accueil: str
    accueil_hote: str
    cellules: ConfigCellules
    taches: bool = True

    @classmethod
    def depuis_env(cls) -> "Config":
        def lire(nom: str, defaut: str | None = None) -> str:
            valeur = os.environ.get(nom, "").strip() or (defaut or "")
            if not valeur and defaut is None:
                raise RuntimeError(f"variable {nom} manquante")
            return valeur
        transmises = lire("MBILING_ORCH_ENV_CELLULE", "").split()
        cle_ia = (lire("MBILING_CLE_IA_VARIABLE", ""), lire("MBILING_CLE_IA", ""))
        return cls(
            jeton=lire("MBILING_ORCH_JETON"), cle=lire("MBILING_ORCH_CLE"), base=Path(lire("MBILING_ORCH_BASE")),
            docker=lire("MBILING_ORCH_DOCKER"), comptes_interne=lire("MBILING_ORCH_COMPTES_INTERNE"),
            emetteur=lire("MBILING_ORCH_EMETTEUR"), royaume=lire("MBILING_ORCH_ROYAUME", "mbiling"),
            accueil=lire("MBILING_ORCH_ACCUEIL"), accueil_hote=lire("MBILING_ORCH_ACCUEIL_HOTE", "cellule"),
            cellules=ConfigCellules(
                image=lire("MBILING_ORCH_IMAGE"), reseau=lire("MBILING_ORCH_RESEAU"), domaine=lire("MBILING_DOMAINE"),
                donnees_hote=lire("MBILING_ORCH_DONNEES_HOTE"), cellules_locales=Path(lire("MBILING_ORCH_CELLULES", "/cellules")),
                depot_hote=lire("MBILING_ORCH_DEPOT_HOTE"), modele=Path(lire("MBILING_ORCH_MODELE", "/opt/mbiling-serveur/cellule")),
                sauvegardes=Path(lire("MBILING_ORCH_SAUVEGARDES", "/sauvegardes/cellules-supprimees")),
                env_communs={n: os.environ.get(n, "") for n in transmises},
                ia={"modele": lire("MBILING_MODELE", ""), "url": lire("MBILING_IA_URL", ""),
                    "secours": lire("MBILING_MODELE_SECOURS", ""), "vision": lire("MBILING_MODELE_VISION", "")},
                cle_ia=cle_ia if all(cle_ia) else None, relais_jeton=lire("MBILING_RELAIS_JETON_INTERNE", "")))


def _fernet(cle: str) -> Fernet:
    if len(cle) < 32:
        raise RuntimeError("MBILING_ORCH_CLE trop courte (32 caractères au moins)")
    derivee = HKDF(algorithm=hashes.SHA256(), length=32, salt=b"mbiling-orchestrateur", info=b"cellules").derive(cle.encode())
    return Fernet(base64.urlsafe_b64encode(derivee))


CHAMPS_PRIX = ("prix", "prix_texte", "devise", "periode")


class ComptesIndisponibles(Exception):
    """Le jeton n'a pas pu être vérifié : serveur de comptes injoignable (pas un jeton refusé)."""


def _jeton_de(request: Request) -> tuple[str | None, str | None]:
    """(JWT, organisation lue sur un ticket WebSocket) de la requête d'origine."""
    entete = request.headers.get("authorization", "")
    if entete.lower().startswith("bearer ") and entete.count(".") >= 2:
        return entete[7:].strip(), None
    for nom in COOKIES_SESSION:
        if request.cookies.get(nom):
            return request.cookies[nom], None
    requete = parse_qs(urlparse(request.headers.get("x-forwarded-uri", "/")).query)
    if requete.get("token") and requete["token"][0].count(".") == 2:
        return requete["token"][0], None
    if requete.get("ticket") and "." in requete["ticket"][0]:
        return None, requete["ticket"][0].split(".", 1)[0]
    return None, None


# Page « Votre espace démarre… » : identité du site public (fond #141317 / #F4F3F1, or, logo Mbiling qui
# tourne), thème clair ou sombre choisi sur le site. Elle s'affiche tout de suite et interroge elle-même
# la même adresse : dès que l'espace répond, elle se recharge (sans clignoter à chaque essai).
PAGE_ATTENTE = """<!doctype html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Mbiling — Votre espace démarre…</title><link rel="icon" href="/site/assets/favicon.ico">
<noscript><meta http-equiv="refresh" content="5"></noscript>
<script>try{if(localStorage.getItem("mbiling-site-theme")==="clair")document.documentElement.setAttribute("data-theme","clair")}catch(e){}</script>
<style>
:root{--fond:#141317;--texte:#ece8ee;--discret:color-mix(in srgb,var(--texte) 62%,transparent);--or:#e3ad6a;
--lueur:rgba(227,173,106,.30);--anneau:color-mix(in srgb,var(--texte) 9%,transparent);color-scheme:dark}
:root[data-theme="clair"]{--fond:#f4f3f1;--texte:#1c1a1f;--lueur:rgba(176,132,40,.20);color-scheme:light}
*{box-sizing:border-box}html,body{height:100%}
body{margin:0;display:grid;place-items:center;background:var(--fond);color:var(--texte);overflow:hidden;
font-family:"InterVariable","Inter","Segoe UI",system-ui,-apple-system,Roboto,"Helvetica Neue",Arial,sans-serif;
-webkit-font-smoothing:antialiased}
body::before{content:"";position:fixed;inset:-30%;pointer-events:none;
background:radial-gradient(40% 35% at 50% 42%,var(--lueur),transparent 70%);animation:respire 4s ease-in-out infinite}
main{position:relative;text-align:center;padding:2rem;max-width:34rem}
.logo{position:relative;width:132px;height:132px;margin:0 auto 2.2rem}
.logo img{width:100%;height:100%;border-radius:50%;animation:tourne 2.4s linear infinite;
filter:drop-shadow(0 12px 30px var(--lueur))}
.logo::after{content:"";position:absolute;inset:-14px;border-radius:50%;border:2px solid var(--anneau);
border-top-color:var(--or);animation:tourne 1.1s cubic-bezier(.5,.1,.5,.9) infinite reverse}
h1{margin:0 0 .6rem;font-size:clamp(1.5rem,4vw,2rem);font-weight:700;letter-spacing:-.02em}
p{margin:0;color:var(--discret);font-size:1.02rem;line-height:1.6}
.points{display:flex;gap:.45rem;justify-content:center;margin-top:1.6rem}
.points i{width:.5rem;height:.5rem;border-radius:50%;background:var(--or);opacity:.25;animation:point 1.2s infinite}
.points i:nth-child(2){animation-delay:.2s}.points i:nth-child(3){animation-delay:.4s}
@keyframes tourne{to{transform:rotate(360deg)}}
@keyframes respire{50%{opacity:.55}}
@keyframes point{40%{opacity:1;transform:translateY(-3px)}}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:6s!important}}
</style></head><body><main role="status" aria-live="polite">
<div class="logo"><img src="/site/assets/mbiling-320.png" alt="Mbiling" width="132" height="132"></div>
<h1>Votre espace démarre…</h1><p>@MESSAGE@</p><div class="points" aria-hidden="true"><i></i><i></i><i></i></div>
</main><script>
(function(){var essai=function(){fetch(location.href,{cache:"no-store",credentials:"include",
headers:{"Accept":"text/html","X-Mbiling-Attente":"1"}}).then(function(r){
if(r.status!==503){location.reload();}else{setTimeout(essai,2500);}}).catch(function(){setTimeout(essai,4000);});};
setTimeout(essai,2500);})();
</script></body></html>"""


def page_attente(request: Request, message: str) -> Response:
    if "text/html" in request.headers.get("accept", ""):
        return HTMLResponse(PAGE_ATTENTE.replace("@MESSAGE@", escape(message)),
                            status_code=503, headers={"Retry-After": "3", "Cache-Control": "no-store"})
    return JSONResponse({"erreur": "cellule_en_demarrage", "message": message}, status_code=503,
                        headers={"Retry-After": "3", "Cache-Control": "no-store"})


def page_bloquee(request: Request, abonnement: dict[str, Any]) -> Response:
    """Accès fermé (abonnement suspendu ou résilié) : la cellule n'est ni réveillée ni jointe."""
    message = abonnement.get("bandeau") or "L'accès à cet espace est suspendu."
    if "text/html" in request.headers.get("accept", ""):
        return HTMLResponse(
            '<!doctype html><html lang="fr"><head><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width, initial-scale=1"><title>Mbiling</title>'
            '<style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;'
            'background:#0f1115;color:#e8eaf0}main{text-align:center;max-width:36rem;padding:1rem}p{color:#9aa3b2}'
            'a{color:#8ab4ff}</style></head>'
            f'<body><main><h1>{escape(abonnements.LIBELLES.get(abonnement["etat"], "Accès fermé"))}</h1>'
            f'<p>{escape(message)}</p><p><a href="/compte/">Mon compte</a> · <a href="/auth/logout">Se déconnecter</a></p>'
            '</main></body></html>', status_code=402, headers={"Cache-Control": "no-store"})
    return JSONResponse({"erreur": "abonnement_" + abonnement["etat"], "message": message}, status_code=402,
                        headers={"Cache-Control": "no-store"})


def creer_app(config: Config | None = None, *, transport_comptes: httpx.BaseTransport | None = None,
              transport_docker: httpx.BaseTransport | None = None,
              transport_cellules: httpx.BaseTransport | None = None) -> FastAPI:
    config = config or Config.depuis_env()
    stockage = Stockage(config.base, _fernet(config.cle))
    comptes = Keycloak(interne=config.comptes_interne, royaume=config.royaume, emetteur=config.emetteur,
                       client_id="", client_secret="", api_client_id="", api_client_secret="", transport=transport_comptes)
    defauts = json.loads((ICI / "defauts.json").read_text(encoding="utf-8"))
    defauts.pop("_note", None)

    def reglages() -> dict[str, Any]:
        r = {**defauts, **stockage.reglages()}
        r["accueil"] = premiers_pas.complet(defauts["accueil"], r.get("accueil"))
        r["extensions"] = extensions_cellules.complet(defauts["extensions"], r.get("extensions"))
        r["navigateur_nuage"] = {**defauts["navigateur_nuage"], **(r.get("navigateur_nuage") or {})}
        return r

    vers_cellules = httpx.Client(timeout=5, transport=transport_cellules)
    catalogue = charger_catalogue()
    # Réglage « approbations » de la première version de 1a.9 : devenu la valeur commune du catalogue.
    if "approbations" in stockage.reglages() and "approvals.mode" not in stockage.imposes(TOUTES):
        stockage.poser_imposes(TOUTES, {"approvals.mode": stockage.reglages()["approbations"]})
    initialiser(catalogue, stockage)

    catalogue_droits = plans_droits.charger_catalogue()
    mesures: dict[str, dict[str, Any]] = {}  # alias -> bilan de consommation du mois (1b.7)

    def droits_de(alias: str) -> dict[str, Any]:
        """Droits du plan de l'organisation (ou du plan par défaut) ; vides tant que Management n'a rien poussé."""
        return stockage.droits(alias) or stockage.droits(TOUTES) or {"plan": None, "valeurs": {}}

    def droit(cle: str, alias: str) -> Any:
        """Valeur d'un droit du plan de l'organisation (sa valeur « defaut » s'il n'a pas été réglé)."""
        entree = next(e for e in catalogue_droits if e["cle"] == cle)
        try:
            return plans_droits.normaliser(entree, droits_de(alias)["valeurs"].get(cle))
        except ValueError:
            return plans_droits.normaliser(entree, None)

    def imposes_de(alias: str) -> dict[str, Any]:
        # Valeurs communes ← droits du plan ← réglages imposés propres à l'organisation (Management).
        du_plan = plans_droits.configuration(catalogue_droits, droits_de(alias)["valeurs"])
        # Premiers pas d'un nouvel espace (lot 2) : lus en direct par le routeur /api/accueil de la cellule.
        du_plan["mbiling.accueil"] = reglages()["accueil"]
        # Extensions (voix, dictée, recherche…) : installées seules, bloquées ou proposées à l'utilisateur.
        du_plan["mbiling.extensions"] = extensions_cellules.pour_cellule(
            reglages()["extensions"], droit("extensions_depart", alias), droit("extensions_permises", alias))
        if config.cellules.domaine and stockage.organisation(alias):
            # Adresse publique entrante de l'organisation (1d.4), montrée par la page Webhooks de la cellule.
            du_plan["platforms.webhook.extra.public_url"] = f"https://{config.cellules.domaine}/entrant/{alias}"
        if mesures.get(alias, {}).get("atteint"):
            # Lu par le greffon des Mains de la cellule : plus de nouvelle demande à l'IA (1b.7).
            du_plan["mbiling.quota_atteint"] = str(reglages().get("quota_message") or "Quota atteint.")
            if config.cellules.ia.get("url"):
                # 1b.5 : seule l'IA de Mbiling est coupée ; la clé de l'utilisateur continue de marcher.
                du_plan["mbiling.quota_ia"] = quotas.adresse(config.cellules.ia["url"])
        return {**effectifs(catalogue, stockage.imposes(TOUTES), {}), **du_plan,
                **effectifs(catalogue, {}, stockage.imposes(alias))}

    parc = Parc(config.cellules, stockage, Docker(config.docker, transport_docker), reglages, imposes=imposes_de,
                http=vers_cellules)
    def mesurer(maintenant: float | None = None) -> dict[str, dict[str, Any]]:
        """Consommation du mois de chaque organisation ; réécrit les réglages imposés d'une cellule
        dont le quota vient d'être atteint ou levé (nouveau mois, quota augmenté)."""
        maintenant = time.time() if maintenant is None else maintenant
        debut, par_credit = quotas.debut_mois(maintenant), int(reglages().get("jetons_par_credit", 1000))
        for org in stockage.organisations():
            alias = org["alias"]
            dossier = parc.dossier(alias)
            if not dossier.is_dir():
                continue  # cellule jamais allumée, ou cellule d'accueil (ses données sont ailleurs)
            avant = mesures.get(alias, {}).get("atteint", False)
            mesures[alias] = {**quotas.bilan(quotas.consommation(dossier, debut, config.cellules.ia.get("url")),
                                             droits_de(alias)["valeurs"].get("credits_ia_mois"), par_credit),
                              "mois": quotas.mois(maintenant), "mesure": maintenant}
            if mesures[alias]["atteint"] != avant:
                journal.info("quota de %s %s", alias, "atteint" if mesures[alias]["atteint"] else "levé")
                parc.ecrire_verrous(alias)
        for disparu in set(mesures) - {o["alias"] for o in stockage.organisations()}:
            del mesures[disparu]
        return mesures

    # La cellule d'accueil (service « cellule » de compose) est l'organisation de départ.
    stockage.ajouter_organisation(config.accueil, "Organisation de test", config.accueil_hote, geree=False, jeton=None)
    parc.ecrire_tous_verrous()  # réglages imposés (1a.9) à jour, cellule d'accueil comprise
    identites: dict[str, tuple[str, str, float]] = {}  # empreinte du jeton -> (sub, nom, lu le)

    app = FastAPI(title="Mbiling Orchestrateur", docs_url=None, redoc_url=None, openapi_url=None)
    app.state.parc = parc
    navigateurs = NavigateursNuage(parc.docker, reglages, Parc.reseau_de)
    app.state.navigateurs = navigateurs
    app.state.stockage = stockage

    def identite_stricte(jeton: str) -> tuple[str, str] | None:
        empreinte = hashlib.sha256(jeton.encode()).hexdigest()
        connu = identites.get(empreinte)
        if connu and time.time() - connu[2] < 300:
            return connu[0], connu[1]
        try:
            contenu = comptes.verifier(jeton, audience=None, expiration=False)
        except ErreurComptes as erreur:
            journal.info("jeton non reconnu pour l'aiguillage : %s", erreur)
            return None
        except httpx.HTTPError as erreur:
            # Serveur de comptes lent ou injoignable : on ne sait pas QUI c'est. Surtout ne pas
            # l'envoyer à la cellule d'accueil (elle accepterait ce jeton valide et montrerait
            # l'espace d'une autre organisation) : l'appelant fait patienter et réessayer.
            journal.warning("clés du serveur de comptes illisibles pour l'aiguillage : %s", erreur)
            raise ComptesIndisponibles() from erreur
        if len(identites) > 5000:
            identites.clear()
        nom = str(contenu.get("name") or contenu.get("email") or contenu.get("preferred_username") or "")
        roles = (contenu.get("realm_access") or {}).get("roles") or []
        identites[empreinte] = (str(contenu["sub"]), nom, time.time(), frozenset(map(str, roles)))
        return str(contenu["sub"]), nom

    def identite(jeton: str) -> tuple[str, str] | None:
        try:
            return identite_stricte(jeton)
        except ComptesIndisponibles:
            return None

    def acces_management(jeton: str) -> bool:
        """Le compte a un rôle de Management : Mbiling Web lui montre le lien vers la console."""
        connu = identites.get(hashlib.sha256(jeton.encode()).hexdigest())
        return bool(connu) and bool(roles_mbiling_web() & connu[3])

    def roles_mbiling_web() -> frozenset[str]:
        """Rôles de Management qui voient la console dans Mbiling Web (« dans_mbiling_web », droits.json)."""
        roles = json.loads(DROITS_MANAGEMENT.read_text(encoding="utf-8"))["roles"]
        return frozenset(nom for nom, role in roles.items() if role.get("dans_mbiling_web"))

    verrou_affectation = threading.Lock()

    def organisation_pour(sub: str, nom: str) -> str:
        with verrou_affectation:
            alias = stockage.organisation_de(sub)
            if alias and stockage.organisation(alias):
                return alias
            r = reglages()
            if r.get("affectation") == "personnelle":
                alias = nouvel_alias()
                stockage.ajouter_organisation(alias, f"Espace de {nom or 'compte'}"[:120], Parc.conteneur(alias),
                                              geree=True, jeton=secrets.token_urlsafe(32))
                journal.info("nouvelle organisation %s pour %s", alias, sub)
            else:
                alias = r.get("organisation_defaut") or config.accueil
                if stockage.organisation(alias) is None:
                    alias = config.accueil
            stockage.rattacher(sub, alias, nom)
            return alias

    def hote(alias: str) -> str:
        org = stockage.organisation(alias)
        return org["conteneur"] if org else config.accueil_hote

    @app.get("/sante")
    def sante() -> Response:
        return Response("ok", media_type="text/plain")

    @app.get("/aiguiller")
    def aiguiller(request: Request) -> Response:
        chemin = urlparse(request.headers.get("x-forwarded-uri", "/")).path
        accueil = Response(status_code=200, headers={EN_TETE: config.accueil_hote})
        if CHEMINS_ACCUEIL.match(chemin):
            return accueil
        jeton, org_ticket = _jeton_de(request)
        alias = None
        if jeton:
            try:
                qui = identite_stricte(jeton)
            except ComptesIndisponibles:
                return page_attente(request, "Cela prend quelques secondes. La page se recharge toute seule.")
            if qui is not None:
                alias = organisation_pour(*qui)
        elif org_ticket and ALIAS.match(org_ticket) and stockage.organisation(org_ticket):
            alias = org_ticket
        if alias is not None:
            ab = stockage.abonnement(alias)
            if ab and ab["etat"] in abonnements.BLOQUES:
                return page_bloquee(request, ab)
        if alias is None or alias == config.accueil:
            if alias:
                parc.noter_activite(alias)
            return accueil
        parc.noter_activite(alias)
        attente = float(reglages().get("demarrage_secondes", 40))
        if "text/html" in request.headers.get("accept", ""):
            # Une page : la page d'attente s'affiche vite et réessaie seule, au lieu d'un écran
            # blanc de « demarrage_secondes » à chaque essai.
            attente = min(attente, 3.0)
        try:
            pret = parc.assurer(alias, attente)
        except KeyError:
            return accueil
        if not pret:
            erreur = parc.derniere_erreur(alias)
            if erreur:
                return page_attente(request, "Le démarrage a rencontré un problème ; l'équipe Mbiling est prévenue. "
                                             "Nouvel essai automatique…")
            return page_attente(request, "Cela prend quelques secondes. La page se recharge toute seule.")
        return Response(status_code=200, headers={EN_TETE: hote(alias)})

    @app.get("/aiguiller-entrant")
    def aiguiller_entrant(request: Request) -> Response:
        """Appels entrants (1d.4) : ``/entrant/<alias>/…`` (préfixe /entrant déjà retiré par la passerelle)
        vont au récepteur de webhooks de la cellule de cette organisation, réveillée au besoin. Chaque
        webhook y vérifie sa propre signature ; ici, seulement l'organisation et son abonnement."""
        chemin = urlparse(request.headers.get("x-forwarded-uri", "/")).path
        alias = chemin.removeprefix("/entrant").lstrip("/").split("/", 1)[0]
        if not ALIAS.match(alias) or stockage.organisation(alias) is None:
            return Response(status_code=404)
        ab = stockage.abonnement(alias)
        if ab and ab["etat"] in abonnements.BLOQUES:
            return JSONResponse({"erreur": f"abonnement_{ab['etat']}"}, status_code=402)
        if alias != config.accueil:
            parc.noter_activite(alias)
            try:
                if not parc.assurer(alias, float(reglages().get("demarrage_secondes", 40))):
                    return Response(status_code=503, headers={"Retry-After": "30"})
            except KeyError:
                return Response(status_code=404)
        return Response(status_code=200, headers={EN_TETE: hote(alias)})

    @app.get("/mbiling/abonnement")
    def etat_abonnement(request: Request) -> Response:
        """État d'abonnement de l'organisation du compte connecté, pour le bandeau de Mbiling Web."""
        jeton, _ = _jeton_de(request)
        qui = identite(jeton) if jeton else None
        if qui is None:
            return JSONResponse({"erreur": "non connecté"}, status_code=401, headers={"Cache-Control": "no-store"})
        alias = organisation_pour(*qui)
        ab = stockage.abonnement(alias) or {"etat": "actif", "echeance": None, "bandeau": ""}
        return JSONResponse({**ab, "libelle": abonnements.LIBELLES.get(ab["etat"], ab["etat"]),
                             "bloque": ab["etat"] in abonnements.BLOQUES}, headers={"Cache-Control": "no-store"})

    @app.get("/mbiling/consommation")
    def ma_consommation(request: Request) -> Response:
        """Crédits d'IA du mois de l'organisation du compte connecté, pour le Centre de contrôle."""
        jeton, _ = _jeton_de(request)
        qui = identite(jeton) if jeton else None
        if qui is None:
            return JSONResponse({"erreur": "non connecté"}, status_code=401, headers={"Cache-Control": "no-store"})
        m = mesures.get(organisation_pour(*qui)) or {}
        return JSONResponse({"credits": m.get("credits", 0), "quota": m.get("quota"), "pourcent": m.get("pourcent"),
                             "atteint": bool(m.get("atteint")), "mois": m.get("mois")},
                            headers={"Cache-Control": "no-store"})

    @app.get("/mbiling/compte")
    def mon_compte(request: Request) -> Response:
        """Paramètres du compte de Mbiling Web : organisation, plan et ses droits, abonnement, crédits du mois.
        Seulement ce qui concerne l'organisation du compte connecté."""
        jeton, _ = _jeton_de(request)
        qui = identite(jeton) if jeton else None
        if qui is None:
            return JSONResponse({"erreur": "non connecté"}, status_code=401, headers={"Cache-Control": "no-store"})
        alias = organisation_pour(*qui)
        org = stockage.organisation(alias) or {"nom": ""}
        d = droits_de(alias)
        presentation = stockage.presentation(d["plan"]) if d["plan"] else None
        ab = stockage.abonnement(alias) or {"etat": "actif", "echeance": None, "bandeau": ""}
        m = mesures.get(alias) or {}
        droits = []
        for e in catalogue_droits:
            if not e.get("site", True):
                continue  # droit technique (extensions…) : pas montré dans « Mon compte »
            try:
                valeur = plans_droits.normaliser(e, d["valeurs"].get(e["cle"]))
            except ValueError:
                valeur = None
            droits.append({"cle": e["cle"], "libelle": e.get("libelle_site") or e["libelle"], "type": e["type"],
                           "unite": e.get("unite", ""), "valeur": valeur})
        return JSONResponse({
            "nom": qui[1],
            "management": acces_management(jeton),
            "organisation": {"nom": org["nom"], "membres": len(stockage.membres(alias))},
            "plan": ({"id": d["plan"], "libelle": (presentation or {}).get("libelle") or d["plan"],
                      **(presentation or {}).get("commercial", {})} if d["plan"] else None),
            "droits": droits,
            "abonnement": {"etat": ab["etat"], "libelle": abonnements.LIBELLES.get(ab["etat"], ab["etat"]),
                           "echeance": ab["echeance"], "bloque": ab["etat"] in abonnements.BLOQUES},
            "consommation": {"credits": m.get("credits", 0), "quota": m.get("quota"), "pourcent": m.get("pourcent"),
                             "atteint": bool(m.get("atteint")), "mois": m.get("mois")},
        }, headers={"Cache-Control": "no-store"})

    @app.post("/mbiling/organisation")
    async def renommer_mon_organisation(request: Request) -> Response:
        """Premiers pas (lot 2) : le compte connecté nomme son organisation. Appel du navigateur de la
        page /accueil ; JSON exigé et même origine (pas de formulaire d'un autre site)."""
        sans_cache = {"Cache-Control": "no-store"}
        jeton, _ = _jeton_de(request)
        qui = identite(jeton) if jeton else None
        if qui is None:
            return JSONResponse({"erreur": "non connecté"}, status_code=401, headers=sans_cache)
        origine = request.headers.get("origin")
        hote_vu = request.headers.get("x-forwarded-host") or request.headers.get("host") or ""
        if (not request.headers.get("content-type", "").startswith("application/json")
                or (origine and urlparse(origine).netloc != hote_vu)):
            return JSONResponse({"erreur": "requête refusée"}, status_code=403, headers=sans_cache)
        try:
            corps = await request.json()
        except ValueError:
            corps = None
        nom = premiers_pas.nom_organisation(corps.get("nom") if isinstance(corps, dict) else None)
        if nom is None:
            return JSONResponse({"erreur": "Le nom doit faire entre 2 et 60 caractères."}, status_code=400,
                                headers=sans_cache)
        alias = organisation_pour(*qui)
        stockage.marquer(alias, nom=nom)
        journal.info("organisation %s renommée par son membre", alias)
        return JSONResponse({"nom": nom}, headers=sans_cache)

    @app.post("/interne/backchannel-logout")
    async def deconnexion_poussee(request: Request) -> Response:
        """Le serveur de comptes prévient d'une déconnexion : toutes les cellules allumées l'apprennent."""
        corps = await request.body()
        cibles = [o["conteneur"] for o in stockage.organisations() if parc.etat(o) == "active"]
        reussies = 0
        for conteneur in cibles:
            try:
                rep = vers_cellules.post(f"http://{conteneur}:{config.cellules.port}/auth/backchannel-logout", content=corps,
                                         headers={"Content-Type": request.headers.get("content-type",
                                                                                      "application/x-www-form-urlencoded")})
                reussies += rep.status_code < 300
            except httpx.HTTPError as erreur:
                journal.warning("déconnexion poussée non transmise à %s : %s", conteneur, erreur)
        return Response(status_code=200 if reussies or not cibles else 502)

    # --- Pilotage par Management -------------------------------------------------------------------

    def autorise(request: Request) -> bool:
        return secrets.compare_digest(request.headers.get("authorization", ""), f"Bearer {config.jeton}")

    def refus() -> Response:
        return JSONResponse({"erreur": "non autorisé"}, status_code=401)

    # --- Navigateur du nuage (mode hybride de l'écran de l'agent) ------------------------------------

    @app.post("/interne/navigateur-nuage/{alias}")
    def navigateur_nuage(alias: str, request: Request) -> Response:
        """Le Relais n'a aucun PC relié pour cette organisation : allume son navigateur du nuage si son
        plan le permet (droit « navigateur_nuage ») et rend son adresse. Jeton : celui du Relais."""
        attendu = f"Bearer {config.cellules.relais_jeton}"
        if not config.cellules.relais_jeton or not secrets.compare_digest(request.headers.get("authorization", ""), attendu):
            return refus()
        if stockage.organisation(alias) is None:
            return JSONResponse({"erreur": "organisation inconnue"}, status_code=404)
        if not droit("navigateur_nuage", alias):
            return JSONResponse({"permis": False}, status_code=403)
        if not navigateurs.reglages().get("image"):
            return JSONResponse({"erreur": "navigateur du nuage non configuré (Management → Cellules)"}, status_code=503)
        try:
            return JSONResponse({"permis": True, "adresse": navigateurs.assurer(alias)})
        except Exception as erreur:  # noqa: BLE001 — rendu au Relais, qui répond 503 à l'agent
            journal.exception("navigateur du nuage de %s", alias)
            return JSONResponse({"erreur": str(erreur)[:300]}, status_code=502)

    @app.get("/interne/cellules")
    def lister(request: Request) -> Response:
        if not autorise(request):
            return refus()
        lignes = []
        for org in stockage.organisations():
            lignes.append({**org, "accueil": not org["geree"], "etat": parc.etat(org), "activite": parc.activite(org["alias"]),
                           "erreur": parc.derniere_erreur(org["alias"]), "membres_liste": stockage.membres(org["alias"]),
                           "plan": droits_de(org["alias"])["plan"], "plan_propre": stockage.droits(org["alias"]) is not None,
                           "abonnement": stockage.abonnement(org["alias"])})
        return JSONResponse({"cellules": lignes, "reglages": reglages()})

    @app.get("/interne/consommation")
    def consommation(request: Request) -> Response:
        if not autorise(request):
            return refus()
        return JSONResponse({"organisations": mesurer(), "reglages": reglages()})

    @app.post("/interne/cellules/{alias}/{action}")
    async def agir(alias: str, action: str, request: Request) -> Response:
        if not autorise(request):
            return refus()
        org = stockage.organisation(alias)
        if org is None:
            return JSONResponse({"erreur": "organisation inconnue"}, status_code=404)
        try:
            if action == "reveiller":
                parc.reveiller(alias)
            elif action == "endormir":
                parc.endormir(alias)
            elif action == "supprimer":
                archive = parc.supprimer(alias)
                navigateurs.supprimer(alias)
                return JSONResponse({"archive": str(archive) if archive else None})
            elif action == "toujours":
                corps = await request.json()
                stockage.marquer(alias, toujours_active=int(bool(corps.get("active"))))
            else:
                return JSONResponse({"erreur": "action inconnue"}, status_code=404)
        except ValueError as erreur:
            return JSONResponse({"erreur": str(erreur)}, status_code=409)
        except Exception as erreur:  # noqa: BLE001 — rendu à Management, qui l'affiche
            journal.exception("action %s sur %s", action, alias)
            return JSONResponse({"erreur": str(erreur)[:300]}, status_code=502)
        return JSONResponse({"ok": True})

    @app.post("/interne/organisations")
    async def creer_organisation(request: Request) -> Response:
        """Management crée une organisation ; sa cellule naît à son premier réveil."""
        if not autorise(request):
            return refus()
        nom = str((await request.json()).get("nom", "")).strip()[:120]
        if not nom:
            return JSONResponse({"erreur": "nom manquant"}, status_code=400)
        with verrou_affectation:
            alias = nouvel_alias()
            stockage.ajouter_organisation(alias, nom, Parc.conteneur(alias), geree=True, jeton=secrets.token_urlsafe(32))
        journal.info("organisation %s créée par Management", alias)
        return JSONResponse({"alias": alias, "nom": nom})

    @app.post("/interne/membres")
    async def rattacher(request: Request) -> Response:
        """Rattache un compte à une organisation existante (ex. faire entrer quelqu'un dans un espace)."""
        if not autorise(request):
            return refus()
        corps = await request.json()
        sub, alias = str(corps.get("sub", "")).strip(), str(corps.get("organisation", "")).strip()
        if not sub or stockage.organisation(alias) is None:
            return JSONResponse({"erreur": "compte ou organisation inconnu"}, status_code=400)
        droits = droits_de(alias)
        plafond = droits["valeurs"].get("utilisateurs_max")
        deja = {m["sub"] for m in stockage.membres(alias)}
        if plafond is not None and sub not in deja and len(deja) >= int(plafond):
            return JSONResponse({"erreur": f"L'organisation a déjà {len(deja)} membre(s) : c'est le maximum de son "
                                          f"plan ({droits['plan']}). Changez de plan pour en ajouter."}, status_code=409)
        stockage.rattacher(sub, alias, str(corps.get("nom", ""))[:120])
        return JSONResponse({"ok": True})

    @app.get("/interne/reglages")
    def lire_reglages(request: Request) -> Response:
        return JSONResponse(reglages()) if autorise(request) else refus()

    @app.put("/interne/reglages")
    async def poser_reglages(request: Request) -> Response:
        if not autorise(request):
            return refus()
        corps = await request.json()
        if "accueil" in corps:
            corps["accueil"] = premiers_pas.complet(defauts["accueil"], corps["accueil"])
        if "extensions" in corps:
            corps["extensions"] = extensions_cellules.complet(defauts["extensions"], corps["extensions"])
        erreurs = verifier_reglages(corps, stockage)
        if erreurs:
            return JSONResponse({"erreurs": erreurs}, status_code=400)
        stockage.poser_reglages({k: corps[k] for k in defauts if k in corps})
        if "accueil" in corps or "extensions" in corps:
            parc.ecrire_tous_verrous()  # les cellules, même allumées, relisent leur couche imposée
        return JSONResponse(reglages())

    # Plan de configuration (1a.6) : portée « toutes » ou l'alias d'une organisation.
    def portee_de(nom: str) -> str | None:
        return TOUTES if nom == "toutes" else (nom if stockage.organisation(nom) else None)

    def etat_imposes(portee: str) -> dict[str, Any]:
        return {"catalogue": catalogue, "communs": stockage.imposes(TOUTES),
                "valeurs": stockage.imposes(portee),
                "effectifs": imposes_de(portee) if portee != TOUTES else stockage.imposes(TOUTES)}

    @app.put("/interne/droits/{nom}")
    async def poser_droits(nom: str, request: Request) -> Response:
        """Management pousse le plan d'une organisation (« toutes » : le plan par défaut) et ses droits."""
        if not autorise(request):
            return refus()
        portee = portee_de(nom)
        if portee is None:
            return JSONResponse({"erreur": "organisation inconnue"}, status_code=404)
        corps = await request.json()
        plan = str(corps.get("plan", "")).strip()
        valeurs, erreurs = plans_droits.verifier(catalogue_droits, corps.get("droits") or {})
        if not plan:
            erreurs.append("plan manquant")
        if erreurs:
            return JSONResponse({"erreurs": erreurs}, status_code=400)
        stockage.poser_droits(portee, plan, valeurs)
        if corps.get("libelle"):
            # Ce que voit le client de ce plan (Paramètres du compte de Mbiling Web) : nom et prix seulement.
            commercial = corps.get("commercial") if isinstance(corps.get("commercial"), dict) else {}
            stockage.poser_presentation(plan, str(corps["libelle"])[:60],
                                        {k: commercial[k] for k in CHAMPS_PRIX if k in commercial})
        if portee == TOUTES:
            parc.ecrire_tous_verrous()
        else:
            parc.ecrire_verrous(portee)
        return JSONResponse({"plan": plan, "droits": valeurs})

    @app.delete("/interne/droits/{nom}")
    def retirer_droits(nom: str, request: Request) -> Response:
        """L'organisation revient au plan par défaut."""
        if not autorise(request):
            return refus()
        if nom == "toutes" or stockage.organisation(nom) is None:
            return JSONResponse({"erreur": "organisation inconnue"}, status_code=404)
        stockage.supprimer_droits(nom)
        parc.ecrire_verrous(nom)
        return JSONResponse({"ok": True})

    @app.put("/interne/abonnement/{alias}")
    async def poser_abonnement(alias: str, request: Request) -> Response:
        """Management pousse l'état d'abonnement d'une organisation et le texte de son bandeau (1b.2)."""
        if not autorise(request):
            return refus()
        if stockage.organisation(alias) is None:
            return JSONResponse({"erreur": "organisation inconnue"}, status_code=404)
        corps = await request.json()
        etat, echeance = corps.get("etat"), corps.get("echeance")
        if etat not in abonnements.ETATS:
            return JSONResponse({"erreurs": ["état inconnu"]}, status_code=400)
        try:
            echeance = None if echeance in (None, "") else float(echeance)
        except (TypeError, ValueError):
            return JSONResponse({"erreurs": ["échéance invalide"]}, status_code=400)
        stockage.poser_abonnement(alias, etat, echeance, str(corps.get("bandeau") or "")[:500])
        if etat in abonnements.BLOQUES:
            try:
                parc.endormir(alias)  # plus d'accès : inutile de garder la cellule allumée
            except Exception:  # noqa: BLE001 — l'accès est déjà fermé par l'aiguillage
                journal.info("cellule %s non endormie après blocage", alias)
        return JSONResponse(stockage.abonnement(alias))

    @app.get("/interne/imposes/{nom}")
    def lire_imposes(nom: str, request: Request) -> Response:
        if not autorise(request):
            return refus()
        portee = portee_de(nom)
        if portee is None:
            return JSONResponse({"erreur": "organisation inconnue"}, status_code=404)
        return JSONResponse(etat_imposes(portee))

    @app.put("/interne/imposes/{nom}")
    async def poser_imposes(nom: str, request: Request) -> Response:
        if not autorise(request):
            return refus()
        portee = portee_de(nom)
        if portee is None:
            return JSONResponse({"erreur": "organisation inconnue"}, status_code=404)
        propres, erreurs = verifier(catalogue, portee, await request.json())
        if erreurs:
            return JSONResponse({"erreurs": erreurs}, status_code=400)
        stockage.poser_imposes(portee, propres)
        # Appliqué tout de suite, même aux cellules allumées (elles relisent le fichier).
        if portee == TOUTES:
            parc.ecrire_tous_verrous()
        else:
            parc.ecrire_verrous(portee)
        return JSONResponse(etat_imposes(portee))

    if config.taches:
        def boucle() -> None:
            while True:
                try:
                    parc.cloisonner_tous()  # 1e.2 : chaque cellule sur son réseau, services reliés
                except Exception:  # noqa: BLE001
                    journal.exception("cloisonnement des cellules en échec")
                time.sleep(float(reglages().get("intervalle_secondes", 60)))
                try:
                    endormies = parc.veiller()
                    if endormies:
                        journal.info("mises en veille : %s", ", ".join(endormies))
                except Exception:  # noqa: BLE001 — la veille ne doit jamais arrêter le service
                    journal.exception("veille des cellules en échec")
                try:
                    arretes = navigateurs.veiller()
                    if arretes:
                        journal.info("navigateurs du nuage arrêtés : %s", ", ".join(arretes))
                except Exception:  # noqa: BLE001
                    journal.exception("veille des navigateurs du nuage en échec")
                try:
                    mesurer()
                except Exception:  # noqa: BLE001 — idem pour la mesure des quotas
                    journal.exception("mesure des quotas en échec")
        threading.Thread(target=boucle, name="orchestrateur-veille", daemon=True).start()

    return app


_ID_MESSAGERIE = re.compile(r"[a-z0-9_]{1,40}")
_NOM_AGENT = re.compile(r"[a-z0-9][a-z0-9_-]{0,31}")
_BORNES = {"veille_minutes": (5, 1440), "cellules_actives_max": (1, 50), "demarrage_secondes": (5, 120),
           "intervalle_secondes": (15, 600), "jetons_par_credit": (1, 10_000_000)}


def verifier_navigateur_nuage(n: Any) -> list[str]:
    """Réglages du navigateur du nuage (Management → Cellules)."""
    if not isinstance(n, dict):
        return ["« navigateur du nuage » : réglages attendus (image, port, mémoire, cpu, veille)."]
    erreurs = []
    if "image" in n and (not isinstance(n["image"], str) or not re.fullmatch(r"[\w./:@-]{1,200}", n["image"])):
        erreurs.append("« navigateur du nuage » : nom d'image Docker invalide.")
    if "commande" in n and (not isinstance(n["commande"], list) or not all(isinstance(c, str) for c in n["commande"])):
        erreurs.append("« navigateur du nuage » : la commande est une liste de mots.")
    bornes = {"port": (1, 65535), "veille_minutes": (1, 1440)}
    for cle, (bas, haut) in bornes.items():
        if cle in n:
            try:
                if not bas <= int(n[cle]) <= haut:
                    raise ValueError
            except (TypeError, ValueError):
                erreurs.append(f"« navigateur du nuage » : « {cle.replace('_', ' ')} » entre {bas} et {haut}.")
    for cle in ("memoire", "memoire_partagee"):
        if cle in n:
            try:
                if not 64 * 1024 ** 2 <= memoire_octets(str(n[cle])) <= 4 * 1024 ** 3:
                    raise ValueError
            except ValueError:
                erreurs.append(f"« navigateur du nuage » : « {cle.replace('_', ' ')} » entre 64m et 4g.")
    if "cpu" in n:
        try:
            if not 0.1 <= float(n["cpu"]) <= 4:
                raise ValueError
        except (TypeError, ValueError):
            erreurs.append("« navigateur du nuage » : « cpu » entre 0.1 et 4.")
    return erreurs


def verifier_reglages(corps: dict[str, Any], stockage: Stockage) -> list[str]:
    erreurs = []
    for cle, (bas, haut) in _BORNES.items():
        if cle in corps:
            try:
                if not bas <= int(corps[cle]) <= haut:
                    raise ValueError
            except (TypeError, ValueError):
                erreurs.append(f"« {cle.replace('_', ' ')} » doit être un nombre entre {bas} et {haut}.")
    if "memoire" in corps:
        try:
            if not 256 * 1024 ** 2 <= memoire_octets(corps["memoire"]) <= 8 * 1024 ** 3:
                raise ValueError
        except ValueError:
            erreurs.append("« mémoire » doit être entre 256m et 8g (ex. 1g, 768m).")
    if "cpu" in corps:
        try:
            if not 0.25 <= float(corps["cpu"]) <= 4:
                raise ValueError
        except (TypeError, ValueError):
            erreurs.append("« CPU » doit être entre 0.25 et 4.")
    if "navigateur_nuage" in corps:
        erreurs += verifier_navigateur_nuage(corps["navigateur_nuage"])
    if "affectation" in corps and corps["affectation"] not in AFFECTATIONS:
        erreurs.append("« affectation » doit valoir « defaut » ou « personnelle ».")
    if "organisation_defaut" in corps and stockage.organisation(str(corps["organisation_defaut"])) is None:
        erreurs.append("« organisation par défaut » : organisation inconnue.")
    if "agents_depart" in corps:
        agents = corps["agents_depart"]
        if not isinstance(agents, list) or len(agents) > 20 or len(set(agents)) != len(agents) or not all(
                isinstance(a, str) and _NOM_AGENT.fullmatch(a) and a != "default" for a in agents):
            erreurs.append("« agents de départ » : jusqu'à 20 noms différents, en minuscules, chiffres, - ou _ "
                           "(32 caractères au plus, pas « default »).")
    if "messageries_masquees" in corps:
        masquees = corps["messageries_masquees"]
        if not isinstance(masquees, list) or not all(isinstance(m, str) and _ID_MESSAGERIE.fullmatch(m) for m in masquees):
            erreurs.append("« messageries masquées » : identifiants de messageries (minuscules, chiffres, _), séparés par des espaces.")
    if "demarrer_passerelle" in corps and not isinstance(corps["demarrer_passerelle"], bool):
        erreurs.append("« démarrer la passerelle » doit être oui ou non.")
    if "disque" in corps:
        try:
            if not 256 * 1024 ** 2 <= memoire_octets(corps["disque"]) <= 2 * 1024 ** 4:
                raise ValueError
        except ValueError:
            erreurs.append("« disque » doit être entre 256m et 2048g (ex. 10g).")
    if "quota_message" in corps and not 1 <= len(str(corps["quota_message"]).strip()) <= 500:
        erreurs.append("« message de quota atteint » : entre 1 et 500 caractères.")
    if "accueil" in corps:
        erreurs.extend(premiers_pas.verifier(corps["accueil"]))
    if "extensions" in corps:
        erreurs.extend(extensions_cellules.verifier(corps["extensions"]))
    return erreurs
