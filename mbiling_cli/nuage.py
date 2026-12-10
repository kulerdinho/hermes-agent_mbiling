"""Mbiling CLI relié au nuage Mbiling : connexion par le navigateur, puis la conversation et les
Mains de ce PC passent par la cellule de l'organisation (point 1c.3 de la phase 1).

  mbiling connexion     ouvre le navigateur sur la page de connexion Mbiling (RFC 8252 : PKCE et
                        retour sur 127.0.0.1) ; aucune adresse ni jeton à taper.
  mbiling deconnexion   oublie la session de ce PC.
  mbiling mains         inscrit ce PC auprès de l'organisation (jeton d'appareil, une fois) puis
                        lance les Mains (mbiling_mains_client/mains.cjs, avec Node.js).

Une fois connecté, `mbiling chat` (et `mbiling -q ...`) parle à la cellule : connect_gateway
demande ici un ticket WebSocket à usage unique au lieu de démarrer une passerelle locale.

L'adresse du nuage, celle du Relais et les réglages par défaut des Mains viennent du fichier
de données mbiling_cli/data/nuage.json (jamais du code) ; `--adresse` en choisit une autre.
La session (jetons) et le jeton d'appareil sont gardés dans MBILING_HOME/nuage/, lisibles par
l'utilisateur seul.
"""
from __future__ import annotations

import base64
import hashlib
import http.server
import json
import os
import secrets
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from pathlib import Path
from typing import Any, Callable, Optional

DONNEES = Path(__file__).with_name("data") / "nuage.json"
PAGE_FIN = ("<!doctype html><meta charset='utf-8'><title>Mbiling</title>"
            "<body style='font:15px system-ui;margin:3rem;text-align:center'>"
            "<h2>&#10003; Connecté à Mbiling</h2><p>Vous pouvez fermer cette fenêtre et revenir au terminal.</p>")


class ErreurNuage(RuntimeError):
    """Message destiné à l'utilisateur (jamais de jeton dedans)."""


def reglages() -> dict[str, Any]:
    return json.loads(DONNEES.read_text(encoding="utf-8"))


def dossier() -> Path:
    from mbiling_constants import get_mbiling_home
    return Path(get_mbiling_home()) / "nuage"


