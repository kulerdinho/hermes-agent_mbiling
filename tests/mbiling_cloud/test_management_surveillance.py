"""Surveillance (1e.4) : mesures, alertes par email avec rappel et retour à la normale, écran de
Management, page d'état publique. Les services sondés et l'envoi d'emails sont simulés."""
from __future__ import annotations

import httpx
import pytest
from fastapi.testclient import TestClient

from mbiling_cloud.management import surveillance
from mbiling_cloud.management.app import Config, creer_app
from tests.mbiling_cloud.test_management import EMETTEUR, INTERNE, URL, connecter, csrf
from tests.mbiling_cloud.test_management_cellules import journal
from tests.mbiling_cloud.test_management_comptes import FauxComptesAvecUtilisateurs, FauxRelais

REGLAGES = {"memoire_pct": 70, "disque_pct": 70, "rappel_minutes": 60, "destinataires": "equipe@exemple.test"}


def test_la_memoire_se_lit_dans_proc_meminfo(tmp_path):
    meminfo = tmp_path / "meminfo"
    meminfo.write_text("MemTotal:       16000000 kB\nMemFree:  1000 kB\nMemAvailable:    4000000 kB\n", encoding="ascii")
    assert surveillance.memoire_utilisee(meminfo) == 75.0
    assert surveillance.memoire_utilisee(tmp_path / "absent") is None


def test_alerte_rappel_puis_retour_a_la_normale():
    envois, traces = [], []
    etat = {"memoire": 82.0, "disques": [{"nom": "Données", "pct": 40.0}], "services": [{"nom": "Relais", "ok": True}]}

    def tour(etat, en_cours, t):
        return surveillance.alerter(etat, REGLAGES, en_cours, lambda s, x: envois.append(s),
                                    lambda a, d: traces.append(a), maintenant=t)

    en_cours = tour(etat, {}, 1000)
    assert list(en_cours) == ["memoire"] and envois == ["Mbiling — alerte : Mémoire du serveur utilisée à 82.0 % (seuil 70 %)."]
    en_cours = tour(etat, en_cours, 1000 + 30 * 60)       # avant le rappel : rien de plus
    assert len(envois) == 1
    en_cours = tour(etat, en_cours, 1000 + 61 * 60)       # rappel
    assert len(envois) == 2 and envois[1].startswith("Mbiling — toujours en alerte")
    en_cours = tour({**etat, "memoire": 50.0}, en_cours, 5000)
    assert en_cours == {} and envois[-1] == "Mbiling — retour à la normale"
    assert traces == ["alerte de surveillance", "fin d'alerte de surveillance"]


def test_un_envoi_rate_est_retente_au_tour_suivant():
    traces, envois = [], []
    etat = {"memoire": None, "disques": [], "services": [{"nom": "Relais", "ok": False, "detail": "ConnectError"}]}

    def en_panne(sujet, texte):
        raise OSError("smtp injoignable")

    en_cours = surveillance.alerter(etat, REGLAGES, {}, en_panne, lambda a, d: traces.append(a), maintenant=10)
    assert en_cours["service:Relais"]["dernier_envoi"] == 0 and traces[-1] == "alerte de surveillance non envoyée"
    en_cours = surveillance.alerter(etat, REGLAGES, en_cours, lambda s, x: envois.append(s), lambda a, d: None, maintenant=70)
    assert envois and en_cours["service:Relais"]["dernier_envoi"] == 70


def test_reglages_bornes():
    propres, erreurs = surveillance.verifier_reglages({"memoire_pct": "10", "disque_pct": "80", "rappel_minutes": "5",
                                                       "destinataires": "a@b.c; pas une adresse"})
    assert len(erreurs) == 3
    propres, erreurs = surveillance.verifier_reglages({"memoire_pct": "75", "disque_pct": "80", "rappel_minutes": "120",
                                                       "destinataires": "A@b.c ; d@e.f"})
    assert not erreurs and propres["destinataires"] == "a@b.c, d@e.f"


class FauxServices:
    def __call__(self, requete: httpx.Request) -> httpx.Response:
        if requete.url.host == "relais":
            raise httpx.ConnectError("injoignable")
        return httpx.Response(200, text="ok")


@pytest.fixture
def ecran(tmp_path, monkeypatch):
    for nom in ("MBILING_EMAIL_SERVEUR", "MBILING_EMAIL_MOT_DE_PASSE"):
        monkeypatch.delenv(nom, raising=False)
    comptes, envois = FauxComptesAvecUtilisateurs(), []
    config = Config(url_publique=URL, emetteur=EMETTEUR, comptes_interne=INTERNE, royaume="mbiling",
                    client_secret="s-client", api_secret="s-api", cle="c" * 40, base=tmp_path / "m.db",
                    relais_url="http://relais:8000", relais_jeton="jeton-relais", journal_jeton="jeton-journal", taches=False)

    def ouvrir(roles: list[str]) -> tuple[TestClient, object]:
        comptes.roles = roles
        app = creer_app(config, transport=httpx.MockTransport(comptes), transport_relais=httpx.MockTransport(FauxRelais()),
                        transport_sondes=httpx.MockTransport(FauxServices()),
                        envoyeur_alertes=lambda smtp, mdp, a, sujet, texte: envois.append((a, sujet)))
        client = TestClient(app, base_url="https://exemple.test", follow_redirects=False)
        assert connecter(client, comptes).status_code == 303
        return client, app

    return ouvrir, envois, tmp_path / "m.db"


def test_surveillance_de_bout_en_bout(ecran):
    ouvrir, envois, base = ecran
    support, _ = ouvrir(["management-support"])
    page = support.get("/management/surveillance")
    assert page.status_code == 200 and "Pas encore de mesure" in page.text and "Enregistrer" not in page.text

    client, app = ouvrir(["management-admin"])
    jeton = csrf(client.get("/management/email").text)
    assert client.post("/management/email", data={"csrf": jeton, "serveur": "smtp.exemple.test", "port": "587",
                                                  "starttls": "on", "expediteur": "no-reply@exemple.test",
                                                  "nom_affiche": "Mbiling"}).status_code == 200
    refus = client.post("/management/surveillance", data={"csrf": jeton, "memoire_pct": "5", "disque_pct": "99",
                                                          "rappel_minutes": "60", "destinataires": ""})
    assert refus.status_code == 400
    ok = client.post("/management/surveillance", data={"csrf": jeton, "memoire_pct": "99", "disque_pct": "99",
                                                       "rappel_minutes": "60", "destinataires": "equipe@exemple.test"})
    assert ok.status_code == 200 and "enregistrés" in ok.text

    etat = app.state.surveiller()
    relais = next(s for s in etat["services"] if s["nom"] == "Relais des Mains")
    assert not relais["ok"]
    assert envois == [(["equipe@exemple.test"], "Mbiling — alerte : Le service « Relais des Mains » ne répond pas (ConnectError).")]
    assert "alerte de surveillance" in journal(base)
    page = client.get("/management/surveillance").text
    assert "En panne" in page and "Relais des Mains" in page

    # Page publique : sans connexion, l'état des services seulement.
    public = TestClient(app, base_url="https://exemple.test").get("/etat")
    assert public.status_code == 200 and "Service perturbé" in public.text and "Mémoire" not in public.text

    essai = client.post("/management/surveillance/essai", data={"csrf": jeton})
    assert essai.status_code == 200 and envois[-1][1] == "Mbiling — alerte de test"
