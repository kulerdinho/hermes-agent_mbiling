"""Écran « Site public » de Management et données publiques du site (/site/donnees.json).

Le site public (dossier ``site/`` du dépôt, servi par la passerelle) ne contient aucune valeur
commerciale : il lit ici les offres visibles (écran Plans, partie « Sur le site public »), le
catalogue des droits, les liens de téléchargement, le contact et les réseaux (cet écran), et si
l'inscription libre est ouverte (écran Sécurité). Tout se règle dans Management, sans développeur.
"""
from __future__ import annotations

import re
from typing import Any, Callable

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response

from .. import plans_droits
from .stockage import Stockage

P = "/management"
CLE_SITE = "site_public"
CLE_PLANS = "plans"
_EMAIL = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,}$")
_DEVISE = re.compile(r"^[A-Z]{3}$")
# Systèmes de la page « Télécharger » : (clé, nom affiché, application). Un lien vide affiche
# « Bientôt disponible » pour ce système.
PLATEFORMES = (
    ("windows", "Windows", "Mbiling Desktop"),
    ("mac", "Mac", "Mbiling Desktop"),
    ("linux", "Linux", "Mbiling Desktop"),
    ("android", "Android", "Mbiling Mobile"),
    ("iphone", "iPhone", "Mbiling Mobile"),
)
# Second fichier d'un système : (clé du champ, libellé).
SECONDS_LIENS = {
    "mac": ("mac_intel_url", "Mac — lien pour les Mac à puce Intel (le premier lien : puce Apple)"),
    "linux": ("linux_deb_url", "Linux — lien du paquet .deb pour Ubuntu, Debian (le premier : AppImage)"),
}


def _champs_plateformes() -> dict[str, tuple[str, int, str]]:
    champs: dict[str, tuple[str, int, str]] = {}
    for cle, nom, appli in PLATEFORMES:
        champs[f"{cle}_url"] = (f"{nom} — lien de téléchargement de {appli}", 500, "lien")
        if cle in SECONDS_LIENS:
            second, libelle = SECONDS_LIENS[cle]
            champs[second] = (libelle, 500, "lien")
        champs[f"{cle}_version"] = (f"{nom} — version proposée", 40, "texte")
        champs[f"{cle}_taille"] = (f"{nom} — taille du fichier", 40, "texte")
        champs[f"{cle}_systeme"] = (f"{nom} — systèmes pris en charge", 80, "texte")
        champs[f"{cle}_note"] = (f"{nom} — remarque d'installation (ex. avertissement à la première ouverture)", 240, "texte")
    return champs


CHAMPS_SITE = {
    # clé : (libellé, longueur max, sorte) ; sorte : texte, lien (https:// ou /…), email, reseaux
    "contact_email": ("Adresse de contact", 254, "email"),
    "lien_connexion": ("Lien de « Se connecter » (ouvert dans la fenêtre de connexion du site)", 300, "lien"),
    "lien_commencer": ("Lien des boutons « Commencer » (vide : la fenêtre d'inscription de Mbiling)", 300, "lien"),
    **_champs_plateformes(),
    "commande_cli": ("Commande d'installation de Mbiling CLI", 300, "texte"),
    "reseaux": ("Réseaux sociaux (une ligne par réseau : Nom | https://…)", 2000, "reseaux"),
}
CHAMPS_COMMERCIAUX = ("visible", "ordre", "prix", "prix_texte", "devise", "periode", "accroche", "points", "vedette",
                      "ruban", "bouton")


def _lien_valide(v: str) -> bool:
    return v.startswith("https://") or (v.startswith("/") and not v.startswith("//"))


def lire_reseaux(texte: str) -> tuple[list[dict[str, str]], list[str]]:
    reseaux, erreurs = [], []
    for ligne in texte.splitlines():
        if not ligne.strip():
            continue
        nom, _, url = (p.strip() for p in ligne.partition("|"))
        if not nom or not url.startswith("https://"):
            erreurs.append(f"Réseau « {ligne.strip()[:60]} » : écrivez « Nom | https://… ».")
            continue
        reseaux.append({"nom": nom[:40], "url": url[:300]})
    return reseaux[:12], erreurs


