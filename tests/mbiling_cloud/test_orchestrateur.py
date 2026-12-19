"""Orchestrateur des cellules (1a.4) : aiguillage par compte, création d'une cellule par organisation,
réveil, veille, plafond, déconnexion poussée, pilotage par Management. Docker, le serveur de comptes
et les cellules sont simulés (httpx.MockTransport), avec de vrais jetons signés RSA."""
from __future__ import annotations

import json
import re
import time
from pathlib import Path

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from mbiling_cloud.orchestrateur.app import Config, creer_app
from mbiling_cloud.orchestrateur.cellules import ConfigCellules, section_ia

EMETTEUR = "https://exemple.test/comptes/realms/mbiling"
JETON = "jeton-management"


class FauxComptes:
    def __init__(self) -> None:
        self.cle = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        self.panne = False  # serveur de comptes injoignable (délai dépassé)

    def jeton(self, sub: str, **plus) -> str:
        base = {"iss": EMETTEUR, "sub": sub, "iat": int(time.time()), "exp": int(time.time()) + 300, "name": sub.title()}
        return jwt.encode({**base, **plus}, self.cle, algorithm="RS256", headers={"kid": "k1"})

    def __call__(self, requete: httpx.Request) -> httpx.Response:
        if self.panne:
            raise httpx.ReadTimeout("délai dépassé", request=requete)
        if requete.url.path.endswith("/protocol/openid-connect/certs"):
            jwk = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(self.cle.public_key()))
            return httpx.Response(200, json={"keys": [{**jwk, "kid": "k1", "use": "sig", "alg": "RS256"}]})
        return httpx.Response(404)


class FauxDocker:
    def __init__(self, cellules: Path) -> None:
        self.conteneurs: dict[str, dict] = {}
        self.commandes: list[list[str]] = []
        self.echouer: set[str] = set()  # premiers mots des commandes qui sortent en erreur (ex. « pm »)
        self.arrets: list[str] = []
        self.cellules = cellules
        # Services de compose sur le réseau commun, et un réseau d'un autre projet déjà sur la plage.
        self.services = {"mbiling-passerelle-1": "passerelle", "mbiling-relais-1": "relais",
                         "mbiling-orchestrateur-1": "orchestrateur", "mbiling-cellule-1": "cellule"}
        self.reseaux: dict[str, dict] = {
            "mbiling_interne": {"subnet": "172.30.0.0/16", "membres": set(self.services)},
            "autre_projet": {"subnet": "10.213.0.0/28", "membres": set()},
        }

    def reseaux_de(self, nom: str) -> dict:
        return {r: {"Aliases": v.get("alias", {}).get(nom, [])} for r, v in self.reseaux.items() if nom in v["membres"]}

    def __call__(self, requete: httpx.Request) -> httpx.Response:
        chemin, methode = requete.url.path.removeprefix("/v1.43"), requete.method
        if chemin == "/containers/create":
            nom = requete.url.params["name"]
            spec = json.loads(requete.content)
            self.conteneurs[nom] = {"etat": "created", "spec": spec}
            for r in spec.get("NetworkingConfig", {}).get("EndpointsConfig", {}):
                if r not in self.reseaux:
                    return httpx.Response(404, json={"message": f"network {r} not found"})
                self.reseaux[r]["membres"].add(nom)
            return httpx.Response(201, json={"Id": nom})
        if chemin == "/networks" and methode == "GET":
            return httpx.Response(200, json=[{"Name": n, "IPAM": {"Config": [{"Subnet": v["subnet"]}]}}
                                             for n, v in self.reseaux.items()])
        if chemin == "/networks/create":
            corps = json.loads(requete.content)
            self.reseaux[corps["Name"]] = {"subnet": corps["IPAM"]["Config"][0]["Subnet"], "membres": set(),
                                           "labels": corps["Labels"]}
            return httpx.Response(201, json={"Id": corps["Name"]})
        if m := re.fullmatch(r"/networks/([^/]+)/(connect|disconnect)", chemin):
            if m[1] not in self.reseaux:
                return httpx.Response(404)
            corps = json.loads(requete.content)
            qui, membres = corps["Container"], self.reseaux[m[1]]["membres"]
            if m[2] == "connect" and qui in membres:
                return httpx.Response(403, json={"message": "endpoint already exists in network"})
            (membres.add if m[2] == "connect" else membres.discard)(qui)
            alias = self.reseaux[m[1]].setdefault("alias", {})
            alias[qui] = corps.get("EndpointConfig", {}).get("Aliases", []) if m[2] == "connect" else []
            return httpx.Response(200)
        if m := re.fullmatch(r"/networks/([^/]+)", chemin):
            if m[1] not in self.reseaux:
                return httpx.Response(404)
            if methode == "DELETE":
                if self.reseaux[m[1]]["membres"]:
                    return httpx.Response(403, json={"message": "has active endpoints"})
                del self.reseaux[m[1]]
                return httpx.Response(204)
            return httpx.Response(200, json={"Name": m[1], "Containers": {c: {} for c in self.reseaux[m[1]]["membres"]}})
        if m := re.fullmatch(r"/containers/([^/]+)/json", chemin):
            if m[1] in self.services:
                return httpx.Response(200, json={"Name": "/" + m[1], "State": {"Status": "running"},
                                                 "Config": {"Labels": {"com.docker.compose.service": self.services[m[1]]}},
                                                 "NetworkSettings": {"Networks": self.reseaux_de(m[1])}})
            c = self.conteneurs.get(m[1])
            return httpx.Response(200, json={"Name": "/" + m[1], "State": {"Status": c["etat"]}, "Config": {"Labels": {}},
                                             "NetworkSettings": {"Networks": self.reseaux_de(m[1])}}) if c else httpx.Response(404)
        if m := re.fullmatch(r"/containers/([^/]+)/(start|stop|restart)", chemin):
            if m[1] not in self.conteneurs:
                return httpx.Response(404)
            self.conteneurs[m[1]]["etat"] = "exited" if m[2] == "stop" else "running"
            if m[2] == "stop":
                self.arrets.append(m[1])
            return httpx.Response(204)
        if (m := re.fullmatch(r"/containers/([^/]+)", chemin)) and methode == "DELETE":
            self.conteneurs.pop(m[1], None)
            return httpx.Response(204)
        if m := re.fullmatch(r"/containers/([^/]+)/exec", chemin):
            commande = json.loads(requete.content)["Cmd"]
            self.commandes.append(commande)
            if commande[1:3] == ["profile", "create"]:
                org = m[1].removeprefix("mbiling-cellule-")
                (self.cellules / org / "data" / "profiles" / commande[3]).mkdir(parents=True)
            return httpx.Response(201, json={"Id": "e1"})
        if chemin == "/exec/e1/start":
            return httpx.Response(200, content=b"\x01\x00\x00\x00\x00\x00\x00\x02ok")
        if chemin == "/exec/e1/json":
            return httpx.Response(200, json={"ExitCode": 1 if self.commandes[-1][1] in self.echouer else 0})
        return httpx.Response(404)


