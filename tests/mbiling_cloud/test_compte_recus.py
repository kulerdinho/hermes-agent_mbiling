"""« Mes reçus » dans Mon compte (1b.8) : la liste vient de Management, filtrée sur l'organisation du compte."""
from __future__ import annotations

import httpx
from fastapi.testclient import TestClient

from mbiling_cloud.compte.app import Config, creer_app
from tests.mbiling_cloud.test_compte import EMETTEUR, URL, FauxComptes, FauxRelais, _connecter

RECU = {"id": 7, "numero": "R-2026-000007", "quand": 1_790_000_000, "nature": "paiement", "nature_libelle": "Paiement",
        "montant": 5000, "devise": "XOF", "libelle": "Abonnement Solo", "reference": "dep-1", "organisation": "org-test"}


class FauxManagement:
    def __init__(self) -> None:
        self.panne = False
        self.demandes: list[str] = []

    def __call__(self, requete: httpx.Request) -> httpx.Response:
        if self.panne:
            raise httpx.ConnectError("management injoignable")
        assert requete.headers["authorization"] == "Bearer jeton-journal"
        if requete.url.path == "/interne/journal":
            return httpx.Response(204)
        assert requete.url.path == "/interne/recus"
        self.demandes.append(requete.url.params["utilisateur"])
        return httpx.Response(200, json={"organisation": {"alias": "org-test", "nom": "Cabinet <Dupont>"}, "recus": [RECU],
                                         "facturation": {"emetteur": "Mbiling SARL", "adresse": "Libreville", "identifiants": "",
                                                         "mentions": "Conservez-le."}})


def _client():
    comptes, management = FauxComptes(), FauxManagement()
    config = Config(url_publique=URL, emetteur=EMETTEUR, comptes_interne="http://comptes:8080/comptes",
                    royaume="mbiling", client_secret="secret-compte", cle="c" * 40,
                    relais_url="http://relais:8000", relais_jeton="jeton-relais", journal_jeton="jeton-journal")
    app = creer_app(config, transport=httpx.MockTransport(comptes), transport_relais=httpx.MockTransport(FauxRelais()),
                    transport_journal=httpx.MockTransport(management))
    client = TestClient(app, base_url="https://exemple.test")
    _connecter(client, comptes)
    return client, management


def test_mes_recus_et_un_recu_imprimable():
    client, management = _client()
    liste = client.get("/compte/recus")
    assert liste.status_code == 200 and "R-2026-000007" in liste.text and "Cabinet &lt;Dupont&gt;" in liste.text
    assert management.demandes == ["u-marie"]
    recu = client.get("/compte/recus/7")
    assert recu.status_code == 200 and "Reçu de paiement R-2026-000007" in recu.text and "Mbiling SARL" in recu.text
    assert "5000 XOF" in recu.text and "Conservez-le." in recu.text
    assert client.get("/compte/recus/8").status_code == 404


def test_mes_recus_sans_connexion_ni_management():
    client, management = _client()
    management.panne = True
    assert client.get("/compte/recus").status_code == 502
    client.cookies.clear()
    assert client.get("/compte/recus", follow_redirects=False).status_code == 303
