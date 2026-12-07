"""Écran « Sécurité » de Management : réglages des comptes, appliqués au serveur de comptes.

- Double authentification obligatoire ou non (C7) : demandée à la prochaine connexion de chaque
  compte qui ne l'a pas, et à chaque nouveau compte ; « Mon compte » refuse alors de la retirer.
- Délai avant la suppression d'un compte (C10) et délai de reconnexion avant une action sensible.
- Durée de conservation du journal au serveur de comptes (C8 ; la copie de Management est définitive).
- Inscription libre (C3) : fermée par défaut (une seule cellule de test sert tous les comptes) ;
  ouverte, l'email doit être vérifié avant tout usage et les tentatives répétées sont freinées.
- Connexion avec Google (C4) : identifiants du projet Google, et création ou non d'un compte à la
  première connexion (non tant que l'inscription est fermée : seul un compte existant peut se lier).
"""
from __future__ import annotations

from typing import Any

from .evenements import LIBELLES
from .keycloak import ErreurComptes, Keycloak

CLE = "securite"
FLUX_LIAISON = "premiere-connexion-mbiling"
FLUX_CREATION = "first broker login"

_BORNES = {"suppression_jours": (1, 365), "evenements_jours": (1, 3650), "reauthentification_minutes": (1, 60)}


def lire_formulaire(f: Any) -> tuple[dict[str, Any], str | None, list[str]]:
    """Réglages saisis, nouveau secret Google (``None`` = garder l'ancien) et erreurs."""
    nouveau: dict[str, Any] = {
        "double_auth_obligatoire": f.get("double_auth_obligatoire") == "on",
        "inscription_ouverte": f.get("inscription_ouverte") == "on",
        "google_actif": f.get("google_actif") == "on",
        "google_creation": f.get("google_creation") == "on",
        "google_client_id": str(f.get("google_client_id", "")).strip()[:300]}
    erreurs = []
    for cle, (bas, haut) in _BORNES.items():
        try:
            nouveau[cle] = int(str(f.get(cle, "")).strip())
            if not bas <= nouveau[cle] <= haut:
                raise ValueError
        except ValueError:
            erreurs.append(f"« {cle.replace('_', ' ')} » doit être un nombre entre {bas} et {haut}.")
    secret = str(f.get("google_secret", "")).strip() or None
    return nouveau, secret, erreurs


def appliquer(comptes: Keycloak, nouveau: dict[str, Any], avant: dict[str, Any], secret_google: str | None) -> list[str]:
    """Pousse les réglages vers le serveur de comptes ; rend les remarques à montrer (vide = tout bon)."""
    remarques: list[str] = []
    obligatoire = bool(nouveau["double_auth_obligatoire"])
    comptes.poser_reglages({
        "double_auth_obligatoire": "oui" if obligatoire else "non",
        "suppression_jours": str(nouveau["suppression_jours"]),
        "reauthentification_minutes": str(nouveau["reauthentification_minutes"])})
    comptes.action_par_defaut("CONFIGURE_TOTP", obligatoire)
    if obligatoire != bool(avant.get("double_auth_obligatoire")):
        _double_auth_pour_tous(comptes, obligatoire)
    comptes.regler_evenements(int(nouveau["evenements_jours"]), sorted(LIBELLES))
    if bool(nouveau.get("inscription_ouverte")) != bool(avant.get("inscription_ouverte")):
        try:
            comptes.poser_inscription(bool(nouveau.get("inscription_ouverte")))
        except ErreurComptes as erreur:
            if "emails" not in str(erreur):
                raise
            nouveau["inscription_ouverte"] = False
            remarques.append("Inscription laissée fermée : réglez d'abord l'envoi des emails (écran « Emails »), "
                             "indispensable pour vérifier l'adresse des nouveaux comptes.")
    remarques += _google(comptes, nouveau, secret_google)
    return remarques


def _double_auth_pour_tous(comptes: Keycloak, obligatoire: bool) -> None:
    for compte in comptes.tous():
        if compte.get("username", "").startswith("service-account-"):
            continue
        if obligatoire and comptes.a_double_authentification(compte["id"]):
            continue
        if obligatoire or "CONFIGURE_TOTP" in (compte.get("requiredActions") or []):
            comptes.action_requise(compte["id"], "CONFIGURE_TOTP", obligatoire)


def _google(comptes: Keycloak, nouveau: dict[str, Any], secret: str | None) -> list[str]:
    existant = comptes.fournisseur("google")
    if not nouveau["google_actif"] and existant is None:
        return []
    if nouveau["google_actif"] and (not nouveau["google_client_id"] or (secret is None and existant is None)):
        return ["Connexion avec Google non activée : renseignez l'identifiant client et le secret du projet Google."]
    config = {**((existant or {}).get("config") or {}), "clientId": nouveau["google_client_id"],
              "syncMode": "IMPORT", "defaultScope": "openid email profile"}
    if secret is not None:
        config["clientSecret"] = secret
    comptes.poser_fournisseur({
        "alias": "google", "providerId": "google", "displayName": "Google", "enabled": bool(nouveau["google_actif"]),
        "trustEmail": True, "storeToken": False, "linkOnly": False,
        "firstBrokerLoginFlowAlias": FLUX_CREATION if nouveau["google_creation"] else FLUX_LIAISON,
        "config": config})
    return [] if nouveau["google_actif"] else ["Connexion avec Google désactivée."]