class FaussesCellules:
    def __init__(self, docker: FauxDocker) -> None:
        self.docker = docker
        self.deconnexions: list[str] = []

    def __call__(self, requete: httpx.Request) -> httpx.Response:
        hote = requete.url.host
        allumee = hote == "cellule" or self.docker.conteneurs.get(hote, {}).get("etat") == "running"
        if not allumee:
            raise httpx.ConnectError("injoignable")
        if requete.url.path == "/api/status":
            return httpx.Response(200, json={})
        if requete.url.path == "/auth/backchannel-logout":
            self.deconnexions.append(hote)
            return httpx.Response(200)
        return httpx.Response(404)


@pytest.fixture
def orch(tmp_path):
    cellules = tmp_path / "cellules"
    modele = tmp_path / "modele"
    (modele / "skins").mkdir(parents=True)
    (modele / "modele-config.yaml").write_text("# remplace la ligne @IA@ par le modèle\n@IA@\n\nterminal:\n  backend: mbiling_mains\n", encoding="utf-8")
    (modele / "skins" / "mbiling.yaml").write_text("name: mbiling\n", encoding="utf-8")
    comptes, docker = FauxComptes(), FauxDocker(cellules)
    reseau_cellules = FaussesCellules(docker)
    config = Config(
        jeton=JETON, cle="o" * 40, base=tmp_path / "orch.db", docker="http://docker:2375",
        comptes_interne="http://comptes:8080/comptes", emetteur=EMETTEUR, royaume="mbiling",
        accueil="org-test", accueil_hote="cellule", taches=False,
        cellules=ConfigCellules(
            image="mbiling-moteur:test", reseau="mbiling_interne", domaine="exemple.test",
            donnees_hote="/srv/donnees", cellules_locales=cellules, depot_hote="/srv/depot", modele=modele,
            sauvegardes=tmp_path / "archives", env_communs={"MBILING_DASHBOARD_OIDC_ISSUER": EMETTEUR},
            ia={"modele": "gpt-test", "url": "https://ia.exemple/v1"},
            cle_ia=("OPENAI_API_KEY", "cle-de-test"), relais_jeton="jeton-relais"))
    app = creer_app(config, transport_comptes=httpx.MockTransport(comptes), transport_docker=httpx.MockTransport(docker),
                    transport_cellules=httpx.MockTransport(reseau_cellules))
    return TestClient(app), comptes, docker, reseau_cellules, app


def aiguiller(client, uri="/api/status", **entetes):
    return client.get("/aiguiller", headers={"X-Forwarded-Uri": uri, **entetes})


def mettre_en_personnel(client, **autres):
    rep = client.put("/interne/reglages", json={"affectation": "personnelle", **autres},
                     headers={"Authorization": f"Bearer {JETON}"})
    assert rep.status_code == 200


def test_sans_identite_on_va_a_la_cellule_d_accueil(orch):
    client, *_ = orch
    rep = aiguiller(client, "/")
    assert rep.status_code == 200 and rep.headers["X-Mbiling-Cellule"] == "cellule"


def test_par_defaut_un_compte_rejoint_l_organisation_de_test(orch):
    client, comptes, docker, _, app = orch
    rep = aiguiller(client, Authorization=f"Bearer {comptes.jeton('u-marie')}")
    assert rep.headers["X-Mbiling-Cellule"] == "cellule"
    assert app.state.stockage.organisation_de("u-marie") == "org-test"
    assert docker.conteneurs == {}


def test_en_mode_personnel_un_compte_recoit_sa_cellule(orch):
    client, comptes, docker, _, app = orch
    mettre_en_personnel(client, agents_depart=["assistant"])
    rep = aiguiller(client, Authorization=f"Bearer {comptes.jeton('u-paul')}")
    alias = app.state.stockage.organisation_de("u-paul")
    assert alias.startswith("org-") and alias != "org-test"
    assert rep.status_code == 200 and rep.headers["X-Mbiling-Cellule"] == f"mbiling-cellule-{alias}"
    spec = docker.conteneurs[f"mbiling-cellule-{alias}"]["spec"]
    env = dict(e.split("=", 1) for e in spec["Env"])
    assert env["MBILING_ORGANISATION"] == alias and env["MBILING_DASHBOARD_PUBLIC_URL"] == "https://exemple.test"
    assert len(env["MBILING_DASHBOARD_SESSION_TOKEN"]) > 20
    assert f"/srv/donnees/cellules/{alias}/data:/opt/data" in spec["HostConfig"]["Binds"]
    assert f"/srv/donnees/cellules/{alias}/gere:/opt/mbiling-gere:ro" in spec["HostConfig"]["Binds"]
    assert env["MBILING_MANAGED_DIR"] == "/opt/mbiling-gere"
    assert spec["HostConfig"]["RestartPolicy"] == {"Name": "no"} and spec["HostConfig"]["Memory"] == 1024 ** 3
    donnees = app.state.parc.dossier(alias)
    config = (donnees / "config.yaml").read_text(encoding="utf-8")
    assert 'base_url: "https://ia.exemple/v1"' in config and "\n@IA@" not in config
    assert config.startswith("# remplace la ligne @IA@ par le modèle\nmodel:")
    for env_fichier in (donnees / ".env", donnees / "profiles" / "assistant" / ".env"):
        texte = env_fichier.read_text(encoding="utf-8")
        assert "OPENAI_API_KEY=cle-de-test" in texte and f"/cdp/jeton-relais/{alias}" in texte
    assert (donnees / "profiles" / "assistant" / "skins" / "mbiling.yaml").exists()
    assert ["mbiling", "profile", "create", "assistant", "--clone"] in docker.commandes
    assert ["mbiling", "-p", "assistant", "config", "set", "display.language", "fr"] in docker.commandes
    # La passerelle (messageries, tâches planifiées) démarre d'office, pour l'agent de base et chaque agent.
    assert ["mbiling", "gateway", "start"] in docker.commandes
    assert ["mbiling", "-p", "assistant", "gateway", "start"] in docker.commandes
    assert env["MBILING_CELLULE_DISQUE"] == "10g"
    assert app.state.stockage.organisation(alias)["prete"] == 1
    # La fois suivante, la cellule est prête : rien n'est recréé.
    avant = len(docker.commandes)
    assert aiguiller(client, Authorization=f"Bearer {comptes.jeton('u-paul')}").headers["X-Mbiling-Cellule"].endswith(alias)
    assert len(docker.commandes) == avant


