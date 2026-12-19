"""Mbiling CLI relié au nuage (1c.3) : connexion par le navigateur contre un faux nuage local."""
from __future__ import annotations

import base64
import hashlib
import http.server
import json
import threading
import urllib.parse
import urllib.request

import pytest

from mbiling_cli import nuage


class FauxNuage:
    def __init__(self):
        self.codes: dict[str, str] = {}
        self.appels: list[tuple[str, str]] = []
        self.etat_force = None
        fn = self

        class G(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _json(self, code, corps):
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps(corps).encode())

            def do_GET(self):
                u = urllib.parse.urlsplit(self.path)
                q = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
                assert u.path == "/auth/native/authorize" and q["code_challenge_method"] == "S256"
                fn.codes["c0de"] = q["code_challenge"]
                retour = q["redirect_uri"] + "?" + urllib.parse.urlencode(
                    {"code": "c0de", "state": fn.etat_force or q["state"]})
                self.send_response(302)
                self.send_header("Location", retour)
                self.end_headers()

            def do_POST(self):
                corps = json.loads(self.rfile.read(int(self.headers["Content-Length"])) or b"{}")
                fn.appels.append((self.path, self.headers.get("Authorization", "")))
                if self.path == "/auth/native/token":
                    defi = base64.urlsafe_b64encode(hashlib.sha256(corps["code_verifier"].encode()).digest()).rstrip(b"=").decode()
                    if fn.codes.pop(corps["code"], None) != defi:
                        return self._json(400, {"detail": "Invalid or expired authorization code."})
                    return self._json(200, {"access_token": "A1", "refresh_token": "R1", "expires_at": 100, "user_id": "u"})
                if self.path == "/auth/native/refresh":
                    return self._json(200, {"access_token": "A2", "refresh_token": "R2", "expires_at": 10_000})
                if self.headers.get("Authorization") not in ("Bearer A1", "Bearer A2"):
                    return self._json(401, {"detail": "session expirée"})
                if self.path == "/api/auth/ws-ticket":
                    return self._json(200, {"ticket": "org-test.T", "ttl_seconds": 30})
                if self.path == "/api/plugins/mbiling_mains/appareil":
                    return self._json(200, {"appareil": "pc-1", "jeton": "J", "relais_url": None})
                self._json(404, {})

        self.serveur = http.server.HTTPServer(("127.0.0.1", 0), G)
        threading.Thread(target=self.serveur.serve_forever, daemon=True).start()
        self.adresse = f"http://127.0.0.1:{self.serveur.server_address[1]}"


@pytest.fixture
def nuage_local(tmp_path, monkeypatch):
    monkeypatch.setattr(nuage, "dossier", lambda: tmp_path / "nuage")
    monkeypatch.delenv("MBILING_TUI_GATEWAY_URL", raising=False)
    faux = FauxNuage()
    yield faux
    faux.serveur.shutdown()


def navigateur(url):
    """Le « navigateur » suit la redirection jusqu'au retour sur 127.0.0.1."""
    threading.Thread(target=lambda: urllib.request.urlopen(url, timeout=5).read(), daemon=True).start()


def test_connexion_puis_ticket_et_rafraichissement(nuage_local, capsys):
    assert not nuage.distant()
    s = nuage.connecter(nuage_local.adresse, ouvrir=navigateur, delai=5)
    assert s["access_token"] == "A1" and nuage.session()["refresh_token"] == "R1"
    assert nuage.distant()
    # Le jeton a expiré (expires_at=100) : il est rafraîchi avant de demander le ticket.
    url = nuage.url_websocket()
    assert url == nuage_local.adresse.replace("http", "ws") + "/api/ws?ticket=org-test.T"
    assert ("/api/auth/ws-ticket", "Bearer A2") in nuage_local.appels
    assert nuage.session()["access_token"] == "A2"
    assert "A1" not in capsys.readouterr().out  # aucun jeton affiché


def test_etat_different_refuse(nuage_local):
    nuage_local.etat_force = "forge"
    with pytest.raises(nuage.ErreurNuage, match="état"):
        nuage.connecter(nuage_local.adresse, ouvrir=navigateur, delai=5)
    assert nuage.session() is None


def test_navigateur_qui_ne_revient_pas(nuage_local):
    with pytest.raises(nuage.ErreurNuage, match="à temps"):
        nuage.connecter(nuage_local.adresse, ouvrir=lambda url: None, delai=0.2)


def test_appareil_inscrit_une_fois_et_config_des_mains(nuage_local):
    nuage.connecter(nuage_local.adresse, ouvrir=navigateur, delai=5)
    a = nuage.appareil("pc")
    assert a["jeton"] == "J" and a["relais_url"] == nuage.reglages()["relais_url"]
    nuage.appareil("pc")
    assert [p for p, _ in nuage_local.appels].count("/api/plugins/mbiling_mains/appareil") == 1
    conf = json.loads(nuage.config_mains("wss://relais/mains").read_text(encoding="utf-8"))
    assert conf["relais_url"] == "wss://relais/mains"
    assert "{documents}" not in json.dumps(conf) and conf["politique"]["dossiers_autorises"][0].endswith("Mbiling-Test")
    assert nuage.deconnecter() and nuage.session() is None and not (nuage.dossier() / "appareil.json").exists()


def test_sans_session(nuage_local):
    with pytest.raises(nuage.ErreurNuage, match="mbiling connexion"):
        nuage.jeton_valide()


def test_commandes_enregistrees():
    import argparse
    p = argparse.ArgumentParser()
    nuage.ajouter_commandes(p.add_subparsers())
    assert p.parse_args(["connexion", "--adresse", "https://x"]).func is nuage.cmd_connexion
    assert p.parse_args(["mains"]).func is nuage.cmd_mains
