"""Management, écran Premiers pas (lot 2) : le parcours d'accueil d'un nouvel espace se règle ici,
passe par l'orchestrateur (qui le contrôle) et s'inscrit au journal."""
from __future__ import annotations

import json
import html
import sqlite3
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from mbiling_cloud.management.app import Config, creer_app
from mbiling_cloud.orchestrateur import accueil as premiers_pas
from tests.mbiling_cloud.test_management import EMETTEUR, INTERNE, URL, connecter, csrf
from tests.mbiling_cloud.test_management_comptes import FauxComptesAvecUtilisateurs, FauxRelais

DEFAUTS = json.loads((Path(premiers_pas.__file__).parent / "defauts.json").read_text(encoding="utf-8"))["accueil"]


class OrchestrateurPremiersPas:
    """Garde le réglage ``accueil`` comme l'orchestrateur : complété puis contrôlé."""

    def __init__(self) -> None:
        self.accueil = json.loads(json.dumps(DEFAUTS))

    def __call__(self, requete: httpx.Request) -> httpx.Response:
        if requete.url.path != "/interne/reglages":
            return httpx.Response(200, json={"ok": True})
        if requete.method == "PUT":
            nouveau = premiers_pas.complet(DEFAUTS, json.loads(requete.content)["accueil"])
            erreurs = premiers_pas.verifier(nouveau)
            if erreurs:
                return httpx.Response(400, json={"erreurs": erreurs})
            self.accueil = nouveau
        return httpx.Response(200, json={"accueil": self.accueil})


@pytest.fixture
def ecran(tmp_path, monkeypatch):
    for nom in ("MBILING_EMAIL_SERVEUR", "MBILING_EMAIL_MOT_DE_PASSE"):
        monkeypatch.delenv(nom, raising=False)
    comptes, orch = FauxComptesAvecUtilisateurs(), OrchestrateurPremiersPas()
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


def _fichiers_agent() -> dict[str, str]:
    fa = DEFAUTS["fichiers_agent"]
    champs = {"fa:routine_frequence": fa["routine_frequence"], "fa:consigne_routine": fa["consigne_routine"],
              "fa:consigne_demarrage": fa["consigne_demarrage"],
              "fa:frequences": "\n".join(f"{f['programme']} | {f['libelle']}" for f in fa["frequences"])}
    for groupe in ("principal", "membre"):
        champs.update({f"fa:{groupe}:{cle}": texte for cle, texte in fa[groupe].items()})
    return champs


def formulaire(jeton: str, **changes: str) -> dict[str, str]:
    donnees = {"csrf": jeton, "actif": "oui", "autre_api": "oui", "agent_nom": "Directeur",
               "agent_role": DEFAUTS["agent"]["role"], "agent_roles": "\n".join(DEFAUTS["agent"]["roles"]),
               "agent_instructions": DEFAUTS["agent"]["instructions"], "modeles_mbiling": "",
               "f:openai:abonnement": "oui", "f:openai:api": "oui", "f:deepseek:api": "oui",
               "questions": "4", "consigne": DEFAUTS["entretien"]["consigne"], "creer_taches": "oui", "rappel_agent": "oui",
               **{f"t:{cle}": valeur for cle, valeur in DEFAUTS["textes"].items()}, **_fichiers_agent()}
    donnees.update(changes)
    return donnees