def test_une_nouvelle_cellule_part_vide_sans_agent_de_depart(orch):
    """Par défaut (réglage « agents de départ » vide dans Management), seul l'agent de base existe."""
    client, comptes, docker, _, app = orch
    mettre_en_personnel(client)
    aiguiller(client, Authorization=f"Bearer {comptes.jeton('u-ines')}")
    alias = app.state.stockage.organisation_de("u-ines")
    assert not [c for c in docker.commandes if c[1:3] == ["profile", "create"]]
    assert not (app.state.parc.dossier(alias) / "profiles").exists() or not any((app.state.parc.dossier(alias) / "profiles").iterdir())
    assert ["mbiling", "gateway", "start"] in docker.commandes
    assert app.state.stockage.organisation(alias)["prete"] == 1


def test_sans_demarrer_passerelle_elle_reste_arretee(orch):
    client, comptes, docker, _, app = orch
    mettre_en_personnel(client, demarrer_passerelle=False)
    aiguiller(client, Authorization=f"Bearer {comptes.jeton('u-ines')}")
    assert not [c for c in docker.commandes if "gateway" in c]


@pytest.mark.parametrize("corps", [{"agents_depart": "assistant"}, {"agents_depart": ["Assistant"]},
                                   {"agents_depart": ["default"]}, {"agents_depart": ["a", "a"]},
                                   {"demarrer_passerelle": "oui"}, {"disque": "10t"}, {"disque": "1k"}])
def test_reglages_des_cellules_invalides_refuses(orch, corps):
    client, *_ = orch
    rep = client.put("/interne/reglages", json=corps, headers={"Authorization": f"Bearer {JETON}"})
    assert rep.status_code == 400


def test_un_jeton_expire_aiguille_encore_mais_un_faux_jeton_non(orch):
    client, comptes, docker, _, app = orch
    mettre_en_personnel(client)
    expire = comptes.jeton("u-paul", exp=int(time.time()) - 3600)
    assert aiguiller(client, Authorization=f"Bearer {expire}").headers["X-Mbiling-Cellule"].startswith("mbiling-cellule-")
    autre_cle = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    faux = jwt.encode({"iss": EMETTEUR, "sub": "u-paul"}, autre_cle, algorithm="RS256", headers={"kid": "k1"})
    assert aiguiller(client, Authorization=f"Bearer {faux}").headers["X-Mbiling-Cellule"] == "cellule"


def test_serveur_de_comptes_injoignable_on_patiente_sans_aller_a_la_cellule_d_accueil(orch):
    """Un jeton valide qu'on ne peut pas vérifier (clés illisibles) n'est JAMAIS envoyé à la cellule
    d'accueil : elle l'accepterait et montrerait l'espace d'une autre organisation."""
    client, comptes, _, _, app = orch
    mettre_en_personnel(client)
    comptes.panne = True
    rep = aiguiller(client, "/", Authorization=f"Bearer {comptes.jeton('u-lea')}", Accept="text/html")
    assert rep.status_code == 503
    assert "X-Mbiling-Cellule" not in rep.headers
    assert app.state.stockage.organisation_de("u-lea") is None


def test_la_page_d_attente_a_le_logo_qui_tourne_et_se_recharge_seule(orch):
    client, comptes, docker, _, app = orch
    mettre_en_personnel(client)
    app.state.parc.assurer = lambda alias, attente: False
    rep = aiguiller(client, "/", Authorization=f"Bearer {comptes.jeton('u-max')}", Accept="text/html")
    assert rep.status_code == 503
    assert "Votre espace démarre…" in rep.text
    assert "Cela prend quelques secondes. La page se recharge toute seule." in rep.text
    assert "/site/assets/mbiling-320.png" in rep.text and "@keyframes tourne" in rep.text
    assert "#141317" in rep.text and "#f4f3f1" in rep.text  # identité du site, sombre et clair


def test_le_cookie_et_le_ticket_websocket_aiguillent_aussi(orch):
    client, comptes, _, _, app = orch
    mettre_en_personnel(client)
    client.cookies.set("__Host-mbiling_session_at", comptes.jeton("u-paul"))
    cible = aiguiller(client).headers["X-Mbiling-Cellule"]
    client.cookies.clear()
    alias = app.state.stockage.organisation_de("u-paul")
    assert cible == f"mbiling-cellule-{alias}"
    assert aiguiller(client, f"/api/ws?ticket={alias}.aleatoire").headers["X-Mbiling-Cellule"] == cible
    assert aiguiller(client, "/api/ws?ticket=org-inconnue.x").headers["X-Mbiling-Cellule"] == "cellule"


def test_la_connexion_reste_toujours_sur_l_accueil(orch):
    client, comptes, docker, _, _ = orch
    mettre_en_personnel(client)
    rep = aiguiller(client, "/auth/native/token", Authorization=f"Bearer {comptes.jeton('u-paul')}")
    assert rep.headers["X-Mbiling-Cellule"] == "cellule" and docker.conteneurs == {}


def test_veille_puis_reveil(orch):
    client, comptes, docker, _, app = orch
    mettre_en_personnel(client)
    jeton = comptes.jeton("u-paul")
    aiguiller(client, Authorization=f"Bearer {jeton}")
    alias = app.state.stockage.organisation_de("u-paul")
    parc = app.state.parc
    assert parc.veiller() == []  # activité récente
    parc._activite[alias] = time.time() - 31 * 60
    assert parc.veiller() == [alias]
    assert docker.conteneurs[f"mbiling-cellule-{alias}"]["etat"] == "exited"
    rep = aiguiller(client, Authorization=f"Bearer {jeton}")
    assert rep.status_code == 200 and docker.conteneurs[f"mbiling-cellule-{alias}"]["etat"] == "running"


