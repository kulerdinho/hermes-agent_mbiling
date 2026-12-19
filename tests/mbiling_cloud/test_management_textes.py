"""Textes des emails du serveur de comptes (1a.7) : traduction vers le format du serveur de comptes,
contrôle des variables, écran Management (droits, enregistrement, retour au texte d'origine)."""
from __future__ import annotations

import httpx
import pytest
from fastapi.testclient import TestClient

from mbiling_cloud.management import textes_comptes
from mbiling_cloud.management.app import Config, creer_app
from tests.mbiling_cloud.test_management import EMETTEUR, INTERNE, URL, connecter, csrf
from tests.mbiling_cloud.test_management_cellules import journal
from tests.mbiling_cloud.test_management_comptes import ADMIN, FauxComptesAvecUtilisateurs, FauxRelais

MDP = textes_comptes.charger()["emails"][1]  # mot de passe oublié


def test_traduction_vers_le_serveur_de_comptes():
    t = textes_comptes.traduire(MDP, "Votre mot de passe", "Bonjour,\n\nCliquez l'adresse :\n{lien}\n\nValable {delai} <ok>.")
    assert t["passwordResetSubject"] == "Votre mot de passe"
    assert t["passwordResetBody"] == "Bonjour,\n\nCliquez l''adresse :\n{0}\n\nValable {3} <ok>."
    assert t["passwordResetBodyHtml"] == ("<p>Bonjour,</p><p>Cliquez l''adresse :<br><a href=\"{0}\">{0}</a></p>"
                                          "<p>Valable {3} &lt;ok&gt;.</p>")
    assert textes_comptes.verifier(MDP, "S", "Lien : {lien}") == []
    assert "variable inconnue" in textes_comptes.verifier(MDP, "S", "{lien} {inconnue}")[0]
    assert "accolade" in textes_comptes.verifier(MDP, "S", "{lien} {")[0]
    assert "doit contenir {lien}" in textes_comptes.verifier(MDP, "S", "pas de lien")[0]
    # Les textes d'origine passent le contrôle.
    for e in textes_comptes.charger()["emails"]:
        assert textes_comptes.verifier(e, e["defaut"]["sujet"], e["defaut"]["corps"]) == []


class Comptes(FauxComptesAvecUtilisateurs):
    def __init__(self) -> None:
        super().__init__()
        self.textes: dict[str, str] = {}

    def __call__(self, requete: httpx.Request) -> httpx.Response:
        prefixe = f"{ADMIN}/localization/fr/"
        if requete.url.path.startswith(prefixe):
            cle = requete.url.path[len(prefixe):]
            if requete.method == "PUT":
                assert requete.headers["content-type"].startswith("text/plain")
                self.textes[cle] = requete.content.decode("utf-8")
            elif requete.method == "DELETE":
                self.textes.pop(cle, None)
            return httpx.Response(204)
        return super().__call__(requete)


@pytest.fixture
def ecran(tmp_path, monkeypatch):
    for nom in ("MBILING_EMAIL_SERVEUR", "MBILING_EMAIL_MOT_DE_PASSE"):
        monkeypatch.delenv(nom, raising=False)
    comptes = Comptes()
    config = Config(url_publique=URL, emetteur=EMETTEUR, comptes_interne=INTERNE, royaume="mbiling",
                    client_secret="s-client", api_secret="s-api", cle="c" * 40, base=tmp_path / "m.db",
                    relais_url="http://relais:8000", relais_jeton="jeton-relais", journal_jeton="jeton-journal", taches=False)

    def ouvrir(roles: list[str]) -> tuple[TestClient, object]:
        comptes.roles = roles
        app = creer_app(config, transport=httpx.MockTransport(comptes), transport_relais=httpx.MockTransport(FauxRelais()))
        client = TestClient(app, base_url="https://exemple.test", follow_redirects=False)
        assert connecter(client, comptes).status_code == 303
        return client, app

    return ouvrir, comptes, tmp_path / "m.db"


def test_ecran_textes(ecran):
    ouvrir, comptes, base = ecran
    support, _ = ouvrir(["management-support"])
    page = support.get("/management/textes")
    assert page.status_code == 200 and "Mot de passe oublié" in page.text and "Enregistrer" not in page.text
    assert support.post("/management/textes/mot_de_passe", data={"csrf": csrf(page.text)}).status_code == 403

    client, app = ouvrir(["management-admin"])
    jeton = csrf(client.get("/management/textes").text)
    refus = client.post("/management/textes/mot_de_passe", data={"csrf": jeton, "sujet": "S", "corps": "sans lien {x}"})
    assert refus.status_code == 400 and "sans lien {x}" in refus.text and comptes.textes == {}
    ok = client.post("/management/textes/mot_de_passe", data={"csrf": jeton, "sujet": "Mbiling — mot de passe",
                                                             "corps": "Bonjour,\r\n\r\n{lien}\r\n\r\nÀ bientôt."})
    assert ok.status_code == 200 and "texte enregistré" in ok.text and "texte Mbiling" in ok.text
    assert comptes.textes["passwordResetSubject"] == "Mbiling — mot de passe"
    assert comptes.textes["passwordResetBody"] == "Bonjour,\n\n{0}\n\nÀ bientôt."
    assert journal(base)[-1] == "texte d'email des comptes modifié"
    # Reposé après un redémarrage (serveur de comptes restauré).
    comptes.textes.clear()
    app.state.reposer_textes()
    assert comptes.textes == {}  # tâches de fond inactives ici : rien n'est reposé
    # Vider : retour au texte d'origine.
    client.post("/management/textes/mot_de_passe", data={"csrf": jeton, "sujet": "S", "corps": "{lien}"})
    retour = client.post("/management/textes/mot_de_passe", data={"csrf": jeton, "sujet": "", "corps": ""})
    assert "origine rétabli" in retour.text and comptes.textes == {}
