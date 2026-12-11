"""Extensions d'une cellule Mbiling : le moteur propose avant d'installer (``pm.extensions_cellule``)
et Mbiling Web installe ou refuse par ``/api/extensions``.

Vraie application web, vrais fichiers (extensions.json, couche imposée) sous un dossier temporaire ;
seule la commande d'installation (``mbiling pm install``) est remplacée.
"""
from __future__ import annotations

import json
import subprocess
import time

import pytest

pytest.importorskip("fastapi")
from starlette.testclient import TestClient

POLITIQUE = {
    "automatiques": ["edge-tts"], "bloquees": ["keychain"],
    "catalogue": [{"id": "piper", "libelle": "Voix hors ligne", "description": "Sans service extérieur.", "gratuit": True},
                  {"id": "exa", "libelle": "Recherche Exa", "description": "Clé payante.", "gratuit": False}],
}


@pytest.fixture
def espace(tmp_path, monkeypatch):
    racine, gere = tmp_path / "data", tmp_path / "gere"
    racine.mkdir()
    gere.mkdir()
    (racine / "config.yaml").write_text("{}", encoding="utf-8")

    def imposer(extensions):
        (gere / "config.yaml").write_text(json.dumps({"mbiling": {"extensions": extensions} if extensions else {}}),
                                          encoding="utf-8")
        from mbiling_cli import managed_scope
        managed_scope.invalidate_managed_cache()

    imposer(POLITIQUE)
    monkeypatch.setenv("MBILING_HOME", str(racine))
    monkeypatch.setenv("MBILING_MANAGED_DIR", str(gere))
    monkeypatch.setenv("MBILING_ORGANISATION", "org-essai")
    from pm import extras
    # Rien n'est installé dans cet espace d'essai (sauf ce que le test déclare).
    presentes: set[str] = set()
    monkeypatch.setattr(extras, "available", lambda extra: extra in presentes)
    return racine, imposer, presentes


@pytest.fixture
def client(espace):
    from mbiling_cli.web_server import _SESSION_HEADER_NAME, _SESSION_TOKEN, app
    c = TestClient(app)
    c.headers[_SESSION_HEADER_NAME] = _SESSION_TOKEN
    return c


def _etat(client, extra):
    return next(e for e in client.get("/api/extensions").json()["extensions"] if e["id"] == extra)


# --- Le moteur : proposer avant d'installer -----------------------------------------------------------

def test_dans_une_cellule_une_extension_proposee_est_demandee_pas_installee(espace):
    racine, *_ = espace
    from pm.extensions_cellule import autoriser
    from pm.package import InstallError
    with pytest.raises(InstallError) as erreur:
        autoriser("piper")
    assert "« Voix hors ligne »" in str(erreur.value) and "Installer ?" in str(erreur.value)
    assert "piper" in json.loads((racine / "extensions.json").read_text(encoding="utf-8"))["demandes"]
    autoriser("edge-tts")  # automatique : passe
    with pytest.raises(InstallError, match="pas disponible"):
        autoriser("keychain")


def test_ensure_import_ne_lance_pas_l_installation_sans_l_accord(espace, monkeypatch):
    from pm import client as pm_client, extras
    from pm.package import InstallError
    lancees = []
    monkeypatch.setattr(pm_client, "sync_venv", lambda noms: lancees.append(noms))
    with pytest.raises(InstallError):
        extras.ensure_import("piper")
    assert lancees == []


def test_hors_d_une_cellule_rien_ne_change(espace, monkeypatch, client):
    monkeypatch.delenv("MBILING_ORGANISATION")
    from pm.extensions_cellule import autoriser
    autoriser("piper")  # pas de réglage : l'installation se fait comme avant
    assert client.get("/api/extensions").json() == {"actif": False, "extensions": []}
    assert client.post("/api/extensions/piper/installer").status_code == 404


# --- Mbiling Web : la carte « Installer ? » ----------------------------------------------------------

