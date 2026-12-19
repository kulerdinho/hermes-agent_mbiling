"""Management, écran Cellules (1a.4) : liste des cellules, réglages, veille, suppression confirmée,
rattachement d'un compte ; chaque changement passe par l'orchestrateur et s'inscrit au journal."""
from __future__ import annotations

import json
import sqlite3

import httpx
import pytest
from fastapi.testclient import TestClient

from mbiling_cloud.management.app import Config, creer_app
from tests.mbiling_cloud.test_management import EMETTEUR, INTERNE, URL, connecter, csrf
from tests.mbiling_cloud.test_management_comptes import MARIE, FauxComptesAvecUtilisateurs, FauxRelais


class FauxOrchestrateur:
    def __init__(self) -> None:
        self.reglages = {"veille_minutes": 30, "cellules_actives_max": 4, "demarrage_secondes": 40, "memoire": "1g",
                         "cpu": 1.0, "affectation": "defaut", "organisation_defaut": "org-test", "intervalle_secondes": 60}
        self.appels: list[tuple[str, str, object]] = []
        self.imposes: dict[str, dict] = {"toutes": {"approvals.mode": "manual"}, "org-ab12cd34": {}}

    def __call__(self, requete: httpx.Request) -> httpx.Response:
        assert requete.headers["authorization"] == "Bearer jeton-orch"
        corps = json.loads(requete.content) if requete.content else None
        self.appels.append((requete.method, requete.url.path, corps))
        if requete.url.path == "/interne/cellules":
            return httpx.Response(200, json={"reglages": self.reglages, "cellules": [
                {"alias": "org-test", "nom": "Organisation de test", "accueil": True, "etat": "active", "activite": 0,
                 "membres": 1, "membres_liste": [{"sub": MARIE, "nom": ""}], "toujours_active": 0, "erreur": None},
                {"alias": "org-ab12cd34", "nom": "Espace de Paul", "accueil": False, "etat": "veille", "activite": 1,
                 "membres": 0, "membres_liste": [], "toujours_active": 0, "erreur": None}]})
        if requete.url.path == "/interne/reglages":
            if corps.get("veille_minutes") == "1":
                return httpx.Response(400, json={"erreurs": ["« veille minutes » doit être un nombre entre 5 et 1440."]})
            self.reglages.update(corps)
            return httpx.Response(200, json=self.reglages)
        if requete.url.path.startswith("/interne/imposes/"):
            from mbiling_cloud.orchestrateur.imposes import charger_catalogue
            nom = requete.url.path.rsplit("/", 1)[1]
            if nom not in self.imposes:
                return httpx.Response(404, json={"erreur": "organisation inconnue"})
            if requete.method == "PUT":
                if nom == "toutes" and corps.get("approvals.mode") is None:
                    return httpx.Response(400, json={"erreurs": ["« Approbation » est toujours imposé."]})
                for cle, valeur in corps.items():
                    if valeur is None:
                        self.imposes[nom].pop(cle, None)
                    else:
                        self.imposes[nom][cle] = valeur
            return httpx.Response(200, json={"catalogue": charger_catalogue(), "communs": self.imposes["toutes"],
                                             "valeurs": self.imposes[nom], "effectifs": {}})
        if requete.url.path == "/interne/consommation":
            return httpx.Response(200, json={"reglages": {**self.reglages, "jetons_par_credit": 1000,
                                                          "quota_message": "Quota atteint."},
                                             "organisations": {"org-test": {
                "mois": "2026-12", "credits": 85, "quota": 100, "pourcent": 85, "atteint": False, "cout_usd": 0.42,
                "credits_par_agent": {"principal": 85}, "credits_par_utilisateur": {MARIE: 85}}}})
        if requete.url.path == "/interne/organisations":
            return httpx.Response(200, json={"alias": "org-nouv1234", "nom": corps["nom"]})
        if requete.url.path == "/interne/cellules/org-ab12cd34/supprimer":
            return httpx.Response(200, json={"archive": "/sauvegardes/org-ab12cd34.tar.gz"})
        if requete.url.path == "/interne/cellules/org-test/supprimer":
            return httpx.Response(409, json={"erreur": "la cellule d'accueil ne se supprime pas"})
        return httpx.Response(200, json={"ok": True})


