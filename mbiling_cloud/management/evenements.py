"""Événements du serveur de comptes (C8), en français, et leur copie dans le journal inaltérable.

Le serveur de comptes note chaque connexion, échec et changement de sécurité, mais ne les garde qu'un
temps et permet de les effacer. Management les recopie donc, au fil de l'eau, dans son journal chaîné
(``Stockage.journaliser``) : là, plus rien ne peut être modifié. « Mon compte » montre à chacun les
siens (page « Activité »), à partir des mêmes libellés.
"""
from __future__ import annotations

import re
from typing import Any, Callable

# Seuls ces types sont gardés par le serveur de comptes (les autres sont du bruit technique).
LIBELLES: dict[str, str] = {
    "LOGIN": "connexion",
    "LOGIN_ERROR": "échec de connexion",
    "LOGOUT": "déconnexion",
    "UPDATE_PASSWORD": "mot de passe changé",
    "RESET_PASSWORD": "mot de passe réinitialisé",
    "SEND_RESET_PASSWORD": "email de mot de passe oublié envoyé",
    "UPDATE_TOTP": "double authentification activée",
    "REMOVE_TOTP": "double authentification retirée",
    "UPDATE_CREDENTIAL": "facteur de connexion ajouté",
    "REMOVE_CREDENTIAL": "facteur de connexion retiré",
    "UPDATE_EMAIL": "adresse email changée",
    "VERIFY_EMAIL": "adresse email vérifiée",
    "UPDATE_PROFILE": "profil modifié",
    "IDENTITY_PROVIDER_LOGIN": "connexion avec Google",
    "IDENTITY_PROVIDER_FIRST_LOGIN": "première connexion avec Google",
    "FEDERATED_IDENTITY_LINK": "compte Google lié",
    "REMOVE_FEDERATED_IDENTITY": "compte Google détaché",
    "USER_DISABLED_BY_TEMPORARY_LOCKOUT": "compte bloqué un moment (trop d'échecs)",
    "USER_DISABLED_BY_PERMANENT_LOCKOUT": "compte bloqué (trop d'échecs)",
}

ERREURS: dict[str, str] = {
    "invalid_user_credentials": "mot de passe incorrect",
    "user_not_found": "compte inconnu",
    "user_disabled": "compte suspendu",
    "user_temporarily_disabled": "compte bloqué un moment",
    "invalid_authenticator": "code de double authentification incorrect",
    "expired_code": "lien expiré",
}

APPLICATIONS: dict[str, str] = {"cellule": "Mbiling (Desktop ou navigateur)", "compte": "Mon compte",
                                "management": "Management"}

# Changements faits par les services (API d'administration) qui comptent pour la sécurité d'un compte.
_ADMIN = [
    (re.compile(r"^users/([^/]+)/logout$"), None, "déconnexion de tous les appareils"),
    (re.compile(r"^users/([^/]+)/credentials/[^/]+$"), "DELETE", "facteur de connexion retiré"),
    (re.compile(r"^users/([^/]+)$"), "DELETE", "compte supprimé"),
]


def ligne_evenement(e: dict[str, Any]) -> dict[str, Any] | None:
    """Un événement du serveur de comptes, prêt pour le journal ou la page « Activité »."""
    libelle = LIBELLES.get(e.get("type", ""))
    if libelle is None:
        return None
    details = e.get("details") or {}
    erreur = e.get("error")
    return {
        "quand": (e.get("time") or 0) / 1000, "action": libelle, "utilisateur": e.get("userId") or "",
        "qui": details.get("username") or details.get("email") or e.get("userId") or "inconnu",
        "application": APPLICATIONS.get(e.get("clientId") or "", e.get("clientId") or ""),
        "erreur": ERREURS.get(erreur, erreur) if erreur else "", "ip": e.get("ipAddress") or ""}


def ligne_admin(e: dict[str, Any]) -> dict[str, Any] | None:
    chemin = e.get("resourcePath") or ""
    for motif, operation, libelle in _ADMIN:
        m = motif.match(chemin)
        if m and (operation is None or e.get("operationType") == operation):
            return {"quand": (e.get("time") or 0) / 1000, "action": libelle, "utilisateur": m[1],
                    "qui": "service " + ((e.get("authDetails") or {}).get("clientId") or "inconnu"),
                    "application": "", "erreur": "", "ip": (e.get("authDetails") or {}).get("ipAddress") or ""}
    return None


def nouveaux(lire_page: Callable[[int, int], list[dict[str, Any]]], curseur: dict[str, Any] | None,
             par_page: int = 100, pages_max: int = 20) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Événements arrivés depuis ``curseur`` (du plus ancien au plus récent) et le curseur suivant.

    Le serveur rend les plus récents d'abord ; on lit page après page jusqu'au curseur. Plusieurs
    événements peuvent tomber dans la même milliseconde : le curseur garde leurs identifiants.
    """
    temps = int((curseur or {}).get("temps", 0))
    vus = set((curseur or {}).get("ids", []))
    trouves: list[dict[str, Any]] = []
    for page in range(pages_max):
        lot = lire_page(page * par_page, par_page)
        fini = len(lot) < par_page
        for e in lot:
            t = int(e.get("time") or 0)
            if t < temps or (t == temps and _cle(e) in vus):
                fini = True
                continue
            trouves.append(e)
        if fini:
            break
    trouves.sort(key=lambda e: int(e.get("time") or 0))
    if not trouves:
        return [], {"temps": temps, "ids": sorted(vus)}
    dernier = int(trouves[-1].get("time") or 0)
    ids = {_cle(e) for e in trouves if int(e.get("time") or 0) == dernier}
    if dernier == temps:
        ids |= vus
    return trouves, {"temps": dernier, "ids": sorted(ids)}


def _cle(e: dict[str, Any]) -> str:
    return str(e.get("id") or (e.get("time"), e.get("type") or e.get("operationType"), e.get("userId"),
                                e.get("resourcePath"), e.get("ipAddress")))