def test_l_admin_regle_les_premiers_pas_et_c_est_journalise(ecran):
    ouvrir, orch, base = ecran
    client = ouvrir(["management-admin"])
    page = client.get("/management/premiers-pas")
    assert page.status_code == 200 and "Premiers pas des nouveaux espaces" in page.text
    assert "Directeur" in page.text and "Claude (Anthropic)" in page.text
    rep = client.post("/management/premiers-pas", data=formulaire(
        csrf(page.text), agent_nom="Patron", agent_roles="CEO\nComptable",
        modeles_mbiling="qwen-rapide | Mbiling Rapide | Pour aller vite\nqwen-pro | Mbiling Pro"))
    assert rep.status_code == 200 and "Premiers pas enregistrés" in rep.text
    assert orch.accueil["agent"]["nom"] == "Patron" and orch.accueil["agent"]["roles"] == ["CEO", "Comptable"]
    assert orch.accueil["modeles_mbiling"] == [
        {"id": "qwen-rapide", "libelle": "Mbiling Rapide", "description": "Pour aller vite"},
        {"id": "qwen-pro", "libelle": "Mbiling Pro", "description": ""}]
    # Fournisseurs : seulement les modes cochés ; Claude et Qwen non cochés ne sont pas proposés.
    assert orch.accueil["fournisseurs"] == [{"id": "openai", "modes": ["abonnement", "api"]},
                                            {"id": "deepseek", "modes": ["api"]}]
    assert orch.accueil["rappel_agent"] == {"actif": True}
    actions = [l[0] for l in sqlite3.connect(base).execute("SELECT action FROM journal ORDER BY id")]
    assert actions.count("réglages des premiers pas modifiés") == 1
    # Le rappel après l'accueil se coupe en décochant la case.
    page = client.get("/management/premiers-pas")
    assert "Rappel après l'accueil — titre" in html.unescape(page.text)
    donnees = formulaire(csrf(page.text))
    donnees.pop("rappel_agent")
    assert client.post("/management/premiers-pas", data=donnees).status_code == 200
    assert orch.accueil["rappel_agent"] == {"actif": False}


def test_un_reglage_invalide_est_refuse_avec_le_message_de_l_orchestrateur(ecran):
    ouvrir, orch, _ = ecran
    client = ouvrir(["management-admin"])
    jeton = csrf(client.get("/management/premiers-pas").text)
    rep = client.post("/management/premiers-pas", data=formulaire(jeton, questions="0"))
    assert rep.status_code == 400 and "entre 1 et 8" in rep.text
    assert orch.accueil["entretien"]["questions"] == DEFAUTS["entretien"]["questions"]


def test_le_support_voit_sans_modifier(ecran):
    ouvrir, orch, _ = ecran
    client = ouvrir(["management-support"])
    page = client.get("/management/premiers-pas")
    assert page.status_code == 200 and "Enregistrer" not in page.text
    assert client.post("/management/premiers-pas", data=formulaire(csrf(page.text))).status_code == 403
    assert ouvrir(["management-lecteur"]).get("/management/premiers-pas").status_code == 403


def test_l_admin_regle_les_modeles_des_fichiers_des_agents(ecran):
    ouvrir, orch, _base = ecran
    client = ouvrir(["management-admin"])
    page = client.get("/management/premiers-pas")
    assert "Fichiers des agents" in page.text and "HEARTBEAT.md" in page.text
    rep = client.post("/management/premiers-pas", data=formulaire(
        csrf(page.text), **{"fa:membre:outils": "Utilise le CRM de {organisation}.", "fa:routine_active": "oui",
                            "fa:frequences": "every 2h | 2 h\n0 8 * * 1-5 | Les jours ouvrés 8 h"}))
    assert rep.status_code == 200
    fa = orch.accueil["fichiers_agent"]
    assert fa["membre"]["outils"] == "Utilise le CRM de {organisation}." and fa["routine_active"] is True
    assert fa["frequences"] == [{"programme": "every 2h", "libelle": "2 h"},
                                {"programme": "0 8 * * 1-5", "libelle": "Les jours ouvrés 8 h"}]
    # Une consigne sans {contenu} est refusée par l'orchestrateur.
    rep = client.post("/management/premiers-pas", data=formulaire(csrf(page.text), **{"fa:consigne_routine": "Fais ta routine."}))
    assert rep.status_code == 400 and "{contenu}" in html.unescape(rep.text)
