"""Navigateur du nuage, côté orchestrateur : un Chrome par organisation, accordé par le plan (droit
« navigateur_nuage »), demandé par le Relais seul, sur le réseau isolé de la cellule, arrêté sans demande.
Docker simulé comme dans test_orchestrateur."""
from __future__ import annotations

from tests.mbiling_cloud.test_orchestrateur import JETON, orch  # noqa: F401 — fixture partagée

RELAIS = {"Authorization": "Bearer jeton-relais"}
MANAGEMENT = {"Authorization": f"Bearer {JETON}"}


def _organisation(client, app) -> str:
    alias = client.post("/interne/organisations", json={"nom": "Cabinet"}, headers=MANAGEMENT).json()["alias"]
    app.state.parc.cloisonner(alias)  # son réseau, comme au premier réveil
    return alias


def _plan(client, alias, permis: bool) -> None:
    rep = client.put(f"/interne/droits/{alias}", json={"plan": "essai", "droits": {"navigateur_nuage": permis}},
                     headers=MANAGEMENT)
    assert rep.status_code == 200, rep.text


def test_le_plan_accorde_le_navigateur_du_nuage_et_seul_le_relais_le_demande(orch):  # noqa: F811
    client, _, docker, _, app = orch
    alias = _organisation(client, app)
    nom = f"mbiling-navigateur-{alias}"
    # Par défaut, aucun plan ne l'accorde.
    assert client.post(f"/interne/navigateur-nuage/{alias}", headers=RELAIS).json() == {"permis": False}
    assert nom not in docker.conteneurs
    _plan(client, alias, True)
    assert client.post(f"/interne/navigateur-nuage/{alias}", headers=MANAGEMENT).status_code == 401
    assert client.post(f"/interne/navigateur-nuage/{alias}").status_code == 401
    assert client.post("/interne/navigateur-nuage/inconnue", headers=RELAIS).status_code == 404
    rep = client.post(f"/interne/navigateur-nuage/{alias}", headers=RELAIS)
    assert rep.status_code == 200
    assert rep.json() == {"permis": True, "adresse": f"http://{nom}:9222"}
    c = docker.conteneurs[nom]
    assert c["etat"] == "running"
    spec = c["spec"]
    assert spec["Image"] == "chromedp/headless-shell:stable"
    assert spec["HostConfig"]["Memory"] == 512 * 1024 ** 2
    # Sur le seul réseau de la cellule : les autres organisations ne le voient pas.
    assert list(spec["NetworkingConfig"]["EndpointsConfig"]) == [f"mbiling_cellule_{alias}"]
    # Plan retiré : plus de navigateur.
    _plan(client, alias, False)
    assert client.post(f"/interne/navigateur-nuage/{alias}", headers=RELAIS).status_code == 403


def test_arrete_sans_demande_puis_supprime_avec_l_organisation(orch):  # noqa: F811
    client, _, docker, _, app = orch
    alias = _organisation(client, app)
    _plan(client, alias, True)
    navigateurs = app.state.navigateurs
    heure = [1000.0]
    navigateurs._horloge = lambda: heure[0]
    client.post(f"/interne/navigateur-nuage/{alias}", headers=RELAIS)
    heure[0] += 9 * 60
    assert navigateurs.veiller() == []
    client.post(f"/interne/navigateur-nuage/{alias}", headers=RELAIS)  # une demande le tient éveillé
    heure[0] += 9 * 60
    assert navigateurs.veiller() == []
    heure[0] += 2 * 60
    assert navigateurs.veiller() == [alias]
    assert docker.conteneurs[f"mbiling-navigateur-{alias}"]["etat"] == "exited"
    # Redemandé : il repart.
    client.post(f"/interne/navigateur-nuage/{alias}", headers=RELAIS)
    assert docker.conteneurs[f"mbiling-navigateur-{alias}"]["etat"] == "running"
    assert client.post(f"/interne/cellules/{alias}/supprimer", headers=MANAGEMENT).status_code == 200
    assert f"mbiling-navigateur-{alias}" not in docker.conteneurs


def test_ses_reglages_se_changent_dans_management_et_sont_bornes(orch):  # noqa: F811
    client, *_ = orch
    lu = client.get("/interne/reglages", headers=MANAGEMENT).json()["navigateur_nuage"]
    assert lu["veille_minutes"] == 10 and lu["port"] == 9222
    rep = client.put("/interne/reglages", json={"navigateur_nuage": {"memoire": "9g", "image": "pas une image !"}},
                     headers=MANAGEMENT)
    assert rep.status_code == 400 and len(rep.json()["erreurs"]) == 2
    rep = client.put("/interne/reglages", json={"navigateur_nuage": {"memoire": "1g"}}, headers=MANAGEMENT)
    assert rep.status_code == 200
    # Une valeur changée garde les autres de départ.
    assert rep.json()["navigateur_nuage"]["memoire"] == "1g" and rep.json()["navigateur_nuage"]["veille_minutes"] == 10