def test_toujours_active_ne_dort_jamais(orch):
    client, comptes, docker, _, app = orch
    mettre_en_personnel(client)
    aiguiller(client, Authorization=f"Bearer {comptes.jeton('u-paul')}")
    alias = app.state.stockage.organisation_de("u-paul")
    assert client.post(f"/interne/cellules/{alias}/toujours", json={"active": True},
                       headers={"Authorization": f"Bearer {JETON}"}).status_code == 200
    app.state.parc._activite[alias] = 0
    app.state.stockage.marquer(alias, activite=0)
    assert app.state.parc.veiller() == []


def test_le_plafond_endort_la_moins_recente(orch):
    client, comptes, docker, _, app = orch
    mettre_en_personnel(client)
    client.put("/interne/reglages", json={"cellules_actives_max": 1}, headers={"Authorization": f"Bearer {JETON}"})
    aiguiller(client, Authorization=f"Bearer {comptes.jeton('u-a')}")
    premiere = app.state.stockage.organisation_de("u-a")
    aiguiller(client, Authorization=f"Bearer {comptes.jeton('u-b')}")
    assert docker.arrets == [f"mbiling-cellule-{premiere}"]


def test_la_deconnexion_poussee_va_a_toutes_les_cellules_allumees(orch):
    client, comptes, docker, cellules, app = orch
    mettre_en_personnel(client)
    aiguiller(client, Authorization=f"Bearer {comptes.jeton('u-paul')}")
    alias = app.state.stockage.organisation_de("u-paul")
    rep = client.post("/interne/backchannel-logout", data={"logout_token": "x.y.z"})
    assert rep.status_code == 200
    assert sorted(cellules.deconnexions) == sorted(["cellule", f"mbiling-cellule-{alias}"])


def test_management_pilote_et_supprime_avec_archive(orch, tmp_path):
    client, comptes, docker, _, app = orch
    mettre_en_personnel(client)
    aiguiller(client, Authorization=f"Bearer {comptes.jeton('u-paul')}")
    alias = app.state.stockage.organisation_de("u-paul")
    entete = {"Authorization": f"Bearer {JETON}"}
    assert client.get("/interne/cellules").status_code == 401
    liste = client.get("/interne/cellules", headers=entete).json()
    lignes = {c["alias"]: c for c in liste["cellules"]}
    assert lignes["org-test"]["accueil"] and lignes[alias]["etat"] == "active" and lignes[alias]["membres"] == 1
    assert client.post("/interne/cellules/org-test/supprimer", headers=entete).status_code == 409
    rep = client.post(f"/interne/cellules/{alias}/supprimer", headers=entete)
    assert rep.status_code == 200 and Path(rep.json()["archive"]).exists()
    assert f"mbiling-cellule-{alias}" not in docker.conteneurs
    assert not (tmp_path / "cellules" / alias).exists()
    assert app.state.stockage.organisation_de("u-paul") is None


def test_les_reglages_sont_bornes(orch):
    client, *_ = orch
    entete = {"Authorization": f"Bearer {JETON}"}
    rep = client.put("/interne/reglages", json={"veille_minutes": 1, "memoire": "64g", "affectation": "tous"}, headers=entete)
    assert rep.status_code == 400 and len(rep.json()["erreurs"]) == 3
    assert client.put("/interne/reglages", json={"veille_minutes": 10}, headers=entete).json()["veille_minutes"] == 10


def test_les_reglages_imposes_sont_ecrits_pour_chaque_cellule(orch, tmp_path):
    client, comptes, docker, _, app = orch
    import mbiling_yaml as yaml
    entete = {"Authorization": f"Bearer {JETON}"}

    def gere(alias):
        return yaml.safe_load((tmp_path / "cellules" / alias / "gere" / "config.yaml").read_text(encoding="utf-8"))

    # Valeurs de départ du catalogue, pour la cellule d'accueil comprise.
    depart = gere("org-test")
    assert depart.pop("mbiling")["accueil"]["actif"] is True  # premiers pas (lot 2), testés à part
    assert depart == {"terminal": {"backend": "mbiling_mains"},
                                "approvals": {"mode": "manual", "cron_mode": "deny"},
                                "mains": {"approbation": "risque"},
                                "platforms": {"webhook": {"extra": {"public_url": "https://exemple.test/entrant/org-test"}}},
                                # 1b.5 : l'IA d'essai en bascule, avec sa propre variable de clé.
                                "fallback_providers": [{"provider": "custom", "base_url": "https://ia.exemple/v1",
                                                        "model": "gpt-test", "key_env": "MBILING_IA_ESSAI_CLE"}]}
    # Une organisation personnelle hérite des valeurs communes.
    mettre_en_personnel(client)
    aiguiller(client, Authorization=f"Bearer {comptes.jeton('u-lea')}")
    alias = app.state.stockage.organisation_de("u-lea")
    assert gere(alias)["approvals"]["mode"] == "manual"
    # Refus : valeur inconnue, nombre hors bornes, réglage toujours imposé laissé libre, réglage hors catalogue.
    rep = client.put("/interne/imposes/toutes", json={"approvals.mode": None, "agent.max_turns": "2",
                                                       "approvals.cron_mode": "peut-etre", "terminal.backend": "local"}, headers=entete)
    assert rep.status_code == 400 and len(rep.json()["erreurs"]) == 4
    # Commun : appliqué tout de suite à toutes les cellules, sans redémarrage.
    rep = client.put("/interne/imposes/toutes", json={"approvals.mode": "smart", "approvals.cron_mode": None,
                                                       "agent.max_turns": "60"}, headers=entete)
    assert rep.status_code == 200
    for a in ("org-test", alias):
        assert gere(a)["approvals"] == {"mode": "smart"} and gere(a)["agent"] == {"max_turns": 60}
    # Une organisation remplace la valeur commune, pour elle seule ; « vide » revient à la valeur commune.
    rep = client.put(f"/interne/imposes/{alias}", json={"approvals.mode": "off", "memory.memory_enabled": "non"}, headers=entete)
    assert rep.json()["effectifs"]["approvals.mode"] == "off"
    assert gere(alias)["approvals"]["mode"] == "off" and gere(alias)["memory"] == {"memory_enabled": False}
    assert gere("org-test")["approvals"]["mode"] == "smart"
    client.put(f"/interne/imposes/{alias}", json={"approvals.mode": ""}, headers=entete)
    assert gere(alias)["approvals"]["mode"] == "smart"
    assert client.get("/interne/imposes/org-inconnue", headers=entete).status_code == 404


