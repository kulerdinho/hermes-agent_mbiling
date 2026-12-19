"""« Mon abonnement » dans Mon compte (1b.3) : état, payer (avec ou sans page du fournisseur), annuler le renouvellement."""
from __future__ import annotations

import json
import re

import httpx
from fastapi.testclient import TestClient

from mbiling_cloud.compte.app import Config, creer_app
from tests.mbiling_cloud.test_compte import EMETTEUR, URL, FauxComptes, FauxRelais, _connecter


class FauxManagement:
    def __init__(self) -> None:
        self.reponse_paiement = {"intention": "a" * 32, "statut": "reussi", "redirection": None}
        self.corps: list[dict] = []
        self.annule = False

    def __call__(self, requete: httpx.Request) -> httpx.Response:
        assert requete.headers["authorization"] == "Bearer jeton-journal"
        chemin = requete.url.path
        if chemin == "/interne/journal":
            return httpx.Response(204)
        if chemin == "/interne/abonnement":
            return httpx.Response(200, json={
                "organisation": {"alias": "org-ab", "nom": "Espace de Marie", "plan": "solo", "accueil": False},
                "abonnement": {"etat": "actif", "depuis": 0, "echeance": 1_790_000_000, "annule": self.annule},
                "ouvert": True, "plans": [{"id": "solo", "libelle": "Solo", "montant": 5000, "devise": "XOF",
                                           "prix": "5 000 XOF", "periode": "", "jours": 30, "ordre": 1}],
                "paiements": []})
        corps = json.loads(requete.content)
        self.corps.append(corps)
        if chemin == "/interne/paiements":
            return httpx.Response(200, json=self.reponse_paiement)
        if chemin == "/interne/abonnement/annuler":
            self.annule = corps["annule"]
            return httpx.Response(200, json={"abonnement": {"etat": "actif", "annule": self.annule}})
        raise AssertionError(chemin)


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


def test_payer_et_annuler_le_renouvellement():
    client, management = _client()
    page = client.get("/compte/abonnement")
    assert page.status_code == 200 and "Espace de Marie" in page.text and "5 000 XOF" in page.text
    jeton = re.search(r'name="csrf" value="([^"]+)"', page.text).group(1)
    rep = client.post("/compte/abonnement/payer", data={"csrf": jeton, "plan": "solo"})
    assert rep.status_code == 200 and "Paiement reçu" in rep.text
    assert management.corps[-1] == {"utilisateur": "u-marie", "email": management.corps[-1]["email"], "plan": "solo"}
    # Un vrai fournisseur renvoie vers sa page de paiement.
    management.reponse_paiement = {"intention": "b" * 32, "statut": "en_attente", "redirection": "https://payer.exemple/x"}
    rep = client.post("/compte/abonnement/payer", data={"csrf": jeton, "plan": "solo"}, follow_redirects=False)
    assert rep.status_code == 303 and rep.headers["location"] == "https://payer.exemple/x"
    rep = client.post("/compte/abonnement/renouvellement", data={"csrf": jeton, "annule": "oui"})
    assert "Renouvellement annulé" in rep.text and "Rétablir le renouvellement" in rep.text
    assert client.post("/compte/abonnement/payer", data={"csrf": "faux", "plan": "solo"}).status_code == 403
