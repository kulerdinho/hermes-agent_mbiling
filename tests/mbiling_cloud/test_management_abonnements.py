"""États d'abonnement (1b.2) : moteur d'états, tâche de Management (rappel, échéances, emails aux
membres, état poussé à l'orchestrateur) et écran Abonnements."""
from __future__ import annotations

import sqlite3

import httpx
import pytest
from fastapi.testclient import TestClient

from mbiling_cloud import abonnements as ab
from mbiling_cloud.management.app import Config, creer_app
from mbiling_cloud.management.ecran_abonnements import rendre
from tests.mbiling_cloud.test_management import EMETTEUR, INTERNE, URL, connecter, csrf
from tests.mbiling_cloud.test_management_cellules import FauxOrchestrateur, journal
from tests.mbiling_cloud.test_management_comptes import MARIE, FauxComptesAvecUtilisateurs, FauxRelais

R = {"essai_jours": 14, "rappel_jours": 3, "grace_jours": 7, "suspension_jours": 30}
J = ab.JOUR


def test_le_moteur_d_etats():
    essai = ab.nouvel_abonnement(0, R)
    assert essai == {"etat": "essai", "depuis": 0, "echeance": 14 * J}
    assert ab.nouvel_abonnement(0, R, accueil=True)["echeance"] is None
    assert not ab.rappel_du(essai, R, 10 * J) and ab.rappel_du(essai, R, 11 * J)
    assert ab.avancer(essai, R, 13 * J) is None
    impaye = ab.avancer(essai, R, 14 * J)
    assert impaye == {"etat": "impaye", "depuis": 14 * J, "echeance": 21 * J}
    suspendu = ab.avancer(impaye, R, 21 * J)
    assert suspendu["etat"] == "suspendu" and suspendu["echeance"] == 51 * J
    resilie = ab.avancer(suspendu, R, 60 * J)
    assert resilie == {"etat": "resilie", "depuis": 60 * J, "echeance": None}
    assert ab.avancer(resilie, R, 999 * J) is None
    assert ab.avancer({"etat": "actif", "echeance": None}, R, 999 * J) is None
    _, erreurs = ab.verifier_reglages({**R, "essai_jours": "0"})
    assert erreurs and "entre 1 et 365" in erreurs[0]
    assert set(ab.charger_textes()) == {"rappel", *ab.ETATS}


def test_un_texte_mal_ecrit_ne_casse_rien():
    assert rendre("{organisation} {inconnue}", {"organisation": "A"}) == "A {inconnue}"
    assert rendre("accolade { seule", {}) == "accolade { seule"


class Orchestrateur(FauxOrchestrateur):
    """Garde l'état d'abonnement poussé, comme le vrai, et le renvoie dans la liste des cellules."""

    def __init__(self) -> None:
        super().__init__()
        self.abonnements: dict[str, dict] = {}

    def __call__(self, requete: httpx.Request) -> httpx.Response:
        rep = super().__call__(requete)
        chemin = requete.url.path
        if chemin.startswith("/interne/abonnement/"):
            self.abonnements[chemin.rsplit("/", 1)[1]] = self.appels[-1][2]
        if chemin == "/interne/cellules":
            corps = rep.json()
            for c in corps["cellules"]:
                c["abonnement"] = self.abonnements.get(c["alias"])
                if c["alias"] == "org-ab12cd34":
                    c["membres_liste"] = [{"sub": "inconnu", "nom": ""}, {"sub": MARIE, "nom": ""}]
            return httpx.Response(200, json=corps)
        return rep


@pytest.fixture
def ecran(tmp_path, monkeypatch):
    for nom in ("MBILING_EMAIL_SERVEUR", "MBILING_EMAIL_MOT_DE_PASSE"):
        monkeypatch.delenv(nom, raising=False)
    comptes, orch, envois = FauxComptesAvecUtilisateurs(), Orchestrateur(), []
    config = Config(url_publique=URL, emetteur=EMETTEUR, comptes_interne=INTERNE, royaume="mbiling",
                    client_secret="s-client", api_secret="s-api", cle="c" * 40, base=tmp_path / "m.db",
                    relais_url="http://relais:8000", relais_jeton="jeton-relais", journal_jeton="jeton-journal",
                    taches=False, orchestrateur_jeton="jeton-orch")

    def ouvrir(roles: list[str]) -> tuple[TestClient, object]:
        comptes.roles = roles
        app = creer_app(config, transport=httpx.MockTransport(comptes), transport_relais=httpx.MockTransport(FauxRelais()),
                        transport_orchestrateur=httpx.MockTransport(orch),
                        envoyeur_alertes=lambda smtp, mdp, a, sujet, texte: envois.append((a, sujet, texte)))
        client = TestClient(app, base_url="https://exemple.test", follow_redirects=False)
        assert connecter(client, comptes).status_code == 303
        return client, app

    return ouvrir, orch, envois, tmp_path / "m.db"