def test_l_ia_d_essai_est_le_secours_et_sa_cle_a_son_propre_nom():
    from mbiling_cloud.orchestrateur.cellules import secours_ia
    ia = {"modele": "m", "secours": "petit", "url": "https://ia/v1"}
    assert secours_ia(ia, True) == [{"provider": "custom", "base_url": "https://ia/v1", "model": "petit",
                                     "key_env": "MBILING_IA_ESSAI_CLE"}]
    assert "key_env" not in secours_ia(ia, False)[0]
    assert secours_ia({"modele": "m"}, True) == []


def test_section_ia_sans_passerelle():
    assert section_ia({"modele": "anthropic:claude"}) == 'model: "anthropic:claude"\n'


def test_le_ticket_websocket_porte_l_organisation(monkeypatch):
    from mbiling_cli.dashboard_auth import ws_tickets
    monkeypatch.setenv("MBILING_ORGANISATION", "org-abc")
    ticket = ws_tickets.mint_ticket(user_id="u", provider="p")
    assert ticket.startswith("org-abc.") and ws_tickets.consume_ticket(ticket)["user_id"] == "u"
    monkeypatch.delenv("MBILING_ORGANISATION")
    assert "." not in ws_tickets.mint_ticket(user_id="u", provider="p")


def test_les_droits_du_plan_deviennent_des_reglages_imposes_et_limitent_les_membres(orch, tmp_path):
    client, comptes, docker, _, app = orch
    import mbiling_yaml as yaml
    entete = {"Authorization": f"Bearer {JETON}"}

    def gere(alias):
        return yaml.safe_load((tmp_path / "cellules" / alias / "gere" / "config.yaml").read_text(encoding="utf-8"))

    tous_droits = {"utilisateurs_max": 2, "etapes_max": 100, "sous_agents_paralleles": None, "memoire_agent": False,
                   "messageries": False, "credits_ia_mois": None}
    refus = client.put("/interne/droits/toutes", json={"plan": "essai", "droits": {**tous_droits, "etapes_max": 1}},
                       headers=entete)
    assert refus.status_code == 400
    assert client.put("/interne/droits/toutes", json={"plan": "essai", "droits": tous_droits}, headers=entete).status_code == 200
    g = gere("org-test")
    assert g["agent"] == {"max_turns": 100} and g["memory"] == {"memory_enabled": False}
    assert "delegation" not in g  # limite vide : rien d'imposé
    # Les réglages imposés propres à l'organisation passent avant le plan.
    client.put("/interne/imposes/org-test", json={"agent.max_turns": "40"}, headers=entete)
    assert gere("org-test")["agent"] == {"max_turns": 40}
    client.put("/interne/imposes/org-test", json={"agent.max_turns": None}, headers=entete)
    # Plan propre à l'organisation, visible dans la liste.
    client.put("/interne/droits/org-test", json={"plan": "equipe", "droits": {**tous_droits, "etapes_max": 250}}, headers=entete)
    assert gere("org-test")["agent"] == {"max_turns": 250}
    ligne = next(c for c in client.get("/interne/cellules", headers=entete).json()["cellules"] if c["alias"] == "org-test")
    assert ligne["plan"] == "equipe" and ligne["plan_propre"] is True
    # Limite de membres : 2 au plus.
    for sub in ("u-1", "u-2"):
        assert client.post("/interne/membres", json={"sub": sub, "organisation": "org-test"}, headers=entete).status_code == 200
    plein = client.post("/interne/membres", json={"sub": "u-3", "organisation": "org-test"}, headers=entete)
    assert plein.status_code == 409 and "maximum" in plein.json()["erreur"]
    assert client.post("/interne/membres", json={"sub": "u-1", "organisation": "org-test"}, headers=entete).status_code == 200
    # Retour au plan par défaut.
    assert client.delete("/interne/droits/org-test", headers=entete).status_code == 200
    assert gere("org-test")["agent"] == {"max_turns": 100}


def test_un_abonnement_suspendu_ferme_l_acces_et_le_bandeau_suit(orch):
    client, comptes, docker, _, app = orch
    entete = {"Authorization": f"Bearer {JETON}"}
    mettre_en_personnel(client)
    jeton = comptes.jeton("u-lea")
    assert aiguiller(client, Authorization=f"Bearer {jeton}").status_code == 200
    alias = app.state.stockage.organisation_de("u-lea")
    # Sans état poussé : actif, pas de bandeau.
    rep = client.get("/mbiling/abonnement", headers={"Authorization": f"Bearer {jeton}"})
    assert rep.json()["etat"] == "actif" and rep.json()["bloque"] is False
    assert client.get("/mbiling/abonnement").status_code == 401
    # Management pousse « impayé » : l'accès reste ouvert, le bandeau prévient.
    assert client.put(f"/interne/abonnement/{alias}", json={"etat": "inconnu"}, headers=entete).status_code == 400
    assert client.put(f"/interne/abonnement/{alias}", json={"etat": "impaye", "echeance": 1.7e9,
                                                           "bandeau": "Paiement en attente"}, headers=entete).status_code == 200
    assert aiguiller(client, Authorization=f"Bearer {jeton}").status_code == 200
    rep = client.get("/mbiling/abonnement", headers={"Authorization": f"Bearer {jeton}"}).json()
    assert rep == {"etat": "impaye", "echeance": 1.7e9, "bandeau": "Paiement en attente", "libelle": "Impayé", "bloque": False}
    # Suspendu : page 402, la cellule est endormie et n'est pas réveillée.
    client.put(f"/interne/abonnement/{alias}", json={"etat": "suspendu", "bandeau": "Espace <suspendu>"}, headers=entete)
    bloque = aiguiller(client, "/", Authorization=f"Bearer {jeton}", Accept="text/html")
    assert bloque.status_code == 402 and "Espace &lt;suspendu&gt;" in bloque.text
    assert aiguiller(client, Authorization=f"Bearer {jeton}").json()["erreur"] == "abonnement_suspendu"
    assert aiguiller(client, "/auth/login", Authorization=f"Bearer {jeton}").status_code == 200  # connexion toujours possible
    ligne = next(c for c in client.get("/interne/cellules", headers=entete).json()["cellules"] if c["alias"] == alias)
    assert ligne["abonnement"]["etat"] == "suspendu" and ligne["etat"] != "active"
    # Réactivé : l'accès revient.
    client.put(f"/interne/abonnement/{alias}", json={"etat": "actif"}, headers=entete)
    assert aiguiller(client, Authorization=f"Bearer {jeton}").status_code == 200


