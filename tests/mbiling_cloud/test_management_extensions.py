"""Management, écran Extensions : les extensions des cellules et les réglages de départ se règlent ici,
passent par l'orchestrateur (qui les contrôle) et s'inscrivent au journal."""
from __future__ import annotations

import html
import json
import sqlite3
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from mbiling_cloud.management.app import Config, creer_app
from mbiling_cloud.orchestrateur import extensions as ext
from tests.mbiling_cloud.test_management import EMETTEUR, INTERNE, URL, connecter, csrf
from tests.mbiling_cloud.test_management_comptes import FauxComptesAvecUtilisateurs, FauxRelais

DEFAUTS = json.loads((Path(ext.__file__).parent / "defauts.json").read_text(encoding="utf-8"))["extensions"]


class OrchestrateurExtensions:
    """Garde le réglage ``extensions`` comme l'orchestrateur : complété puis contrôlé."""

    def __init__(self) -> None:
        self.extensions = json.loads(json.dumps(DEFAUTS))

    def __call__(self, requete: httpx.Request) -> httpx.Response:
        if requete.url.path == "/interne/cellules":
            return httpx.Response(200, json={"cellules": [], "reglages": {}})
        if requete.url.path != "/interne/reglages":
            return httpx.Response(200, json={"ok": True})
        if requete.method == "PUT":
            nouveau = ext.complet(DEFAUTS, json.loads(requete.content)["extensions"])
            if erreurs := ext.verifier(nouveau):
                return httpx.Response(400, json={"erreurs": erreurs})
            self.extensions = nouveau
        return httpx.Response(200, json={"extensions": self.extensions})


@pytest.fixture
def ecran(tmp_path, monkeypatch):
    for nom in ("MBILING_EMAIL_SERVEUR", "MBILING_EMAIL_MOT_DE_PASSE"):
        monkeypatch.delenv(nom, raising=False)
    comptes, orch = FauxComptesAvecUtilisateurs(), OrchestrateurExtensions()
    config = Config(url_publique=URL, emetteur=EMETTEUR, comptes_interne=INTERNE, royaume="mbiling",
                    client_secret="s-client", api_secret="s-api", cle="c" * 40, base=tmp_path / "m.db",
                    relais_url="http://relais:8000", relais_jeton="jeton-relais", journal_jeton="jeton-journal",
                    taches=False, orchestrateur_jeton="jeton-orch")

    def ouvrir(roles: list[str]) -> TestClient:
        comptes.roles = roles
        client = TestClient(creer_app(config, transport=httpx.MockTransport(comptes),
                                      transport_relais=httpx.MockTransport(FauxRelais()),
                                      transport_orchestrateur=httpx.MockTransport(orch)),
                            base_url="https://exemple.test", follow_redirects=False)
        assert connecter(client, comptes).status_code == 303
        return client

    return ouvrir, orch, tmp_path / "m.db"


def formulaire(jeton: str, **changes: str) -> dict[str, str]:
    donnees = {"csrf": jeton, "automatiques": "youtube", "bloquees": "keychain audio-io",
               "catalogue": "edge-tts | Voix des agents | Ils parlent | gratuit\nexa | Recherche Exa | Clé payante | payant",
               "reglages_depart": "tts.edge.voice = fr-FR-HenriNeural\nstt.local.unload_after_idle_seconds = 300\n"
                                  "stt.local.vad = true"}
    donnees.update(changes)
    return donnees


def test_l_admin_regle_les_extensions_et_c_est_journalise(ecran):
    ouvrir, orch, base = ecran
    client = ouvrir(["management-admin"])
    assert "Extensions des espaces" in client.get("/management/cellules").text
    page = client.get("/management/extensions")
    texte = html.unescape(page.text)
    assert page.status_code == 200 and "Extensions des espaces" in texte
    assert "edge-tts | Voix des agents |" in texte and "tts.edge.voice = fr-FR-DeniseNeural" in texte
    assert "dépend de son plan" in texte and 'href="/management/plans"' in page.text
    assert "stt.local.unload_after_idle_seconds = 600" in texte
    rep = client.post("/management/extensions", data=formulaire(csrf(page.text)))
    assert rep.status_code == 200 and "Extensions enregistrées" in rep.text
    assert orch.extensions["automatiques"] == ["youtube"]
    assert orch.extensions["bloquees"] == ["keychain", "audio-io"]
    assert orch.extensions["catalogue"] == [
        {"id": "edge-tts", "libelle": "Voix des agents", "description": "Ils parlent", "gratuit": True},
        {"id": "exa", "libelle": "Recherche Exa", "description": "Clé payante", "gratuit": False}]
    # Nombres et oui/non gardent leur type ; le reste est du texte.
    assert orch.extensions["reglages_depart"] == {"tts.edge.voice": "fr-FR-HenriNeural",
                                                  "stt.local.unload_after_idle_seconds": 300, "stt.local.vad": True}
    actions = [l[0] for l in sqlite3.connect(base).execute("SELECT action FROM journal ORDER BY id")]
    assert actions.count("extensions des cellules modifiées") == 1
    # Relue telle qu'enregistrée (oui/non réécrit à l'identique).
    assert "stt.local.vad = true" in html.unescape(client.get("/management/extensions").text)


def test_un_reglage_invalide_est_refuse_avec_le_message_de_l_orchestrateur(ecran):
    ouvrir, orch, _ = ecran
    client = ouvrir(["management-admin"])
    jeton = csrf(client.get("/management/extensions").text)
    rep = client.post("/management/extensions", data=formulaire(jeton, automatiques="edge-tts", bloquees="edge-tts"))
    assert rep.status_code == 400 and "à la fois automatiques et bloquées" in html.unescape(rep.text)
    assert orch.extensions["bloquees"] == DEFAUTS["bloquees"]


def test_le_support_voit_sans_modifier(ecran):
    ouvrir, orch, _ = ecran
    client = ouvrir(["management-support"])
    page = client.get("/management/extensions")
    assert page.status_code == 200 and "Enregistrer" not in page.text
    assert client.post("/management/extensions", data=formulaire(csrf(page.text))).status_code == 403
    assert ouvrir(["management-lecteur"]).get("/management/extensions").status_code == 403