def test_les_etats_avancent_avec_emails_et_bandeau(ecran):
    ouvrir, orch, envois, base = ecran
    client, app = ouvrir(["management-admin"])
    jeton = csrf(client.get("/management/email").text)
    assert client.post("/management/email", data={"csrf": jeton, "serveur": "smtp.exemple.test", "port": "587",
                                                  "starttls": "on", "expediteur": "no-reply@exemple.test",
                                                  "nom_affiche": "Mbiling"}).status_code == 200
    tourner, t0 = app.state.tourner_abonnements, 1_800_000_000.0
    # Premier tour : l'accueil est actif sans échéance, l'autre organisation commence à l'essai (pas d'email).
    tourner(t0)
    assert orch.abonnements["org-test"] == {"etat": "actif", "echeance": None, "bandeau": ""}
    paul = orch.abonnements["org-ab12cd34"]
    assert paul["etat"] == "essai" and paul["echeance"] == t0 + 14 * J
    assert paul["bandeau"] == "Essai de Mbiling : encore 14 jour(s), jusqu'au 29/01/2027."
    assert envois == [] and "abonnement ouvert" in journal(base)
    # Le bandeau suit les jours restants ; rien n'est repoussé s'il n'a pas changé.
    nb = len(orch.appels)
    tourner(t0 + 60)
    assert not any(c.startswith("/interne/abonnement/") for _, c, _ in orch.appels[nb:])
    tourner(t0 + 2 * J)
    assert "encore 12 jour(s)" in orch.abonnements["org-ab12cd34"]["bandeau"]
    # Rappel avant la fin de l'essai : une fois, aux membres qui ont une adresse.
    tourner(t0 + 11 * J)
    tourner(t0 + 11 * J + 60)
    assert [(a, s) for a, s, _ in envois] == [(["marie@exemple.test"], "Mbiling — votre essai se termine le 29/01/2027")]
    # Fin de l'essai : impayé (email), puis suspendu.
    tourner(t0 + 14 * J)
    assert orch.abonnements["org-ab12cd34"]["etat"] == "impaye" and envois[-1][1] == "Mbiling — paiement en attente"
    assert "Espace de Paul" in envois[-1][2]
    tourner(t0 + 21 * J)
    assert orch.abonnements["org-ab12cd34"]["etat"] == "suspendu"
    assert journal(base).count("abonnement : changement d'état") == 2

    # Écran : l'administrateur réactive pour 30 jours, sans prévenir les membres.
    page = client.get("/management/abonnements")
    assert page.status_code == 200 and "Suspendu" in page.text and "Espace de Paul" in page.text
    jeton = csrf(page.text)
    refus = client.post("/management/abonnements/org-ab12cd34", data={"csrf": jeton, "etat": "actif", "jours": "-1"})
    assert refus.status_code == 400
    ok = client.post("/management/abonnements/org-ab12cd34", data={"csrf": jeton, "etat": "actif", "jours": "30"})
    assert ok.status_code == 200 and "membres non prévenus" in ok.text
    assert orch.abonnements["org-ab12cd34"]["etat"] == "actif" and len(envois) == 3
    assert journal(base)[-1] == "abonnement changé"


def test_reglages_textes_et_droits(ecran):
    ouvrir, orch, envois, base = ecran
    support, _ = ouvrir(["management-support"])
    page = support.get("/management/abonnements")
    assert page.status_code == 200 and "Enregistrer les textes" not in page.text
    assert support.post("/management/abonnements/reglages", data={"csrf": csrf(page.text)}).status_code == 403
    assert ouvrir(["management-lecteur"])[0].get("/management/abonnements").status_code == 403

    client, app = ouvrir(["management-admin"])
    jeton = csrf(client.get("/management/abonnements").text)
    refus = client.post("/management/abonnements/reglages", data={"csrf": jeton, **R, "grace_jours": "500"})
    assert refus.status_code == 400 and "entre 0 et 90" in refus.text
    assert client.post("/management/abonnements/reglages", data={"csrf": jeton, **R, "essai_jours": "30"}).status_code == 200
    app.state.tourner_abonnements(1_800_000_000.0)
    assert orch.abonnements["org-ab12cd34"]["echeance"] == 1_800_000_000.0 + 30 * J
    ok = client.post("/management/abonnements/textes", data={"csrf": jeton, "bandeau:essai": "Essai jusqu'au {date}."})
    assert ok.status_code == 200 and "Textes enregistrés" in ok.text
    assert orch.abonnements["org-ab12cd34"]["bandeau"].startswith("Essai jusqu'au ")
    assert "textes d'abonnement modifiés" in journal(base)
