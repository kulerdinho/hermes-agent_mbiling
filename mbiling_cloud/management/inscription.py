"""Inscription depuis le site public, et son écran de réglages dans Management (« Inscription »).

Le bouton « Commencer » du site ouvre le formulaire d'inscription de Mbiling (fenêtre du site), qui
appelle les routes publiques ci-dessous ; Management crée le compte au serveur de comptes par son
API d'administration. Trois façons de créer un compte, chacune activable ici :

- adresse email (l'adresse sert d'identifiant ; le serveur de comptes la fait vérifier à la
  première connexion quand l'envoi des emails est réglé) ;
- numéro de téléphone, prouvé par un code envoyé par SMS (proposé seulement quand un fournisseur
  de SMS est réglé) ; le numéro international « +225… » sert d'identifiant ;
- nom d'utilisateur seul, sans email ni téléphone.

Google passe par le serveur de comptes (écran Sécurité : « créer un compte à la première connexion »).
L'interrupteur général reste « Inscription libre » de l'écran Sécurité.

Pendant la saisie, le formulaire demande si l'email, le numéro ou le nom est libre
(``/public/inscription/disponible``) pour prévenir aussitôt, en clair, s'il est déjà pris. Ces routes
publiques sont freinées par adresse IP (réglages ci-dessous) et n'acceptent d'écriture que depuis le
site lui-même (en-tête Origin).
"""
from __future__ import annotations

import hashlib
import json
import re
import secrets
import threading
import time
from collections import defaultdict, deque
from pathlib import Path
from typing import Any, Callable

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response

from . import sms
from .keycloak import ErreurComptes, Keycloak
from .stockage import Stockage

P = "/management"
CLE = "inscription"
MODES = {"email": "Adresse email", "telephone": "Numéro de téléphone (code par SMS)",
         "identifiant": "Nom d'utilisateur seul (sans email ni téléphone)"}
_EMAIL = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,}$")
_IDENTIFIANT = re.compile(r"^(?=.*[a-z])[a-z0-9][a-z0-9._-]{2,31}$")
_LONGUEUR_MIN = re.compile(r"length\((\d+)\)")
_VILLE = re.compile(r"^(?=.*[^\W\d_])[^\W\d_][\w .'’-]{0,79}$")
# Coordonnées demandées en plus de l'identifiant ; chacune est réglée dans l'écran (obligatoire,
# facultative ou non demandée). « telephone » = indicatif du pays + numéro de contact (en
# inscription par téléphone, le numéro vérifié par SMS en tient lieu).
CHAMPS = {"pays": "Pays", "ville": "Ville", "telephone": "Code pays et numéro de téléphone"}
ETATS_CHAMP = {"obligatoire": "Obligatoire", "facultatif": "Facultatif", "masque": "Non demandé"}
# Pays et indicatifs téléphoniques (code ISO, nom en français, indicatif sans « + »).
PAYS: list[dict[str, str]] = json.loads((Path(__file__).parent / "pays.json").read_text(encoding="utf-8"))
PAYS_PAR_CODE = {p["code"]: p for p in PAYS}
# Réglages numériques de l'écran : (libellé, minimum, maximum).
NOMBRES = {
    "code_minutes": ("Durée de validité d'un code SMS (minutes)", 2, 60),
    "code_essais": ("Essais permis pour un code", 1, 10),
    "sms_par_heure_numero": ("SMS par heure pour un même numéro", 1, 20),
    "sms_par_heure_ip": ("SMS par heure depuis une même adresse IP", 1, 200),
    "inscriptions_par_heure_ip": ("Inscriptions par heure depuis une même adresse IP", 1, 500),
    "verifications_par_minute_ip": ("Vérifications « déjà pris ? » par minute et par adresse IP", 5, 600),
    "delai_api_secondes": ("Délai d'attente du fournisseur de SMS (secondes)", 2, 60),
}
TEXTES = {
    "indicatif_defaut": ("Indicatif pays par défaut (sans +), ajouté aux numéros saisis sans indicatif", 4),
    "sms_compte": ("Identifiant du compte du fournisseur (Twilio : Account SID ; Orange : client_id)", 200),
    "sms_expediteur": ("Expéditeur des SMS (numéro au format +225… ou nom autorisé par le fournisseur)", 40),
    "sms_message": ("Texte du SMS ({code} et {minutes} sont remplacés)", 300),
    "twilio_api": ("Adresse de l'API Twilio", 200),
    "orange_api": ("Adresse de l'API Orange", 200),
}
MESSAGES_MOT_DE_PASSE = {
    "invalidPasswordMinLengthMessage": "Le mot de passe doit faire au moins {min} caractères.",
    "invalidPasswordNotUsernameMessage": "Le mot de passe ne doit pas reprendre votre identifiant.",
    "invalidPasswordNotEmailMessage": "Le mot de passe ne doit pas reprendre votre adresse email.",
}