def test_la_liste_montre_le_catalogue_et_les_demandes(client, espace):
    _, _, presentes = espace
    from pm.extensions_cellule import autoriser
    with pytest.raises(Exception):
        autoriser("google-meet")  # hors catalogue : proposée sous son identifiant
    presentes.add("exa")
    liste = {e["id"]: e for e in client.get("/api/extensions").json()["extensions"]}
    assert liste["piper"] == {"id": "piper", "libelle": "Voix hors ligne", "description": "Sans service extérieur.",
                              "gratuit": True, "etat": "disponible"}
    assert liste["exa"]["etat"] == "installee" and liste["exa"]["gratuit"] is False
    assert liste["google-meet"]["etat"] == "demandee" and liste["google-meet"]["libelle"] == "google-meet"


def test_installer_lance_l_installation_puis_l_extension_est_installee(client, espace, monkeypatch):
    racine, *_ = espace
    from mbiling_cli.web_routers import extensions as routes
    commandes = []

    def faux_run(commande, **_):
        commandes.append(commande)
        return subprocess.CompletedProcess(commande, 0, "", "")

    monkeypatch.setattr(routes.subprocess, "run", faux_run)
    from pm.extensions_cellule import autoriser
    with pytest.raises(Exception):
        autoriser("piper")
    rep = client.post("/api/extensions/piper/installer")
    assert rep.status_code == 200 and rep.json()["etat"] in {"installation", "installee"}
    fin = time.monotonic() + 5
    while _etat(client, "piper")["etat"] != "installee" and time.monotonic() < fin:
        time.sleep(0.05)
    assert _etat(client, "piper")["etat"] == "installee"
    assert commandes[0][-4:] == ["pm", "install", "--extra", "piper"]
    etat = json.loads((racine / "extensions.json").read_text(encoding="utf-8"))
    assert "piper" in etat["acceptees"] and "piper" not in etat["demandes"]
    # Acceptée : le moteur l'installe désormais sans redemander.
    autoriser("piper")


def test_un_echec_d_installation_est_montre(client, monkeypatch):
    from mbiling_cli.web_routers import extensions as routes
    monkeypatch.setattr(routes.subprocess, "run",
                        lambda commande, **_: subprocess.CompletedProcess(commande, 1, "", "réseau coupé\n"))
    client.post("/api/extensions/piper/installer")
    fin = time.monotonic() + 5
    while _etat(client, "piper")["etat"] == "installation" and time.monotonic() < fin:
        time.sleep(0.05)
    etat = _etat(client, "piper")
    assert etat["etat"] == "echec" and etat["erreur"] == "réseau coupé"


def test_refuser_est_retenu_et_le_moteur_ne_redemande_pas(client, espace):
    racine, *_ = espace
    from pm.extensions_cellule import autoriser
    from pm.package import InstallError
    with pytest.raises(InstallError):
        autoriser("piper")
    assert client.post("/api/extensions/piper/refuser").json()["etat"] == "refusee"
    with pytest.raises(InstallError, match="choisi de ne pas installer"):
        autoriser("piper")
    etat = json.loads((racine / "extensions.json").read_text(encoding="utf-8"))
    assert etat["refusees"] == ["piper"] and etat["demandes"] == {}


def test_une_extension_bloquee_ou_inconnue_ne_s_installe_pas(client):
    assert client.post("/api/extensions/keychain/installer").status_code == 403
    assert client.post("/api/extensions/n-importe-quoi/installer").status_code == 404


def test_une_extension_hors_du_plan_n_est_ni_proposee_ni_installee(client, espace):
    racine, imposer, _ = espace
    imposer({**POLITIQUE, "permises": ["edge-tts", "piper"]})
    from pm.extensions_cellule import autoriser
    from pm.package import InstallError
    with pytest.raises(InstallError, match="pas incluse dans le plan"):
        autoriser("youtube")
    assert not (racine / "extensions.json").exists()  # pas de carte pour ce qui n'est pas dans le plan
    with pytest.raises(InstallError, match="Installer ?"):
        autoriser("piper")  # permise : proposée
    assert _etat(client, "exa")["etat"] == "hors_plan"
    assert client.post("/api/extensions/exa/installer").status_code == 403