def test_management_cree_une_organisation_que_l_on_reveille(orch):
    client, comptes, docker, _, app = orch
    entete = {"Authorization": f"Bearer {JETON}"}
    assert client.post("/interne/organisations", json={"nom": ""}, headers=entete).status_code == 400
    assert client.post("/interne/organisations", json={"nom": "Cabinet"}).status_code == 401
    alias = client.post("/interne/organisations", json={"nom": "Cabinet Dupont"}, headers=entete).json()["alias"]
    assert app.state.stockage.organisation(alias)["nom"] == "Cabinet Dupont"
    assert client.post(f"/interne/cellules/{alias}/reveiller", headers=entete).status_code == 200
    for _ in range(100):  # le réveil se fait en arrière-plan
        if f"mbiling-cellule-{alias}" in docker.conteneurs:
            break
        time.sleep(0.05)
    assert f"mbiling-cellule-{alias}" in docker.conteneurs


def test_chaque_cellule_sur_son_reseau_isole(orch):
    """1e.2 : une cellule d'organisation a son propre réseau, où seuls la passerelle, le Relais et
    l'orchestrateur la rejoignent ; deux cellules ne se voient pas ; le réseau part avec la cellule."""
    client, comptes, docker, _, app = orch
    mettre_en_personnel(client)
    aiguiller(client, Authorization=f"Bearer {comptes.jeton('u-paul')}")
    aiguiller(client, Authorization=f"Bearer {comptes.jeton('u-zoe')}")
    paul, zoe = app.state.stockage.organisation_de("u-paul"), app.state.stockage.organisation_de("u-zoe")
    rp, rz = docker.reseaux[f"mbiling_cellule_{paul}"], docker.reseaux[f"mbiling_cellule_{zoe}"]
    services = {"mbiling-passerelle-1", "mbiling-relais-1", "mbiling-orchestrateur-1"}
    assert rp["membres"] == services | {f"mbiling-cellule-{paul}"}
    assert rz["membres"] == services | {f"mbiling-cellule-{zoe}"}
    assert f"mbiling-cellule-{paul}" not in docker.reseaux["mbiling_interne"]["membres"]
    # Petits sous-réseaux distincts, hors de celui déjà pris par un autre projet.
    assert {rp["subnet"], rz["subnet"]} == {"10.213.0.16/28", "10.213.0.32/28"}
    # La cellule joint les services par leur nom de service (``relais:8000``), pas par celui du conteneur.
    assert rp["alias"]["mbiling-relais-1"] == ["relais"] and rp["alias"]["mbiling-orchestrateur-1"] == ["orchestrateur"]
    # Une cellule d'avant 1e.2 (sur le réseau commun) est migrée ; un service recréé est relié de nouveau.
    docker.reseaux["mbiling_interne"]["membres"].add(f"mbiling-cellule-{paul}")
    rp["membres"].discard("mbiling-passerelle-1")
    rp["alias"]["mbiling-relais-1"] = []  # relié sans son nom de service (défaut vu sur le serveur)
    app.state.parc.cloisonner_tous()
    assert f"mbiling-cellule-{paul}" not in docker.reseaux["mbiling_interne"]["membres"]
    assert "mbiling-passerelle-1" in rp["membres"]
    assert rp["alias"]["mbiling-relais-1"] == ["relais"]
    rep = client.post(f"/interne/cellules/{paul}/supprimer", headers={"Authorization": f"Bearer {JETON}"})
    assert rep.status_code == 200 and f"mbiling_cellule_{paul}" not in docker.reseaux


def test_mon_compte_donne_le_plan_ses_droits_et_l_abonnement_de_mon_organisation(orch):
    client, comptes, _, _, app = orch
    entete = {"Authorization": f"Bearer {JETON}"}
    mettre_en_personnel(client)
    jeton = comptes.jeton("u-lea")
    assert client.get("/mbiling/compte").status_code == 401
    # Rien de poussé : pas de plan, abonnement actif, crédits à zéro.
    vide = client.get("/mbiling/compte", headers={"Authorization": f"Bearer {jeton}"}).json()
    assert vide["plan"] is None and vide["abonnement"]["etat"] == "actif" and vide["consommation"]["credits"] == 0
    assert vide["organisation"]["membres"] == 1
    alias = app.state.stockage.organisation_de("u-lea")
    droits = {"utilisateurs_max": 3, "etapes_max": 150, "sous_agents_paralleles": None, "memoire_agent": True,
              "messageries": True, "credits_ia_mois": 5000}
    assert client.put(f"/interne/droits/{alias}", headers=entete, json={
        "plan": "solo", "droits": droits, "libelle": "Solo",
        "commercial": {"prix": 15000, "devise": "XOF", "periode": "mois", "accroche": "pas transmis", "visible": True},
    }).status_code == 200
    client.put(f"/interne/abonnement/{alias}", json={"etat": "essai", "echeance": 1.8e9}, headers=entete)
    compte = client.get("/mbiling/compte", headers={"Authorization": f"Bearer {jeton}"}).json()
    assert compte["plan"] == {"id": "solo", "libelle": "Solo", "prix": 15000, "devise": "XOF", "periode": "mois"}
    assert compte["abonnement"] == {"etat": "essai", "libelle": "Essai", "echeance": 1.8e9, "bloque": False}
    par_cle = {d["cle"]: d for d in compte["droits"]}
    assert par_cle["etapes_max"]["valeur"] == 150 and par_cle["etapes_max"]["libelle"] == "Étapes par demande"
    assert par_cle["sous_agents_paralleles"]["valeur"] is None and par_cle["memoire_agent"]["valeur"] is True
    # Un autre compte, dans une autre organisation, ne voit pas ce plan.
    autre = client.get("/mbiling/compte", headers={"Authorization": f"Bearer {comptes.jeton('u-marc')}"}).json()
    assert autre["plan"] is None
    assert compte["management"] is False and autre["management"] is False