def verifier_site(formulaire: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    """Valide les réglages de l'écran ; renvoie (réglages propres, erreurs)."""
    propres: dict[str, Any] = {}
    erreurs: list[str] = []
    for cle, (libelle, longueur, sorte) in CHAMPS_SITE.items():
        v = str(formulaire.get(cle, "") or "").strip()
        if len(v) > longueur:
            erreurs.append(f"« {libelle} » : {longueur} caractères au plus.")
            continue
        if sorte == "reseaux":
            propres[cle], erreurs_reseaux = lire_reseaux(v)
            erreurs += erreurs_reseaux
            continue
        if v and sorte == "email" and not _EMAIL.fullmatch(v):
            erreurs.append(f"« {libelle} » : adresse email invalide.")
        if v and sorte == "lien" and not _lien_valide(v):
            erreurs.append(f"« {libelle} » : commencez par https:// (ou / pour une page de ce site).")
        propres[cle] = v
    return propres, erreurs


def verifier_commercial(formulaire: dict[str, Any], devise_defaut: str) -> tuple[dict[str, Any], list[str]]:
    """Partie « Sur le site public » d'un plan (champs ``c:…`` du formulaire de l'écran Plans)."""
    c = {k: str(formulaire.get(f"c:{k}", "") or "").strip() for k in CHAMPS_COMMERCIAUX}
    erreurs: list[str] = []
    propre: dict[str, Any] = {"visible": c["visible"] == "oui", "vedette": c["vedette"] == "oui"}
    try:
        propre["ordre"] = int(c["ordre"] or 0)
    except ValueError:
        erreurs.append("Site public : l'ordre d'affichage est un nombre.")
    if c["prix"]:
        try:
            prix = float(c["prix"].replace(" ", "").replace(",", "."))
            if prix < 0:
                raise ValueError
            propre["prix"] = int(prix) if prix.is_integer() else prix
        except ValueError:
            erreurs.append("Site public : le prix est un nombre positif (vide : « Sur demande »).")
    else:
        propre["prix"] = None
    devise = (c["devise"] or devise_defaut).upper()
    if not _DEVISE.fullmatch(devise):
        erreurs.append("Site public : la devise est un code de 3 lettres (ex. XOF, EUR, USD).")
    propre["devise"] = devise
    for cle, longueur in (("prix_texte", 40), ("periode", 30), ("accroche", 160), ("ruban", 30), ("bouton", 30)):
        if len(c[cle]) > longueur:
            erreurs.append(f"Site public : « {cle} » fait {longueur} caractères au plus.")
        propre[cle] = c[cle][:longueur]
    points = [ligne.strip()[:120] for ligne in c["points"].splitlines() if ligne.strip()]
    if len(points) > 12:
        erreurs.append("Site public : 12 points au plus.")
    propre["points"] = points[:12]
    return propre, erreurs


def donnees_publiques(plans: dict[str, Any], catalogue: list[dict[str, Any]], site: dict[str, Any],
                      inscription_ouverte: bool, landing: dict[str, Any] | None = None) -> dict[str, Any]:
    """Ce que lit le site public : rien d'autre ne sort (pas les plans masqués, pas les organisations)."""
    visibles = [(pid, p) for pid, p in plans.get("plans", {}).items() if (p.get("commercial") or {}).get("visible")]
    visibles.sort(key=lambda e: ((e[1].get("commercial") or {}).get("ordre", 0), e[1].get("libelle", "")))
    catalogue = [e for e in catalogue if e.get("site", True)]  # droits techniques (extensions…) : pas sur le site
    return {
        "plans": [{"id": pid, "libelle": p.get("libelle", pid),
                   "droits": {e["cle"]: plans_droits.normaliser(e, p.get("droits", {}).get(e["cle"])) for e in catalogue},
                   "commercial": {k: v for k, v in (p.get("commercial") or {}).items() if k != "visible"}}
                  for pid, p in visibles],
        "catalogue": [{k: e[k] for k in ("cle", "libelle", "libelle_site", "type", "unite", "defaut") if k in e}
                      for e in catalogue],
        "site": {**{k: v for k, v in site.items() if v not in ("", None, [])},
                 "inscription_ouverte": bool(inscription_ouverte)},
        **({"landing": landing} if landing else {}),
    }


def installer(app: FastAPI, *, stockage: Stockage, page: Callable[..., Response], exiger: Callable[[Request, str], Any],
              csrf_valide: Callable[[Any, Any], bool], ip: Callable[[Request], str | None],
              inscription_ouverte: Callable[[], bool], defauts: dict[str, Any],
              landing: Callable[[], dict[str, Any]] | None = None) -> None:
    catalogue = plans_droits.charger_catalogue()

    def reglages() -> dict[str, Any]:
        enregistres = stockage.lire(CLE_SITE) or {}
        return {k: enregistres.get(k, defauts.get(k, [] if CHAMPS_SITE[k][2] == "reseaux" else ""))
                for k in CHAMPS_SITE}

    def ecran(session: Any, statut: int = 200, **contexte: Any) -> Response:
        r = reglages()
        valeurs = {**r, "reseaux": "\n".join(f"{x['nom']} | {x['url']}" for x in r["reseaux"])}
        contexte.setdefault("valeurs", valeurs)
        visibles = [p["libelle"] for p in (stockage.lire(CLE_PLANS) or {}).get("plans", {}).values()
                    if (p.get("commercial") or {}).get("visible")]
        titres = {f"{cle}_url": f"{nom} ({appli})" for cle, nom, appli in PLATEFORMES}
        return page("site.html", session, statut, champs=CHAMPS_SITE, titres_plateformes=titres, plans_visibles=visibles,
                    inscription_ouverte=inscription_ouverte(), **contexte)

    @app.get(f"{P}/site")
    def voir(request: Request) -> Response:
        session = exiger(request, "site.voir")
        return session if isinstance(session, Response) else ecran(session)

    @app.post(f"{P}/site")
    async def enregistrer(request: Request) -> Response:
        session = exiger(request, "site.modifier")
        if isinstance(session, Response):
            return session
        f = await request.form()
        if not csrf_valide(session, f):
            return page("message.html", session, 403, titre="Action refusée", texte="Jeton de formulaire invalide.")
        propres, erreurs = verifier_site(dict(f))
        if erreurs:
            return ecran(session, 400, erreurs=erreurs, valeurs={k: f.get(k, "") for k in CHAMPS_SITE})
        avant = stockage.lire(CLE_SITE) or {}
        stockage.ecrire(CLE_SITE, propres, session.email)
        stockage.journaliser(session.email, "site public modifié", {"avant": avant, "apres": propres}, ip(request))
        return ecran(session, message="Réglages du site public enregistrés. Le site les affiche aussitôt.")

    @app.get(f"{P}/public/site.json")
    def publiques() -> Response:
        plans = stockage.lire(CLE_PLANS) or {}
        corps = donnees_publiques(plans, catalogue, reglages(), inscription_ouverte(), landing() if landing else None)
        return JSONResponse(corps, headers={"Access-Control-Allow-Origin": "*"})
