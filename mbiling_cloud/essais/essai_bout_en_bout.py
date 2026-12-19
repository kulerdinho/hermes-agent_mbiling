#!/usr/bin/env python3
"""Essai de bout en bout du Cloud Mbiling déployé (1e.1), sans compte : ce qu'un visiteur voit,
ce qui doit rester fermé, et la tenue des services. À relancer après chaque déploiement.

    python mbiling_cloud/essais/essai_bout_en_bout.py [https://mbiling.chloe-consulting.bid]

Chaque contrôle affiche OK ou ÉCHEC ; le code de sortie est le nombre d'échecs. Aucune donnée
n'est créée ni modifiée.
"""
from __future__ import annotations

import json
import ssl
import sys
import urllib.error
import urllib.request
from typing import Callable

URL_DEFAUT = "https://mbiling.chloe-consulting.bid"


class _SansRedirection(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):  # noqa: ANN002, ANN003
        return None


_ouvreur = urllib.request.build_opener(_SansRedirection, urllib.request.HTTPSHandler(context=ssl.create_default_context()))


def lire(url: str, accept: str = "*/*") -> tuple[int, dict[str, str], str]:
    # Une cellule imposée par le client (X-Mbiling-Cellule) doit être ignorée par la passerelle :
    # la viser vers Management ferait échouer la requête (502) si elle était suivie.
    requete = urllib.request.Request(url, headers={"Accept": accept, "User-Agent": "mbiling-essai-bout-en-bout",
                                                   "X-Mbiling-Cellule": "management"})
    try:
        with _ouvreur.open(requete, timeout=30) as rep:
            return rep.status, {k.lower(): v for k, v in rep.headers.items()}, rep.read(200_000).decode("utf-8", "replace")
    except urllib.error.HTTPError as erreur:
        return erreur.code, {k.lower(): v for k, v in erreur.headers.items()}, erreur.read(200_000).decode("utf-8", "replace")


def controles(base: str) -> list[tuple[str, str, Callable[[int, dict[str, str], str], bool], str]]:
    """(intitulé, chemin, condition, en-tête Accept)."""
    def json_ok(cle: str) -> Callable[[int, dict[str, str], str], bool]:
        def f(code: int, _: dict[str, str], corps: str) -> bool:
            try:
                return code == 200 and cle in json.loads(corps)
            except ValueError:
                return False
        return f

    return [
        ("La passerelle répond", "/sante", lambda c, h, b: c == 200 and b.strip() == "ok", "*/*"),
        ("Sans session, l'accueil mène à la connexion", "/",
         lambda c, h, b: c in (302, 303) and "/auth/login" in h.get("location", ""), "text/html"),
        ("La connexion mène au serveur de comptes", "/auth/login?provider=self-hosted&next=%2F",
         lambda c, h, b: c in (302, 303) and "/comptes/realms/mbiling/" in h.get("location", ""), "text/html"),
        ("Le serveur de comptes publie sa configuration de connexion",
         "/comptes/realms/mbiling/.well-known/openid-configuration", json_ok("authorization_endpoint"), "application/json"),
        ("La page de connexion du royaume répond", "/comptes/realms/mbiling/account", lambda c, h, b: c in (200, 302, 303), "text/html"),
        ("La page d'état publique est en ligne", "/etat", lambda c, h, b: c == 200 and "en marche" in b.lower(), "text/html"),
        ("Management demande une connexion", "/management/", lambda c, h, b: c in (302, 303) and "connexion" in h.get("location", ""), "text/html"),
        ("L'espace « Mon compte » répond", "/compte/", lambda c, h, b: c in (200, 302, 303), "text/html"),
        ("L'état d'abonnement exige une connexion", "/mbiling/abonnement", lambda c, h, b: c == 401, "application/json"),
        # Ce qui ne doit jamais sortir du serveur.
        ("Les routes internes sont fermées", "/interne/cellules", lambda c, h, b: c == 404, "*/*"),
        ("L'administration du serveur de comptes est fermée", "/comptes/admin/", lambda c, h, b: c == 404, "*/*"),
        ("Le royaume d'administration (master) est fermé", "/comptes/realms/master/.well-known/openid-configuration",
         lambda c, h, b: c == 404, "*/*"),
        ("La déconnexion poussée n'est pas joignable de l'extérieur", "/auth/backchannel-logout",
         lambda c, h, b: c == 404, "*/*"),
        ("Le client ne peut pas choisir sa cellule (en-tête forgé ignoré)", "/api/status",
         lambda c, h, b: c == 200, "application/json"),
        ("Management n'est pas mis en cache", "/management/connexion",
         lambda c, h, b: "no-store" in h.get("cache-control", "") or c in (302, 303), "text/html"),
    ]


def main() -> int:
    for flux in (sys.stdout, sys.stderr):
        flux.reconfigure(encoding="utf-8")
    base = (sys.argv[1] if len(sys.argv) > 1 else URL_DEFAUT).rstrip("/")
    print(f"Essai de bout en bout : {base}\n")
    echecs = 0
    for intitule, chemin, condition, accept in controles(base):
        try:
            code, entetes, corps = lire(base + chemin, accept)
            ok = condition(code, entetes, corps)
            detail = str(code)
        except Exception as erreur:  # noqa: BLE001 — réseau, TLS : un échec comme un autre
            ok, detail = False, f"{type(erreur).__name__}: {erreur}"
        echecs += not ok
        print(f"{'OK    ' if ok else 'ÉCHEC '} {intitule} ({chemin} → {detail})")
    print(f"\n{'Tout est bon.' if not echecs else f'{echecs} échec(s).'}")
    return echecs


if __name__ == "__main__":
    sys.exit(main())