def _ecrire_prive(chemin: Path, donnees: Any) -> None:
    chemin.parent.mkdir(parents=True, exist_ok=True)
    provisoire = chemin.with_suffix(".tmp")
    fd = os.open(provisoire, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(donnees, f)
    os.replace(provisoire, chemin)


def _lire(chemin: Path) -> Optional[dict[str, Any]]:
    try:
        return json.loads(chemin.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def session() -> Optional[dict[str, Any]]:
    s = _lire(dossier() / "session.json")
    return s if s and s.get("adresse") and s.get("access_token") else None


def distant() -> bool:
    """La conversation passe par une passerelle distante : adresse explicite, ou session du nuage."""
    return bool(os.environ.get("MBILING_TUI_GATEWAY_URL", "").strip() or session())


def _base(adresse: str) -> str:
    p = urllib.parse.urlsplit(adresse.strip())
    if p.scheme not in ("https", "http") or not p.hostname:
        raise ErreurNuage(f"adresse du nuage invalide : {adresse!r}")
    return f"{p.scheme}://{p.netloc}{p.path.rstrip('/')}"


def _post(url: str, corps: Any, jeton: str = "", delai: float = 20) -> dict[str, Any]:
    entetes = {"Content-Type": "application/json", "Accept": "application/json"}
    if jeton:
        entetes["Authorization"] = f"Bearer {jeton}"
    requete = urllib.request.Request(url, data=json.dumps(corps).encode(), headers=entetes, method="POST")
    try:
        with urllib.request.urlopen(requete, timeout=delai) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as exc:
        try:
            detail = json.loads(exc.read() or b"{}").get("detail") or ""
        except ValueError:
            detail = ""
        raise ErreurNuage(f"le nuage a répondu {exc.code}" + (f" : {detail}" if detail else "")) from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise ErreurNuage(f"nuage injoignable ({getattr(exc, 'reason', exc)}) : Mbiling demande Internet") from exc


def _jetons(adresse: str, reponse: dict[str, Any]) -> dict[str, Any]:
    if not reponse.get("access_token"):
        raise ErreurNuage("le nuage n'a pas renvoyé de jeton")
    return {"adresse": adresse, "access_token": reponse["access_token"],
            "refresh_token": reponse.get("refresh_token") or "",
            "expires_at": float(reponse.get("expires_at") or 0), "user_id": reponse.get("user_id") or ""}


def pkce() -> tuple[str, str]:
    verificateur = base64.urlsafe_b64encode(secrets.token_bytes(32)).rstrip(b"=").decode()
    defi = base64.urlsafe_b64encode(hashlib.sha256(verificateur.encode()).digest()).rstrip(b"=").decode()
    return verificateur, defi


def connecter(adresse: Optional[str] = None, ouvrir: Callable[[str], Any] = webbrowser.open,
              delai: Optional[float] = None) -> dict[str, Any]:
    """Connexion par le navigateur du système ; renvoie la session enregistrée."""
    conf = reglages()
    base = _base(adresse or conf["adresse"])
    verificateur, defi = pkce()
    etat = secrets.token_urlsafe(24)
    recu: dict[str, str] = {}
    fini = threading.Event()

    class Retour(http.server.BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802 (nom imposé par http.server)
            q = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            if urllib.parse.urlsplit(self.path).path == "/callback" and not fini.is_set():
                recu.update({k: v[0] for k, v in q.items()})
                fini.set()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(PAGE_FIN.encode())

        def log_message(self, *args):  # pas de journal sur la console (le code y passerait)
            pass

    serveur = http.server.HTTPServer(("127.0.0.1", 0), Retour)
    threading.Thread(target=serveur.serve_forever, daemon=True).start()
    try:
        retour = f"http://127.0.0.1:{serveur.server_address[1]}/callback"
        url = f"{base}/auth/native/authorize?" + urllib.parse.urlencode({
            "code_challenge": defi, "code_challenge_method": "S256", "redirect_uri": retour, "state": etat})
        print("Ouverture du navigateur pour la connexion à Mbiling…")
        print(f"Si rien ne s'ouvre, ouvrez cette adresse : {url}")
        ouvrir(url)
        if not fini.wait(delai if delai is not None else float(conf.get("delai_connexion_s", 300))):
            raise ErreurNuage("connexion abandonnée : le navigateur n'est pas revenu à temps")
    finally:
        serveur.shutdown()
        serveur.server_close()
    if recu.get("error"):
        raise ErreurNuage(f"connexion refusée : {recu.get('error_description') or recu['error']}")
    if not recu.get("code") or not secrets.compare_digest(recu.get("state", ""), etat):
        raise ErreurNuage("retour de connexion invalide (état différent) : réessayez")
    s = _jetons(base, _post(f"{base}/auth/native/token", {"code": recu["code"], "code_verifier": verificateur}))
    _ecrire_prive(dossier() / "session.json", s)
    return s


def deconnecter() -> bool:
    present = False
    for nom in ("session.json", "appareil.json"):
        chemin = dossier() / nom
        if chemin.exists():
            chemin.unlink()
            present = True
    return present


def jeton_valide(maintenant: Optional[float] = None) -> tuple[str, str]:
    """(adresse, jeton d'accès) en rafraîchissant la session si elle expire bientôt."""
    s = session()
    if not s:
        raise ErreurNuage("pas connecté : lancez `mbiling connexion`")
    maintenant = time.time() if maintenant is None else maintenant
    if s["expires_at"] and maintenant < s["expires_at"] - 60:
        return s["adresse"], s["access_token"]
    if not s.get("refresh_token"):
        raise ErreurNuage("session expirée : lancez `mbiling connexion`")
    try:
        neuve = _jetons(s["adresse"], _post(f"{s['adresse']}/auth/native/refresh", {"refresh_token": s["refresh_token"]}))
    except ErreurNuage as exc:
        raise ErreurNuage(f"session expirée ({exc}) : lancez `mbiling connexion`") from exc
    _ecrire_prive(dossier() / "session.json", neuve)
    return neuve["adresse"], neuve["access_token"]


def url_websocket() -> str:
    """Adresse WebSocket de la cellule, avec un ticket à usage unique (30 s)."""
    adresse, jeton = jeton_valide()
    ticket = _post(f"{adresse}/api/auth/ws-ticket", {}, jeton).get("ticket")
    if not ticket:
        raise ErreurNuage("le nuage n'a pas délivré de ticket de conversation")
    p = urllib.parse.urlsplit(adresse)
    ws = "wss" if p.scheme == "https" else "ws"
    return f"{ws}://{p.netloc}{p.path}/api/ws?" + urllib.parse.urlencode({"ticket": ticket})


def _deplier(valeur: Any) -> Any:
    if isinstance(valeur, str):
        if "{home}" not in valeur and "{documents}" not in valeur:
            return valeur
        maison = str(Path.home())
        return os.path.normpath(valeur.replace("{documents}", os.path.join(maison, "Documents")).replace("{home}", maison))
    if isinstance(valeur, list):
        return [_deplier(v) for v in valeur]
    if isinstance(valeur, dict):
        return {k: _deplier(v) for k, v in valeur.items()}
    return valeur


def config_mains(relais_url: str) -> Path:
    """Fichier de réglages des Mains : copie modifiable par l'utilisateur, créée au premier lancement."""
    chemin = dossier() / "mains.json"
    conf = _lire(chemin)
    if conf is None:
        conf = _deplier(reglages()["mains"])
    conf["relais_url"] = relais_url
    chemin.parent.mkdir(parents=True, exist_ok=True)
    chemin.write_text(json.dumps(conf, indent=2, ensure_ascii=False), encoding="utf-8")
    return chemin


def appareil(nom: Optional[str] = None) -> dict[str, Any]:
    """Jeton d'appareil de ce PC, demandé à la cellule une seule fois (le Relais le délivre)."""
    chemin = dossier() / "appareil.json"
    deja = _lire(chemin)
    if deja and deja.get("jeton"):
        return deja
    adresse, jeton = jeton_valide()
    import socket
    reponse = _post(f"{adresse}/api/plugins/mbiling_mains/appareil", {"nom": (nom or socket.gethostname())[:120]}, jeton)
    if not reponse.get("jeton"):
        raise ErreurNuage("le nuage n'a pas renvoyé de jeton pour ce PC")
    inscrit = {"appareil": reponse.get("appareil"), "jeton": reponse["jeton"],
               "relais_url": reponse.get("relais_url") or reglages()["relais_url"]}
    _ecrire_prive(chemin, inscrit)
    return inscrit


def script_mains() -> Path:
    return Path(__file__).resolve().parents[1] / "mbiling_mains_client" / "mains.cjs"


def lancer_mains() -> int:
    script = script_mains()
    node = shutil.which("node")
    if not script.exists():
        raise ErreurNuage(f"client des Mains introuvable ({script}) : utilisez Mbiling Desktop")
    if not node:
        raise ErreurNuage("Node.js est requis pour les Mains en ligne de commande (https://nodejs.org)")
    inscrit = appareil()
    conf = config_mains(inscrit["relais_url"])
    env = {**os.environ, reglages()["mains"].get("jeton_env", "MBILING_JETON_APPAREIL"): inscrit["jeton"]}
    print(f"Mains de ce PC actives (réglages : {conf}). Ctrl+C pour arrêter.")
    try:
        return subprocess.call([node, str(script), str(conf)], env=env)
    except KeyboardInterrupt:
        return 0


# ---- commandes ------------------------------------------------------------

def cmd_connexion(args) -> int:
    try:
        s = connecter(getattr(args, "adresse", None))
    except ErreurNuage as exc:
        print(f"Connexion impossible : {exc}", file=sys.stderr)
        return 1
    print(f"Connecté à {s['adresse']}. `mbiling chat` parle désormais à votre espace Mbiling ; "
          "`mbiling mains` laisse l'agent agir sur ce PC.")
    return 0


def cmd_deconnexion(_args) -> int:
    print("Déconnecté." if deconnecter() else "Aucune session sur ce PC.")
    return 0


def cmd_mains(_args) -> int:
    try:
        return lancer_mains()
    except ErreurNuage as exc:
        print(f"Mains indisponibles : {exc}", file=sys.stderr)
        return 1


def ajouter_commandes(subparsers) -> None:
    p = subparsers.add_parser("connexion", help="Se connecter à son compte Mbiling (par le navigateur)")
    p.add_argument("--adresse", help="autre adresse du nuage Mbiling (par défaut : celle du fichier de données)")
    p.set_defaults(func=cmd_connexion)
    subparsers.add_parser("deconnexion", help="Oublier la session Mbiling de ce PC").set_defaults(func=cmd_deconnexion)
    subparsers.add_parser("mains", help="Laisser l'agent Mbiling agir sur ce PC (terminal, fichiers, navigateur)") \
        .set_defaults(func=cmd_mains)
