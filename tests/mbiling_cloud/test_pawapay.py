"""Adaptateur pawaPay (1b.3) : page de paiement, notification vérifiée par lecture du statut,
rapprochement (NOT_FOUND = échoué, statut inconnu = en attente), remboursement, réglages de Management."""
from __future__ import annotations

import json

import httpx
import pytest

from mbiling_cloud.management.paiements import Paiements
from mbiling_cloud.management.pawapay import FournisseurPawapay, message_client, montant_texte
from mbiling_cloud.management.registre import Registre
from tests.mbiling_cloud.test_management import csrf
from tests.mbiling_cloud.test_management_abonnements import ecran  # noqa: F401  (fixture)

REGLAGES = {"environnement": "sandbox", "langue": "FR", "raison": "Abonnement Mbiling", "pays": "", "delai_secondes": 5,
            "urls": {"sandbox": "https://api.sandbox.exemple", "production": "https://api.exemple"}}


class FauxPawapay:
    def __init__(self) -> None:
        self.statuts: dict[str, dict] = {}
        self.requetes: list[tuple[str, str, dict | None]] = []

    def __call__(self, requete: httpx.Request) -> httpx.Response:
        assert requete.headers["authorization"] == "Bearer jeton-pp"
        assert requete.url.host == "api.sandbox.exemple"
        corps = json.loads(requete.content) if requete.content else None
        self.requetes.append((requete.method, requete.url.path, corps))
        if requete.url.path == "/v2/paymentpage":
            return httpx.Response(200, json={"redirectUrl": f"https://page.exemple/{corps['depositId']}"})
        if requete.url.path.startswith("/v2/deposits/"):
            ident = requete.url.path.rsplit("/", 1)[1]
            return httpx.Response(200, json=self.statuts.get(ident, {"status": "NOT_FOUND"}))
        if requete.url.path == "/v2/refunds":
            return httpx.Response(200, json={"refundId": corps["refundId"], "status": "ACCEPTED"})
        raise AssertionError(requete.url.path)


def test_formats():
    assert montant_texte(5000, "XOF") == "5000" and montant_texte(990, "EUR") == "9.9" and montant_texte(1000, "EUR") == "10"
    assert message_client("Abonnement Mbiling — été 2026 !") == "Abonnement Mbiling ete"
    assert message_client("é!") is None


@pytest.fixture
def coeur(tmp_path):
    faux, prolongations = FauxPawapay(), []
    pp = FournisseurPawapay(lambda: REGLAGES, lambda: "jeton-pp", transport=httpx.MockTransport(faux))
    p = Paiements(tmp_path / "p.db", Registre(tmp_path / "r.db"), {"pawapay": pp},
                  lambda alias, jours, qui: prolongations.append((alias, jours)))
    return p, faux, prolongations


def payer(p):
    return p.payer(organisation="org-ab12cd34", qui="paul", plan="solo", montant=5000, devise="XOF", jours=30,
                   fournisseur="pawapay", retour="https://exemple.test/compte/abonnement")


def test_page_de_paiement_puis_notification_verifiee(coeur):
    p, faux, prolongations = coeur
    a = payer(p)
    assert len(a["id"]) == 36 and a["statut"] == "en_attente" and a["redirection"] == f"https://page.exemple/{a['id']}"
    envoye = faux.requetes[0][2]
    assert envoye["amountDetails"] == {"amount": "5000", "currency": "XOF"} and envoye["returnUrl"].endswith("/abonnement")
    assert envoye["customerMessage"] == "Abonnement Mbiling" and "country" not in envoye
    # Le corps de la notification dit « COMPLETED », mais pawaPay dit encore « PROCESSING » : rien ne change.
    notif = json.dumps({"depositId": a["id"], "status": "COMPLETED"}).encode()
    faux.statuts[a["id"]] = {"status": "FOUND", "data": {"depositId": a["id"], "status": "PROCESSING"}}
    assert p.notification("pawapay", notif, {})["statut"] == "en_attente" and prolongations == []
    faux.statuts[a["id"]] = {"status": "FOUND", "data": {"depositId": a["id"], "status": "COMPLETED"}}
    for _ in range(3):  # rejouée trois fois, comptée une fois
        assert p.notification("pawapay", notif, {})["statut"] == "reussi"
    assert prolongations == [("org-ab12cd34", 30)]
    assert len([e for e in p.registre.ecritures() if e["nature"] == "paiement"]) == 1
    # Notification d'un remboursement ou illisible : ignorée.
    assert p.notification("pawapay", b'{"refundId": "x"}', {}) is None and p.notification("pawapay", b"pas du json", {}) is None
    # Remboursement partiel.
    assert p.rembourser(a["id"], 2000, "admin")["statut"] == "rembourse"
    assert faux.requetes[-1][2]["amount"] == "2000" and faux.requetes[-1][2]["depositId"] == a["id"]


def test_rapprochement(coeur):
    p, faux, _ = coeur
    perdu, bizarre = payer(p), payer(p)
    faux.statuts[bizarre["id"]] = {"status": "FOUND", "data": {"status": "QUELQUE_CHOSE"}}
    assert p.rapprocher(0, maintenant=perdu["creee"] + 1) == 1
    assert p.intention(perdu["id"])["statut"] == "echoue" and p.intention(bizarre["id"])["statut"] == "en_attente"


def test_sans_jeton_le_paiement_echoue_proprement(tmp_path):
    pp = FournisseurPawapay(lambda: REGLAGES, lambda: None)
    p = Paiements(tmp_path / "p.db", Registre(tmp_path / "r.db"), {"pawapay": pp}, lambda *a: None)
    with pytest.raises(Exception, match="n'a pas pu être lancé"):
        payer(p)
    assert p.intentions()[0]["statut"] == "echoue"


def test_reglages_pawapay_dans_management(ecran):  # noqa: F811
    ouvrir, _, _, _ = ecran
    client, app = ouvrir(["management-admin"])
    page = client.get("/management/paiements").text
    assert "pawaPay (mobile money)" in page and "<strong>absent</strong>" in page
    jeton = csrf(page)
    refus = client.post("/management/paiements/pawapay", data={"csrf": jeton, "environnement": "lune", "langue": "DE",
                                                               "raison": "x", "pays": "Gabon"})
    assert refus.status_code == 400 and refus.text.count("<li>") >= 3
    ok = client.post("/management/paiements/pawapay", data={"csrf": jeton, "environnement": "production", "langue": "EN",
                                                            "raison": "Abonnement", "pays": "gab", "jeton": "secret-pp"})
    assert ok.status_code == 200 and "<strong>enregistré</strong>" in ok.text and "secret-pp" not in ok.text
    assert app.state.stockage.secret("pawapay") == "secret-pp" and app.state.stockage.lire("pawapay")["pays"] == "GAB"
    # Vide : le jeton est gardé.
    client.post("/management/paiements/pawapay", data={"csrf": jeton, "environnement": "sandbox", "langue": "FR",
                                                       "raison": "Abonnement", "pays": ""})
    assert app.state.stockage.secret("pawapay") == "secret-pp"