@pytest.fixture
def ecran(tmp_path, monkeypatch):
    for nom in ("MBILING_EMAIL_SERVEUR", "MBILING_EMAIL_MOT_DE_PASSE"):
        monkeypatch.delenv(nom, raising=False)
    comptes, relais, orch = FauxComptesAvecUtilisateurs(), FauxRelais(), FauxOrchestrateur()
    config = Config(url_publique=URL, emetteur=EMETTEUR, comptes_interne=INTERNE, royaume="mbiling",
                    client_secret="s-client", api_secret="s-api", cle="c" * 40, base=tmp_path / "m.db",
                    relais_url="http://relais:8000", relais_jeton="jeton-relais", journal_jeton="jeton-journal",
                    taches=False, orchestrateur_jeton="jeton-orch")

    def ouvrir(roles: list[str]) -> TestClient:
        comptes.roles = roles
        client = TestClient(creer_app(config, transport=httpx.MockTransport(comptes),
                                      transport_relais=httpx.MockTransport(relais),
                                      transport_orchestrateur=httpx.MockTransport(orch)),
                            base_url="https://exemple.test", follow_redirects=False)
        assert connecter(client, comptes).status_code == 303
        return client

    return ouvrir, orch, tmp_path / "m.db"


def journal(base):
    return [l[0] for l in sqlite3.connect(base).execute("SELECT action FROM journal ORDER BY id")]


def test_l_admin_voit_les_cellules_et_leurs_membres(ecran):
    ouvrir, _, _ = ecran
    page = ouvrir(["management-admin"]).get("/management/cellules")
    assert page.status_code == 200
    assert "Espace de Paul" in page.text and "En veille" in page.text and "marie@exemple.test" in page.text
    assert "Réveiller" in page.text


def test_le_support_voit_sans_pouvoir_agir(ecran):
    ouvrir, orch, _ = ecran
    client = ouvrir(["management-support"])
    page = client.get("/management/cellules")
    assert page.status_code == 200 and "Réveiller" not in page.text
    assert client.post("/management/cellules/org-ab12cd34/reveiller", data={"csrf": csrf(page.text)}).status_code == 403
    assert ouvrir(["management-lecteur"]).get("/management/cellules").status_code == 403


def test_reveiller_et_regler_s_inscrivent_au_journal(ecran):
    ouvrir, orch, base = ecran
    client = ouvrir(["management-admin"])
    jeton = csrf(client.get("/management/cellules").text)
    assert "Réveil demandé" in client.post("/management/cellules/org-ab12cd34/reveiller", data={"csrf": jeton}).text
    refus = client.post("/management/cellules/reglages", data={"csrf": jeton, "veille_minutes": "1", "cellules_actives_max": "4",
                                                               "demarrage_secondes": "40", "memoire": "1g", "cpu": "1",
                                                               "affectation": "defaut", "organisation_defaut": "org-test"})
    assert refus.status_code == 400 and "entre 5 et 1440" in refus.text
    ok = client.post("/management/cellules/reglages", data={"csrf": jeton, "veille_minutes": "15", "cellules_actives_max": "3",
                                                            "demarrage_secondes": "40", "memoire": "768m", "cpu": "1",
                                                            "affectation": "personnelle", "organisation_defaut": "org-test",
                                                            "disque": "20g", "agents_depart": "assistant, veille",
                                                            "demarrer_passerelle": "oui"})
    assert ok.status_code == 200 and orch.reglages["affectation"] == "personnelle"
    assert orch.reglages["agents_depart"] == ["assistant", "veille"] and orch.reglages["demarrer_passerelle"] is True
    assert orch.reglages["disque"] == "20g"
    # Case décochée et champ vidé : aucun agent de départ, passerelle laissée à l'utilisateur.
    client.post("/management/cellules/reglages", data={"csrf": jeton, "veille_minutes": "15", "cellules_actives_max": "3",
                                                      "demarrage_secondes": "40", "memoire": "768m", "cpu": "1", "disque": "20g",
                                                      "affectation": "personnelle", "organisation_defaut": "org-test",
                                                      "agents_depart": ""})
    assert orch.reglages["agents_depart"] == [] and orch.reglages["demarrer_passerelle"] is False
    assert journal(base)[-3:] == ["cellule réveillée", "réglages des cellules modifiés", "réglages des cellules modifiés"]