def normaliser_telephone(saisie: str, indicatif: str) -> str | None:
    """« 07 00 00 00 00 » → « +2250700000000 » (indicatif par défaut) ; « +33 6… » ou « 0033 6… »
    gardent le leur. ``None`` si ce n'est pas un numéro plausible (8 à 15 chiffres)."""
    brut = re.sub(r"[\s.\-()/]", "", saisie or "")
    if brut.startswith("+"):
        chiffres = brut[1:]
    elif brut.startswith("00"):
        chiffres = brut[2:]
    else:
        chiffres = f"{indicatif}{brut}"
    return f"+{chiffres}" if chiffres.isdigit() and 8 <= len(chiffres) <= 15 else None


def lire_formulaire(f: Any, avant: dict[str, Any]) -> tuple[dict[str, Any], str | None, list[str]]:
    """Réglages saisis, nouveau secret du fournisseur de SMS (``None`` = garder l'ancien) et erreurs."""
    nouveau: dict[str, Any] = {**{k: v for k, v in avant.items() if not k.startswith("_")},
                               "modes": [m for m in MODES if f.get(f"mode_{m}") == "on"]}
    erreurs: list[str] = []
    fournisseur = str(f.get("sms_fournisseur", "aucun"))
    if fournisseur not in sms.FOURNISSEURS:
        erreurs.append("Fournisseur de SMS inconnu.")
    nouveau["sms_fournisseur"] = fournisseur
    for cle, (libelle, longueur) in TEXTES.items():
        valeur = str(f.get(cle, "") or "").strip()
        if len(valeur) > longueur:
            erreurs.append(f"« {libelle} » : {longueur} caractères au plus.")
        nouveau[cle] = valeur[:longueur]
    if not re.fullmatch(r"\d{1,4}", nouveau["indicatif_defaut"]):
        erreurs.append("L'indicatif pays est fait de 1 à 4 chiffres (ex. 225).")
    nouveau["champs"] = {}
    for champ, libelle in CHAMPS.items():
        etat = str(f.get(f"champ_{champ}", "obligatoire"))
        if etat not in ETATS_CHAMP:
            erreurs.append(f"« {libelle} » : choix inconnu.")
            etat = "obligatoire"
        nouveau["champs"][champ] = etat
    nouveau["pays_defaut"] = str(f.get("pays_defaut", "") or "").strip().upper()
    if nouveau["pays_defaut"] and nouveau["pays_defaut"] not in PAYS_PAR_CODE:
        erreurs.append("Pays proposé par défaut inconnu.")
    if "{code}" not in nouveau["sms_message"]:
        erreurs.append("Le texte du SMS doit contenir {code}.")
    for cle in ("twilio_api", "orange_api"):
        if not nouveau[cle].startswith("https://"):
            erreurs.append(f"« {TEXTES[cle][0]} » : commencez par https://.")
    for cle, (libelle, bas, haut) in NOMBRES.items():
        try:
            nouveau[cle] = int(str(f.get(cle, "")).strip())
            if not bas <= nouveau[cle] <= haut:
                raise ValueError
        except ValueError:
            erreurs.append(f"« {libelle} » : un nombre entre {bas} et {haut}.")
    secret = str(f.get("sms_secret", "") or "").strip() or None
    return nouveau, secret, erreurs


