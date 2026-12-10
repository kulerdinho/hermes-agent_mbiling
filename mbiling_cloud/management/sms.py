"""Envoi des SMS de Mbiling (codes de vérification de l'inscription par téléphone).

Le fournisseur se choisit dans Management → Inscription : « aucun » (le téléphone n'est pas proposé
sur le site), Twilio ou l'API SMS d'Orange. L'identifiant du compte du fournisseur et l'expéditeur
sont des réglages ; le secret (jeton Twilio, secret client Orange) est chiffré dans Management.
Les adresses des API viennent des réglages, jamais du code.
"""
from __future__ import annotations

import base64
from typing import Any
from urllib.parse import quote

import httpx

FOURNISSEURS = {"aucun": "Aucun (le téléphone n'est pas proposé)", "twilio": "Twilio", "orange": "Orange SMS API"}


class ErreurSms(RuntimeError):
    pass


def pret(reglages: dict[str, Any], secret: str | None) -> bool:
    """Le fournisseur choisi a-t-il tout ce qu'il faut pour envoyer ?"""
    return (reglages.get("sms_fournisseur") in ("twilio", "orange") and bool(secret)
            and bool(str(reglages.get("sms_compte") or "").strip())
            and bool(str(reglages.get("sms_expediteur") or "").strip()))


def envoyer(reglages: dict[str, Any], secret: str | None, numero: str, texte: str,
            transport: httpx.BaseTransport | None = None) -> None:
    """Envoie ``texte`` au ``numero`` (format international « +225… ») ; ``ErreurSms`` en cas d'échec."""
    if not pret(reglages, secret):
        raise ErreurSms("aucun fournisseur de SMS réglé")
    fournisseur = reglages["sms_fournisseur"]
    compte = str(reglages["sms_compte"]).strip()
    expediteur = str(reglages["sms_expediteur"]).strip()
    delai = float(reglages.get("delai_api_secondes") or 10)
    with httpx.Client(timeout=delai, transport=transport) as http:
        try:
            if fournisseur == "twilio":
                api = str(reglages.get("twilio_api") or "").rstrip("/")
                rep = http.post(f"{api}/Accounts/{quote(compte, safe='')}/Messages.json", auth=(compte, secret or ""),
                                data={"To": numero, "From": expediteur, "Body": texte})
                if rep.status_code not in (200, 201):
                    raise ErreurSms(f"Twilio a refusé l'envoi ({rep.status_code})")
                return
            api = str(reglages.get("orange_api") or "").rstrip("/")
            cle = base64.b64encode(f"{compte}:{secret}".encode()).decode()
            rep = http.post(f"{api}/oauth/v3/token", headers={"Authorization": f"Basic {cle}"},
                            data={"grant_type": "client_credentials"})
            if rep.status_code != 200:
                raise ErreurSms(f"Orange a refusé l'identification ({rep.status_code})")
            jeton = rep.json().get("access_token", "")
            emetteur = f"tel:{expediteur}"
            rep = http.post(f"{api}/smsmessaging/v1/outbound/{quote(emetteur, safe='')}/requests",
                            headers={"Authorization": f"Bearer {jeton}"},
                            json={"outboundSMSMessageRequest": {
                                "address": f"tel:{numero}", "senderAddress": emetteur,
                                "outboundSMSTextMessage": {"message": texte}}})
            if rep.status_code not in (200, 201):
                raise ErreurSms(f"Orange a refusé l'envoi ({rep.status_code})")
        except httpx.HTTPError as erreur:
            raise ErreurSms(f"fournisseur de SMS injoignable ({erreur.__class__.__name__})") from erreur