def test_mon_compte_signale_un_role_de_management(orch):
    client, comptes, _, _, _ = orch
    mettre_en_personnel(client)
    admin = comptes.jeton("u-ines", realm_access={"roles": ["default-roles-mbiling", "management-admin"]})
    simple = comptes.jeton("u-paul", realm_access={"roles": ["default-roles-mbiling"]})
    assert client.get("/mbiling/compte", headers={"Authorization": f"Bearer {admin}"}).json()["management"] is True
    assert client.get("/mbiling/compte", headers={"Authorization": f"Bearer {simple}"}).json()["management"] is False
    # Lecteur : rôle de Management, mais ni administrateur ni modérateur.
    lecteur = comptes.jeton("u-zoe", realm_access={"roles": ["management-lecteur"]})
    assert client.get("/mbiling/compte", headers={"Authorization": f"Bearer {lecteur}"}).json()["management"] is False
    moderateur = comptes.jeton("u-max", realm_access={"roles": ["management-support"]})
    assert client.get("/mbiling/compte", headers={"Authorization": f"Bearer {moderateur}"}).json()["management"] is True


def _entete():
    return {"Authorization": f"Bearer {JETON}"}


def test_les_premiers_pas_partent_des_valeurs_de_depart_et_vont_dans_chaque_cellule(orch, tmp_path):
    client, comptes, *_ = orch
    import mbiling_yaml as yaml
    accueil = client.get("/interne/reglages", headers=_entete()).json()["accueil"]
    assert accueil["actif"] is True and accueil["agent"]["nom"] and accueil["modeles_mbiling"] == []
    assert {f["id"] for f in accueil["fournisseurs"]} == {"openai", "anthropic", "qwen", "deepseek"}
    # Un réglage partiel est complété par les valeurs de départ, puis écrit tout de suite dans les cellules.
    rep = client.put("/interne/reglages", headers=_entete(), json={"accueil": {
        "agent": {"nom": "Patron"}, "modeles_mbiling": [{"id": "gpt-test", "libelle": "Mbiling Rapide", "description": ""}],
        "fournisseurs": [{"id": "deepseek", "modes": ["api"]}]}})
    assert rep.status_code == 200, rep.text
    apres = rep.json()["accueil"]
    assert apres["agent"]["nom"] == "Patron" and apres["agent"]["role"] == accueil["agent"]["role"]
    gere = yaml.safe_load((tmp_path / "cellules" / "org-test" / "gere" / "config.yaml").read_text(encoding="utf-8"))
    assert gere["mbiling"]["accueil"]["agent"]["nom"] == "Patron"
    assert gere["mbiling"]["accueil"]["fournisseurs"] == [{"id": "deepseek", "modes": ["api"]}]


@pytest.mark.parametrize("accueil", [
    {"fournisseurs": [{"id": "anthropic", "modes": ["abonnement"]}]},  # le moteur ne sait pas le faire
    {"fournisseurs": [{"id": "mistral", "modes": ["api"]}]},
    {"modeles_mbiling": [{"id": "a b", "libelle": "x"}]},
    {"modeles_mbiling": [{"id": "m", "libelle": "x"}, {"id": "m", "libelle": "y"}]},
    {"entretien": {"questions": 0}},
    {"agent": {"nom": ""}},
    {"actif": "oui"},
])
def test_des_premiers_pas_invalides_sont_refuses(orch, accueil):
    client, *_ = orch
    rep = client.put("/interne/reglages", headers=_entete(), json={"accueil": accueil})
    assert rep.status_code == 400 and rep.json()["erreurs"]


def test_le_membre_nomme_son_organisation(orch):
    client, comptes, _, _, app = orch
    mettre_en_personnel(client)
    jeton = comptes.jeton("u-lea")
    json_ = {"Authorization": f"Bearer {jeton}", "Content-Type": "application/json"}
    assert client.post("/mbiling/organisation", json={"nom": "Cabinet Léa"}).status_code == 401
    # Pas de JSON, ou une autre origine : refusé (formulaire d'un autre site).
    assert client.post("/mbiling/organisation", headers={"Authorization": f"Bearer {jeton}"},
                       data={"nom": "Cabinet Léa"}).status_code == 403
    assert client.post("/mbiling/organisation", headers={**json_, "Origin": "https://mechant.example"},
                       json={"nom": "Cabinet Léa"}).status_code == 403
    assert client.post("/mbiling/organisation", headers=json_, json={"nom": "x"}).status_code == 400
    rep = client.post("/mbiling/organisation", headers={**json_, "Origin": "http://testserver"},
                      json={"nom": "  Cabinet   Léa "})
    assert rep.status_code == 200 and rep.json() == {"nom": "Cabinet Léa"}
    compte = client.get("/mbiling/compte", headers={"Authorization": f"Bearer {jeton}"}).json()
    assert compte["organisation"]["nom"] == "Cabinet Léa"
    # Un autre compte renomme la sienne, pas celle de Léa.
    client.post("/mbiling/organisation", headers={"Authorization": f"Bearer {comptes.jeton('u-marc')}",
                                                  "Content-Type": "application/json"}, json={"nom": "Atelier Marc"})
    assert app.state.stockage.organisation(app.state.stockage.organisation_de("u-lea"))["nom"] == "Cabinet Léa"


def test_l_accueil_annonce_le_nombre_de_questions_par_ses_textes_reglables():
    """L'utilisateur sait d'avance combien de questions l'agent posera : le nombre vient du réglage."""
    defauts = json.loads((Path(__file__).resolve().parents[2] / "mbiling_cloud/orchestrateur/defauts.json")
                         .read_text(encoding="utf-8"))["accueil"]
    assert "{questions}" in defauts["textes"]["entretien_aide"]
    assert "annonçant que tu vas poser {questions} questions" in defauts["entretien"]["consigne"]


# --- Extensions des cellules (voix, dictée, recherche…) ---------------------------------------------