class Freins:
    """Compteurs glissants en mémoire (un seul processus Management) : ``permis`` dit si une action
    de plus reste sous la limite et, si oui, la compte."""

    def __init__(self) -> None:
        self._traces: dict[str, deque[float]] = defaultdict(deque)
        self._verrou = threading.Lock()

    def permis(self, cle: str, limite: int, fenetre: float) -> bool:
        maintenant = time.monotonic()
        with self._verrou:
            trace = self._traces[cle]
            while trace and trace[0] <= maintenant - fenetre:
                trace.popleft()
            if len(trace) >= limite:
                return False
            trace.append(maintenant)
            if len(self._traces) > 50_000:  # garde-fou mémoire : on oublie les traces vides
                for k in [k for k, t in self._traces.items() if not t]:
                    del self._traces[k]
            return True


class Codes:
    """Codes SMS en attente, par numéro (en mémoire : un code vit quelques minutes)."""

    def __init__(self) -> None:
        self._codes: dict[str, dict[str, Any]] = {}
        self._verrou = threading.Lock()

    @staticmethod
    def _empreinte(code: str) -> str:
        return hashlib.sha256(code.encode()).hexdigest()

    def dernier_envoi(self, numero: str) -> float:
        with self._verrou:
            return (self._codes.get(numero) or {}).get("envoye", 0.0)

    def nouveau(self, numero: str, minutes: int) -> str:
        code = f"{secrets.randbelow(10 ** 6):06d}"
        with self._verrou:
            self._codes[numero] = {"empreinte": self._empreinte(code), "expire": time.time() + minutes * 60,
                                   "essais": 0, "envoye": time.time()}
        return code

    def oublier(self, numero: str) -> None:
        with self._verrou:
            self._codes.pop(numero, None)

    def verifier(self, numero: str, code: str, essais_max: int) -> str | None:
        """``None`` si le code est bon (il est alors consommé), sinon le message à montrer."""
        with self._verrou:
            attente = self._codes.get(numero)
            if attente is None or attente["expire"] < time.time():
                self._codes.pop(numero, None)
                return "Ce code a expiré. Demandez-en un nouveau."
            if secrets.compare_digest(attente["empreinte"], self._empreinte(re.sub(r"\s", "", code or ""))):
                del self._codes[numero]
                return None
            attente["essais"] += 1
            if attente["essais"] >= essais_max:
                del self._codes[numero]
                return "Code incorrect, trop d'essais. Demandez un nouveau code."
            return f"Code incorrect. Il vous reste {essais_max - attente['essais']} essai(s)."