def test_supprimer_demande_le_nom_de_la_cellule(ecran):
    ouvrir, orch, base = ecran
    client = ouvrir(["management-admin"])
    jeton = csrf(client.get("/management/cellules").text)
    refus = client.post("/management/cellules/org-ab12cd34/supprimer", data={"csrf": jeton, "confirmation": "oui"})
    assert refus.status_code == 400 and not any(a[1].endswith("/supprimer") for a in orch.appels)
    rep = client.post("/management/cellules/org-ab12cd34/supprimer", data={"csrf": jeton, "confirmation": "org-ab12cd34"})
    assert rep.status_code == 200 and "archivées" in rep.text
    assert journal(base)[-1] == "cellule supprimée"
    accueil = client.post("/management/cellules/org-test/supprimer", data={"csrf": jeton, "confirmation": "org-test"})
    assert accueil.status_code == 409 and "accueil" in accueil.text


def test_rattacher_un_compte_par_son_email(ecran):
    ouvrir, orch, base = ecran
    client = ouvrir(["management-admin"])
    jeton = csrf(client.get("/management/cellules").text)
    rep = client.post("/management/cellules/rattacher", data={"csrf": jeton, "email": "marie@exemple.test",
                                                               "organisation": "org-ab12cd34"})
    assert rep.status_code == 200
    assert ("POST", "/interne/membres", {"sub": MARIE, "organisation": "org-ab12cd34", "nom": "marie@exemple.test"}) in orch.appels
    assert journal(base)[-1] == "compte rattaché à une organisation"
    inconnu = client.post("/management/cellules/rattacher", data={"csrf": jeton, "email": "personne@exemple.test",
                                                                   "organisation": "org-test"})
    assert inconnu.status_code == 400


def test_reglages_imposes_communs_et_par_organisation(ecran):
    ouvrir, orch, base = ecran
    lecteur = ouvrir(["management-support"])
    page = lecteur.get("/management/cellules/toutes/imposes")
    assert page.status_code == 200 and "Approbation des commandes à risque" in page.text and "Enregistrer" not in page.text
    client = ouvrir(["management-admin"])
    page = client.get("/management/cellules/org-ab12cd34/imposes")
    assert "Comme toutes les organisations (Manuelle" in page.text
    jeton = csrf(page.text)
    refus = client.post("/management/cellules/toutes/imposes", data={"csrf": jeton, "r:approvals.mode": ""})
    assert refus.status_code == 400 and "toujours imposé" in refus.text
    rep = client.post("/management/cellules/org-ab12cd34/imposes",
                      data={"csrf": jeton, "r:approvals.mode": "off", "r:agent.max_turns": "", "r:memory.memory_enabled": "non"})
    assert rep.status_code == 200 and "tout de suite" in rep.text
    assert ("PUT", "/interne/imposes/org-ab12cd34",
            {"approvals.mode": "off", "agent.max_turns": None, "memory.memory_enabled": "non"}) in orch.appels
    assert journal(base)[-1] == "réglages imposés modifiés"
    assert client.get("/management/cellules/pas-une-org/imposes").status_code == 404


def test_creer_une_organisation(ecran):
    ouvrir, orch, base = ecran
    client = ouvrir(["management-admin"])
    jeton = csrf(client.get("/management/cellules").text)
    assert client.post("/management/cellules/nouvelle", data={"csrf": jeton, "nom": " "}).status_code == 400
    rep = client.post("/management/cellules/nouvelle", data={"csrf": jeton, "nom": "Cabinet Dupont"})
    assert rep.status_code == 200 and "org-nouv1234" in rep.text
    assert ("POST", "/interne/organisations", {"nom": "Cabinet Dupont"}) in orch.appels
    assert journal(base)[-1] == "organisation créée"
    support = ouvrir(["management-support"])
    assert support.post("/management/cellules/nouvelle", data={"csrf": csrf(support.get("/management/cellules").text),
                                                               "nom": "X"}).status_code == 403