def test_une_nouvelle_cellule_recoit_ses_reglages_et_extensions_de_depart(orch):
    client, comptes, docker, _, app = orch
    mettre_en_personnel(client, agents_depart=["assistant"])
    aiguiller(client, Authorization=f"Bearer {comptes.jeton('u-zoe')}")
    alias = app.state.stockage.organisation_de("u-zoe")
    app.state.parc.attendre_extensions(alias, 10)
    assert ["mbiling", "config", "set", "tts.edge.voice", "fr-FR-DeniseNeural"] in docker.commandes
    assert ["mbiling", "-p", "assistant", "config", "set", "stt.language", "fr"] in docker.commandes
    assert ["mbiling", "config", "set", "stt.local.unload_after_idle_seconds", "600"] in docker.commandes
    installe = [c for c in docker.commandes if c[1:3] == ["pm", "install"]]
    assert installe == [["mbiling", "pm", "install", "--extra", "edge-tts", "--extra", "stt-whisper",
                         "--extra", "ddgs", "--extra", "documents-pdf"]]
    # Installées APRÈS l'ouverture de l'espace (en fond) : le nouveau compte n'attend pas l'installation.
    assert docker.commandes.index(installe[0]) > docker.commandes.index(["mbiling", "gateway", "start"])
    assert app.state.stockage.organisation(alias)["prete"] == 1


def test_un_echec_d_installation_ne_bloque_pas_l_espace(orch):
    client, comptes, docker, _, app = orch
    docker.echouer.add("pm")
    mettre_en_personnel(client)
    aiguiller(client, Authorization=f"Bearer {comptes.jeton('u-ines')}")
    alias = app.state.stockage.organisation_de("u-ines")
    assert app.state.stockage.organisation(alias)["prete"] == 1
    assert ["mbiling", "gateway", "start"] in docker.commandes


def test_les_extensions_de_depart_viennent_du_plan_de_l_organisation(orch):
    client, comptes, docker, _, app = orch
    mettre_en_personnel(client)
    assert client.put("/interne/droits/toutes", headers=_entete(), json={
        "plan": "essai", "droits": {"extensions_depart": "edge-tts youtube"}}).status_code == 200
    aiguiller(client, Authorization=f"Bearer {comptes.jeton('u-ines')}")
    app.state.parc.attendre_extensions(app.state.stockage.organisation_de("u-ines"), 10)
    assert [c for c in docker.commandes if c[1:3] == ["pm", "install"]] == [
        ["mbiling", "pm", "install", "--extra", "edge-tts", "--extra", "youtube"]]


def test_un_plan_sans_extension_de_depart_n_installe_rien(orch):
    client, comptes, docker, _, app = orch
    mettre_en_personnel(client)
    client.put("/interne/droits/toutes", headers=_entete(), json={"plan": "essai", "droits": {"extensions_depart": "aucune"}})
    aiguiller(client, Authorization=f"Bearer {comptes.jeton('u-ines')}")
    assert not [c for c in docker.commandes if c[1:3] == ["pm", "install"]]
    # Les réglages de départ (voix, langue) sont posés quand même.
    assert ["mbiling", "config", "set", "tts.edge.voice", "fr-FR-DeniseNeural"] in docker.commandes


def test_le_reglage_des_extensions_et_le_plan_vont_dans_chaque_cellule(orch, tmp_path):
    client, *_ = orch
    import mbiling_yaml as yaml

    def ext():
        gere = yaml.safe_load((tmp_path / "cellules" / "org-test" / "gere" / "config.yaml").read_text(encoding="utf-8"))
        return gere["mbiling"]["extensions"]

    depart = client.get("/interne/reglages", headers=_entete()).json()["extensions"]
    assert "depart" not in depart and depart["reglages_depart"]["tts.provider"] == "edge"
    # Plan par défaut jamais réglé : extensions de départ du catalogue des droits, toutes permises.
    assert ext()["depart"] == ["edge-tts", "stt-whisper", "ddgs", "documents-pdf"] and ext()["permises"] is None
    rep = client.put("/interne/reglages", headers=_entete(), json={"extensions": {
        "automatiques": ["youtube", "piper"], "bloquees": ["exa"],
        "catalogue": [{"id": "piper", "libelle": "Voix hors ligne", "description": "", "gratuit": True}]}})
    assert rep.status_code == 200, rep.text
    assert rep.json()["extensions"]["reglages_depart"] == depart["reglages_depart"]  # complété
    assert ext()["automatiques"] == sorted({"edge-tts", "stt-whisper", "ddgs", "documents-pdf", "youtube", "piper"})
    assert ext()["bloquees"] == ["exa"] and ext()["catalogue"][0]["id"] == "piper"
    assert "reglages_depart" not in ext()
    # Plan qui ne permet que Piper en plus de ses extensions de départ : YouTube n'est plus automatique.
    client.put("/interne/droits/org-test", headers=_entete(), json={
        "plan": "solo", "droits": {"extensions_depart": "edge-tts", "extensions_permises": "piper exa"}})
    assert ext()["depart"] == ["edge-tts"] and ext()["permises"] == ["edge-tts", "piper"]  # exa : bloquée partout
    assert ext()["automatiques"] == ["edge-tts", "piper"]


@pytest.mark.parametrize("extensions", [
    {"automatiques": "edge-tts"}, {"bloquees": ["Exa"]}, {"automatiques": ["edge-tts"], "bloquees": ["edge-tts"]},
    {"catalogue": [{"id": "piper", "libelle": "", "gratuit": True}]},
    {"catalogue": [{"id": "piper", "libelle": "x", "gratuit": "oui"}]},
    {"reglages_depart": {"voix": "x"}}, {"reglages_depart": {"tts.edge.voice": ["x"]}},
])
def test_un_reglage_d_extensions_invalide_est_refuse(orch, extensions):
    client, *_ = orch
    rep = client.put("/interne/reglages", headers=_entete(), json={"extensions": extensions})
    assert rep.status_code == 400 and rep.json()["erreurs"]


@pytest.mark.parametrize("valeur", ["Edge-TTS", "a b/c", ["x y"]])
def test_une_liste_d_extensions_invalide_dans_un_plan_est_refusee(orch, valeur):
    client, *_ = orch
    rep = client.put("/interne/droits/toutes", headers=_entete(), json={"plan": "essai", "droits": {"extensions_depart": valeur}})
    assert rep.status_code == 400