def installer(app: FastAPI, *, stockage: Stockage, comptes: Keycloak, page: Callable[..., Response],
              exiger: Callable[[Request, str], Any], csrf_valide: Callable[[Any, Any], bool],
              ip: Callable[[Request], str | None], origine: str, defauts: dict[str, Any],
              reglages_securite: Callable[[], dict[str, Any]],
              transport_sms: httpx.BaseTransport | None = None) -> None:
    freins, codes = Freins(), Codes()
    cache_royaume: dict[str, Any] = {"le": 0.0, "valeur": {}}

    def reglages() -> dict[str, Any]:
        propres = {k: v for k, v in (stockage.lire(CLE) or {}).items() if not k.startswith("_")}
        return {**defauts, **propres}

    def royaume() -> dict[str, Any]:
        # Règles de mot de passe et envoi des emails : relus au plus toutes les 5 minutes.
        if time.monotonic() - cache_royaume["le"] > 300:
            try:
                cache_royaume["valeur"] = comptes.royaume()
                cache_royaume["le"] = time.monotonic()
            except (ErreurComptes, httpx.HTTPError):
                pass
        return cache_royaume["valeur"]

    def longueur_min() -> int:
        trouve = _LONGUEUR_MIN.search(str(royaume().get("passwordPolicy") or ""))
        return int(trouve.group(1)) if trouve else 8

    def telephone_pret(r: dict[str, Any]) -> bool:
        return sms.pret(r, stockage.secret(CLE))

    def champs(r: dict[str, Any]) -> dict[str, str]:
        regles = r.get("champs") or {}
        return {c: regles.get(c) if regles.get(c) in ETATS_CHAMP else "obligatoire" for c in CHAMPS}

    def pays_defaut(r: dict[str, Any]) -> str:
        """Pays choisi d'avance dans le formulaire : celui de l'écran, sinon le premier dont
        l'indicatif est l'indicatif par défaut (225 → Côte d'Ivoire)."""
        code = str(r.get("pays_defaut") or "").upper()
        if code in PAYS_PAR_CODE:
            return code
        indicatif = str(r.get("indicatif_defaut", ""))
        return next((p["code"] for p in PAYS if p["indicatif"] == indicatif), "")

    def configuration() -> dict[str, Any]:
        r, s = reglages(), reglages_securite()
        modes = [m for m in MODES if m in (r.get("modes") or []) and (m != "telephone" or telephone_pret(r))]
        return {"ouverte": bool(s.get("inscription_ouverte")), "modes": modes,
                "google": bool(s.get("google_actif") and s.get("google_creation")),
                "indicatif_defaut": r.get("indicatif_defaut", ""), "mot_de_passe_min": longueur_min(),
                "code_minutes": int(r.get("code_minutes", 10)), "champs": champs(r),
                "pays_defaut": pays_defaut(r), "pays": PAYS}

    def coordonnees(corps: dict[str, Any], mode: str, r: dict[str, Any]) -> tuple[dict[str, list[str]], str, str]:
        """Pays, ville, indicatif et téléphone de contact saisis : (attributs du compte, champ
        en erreur, message). Les règles (obligatoire, facultatif, non demandé) viennent de l'écran."""
        regles = champs(r)
        attributs: dict[str, list[str]] = {}
        if regles["pays"] != "masque":
            code = str(corps.get("pays", "") or "").strip().upper()
            if code and code not in PAYS_PAR_CODE:
                return {}, "pays", "Choisissez votre pays dans la liste."
            if not code and regles["pays"] == "obligatoire":
                return {}, "pays", "Choisissez votre pays."
            if code:
                attributs["pays"] = [code]
        if regles["ville"] != "masque":
            ville = " ".join(str(corps.get("ville", "") or "").split())
            if ville and not _VILLE.fullmatch(ville):
                return {}, "ville", "Écrivez le nom de votre ville en lettres (80 caractères au plus)."
            if not ville and regles["ville"] == "obligatoire":
                return {}, "ville", "Indiquez votre ville."
            if ville:
                attributs["ville"] = [ville]
        if regles["telephone"] != "masque" or mode == "telephone":
            indicatif = re.sub(r"[\s+]", "", str(corps.get("indicatif", "") or ""))
            if not indicatif and "pays" in attributs:
                indicatif = PAYS_PAR_CODE[attributs["pays"][0]]["indicatif"]
            if indicatif and not re.fullmatch(r"\d{1,4}", indicatif):
                return {}, "indicatif", "Le code pays est fait de 1 à 4 chiffres, par exemple +225."
            if indicatif:
                attributs["indicatif"] = [indicatif]
            if mode != "telephone":
                saisie = str(corps.get("telephone_contact", "") or "").strip()
                if saisie:
                    if not indicatif and not saisie.startswith(("+", "00")):
                        return {}, "indicatif", "Indiquez le code pays de votre numéro."
                    numero = normaliser_telephone(saisie, indicatif)
                    if numero is None:
                        return {}, "telephone_contact", "Ce numéro n'est pas valide."
                    attributs["telephone_contact"] = [numero]
                elif regles["telephone"] == "obligatoire":
                    return {}, "telephone_contact", "Indiquez votre numéro de téléphone."
        return attributs, "", ""

    def refus(statut: int, erreur: str, champ: str | None = None) -> JSONResponse:
        return JSONResponse({"erreur": erreur, **({"champ": champ} if champ else {})}, status_code=statut,
                            headers={"Cache-Control": "no-store"})

    def adresse(request: Request) -> str:
        return ip(request) or "inconnue"

    def depuis_le_site(request: Request) -> bool:
        return request.headers.get("origin", "") == origine

    def normaliser(champ: str, valeur: str, r: dict[str, Any]) -> tuple[str | None, str]:
        """(identifiant au serveur de comptes, ou None si invalide ; message si invalide)."""
        v = (valeur or "").strip()
        if champ == "email":
            v = v.lower()
            return (v, "") if _EMAIL.fullmatch(v) and len(v) <= 254 else (None, "Cette adresse email n'est pas valide.")
        if champ == "identifiant":
            v = v.lower()
            if _IDENTIFIANT.fullmatch(v):
                return v, ""
            return None, ("De 3 à 32 caractères : lettres sans accent, chiffres, point, tiret ou tiret bas, "
                          "avec au moins une lettre.")
        if champ == "telephone":
            numero = normaliser_telephone(v, str(r.get("indicatif_defaut", "")))
            return (numero, "") if numero else (None, "Ce numéro n'est pas valide. Écrivez-le avec l'indicatif "
                                                      "du pays, par exemple +225 07 00 00 00 00.")
        return None, "Champ inconnu."

    def deja_pris(champ: str, valeur: str) -> str | None:
        """Le message clair à montrer si ``valeur`` est déjà utilisée, sinon ``None``."""
        if champ == "email":
            if comptes.existe(email=valeur) or comptes.existe(identifiant=valeur):
                return ("Un compte Mbiling existe déjà avec cette adresse email. Connectez-vous, ou utilisez "
                        "« Mot de passe oublié » si vous ne vous en souvenez plus.")
            return None
        if champ == "telephone":
            if comptes.existe(identifiant=valeur) or comptes.avec_attribut("telephone", valeur):
                return ("Ce numéro est déjà relié à un compte Mbiling. Connectez-vous avec ce numéro "
                        "et votre mot de passe.")
            return None
        if comptes.existe(identifiant=valeur):
            libres = [f"{valeur}{n}" for n in (secrets.randbelow(90) + 10, secrets.randbelow(900) + 100)]
            libre = next((s for s in libres if len(s) <= 32 and not comptes.existe(identifiant=s)), None)
            return "Ce nom d'utilisateur est déjà pris." + (f" Essayez par exemple « {libre} »." if libre else
                                                            " Essayez-en un autre.")
        return None

    # --- Routes publiques (formulaire du site) --------------------------------------------------

    @app.get(f"{P}/public/inscription")
    def publique() -> Response:
        return JSONResponse(configuration(), headers={"Cache-Control": "no-store"})

    @app.get(f"{P}/public/inscription/disponible")
    def disponible(request: Request, champ: str = "", valeur: str = "") -> Response:
        conf = configuration()
        if not conf["ouverte"]:
            return refus(403, "Les inscriptions sont fermées pour le moment.")
        if champ not in conf["modes"]:
            return refus(400, "Champ inconnu.")
        if not freins.permis(f"verif:{adresse(request)}", int(reglages()["verifications_par_minute_ip"]), 60):
            return refus(429, "Trop de vérifications d'affilée. Patientez une minute.")
        propre, message = normaliser(champ, valeur, reglages())
        if propre is None:
            return JSONResponse({"disponible": False, "format": False, "message": message},
                                headers={"Cache-Control": "no-store"})
        try:
            pris = deja_pris(champ, propre)
        except (ErreurComptes, httpx.HTTPError):
            return refus(503, "Vérification impossible pour le moment. Réessayez dans un instant.")
        return JSONResponse({"disponible": pris is None, "format": True, "valeur": propre,
                             "message": pris or ""}, headers={"Cache-Control": "no-store"})

    @app.post(f"{P}/public/inscription/code")
    async def envoyer_code(request: Request) -> Response:
        if not depuis_le_site(request):
            return refus(403, "Demande refusée.")
        conf, r = configuration(), reglages()
        if not conf["ouverte"] or "telephone" not in conf["modes"]:
            return refus(403, "L'inscription par téléphone n'est pas ouverte.")
        try:
            corps = await request.json()
        except ValueError:
            return refus(400, "Demande illisible.")
        indicatif = re.sub(r"[\s+]", "", str(corps.get("indicatif", "") or ""))
        regle_tel = {**r, "indicatif_defaut": indicatif} if re.fullmatch(r"\d{1,4}", indicatif) else r
        numero, message = normaliser("telephone", str(corps.get("telephone", "")), regle_tel)
        if numero is None:
            return refus(400, message, "telephone")
        if time.time() - codes.dernier_envoi(numero) < 60:
            return refus(429, "Un code vient d'être envoyé à ce numéro. Patientez une minute avant d'en redemander un.",
                         "telephone")
        if not (freins.permis(f"sms-ip:{adresse(request)}", int(r["sms_par_heure_ip"]), 3600)
                and freins.permis(f"sms-num:{numero}", int(r["sms_par_heure_numero"]), 3600)):
            return refus(429, "Trop de codes demandés. Réessayez dans une heure.", "telephone")
        try:
            pris = deja_pris("telephone", numero)
        except (ErreurComptes, httpx.HTTPError):
            return refus(503, "Vérification impossible pour le moment. Réessayez dans un instant.")
        if pris:
            return refus(409, pris, "telephone")
        minutes = int(r["code_minutes"])
        code = codes.nouveau(numero, minutes)
        texte = str(r["sms_message"]).replace("{code}", code).replace("{minutes}", str(minutes))
        try:
            sms.envoyer(r, stockage.secret(CLE), numero, texte, transport=transport_sms)
        except sms.ErreurSms as erreur:
            codes.oublier(numero)
            stockage.journaliser("inscription", "SMS d'inscription non envoyé", {"erreur": str(erreur)},
                                 adresse(request))
            return refus(502, "L'envoi du SMS a échoué. Vérifiez le numéro ou réessayez dans un instant.", "telephone")
        return JSONResponse({"envoye": True, "telephone": numero, "expire_minutes": minutes},
                            headers={"Cache-Control": "no-store"})

    @app.post(f"{P}/public/inscription")
    async def inscrire(request: Request) -> Response:
        if not depuis_le_site(request):
            return refus(403, "Demande refusée.")
        conf, r = configuration(), reglages()
        if not conf["ouverte"]:
            return refus(403, "Les inscriptions sont fermées pour le moment.")
        try:
            corps = await request.json()
        except ValueError:
            return refus(400, "Demande illisible.")
        if not isinstance(corps, dict) or corps.get("site_web"):  # champ piège, invisible pour un humain
            return refus(400, "Demande refusée.")
        mode = str(corps.get("mode", ""))
        if mode not in conf["modes"]:
            return refus(400, "Cette façon de créer un compte n'est pas proposée.")
        if not freins.permis(f"inscr:{adresse(request)}", int(r["inscriptions_par_heure_ip"]), 3600):
            return refus(429, "Trop de comptes créés depuis votre connexion. Réessayez dans une heure.")
        attributs, champ_errone, message = coordonnees(corps, mode, r)
        if champ_errone:
            return refus(400, message, champ_errone)
        # En inscription par téléphone, le numéro prend l'indicatif du pays choisi.
        regle_tel = {**r, "indicatif_defaut": attributs.get("indicatif", [r.get("indicatif_defaut", "")])[0]}
        identifiant, message = normaliser(mode, str(corps.get(mode, "")), regle_tel if mode == "telephone" else r)
        if identifiant is None:
            return refus(400, message, mode)
        mot_de_passe = str(corps.get("mot_de_passe", ""))
        minimum = conf["mot_de_passe_min"]
        if len(mot_de_passe) < minimum:
            return refus(400, MESSAGES_MOT_DE_PASSE["invalidPasswordMinLengthMessage"].format(min=minimum),
                         "mot_de_passe")
        if mot_de_passe.strip().lower() == identifiant.lower():
            return refus(400, MESSAGES_MOT_DE_PASSE["invalidPasswordNotUsernameMessage"], "mot_de_passe")
        try:
            pris = deja_pris(mode, identifiant)
        except (ErreurComptes, httpx.HTTPError):
            return refus(503, "Création impossible pour le moment. Réessayez dans un instant.")
        if pris:
            return refus(409, pris, mode)
        if mode == "telephone":
            erreur_code = codes.verifier(identifiant, str(corps.get("code", "")), int(r["code_essais"]))
            if erreur_code:
                return refus(400, erreur_code, "code")
        nom = " ".join(str(corps.get("nom", "")).split())[:80]
        prenom, _, famille = nom.partition(" ")
        representation: dict[str, Any] = {"username": identifiant, "enabled": True,
                                          **({"firstName": prenom} if prenom else {}),
                                          **({"lastName": famille} if famille else {})}
        if mode == "email":
            representation |= {"email": identifiant, "emailVerified": False}
        if mode == "telephone":
            attributs |= {"telephone": [identifiant], "telephone_verifie": ["oui"]}
        if attributs:
            representation["attributes"] = attributs
        try:
            utilisateur = comptes.creer_utilisateur(representation)
        except ErreurComptes as erreur:
            if str(erreur) == "existe":
                return refus(409, deja_pris(mode, identifiant) or "Ce compte existe déjà.", mode)
            return refus(503, "Création impossible pour le moment. Réessayez dans un instant.")
        except httpx.HTTPError:
            return refus(503, "Création impossible pour le moment. Réessayez dans un instant.")
        try:
            regle = comptes.poser_mot_de_passe(utilisateur, mot_de_passe)
        except (ErreurComptes, httpx.HTTPError):
            regle = "indisponible"
        if regle is not None:
            try:
                comptes.supprimer_utilisateur(utilisateur)
            except (ErreurComptes, httpx.HTTPError):
                pass
            if regle == "indisponible":
                return refus(503, "Création impossible pour le moment. Réessayez dans un instant.")
            texte = MESSAGES_MOT_DE_PASSE.get(regle, "Ce mot de passe ne respecte pas les règles de sécurité : "
                                                     "choisissez-en un plus long et moins prévisible.")
            return refus(400, texte.format(min=minimum), "mot_de_passe")
        stockage.journaliser("inscription", "compte créé depuis le site", {"mode": mode, "identifiant": identifiant},
                             adresse(request))
        verification = mode == "email" and bool(royaume().get("verifyEmail"))
        return JSONResponse({"identifiant": identifiant, "verification_email": verification}, status_code=201,
                            headers={"Cache-Control": "no-store"})

    # --- Écran de réglages ----------------------------------------------------------------------

    def ecran(session: Any, statut: int = 200, **contexte: Any) -> Response:
        contexte.setdefault("reglages", reglages())
        r = contexte["reglages"]
        return page("inscription.html", session, statut, modes=MODES, nombres=NOMBRES, textes=TEXTES,
                    champs=CHAMPS, etats_champ=ETATS_CHAMP, pays=PAYS,
                    fournisseurs=sms.FOURNISSEURS, secret_sms=stockage.secret(CLE) is not None,
                    sms_pret=telephone_pret(r), securite=reglages_securite(), **contexte)

    @app.get(f"{P}/inscription")
    def voir(request: Request) -> Response:
        session = exiger(request, "securite.voir")
        return session if isinstance(session, Response) else ecran(session)

    @app.post(f"{P}/inscription")
    async def enregistrer(request: Request) -> Response:
        session = exiger(request, "securite.modifier")
        if isinstance(session, Response):
            return session
        f = await request.form()
        if not csrf_valide(session, f):
            return page("message.html", session, 403, titre="Action refusée", texte="Jeton de formulaire invalide.")
        avant = reglages()
        nouveau, secret, erreurs = lire_formulaire(f, avant)
        if erreurs:
            return ecran(session, 400, reglages=nouveau, erreurs=erreurs)
        stockage.ecrire(CLE, nouveau, session.email, secret)
        stockage.journaliser(session.email, "réglages d'inscription modifiés", {
            "avant": avant, "apres": nouveau, "secret_sms": "remplacé" if secret is not None else "inchangé"}, ip(request))
        remarques = []
        if "telephone" in nouveau["modes"] and not telephone_pret(nouveau):
            remarques.append("Le téléphone reste caché sur le site tant que le fournisseur de SMS n'est pas "
                             "entièrement réglé (fournisseur, identifiant, expéditeur et secret).")
        return ecran(session, erreurs=remarques or None, message="Réglages d'inscription enregistrés.")

    @app.post(f"{P}/inscription/essai-sms")
    async def essai_sms(request: Request) -> Response:
        session = exiger(request, "securite.modifier")
        if isinstance(session, Response):
            return session
        f = await request.form()
        if not csrf_valide(session, f):
            return page("message.html", session, 403, titre="Action refusée", texte="Jeton de formulaire invalide.")
        r = reglages()
        numero = normaliser_telephone(str(f.get("numero", "")), str(r.get("indicatif_defaut", "")))
        if numero is None:
            return ecran(session, 400, erreurs=["Numéro de test invalide."])
        try:
            sms.envoyer(r, stockage.secret(CLE), numero, "Mbiling : SMS de test, l'envoi fonctionne.",
                        transport=transport_sms)
        except sms.ErreurSms as erreur:
            return ecran(session, 502, erreurs=[f"SMS de test non envoyé : {erreur}."])
        stockage.journaliser(session.email, "SMS de test envoyé", {"numero": numero}, ip(request))
        return ecran(session, message=f"SMS de test envoyé au {numero}.")
